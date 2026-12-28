/* HomeServer Stream — reproductor global compartido (canal + explorador clásico) */
(function (global) {
    'use strict';

    const STORAGE_KEY = 'homeserver_playlist_v1';
    const mode = document.getElementById('channelPlayerBar') ? 'channel' : 'classic';

    const CLASSIC_IDS = {
        audio: 'musicAudio', title: 'musicTitle', subtitle: 'musicSubtitle',
        playBtn: 'musicPlayBtn', playIcon: null, playlist: 'playlistItems',
        current: 'musicCurrentTime', duration: 'musicDuration', seek: 'musicSeek',
        panel: 'playlistPanel', bar: 'musicPlayer'
    };
    const CHANNEL_IDS = {
        audio: 'channelAudio', title: 'channelPlayerTitle', subtitle: 'channelPlayerSubtitle',
        playBtn: 'channelPlayBtn', playIcon: 'channelPlayIcon', playlist: 'channelQueueItems',
        current: 'channelCurrentTime', duration: 'channelDuration', seek: 'channelSeek',
        panel: 'channelQueuePanel', bar: 'channelPlayerBar'
    };
    const ids = mode === 'channel' ? CHANNEL_IDS : CLASSIC_IDS;
    const el = key => ids[key] ? document.getElementById(ids[key]) : null;

    let playlist = [];
    let currentIndex = -1;
    let shuffle = false;
    let repeat = 'off'; // off | all | one
    let wasPlayingBeforeVideo = false;

    function notify(message, kind = 'info') {
        if (global.HomeApi && typeof global.HomeApi.showStatus === 'function' &&
            document.getElementById('channelStatus')) {
            global.HomeApi.showStatus(message, kind);
            return;
        }
        if (typeof global.showStatus === 'function') {
            global.showStatus(message, kind);
        }
    }

    function escapeHtml(str) {
        if (global.HomeApi) return global.HomeApi.escapeHtml(str);
        return String(str ?? '').replace(/[&<>"']/g, ch => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[ch]));
    }

    function formatTime(seconds) {
        if (!isFinite(seconds) || seconds < 0) return '0:00';
        const m = Math.floor(seconds / 60);
        const s = Math.floor(seconds % 60);
        return `${m}:${String(s).padStart(2, '0')}`;
    }

    function savePlaylist() {
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(playlist)); } catch (_) {}
    }

    function loadPlaylist() {
        try {
            const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
            playlist = Array.isArray(saved) ? saved.filter(t => t && t.url) : [];
        } catch (_) {
            playlist = [];
        }
    }

    function audio() { return el('audio'); }

    function showPlayer() {
        const bar = el('bar');
        if (!bar) return;
        if (mode === 'channel') {
            bar.classList.remove('hidden');
            const pill = document.getElementById('channelPlayerReopen');
            if (pill) pill.classList.remove('visible');
        } else {
            bar.classList.add('visible');
        }
    }

    function hidePlayer() {
        const bar = el('bar');
        if (!bar) return;
        if (mode === 'channel') {
            bar.classList.add('hidden');
            const pill = document.getElementById('channelPlayerReopen');
            if (pill) pill.classList.toggle('visible', playlist.length > 0);
        } else {
            bar.classList.remove('visible');
        }
    }

    function renderQueue() {
        const list = el('playlist');
        if (!list) return;
        if (!playlist.length) {
            list.innerHTML = mode === 'channel'
                ? '<li class="queue-empty">La lista está vacía</li>'
                : '<li class="playlist-empty">La lista está vacía</li>';
            return;
        }
        if (mode === 'classic') {
            list.innerHTML = '';
            playlist.forEach((track, idx) => {
                const li = document.createElement('li');
                li.className = idx === currentIndex ? 'active' : '';
                li.innerHTML = `
                    <span class="playlist-index">${idx + 1}</span>
                    <span class="playlist-name" data-play-index="${idx}">${escapeHtml(track.name)}</span>
                    <button type="button" class="music-btn" data-remove-index="${idx}" title="Quitar"><span class="material-icons">close</span></button>`;
                list.appendChild(li);
            });
        } else {
            list.innerHTML = playlist.map((track, idx) => `
                <li class="queue-item ${idx === currentIndex ? 'active' : ''}">
                    <span class="queue-index">${idx + 1}</span>
                    <span class="queue-name" data-play-index="${idx}" title="${escapeHtml(track.name)}">${escapeHtml(track.name)}</span>
                    <button type="button" class="queue-action" data-remove-index="${idx}" title="Quitar">
                        <span class="material-icons" aria-hidden="true">close</span>
                    </button>
                </li>`).join('');
        }
    }

    function updateUI() {
        const a = audio();
        const track = currentIndex >= 0 ? playlist[currentIndex] : null;
        const title = el('title');
        const subtitle = el('subtitle');
        if (title) title.textContent = track ? track.name : 'Sin reproducción activa';
        if (subtitle) {
            subtitle.textContent = track
                ? `Pista ${currentIndex + 1} de ${playlist.length}${track.folder ? ' · ' + track.folder : ''}`
                : (mode === 'channel' ? 'Elige una canción para empezar' : 'Reproductor en segundo plano');
        }
        const playIcon = el('playIcon') || (el('playBtn') && el('playBtn').querySelector('.material-icons'));
        if (playIcon) playIcon.textContent = a && !a.paused ? 'pause' : 'play_arrow';
        if (el('playBtn')) el('playBtn').setAttribute('aria-label', a && !a.paused ? 'Pausar' : 'Reproducir');
        const chPlayBtn = document.getElementById('channelPlayBtn');
        if (chPlayBtn) chPlayBtn.setAttribute('aria-label', a && !a.paused ? 'Pausar' : 'Reproducir');
        const shuffleBtn = document.getElementById('channelShuffleBtn');
        if (shuffleBtn) {
            shuffleBtn.classList.toggle('active', shuffle);
            shuffleBtn.setAttribute('aria-pressed', String(shuffle));
        }
        const repeatBtn = document.getElementById('channelRepeatBtn');
        if (repeatBtn) {
            repeatBtn.classList.toggle('active', repeat !== 'off');
            repeatBtn.setAttribute('aria-pressed', String(repeat !== 'off'));
            repeatBtn.title = repeat === 'off' ? 'Repetir: off' : (repeat === 'one' ? 'Repetir: una canción' : 'Repetir: lista');
            const icon = repeatBtn.querySelector('.material-icons');
            if (icon) icon.textContent = repeat === 'one' ? 'repeat_one' : 'repeat';
        }
        renderQueue();
    }

    function loadIndex(idx, autoplay = true) {
        if (idx < 0 || idx >= playlist.length) return;
        currentIndex = idx;
        const track = playlist[idx];
        const a = audio();
        if (!a) return;
        a.src = track.url;
        a.load();
        updateUI();
        showPlayer();
        if (autoplay) {
            a.play().catch(() => notify('El navegador bloqueó la reproducción automática. Pulsa play.', 'info'));
        }
    }

    function playNow(item) {
        if (!item || !item.url) return;
        let idx = playlist.findIndex(t => t.url === item.url);
        if (idx < 0) {
            playlist.push({ id: item.id, name: item.name, url: item.url, folder: item.folder || '' });
            idx = playlist.length - 1;
            savePlaylist();
        }
        loadIndex(idx);
    }

    function addToQueue(item) {
        if (!item || !item.url) return;
        if (playlist.some(t => t.url === item.url)) {
            notify('Ya está en la lista de reproducción.', 'info');
            return;
        }
        playlist.push({ id: item.id, name: item.name, url: item.url, folder: item.folder || '' });
        savePlaylist();
        if (currentIndex < 0) loadIndex(playlist.length - 1);
        else updateUI();
        showPlayer();
        notify('Añadido a la lista de reproducción.', 'success');
    }

    async function playFolderAudio(folderId) {
        try {
            const resp = await fetch(`/files/folder-audio/${folderId}/`);
            const data = await resp.json().catch(() => ({}));
            if (!resp.ok || data.error) throw new Error(data.error || 'No se pudo cargar la carpeta');
            const tracks = data.tracks || [];
            if (!tracks.length) {
                notify('No hay archivos de audio en esta carpeta.', 'info');
                return;
            }
            let firstNew = -1;
            tracks.forEach(t => {
                if (!playlist.some(p => p.url === t.url)) {
                    if (firstNew < 0) firstNew = playlist.length;
                    playlist.push({ id: t.id, name: t.name, url: t.url });
                }
            });
            savePlaylist();
            if (firstNew >= 0) loadIndex(firstNew);
            else if (currentIndex < 0) loadIndex(0);
            else updateUI();
            showPlayer();
            notify(`${tracks.length} pista(s) añadidas a la lista.`, 'success');
        } catch (err) {
            notify(err.message || 'Error al cargar audio de la carpeta', 'error');
        }
    }

    function toggle() {
        const a = audio();
        if (!a || !playlist.length) return;
        if (currentIndex < 0) { loadIndex(0); return; }
        if (a.paused) a.play().catch(() => notify('No se pudo reproducir.', 'error'));
        else a.pause();
    }

    function next(auto = false) {
        if (!playlist.length) return;
        const a = audio();
        if (auto && repeat === 'one' && a) { a.currentTime = 0; a.play().catch(() => {}); return; }
        let idx;
        if (shuffle && playlist.length > 1) {
            do { idx = Math.floor(Math.random() * playlist.length); } while (idx === currentIndex);
        } else {
            idx = currentIndex + 1;
            if (idx >= playlist.length) {
                if (repeat === 'all') idx = 0;
                else if (a) { a.pause(); a.currentTime = 0; updateUI(); return; }
                else return;
            }
        }
        loadIndex(idx);
    }

    function prev() {
        const a = audio();
        if (a && a.currentTime > 3) { a.currentTime = 0; return; }
        if (!playlist.length) return;
        loadIndex(Math.max(0, currentIndex - 1));
    }

    function pause() {
        const a = audio();
        if (a && !a.paused) a.pause();
    }

    function pauseForVideo() {
        const a = audio();
        wasPlayingBeforeVideo = !!(a && !a.paused);
        pause();
    }

    function removeFromQueue(idx) {
        const a = audio();
        if (idx < 0 || idx >= playlist.length) return;
        playlist.splice(idx, 1);
        if (idx === currentIndex) {
            if (a) { a.pause(); a.removeAttribute('src'); }
            currentIndex = -1;
        } else if (idx < currentIndex) {
            currentIndex--;
        }
        savePlaylist();
        updateUI();
    }

    function clearQueue() {
        const a = audio();
        if (a) { a.pause(); a.removeAttribute('src'); }
        playlist = [];
        currentIndex = -1;
        savePlaylist();
        updateUI();
    }

    function toggleQueuePanel() {
        const panel = el('panel');
        if (panel) panel.classList.toggle('open');
    }

    function setVolume(value) {
        const a = audio();
        if (a) a.volume = Math.max(0, Math.min(1, Number(value)));
    }

    function toggleShuffle() { shuffle = !shuffle; updateUI(); }
    function cycleRepeat() { repeat = repeat === 'off' ? 'all' : (repeat === 'all' ? 'one' : 'off'); updateUI(); }

    function bindEvents() {
        const a = audio();
        if (a) {
            a.addEventListener('ended', () => next(true));
            a.addEventListener('play', () => { updateUI(); showPlayer(); });
            a.addEventListener('pause', updateUI);
            a.addEventListener('timeupdate', () => {
                const cur = el('current');
                const dur = el('duration');
                const seek = el('seek');
                if (cur) cur.textContent = formatTime(a.currentTime);
                if (isFinite(a.duration)) {
                    if (dur) dur.textContent = formatTime(a.duration);
                    if (seek) seek.value = (a.currentTime / a.duration) * 100;
                }
            });
            const seek = el('seek');
            if (seek) seek.addEventListener('input', e => {
                if (isFinite(a.duration)) a.currentTime = (Number(e.target.value) / 100) * a.duration;
            });
            const volume = document.getElementById('channelVolume');
            if (volume) volume.addEventListener('input', e => setVolume(e.target.value));
        }
        const list = el('playlist');
        if (list) {
            list.addEventListener('click', e => {
                const play = e.target.closest('[data-play-index]');
                if (play) { loadIndex(Number(play.dataset.playIndex)); return; }
                const rm = e.target.closest('[data-remove-index]');
                if (rm) { e.stopPropagation(); removeFromQueue(Number(rm.dataset.removeIndex)); }
            });
        }
        const byId = (id, fn) => { const node = document.getElementById(id); if (node) node.addEventListener('click', fn); };
        byId('channelPlayBtn', toggle);
        byId('musicPlayBtn', toggle);
        byId('channelPrevBtn', prev);
        byId('channelNextBtn', () => next(false));
        byId('channelQueueBtn', toggleQueuePanel);
        byId('channelShuffleBtn', toggleShuffle);
        byId('channelRepeatBtn', cycleRepeat);
        byId('channelClosePlayerBtn', hidePlayer);
        byId('channelPlayerReopen', showPlayer);
        byId('channelClearQueueBtn', clearQueue);
        byId('playlistPanel', e => { if (e.target.id === 'playlistPanel') toggleQueuePanel(); });

        if (mode === 'classic') {
            // Compatibilidad con los manejadores onclick del explorador clásico
            global.musicToggle = toggle;
            global.musicNext = () => next(false);
            global.musicPrev = prev;
            global.musicLoadIndex = loadIndex;
            global.musicPlayIndex = loadIndex;
            global.removeFromPlaylist = removeFromQueue;
            global.clearPlaylist = clearQueue;
            global.togglePlaylistPanel = toggleQueuePanel;
            global.closeMusicPlayer = hidePlayer;
            global.revealMusicPlayer = showPlayer;
            global.showMusicPlayerIfNeeded = () => { if (playlist.length) showPlayer(); };
            global.addAudioToQueue = (id, name) => addToQueue({ id, name, url: `/files/stream-audio/${id}/` });
            global.playAudioNow = (id, name) => playNow({ id, name, url: `/files/stream-audio/${id}/` });
            global.playFolderAudio = playFolderAudio;
            global.formatTime = formatTime;

            // Pausa automática al abrir un video (ya existía en index.html)
            ['openVideoModal', 'openVideoGalleryModal', 'openCurrentVideoGalleryAt'].forEach(fn => {
                const original = global[fn];
                if (typeof original === 'function') {
                    global[fn] = function () {
                        pauseForVideo();
                        return original.apply(this, arguments);
                    };
                }
            });
        }
    }

    loadPlaylist();
    bindEvents();
    updateUI();
    if (mode === 'classic' && playlist.length) showPlayer();

    global.HomePlayer = {
        mode,
        playNow, addToQueue, playFolderAudio, toggle, next, prev, pause, pauseForVideo,
        loadIndex, removeFromQueue, clearQueue, toggleQueuePanel, toggleShuffle,
        cycleRepeat, setVolume, showPlayer, hidePlayer, updateUI,
        getQueue: () => playlist.slice(),
        isPlaying: () => { const a = audio(); return !!(a && !a.paused); }
    };
})(window);
