/* HomeServer Stream — Fase 0 + 1: shell del canal y feeds */
(function (global) {
    'use strict';

    const Api = global.HomeApi;
    const state = {
        tab: 'inicio',
        library: null,
        searchTimer: null
    };

    function explorerUrl(folderId) {
        return folderId ? `/files/?file=${folderId}` : '/files/';
    }

    function cardHtml(item) {
        const cover = item.type === 'image'
            ? `<img src="${item.url}" alt="${Api.escapeHtml(item.name)}" loading="lazy">`
            : `<span class="material-icons" aria-hidden="true">${Api.iconForType(item.type)}</span>`;
        return `<article class="media-card" data-open-url="${explorerUrl(item.folder_id)}" tabindex="0" role="button"
                    title="Abrir carpeta de ${Api.escapeHtml(item.name)}">
                    <div class="card-cover ${Api.escapeHtml(item.type)}">
                        ${cover}
                        <span class="card-type-badge">${Api.labelForType(item.type)}</span>
                    </div>
                    <div class="card-body">
                        <div class="card-name" title="${Api.escapeHtml(item.name)}">${Api.escapeHtml(item.name)}</div>
                        <div class="card-meta">${Api.formatBytes(item.size)}</div>
                        <div class="card-folder"><span class="material-icons" aria-hidden="true">folder</span>${Api.escapeHtml(item.folder || 'Sin carpeta')}</div>
                    </div>
                </article>`;
    }

    function railHtml(title, icon, cssClass, items) {
        if (!items || !items.length) return '';
        return `<section class="channel-rail">
                    <div class="rail-header">
                        <h2 class="rail-title ${cssClass}"><span class="material-icons" aria-hidden="true">${icon}</span>${title}</h2>
                        <a class="rail-more" href="${explorerUrl(items[0].folder_id)}">Explorar →</a>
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
                                <div class="doc-item" data-open-url="${explorerUrl(group.folder_id)}" tabindex="0" role="button"
                                     title="Abrir ${Api.escapeHtml(item.name)}">
                                    <span class="material-icons" aria-hidden="true">article</span>
                                    <span>${Api.escapeHtml(item.name)}</span>
                                </div>`).join('')}</div>
                        </div>`).join('')}</div>
                </section>`;
    }

    function renderHero() {
        const lib = state.library || {};
        const featured = (lib.music && lib.music[0]) || (lib.videos && lib.videos[0]) ||
                         (lib.images && lib.images[0]) || (lib.documents && lib.documents[0] && lib.documents[0].items[0]);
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
        if (actions) {
            actions.innerHTML = featured
                ? `<a class="ch-btn primary" data-open-url="${explorerUrl(featured.folder_id)}">
                       <span class="material-icons" aria-hidden="true">play_arrow</span><span>Abrir ubicación</span>
                   </a>`
                : `<a class="ch-btn primary" href="/files/">
                       <span class="material-icons" aria-hidden="true">folder_open</span><span>Explorar archivos</span>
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
        } else if (tab === 'cloud') {
            html += `<div class="channel-empty">
                        La subida masiva por chunks y la cola en la nube se activan en la Fase 6.
                        Mientras tanto puedes subir archivos y carpetas desde el
                        <a href="/files/" style="color: var(--accent);">Explorador clásico</a>.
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

    function renderSearchResults(data) {
        const box = document.getElementById('searchResults');
        if (!box) return;
        const results = data.results || [];
        if (!data.query || data.query.length < 2) {
            box.classList.remove('visible');
            box.innerHTML = '';
            return;
        }
        const byType = { music: [], video: [], image: [], document: [] };
        results.forEach(item => { (byType[item.type] || (byType[item.type] = [])).push(item); });
        let html = '';
        ['music', 'video'].forEach(type => {
            if (!byType[type].length) return;
            html += `<div class="search-section-title">${Api.labelForType(type)}s</div>`;
            html += byType[type].map(item => `
                <div class="search-result" data-open-url="${explorerUrl(item.folder_id)}">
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
        const opener = event.target.closest('[data-open-url]');
        if (opener) {
            global.location.href = opener.dataset.openUrl;
        }
    });

    document.addEventListener('keydown', function (event) {
        if (event.key === '/' && !/^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName)) {
            event.preventDefault();
            const search = document.getElementById('channelSearch');
            if (search) search.focus();
        }
        if (event.key === 'Escape') {
            const box = document.getElementById('searchResults');
            if (box) box.classList.remove('visible');
        }
        if ((event.key === 'Enter' || event.key === ' ') && document.activeElement.hasAttribute('data-open-url')) {
            event.preventDefault();
            global.location.href = document.activeElement.dataset.openUrl;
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
