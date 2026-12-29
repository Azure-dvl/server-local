/* HomeServer Stream — galerías unificadas de fotos y videos (canal + explorador) */
(function (global) {
    'use strict';

    const Api = global.HomeApi;
    const mode = document.getElementById('channelVideoModal') ? 'channel' : 'classic';
    const state = {
        photos: [], photoIndex: 0, slideshow: false, slideshowTimer: null,
        videos: [], videoIndex: 0
    };

    const UI = mode === 'channel' ? {
        photoModal: 'channelPhotoModal', photoTitle: 'channelPhotoModalTitle',
        photoImg: 'channelPhotoImage', photoName: 'channelPhotoName',
        photoCounter: 'channelPhotoCounter', photoStrip: 'channelPhotoStrip',
        photoSlideshow: 'channelSlideshowBtn',
        videoModal: 'channelVideoModal', videoTitle: 'channelVideoModalTitle',
        videoPlayer: 'channelVideoPlayer', videoName: 'channelVideoName',
        videoCounter: 'channelVideoCounter', videoStrip: 'channelVideoStrip',
        videoSlideshow: null
    } : {
        photoModal: 'galleryModal', photoTitle: 'galleryModalTitle',
        photoImg: 'galleryImage', photoName: 'galleryName',
        photoCounter: 'galleryCounter', photoStrip: 'galleryStrip',
        photoSlideshow: 'gallerySlideshowBtn',
        videoModal: 'videoGalleryModal', videoTitle: 'videoGalleryModalTitle',
        videoPlayer: 'videoGalleryPlayer', videoName: 'videoGalleryName',
        videoCounter: 'videoGalleryCounter', videoStrip: 'videoGalleryStrip',
        videoSlideshow: null
    };
    const el = key => UI[key] ? document.getElementById(UI[key]) : null;

    function showOverlay(id) {
        const node = document.getElementById(id);
        if (!node) return;
        if (mode === 'channel') {
            node.classList.add('open');
            node.setAttribute('aria-hidden', 'false');
        } else if (typeof global.openModal === 'function') {
            global.openModal(id);
        } else {
            node.style.display = 'flex';
        }
        document.body.classList.add('modal-open');
    }
    function hideOverlay(id) {
        const node = document.getElementById(id);
        if (!node) return;
        if (mode === 'channel') {
            node.classList.remove('open');
            node.setAttribute('aria-hidden', 'true');
        } else if (typeof global.closeModal === 'function') {
            global.closeModal(id);
        } else {
            node.style.display = 'none';
        }
        if (!document.querySelector('.channel-modal.open') &&
            !document.querySelector('.modal-overlay[style*="flex"]')) {
            document.body.classList.remove('modal-open');
        }
    }
    function isOpen(id) {
        const node = document.getElementById(id);
        if (!node) return false;
        return mode === 'channel' ? node.classList.contains('open') : node.style.display === 'flex';
    }

    function escapeHtml(str) {
        return Api ? Api.escapeHtml(str) : String(str ?? '').replace(/[&<>"']/g, c => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[c]));
    }
    function notify(msg, kind = 'info') {
        if (Api && document.getElementById('channelStatus')) Api.showStatus(msg, kind);
        else if (typeof global.showStatus === 'function') global.showStatus(msg, kind);
    }

    async function fetchFolder(kind, folderId) {
        const endpoint = kind === 'photos' ? 'folder-images' : 'folder-videos';
        const key = kind === 'photos' ? 'images' : 'videos';
        const resp = await fetch(`/files/${endpoint}/${folderId}/`);
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || data.error) throw new Error(data.error || 'No se pudo cargar la galería');
        return { items: data[key] || [], folder: data.folder || (kind === 'photos' ? 'Fotos' : 'Videos') };
    }

    // ---------- Fotos ----------
    function stopSlideshow() {
        clearInterval(state.slideshowTimer);
        state.slideshowTimer = null;
        state.slideshow = false;
        const btn = el('photoSlideshow');
        if (btn) {
            const icon = btn.querySelector('.material-icons');
            if (icon) icon.textContent = 'slideshow';
            btn.classList.remove('active');
        }
    }

    function toggleSlideshow() {
        if (state.slideshow) { stopSlideshow(); return; }
        if (state.photos.length < 2) return;
        state.slideshow = true;
        const btn = el('photoSlideshow');
        if (btn) {
            const icon = btn.querySelector('.material-icons');
            if (icon) icon.textContent = 'pause';
            btn.classList.add('active');
        }
        state.slideshowTimer = setInterval(() => photoGoTo(state.photoIndex + 1), 3500);
    }

    function renderPhoto() {
        const photo = state.photos[state.photoIndex];
        if (!photo) return;
        const img = el('photoImg');
        if (img) { img.src = photo.url; img.alt = photo.name || ''; }
        const name = el('photoName');
        if (name) name.textContent = photo.name || '';
        const counter = el('photoCounter');
        if (counter) counter.textContent = `${state.photoIndex + 1} / ${state.photos.length}`;
        const strip = el('photoStrip');
        if (strip) {
            strip.innerHTML = state.photos.map((p, i) => `
                <button type="button" class="${mode === 'channel' ? 'channel-thumb' : 'gallery-thumb'} ${i === state.photoIndex ? 'active' : ''}"
                        data-gallery-index="${i}" title="${escapeHtml(p.name)}">
                    <img src="${p.url}" alt="${escapeHtml(p.name)}" loading="lazy">
                </button>`).join('');
            const active = strip.querySelector('.active');
            if (active) active.scrollIntoView({ block: 'nearest', inline: 'center' });
        }
    }

    function photoGoTo(idx) {
        if (!state.photos.length) return;
        state.photoIndex = (idx + state.photos.length) % state.photos.length;
        renderPhoto();
    }

    function openPhotos(items, index = 0, title = 'Fotos') {
        state.photos = items || [];
        if (!state.photos.length) { notify('No hay fotos para mostrar.', 'info'); return; }
        state.photoIndex = Math.max(0, Math.min(index, state.photos.length - 1));
        const head = el('photoTitle');
        if (head) head.innerHTML = '<span class="material-icons" aria-hidden="true">photo_library</span> ' + escapeHtml(title);
        renderPhoto();
        showOverlay(UI.photoModal);
    }

    function closePhotos() {
        stopSlideshow();
        const img = el('photoImg');
        if (img) img.src = '';
        hideOverlay(UI.photoModal);
    }

    async function openFolderPhotos(folderId, startId = null) {
        try {
            const data = await fetchFolder('photos', folderId);
            const idx = startId != null ? data.items.findIndex(p => p.id === Number(startId)) : 0;
            openPhotos(data.items, idx < 0 ? 0 : idx, data.folder);
        } catch (err) {
            notify(err.message || 'Error al abrir galería', 'error');
        }
    }

    // ---------- Videos ----------
    function renderVideo(autoplay = true) {
        const video = state.videos[state.videoIndex];
        if (!video) return;
        const player = el('videoPlayer');
        if (player) {
            player.pause();
            player.src = video.url;
            player.load();
            if (autoplay) player.play().catch(() => {});
        }
        const name = el('videoName');
        if (name) name.textContent = video.name || '';
        const counter = el('videoCounter');
        if (counter) counter.textContent = `${state.videoIndex + 1} / ${state.videos.length}`;
        const strip = el('videoStrip');
        if (strip) {
            strip.innerHTML = state.videos.map((v, i) => `
                <button type="button" class="${mode === 'channel' ? 'channel-thumb video' : 'gallery-thumb video-thumb'} ${i === state.videoIndex ? 'active' : ''}"
                        data-gallery-index="${i}" title="${escapeHtml(v.name)}">
                    <span class="material-icons" aria-hidden="true">movie</span>
                    <span class="${mode === 'channel' ? 'thumb-name' : 'video-thumb-name'}">${escapeHtml(v.name)}</span>
                </button>`).join('');
            const active = strip.querySelector('.active');
            if (active) active.scrollIntoView({ block: 'nearest', inline: 'center' });
        }
    }

    function videoGoTo(idx, autoplay = true) {
        if (!state.videos.length) return;
        state.videoIndex = (idx + state.videos.length) % state.videos.length;
        renderVideo(autoplay);
    }

    function openVideos(items, index = 0, title = 'Videos') {
        state.videos = items || [];
        if (!state.videos.length) { notify('No hay videos para mostrar.', 'info'); return; }
        if (global.HomePlayer) global.HomePlayer.pauseForVideo();
        state.videoIndex = Math.max(0, Math.min(index, state.videos.length - 1));
        const head = el('videoTitle');
        if (head) head.innerHTML = '<span class="material-icons" aria-hidden="true">movie</span> ' + escapeHtml(title);
        renderVideo(true);
        showOverlay(UI.videoModal);
    }

    function closeVideos() {
        const player = el('videoPlayer');
        if (player) { player.pause(); player.removeAttribute('src'); player.load(); }
        hideOverlay(UI.videoModal);
    }

    async function openFolderVideos(folderId, startId = null) {
        try {
            const data = await fetchFolder('videos', folderId);
            const idx = startId != null ? data.items.findIndex(v => v.id === Number(startId)) : 0;
            openVideos(data.items, idx < 0 ? 0 : idx, data.folder);
        } catch (err) {
            notify(err.message || 'Error al abrir galería de videos', 'error');
        }
    }

    // Al terminar un video en el canal, pasar automáticamente al siguiente (estilo YouTube)
    const videoPlayer = el('videoPlayer');
    if (videoPlayer) {
        videoPlayer.addEventListener('ended', () => {
            if (mode === 'channel' && state.videos.length > 1) videoGoTo(state.videoIndex + 1, true);
        });
    }

    // ---------- Eventos compartidos ----------
    document.addEventListener('click', event => {
        const thumb = event.target.closest('[data-gallery-index]');
        if (thumb) {
            const idx = Number(thumb.dataset.galleryIndex);
            const pStrip = el('photoStrip');
            const vStrip = el('videoStrip');
            if (pStrip && thumb.closest(pStrip)) photoGoTo(idx);
            else if (vStrip && thumb.closest(vStrip)) videoGoTo(idx);
            return;
        }
        if (event.target.id === 'gallerySlideshowBtn' || event.target.id === 'channelSlideshowBtn') {
            toggleSlideshow();
            return;
        }
        if (event.target === el('photoModal')) closePhotos();
        if (event.target === el('videoModal')) closeVideos();
    });

    document.addEventListener('keydown', event => {
        const photosOpen = isOpen(UI.photoModal);
        const videosOpen = isOpen(UI.videoModal);
        if (photosOpen && event.key === 'ArrowRight') { event.preventDefault(); photoGoTo(state.photoIndex + 1); }
        else if (photosOpen && event.key === 'ArrowLeft') { event.preventDefault(); photoGoTo(state.photoIndex - 1); }
        else if (videosOpen && event.key === 'ArrowRight') { event.preventDefault(); videoGoTo(state.videoIndex + 1); }
        else if (videosOpen && event.key === 'ArrowLeft') { event.preventDefault(); videoGoTo(state.videoIndex - 1); }
        else if (event.key === 'Escape') {
            if (photosOpen) closePhotos();
            if (videosOpen) closeVideos();
        }
    });

    global.HomeGalleries = {
        mode, openPhotos, closePhotos, photoGoTo, photoPrev: () => photoGoTo(state.photoIndex - 1),
        photoNext: () => photoGoTo(state.photoIndex + 1), toggleSlideshow, stopSlideshow,
        openVideos, closeVideos, videoGoTo: idx => videoGoTo(idx),
        videoPrev: () => videoGoTo(state.videoIndex - 1), videoNext: () => videoGoTo(state.videoIndex + 1),
        fetchFolder, openFolderPhotos, openFolderVideos,
        isPhotoOpen: () => isOpen(UI.photoModal),
        isVideoOpen: () => isOpen(UI.videoModal)
    };

    if (mode === 'classic') {
        // Compatibilidad con los manejadores inline del explorador clásico
        global.fetchGalleryImages = () => fetchFolder('photos', global.currentFolderId());
        global.fetchGalleryVideos = () => fetchFolder('videos', global.currentFolderId());
        global.openGalleryModal = () => openFolderPhotos(global.currentFolderId());
        global.openCurrentGalleryAt = id => openFolderPhotos(global.currentFolderId(), id);
        global.renderGallery = renderPhoto;
        global.galleryGoTo = idx => photoGoTo(idx);
        global.galleryPrev = () => photoGoTo(state.photoIndex - 1);
        global.galleryNext = () => photoGoTo(state.photoIndex + 1);
        global.closeGalleryModal = closePhotos;
        global.openVideoGalleryModal = () => openFolderVideos(global.currentFolderId());
        global.openCurrentVideoGalleryAt = id => openFolderVideos(global.currentFolderId(), id);
        global.renderVideoGallery = () => renderVideo(true);
        global.videoGalleryGoTo = idx => videoGoTo(idx);
        global.videoGalleryPrev = () => videoGoTo(state.videoIndex - 1);
        global.videoGalleryNext = () => videoGoTo(state.videoIndex + 1);
        global.closeVideoGalleryModal = closeVideos;
    }
})(window);
