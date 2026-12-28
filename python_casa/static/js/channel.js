/* HomeServer Stream — Fase 2 + 3: rieles interactivos, visores y reproductor global */
(function (global) {
    'use strict';

    const Api = global.HomeApi;
    const Player = global.HomePlayer;
    const state = {
        tab: 'inicio',
        library: null,
        itemIndex: new Map(),
        searchTimer: null,
        videos: [],
        videoIndex: 0,
        photos: [],
        photoIndex: 0
    };

    function explorerUrl(folderId) {
        return folderId ? `/files/?file=${folderId}` : '/files/';
    }

    function indexItems(items) {
        (items || []).forEach(item => { if (item && item.id != null) state.itemIndex.set(item.id, item); });
    }

    function findItem(id) {
        return state.itemIndex.get(Number(id)) || null;
    }

    function primaryAction(item) {
        if (item.type === 'document') return `globalThis.location.href='${explorerUrl(item.folder_id)}'`;
        return `ChannelUI.activate(${item.id})`;
    }

    function primaryIcon(item) {
        return { music: 'play_arrow', video: 'play_arrow', image: 'photo_library', document: 'folder_open' }[item.type] || 'open_in_new';
    }

    function primaryLabel(item) {
        return { music: 'Reproducir', video: 'Ver video', image: 'Ver foto', document: 'Abrir carpeta' }[item.type] || 'Abrir';
    }

    function cardHtml(item) {
        const cover = item.type === 'image'
            ? `<img src="${item.url}" alt="${Api.escapeHtml(item.name)}" loading="lazy">`
            : `<span class="material-icons" aria-hidden="true">${Api.iconForType(item.type)}</span>`;
        const queueBtn = item.type === 'music'
            ? `<button type="button" class="card-action round" onclick="event.stopPropagation(); ChannelUI.queueMusic(${item.id})" title="Añadir a la lista"><span class="material-icons">queue_music</span></button>`
            : '';
        return `<article class="media-card" data-card-type="${Api.escapeHtml(item.type)}" data-item-id="${item.id}" tabindex="0" role="button"
                    onclick="${primaryAction(item)}"
                    title="${primaryLabel(item)}: ${Api.escapeHtml(item.name)}">
                    <div class="card-cover ${Api.escapeHtml(item.type)}">
                        ${cover}
                        <span class="card-type-badge">${Api.labelForType(item.type)}</span>
                        <div class="card-hover-actions">
                            <button type="button" class="card-action round primary" onclick="event.stopPropagation(); ${primaryAction(item)}" title="${primaryLabel(item)}">
                                <span class="material-icons">${primaryIcon(item)}</span>
                            </button>
                            ${queueBtn}
                        </div>
                    </div>
                    <div class="card-body">
                        <div class="card-name" title="${Api.escapeHtml(item.name)}">${Api.escapeHtml(item.name)}</div>
                        <div class="card-meta">${Api.formatBytes(item.size)}</div>
                        <div class="card-folder"><span class="material-icons" aria-hidden="true">folder</span>${Api.escapeHtml(item.folder || 'Sin carpeta')}</div>
                    </div>
                </article>`;
    }

    const TAB_FOR_TYPE = { music: 'music', video: 'videos', image: 'images', document: 'documents' };

    function railHtml(title, icon, cssClass, items) {
        if (!items || !items.length) return '';
        const tab = TAB_FOR_TYPE[items[0].type] || 'inicio';
        return `<section class="channel-rail">
                    <div class="rail-header">
                        <h2 class="rail-title ${cssClass}"><span class="material-icons" aria-hidden="true">${icon}</span>${title}</h2>
                        <a class="rail-more" href="#${tab}" data-rail-tab="${tab}">Ver todo →</a>
                    </div>
                    <div class="rail-scroll">${items.map(cardHtml).join('')}</div>
                </section>`;
    }

    function docGroupsHtml(groups, limitGroups) {
        if (!groups || !groups.length) return '';
        const visible = limitGroups ? groups.slice(0, limitGroups) : groups;
        return `<section class="channel-rail">
                    <div class="rail-header">
                        <h2 class="rail-title rail-document"><span class="material-icons" aria-hidden="true">description</span>Documentos por carpeta</h2>
                    </div>
                    <div class="doc-groups">${visible.map(group => `
                        <div class="doc-group">
                            <div class="doc-group-header">
                                <span class="material-icons" aria-hidden="true">folder</span>
                                <span>${Api.escapeHtml(group.folder)}</span>
                                <span class="doc-count">${group.items.length} archivo(s)</span>
                            </div>
                            <div class="doc-items">${group.items.map(item => `
                                <a class="doc-item" href="${explorerUrl(group.folder_id)}"
                                   title="Abrir ${Api.escapeHtml(item.name)} en el explorador">
                                    <span class="material-icons" aria-hidden="true">article</span>
                                    <span>${Api.escapeHtml(item.name)}</span>
                                </a>`).join('')}</div>
                        </div>`).join('')}</div>
                </section>`;
    }

    function renderHero() {
        const lib = state.library || {};
        let featured = (lib.music && lib.music[0]) || (lib.videos && lib.videos[0]) ||
                       (lib.images && lib.images[0]) || (lib.documents && lib.documents[0] && lib.documents[0].items[0]);
        try {
            const last = JSON.parse(localStorage.getItem('homeserver_last_played_v1') || 'null');
            if (last) {
                const pool = [...(lib.music || []), ...(lib.videos || []), ...(lib.images || [])];
                const match = pool.find(x => x.id === last.id && x.type === last.type);
                if (match) featured = match;
            }
        } catch (_) {}
        const hero = document.getElementById('channelHero');
        if (!hero) return;
        hero.className = 'channel-hero' + (featured ? ` hero-${featured.type}` : '');
        const art = hero.querySelector('.channel-hero-art');
        if (art) art.remove();
        if (featured && featured.type === 'image') {
            const img = document.createElement('img');
            img.className = 'channel-hero-art';
            img.src = featured.url;
            img.alt = '';
            hero.insertBefore(img, hero.firstChild);
        }
        document.getElementById('heroBadge').textContent = featured ? `Destacado · ${Api.labelForType(featured.type)}` : 'HomeServer Stream';
        document.getElementById('heroTitle').textContent = featured ? featured.name : 'Tu biblioteca, como un canal';
        document.getElementById('heroMeta').textContent = featured
            ? `Carpeta: ${featured.folder || 'Sin carpeta'} · ${Api.formatBytes(featured.size)}`
            : 'Música, videos, fotos y documentos servidos desde tu propio equipo.';
        const actions = hero.querySelector('.channel-hero-actions');
        if (actions && featured) {
            const jsAction = featured.type === 'document' ? null : `ChannelUI.activate(${featured.id})`;
            actions.innerHTML = jsAction
                ? `<button type="button" class="ch-btn primary" onclick="${jsAction}">
                       <span class="material-icons" aria-hidden="true">${primaryIcon(featured)}</span><span>${primaryLabel(featured)}</span>
                   </button>
                   <a class="ch-btn" href="${explorerUrl(featured.folder_id)}">
                       <span class="material-icons" aria-hidden="true">folder_open</span><span>Ir a la carpeta</span>
                   </a>`
                : `<a class="ch-btn primary" href="${explorerUrl(featured.folder_id)}">
                       <span class="material-icons" aria-hidden="true">folder_open</span><span>Abrir carpeta</span>
                   </a>`;
        }
    }

    function renderSections() {
        const root = document.getElementById('channelSections');
        if (!root) return;
        const lib = state.library;
        if (!lib) {
            root.innerHTML = '<div class="channel-empty">Cargando biblioteca...</div>';
            return;
        }
        const tab = state.tab;
        let html = '';
        if (tab === 'inicio') {
            html += railHtml('Continuar escuchando', 'music_note', 'rail-music', lib.music);
            html += railHtml('Videos recientes', 'movie', 'rail-video', lib.videos);
            html += railHtml('Fotos recientes', 'photo_library', 'rail-image', lib.images);
            html += docGroupsHtml(lib.documents, 3);
        } else if (tab === 'music') {
            html += railHtml('Toda la música', 'music_note', 'rail-music', lib.music);
        } else if (tab === 'videos') {
            html += railHtml('Todos los videos', 'movie', 'rail-video', lib.videos);
        } else if (tab === 'images') {
            html += railHtml('Todas las fotos', 'photo_library', 'rail-image', lib.images);
        } else if (tab === 'documents') {
            html += docGroupsHtml(lib.documents, 0);
        } else if (tab === 'cloud') {
            html += `<div class="channel-empty">
                        La subida masiva por chunks y la cola en la nube se activan en la Fase 6.
                        Mientras tanto puedes subir archivos y carpetas desde el
                        <a href="${explorerUrl()}" class="inline-link">Explorador clásico</a>.
                    </div>`;
        }
        root.innerHTML = html || `<div class="channel-empty">Todavía no hay contenido en este canal.</div>`;
    }

    function setTab(tab) {
        state.tab = tab || 'inicio';
        document.querySelectorAll('.channel-nav-item[data-tab]').forEach(el => {
            el.classList.toggle('active', el.dataset.tab === state.tab);
        });
        document.getElementById('channelSidebar').classList.remove('open');
        if (global.location.hash !== '#' + state.tab) {
            global.history.replaceState(null, '', '#' + state.tab);
        }
        renderSections();
    }

    function rememberLast(item) {
        try { localStorage.setItem('homeserver_last_played_v1', JSON.stringify({ id: item.id, type: item.type })); } catch (_) {}
    }

    // ---------- Visor de videos ----------
    function openModal(id) {
        const node = document.getElementById(id);
        if (!node) return;
        node.classList.add('open');
        node.setAttribute('aria-hidden', 'false');
        document.body.classList.add('modal-open');
    }
    function closeModal(id) {
        const node = document.getElementById(id);
        if (!node) return;
        node.classList.remove('open');
        node.setAttribute('aria-hidden', 'true');
        if (!document.querySelector('.channel-modal.open')) document.body.classList.remove('modal-open');
    }

    function renderVideo(autoplay = true) {
        const video = state.videos[state.videoIndex];
        if (!video) return;
        const player = document.getElementById('channelVideoPlayer');
        player.pause();
        player.src = video.url;
        player.load();
        if (autoplay) player.play().catch(() => {});
        document.getElementById('channelVideoName').textContent = video.name;
        document.getElementById('channelVideoCounter').textContent = `${state.videoIndex + 1} / ${state.videos.length}`;
        document.getElementById('channelVideoStrip').innerHTML = state.videos.map((v, i) => `
            <button type="button" class="channel-thumb video ${i === state.videoIndex ? 'active' : ''}" onclick="ChannelUI.videoGoTo(${i})" title="${Api.escapeHtml(v.name)}">
                <span class="material-icons" aria-hidden="true">movie</span>
                <span class="thumb-name">${Api.escapeHtml(v.name)}</span>
            </button>`).join('');
        const active = document.querySelector('#channelVideoStrip .active');
        if (active) active.scrollIntoView({ block: 'nearest', inline: 'center' });
    }

    function openVideoById(id) {
        const lib = state.library || {};
        state.videos = lib.videos || [];
        const idx = state.videos.findIndex(v => v.id === Number(id));
        if (idx < 0) {
            Api.showStatus('Video no disponible en la biblioteca cargada.', 'error');
            return;
        }
        Player.pauseForVideo();
        state.videoIndex = idx;
        document.getElementById('channelVideoModalTitle').innerHTML =
            '<span class="material-icons" aria-hidden="true">movie</span> Videos';
        renderVideo(true);
        openModal('channelVideoModal');
        rememberLast({ id: state.videos[idx].id, type: 'video' });
    }

    // ---------- Visor de fotos ----------
    function renderPhoto() {
        const photo = state.photos[state.photoIndex];
        if (!photo) return;
        const img = document.getElementById('channelPhotoImage');
        img.src = photo.url;
        img.alt = photo.name || '';
        document.getElementById('channelPhotoName').textContent = photo.name;
        document.getElementById('channelPhotoCounter').textContent = `${state.photoIndex + 1} / ${state.photos.length}`;
        document.getElementById('channelPhotoStrip').innerHTML = state.photos.map((p, i) => `
            <button type="button" class="channel-thumb ${i === state.photoIndex ? 'active' : ''}" onclick="ChannelUI.photoGoTo(${i})" title="${Api.escapeHtml(p.name)}">
                <img src="${p.url}" alt="${Api.escapeHtml(p.name)}" loading="lazy">
            </button>`).join('');
        const active = document.querySelector('#channelPhotoStrip .active');
        if (active) active.scrollIntoView({ block: 'nearest', inline: 'center' });
    }

    function openPhotoById(id) {
        const lib = state.library || {};
        state.photos = lib.images || [];
        const idx = state.photos.findIndex(p => p.id === Number(id));
        if (idx < 0) {
            Api.showStatus('Foto no disponible en la biblioteca cargada.', 'error');
            return;
        }
        state.photoIndex = idx;
        document.getElementById('channelPhotoModalTitle').innerHTML =
            '<span class="material-icons" aria-hidden="true">photo_library</span> Fotos';
        renderPhoto();
        openModal('channelPhotoModal');
        rememberLast({ id: state.photos[idx].id, type: 'image' });
    }

    global.ChannelUI = {
        playMusic(id) {
            const item = findItem(id);
            if (!item || item.type !== 'music') return;
            Player.playNow({ id: item.id, name: item.name, url: item.url, folder: item.folder });
            rememberLast(item);
        },
        queueMusic(id) {
            const item = findItem(id);
            if (!item || item.type !== 'music') return;
            Player.addToQueue({ id: item.id, name: item.name, url: item.url, folder: item.folder });
        },
        activate(id) {
            const item = findItem(id);
            if (!item) return;
            if (item.type === 'music') this.playMusic(item.id);
            else if (item.type === 'video') openVideoById(item.id);
            else if (item.type === 'image') openPhotoById(item.id);
            else global.location.href = explorerUrl(item.folder_id);
        },
        openVideo: openVideoById,
        openPhoto: openPhotoById,
        videoGoTo(idx) {
            if (!state.videos.length) return;
            state.videoIndex = (idx + state.videos.length) % state.videos.length;
            renderVideo(true);
        },
        nextVideo() { this.videoGoTo(state.videoIndex + 1); },
        prevVideo() { this.videoGoTo(state.videoIndex - 1); },
        closeVideo() {
            const player = document.getElementById('channelVideoPlayer');
            if (player) { player.pause(); player.removeAttribute('src'); player.load(); }
            closeModal('channelVideoModal');
        },
        photoGoTo(idx) {
            if (!state.photos.length) return;
            state.photoIndex = (idx + state.photos.length) % state.photos.length;
            renderPhoto();
        },
        nextPhoto() { this.photoGoTo(state.photoIndex + 1); },
        prevPhoto() { this.photoGoTo(state.photoIndex - 1); },
        closePhoto() { closeModal('channelPhotoModal'); },
        setTab
    };

    function renderSearchResults(data) {
        const box = document.getElementById('searchResults');
        if (!box) return;
        const results = data.results || [];
        if (!data.query || data.query.length < 2) {
            box.classList.remove('visible');
            box.innerHTML = '';
            return;
        }
        indexItems(results);
        const byType = { music: [], video: [] };
        results.forEach(item => { (byType[item.type] || (byType[item.type] = [])).push(item); });
        let html = '';
        ['music', 'video'].forEach(type => {
            if (!byType[type].length) return;
            html += `<div class="search-section-title">${Api.labelForType(type)}s</div>`;
            html += byType[type].map(item => {
                const action = `ChannelUI.activate(${item.id})`;
                return `<div class="search-result" onclick="${action}">
                    <span class="material-icons" style="color: var(--${type === 'music' ? 'music' : 'video'})">${Api.iconForType(item.type)}</span>
                    <span class="sr-name">${Api.escapeHtml(item.name)}</span>
                    <span class="sr-folder">${Api.escapeHtml(item.folder || '')}</span>
                </div>`;
            }).join('');
        });
        if (!html) html = '<div class="search-empty">Sin coincidencias de música o video.</div>';
        box.innerHTML = html;
        box.classList.add('visible');
    }

    async function runSearch() {
        const input = document.getElementById('channelSearch');
        const clear = document.getElementById('searchClear');
        const q = (input.value || '').trim();
        if (clear) clear.classList.toggle('visible', q.length > 0);
        if (q.length < 2) {
            renderSearchResults({ query: q, results: [] });
            return;
        }
        try {
            const data = await Api.fetchJSON(`/files/search/?q=${encodeURIComponent(q)}&type=media`);
            renderSearchResults(data);
        } catch (err) {
            Api.showStatus(err.message, 'error');
        }
    }

    async function loadLibrary() {
        try {
            const lib = await Api.fetchJSON('/files/library/');
            state.library = lib;
            state.itemIndex.clear();
            indexItems(lib.music);
            indexItems(lib.videos);
            indexItems(lib.images);
            (lib.documents || []).forEach(group => indexItems(group.items));
            const counts = lib.counts || {};
            const setCount = (id, value) => { const el = document.getElementById(id); if (el) el.textContent = value; };
            setCount('countMusic', counts.music || 0);
            setCount('countVideos', counts.videos || 0);
            setCount('countImages', counts.images || 0);
            setCount('countDocuments', counts.documents || 0);
            renderHero();
            renderSections();
        } catch (err) {
            Api.showStatus(err.message || 'No se pudo cargar la biblioteca', 'error');
            const root = document.getElementById('channelSections');
            if (root) root.innerHTML = `<div class="channel-empty">${Api.escapeHtml(err.message || 'Error al cargar la biblioteca')}</div>`;
        }
    }

    document.addEventListener('click', function (event) {
        const nav = event.target.closest('.channel-nav-item[data-tab]');
        if (nav && !nav.getAttribute('href').startsWith('/')) {
            event.preventDefault();
            setTab(nav.dataset.tab);
            return;
        }
        const railMore = event.target.closest('[data-rail-tab]');
        if (railMore) {
            event.preventDefault();
            setTab(railMore.dataset.railTab);
            return;
        }
        if (event.target.classList.contains('channel-modal')) {
            if (event.target.id === 'channelVideoModal') ChannelUI.closeVideo();
            else if (event.target.id === 'channelPhotoModal') ChannelUI.closePhoto();
        }
    });

    document.addEventListener('keydown', function (event) {
        const videoOpen = document.getElementById('channelVideoModal').classList.contains('open');
        const photoOpen = document.getElementById('channelPhotoModal').classList.contains('open');
        if (videoOpen && event.key === 'ArrowRight') { event.preventDefault(); ChannelUI.nextVideo(); return; }
        if (videoOpen && event.key === 'ArrowLeft') { event.preventDefault(); ChannelUI.prevVideo(); return; }
        if (photoOpen && event.key === 'ArrowRight') { event.preventDefault(); ChannelUI.nextPhoto(); return; }
        if (photoOpen && event.key === 'ArrowLeft') { event.preventDefault(); ChannelUI.prevPhoto(); return; }
        if (event.key === 'Escape') {
            if (videoOpen) ChannelUI.closeVideo();
            if (photoOpen) ChannelUI.closePhoto();
            const box = document.getElementById('searchResults');
            if (box) box.classList.remove('visible');
        }
        if (event.key === ' ' && !/^(INPUT|TEXTAREA|BUTTON)$/.test(document.activeElement.tagName) && !videoOpen && !photoOpen) {
            event.preventDefault();
            Player.toggle();
        }
        if (event.key === '/' && !/^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName)) {
            event.preventDefault();
            const search = document.getElementById('channelSearch');
            if (search) search.focus();
        }
        if ((event.key === 'Enter' || event.key === ' ') && document.activeElement.classList.contains('media-card')) {
            event.preventDefault();
            document.activeElement.click();
        }
    });

    document.addEventListener('DOMContentLoaded', function () {
        const input = document.getElementById('channelSearch');
        if (input) {
            input.addEventListener('input', () => {
                clearTimeout(state.searchTimer);
                state.searchTimer = setTimeout(runSearch, 220);
            });
        }
        const clear = document.getElementById('searchClear');
        if (clear) {
            clear.addEventListener('click', () => {
                if (input) input.value = '';
                clear.classList.remove('visible');
                renderSearchResults({ query: '', results: [] });
                if (input) input.focus();
            });
        }
        const toggle = document.getElementById('btnToggleSidebar');
        if (toggle) {
            toggle.addEventListener('click', () => {
                document.getElementById('channelSidebar').classList.toggle('open');
            });
        }
        const hash = (global.location.hash || '').replace('#', '');
        setTab(['inicio', 'music', 'videos', 'images', 'documents', 'cloud'].includes(hash) ? hash : 'inicio');
        loadLibrary();
    });
})(window);
