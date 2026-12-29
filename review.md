# Review del proyecto HomeServer

> Documento actualizado para reflejar el código y la estructura actuales del repositorio (incluyendo la UI de gestión de archivos, el editor de texto y el reproductor de música flotante).

## 1. Resumen general

**HomeServer** es una aplicación Django (Django 5.2.3) para uso local/doméstico orientada a **explorar, gestionar, reproducir y descargar archivos** desde rutas configuradas del sistema.

Estado actual respecto a versiones anteriores:
- Ya **no** incluye las apps `users` ni `catalogos`.
- La página de inicio **no** implementa login por usuario temporal; es una landing page con acceso directo al explorador de archivos.
- La configuración se ajusta por variables de entorno (`.env`) y el proyecto incluye ejecución con Docker montando rutas del host dentro del contenedor.
- La UI permite subir archivos, crear `.md`/`.txt`, editar/ver texto, renombrar, borrar, descargar archivos y carpetas (ZIP), reproducir videos y escuchar música en un **reproductor flotante en segundo plano con lista de reproducción**.

La persistencia usa **SQLite** (`db.sqlite3`) y la interfaz se renderiza con plantillas Django + JavaScript embebido.

---

## 2. Stack y dependencias

### Runtime / empaquetado
- **Python**: `>=3.13` (`pyproject.toml`, `.python-version`).
- **Framework**: Django 5.2.3.
- **Gestor de dependencias**: `uv` (`uv.lock`; el `Dockerfile` instala dependencias con `uv pip`).
- **Frontend**: plantillas Django, CSS propio, Material Icons alojado localmente (`static/fonts/material-icons.woff2`, con fallback a CDN), JS vanilla embebido (sin framework JS).

### Dependencias (`pyproject.toml`)
- `asgiref==3.8.1`
- `certifi==2025.6.15`
- `charset-normalizer==3.4.2`
- `django==5.2.3`
- `idna==3.10`
- `requests==2.32.4`
- `sqlparse==0.5.3`
- `urllib3==2.5.0`

> `requests` se usa en el comando de management `load_files` para consultar/publicar la estructura de archivos vía API HTTP local.

---

## 3. Estructura actual del repositorio

```text
/home/azure/Projects/HomeServer
├── .env
├── .env.example
├── .gitignore
├── .python-version
├── Dockerfile
├── docker-compose.yml
├── README.md
├── main.py                     # Script placeholder (no usado por Django)
├── manage.py
├── pyproject.toml
├── review.md
├── uv.lock
├── files/                      # App principal
│   ├── admin.py
│   ├── apps.py
│   ├── models.py
│   ├── tests.py
│   ├── urls.py                 # Rutas UI
│   ├── urls_api.py             # Rutas API de indexación
│   ├── views.py
│   ├── migrations/0001...0006
│   └── templates/files/
│       ├── index.html          # Shell de la UI, modales, reproductor flotante y JS
│       └── partial_list.html   # Fragmento AJAX de breadcrumbs/tablas
└── python_casa/                # Configuración/proyecto Django
    ├── asgi.py
    ├── settings.py
    ├── urls.py
    ├── views.py
    ├── wsgi.py
    ├── management/commands/
    │   └── load_files.py
    ├── static/
    │   ├── css/{files.css,login.css,catalogos.css,users.css}
    │   └── images/placeholder.jpeg
    └── templates/index/index.html
```

### Notas sobre la estructura
- `files/templates/files/partial_list.html` se introduce para la navegación AJAX: permite refrescar el listado sin recargar la página y mantener el audio reproduciéndose en segundo plano.
- Existen archivos estáticos `catalogos.css` y `users.css` sin uso actual (remanentes).
- `main.py` contiene un `print` de ejemplo y no forma parte del flujo Django.

---

## 4. Configuración del proyecto (`python_casa`)

## 4.1. Settings (`python_casa/settings.py`)
- Carga variables desde un `.env` en la raíz del proyecto (parser simple, sin dependencia externa).
- Configuración por entorno:
  - `SECRET_KEY` (default inseguro: `django-insecure-change-me`)
  - `DEBUG` (default `True`)
  - `ALLOWED_HOSTS` (default `localhost,127.0.0.1`)
  - `INDEX_PATHS` (rutas a indexar separadas por coma; en `.env` local: `/data/home/azure/public`; default `['/data']`)
  - `INDEX_SERVER_NAME` (default `local`)
  - `INDEX_API_BASE` (default `http://localhost:8000`)
- `INSTALLED_APPS` actuales: `python_casa`, `files` y apps contrib de Django (`admin`, `auth`, `contenttypes`, `sessions`, `messages`, `staticfiles`).
- Base de datos: SQLite en `BASE_DIR / "db.sqlite3"`.
- Internacionalización: `LANGUAGE_CODE=en-us`, `TIME_ZONE=UTC`, `USE_TZ=True`.
- Archivos estáticos: `STATIC_URL = "/static/"` (ruta absoluta). En `python_casa/urls.py` se añade `re_path(r"^static/(?P<path>.*)$", serve_static)` usando `django.contrib.staticfiles.finders.find`, de modo que CSS y fuentes se sirven tanto con `DEBUG=True` como con `DEBUG=False` (en debug los intercepta primero `StaticFilesHandler`).
- Media:
  - `MEDIA_ROOT = <BASE_DIR>/media`
  - `MEDIA_URL = "/media/"`
  - crea automáticamente `media/zips` al iniciar settings (caché de ZIP de carpetas).
- Límites de carga elevados:
  - `DATA_UPLOAD_MAX_MEMORY_SIZE = 19242880`
  - `DATA_UPLOAD_MAX_NUMBER_FIELDS = 19242880`
- `LOGIN_URL = "/files/login/"`, `LOGIN_REDIRECT_URL = "/files/"`, `LOGOUT_REDIRECT_URL = "/files/channel/"`.
- `INDEX_USER` / `INDEX_PASSWORD` (por defecto `admin` / `homeserver2026`) para acceso al explorador.

## 4.2. URLs principales (`python_casa/urls.py`)
- `/` → `ChannelView` (`index.index`, canal de streaming por defecto)
- `/files/` → `files.urls` (explorador protegido + APIs de biblioteca/stream)
- `/api/files/` → `files.urls_api` (API JSON de indexación)
- `/admin/` → Django Admin
- `/static/<path>` → servido por `serve_static` (también con `DEBUG=False`)

## 4.3. Entrada principal
- No hay landing de bienvenida: la raíz abre el canal. El explorador de archivos indexados requiere login (`/files/login/`).

---

## 5. App `files` (núcleo funcional)

## 5.1. Modelos (`files/models.py`)

### `Server`
Representa el origen lógico de los archivos indexados.
- `ip: CharField(max_length=15)` — en la práctica guarda un nombre lógico (`INDEX_SERVER_NAME`, por defecto `local`), no necesariamente una IP.
- `port: IntegerField(default=80)`
- `__str__`: retorna `ip`.

### `File`
Representa un archivo o carpeta indexado.
- `server: FK -> Server` (`CASCADE`)
- `is_folder: BooleanField(default=False)`
- `name: CharField(max_length=255)`
- `file_size: BigIntegerField(default=0)` (bytes)
- `last_modified: FloatField(default=0.0)` (timestamp epoch)
- `path: CharField(max_length=2048, blank=True, null=True)` (ruta en disco)
- `parent: FK self (nullable)` para la jerarquía de carpetas
- `is_video: BooleanField(default=False)`
- `mime_type: CharField(max_length=100, blank=True, null=True)`

**Constantes y propiedades**:
- `VIDEO_EXTENSIONS = {".mp4", ".avi", ".mkv", ".mov", ".wmv", ".flv", ".webm"}`
- `AUDIO_EXTENSIONS = {".mp3", ".opus", ".ogg", ".oga", ".wav", ".flac", ".m4a", ".aac", ".wma", ".aiff", ".aif", ".mid", ".midi"}`
- `IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp", ".svg", ".avif"}`
- `is_audio` (`@property`): `True` para archivos (no carpetas) con extensión en `AUDIO_EXTENSIONS`.
- `is_image` (`@property`): `True` para archivos (no carpetas) con extensión en `IMAGE_EXTENSIONS`.

**Lógica en `save()`**:
- Si no es carpeta y tiene nombre:
  - calcula extensión (ignorando `/` final en nombres de carpeta),
  - actualiza `is_video` según `VIDEO_EXTENSIONS`,
  - calcula `mime_type` con `mimetypes.guess_type()`, normalizando `.opus` a `audio/ogg`.
- El recálculo de flags/MIME se aprovecha también al renombrar.

---

## 5.2. Rutas

### UI (`files/urls.py`)
| Ruta | Vista | Nombre | Método |
|---|---|---|---|
| `""` (`/files/`) | `FileListView.as_view()` | `files.index` | GET (HTML completo o fragmento AJAX) |
| `channel/` (`/files/channel/`) | `ChannelView.as_view()` | `files.channel` | GET (vista "canal de streaming") |
| `library/` | `library_feed` | `files.library` | GET (JSON de biblioteca agrupada por tipo) |
| `search/` | `library_search` | `files.search` | GET (JSON de búsqueda de música y video) |
| `download/<int:id>/` | `download` | `download` | GET |
| `stream/<int:id>/` | `stream_file` | `stream_file` | GET (video, soporte `Range`) |
| `stream-audio/<int:id>/` | `stream_audio` | `stream_audio` | GET (audio, soporte `Range`) |
| `folder-audio/<int:id>/` | `folder_audio` | `folder_audio` | GET (JSON de pistas de una carpeta) |
| `folder-images/<int:id>/` | `folder_images` | `folder_images` | GET (JSON de imágenes de una carpeta) |
| `folder-videos/<int:id>/` | `folder_videos` | `folder_videos` | GET (JSON de videos de una carpeta) |
| `folder-tree/` | `folder_tree` | `files.folder_tree` | GET (JSON de carpetas para mover/copiar) |
| `download-folder/<int:id>/` | `download_folder` | `download_folder` | GET (ZIP) |
| `upload/` | `upload_file` | `files.upload` | POST (subida multipart clásica, varios archivos/carpetas) |
| `upload-init/` | `upload_init` | `files.upload_init` | POST (JSON: inicia sesión de subida por chunks; 409 con conflictos por archivo) |
| `upload-chunk/` | `upload_chunk` | `files.upload_chunk` | POST (multipart: guarda un bloque de 4 MB) |
| `upload-complete/` | `upload_complete` | `files.upload_complete` | POST (JSON: ensambla bloques, actualiza BD y limpia sesión) |
| `upload-cancel/` | `upload_cancel` | `files.upload_cancel` | POST (JSON: descarta una sesión de subida) |
| `create-text/` | `create_text_file` | `files.create_text` | POST |
| `create-folder/` | `create_folder` | `files.create_folder` | POST |
| `item/<int:id>/content/` | `file_content` | `files.content` | GET |
| `item/<int:id>/save/` | `save_file_content` | `files.save_content` | POST |
| `item/<int:id>/rename/` | `rename_item` | `files.rename` | POST |
| `item/<int:id>/move/` | `move_item` | `files.move` | POST |
| `item/<int:id>/copy/` | `copy_item` | `files.copy` | POST |
| `item/<int:id>/delete/` | `delete_item` | `files.delete_item` | POST |

### API de indexación (`files/urls_api.py`)
- `create/` → `createFiles` (`files.create`)
- `delete/` → `deleteFiles` (`files.delete`)
- `list/` → `file_list` (`files.list`)

---

## 5.3. Vistas y comportamiento (`files/views.py`)

### `FileListView` (UI principal)
- `get()` devuelve:
  - `files/partial_list.html` si `X-Requested-With: XMLHttpRequest` o `?partial=1` (navegación AJAX),
  - `files/index.html` en caso contrario.
- `_build_context(request)`:
  - lee `?file=<id>` para la carpeta actual,
  - construye breadcrumbs omitiendo las carpetas raíz configuradas en `INDEX_PATHS`,
  - en la raíz usa `_resolve_root_children()` para ocultar la carpeta raíz física (p. ej. `public`) y mostrar directamente sus hijos (`Documents`, `Movies`, `Downloads`, ...),
  - calcula `has_images` (descendente recursivo) y `has_videos` (descendente recursivo) para mostrar los botones de galería de fotos y videos,
  - expone `folders`, `files`, `current_folder`, `breadcrumbs`, `can_upload` (solo `True` dentro de una carpeta con `path` conocida), `has_images`, `has_videos`.

### Streaming y descargas
- `download(request, id)`: sirve el archivo como adjunto (`FileResponse`, `as_attachment=True`); `404` si no existe en disco.
- `stream_file(request, id)`: streaming de video con soporte de `Range` (`206`, `Content-Range`, `Accept-Ranges`, `Content-Length`), `Content-Disposition: inline`, `mime_type` o `application/octet-stream`.
- `stream_audio(request, id)`: streaming de audio (`@require_GET`) con soporte de `Range` (`206`, `Content-Range`, `Accept-Ranges`) para permitir seek en `.opus`, `.mp3`, etc.; valida `File.is_audio` y existencia en disco (`404`), rango inválido (`416`), y fuerza `audio/ogg` para `.opus`.
- `folder_audio(request, id)`: recorre recursivamente los descendientes de una carpeta en BD y devuelve `{"tracks": [{"id", "name", "url": "/files/stream-audio/<id>/"}], "folder": "<nombre>"}` para cargar la lista de reproducción completa de una carpeta.
- `folder_images(request, id)`: recorre recursivamente los descendientes de una carpeta y devuelve `{"images": [{"id", "name", "url": "/files/stream/<id>/"}], "folder": "<nombre>"}` para el visor de galería.
- `folder_videos(request, id)`: recorre recursivamente los descendientes de una carpeta y devuelve `{"videos": [{"id", "name", "url": "/files/stream/<id>/"}], "folder": "<nombre>"}` para el visor de galería de videos.
- `download_folder(request, id)`: genera/usa caché ZIP en `MEDIA_ROOT/zips/<folder_id>.zip` (vigencia 1 hora) recorriendo la jerarquía en BD y preservando rutas relativas; mueve el ZIP temporal a la caché y lo sirve como descarga.

### Seguridad y helpers de gestión
- `_norm()`, `_allowed_roots()`, `_is_within_allowed()`: restringen las operaciones de escritura a `INDEX_PATHS` (o a falta de estos, a las rutas raíz registradas en BD), usando `os.path.realpath` y `os.path.commonpath`.
- `_ensure_parent_dir(folder)`: valida carpeta, ruta permitida y existencia en disco.
- `_safe_filename()` y `_unique_name()`: saneamiento de nombres y resolución de colisiones (`nombre (1).ext`, ...).
- `_is_editable_text(file_obj)`: restringe el editor a `.md` y `.txt`.
- `_adjust_folder_sizes(folder, delta)`: propaga cambios de tamaño hacia arriba por la cadena de carpetas padre en upload, save, create y delete.

### Operaciones de archivos (UI)
- `upload_file(request)` (`POST`): requiere `parent` (subida en Inicio deshabilitada), valida ruta, nombre y `_is_within_allowed`. Soporta **múltiples archivos** (`files[]`) y **carpetas completas** (`webkitdirectory`, con `relative_paths` para preservar subcarpetas); crea las subcarpetas necesarias en disco/BD. Si hay conflictos (`409`) devuelve `{"conflict": True, ...}` y el cliente ofrece **sobreescribir**, **renombrar automáticamente** o **cancelar** (`action=overwrite|rename`). Captura `PermissionError` / `errno 30` (solo lectura) con mensajes claros. Crea o actualiza registros `File` y ajusta tamaños de carpetas.
- `file_content(request, id)` (`GET`): devuelve `{"id","name","ext","content"}` para `.md`/`.txt` (máx. 5 MB).
- `save_file_content(request, id)` (`POST`): escribe de forma atómica vía archivo `.tmp_save` + `os.replace`, valida permisos/ruta, actualiza tamaño/fecha y propaga deltas.
- `create_text_file(request)` (`POST`): crea un `.md`/`.txt` vacío dentro de una carpeta (deshabilitado en Inicio), con control de conflictos y propagación de tamaño.
- `create_folder(request)` (`POST`): crea una carpeta en disco y su registro `File(is_folder=True)` dentro de una carpeta existente (deshabilitado en Inicio), con saneamiento de nombre, control de conflictos (`409`) y manejo de permisos/solo lectura.
- `folder_tree(request)` (`GET`): lista todas las carpetas con etiqueta legible para el selector de destino; acepta `?exclude=<id>` para omitir una carpeta y sus descendientes (movimiento).
- `move_item(request, id)` / `copy_item(request, id)` (`POST`, vía `_transfer_item`): mueven (`shutil.move`) o copian (`shutil.copy2` / `shutil.copytree`) un archivo o carpeta a otra carpeta, actualizando BD y rutas de descendientes y propagando tamaños. Impiden seleccionar la propia carpeta o un descendiente como destino; ante colisiones permiten `action=rename` (renombrar automáticamente, default) o `action=overwrite` (sobrescribir destino), y devuelven `409` en caso contrario. Capturan errores de permisos/solo lectura.
- `rename_item(request, id)` (`POST`): renombra en disco y BD, detecta conflictos (`409`), actualiza `path` de descendientes si es carpeta y recalcula `is_video`/`mime_type`.
- `delete_item(request, id)` (`POST`): elimina archivo o carpeta (`shutil.rmtree`) en disco y registro en BD (cascade), ajustando tamaños de carpetas padre.

### API de indexación y mantenimiento
- `createFiles` (`POST`, `@csrf_exempt`): llama a `cleanup_orphaned_files()`, crea/obtiene `Server` por `ip` y sincroniza el árbol con `__recursiveAddFileToDb()`.
- `deleteFiles` (`POST`, `@csrf_exempt`): elimina todos los `File` del `server` indicado y el `Server`.
- `file_list` (`GET`): lista `id`, `path`, `file_size`, `last_modified`.
- `cleanup_orphaned_files()`: elimina registros cuyas rutas ya no existen en disco.

---

## 6. Comando de indexación (`python_casa/management/commands/load_files.py`)

Comando: `python manage.py load_files`

1. Lee `INDEX_PATHS`, `INDEX_SERVER_NAME` e `INDEX_API_BASE` desde settings.
2. Consulta `GET {INDEX_API_BASE}/api/files/list/` para obtener rutas registradas.
3. Escanea el filesystem con `FSMapper` (recursivo): construye árbol (`type`, `name`, `size`, `path`, `files`, `last_modified`) y acumula tamaños hacia carpetas padre.
4. Detecta archivos nuevos comparando rutas contra las existentes.
5. Si hay novedades, hace `POST` a `{INDEX_API_BASE}/api/files/create/` con la estructura completa.
6. Guarda la estructura en `./out.json` (depuración).

> El comando depende de que la API HTTP esté disponible y maneja `PermissionError` al recorrer directorios.

---

## 7. Frontend (plantillas y estilos)

## 7.1. Entrada principal (canal por defecto)
- La URL raíz `/` (`name="index.index"`) muestra directamente el **canal de streaming** (`ChannelView` / `files/channel.html`); la página de bienvenida anterior se eliminó.
- El explorador clásico de archivos indexados vive en `/files/` (`files.index`) y exige autenticación.

### Acceso al explorador (`/files/login/`)
- Login oscuro (`files/templates/files/login.html`, `static/css/login.css`, tokens compartidos) con usuario/contraseña y `next` seguro.
- Credenciales por defecto en `.env` (`INDEX_USER`, `INDEX_PASSWORD`, ejemplo `admin` / `homeserver2026`); `files/apps.py` las **registra/sincroniza en base de datos** al ejecutar migraciones (`post_migrate`, `User` de Django).
- `explorer_logout` (`POST /files/logout/`) cierra sesión y vuelve al canal.

## 7.2. Explorador (`files/templates/files/index.html` + `partial_list.html`) — modo gestión
- **Tema oscuro** alineado con el canal (`static/css/files.css` con tokens oscuros y overrides), Material Icons locales con fallback CDN, responsive móvil. Carga `api.js`, `editor.js`, `upload.js` y `upload.css`.
- El explorador queda enfocado a **gestión** (sin reproductor, sin música y sin galerías): solo crear `.md`/`.txt`, crear carpetas y subir archivos/carpetas.
- `index.html` contiene:
  - Barra superior (`Inicio`, `Atrás/Volver`, `Canal`, botones `Nueva carpeta` / `Nuevo .md/.txt` / `Subir archivos` solo dentro de carpetas, y formulario **Salir** por POST). La barra se reconstruye en navegación AJAX (`setTopbarForContext`) preservando el logout.
  - `<div id="filesContent">` que incluye `partial_list.html`.
  - Modales persistentes: subida (**varios archivos** o **una carpeta completa** con `webkitdirectory`, preservando subcarpetas), creación de texto, creación de carpeta, mover/copiar (selector de destino + estrategia de conflicto), editor `.md`/`.txt` (abre en **vista previa** y permite pasar a **Editar**; guardado manual, sin autoguardado), renombrar.
  - Panel flotante de cola de subidas (`#uploadQueuePanel`) y overlay de arrastre (`#cloudDropOverlay`).
- `partial_list.html` contiene:
  - `<div id="filesContext" data-has-current="..." data-parent-id="..." data-current-id="..." data-current-name="...">` usado para reconstruir la barra superior y sincronizar la carpeta destino (`syncCurrentFolderInModals`, `currentFolderId`) tras navegación AJAX.
  - Breadcrumbs, indicador de carpeta actual, `#statusMessage` (`aria-live`) y tablas de carpetas y archivos.
  - Las acciones **Renombrar, Mover, Copiar y Borrar** están agrupadas en un menú de 3 puntos (`more_vert`) por fila.
  - En carpetas: entrar al hacer clic en el nombre, descargar ZIP y menú de 3 puntos.
  - En archivos: al hacer clic en `.md`/`.txt` se abre la vista previa/editor; el resto se muestra como archivo (sin reproducción/galería). Hay chip **Descargar** y menú de 3 puntos.
  - Las operaciones refrescan el listado por AJAX (`refreshFiles()`), sin recargar la página.

### Navegación AJAX y subida por chunks en explorador
- `navigateToFiles(url)` obtiene `partial_list.html` con `X-Requested-With: XMLHttpRequest`, reemplaza `#filesContent`, actualiza la barra superior, sincroniza formularios persistentes y usa `history.pushState`/`popstate`. Los formularios `#uploadForm`, `#createTextForm` y `#createFolderForm` envían `parent` desde `currentFolderId()`.
- La subida del explorador usa **chunks de 4 MB** (`window.HomeUpload.enqueue`) contra `/files/upload-init/`, `/files/upload-chunk/`, `/files/upload-complete/`, `/files/upload-cancel/`, con cola, progreso/ETA, soporte de múltiples archivos y carpetas (`webkitdirectory`), **arrastre global recursivo** (`HomeUpload.attachGlobalDrop`) y **conflictos por archivo** (Sobrescribir / Renombrar / Omitir). Al completar refresca la carpeta actual por AJAX. El endpoint multipart clásico `upload_file` se mantiene por compatibilidad.

## 7.2.1. Canal de streaming (`files/templates/files/channel.html`) — vista por defecto
- **Entrada por defecto** (`/`): el canal es la pantalla principal. Convive con el explorador clásico protegido (`/files/`).
- **Tema oscuro único** definido en `static/css/tokens.css` (`--bg`, `--surface`, acentos por tipo `--music`, `--video`, `--image`, `--doc`) con Material Icons locales. Layout en `static/css/channel.css`: sidebar de canales, topbar con buscador, hero con portada difuminada, rieles horizontales de cards, visores modales y barra inferior del reproductor global.
- `static/js/api.js`: `fetchJSON`, `escapeHtml`, `formatBytes`, `iconForType`, `labelForType`, `showStatus`, CSRF.
- `static/js/player.js`: **reproductor global de música** del canal (lista en `localStorage` `homeserver_playlist_v1`), barra inferior fija (`#channelPlayerBar`) con portada, título/carpeta, anterior/play/siguiente, aleatorio, repetir (off/toda/una), seek + tiempos, volumen, panel de lista (`#channelQueuePanel`) y botón para ocultar/reabrir. Pausa automática de la música al abrir un video o la galería de videos, sin reanudación automática.
- `static/js/galleries.js`: **galerías unificadas** de fotos y videos para el canal. Usa `/files/folder-images/<id>/` y `/files/folder-videos/<id>/` (o el catálogo ya cargado), con miniaturas, anterior/siguiente, flechas, `Esc`, clic en el fondo, **presentación automática de fotos** y pausa automática de la música al abrir videos. Al terminar un video, pasa automáticamente al siguiente (estilo YouTube) cuando hay cola/lista abierta.
- `static/js/editor.js`: **editor de `.md` y `.txt` compartido** (modal en explorador, **drawer lateral** en canal). Abre en vista previa (`Vista previa / Editar`), renderizador Markdown ligero, barra de formato en el canal, envío a `/files/item/<id>/content/` y `/files/item/<id>/save/` con CSRF, indicador de estado y **guardado manual exclusivamente (`Ctrl/Cmd+S`), sin autoguardado**; avisa si se cierra con cambios sin guardar.
- `static/js/channel.js`: carga `/files/library/`, renderiza hero (destacado o último reproducido guardado en `homeserver_last_played_v1`) + rieles por canal (`#inicio`, `#music`, `#videos`, `#images`, `#documents`), contadores en el sidebar y **buscador de música y video** (`/files/search/?q=&type=media`, debounce 220 ms, atajo `/`, `Esc` cierra). Los resultados de búsqueda reproducen música o **abren el video directamente** (aunque no esté en el adelanto cargado).
- **«Ver todo»** imprime la **lista completa** del tipo en una vista de grilla/listado (consulta `/files/library/?limit=200`), con botón «Volver».
- **Cola de videos tipo YouTube** (`localStorage` `homeserver_video_queue_v1`): botón **«Añadir a la cola de videos»** en tarjetas y resultados de búsqueda, panel de cola (reproducir desde ítem, quitar, vaciar), reproducción en orden al terminar cada video.
- Los documentos se muestran **agrupados por carpeta** para saber su ubicación, con enlace «Explorar» a la carpeta.
- **Sin subida en el canal**: la subida/gestión de archivos se hace solo en el explorador protegido; el canal consume la biblioteca indexada.

## 7.2.2. Pulido final y accesibilidad (Fase 7 + ajustes)
- **Responsive móvil**: en `<=720px` navegación inferior fija (`.channel-mobile-nav`: Inicio, Música, Videos, Fotos, Docs) por encima de la barra del reproductor; el sidebar se convierte en drawer deslizable ancho (con etiquetas visibles), la barra de cola, el botón de reabrir reproductor y el aviso de estado se repositionan, el buscador ocupa todo el ancho, las colas/modales y el drawer del editor se ajustan al viewport y las grillas de «Ver todo» pasan a 2 columnas. Las acciones de tarjeta se muestran siempre en pantallas táctiles (`hover: none`).
- **Accesibilidad**: enlace «Saltar al contenido» (`.skip-link`), `:focus-visible` global en `tokens.css`, `aria-live="polite"` en `#channelStatus` y `#statusMessage`, `aria-label` en el buscador y en los botones play, `aria-pressed` en aleatorio y repetir, cierre de resultados al hacer clic fuera o `Esc` (también cierra sidebar móvil y cola de videos), y respeto a `prefers-reduced-motion`.
- **Ajustes de producto aplicados**: canal por defecto (`/`) sin bienvenida; explorador protegido por usuario/contraseña definido en `.env` y registrado en DB; explorador en tema oscuro y limitado a gestión (crear `.md/.txt`, crear carpetas, subir por chunks múltiple/carpeta con conflictos por archivo), sin reproductor/galería/música; canal sin subida; «Ver todo» imprime lista completa; buscador abre video correcto; cola de videos con reproducción continua.

## 7.3. Estáticos disponibles
- `python_casa/static/css/files.css` (explorador oscuro: tablas, modales, editor y overrides)
- `python_casa/static/css/tokens.css` y `python_casa/static/css/channel.css` (canal de streaming, tema oscuro, drawer del editor, cola de videos, móvil)
- `python_casa/static/css/upload.css` (cola de transferencias y overlay de arrastre; usado por el explorador para subida por chunks)
- `python_casa/static/js/api.js`, `python_casa/static/js/player.js`, `python_casa/static/js/galleries.js`, `python_casa/static/js/editor.js`, `python_casa/static/js/upload.js` y `python_casa/static/js/channel.js` (canal: reproductor/galerías/editor/cola de videos; explorador: editor/subida por chunks)
- `python_casa/static/fonts/material-icons.woff2` (fuente de iconos local)
- `python_casa/static/css/login.css` (login oscuro del explorador)
- `python_casa/static/css/catalogos.css` (sin uso actual)
- `python_casa/static/css/users.css` (sin uso actual)
- `python_casa/static/images/placeholder.jpeg`

---

## 8. Ejecución y despliegue

## 8.1. Local
1. Copiar `.env.example` a `.env` y ajustar variables (`SECRET_KEY`, `DEBUG`, `ALLOWED_HOSTS`, `INDEX_PATHS`, etc.).
2. Ejecutar migraciones (`python manage.py migrate`) y servidor (`python manage.py runserver`), o usar Docker.

## 8.2. Docker
### `Dockerfile`
- Base `python:3.13-slim`.
- Instala `uv` y dependencias desde `pyproject.toml`.
- Copia el proyecto, crea `media/zips`, expone `8000`.
- CMD: `python manage.py migrate && python manage.py runserver 0.0.0.0:8000`.

### `docker-compose.yml`
- Servicio `web` (contenedor `homeserver`), puerto `8000:8000`, carga `.env`.
- Volúmenes:
  - `./:/app` (código)
  - `./media:/app/media`
  - `/:/data` (monta el host para indexar rutas como `/data/home/azure/public`). **No usa `:ro`**: se requiere escritura para subir, editar, crear, renombrar y borrar archivos desde la app.
- `restart: unless-stopped`.

### Indexación en Docker
```bash
docker compose up --build
docker compose exec web python manage.py load_files
```

---

## 9. Estado observado y puntos a tener en cuenta

- La app `files` es el único núcleo funcional; no hay autenticación/autorización propia para la UI ni para la API de indexación (endpoints API con `@csrf_exempt`). Las escrituras se restringen por rutas (`_is_within_allowed`) a `INDEX_PATHS`.
- La subida y creación de archivos están deshabilitadas en "Inicio" (raíz) y habilitadas dentro de carpetas con ruta física conocida.
- Los errores de montaje de solo lectura (`PermissionError`, `errno 30`) se capturan y devuelven mensajes JSON claros; en Docker hay que montar sin `:ro`.
- `cleanup_orphaned_files()` elimina registros de BD si la ruta física no existe (útil para sincronizar, pero destructivo si el almacenamiento se monta temporalmente mal).
- `load_files` publica la estructura completa cuando detecta archivos nuevos, lo cual puede ser costoso en árboles grandes.
- El editor admite `.md` y `.txt` de hasta 5 MB; se abre primero en vista previa y luego permite editar; la vista previa Markdown es un renderizador ligero en JS (no dependencia externa).
- La lista de reproducción del reproductor flotante se guarda en `localStorage` del navegador (no en el servidor).
- Quedan remanentes de versiones anteriores (`main.py`, `catalogos.css`, `users.css`) y `files/tests.py` solo contiene el scaffolding de Django.

---

## 10. Conclusión

**HomeServer** ofrece un servidor doméstico simple con:
- indexación jerárquica de archivos vía comando `load_files` + API local,
- exploración web responsiva con navegación AJAX,
- gestión de archivos (subida múltiple y de carpetas con control de conflictos, creación de carpetas y de `.md`/`.txt`, vista previa y edición, mover, copiar, renombrado y borrado) con validación de rutas permitidas,
- descarga de archivos y carpetas en ZIP con caché,
- visores de galería para imágenes y videos,
- streaming de video y audio con soporte de `Range`,
- reproductor de música flotante en segundo plano con lista de reproducción y pausa automática al abrir un video,
- configuración por `.env` y ejecución con Docker (montaje del host con escritura).

Este documento reemplaza el review anterior, que describía una versión con `users`/`catalogos` y sin las funciones de gestión ni el reproductor de música.
