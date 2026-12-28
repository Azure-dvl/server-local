/* HomeServer Stream — utilidades compartidas */
(function (global) {
    'use strict';

    function getCookie(name) {
        let value = null;
        if (document.cookie && document.cookie !== '') {
            for (const part of document.cookie.split(';')) {
                const cookie = part.trim();
                if (cookie.substring(0, name.length + 1) === (name + '=')) {
                    value = decodeURIComponent(cookie.substring(name.length + 1));
                    break;
                }
            }
        }
        return value;
    }

    async function fetchJSON(url) {
        const resp = await fetch(url, { headers: { 'X-Requested-With': 'XMLHttpRequest' } });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) throw new Error(data.error || 'Error al cargar datos');
        return data;
    }

    function escapeHtml(str) {
        return String(str ?? '').replace(/[&<>"']/g, ch => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[ch]));
    }

    function formatBytes(bytes) {
        if (!bytes || bytes <= 0) return '0 B';
        const units = ['B', 'KB', 'MB', 'GB', 'TB'];
        let i = 0;
        let v = bytes;
        while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
        return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
    }

    function iconForType(type) {
        return {
            music: 'audiotrack',
            video: 'movie',
            image: 'image',
            document: 'article',
            folder: 'folder'
        }[type] || 'insert_drive_file';
    }

    function labelForType(type) {
        return {
            music: 'Música',
            video: 'Video',
            image: 'Foto',
            document: 'Documento',
            folder: 'Carpeta'
        }[type] || 'Archivo';
    }

    function showStatus(message, kind = 'info') {
        const el = document.getElementById('channelStatus');
        if (!el) return;
        el.textContent = message;
        el.className = 'channel-status ' + kind;
        el.style.display = 'block';
        clearTimeout(global.__channelStatusTimer);
        global.__channelStatusTimer = setTimeout(() => { el.style.display = 'none'; }, 3500);
    }

    global.HomeApi = {
        csrftoken: getCookie('csrftoken'),
        getCookie, fetchJSON, escapeHtml, formatBytes,
        iconForType, labelForType, showStatus
    };
})(window);
