/* HomeServer Stream — rieles interactivos, vista completa, búsqueda y colas */
(function (global) {
  "use strict";

  const Api = global.HomeApi;
  const Player = global.HomePlayer;
  const Galleries = global.HomeGalleries;
  const Editor = global.HomeEditor;
  const VIDEO_QUEUE_KEY = "homeserver_video_queue_v1";
  const state = {
    tab: "inicio",
    library: null,
    fullLibrary: null,
    fullType: null,
    itemIndex: new Map(),
    searchTimer: null,
    videoQueue: [],
  };

  function explorerUrl(folderId) {
    return folderId ? `/files/?file=${folderId}` : "/files/";
  }

  function indexItems(items) {
    (items || []).forEach((item) => {
      if (item && item.id != null) state.itemIndex.set(item.id, item);
    });
  }
  function findItem(id) {
    return state.itemIndex.get(Number(id)) || null;
  }

  function primaryAction(item) {
    if (item.type === "document") return `ChannelUI.openEditor(${item.id})`;
    return `ChannelUI.activate(${item.id})`;
  }
  function primaryIcon(item) {
    return (
      {
        music: "play_arrow",
        video: "play_arrow",
        image: "photo_library",
        document: "edit_note",
      }[item.type] || "open_in_new"
    );
  }
  function primaryLabel(item) {
    return (
      {
        music: "Reproducir",
        video: "Ver video",
        image: "Ver foto",
        document: "Abrir documento",
      }[item.type] || "Abrir"
    );
  }

  function cardHtml(item) {
    const cover =
      item.type === "image"
        ? `<img src="${item.url}" alt="${Api.escapeHtml(item.name)}" loading="lazy">`
        : `<span class="material-icons" aria-hidden="true">${Api.iconForType(item.type)}</span>`;
    let queueBtn = "";
    if (item.type === "music") {
      queueBtn = `<button type="button" class="card-action round" onclick="event.stopPropagation(); ChannelUI.queueMusic(${item.id})" title="Añadir a la lista de música"><span class="material-icons">queue_music</span></button>`;
    } else if (item.type === "video") {
      queueBtn = `<button type="button" class="card-action round" onclick="event.stopPropagation(); ChannelUI.queueVideo(${item.id})" title="Añadir a la cola de videos"><span class="material-icons">queue_music</span></button>`;
    }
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
                        <div class="card-folder"><span class="material-icons" aria-hidden="true">folder</span>${Api.escapeHtml(item.folder || "Sin carpeta")}</div>
                    </div>
                </article>`;
  }

  const TAB_FOR_TYPE = {
    music: "music",
    video: "videos",
    image: "images",
    document: "documents",
  };
  const TITLE_FOR_TYPE = {
    music: "Música",
    video: "Videos",
    image: "Fotos",
    document: "Documentos",
  };

  function railHtml(title, icon, cssClass, items, fullType) {
    if (!items || !items.length) return "";
    return `<section class="channel-rail">
                    <div class="rail-header">
                        <h2 class="rail-title ${cssClass}"><span class="material-icons" aria-hidden="true">${icon}</span>${title}</h2>
                        <button type="button" class="rail-more" data-rail-full="${fullType}">Ver todo →</button>
                    </div>
                    <div class="rail-scroll">${items.map(cardHtml).join("")}</div>
                </section>`;
  }

  function docGroupsHtml(groups, limitGroups) {
    if (!groups || !groups.length) return "";
    const visible = limitGroups ? groups.slice(0, limitGroups) : groups;
    return `<section class="channel-rail">
                    <div class="rail-header">
                        <h2 class="rail-title rail-document"><span class="material-icons" aria-hidden="true">description</span>Documentos por carpeta</h2>
                        ${limitGroups ? '<button type="button" class="rail-more" data-rail-full="document">Ver todo →</button>' : ""}
                    </div>
                    <div class="doc-groups">${visible
                      .map(
                        (group) => `
                        <div class="doc-group">
                            <div class="doc-group-header">
                                <span class="material-icons" aria-hidden="true">folder</span>
                                <span>${Api.escapeHtml(group.folder)}</span>
                                <a class="doc-folder-link" href="${explorerUrl(group.folder_id)}" title="Abrir carpeta en el explorador">Explorar</a>
                                <span class="doc-count">${group.items.length} archivo(s)</span>
                            </div>
                            <div class="doc-items">${group.items
                              .map(
                                (item) => `
                                <div class="doc-item" onclick="ChannelUI.openEditor(${item.id})" tabindex="0" role="button"
                                     title="Abrir ${Api.escapeHtml(item.name)}">
                                    <span class="material-icons" aria-hidden="true">article</span>
                                    <span>${Api.escapeHtml(item.name)}</span>
                                </div>`,
                              )
                              .join("")}</div>
                        </div>`,
                      )
                      .join("")}</div>
                </section>`;
  }

  function renderHero() {
    const lib = state.library || {};
    let featured =
      (lib.music && lib.music[0]) ||
      (lib.videos && lib.videos[0]) ||
      (lib.images && lib.images[0]) ||
      (lib.documents && lib.documents[0] && lib.documents[0].items[0]);
    let fromLastPlayed = false;
    try {
      const last = JSON.parse(
        localStorage.getItem("homeserver_last_played_v1") || "null",
      );
      if (last) {
        const pool = [
          ...(lib.music || []),
          ...(lib.videos || []),
          ...(lib.images || []),
        ];
        const match = pool.find(
          (x) => x.id === last.id && x.type === last.type,
        );
        if (match) {
          featured = match;
          fromLastPlayed = true;
        }
      }
    } catch (_) {}
    const hero = document.getElementById("channelHero");
    if (!hero) return;
    hero.className =
      "channel-hero" + (featured ? ` hero-${featured.type}` : "");
    const art = hero.querySelector(".channel-hero-art");
    if (art) art.remove();
    if (featured && featured.type === "image") {
      const img = document.createElement("img");
      img.className = "channel-hero-art";
      img.src = featured.url;
      img.alt = "";
      hero.insertBefore(img, hero.firstChild);
    }
    document.getElementById("heroBadge").textContent = featured
      ? fromLastPlayed
        ? "Última reproducción"
        : `Destacado · ${Api.labelForType(featured.type)}`
      : "HomeServer Stream";
    document.getElementById("heroTitle").textContent = featured
      ? featured.name
      : "Tu biblioteca, como un canal";
    document.getElementById("heroMeta").textContent = featured
      ? `Carpeta: ${featured.folder || "Sin carpeta"} · ${Api.formatBytes(featured.size)}`
      : "Música, videos, fotos y documentos servidos desde tu propio equipo.";
    const actions = hero.querySelector(".channel-hero-actions");
    if (actions && featured) {
      actions.innerHTML = `<button type="button" class="ch-btn primary" onclick="${primaryAction(featured)}">
                                    <span class="material-icons" aria-hidden="true">${primaryIcon(featured)}</span><span>${primaryLabel(featured)}</span>
                                </button>
                                <a class="ch-btn" href="${explorerUrl(featured.folder_id)}">
                                    <span class="material-icons" aria-hidden="true">folder_open</span><span>Ir a la carpeta</span>
                                </a>`;
    }
  }

  function itemsOfType(lib, type) {
    if (!lib) return [];
    if (type === "document")
      return (lib.documents || []).flatMap((group) => group.items || []);
    return (
      lib[{ music: "music", video: "videos", image: "images" }[type]] || []
    );
  }

  function isRecent(item, days) {
    if (!item || item.mtime == null) return false;
    const ageMs = Date.now() - Number(item.mtime) * 1000;
    return ageMs >= 0 && ageMs <= days * 24 * 60 * 60 * 1000;
  }
  function recentItems(items, days = 7) {
    return (items || []).filter((item) => isRecent(item, days));
  }

  function groupedByFolderHtml(items, type) {
    const groups = new Map();
    (items || []).forEach((item) => {
      const key = item.folder_id || "nofolder:" + (item.folder || "");
      if (!groups.has(key))
        groups.set(key, {
          folder: item.folder || "Sin carpeta",
          folder_id: item.folder_id || null,
          items: [],
        });
      groups.get(key).items.push(item);
    });
    const list = Array.from(groups.values()).sort((a, b) =>
      (a.folder || "").localeCompare(b.folder || "", "es"),
    );
    if (!list.length) return "";
    return `<div class="doc-groups">${list
      .map(
        (group) => `
            <div class="doc-group">
                <div class="doc-group-header">
                    <span class="material-icons" aria-hidden="true">folder</span>
                    <span>${Api.escapeHtml(group.folder)}</span>
                    ${group.folder_id ? `<a class="doc-folder-link" href="${explorerUrl(group.folder_id)}" title="Abrir carpeta en el explorador">Explorar</a>` : ""}
                    <span class="doc-count">${group.items.length} elemento(s)</span>
                </div>
                <div class="rail-scroll">${group.items.map(cardHtml).join("")}</div>
            </div>`,
      )
      .join("")}</div>`;
  }

  function renderSections() {
    const root = document.getElementById("channelSections");
    if (!root) return;
    const lib = state.library;
    if (!lib) {
      root.innerHTML =
        '<div class="channel-empty">Cargando biblioteca...</div>';
      return;
    }
    const tab = state.tab;

    if (state.fullType) {
      const fullLib = state.fullLibrary || lib;
      const items = itemsOfType(fullLib, state.fullType);
      const title = TITLE_FOR_TYPE[state.fullType] || "Contenido";
      let body = "";
      if (state.fullType === "document" && (fullLib.documents || []).length) {
        body = docGroupsHtml(fullLib.documents, 0);
      } else if (state.fullType === "video") {
        body = groupedByFolderHtml(items, "video");
      } else {
        body = `<div class="full-grid">${items.map(cardHtml).join("")}</div>`;
      }
      root.innerHTML = `<section class="channel-full-view">
                <div class="full-header">
                    <button type="button" class="ch-btn" onclick="ChannelUI.closeFullList()">
                        <span class="material-icons" aria-hidden="true">arrow_back</span><span>Volver</span>
                    </button>
                    <h2>${Api.escapeHtml(title)} · ${items.length} elemento(s)</h2>
                </div>
                ${body || '<div class="channel-empty">No hay elementos de este tipo.</div>'}
            </section>`;
      return;
    }

    let html = "";
    if (tab === "inicio") {
      html += railHtml(
        "Música reciente",
        "music_note",
        "rail-music",
        recentItems(lib.music, 7),
        "music",
      );
      html += railHtml(
        "Videos recientes",
        "movie",
        "rail-video",
        recentItems(lib.videos, 7),
        "video",
      );
      html += railHtml(
        "Fotos recientes",
        "photo_library",
        "rail-image",
        recentItems(lib.images, 7),
        "image",
      );
      html += docGroupsHtml(lib.documents, 3);
      if (!html)
        html =
          '<div class="channel-empty">No hay archivos agregados en los últimos 7 días.</div>';
    } else if (tab === "music") {
      html += railHtml(
        "Últimos agregados (7 días)",
        "schedule",
        "rail-music",
        recentItems(lib.music, 7),
        "music",
      );
      html += railHtml(
        "Toda la música",
        "music_note",
        "rail-music",
        lib.music,
        "music",
      );
    } else if (tab === "videos") {
      html += railHtml(
        "Últimos agregados (7 días)",
        "schedule",
        "rail-video",
        recentItems(lib.videos, 7),
        "video",
      );
      html += railHtml(
        "Todos los videos",
        "movie",
        "rail-video",
        lib.videos,
        "video",
      );
    } else if (tab === "images") {
      html += railHtml(
        "Últimos agregados (7 días)",
        "schedule",
        "rail-image",
        recentItems(lib.images, 7),
        "image",
      );
      html += railHtml(
        "Todas las fotos",
        "photo_library",
        "rail-image",
        lib.images,
        "image",
      );
    } else if (tab === "documents") {
      html += docGroupsHtml(lib.documents, 0);
    }
    root.innerHTML =
      html ||
      `<div class="channel-empty">Todavía no hay contenido en este canal.</div>`;
  }

  async function showFullList(type) {
    state.fullType = type;
    state.tab = TAB_FOR_TYPE[type] || "inicio";
    document.querySelectorAll(".channel-nav-item[data-tab]").forEach((el) => {
      el.classList.toggle("active", el.dataset.tab === state.tab);
    });
    const hero = document.getElementById("channelHero");
    if (hero) hero.style.display = "none";
    renderSections();
    try {
      // Pedir el máximo permitido para imprimir la lista completa, no solo el adelanto.
      state.fullLibrary = await Api.fetchJSON("/files/library/?limit=200");
      indexItems(itemsOfType(state.fullLibrary, "music"));
      indexItems(itemsOfType(state.fullLibrary, "video"));
      indexItems(itemsOfType(state.fullLibrary, "image"));
      indexItems(itemsOfType(state.fullLibrary, "document"));
      if (state.fullType === type) renderSections();
    } catch (err) {
      Api.showStatus(
        err.message || "No se pudo cargar la lista completa",
        "error",
      );
    }
  }

  function setTab(tab) {
    state.tab = tab || "inicio";
    state.fullType = null;
    document.querySelectorAll(".channel-nav-item[data-tab]").forEach((el) => {
      el.classList.toggle("active", el.dataset.tab === state.tab);
    });
    const hero = document.getElementById("channelHero");
    const sections = document.getElementById("channelSections");
    if (hero) hero.style.display = "";
    if (sections) sections.style.display = "";
    document.getElementById("channelSidebar").classList.remove("open");
    if (global.location.hash !== "#" + state.tab)
      global.history.replaceState(null, "", "#" + state.tab);
    renderSections();
  }

  function rememberLast(item) {
    try {
      localStorage.setItem(
        "homeserver_last_played_v1",
        JSON.stringify({ id: item.id, type: item.type }),
      );
    } catch (_) {}
  }

  // ---------- Cola de videos (tipo YouTube) ----------
  function loadVideoQueue() {
    try {
      const raw = JSON.parse(localStorage.getItem(VIDEO_QUEUE_KEY) || "[]");
      state.videoQueue = Array.isArray(raw)
        ? raw.filter((v) => v && v.id != null && v.url)
        : [];
    } catch (_) {
      state.videoQueue = [];
    }
    renderVideoQueue();
  }
  function saveVideoQueue() {
    try {
      localStorage.setItem(VIDEO_QUEUE_KEY, JSON.stringify(state.videoQueue));
    } catch (_) {}
    renderVideoQueue();
  }
  function renderVideoQueue() {
    const count = document.getElementById("videoQueueCount");
    if (count) count.textContent = state.videoQueue.length;
    const list = document.getElementById("channelVideoQueueItems");
    if (!list) return;
    if (!state.videoQueue.length) {
      list.innerHTML =
        '<div class="queue-empty">La cola de videos está vacía.</div>';
      return;
    }
    list.innerHTML = state.videoQueue
      .map(
        (v, i) => `
            <li class="queue-item">
                <span class="queue-index">${i + 1}</span>
                <span class="queue-name" onclick="ChannelUI.playVideoQueue(${i})" title="${Api.escapeHtml(v.name)}">${Api.escapeHtml(v.name)}</span>
                <button type="button" class="queue-action" onclick="ChannelUI.removeQueueVideo(${i})" title="Quitar de la cola"><span class="material-icons">close</span></button>
            </li>`,
      )
      .join("");
  }
  function toggleVideoQueuePanel(force) {
    const panel = document.getElementById("channelVideoQueuePanel");
    if (!panel) return;
    const open =
      typeof force === "boolean" ? force : !panel.classList.contains("open");
    panel.classList.toggle("open", open);
    panel.setAttribute("aria-hidden", open ? "false" : "true");
  }

  global.ChannelUI = {
    playMusic(id) {
      const item = findItem(id);
      if (!item || item.type !== "music") return;
      Player.playNow({
        id: item.id,
        name: item.name,
        url: item.url,
        folder: item.folder,
      });
      rememberLast(item);
    },
    queueMusic(id) {
      const item = findItem(id);
      if (!item || item.type !== "music") return;
      Player.addToQueue({
        id: item.id,
        name: item.name,
        url: item.url,
        folder: item.folder,
      });
    },
    queueVideo(id) {
      const item = findItem(id);
      if (!item || item.type !== "video") return;
      if (state.videoQueue.some((v) => v.id === item.id)) {
        Api.showStatus("Ese video ya está en la cola.", "info");
        return;
      }
      state.videoQueue.push({
        id: item.id,
        name: item.name,
        url: item.url,
        folder: item.folder,
      });
      saveVideoQueue();
      Api.showStatus("Video añadido a la cola.", "success");
    },
    removeQueueVideo(index) {
      if (index < 0 || index >= state.videoQueue.length) return;
      state.videoQueue.splice(index, 1);
      saveVideoQueue();
    },
    clearVideoQueue() {
      state.videoQueue = [];
      saveVideoQueue();
    },
    playVideoQueue(index = 0) {
      if (!state.videoQueue.length) {
        Api.showStatus("La cola de videos está vacía.", "info");
        return;
      }
      const idx = Math.max(0, Math.min(index, state.videoQueue.length - 1));
      Galleries.openVideos(state.videoQueue.slice(), idx, "Cola de videos");
      rememberLast(state.videoQueue[idx]);
    },
    toggleVideoQueuePanel,
    openEditor(id) {
      const item = findItem(id);
      if (!item) return;
      Editor.open(item.id, item.name);
    },
    activate(id) {
      const item = findItem(id);
      if (!item) return;
      if (item.type === "music") this.playMusic(item.id);
      else if (item.type === "video") {
        //Los resultados de búsqueda pueden no estar en el adelanto de state.library.videos.
        const pool =
          state.library && state.library.videos
            ? state.library.videos.slice()
            : [];
        if (!pool.some((v) => v.id === item.id)) pool.unshift(item);
        const idx = Math.max(
          0,
          pool.findIndex((v) => v.id === item.id),
        );
        Galleries.openVideos(pool, idx, "Videos");
        rememberLast(item);
      } else if (item.type === "image") {
        const pool =
          state.library && state.library.images
            ? state.library.images.slice()
            : [];
        if (!pool.some((p) => p.id === item.id)) pool.unshift(item);
        const idx = Math.max(
          0,
          pool.findIndex((p) => p.id === item.id),
        );
        Galleries.openPhotos(pool, idx, "Fotos");
        rememberLast(item);
      } else if (item.type === "document") {
        Editor.open(item.id, item.name);
      } else {
        global.location.href = explorerUrl(item.folder_id);
      }
    },
    closeFullList() {
      state.fullType = null;
      const hero = document.getElementById("channelHero");
      if (hero) hero.style.display = "";
      renderSections();
    },
    reloadLibrary: loadLibrary,
    setTab,
  };

  function renderSearchResults(data) {
    const box = document.getElementById("searchResults");
    if (!box) return;
    const results = data.results || [];
    if (!data.query || data.query.length < 2) {
      box.classList.remove("visible");
      box.innerHTML = "";
      return;
    }
    indexItems(results);
    const byType = { music: [], video: [] };
    results.forEach((item) => {
      (byType[item.type] || (byType[item.type] = [])).push(item);
    });
    let html = "";
    ["music", "video"].forEach((type) => {
      if (!byType[type].length) return;
      html += `<div class="search-section-title">${Api.labelForType(type)}s</div>`;
      html += byType[type]
        .map(
          (item) => `
                <div class="search-result">
                    <span class="material-icons" style="color: var(--${type === "music" ? "music" : "video"})">${Api.iconForType(item.type)}</span>
                    <span class="sr-name" onclick="ChannelUI.activate(${item.id})">${Api.escapeHtml(item.name)}</span>
                    <span class="sr-folder">${Api.escapeHtml(item.folder || "")}</span>
                    ${type === "video" ? `<button type="button" class="queue-action" onclick="event.stopPropagation(); ChannelUI.queueVideo(${item.id})" title="Añadir a la cola de videos"><span class="material-icons">queue_music</span></button>` : ""}
                </div>`,
        )
        .join("");
    });
    if (!html)
      html =
        '<div class="search-empty">Sin coincidencias de música o video.</div>';
    box.innerHTML = html;
    box.classList.add("visible");
  }

  async function runSearch() {
    const input = document.getElementById("channelSearch");
    const clear = document.getElementById("searchClear");
    const q = (input.value || "").trim();
    if (clear) clear.classList.toggle("visible", q.length > 0);
    if (q.length < 2) {
      renderSearchResults({ query: q, results: [] });
      return;
    }
    try {
      renderSearchResults(
        await Api.fetchJSON(
          `/files/search/?q=${encodeURIComponent(q)}&type=media`,
        ),
      );
    } catch (err) {
      Api.showStatus(err.message, "error");
    }
  }

  async function loadLibrary() {
    try {
      const lib = await Api.fetchJSON("/files/library/");
      state.library = lib;
      state.itemIndex.clear();
      indexItems(lib.music);
      indexItems(lib.videos);
      indexItems(lib.images);
      (lib.documents || []).forEach((group) => indexItems(group.items));
      const counts = lib.counts || {};
      const setCount = (id, value) => {
        const el = document.getElementById(id);
        if (el) el.textContent = value;
      };
      setCount("countMusic", counts.music || 0);
      setCount("countVideos", counts.videos || 0);
      setCount("countImages", counts.images || 0);
      setCount("countDocuments", counts.documents || 0);
      renderHero();
      renderSections();
    } catch (err) {
      Api.showStatus(err.message || "No se pudo cargar la biblioteca", "error");
      const root = document.getElementById("channelSections");
      if (root)
        root.innerHTML = `<div class="channel-empty">${Api.escapeHtml(err.message || "Error al cargar la biblioteca")}</div>`;
    }
  }

  document.addEventListener("click", (event) => {
    const nav = event.target.closest(
      ".channel-nav-item[data-tab], .channel-topbar-actions [data-tab]",
    );
    if (nav && !(nav.getAttribute("href") || "").startsWith("/")) {
      event.preventDefault();
      setTab(nav.dataset.tab);
      return;
    }
    const railMore = event.target.closest("[data-rail-full]");
    if (railMore) {
      event.preventDefault();
      showFullList(railMore.dataset.railFull);
      return;
    }
    if (event.target.closest("#btnVideoQueue")) {
      toggleVideoQueuePanel();
      return;
    }
    if (!event.target.closest(".channel-search-wrap")) {
      const box = document.getElementById("searchResults");
      if (box) box.classList.remove("visible");
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      const box = document.getElementById("searchResults");
      if (box) box.classList.remove("visible");
      const sidebar = document.getElementById("channelSidebar");
      if (sidebar) sidebar.classList.remove("open");
      toggleVideoQueuePanel(false);
    }
    if (
      event.key === " " &&
      !/^(INPUT|TEXTAREA|BUTTON)$/.test(document.activeElement.tagName) &&
      !Galleries.isPhotoOpen() &&
      !Galleries.isVideoOpen() &&
      !Editor.isOpen()
    ) {
      event.preventDefault();
      Player.toggle();
    }
    if (
      event.key === "/" &&
      !/^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName) &&
      !Editor.isOpen()
    ) {
      event.preventDefault();
      const search = document.getElementById("channelSearch");
      if (search) search.focus();
    }
    if (
      (event.key === "Enter" || event.key === " ") &&
      document.activeElement.classList.contains("media-card")
    ) {
      event.preventDefault();
      document.activeElement.click();
    }
  });

  document.addEventListener("DOMContentLoaded", function () {
    const input = document.getElementById("channelSearch");
    if (input)
      input.addEventListener("input", () => {
        clearTimeout(state.searchTimer);
        state.searchTimer = setTimeout(runSearch, 220);
      });
    const clear = document.getElementById("searchClear");
    if (clear)
      clear.addEventListener("click", () => {
        if (input) input.value = "";
        clear.classList.remove("visible");
        renderSearchResults({ query: "", results: [] });
        if (input) input.focus();
      });
    const toggle = document.getElementById("btnToggleSidebar");
    if (toggle)
      toggle.addEventListener("click", () =>
        document.getElementById("channelSidebar").classList.toggle("open"),
      );
    loadVideoQueue();
    const hash = (global.location.hash || "").replace("#", "");
    setTab(
      ["inicio", "music", "videos", "images", "documents"].includes(hash)
        ? hash
        : "inicio",
    );
    loadLibrary();
  });
})(window);
