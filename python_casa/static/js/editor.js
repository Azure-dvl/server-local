/* HomeServer Stream — editor de .md/.txt compartido (sin autoguardado) */
(function (global) {
    'use strict';

    const Api = global.HomeApi;
    const mode = document.getElementById('channelEditorDrawer') ? 'channel' : 'classic';
    const UI = mode === 'channel' ? {
        drawer: 'channelEditorDrawer', title: 'channelEditorTitle', meta: 'channelEditorMeta',
        status: 'channelEditorStatus', textarea: 'channelEditorTextarea',
        preview: 'channelEditorPreview', layout: 'channelEditorLayout',
        editPane: 'channelEditorEditPane', previewPane: 'channelEditorPreviewPane',
        toggle: 'channelEditorToggleBtn', save: 'channelEditorSaveBtn',
        label: 'channelEditorPreviewLabel', close: 'channelEditorCloseBtn',
        explorer: 'channelEditorExplorerLink', toolbar: 'channelEditorToolbar'
    } : {
        drawer: 'editorModal', title: 'editorModalTitle', meta: 'editorFileMeta',
        status: 'editorStatus', textarea: 'editorTextarea',
        preview: 'markdownPreview', layout: 'editorLayout',
        editPane: 'editorEditPane', previewPane: 'previewPane',
        toggle: 'togglePreviewBtn', save: 'editorSaveBtn',
        label: 'previewModeLabel', close: null,
        explorer: null, toolbar: null
    };
    const el = key => UI[key] ? document.getElementById(UI[key]) : null;

    let fileId = null;
    let fileName = '';
    let ext = 'md';
    let editorMode = 'preview';
    let dirty = false;
    let previewVisible = window.innerWidth > 900;

    function escapeHtml(str) {
        return Api ? Api.escapeHtml(str) : String(str ?? '').replace(/[&<>"']/g, c => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[c]));
    }
    function notify(msg, kind = 'info') {
        if (Api && document.getElementById('channelStatus')) Api.showStatus(msg, kind);
        else if (typeof global.showStatus === 'function') global.showStatus(msg, kind);
    }
    function csrfToken() {
        return Api ? Api.csrftoken : (typeof global.getCookie === 'function' ? global.getCookie('csrftoken') : '');
    }
    function setStatus(text) { const s = el('status'); if (s) s.textContent = text; }

    function renderMarkdown(md) {
        let text = md.replace(/\r\n/g, '\n');
        const codeBlocks = [];
        text = text.replace(/```([\w-]*)\n([\s\S]*?)```/g, (_, lang, code) => {
            const idx = codeBlocks.length;
            codeBlocks.push({ lang: lang || '', code });
            return `\n@@CODEBLOCK_${idx}@@\n`;
        });
        const lines = text.split('\n');
        let html = '', inUl = false, inOl = false, inP = false;
        function closeLists() {
            if (inUl) { html += '</ul>'; inUl = false; }
            if (inOl) { html += '</ol>'; inOl = false; }
        }
        function closeP() { if (inP) { html += '</p>'; inP = false; } }
        function inlineFormat(s) {
            s = escapeHtml(s);
            s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
            s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
            s = s.replace(/__([^_]+)__/g, '<strong>$1</strong>');
            s = s.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
            s = s.replace(/_([^_\n]+)_/g, '<em>$1</em>');
            s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
            return s;
        }
        for (const line of lines) {
            const trimmed = line.trim();
            const codeMatch = trimmed.match(/^@@CODEBLOCK_(\d+)@@$/);
            if (codeMatch) {
                closeP(); closeLists();
                const block = codeBlocks[Number(codeMatch[1])];
                const langClass = block.lang ? ` class="lang-${escapeHtml(block.lang)}"` : '';
                html += `<pre><code${langClass}>${escapeHtml(block.code)}</code></pre>`;
                continue;
            }
            if (!trimmed) { closeP(); closeLists(); continue; }
            const h = trimmed.match(/^(#{1,6})\s+(.*)$/);
            if (h) {
                closeP(); closeLists();
                html += `<h${h[1].length}>${inlineFormat(h[2])}</h${h[1].length}>`;
                continue;
            }
            const ul = trimmed.match(/^[-*+]\s+(.*)$/);
            if (ul) {
                closeP();
                if (inOl) { html += '</ol>'; inOl = false; }
                if (!inUl) { html += '<ul>'; inUl = true; }
                html += `<li>${inlineFormat(ul[1])}</li>`;
                continue;
            }
            const ol = trimmed.match(/^\d+\.\s+(.*)$/);
            if (ol) {
                closeP();
                if (inUl) { html += '</ul>'; inUl = false; }
                if (!inOl) { html += '<ol>'; inOl = true; }
                html += `<li>${inlineFormat(ol[1])}</li>`;
                continue;
            }
            const bq = trimmed.match(/^>\s?(.*)$/);
            if (bq) {
                closeP(); closeLists();
                html += `<blockquote>${inlineFormat(bq[1])}</blockquote>`;
                continue;
            }
            closeLists();
            if (!inP) { html += '<p>'; inP = true; html += inlineFormat(trimmed); }
            else { html += '<br>' + inlineFormat(trimmed); }
        }
        closeP(); closeLists();
        return html || '<p class="preview-empty">Sin contenido.</p>';
    }

    function renderPlainTextPreview(text) {
        if (!text) return '<p class="preview-empty">Sin contenido.</p>';
        return `<pre class="plain-preview">${escapeHtml(text)}</pre>`;
    }

    function updatePreview() {
        const textarea = el('textarea');
        const preview = el('preview');
        if (!textarea || !preview) return;
        const content = textarea.value;
        preview.innerHTML = ext === 'md' ? renderMarkdown(content) : renderPlainTextPreview(content);
        const label = el('label');
        if (label) label.textContent = ext === 'md' ? 'Markdown' : 'Texto';
    }

    function applyLayout() {
        const layout = el('layout');
        const editPane = el('editPane');
        const pane = el('previewPane');
        const btn = el('toggle');
        const saveBtn = el('save');
        if (!layout || !editPane || !pane || !btn) return;
        if (editorMode === 'preview') {
            editPane.style.display = 'none';
            pane.style.display = '';
            layout.classList.add('preview-only');
            layout.classList.remove('single-column');
            btn.innerHTML = '<span class="material-icons" aria-hidden="true">edit_note</span>' +
                (mode === 'channel' ? '<span>Editar</span>' : '<span class="btn-text">Editar</span>');
            if (saveBtn) saveBtn.style.display = 'none';
        } else {
            editPane.style.display = '';
            layout.classList.remove('preview-only');
            pane.style.display = previewVisible ? '' : 'none';
            layout.classList.toggle('single-column', !previewVisible);
            btn.innerHTML = '<span class="material-icons" aria-hidden="true">visibility</span>' +
                (mode === 'channel' ? '<span>Vista previa</span>' : '<span class="btn-text">Vista previa</span>');
            if (saveBtn) saveBtn.style.display = '';
        }
        const toolbar = el('toolbar');
        if (toolbar) toolbar.style.display = editorMode === 'preview' ? 'none' : '';
    }

    function setMode(next) { editorMode = next; applyLayout(); }
    function toggleMode() { setMode(editorMode === 'preview' ? 'edit' : 'preview'); }

    function showDrawer() {
        const node = el('drawer');
        if (!node) return;
        if (mode === 'channel') {
            node.classList.add('open');
            node.setAttribute('aria-hidden', 'false');
        } else if (typeof global.openModal === 'function') {
            global.openModal(UI.drawer);
        }
        document.body.classList.add('modal-open');
    }

    function hideDrawer() {
        const node = el('drawer');
        if (!node) return;
        if (mode === 'channel') {
            node.classList.remove('open');
            node.setAttribute('aria-hidden', 'true');
        } else if (typeof global.closeModal === 'function') {
            global.closeModal(UI.drawer);
        }
        if (!document.querySelector('.channel-drawer.open') &&
            !document.querySelector('.modal-overlay[style*="flex"]')) {
            document.body.classList.remove('modal-open');
        }
    }

    async function open(id, name = 'Documento') {
        fileId = Number(id);
        fileName = name;
        ext = (name.split('.').pop() || 'md').toLowerCase();
        const title = el('title');
        if (title) title.innerHTML = '<span class="material-icons" aria-hidden="true">edit_note</span> ' + escapeHtml(name);
        const meta = el('meta');
        if (meta) meta.textContent = 'Cargando archivo...';
        setStatus('');
        const textarea = el('textarea');
        if (textarea) textarea.value = '';
        if (el('preview')) el('preview').innerHTML = '';
        const explorer = el('explorer');
        if (explorer) explorer.style.display = 'none';
        dirty = false;
        setMode('preview');
        showDrawer();
        try {
            const resp = await fetch(`/files/item/${fileId}/content/`);
            const data = await resp.json().catch(() => ({}));
            if (!resp.ok || data.error) throw new Error(data.error || 'No se pudo cargar el archivo');
            if (textarea) textarea.value = data.content || '';
            ext = data.ext || ext;
            fileName = data.name || name;
            if (meta) meta.textContent = `${fileName} (${ext.toUpperCase()})`;
            if (explorer) explorer.style.display = '';
            updatePreview();
            setStatus('Sin cambios');
        } catch (err) {
            if (meta) meta.textContent = 'Error al cargar';
            if (el('preview')) el('preview').innerHTML = `<p class="preview-empty">${escapeHtml(err.message || 'Error')}</p>`;
            notify(err.message || 'Error al cargar archivo', 'error');
        }
    }

    function close(force = false) {
        if (!fileId) { hideDrawer(); return; }
        if (dirty && !force && !global.confirm('Hay cambios sin guardar. ¿Cerrar de todos modos?')) return;
        hideDrawer();
        fileId = null;
        dirty = false;
        setStatus('');
    }

    function setSaving(isSaving) {
        const btn = el('save');
        if (!btn) return;
        btn.disabled = isSaving;
        btn.classList.toggle('is-loading', isSaving);
        btn.innerHTML = isSaving
            ? '<span class="spinner" aria-hidden="true"></span><span>Guardando...</span>'
            : '<span class="material-icons" aria-hidden="true">save</span><span>Guardar</span>';
    }

    async function save() {
        if (!fileId) return;
        const textarea = el('textarea');
        const content = textarea ? textarea.value : '';
        setStatus('Guardando...');
        setSaving(true);
        try {
            const resp = await fetch(`/files/item/${fileId}/save/`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrfToken() },
                body: JSON.stringify({ content })
            });
            const data = await resp.json().catch(() => ({}));
            if (!resp.ok || data.error) throw new Error(data.error || 'No se pudo guardar');
            dirty = false;
            setMode('preview');
            setStatus('Guardado');
            notify('Archivo guardado.', 'success');
            setTimeout(() => { if (!dirty) setStatus('Sin cambios'); }, 1800);
        } catch (err) {
            setStatus('Error al guardar');
            notify(err.message || 'Error al guardar', 'error');
        } finally {
            setSaving(false);
        }
    }

    function insertMarkdown(prefix, suffix = '') {
        const textarea = el('textarea');
        if (!textarea) return;
        const start = textarea.selectionStart;
        const end = textarea.selectionEnd;
        const selected = textarea.value.slice(start, end) || 'texto';
        textarea.value = textarea.value.slice(0, start) + prefix + selected + suffix + textarea.value.slice(end);
        textarea.focus();
        textarea.setSelectionRange(start + prefix.length, start + prefix.length + selected.length);
        dirty = true;
        setStatus('Cambios sin guardar');
        updatePreview();
    }

    document.addEventListener('input', event => {
        if (event.target === el('textarea')) {
            dirty = true;
            setStatus('Cambios sin guardar');
            updatePreview();
        }
    });

    document.addEventListener('click', event => {
        const btn = event.target.closest('[data-md-wrap]');
        if (btn && el('toolbar') && btn.closest(el('toolbar'))) {
            insertMarkdown(btn.dataset.mdWrap, btn.dataset.mdClose || btn.dataset.mdWrap);
            return;
        }
        if (event.target === el('drawer') && mode === 'classic' && typeof global.closeEditorModal === 'function') {
            global.closeEditorModal();
        }
    });

    document.addEventListener('keydown', event => {
        const isOpen = mode === 'channel' ? el('drawer').classList.contains('open') : el('drawer').style.display === 'flex';
        if (!isOpen) return;
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
            event.preventDefault();
            save();
        } else if (event.key === 'Escape' && mode === 'channel') {
            event.preventDefault();
            close();
        }
    });

    global.HomeEditor = {
        mode, open, close, save, setMode, toggleMode, updatePreview, insertMarkdown,
        isOpen: () => {
            const node = el('drawer');
            return mode === 'channel' ? node.classList.contains('open') : node.style.display === 'flex';
        }
    };

    if (mode === 'classic') {
        global.renderMarkdown = renderMarkdown;
        global.renderPlainTextPreview = renderPlainTextPreview;
        global.updatePreview = updatePreview;
        global.applyPreviewLayout = applyLayout;
        global.setEditorMode = setMode;
        global.togglePreviewMode = toggleMode;
        global.openEditorModal = (id, name) => open(id, name || 'Documento');
        global.closeEditorModal = () => close(true);
        global.saveEditorContent = save;
    }
})(window);
