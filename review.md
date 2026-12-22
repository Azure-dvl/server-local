# Review del proyecto HomeServer

## 1. Resumen general

**HomeServer** es un proyecto Django (Django 5.2.3) orientado a funcionar como un servidor local/doméstico con tres funcionalidades principales:

1. **Exploración de archivos** almacenados en un servidor local (navegación por carpetas, descarga de archivos, descarga de carpetas en ZIP y streaming de video).
2. **Acceso de usuarios temporales** mediante un login simple por nombre de usuario (sin contraseña), con expiración temporal.
3. **Catálogo multimedia** (anime, series, películas) consultable públicamente desde la interfaz web, alimentado desde archivos JSON.

El proyecto usa **SQLite** como base de datos, plantillas Django para el frontend y endpoints JSON para sincronización/listado de archivos y consulta de catálogos.

---

## 2. Stack y dependencias

### Runtime / empaquetado
- **Python**: `>=3.13` (según `pyproject.toml` y `.python-version` = `3.13`).
- **Gestor/lock**: `uv.lock` presente.
- **Framework**: Django 5.2.3.

### Dependencias declaradas (`pyproject.toml`)
- `asgiref==3.8.1`
- `certifi==2025.6.15`
- `charset-normalizer==3.4.2`
- `django==5.2.3`
- `idna==3.10`
- `requests==2.32.4`
- `sqlparse==0.5.3`
- `urllib3==2.5.0`

> Nota: `requests` se usa en el comando de carga de archivos (`load_files`) para comunicarse con la API local.

---

## 3. Estructura del repositorio

```text
/home/azure/Projects/HomeServer
├── .gitignore
├── .python-version
├── README.md
├── main.py
├── manage.py
├── pyproject.toml
├── uv.lock
├── catalogos/
│   ├── admin.py
│   ├── apps.py
│   ├── models.py
│   ├── tests.py
│   ├── urls.py
│   ├── views.py
│   ├── json/
│   │   └── example.json
│   ├── migrations/
│   │   ├── 0001_initial.py
│   │   └── 0002_remove_catalogo_catalogos_c_name_5da10f_idx_and_more.py
│   └── templates/catalogos/index.html
├── files/
│   ├── admin.py
│   ├── apps.py
│   ├── models.py
│   ├── tests.py
│   ├── urls.py
│   ├── urls_api.py
│   ├── views.py
│   ├── migrations/
│   │   ├── 0001_initial.py ... 0006_alter_file_file_size_alter_file_last_modified_and_more.py
│   └── templates/files/index.html
├── users/
│   ├── admin.py
│   ├── apps.py
│   ├── models.py
│   ├── tests.py
│   ├── urls.py
│   ├── views.py
│   ├── migrations/
│   │   ├── 0001_initial.py ... 0003_alter_user_username.py
│   └── templates/users/index.html
└── python_casa/                  # Proyecto Django (configuración principal)
    ├── asgi.py
    ├── settings.py
    ├── urls.py
    ├── views.py
    ├── wsgi.py
    ├── management/commands/
    │   ├── load_catalogos.py
    │   └── load_files.py
    ├── static/
    │   ├── css/{catalogos.css,files.css,login.css,users.css}
    │   └── images/placeholder.jpeg
    └── templates/index/index.html
```

---

## 4. Arquitectura y flujo de la aplicación

## 4.1. Proyecto Django (`python_casa`)
Actúa como núcleo de configuración y enrutamiento.

- **`settings.py`**: configura apps, middleware, templates, BD SQLite, archivos estáticos/media, login admin y límites de carga.
- **`urls.py`**: enruta la raíz y delega a apps (`files`, `users`, `catalogos`) y admin.
- **`views.py`**: vista de inicio/login simple.
- **`asgi.py` / `wsgi.py`**: entrypoints de despliegue.
- **`management/commands/`**: comandos personalizados para poblar catálogo y sincronizar archivos.

## 4.2. Apps de dominio

### A) `files` (núcleo funcional)
Responsable de:
- Modelo de servidores y archivos/carpetas indexados.
- Navegación web por estructura jerárquica.
- Descarga de archivos.
- Streaming de video con soporte de rangos HTTP (`Range`).
- Descarga de carpetas completas como ZIP.
- API para crear/eliminar/listar registros de archivos.

### B) `users`
Responsable de:
- Modelo de usuario temporal.
- Pantalla de administración simple para generar usuarios con expiración.

### C) `catalogos`
Responsable de:
- Modelo de catálogo multimedia.
- Vista web del catálogo.
- API JSON para filtrar por tipo y búsqueda.

---

## 5. Enrutamiento (URLs)

## 5.1. Rutas principales (`python_casa/urls.py`)
- `/` → `IndexView` (`index.index`): login de usuario temporal.
- `/files/` → incluye `files.urls` (UI de archivos).
- `/api/files/` → incluye `files.urls_api` (API de sincronización/listado).
- `/users/` → incluye `users.urls` (administración simple de usuarios).
- `/catalogos/` → incluye `catalogos.urls` (UI + API catálogo).
- `/admin/` → Django Admin.

## 5.2. Rutas de `files`
**UI (`files/urls.py`)**
- `` ( `/files/` ) → `FileListView.as_view()` (`files.index`)
- `download/<int:id>/` → descarga de archivo (`download`)
- `stream/<int:id>/` → streaming de video (`stream_file`)
- `download-folder/<int:id>/` → descarga de carpeta en ZIP (`download_folder`)

**API (`files/urls_api.py`)**
- `create/` → crear/actualizar estructura de archivos (`files.create`)
- `delete/` → borrar archivos y servidor (`files.delete`)
- `list/` → listar archivos registrados (`files.list`)

## 5.3. Rutas de `users`
- `` ( `/users/` ) → `UserAdministration.as_view()` (`users.index`)

## 5.4. Rutas de `catalogos`
- `` ( `/catalogos/` ) → `CatalogoView.as_view()` (`catalogos`)
- `api/` → `catalogos_api` (`catalogos_api`)

---

## 6. Modelos de datos

## 6.1. `files.models.Server`
Representa el origen/host de archivos.
- `ip: CharField(max_length=15)`
- `port: IntegerField(default=80)`
- `__str__`: retorna IP.

## 6.2. `files.models.File`
Representa un archivo o carpeta indexada.
- `server: FK -> Server` (CASCADE)
- `is_folder: bool`
- `name: str`
- `file_size: BigIntegerField` (bytes)
- `last_modified: FloatField` (timestamp epoch)
- `path: str` (ruta absoluta/local del archivo en el servidor)
- `parent: FK self nullable` (jerarquía de carpetas)
- `is_video: bool`
- `mime_type: str nullable`

**Lógica en `save()`**:
- Si no es carpeta y tiene nombre, detecta extensión de video (`.mp4,.avi,.mkv,.mov,.wmv,.flv,.webm`).
- Calcula `mime_type` con `mimetypes.guess_type()`.
- Guarda el registro.

## 6.3. `users.models.User`
Usuario temporal para acceso al módulo de archivos.
- `username: CharField(max_length=16, unique=True)`
- `expiration: DateTimeField`
- `is_active: BooleanField(default=False)`

> Nota: la lógica actual usa expiración para validar acceso; `is_active` se usa para bloquear relogin en la pantalla de inicio.

## 6.4. `catalogos.models.Catalogo`
Elemento de catálogo multimedia.
- `name: CharField(255)`
- `type: CharField` con choices: `anime`, `series`, `movies` (label "Peliculas")
- `year: IntegerField nullable`
- `size: CharField nullable` (no usado en vistas/templates actuales)
- `plataform: CharField nullable` (no usado; nombre con typo)
- `seasons: CharField nullable`
- `chapters: CharField nullable`
- `synopsis: TextField nullable`
- `requirements: TextField nullable`
- `photo: URLField nullable`

**Meta**:
- `ordering = ["name"]`
- `unique_together = ["name", "type"]`

---

## 7. Vistas y lógica de negocio

## 7.1. Inicio/Login (`python_casa/views.py`)
### `IndexView`
- **GET**: renderiza `index/index.html`.
- **POST**:
  - Busca `User` por `username` (`request.POST['user']`).
  - Si no existe: muestra error.
  - Si expiró (`expiration < timezone.now()`): muestra error.
  - Si `is_active` es `True`: muestra "User already logged in".
  - Si pasa validaciones: redirige a `files.index` y setea cookie `user=<username>`.

**Observación**: no hay contraseña ni sesión Django; el control de acceso se basa en cookie + existencia/expiración del usuario.

## 7.2. Navegación y acceso a archivos (`files/views.py`)
### `FileListView`
- **GET**:
  - Lee cookie `user`; si no existe redirige a inicio.
  - Valida expiración del usuario; si expiró redirige a inicio.
  - Obtiene carpeta actual por query param `file`.
  - Construye breadcrumbs con `get_breadcrumbs()`.
  - Lista carpetas y archivos hijos ordenados por nombre.
  - Renderiza `files/index.html`.
- **POST**:
  - Redirige a inicio y elimina cookie `user` (logout simple).

### `get_breadcrumbs(folder)`
Construye la ruta desde la carpeta actual hacia la raíz (`Inicio`).

### `download(request, id)`
- Busca `File` por id.
- Si existe en disco (`os.path.exists`), responde como adjunto con `FileResponse`.
- Si no existe, lanza 404.

### `stream_file(request, id)`
- Busca archivo y valida existencia física.
- Calcula tamaño y procesa header `Range`.
- Si hay rango: responde `206 Partial Content` con `Content-Range` y bytes solicitados.
- Si no hay rango: sirve archivo completo.
- Establece `Content-Disposition: inline` y `Content-Type` según MIME.

### `download_folder(request, id)`
- Busca carpeta (`is_folder=True`).
- Usa directorio cache `MEDIA_ROOT/zips`.
- Si existe ZIP cacheado y tiene menos de 1 hora: lo sirve.
- Si no: crea ZIP temporal recorriendo recursivamente la BD (`add_files_to_zip`) y agregando archivos existentes en disco.
- Devuelve ZIP como descarga.
- (Hay código comentado para mover el ZIP temporal al caché.)

### API de sincronización
#### `createFiles(request)` (`POST`, `@csrf_exempt`)
- Llama `cleanup_orphaned_files()` para borrar registros cuyo path ya no existe.
- Carga JSON con `server` y `files`.
- Crea/obtiene `Server` por IP.
- Recorre archivos recibidos y llama `__recursiveAddFileToDb()`.

#### `__recursiveAddFileToDb(file_data, server, parent=None)`
- Busca archivo existente por `path + server`.
- Si existe: actualiza metadatos y parent.
- Si no: crea registro.
- Si es carpeta: procesa recursivamente sus hijos.

#### `deleteFiles(request)` (`POST`, `@csrf_exempt`)
- Busca servidor por IP.
- Elimina todos los `File` del servidor y luego elimina el `Server`.

#### `file_list(request)` (`GET`)
- Devuelve JSON con `id, path, file_size, last_modified` de todos los archivos.

#### `cleanup_orphaned_files()`
- Recorre todos los `File` en BD y elimina los que no existen en el sistema de archivos.

## 7.3. Administración de usuarios (`users/views.py`)
### `UserAdministration`
- **GET**: lista usuarios (`values_list()`) ordenados por id desc y renderiza template.
- **POST**:
  - Genera username aleatorio de 8 chars en bucle hasta guardar sin colisión.
  - Define expiración = `datetime.now() + timedelta(hours=1, minutes=1)`.
  - Crea usuario y vuelve a renderizar lista.

## 7.4. Catálogos (`catalogos/views.py`)
### `CatalogoView` (GET)
Renderiza la plantilla del catálogo (la carga de datos la hace JS vía API).

### `catalogos_api` (GET)
- Lee filtros `type` y `buscar`.
- Filtra queryset por tipo y por nombre (`nombre__icontains`).
- Devuelve JSON con campos seleccionados.

---

## 8. Templates y frontend

## 8.1. `python_casa/templates/index/index.html`
- Pantalla de login (campo `user`).
- Muestra error si existe.
- Link público a catálogos.

## 8.2. `files/templates/files/index.html`
- Formulario POST para logout.
- Breadcrumbs y botón atrás.
- Tabla de carpetas (link para entrar + descarga ZIP).
- Tabla de archivos (icono video/archivo, reproducir en modal si es video, descargar).
- Modal de video con JS (`openVideoModal`, `closeVideoModal`, cierre por click fuera/Escape).
- Mensaje de carpeta vacía.

## 8.3. `users/templates/users/index.html`
- Botón para crear usuario.
- Lista de usuarios renderizando campos por índice de tupla (`user.1`, `user.2`, `user.3`).
- Muestra estado (Activo/Expirado según `is_active`) y tiempo restante (`timeuntil`).

## 8.4. `catalogos/templates/catalogos/index.html`
- UI con tabs por categoría, buscador y paginación en cliente.
- JS hace `fetch('/catalogos/api/')`, filtra/pagina en memoria y renderiza tarjetas.
- Usa imagen placeholder por defecto (`/static/images/placeholder.jpeg`).

## 8.5. Estáticos (`python_casa/static/css/*`)
- `login.css`, `files.css`, `users.css`, `catalogos.css`: estilos de cada vista.
- `files.css` define layout de tablas, breadcrumbs, botones y modal de video.

---

## 9. Comandos de management

## 9.1. `python_casa/management/commands/load_catalogos.py`
Comando: `python manage.py load_catalogos`

- Define mapping tipo->archivo JSON (`anime.json`, `movies.json`, `series.json`).
- Lee desde `catalogos/json/`.
- Hace `update_or_create` por (`name`, `type`).
- Actualiza campos: year, seasons, chapters, synopsis, photo.
- Imprime conteo por tipo o errores (archivo no encontrado / excepción).

## 9.2. `python_casa/management/commands/load_files.py`
Comando: `python manage.py load_files`

- Define `folders` locales a indexar (ejemplo hardcodeado: `/run/media/azure/Azure/`).
- Clase `FSMapper` recorre filesystem recursivamente y construye estructura de archivos/carpetas (tipo, nombre, tamaño, path, hijos, last_modified).
- Consulta API local `GET /api/files/list/` para obtener paths existentes.
- Detecta archivos nuevos (por path) para logging.
- Si hay nuevos, hace `POST /api/files/create/` enviando la estructura completa (`r`) con `server: "localhsot"` (typo).
- Guarda salida completa en `./out.json` y la imprime con `pprint`.

> Este comando funciona como "indexador/sincronizador" desde el sistema de archivos local hacia la BD vía API HTTP local.

---

## 10. Configuración relevante (`python_casa/settings.py`)

- `DEBUG = True`
- `SECRET_KEY` hardcodeada en el archivo.
- `ALLOWED_HOSTS = ["localhost"]`
- BD: SQLite (`db.sqlite3` en base del proyecto).
- Apps instaladas incluyen `python_casa`, `files`, `users`, `catalogos` + apps default de Django.
- Templates: `APP_DIRS=True` (busca en `templates/` de apps y proyecto).
- Static: `STATIC_URL = "static/"`.
- Media: `MEDIA_ROOT = <BASE_DIR>/media`, `MEDIA_URL = /media/`; crea `media/zips` al iniciar.
- `LOGIN_URL = "/admin/login/"`.
- Aumenta límites de subida de datos (`DATA_UPLOAD_MAX_MEMORY_SIZE` y `DATA_UPLOAD_MAX_NUMBER_FIELDS`).

---

## 11. Migraciones / evolución del esquema (resumen)

### `files`
- **0001**: crea `File` y `User` inicial en app files.
- **0002**: elimina `User` de `files` (se mueve a app `users`).
- **0003**: agrega `path` y ajusta `parent`.
- **0004**: crea `Server` y vincula `File.server`.
- **0005**: agrega campos de video (`is_video`, `last_modified`, `mime_type`).
- **0006**: cambia tamaños/tipos (`file_size` BigInt, `last_modified` Float, `path` 2048).

### `users`
- **0001**: crea modelo `User`.
- **0002**: agrega `is_active`.
- **0003**: hace `username` único.

### `catalogos`
- **0001**: crea `Catalogo` con campos e índices/unique_together inicial.
- **0002**: simplifica Meta (`ordering`, unique_together) y elimina índice explícito previo.

---

## 12. Observaciones técnicas y riesgos detectados (review)

### Seguridad / acceso
- **Login sin autenticación real**: acceso por cookie `user` sin firma/sesión; cualquiera con el nombre puede suplantar si lo conoce.
- **No hay protección de autorización** en vistas de archivos más allá de cookie + expiración consultada en BD.
- **APIs sensibles con `@csrf_exempt`** (`createFiles`, `deleteFiles`, `catalogos_api` GET no necesita CSRF, pero create/delete sí quedan expuestos).
- **`DEBUG=True` y `SECRET_KEY` hardcodeada**: válido para desarrollo local, riesgoso fuera de entorno controlado.
- **`ALLOWED_HOSTS` limitado a localhost** (coherente con uso local, pero limita acceso en LAN).

### Consistencia / bugs potenciales
- **`catalogos_api` filtra por `nombre__icontains`** pero el campo del modelo es `name`; esto puede romper la búsqueda.
- **`users.views.UserAdministration` genera username con `ascii_letters.join(digits)`**, lo que no concatena letras+digitos como se espera (usa `digits` como separador). Funciona, pero no es lo intended.
- **Comparación de fechas posiblemente naive/aware**: `User.expiration` se guarda con `datetime.now()` (naive) mientras el proyecto usa `USE_TZ=True`; puede generar warnings o inconsistencias.
- **`IndexView` asume `request.POST["user"]`** sin validación de campo vacío/ausente.
- **`download_folder` abre archivos sin context manager** al responder (`FileResponse(open(...))`) y no mueve/limpia el ZIP temporal cacheado (código comentado); puede dejar archivos temporales.
- **`stream_file` lee el rango completo en memoria** (`f.read(length)`), lo cual puede ser pesado para rangos grandes.
- **`createFiles` ejecuta `cleanup_orphaned_files()` global** antes de cargar; elimina registros huérfanos de todos los servidores, no solo del servidor recibido.
- **`deleteFiles` elimina todos los archivos del servidor** sin confirmación/autenticación.
- **`load_files.py` usa URL/host hardcodeados** (`localhost:8000`) y valor `server` con typo (`"localhsot"`); además envía estructura completa aunque detecte "nuevos".
- **Template de usuarios** muestra estado basado en `is_active`, pero el login verifica expiración; los conceptos pueden quedar desalineados.
- **`main.py`** es un placeholder (no se usa en la app Django).

### Mantenibilidad / calidad
- **`tests.py` vacíos** en las tres apps.
- **README mínimo** (solo título) sin instrucciones de ejecución.
- Falta documentación de variables de entorno/configuración para despliegue.
- Hay código/estilos no utilizados o parcialmente inconsistentes (ej. campos `size`, `plataform`, `requirements` no se muestran completamente en UI catálogo/API).

---

## 13. Flujo operativo esperado (alto nivel)

1. Se levanta el proyecto Django (`manage.py runserver`).
2. Se registran/crean usuarios temporales en `/users/`.
3. Un usuario entra en `/` con su username; si es válido/no expirado, se guarda cookie y accede a `/files/`.
4. Los archivos se indexan en BD (por API `/api/files/create/` o comando `load_files`) y luego se navegan/descargan desde `/files/`.
5. Los catálogos se cargan desde JSON con `load_catalogos` y se consultan en `/catalogos/` (UI) o `/catalogos/api/` (JSON).

---

## 14. Archivos clave por función (referencia rápida)

- **Configuración proyecto**: `python_casa/settings.py`, `python_casa/urls.py`, `manage.py`
- **Entrada/login**: `python_casa/views.py`, `python_casa/templates/index/index.html`
- **Dominio archivos**: `files/models.py`, `files/views.py`, `files/urls.py`, `files/urls_api.py`, `files/templates/files/index.html`
- **Dominio usuarios**: `users/models.py`, `users/views.py`, `users/urls.py`, `users/templates/users/index.html`
- **Dominio catálogo**: `catalogos/models.py`, `catalogos/views.py`, `catalogos/urls.py`, `catalogos/templates/catalogos/index.html`
- **Carga de datos**: `python_casa/management/commands/load_files.py`, `python_casa/management/commands/load_catalogos.py`
- **UI estática**: `python_casa/static/css/*.css`, `python_casa/static/images/placeholder.jpeg`

---

## 15. Conclusión

El proyecto presenta una arquitectura Django simple y clara por apps, con una separación razonable entre **indexación/serving de archivos**, **acceso temporal de usuarios** y **catálogo multimedia**. Es funcional como solución local/home-lab, pero hoy está más cerca de un **prototipo funcional** que de una app lista para producción por temas de seguridad, validaciones, manejo de errores y algunas inconsistencias de implementación.

Las prioridades recomendadas para una siguiente iteración serían: corregir bugs detectados (`catalogos_api` filtro por `name`, generación de username, typo en `load_files`), endurecer autenticación/autorización, proteger endpoints de sincronización, y agregar tests + documentación de setup/operación.
