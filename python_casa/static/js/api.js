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

    async function fetchJSON(url, options) {
        const opts = options || {};
        const headers = Object.assign({ 'X-Requested-With': 'XMLHttpRequest' }, opts.headers || {});
        if (opts.method && opts.method.toUpperCase() !== 'GET') {
            headers['X-CSRFToken'] = getCookie('csrftoken') || '';
        }
        const resp = await fetch(url, Object.assign({}, opts, { headers }));
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
            const err = new Error(data.error || 'Error al cargar datos');
            err.status = resp.status;
            err.data = data;
            throw err;
        }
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
        const el = document.getElementById('channelStatus') || document.getElementById('statusMessage');
        if (!el) return;
        if (el.id === 'statusMessage') {
            el.textContent = message;
            el.className = 'status-message ' + (kind === 'error' ? 'error' : kind === 'success' ? 'success' : '');
            el.style.display = 'block';
            clearTimeout(global.__channelStatusTimer);
            global.__channelStatusTimer = setTimeout(() => { el.style.display = 'none'; }, 3500);
            return;
        }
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
