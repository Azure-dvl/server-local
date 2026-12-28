/* HomeServer Stream — Fase 2 + 3 + 4 + 5 + 7: rieles interactivos y navegación del canal */
(function (global) {
    'use strict';

    const Api = global.HomeApi;
    const Player = global.HomePlayer;
    const Galleries = global.HomeGalleries;
    const Editor = global.HomeEditor;
    const state = {
        tab: 'inicio',
        library: null,
        itemIndex: new Map(),
        searchTimer: null
    };

    function explorerUrl(folderId) {
        return folderId ? `/files/?file=${folderId}` : '/files/';
    }

    function indexItems(items) {
        (items || []).forEach(item => { if (item && item.id != null) state.itemIndex.set(item.id, item); });
    }
    function findItem(id) { return state.itemIndex.get(Number(id)) || null; }

    function primaryAction(item) {
        if (item.type === 'document') return `ChannelUI.openEditor(${item.id})`;
        return `ChannelUI.activate(${item.id})`;
    }
    function primaryIcon(item) {
        return { music: 'play_arrow', video: 'play_arrow', image: 'photo_library', document: 'edit_note' }[item.type] || 'open_in_new';
    }
    function primaryLabel(item) {
        return { music: 'Reproducir', video: 'Ver video', image: 'Ver foto', document: 'Abrir documento' }[item.type] || 'Abrir';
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
                                <a class="doc-folder-link" href="${explorerUrl(group.folder_id)}" title="Abrir carpeta en el explorador">Explorar</a>
                                <span class="doc-count">${group.items.length} archivo(s)</span>
                            </div>
                            <div class="doc-items">${group.items.map(item => `
                                <div class="doc-item" onclick="ChannelUI.openEditor(${item.id})" tabindex="0" role="button"
                                     title="Abrir ${Api.escapeHtml(item.name)}">
                                    <span class="material-icons" aria-hidden="true">article</span>
                                    <span>${Api.escapeHtml(item.name)}</span>
                                </div>`).join('')}</div>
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
            actions.innerHTML = `<button type="button" class="ch-btn primary" onclick="${primaryAction(featured)}">
                                    <span class="material-icons" aria-hidden="true">${primaryIcon(featured)}</span><span>${primaryLabel(featured)}</span>
                                </button>
                                <a class="ch-btn" href="${explorerUrl(featured.folder_id)}">
                                    <span class="material-icons" aria-hidden="true">folder_open</span><span>Ir a la carpeta</span>
                                </a>`;
        }
    }

    function renderSections() {
        const root = document.getElementById('channelSections');
        if (!root) return;
        const lib = state.library;
        if (!lib) { root.innerHTML = '<div class="channel-empty">Cargando biblioteca...</div>'; return; }
        const tab = state.tab;
        let html = '';
        if (tab === 'inicio') {
            html += railHtml('Música reciente', 'music_note', 'rail-music', lib.music);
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
        }
        root.innerHTML = html || `<div class="channel-empty">Todavía no hay contenido en este canal.</div>`;
    }

    function setTab(tab) {
        state.tab = tab || 'inicio';
        document.querySelectorAll('.channel-nav-item[data-tab]').forEach(el => {
            el.classList.toggle('active', el.dataset.tab === state.tab);
        });
        const cloud = document.getElementById('cloudView');
        const hero = document.getElementById('channelHero');
        const sections = document.getElementById('channelSections');
        const isCloud = state.tab === 'cloud';
        if (cloud) cloud.classList.toggle('visible', isCloud);
        if (hero) hero.style.display = isCloud ? 'none' : '';
        if (sections) sections.style.display = isCloud ? 'none' : '';
        document.getElementById('channelSidebar').classList.remove('open');
        if (global.location.hash !== '#' + state.tab) global.history.replaceState(null, '', '#' + state.tab);
        if (isCloud && global.HomeUpload) {
            global.HomeUpload.loadTargetFolders(document.getElementById('cloudTargetSelect'));
        } else {
            renderSections();
        }
    }

    function rememberLast(item) {
        try { localStorage.setItem('homeserver_last_played_v1', JSON.stringify({ id: item.id, type: item.type })); } catch (_) {}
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
        openEditor(id) {
            const item = findItem(id);
            if (!item) return;
            Editor.open(item.id, item.name);
        },
        activate(id) {
            const item = findItem(id);
            if (!item) return;
            if (item.type === 'music') this.playMusic(item.id);
            else if (item.type === 'video') {
                Galleries.openVideos(state.library.videos, state.library.videos.findIndex(v => v.id === item.id), 'Videos');
                rememberLast(item);
            } else if (item.type === 'image') {
                Galleries.openPhotos(state.library.images, state.library.images.findIndex(p => p.id === item.id), 'Fotos');
                rememberLast(item);
            } else if (item.type === 'document') {
                Editor.open(item.id, item.name);
            } else {
                global.location.href = explorerUrl(item.folder_id);
            }
        },
        reloadLibrary: loadLibrary,
        setTab
    };

    function renderSearchResults(data) {
        const box = document.getElementById('searchResults');
        if (!box) return;
        const results = data.results || [];
        if (!data.query || data.query.length < 2) { box.classList.remove('visible'); box.innerHTML = ''; return; }
        indexItems(results);
        const byType = { music: [], video: [] };
        results.forEach(item => { (byType[item.type] || (byType[item.type] = [])).push(item); });
        let html = '';
        ['music', 'video'].forEach(type => {
            if (!byType[type].length) return;
            html += `<div class="search-section-title">${Api.labelForType(type)}s</div>`;
            html += byType[type].map(item => `
                <div class="search-result" onclick="ChannelUI.activate(${item.id})">
                    <span class="material-icons" style="color: var(--${type === 'music' ? 'music' : 'video'})">${Api.iconForType(item.type)}</span>
                    <span class="sr-name">${Api.escapeHtml(item.name)}</span>
                    <span class="sr-folder">${Api.escapeHtml(item.folder || '')}</span>
                </div>`).join('');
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
        if (q.length < 2) { renderSearchResults({ query: q, results: [] }); return; }
        try {
            renderSearchResults(await Api.fetchJSON(`/files/search/?q=${encodeURIComponent(q)}&type=media`));
        } catch (err) { Api.showStatus(err.message, 'error'); }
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

    document.addEventListener('click', event => {
        const nav = event.target.closest('.channel-nav-item[data-tab], .channel-topbar-actions [data-tab]');
        if (nav && !nav.getAttribute('href').startsWith('/')) { event.preventDefault(); setTab(nav.dataset.tab); return; }
        const railMore = event.target.closest('[data-rail-tab]');
        if (railMore) { event.preventDefault(); setTab(railMore.dataset.railTab); }
        if (!event.target.closest('.channel-search-wrap')) {
            const box = document.getElementById('searchResults');
            if (box) box.classList.remove('visible');
        }
    });

    document.addEventListener('keydown', event => {
        if (event.key === 'Escape') {
            const box = document.getElementById('searchResults');
            if (box) box.classList.remove('visible');
            const sidebar = document.getElementById('channelSidebar');
            if (sidebar) sidebar.classList.remove('open');
        }
        if (event.key === ' ' && !/^(INPUT|TEXTAREA|BUTTON)$/.test(document.activeElement.tagName) &&
            !Galleries.isPhotoOpen() && !Galleries.isVideoOpen() && !Editor.isOpen()) {
            event.preventDefault();
            Player.toggle();
        }
        if (event.key === '/' && !/^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName) && !Editor.isOpen()) {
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
        if (input) input.addEventListener('input', () => {
            clearTimeout(state.searchTimer);
            state.searchTimer = setTimeout(runSearch, 220);
        });
        const clear = document.getElementById('searchClear');
        if (clear) clear.addEventListener('click', () => {
            if (input) input.value = '';
            clear.classList.remove('visible');
            renderSearchResults({ query: '', results: [] });
            if (input) input.focus();
        });
        const toggle = document.getElementById('btnToggleSidebar');
        if (toggle) toggle.addEventListener('click', () => document.getElementById('channelSidebar').classList.toggle('open'));
        const hash = (global.location.hash || '').replace('#', '');
        setTab(['inicio', 'music', 'videos', 'images', 'documents', 'cloud'].includes(hash) ? hash : 'inicio');
        loadLibrary();
    });
})(window);
