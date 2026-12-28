/* HomeServer Stream — Fase 6: subida masiva por chunks, drag&drop recursivo y conflictos por archivo */
(function (global) {
    'use strict';

    const Api = global.HomeApi;
    const CHUNK_SIZE = 4 * 1024 * 1024;
    const TARGET_KEY = 'homeserver_upload_target_v1';

    const state = {
        queue: [],
        seq: 0,
        running: false,
        uploadId: null,
        targetId: '',
        targetLabel: '',
        targetFn: null,
        onComplete: null,
        globalSent: 0,
        globalTotal: 0,
        startedAt: 0,
        dragDepth: 0
    };

    function esc(text) { return Api ? Api.escapeHtml(text || '') : String(text || ''); }
    function bytes(value) { return Api ? Api.formatBytes(value) : `${value} B`; }
    function status(msg, type) { if (Api) Api.showStatus(msg, type || 'error'); }

    function findItem(clientId) { return state.queue.find(i => i.client_id === clientId) || null; }

    function refreshGlobal(total, sent) {
        state.globalTotal = total;
        state.globalSent = sent;
        const bar = document.getElementById('cloudGlobalBar') || document.getElementById('uploadQueueGlobalBar');
        const text = document.getElementById('cloudGlobalText') || document.getElementById('uploadQueueGlobalText');
        if (bar) bar.style.width = (total ? Math.min(100, Math.round(sent / total * 100)) : 0) + '%';
        if (text) {
            const elapsed = Math.max(0.1, (Date.now() - state.startedAt) / 1000);
            const speed = sent / elapsed;
            const eta = speed > 0 ? Math.ceil((total - sent) / speed) : 0;
            text.textContent = `${bytes(sent)} / ${bytes(total)} · ${total ? Math.min(100, Math.round(sent / total * 100)) : 0}% · ` +
                `${bytes(speed)}/s · ETA ${eta}s`;
        }
    }

    function queueTotals() {
        let total = 0, sent = 0;
        state.queue.forEach(item => {
            if (item.status === 'conflict' || item.status === 'skipped') return;
            total += item.size;
            sent += Math.min(item.size, item.loaded || 0);
        });
        return { total, sent };
    }

    function renderQueue() {
        const root = document.getElementById('cloudQueueItems') || document.getElementById('uploadQueueItems');
        if (!root) return;
        const active = state.queue.filter(i => i.status !== 'skipped');
        if (!active.length) {
            root.innerHTML = '<div class="upload-queue-empty">Sin transferencias en la cola.</div>';
            refreshGlobal(0, 0);
            return;
        }
        root.innerHTML = active.map(item => {
            const pct = item.size ? Math.min(100, Math.round((item.loaded || 0) / item.size * 100)) : 0;
            let actions = '';
            if (item.status === 'conflict') {
                actions = `<div class="upload-conflict-actions">
                    <button type="button" class="uq-btn" onclick="HomeUpload.resolve('${item.client_id}','overwrite')">Sobrescribir</button>
                    <button type="button" class="uq-btn" onclick="HomeUpload.resolve('${item.client_id}','rename')">Renombrar</button>
                    <button type="button" class="uq-btn" onclick="HomeUpload.resolve('${item.client_id}','skip')">Omitir</button>
                </div>`;
            } else if (item.status === 'error') {
                actions = `<button type="button" class="uq-btn" onclick="HomeUpload.retry('${item.client_id}')">Reintentar</button>
                           <button type="button" class="uq-btn" onclick="HomeUpload.remove('${item.client_id}')">Quitar</button>`;
            } else if (item.status === 'done') {
                actions = `<button type="button" class="uq-btn" onclick="HomeUpload.remove('${item.client_id}')">Quitar</button>`;
            } else {
                actions = `<button type="button" class="uq-btn" onclick="HomeUpload.remove('${item.client_id}')">Cancelar</button>`;
            }
            const label = {
                pending: 'En cola', uploading: 'Subiendo', conflict: 'Conflicto',
                done: 'Completado', error: 'Error'
            }[item.status] || item.status;
            return `<div class="upload-queue-row status-${esc(item.status)}">
                <div class="upload-queue-main">
                    <span class="material-icons" aria-hidden="true">${item.status === 'done' ? 'check_circle' :
                        item.status === 'conflict' ? 'warning' : item.status === 'error' ? 'error' : 'cloud_upload'}</span>
                    <div class="upload-queue-info">
                        <strong title="${esc(item.display)}">${esc(item.display)}</strong>
                        <small>${bytes(item.size)} · ${esc(label)}${item.error ? ' · ' + esc(item.error) : ''}</small>
                    </div>
                </div>
                <div class="upload-queue-bar"><span style="width:${pct}%"></span></div>
                ${actions}
            </div>`;
        }).join('');
        const totals = queueTotals();
        refreshGlobal(totals.total, totals.sent);
    }

    function activeParent() {
        return state.targetFn ? state.targetFn() : state.targetId;
    }

    function postJSON(url, payload) {
        return Api.fetchJSON(url, { method: 'POST', body: JSON.stringify(payload), headers: { 'Content-Type': 'application/json' } });
    }

    function sendChunk(item, index, chunkSize) {
        return new Promise((resolve, reject) => {
            const start = index * chunkSize;
            const blob = item.file.slice(start, Math.min(item.file.size, start + chunkSize));
            const form = new FormData();
            form.append('upload_id', state.uploadId);
            form.append('client_id', item.client_id);
            form.append('index', String(index));
            form.append('file', blob, 'chunk.part');
            const xhr = new XMLHttpRequest();
            xhr.open('POST', '/files/upload-chunk/');
            xhr.upload.onprogress = e => {
                if (e.lengthComputable) {
                    item.loaded = Math.min(item.size, start + e.loaded);
                    const t = queueTotals();
                    refreshGlobal(t.total, t.sent);
                    renderQueue();
                }
            };
            xhr.onload = () => {
                let data = {};
                try { data = JSON.parse(xhr.responseText); } catch (_) {}
                if (xhr.status >= 200 && xhr.status < 300 && data.ok) {
                    item.loaded = Math.min(item.size, start + blob.size);
                    resolve(data);
                } else {
                    reject(new Error(data.error || `Error al enviar el bloque ${index + 1}`));
                }
            };
            xhr.onerror = () => reject(new Error('Error de red al enviar el bloque'));
            xhr.send(form);
        });
    }

    async function runBatch(batch) {
        const parent = activeParent();
        if (!parent) {
            batch.forEach(i => { i.status = 'error'; i.error = 'Elige una carpeta destino (no se permite subir en Inicio)'; });
            renderQueue();
            return;
        }
        const actions = {};
        batch.forEach(i => { if (i.action) actions[i.client_id] = i.action; });
        const payload = {
            parent,
            items: batch.map(i => ({ client_id: i.client_id, name: i.file.name, path: i.path, size: i.size })),
            actions
        };
        let init;
        try {
            init = await postJSON('/files/upload-init/', payload);
        } catch (err) {
            const data = err && err.data ? err.data : null;
            if (err && err.status === 409 && data && data.conflict) {
                const conflicts = new Set((data.conflicts || []).map(c => c.client_id));
                batch.forEach(i => {
                    if (conflicts.has(i.client_id)) {
                        i.status = 'conflict';
                        i.error = 'Ya existe un archivo con ese nombre';
                    }
                });
                // Upload non-conflicting items immediately with skip for unresolved conflicts.
                const ready = batch.filter(i => i.status !== 'conflict');
                renderQueue();
                if (ready.length) {
                    payload.actions = Object.assign({}, actions);
                    conflicts.forEach(id => { payload.actions[id] = 'skip'; });
                    payload.items = ready.map(i => ({ client_id: i.client_id, name: i.file.name, path: i.path, size: i.size }));
                    try {
                        init = await postJSON('/files/upload-init/', payload);
                    } catch (e2) {
                        ready.forEach(i => { i.status = 'error'; i.error = e2.message || 'No se pudo iniciar la subida'; });
                        renderQueue();
                        return;
                    }
                } else {
                    return;
                }
            } else {
                batch.forEach(i => { i.status = 'error'; i.error = (err && err.message) || 'No se pudo iniciar la subida'; });
                renderQueue();
                return;
            }
        }
        state.uploadId = init.upload_id;
        const chunkSize = init.chunk_size || CHUNK_SIZE;
        const plans = new Map((init.items || []).map(i => [i.client_id, i]));
        let completed = 0;
        for (const plan of (init.items || [])) {
            const item = findItem(plan.client_id);
            if (!item) continue;
            if (plan.status === 'skip') {
                item.status = 'skipped';
                item.loaded = item.size;
                renderQueue();
                continue;
            }
            item.status = 'uploading';
            item.loaded = 0;
            renderQueue();
            try {
                for (let idx = 0; idx < plan.chunks; idx++) {
                    await sendChunk(item, idx, chunkSize);
                }
                completed++;
            } catch (err) {
                item.status = 'error';
                item.error = err.message || 'Error al subir';
                renderQueue();
            }
        }
        if (completed > 0) {
            try {
                const result = await postJSON('/files/upload-complete/', { upload_id: state.uploadId });
                (result.files || []).forEach(f => {
                    const item = findItem(f.client_id);
                    if (item) { item.status = 'done'; item.loaded = item.size; }
                });
                if (result.skipped && result.skipped.length) status(`${result.skipped.length} archivo(s) omitido(s) por conflicto.`, 'error');
                else status(`${result.count || completed} archivo(s) subido(s) correctamente.`, 'success');
                if (typeof state.onComplete === 'function') state.onComplete(result);
            } catch (err) {
                state.queue.forEach(i => { if (i.status === 'uploading') { i.status = 'error'; i.error = err.message || 'Error al finalizar la subida'; } });
                status(err.message || 'Error al finalizar la subida', 'error');
            }
        }
        if (completed === 0 && state.uploadId) {
            postJSON('/files/upload-cancel/', { upload_id: state.uploadId }).catch(() => {});
        }
        state.uploadId = null;
        renderQueue();
    }

    async function processQueue() {
        if (state.running) return;
        const pending = state.queue.filter(i => i.status === 'pending');
        if (!pending.length) return;
        state.running = true;
        if (!state.startedAt) state.startedAt = Date.now();
        try {
            while (true) {
                const batch = state.queue.filter(i => i.status === 'pending').slice(0, 100);
                if (!batch.length) break;
                await runBatch(batch);
            }
        } finally {
            state.running = false;
            renderQueue();
        }
    }

    function enqueue(items, options) {
        const opts = options || {};
        if (opts.targetFn) state.targetFn = opts.targetFn;
        if (opts.onComplete) state.onComplete = opts.onComplete;
        if (opts.parent) state.targetId = String(opts.parent);
        const list = Array.from(items || []).filter(i => i && i.file);
        if (!list.length) { status('Selecciona archivos o carpetas primero.', 'error'); return; }
        const panel = document.getElementById('cloudQueuePanel') || document.getElementById('uploadQueuePanel');
        if (panel) panel.classList.add('visible');
        list.forEach(entry => {
            const file = entry.file;
            state.queue.push({
                client_id: 'c' + (++state.seq) + '_' + Math.random().toString(36).slice(2, 8),
                file,
                path: entry.path || file.webkitRelativePath || file.name,
                display: entry.path || file.webkitRelativePath || file.name,
                size: file.size || 0,
                loaded: 0,
                status: 'pending',
                action: null,
                error: null
            });
        });
        state.startedAt = Date.now();
        renderQueue();
        processQueue();
    }

    function collectInput(input) {
        const files = input && input.files ? Array.from(input.files) : [];
        return files.map(f => ({ file: f, path: f.webkitRelativePath || f.name }));
    }

    async function readEntry(entry, prefix) {
        if (!entry) return [];
        if (entry.isFile) {
            return new Promise(resolve => {
                entry.file(file => resolve([{ file, path: (prefix ? prefix + '/' : '') + file.name }]), () => resolve([]));
            });
        }
        if (entry.isDirectory) {
            const reader = entry.createReader();
            const children = [];
            const readAll = () => new Promise(resolve => {
                reader.readEntries(async batch => {
                    if (!batch.length) { resolve(children); return; }
                    for (const child of batch) {
                        const found = await readEntry(child, (prefix ? prefix + '/' : '') + entry.name);
                        children.push(...found);
                    }
                    readAll().then(resolve);
                }, () => resolve(children));
            });
            return readAll();
        }
        return [];
    }

    async function collectDrop(dataTransfer) {
        if (!dataTransfer) return [];
        const items = dataTransfer.items ? Array.from(dataTransfer.items) : [];
        const entries = items.map(it => (typeof it.webkitGetAsEntry === 'function' ? it.webkitGetAsEntry() : null)).filter(Boolean);
        if (entries.length) {
            const out = [];
            for (const entry of entries) out.push(...await readEntry(entry, ''));
            return out;
        }
        return Array.from(dataTransfer.files || []).map(f => ({ file: f, path: f.name }));
    }

    async function loadTargetFolders(selectEl, preferredId) {
        if (!selectEl) return;
        try {
            const data = await Api.fetchJSON('/files/folder-tree/');
            const folders = data.folders || [];
            const chosen = preferredId || localStorage.getItem(TARGET_KEY) || state.targetId;
            selectEl.innerHTML = folders.length
                ? folders.map(f => `<option value="${f.id}">${esc(f.label || f.name)}</option>`).join('')
                : '<option value="">No hay carpetas disponibles</option>';
            const match = folders.find(f => String(f.id) === String(chosen));
            if (match) selectEl.value = String(match.id);
            if (selectEl.value) {
                state.targetId = selectEl.value;
                state.targetLabel = folders.find(f => String(f.id) === selectEl.value)?.label || '';
            }
            selectEl.onchange = () => {
                state.targetId = selectEl.value;
                state.targetFn = null;
                try { localStorage.setItem(TARGET_KEY, selectEl.value); } catch (_) {}
            };
        } catch (err) { status(err.message || 'No se pudieron cargar las carpetas', 'error'); }
    }

    function attachDropZone(zone, getTarget) {
        if (!zone) return;
        zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('drag-over'); });
        zone.addEventListener('dragleave', () => zone.classList.remove('drag-over'));
        zone.addEventListener('drop', async e => {
            e.preventDefault();
            zone.classList.remove('drag-over');
            const items = await collectDrop(e.dataTransfer);
            if (!items.length) { status('No se encontraron archivos para subir.', 'error'); return; }
            enqueue(items, { targetFn: getTarget || activeParent });
        });
    }

    function attachGlobalDrop(options) {
        const opts = options || {};
        const overlay = document.getElementById('cloudDropOverlay') || null;
        const allowed = () => (typeof opts.enabled === 'function' ? opts.enabled() : true);
        document.addEventListener('dragenter', e => {
            if (!allowed() || !e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
            e.preventDefault();
            state.dragDepth++;
            if (overlay) overlay.classList.add('visible');
        });
        document.addEventListener('dragover', e => {
            if (!allowed() || !e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
            e.preventDefault();
        });
        document.addEventListener('dragleave', e => {
            if (!allowed()) return;
            state.dragDepth = Math.max(0, state.dragDepth - 1);
            if (!state.dragDepth && overlay) overlay.classList.remove('visible');
        });
        document.addEventListener('drop', async e => {
            if (!allowed() || !e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
            e.preventDefault();
            state.dragDepth = 0;
            if (overlay) overlay.classList.remove('visible');
            const items = await collectDrop(e.dataTransfer);
            if (!items.length) return;
            const parent = opts.targetFn ? opts.targetFn() : activeParent();
            if (!parent) { status('Entra en una carpeta antes de soltar archivos.', 'error'); return; }
            enqueue(items, { parent, targetFn: opts.targetFn, onComplete: opts.onComplete });
        });
    }

    function initCloudView() {
        const dropzone = document.getElementById('cloudDropzone');
        const fileInput = document.getElementById('cloudFileInput');
        const folderInput = document.getElementById('cloudFolderInput');
        const targetSelect = document.getElementById('cloudTargetSelect');
        if (!dropzone) return;
        const getTarget = () => state.targetFn ? state.targetFn() : (targetSelect ? targetSelect.value : state.targetId);
        attachDropZone(dropzone, getTarget);
        if (fileInput) fileInput.addEventListener('change', () => {
            enqueue(collectInput(fileInput), { targetFn: getTarget });
            fileInput.value = '';
        });
        if (folderInput) folderInput.addEventListener('change', () => {
            enqueue(collectInput(folderInput), { targetFn: getTarget });
            folderInput.value = '';
        });
        loadTargetFolders(targetSelect);
        state.targetFn = getTarget;
        attachGlobalDrop({
            enabled: () => true,
            targetFn: getTarget,
            onComplete: () => { if (global.ChannelUI && typeof global.ChannelUI.reloadLibrary === 'function') global.ChannelUI.reloadLibrary(); }
        });
        renderQueue();
    }

    global.HomeUpload = {
        init: initCloudView,
        enqueue,
        collectDrop,
        collectInput,
        loadTargetFolders,
        attachGlobalDrop,
        attachDropZone,
        setOnComplete(fn) { state.onComplete = fn; },
        resolve(clientId, action) {
            const item = findItem(clientId);
            if (!item) return;
            item.action = action;
            item.error = null;
            if (action === 'skip') { item.status = 'skipped'; item.loaded = item.size; renderQueue(); return; }
            item.status = 'pending';
            renderQueue();
            processQueue();
        },
        retry(clientId) {
            const item = findItem(clientId);
            if (!item) return;
            item.status = 'pending';
            item.error = null;
            item.loaded = 0;
            renderQueue();
            processQueue();
        },
        remove(clientId) {
            const item = findItem(clientId);
            if (item && (item.status === 'uploading' || item.status === 'pending') && state.uploadId) {
                postJSON('/files/upload-cancel/', { upload_id: state.uploadId }).catch(() => {});
            }
            state.queue = state.queue.filter(i => i.client_id !== clientId);
            renderQueue();
        }
    };

    document.addEventListener('DOMContentLoaded', initCloudView);
})(window);
