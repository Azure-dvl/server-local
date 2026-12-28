from io import BytesIO
import mimetypes
import re
from shlex import quote
import time
import zipfile
from django.db.models import Q
from django.shortcuts import render, get_object_or_404, redirect
from django.http import HttpResponse, JsonResponse, FileResponse, Http404
from django.views.generic import TemplateView
from django.contrib import auth as django_auth
from django.contrib.auth import authenticate, login as auth_login, logout as auth_logout
from django.contrib.auth.decorators import login_required
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_GET, require_POST
from django.utils.text import get_valid_filename
from django.conf import settings

import os, json, uuid
import shutil

from .models import File, Server

TEXT_EDITABLE_EXTS = {'.md', '.txt'}


# Create your views here.
def _resolve_root_children():
    """When multiple INDEX_PATHS are indexed, hide synthetic top-level roots and show their children."""
    roots = File.objects.filter(parent__isnull=True, is_folder=True).order_by("name")
    root_files = File.objects.filter(parent__isnull=True, is_folder=False).order_by("name")
    if not roots.exists():
        return File.objects.none(), root_files

    index_paths = getattr(settings, "INDEX_PATHS", []) or []
    normalized = {str(p).rstrip("/") for p in index_paths}
    root_paths = {str(r.path).rstrip("/") for r in roots if r.path}

    # If roots correspond to configured index paths (common case: single folder like /public),
    # show their children directly so users land in Documents/Movies/... instead of seeing "public/".
    if normalized and root_paths and root_paths.issubset(normalized):
        folders = File.objects.filter(parent__in=roots, is_folder=True).order_by("name")
        files = File.objects.filter(parent__in=roots, is_folder=False).order_by("name")
        return folders, files

    # Fallback: single root folder with no root files (common "indexed one folder" case)
    if roots.count() == 1 and not root_files.exists():
        only_root = roots.first()
        folders = File.objects.filter(parent=only_root, is_folder=True).order_by("name")
        files = File.objects.filter(parent=only_root, is_folder=False).order_by("name")
        return folders, files

    return roots.order_by("name"), root_files


class ChannelView(TemplateView):
    """Vista 'canal de streaming' (convive con el explorador clásico)."""
    template_name = "files/channel.html"


def explorer_login(request):
    """Acceso con usuario/contraseña del .env para el explorador de archivos indexados."""
    next_url = request.POST.get("next") or request.GET.get("next") or "/files/"
    if request.method == "POST":
        username = request.POST.get("username") or ""
        password = request.POST.get("password") or ""
        user = authenticate(request, username=username, password=password)
        if user is not None:
            auth_login(request, user)
            return redirect(next_url if next_url.startswith("/") and not next_url.startswith("//") else "/files/")
        return render(request, "files/login.html", {
            "error": "Usuario o contraseña incorrectos.",
            "username": username,
            "next": next_url,
        })
    if request.user.is_authenticated:
        return redirect(next_url if next_url.startswith("/") and not next_url.startswith("//") else "/files/")
    return render(request, "files/login.html", {"next": next_url})


@require_POST
def explorer_logout(request):
    auth_logout(request)
    return redirect("index.index")


@method_decorator(login_required, name="dispatch")
class FileListView(TemplateView):

    def get(self, request):
        # AJAX navigation: return only the content fragment so the floating audio player persists.
        if request.headers.get("X-Requested-With") == "XMLHttpRequest" or request.GET.get("partial") == "1":
            return render(request, "files/partial_list.html", self._build_context(request))

        return render(request, "files/index.html", self._build_context(request))

    def _build_context(self, request):
        parent_id = request.GET.get("file")
        current_folder = None
        breadcrumbs = []

        # Obtener la carpeta actual y construir breadcrumbs
        if parent_id:
            try:
                current_folder = File.objects.get(id=parent_id, is_folder=True)
                # Construir breadcrumbs (ruta de navegación)
                breadcrumbs = self.get_breadcrumbs(current_folder)
            except File.DoesNotExist:
                parent_id = None

        # Obtener carpetas y archivos por separado
        if parent_id:
            folders = File.objects.filter(parent=current_folder, is_folder=True).order_by("name")
            files = File.objects.filter(parent=current_folder, is_folder=False).order_by("name")
        else:
            folders, files = _resolve_root_children()

        has_images = False
        has_videos = False
        if current_folder:
            folder_ids = _folder_descendant_ids(current_folder.id)
            image_filter = Q()
            for ext in File.IMAGE_EXTENSIONS:
                image_filter |= Q(name__iendswith=ext)
            has_images = File.objects.filter(
                parent_id__in=folder_ids, is_folder=False
            ).filter(image_filter).exists()
            has_videos = File.objects.filter(
                parent_id__in=folder_ids, is_folder=False, is_video=True
            ).exists()

        return {
            "folders": folders,
            "files": files,
            "current_folder": current_folder,
            "breadcrumbs": breadcrumbs,
            "can_upload": bool(current_folder and current_folder.path),
            "has_images": has_images,
            "has_videos": has_videos,
        }

    def get_breadcrumbs(self, folder):
        """Construye la ruta de navegación (breadcrumbs) para la carpeta actual"""
        breadcrumbs = []
        current = folder

        # Skip configured root folders in breadcrumbs too (keeps nav clean when /public is the index root)
        index_paths = {str(p).rstrip("/") for p in (getattr(settings, "INDEX_PATHS", []) or [])}
        while current:
            if str(current.path).rstrip("/") not in index_paths:
                breadcrumbs.insert(0, {"name": current.name, "id": current.id})
            current = current.parent

        # Agregar la raíz al principio
        breadcrumbs.insert(0, {"name": "Inicio", "id": None})
        return breadcrumbs


# ---------------------------
# Vista "canal" / biblioteca
# ---------------------------

def _media_type(file_obj: File) -> str:
    if file_obj.is_audio:
        return "music"
    if file_obj.is_video:
        return "video"
    if file_obj.is_image:
        return "image"
    if _is_editable_text(file_obj):
        return "document"
    return "other"


def _media_item(file_obj: File) -> dict:
    media_type = _media_type(file_obj)
    url = f"/files/stream-audio/{file_obj.id}/" if media_type == "music" else f"/files/stream/{file_obj.id}/"
    return {
        "id": file_obj.id,
        "name": file_obj.name,
        "type": media_type,
        "url": url,
        "folder": file_obj.parent.name if file_obj.parent else "",
        "folder_id": file_obj.parent_id,
        "size": file_obj.file_size or 0,
        "mime": file_obj.mime_type or "",
        "mtime": file_obj.last_modified or 0,
    }


def _existing_media_items(queryset, limit: int | None = None) -> list[dict]:
    items = []
    for obj in queryset:
        if obj.path and os.path.exists(obj.path):
            items.append(_media_item(obj))
            if limit and len(items) >= limit:
                break
    return items


def _query_limit(request, default: int, maximum: int) -> int:
    try:
        return min(maximum, max(1, int(request.GET.get("limit", default))))
    except (TypeError, ValueError):
        return default


@require_GET
def library_feed(request):
    """Agrega la biblioteca por tipo para los rieles del canal."""
    limit = _query_limit(request, 60, 200)
    # Consultas separadas por tipo (mismo criterio de extensiones que File.is_audio/is_image)
    audio_filter = Q()
    for ext in File.AUDIO_EXTENSIONS:
        audio_filter |= Q(name__iendswith=ext)
    music = _existing_media_items(
        File.objects.filter(is_folder=False).filter(audio_filter)
        .select_related("parent").order_by("-last_modified", "name"), limit
    )
    videos = _existing_media_items(
        File.objects.filter(is_folder=False, is_video=True)
        .select_related("parent").order_by("-last_modified", "name"), limit
    )
    image_filter = Q()
    for ext in File.IMAGE_EXTENSIONS:
        image_filter |= Q(name__iendswith=ext)
    images = _existing_media_items(
        File.objects.filter(is_folder=False).filter(image_filter)
        .select_related("parent").order_by("-last_modified", "name"), limit
    )
    doc_filter = Q()
    for ext in TEXT_EDITABLE_EXTS:
        doc_filter |= Q(name__iendswith=ext)
    docs = _existing_media_items(
        File.objects.filter(is_folder=False).filter(doc_filter)
        .select_related("parent").order_by("parent__name", "name"), limit * 2
    )
    # Documentos agrupados por carpeta (para saber a dónde pertenecen)
    doc_groups = {}
    for item in docs:
        key = item["folder_id"] or 0
        group = doc_groups.setdefault(key, {"folder": item["folder"] or "Sin carpeta", "folder_id": item["folder_id"], "items": []})
        group["items"].append(item)
    documents = sorted(doc_groups.values(), key=lambda g: g["folder"].lower())

    return JsonResponse({
        "music": music,
        "videos": videos,
        "images": images,
        "documents": documents,
        "counts": {"music": len(music), "videos": len(videos), "images": len(images), "documents": len(docs)},
    })


@require_GET
def library_search(request):
    """Buscador de música y video (o todos los tipos si se pide type=all)."""
    q = (request.GET.get("q") or "").strip()
    media_type = (request.GET.get("type") or "media").strip().lower()
    limit = _query_limit(request, 40, 100)
    if len(q) < 2:
        return JsonResponse({"query": q, "type": media_type, "results": [], "count": 0})

    qs = File.objects.filter(is_folder=False, name__icontains=q).select_related("parent").order_by("name")
    results = []
    for obj in qs:
        if not obj.path or not os.path.exists(obj.path):
            continue
        mtype = _media_type(obj)
        if media_type in {"media", "video_music"}:
            if mtype not in {"music", "video"}:
                continue
        elif media_type != "all" and mtype != media_type:
            continue
        results.append(_media_item(obj))
        if len(results) >= limit:
            break
    return JsonResponse({"query": q, "type": media_type, "results": results, "count": len(results)})


@require_GET
def stream_audio(request, id):
    """Streaming de audio con soporte de rangos HTTP (para seek en el reproductor flotante)."""
    file_obj = get_object_or_404(File, pk=id, is_folder=False)
    if not file_obj.is_audio:
        raise Http404("El archivo no es audio")
    file_path = file_obj.path
    if not file_path or not os.path.exists(file_path):
        raise Http404("El archivo no existe")

    file_size = os.path.getsize(file_path)
    file_ext = os.path.splitext(file_obj.name.rstrip("/"))[1].lower()
    content_type = "audio/ogg" if file_ext == ".opus" else (file_obj.mime_type or "audio/mpeg")
    range_header = request.META.get("HTTP_RANGE", "").strip()
    range_match = re.match(r"bytes=(\d+)-(\d+)?", range_header) if range_header else None

    response = None
    if range_match:
        start_byte = int(range_match.group(1))
        end_byte = int(range_match.group(2)) if range_match.group(2) else file_size - 1
        if start_byte >= file_size or end_byte < start_byte:
            return HttpResponse(status=416)
        if end_byte >= file_size:
            end_byte = file_size - 1
        length = end_byte - start_byte + 1

        def iter_range(f, start, length):
            try:
                f.seek(start)
                remaining = length
                while remaining > 0:
                    chunk = f.read(min(65536, remaining))
                    if not chunk:
                        break
                    remaining -= len(chunk)
                    yield chunk
            finally:
                f.close()

        response = HttpResponse(iter_range(open(file_path, "rb"), start_byte, length), status=206, content_type=content_type)
        response["Content-Range"] = f"bytes {start_byte}-{end_byte}/{file_size}"
        response["Content-Length"] = str(length)
    else:
        response = FileResponse(open(file_path, "rb"), content_type=content_type)
        response["Content-Length"] = str(file_size)

    response["Accept-Ranges"] = "bytes"
    response["Content-Disposition"] = f'inline; filename="{quote(os.path.basename(file_path))}"'
    return response


@login_required
def download(request, id):
    file_obj = get_object_or_404(File, pk=id)
    file_path = file_obj.path

    if os.path.exists(file_path):
        response = FileResponse(
            open(file_path, "rb"),
            as_attachment=True,
            filename=os.path.basename(file_path),
        )
        return response
    else:
        raise Http404("File not Found")


def stream_file(request, id):
    """
    Endpoint para streaming de archivos de video
    """
    file_obj = get_object_or_404(File, pk=id)
    file_path = file_obj.path

    if not os.path.exists(file_path):
        raise Http404("El archivo no existe")

    # Configurar streaming
    file_size = os.path.getsize(file_path)
    range_header = request.META.get("HTTP_RANGE", "").strip()
    range_match = (
        re.match(r"bytes=(\d+)-(\d+)?", range_header) if range_header else None
    )

    content_type = file_obj.mime_type or "application/octet-stream"

    if range_match:
        # Streaming con rango (para seek)
        start_byte = int(range_match.group(1))
        end_byte = int(range_match.group(2)) if range_match.group(2) else file_size - 1

        if end_byte >= file_size:
            end_byte = file_size - 1

        length = end_byte - start_byte + 1

        with open(file_path, "rb") as f:
            f.seek(start_byte)
            data = f.read(length)

        response = HttpResponse(
            data,
            status=206,
            content_type=content_type,
        )

        response["Content-Range"] = f"bytes {start_byte}-{end_byte}/{file_size}"
        response["Content-Length"] = str(length)
        response["Accept-Ranges"] = "bytes"
    else:
        # Streaming completo
        response = FileResponse(open(file_path, "rb"), content_type=content_type)
        response["Content-Length"] = str(file_size)

    response["Content-Disposition"] = (
        f'inline; filename="{quote(os.path.basename(file_path))}"'
    )
    return response


@login_required
def download_folder(request, id):
    """
    Endpoint para descargar carpetas completas como ZIP
    """
    folder = get_object_or_404(File, pk=id, is_folder=True)

    # Verificar si la carpeta ya tiene un ZIP generado (cache)
    zip_dir = os.path.join(settings.MEDIA_ROOT, "zips")
    os.makedirs(zip_dir, exist_ok=True)

    zip_path = os.path.join(zip_dir, f"{folder.id}.zip")

    # Si el ZIP existe y es reciente (menos de 1 hora), usarlo
    if os.path.exists(zip_path) and (time.time() - os.path.getmtime(zip_path)) < 3600:
        response = FileResponse(open(zip_path, "rb"), content_type="application/zip")
        response["Content-Disposition"] = f'attachment; filename="{quote(folder.name)}.zip"'
        return response

    # Crear ZIP temporal y mover a cache
    import tempfile

    with tempfile.NamedTemporaryFile(delete=False, suffix=".zip") as tmp:
        tmp_zip_path = tmp.name

    try:
        with zipfile.ZipFile(tmp_zip_path, "w", zipfile.ZIP_DEFLATED) as zip_file:
            def add_files_to_zip(folder_id, base_path=""):
                items = File.objects.filter(parent_id=folder_id)
                for item in items:
                    if not item.is_folder and item.path and os.path.exists(item.path):
                        arcname = os.path.join(base_path, item.name)
                        zip_file.write(item.path, arcname)
                    elif item.is_folder:
                        add_files_to_zip(item.id, os.path.join(base_path, item.name))

            add_files_to_zip(folder.id, "")

        # Persistir cache
        if os.path.exists(zip_path):
            os.remove(zip_path)
        shutil.move(tmp_zip_path, zip_path)

        response = FileResponse(open(zip_path, "rb"), content_type="application/zip")
        response["Content-Disposition"] = f'attachment; filename="{quote(folder.name)}.zip"'
        return response

    except Exception:
        if os.path.exists(tmp_zip_path):
            os.remove(tmp_zip_path)
        raise


# ---------------------------
# Helpers for file management
# ---------------------------

def _norm(path_str: str) -> str:
    return os.path.realpath(os.path.abspath(path_str))


def _allowed_roots():
    roots = []
    # Prefer configured index paths; fallback to DB root folder paths.
    for p in (getattr(settings, "INDEX_PATHS", []) or []):
        if p:
            roots.append(_norm(p))
    if not roots:
        for f in File.objects.filter(parent__isnull=True, is_folder=True).exclude(path__isnull=True).exclude(path=""):
            roots.append(_norm(f.path))
    # unique
    out = []
    seen = set()
    for r in roots:
        if r not in seen:
            out.append(r)
            seen.add(r)
    return out


def _is_within_allowed(path_str: str) -> bool:
    if not path_str:
        return False
    target = _norm(path_str)
    for root in _allowed_roots():
        try:
            common = os.path.commonpath([target, root])
        except ValueError:
            continue
        if common == root:
            return True
    return False


def _ensure_parent_dir(folder: File):
    if not folder or not folder.is_folder or not folder.path:
        raise Http404("Carpeta inválida")
    if not _is_within_allowed(folder.path):
        raise Http404("Ruta no permitida")
    if not os.path.isdir(folder.path):
        raise Http404("La carpeta no existe en disco")
    return _norm(folder.path)


def _unique_name(directory: str, filename: str) -> str:
    base, ext = os.path.splitext(filename)
    candidate = filename
    n = 1
    while os.path.exists(os.path.join(directory, candidate)):
        candidate = f"{base} ({n}){ext}"
        n += 1
    return candidate


def _safe_filename(name: str) -> str:
    name = (name or "").strip().replace("\\", "/").split("/")[-1]
    name = get_valid_filename(name)
    if not name or name in {".", ".."}:
        return ""
    return name


def _is_editable_text(file_obj: File) -> bool:
    ext = os.path.splitext((file_obj.name or "").rstrip("/"))[1].lower()
    return (not file_obj.is_folder) and ext in TEXT_EDITABLE_EXTS


def _adjust_folder_sizes(folder: File | None, delta: int):
    # Propagate size delta up the folder chain.
    if not delta or not folder:
        return
    cur = folder
    while cur:
        cur.file_size = max(0, (cur.file_size or 0) + delta)
        cur.save(update_fields=["file_size"])
        cur = cur.parent


def _folder_descendant_ids(folder_id: int) -> set[int]:
    """Return the ID of the folder and all its descendant folders."""
    ids = {folder_id}
    frontier = [folder_id]
    while frontier:
        children = list(
            File.objects.filter(parent_id__in=frontier, is_folder=True).values_list("id", flat=True)
        )
        new_ids = [cid for cid in children if cid not in ids]
        ids.update(new_ids)
        frontier = new_ids
    return ids


def _is_descendant_path(child_path: str, parent_path: str) -> bool:
    base = _norm(parent_path).rstrip(os.sep)
    target = _norm(child_path)
    return target == base or target.startswith(base + os.sep)


def _remove_existing_destination(dest_path: str, parent: File, name: str) -> int:
    """Remove an existing target on disk and its DB record(s); return removed size."""
    existing = File.objects.filter(parent=parent, name=name).first()
    removed_size = (existing.file_size or 0) if existing else 0
    if existing:
        existing.delete()
    if os.path.isdir(dest_path):
        shutil.rmtree(dest_path)
    elif os.path.exists(dest_path):
        os.remove(dest_path)
    return removed_size


@require_GET
@login_required
def file_content(request, id):
    file_obj = get_object_or_404(File, pk=id, is_folder=False)
    if not _is_editable_text(file_obj):
        return JsonResponse({"error": "Solo se pueden editar archivos .md o .txt"}, status=400)
    if not file_obj.path or not os.path.exists(file_obj.path):
        return JsonResponse({"error": "El archivo no existe en disco"}, status=404)
    if not _is_within_allowed(file_obj.path):
        return JsonResponse({"error": "Ruta no permitida"}, status=403)
    # limit size for editor (5MB)
    if os.path.getsize(file_obj.path) > 5 * 1024 * 1024:
        return JsonResponse({"error": "Archivo demasiado grande para editar en el navegador (máx 5MB)"}, status=400)
    with open(file_obj.path, "r", encoding="utf-8", errors="replace") as fh:
        content = fh.read()
    ext = os.path.splitext(file_obj.name)[1].lower().lstrip(".")
    return JsonResponse({"id": file_obj.id, "name": file_obj.name, "ext": ext, "content": content})


@csrf_exempt
@login_required
@require_POST
def save_file_content(request, id):
    file_obj = get_object_or_404(File, pk=id, is_folder=False)
    if not _is_editable_text(file_obj):
        return JsonResponse({"error": "Solo se pueden editar archivos .md o .txt"}, status=400)
    if not file_obj.path or not _is_within_allowed(file_obj.path):
        return JsonResponse({"error": "Ruta no permitida"}, status=403)
    try:
        payload = json.loads(request.body.decode("utf-8") or "{}")
    except json.JSONDecodeError:
        return JsonResponse({"error": "JSON inválido"}, status=400)
    content = payload.get("content", "")
    if not isinstance(content, str):
        return JsonResponse({"error": "Contenido inválido"}, status=400)
    parent_dir = os.path.dirname(file_obj.path)
    if not os.path.isdir(parent_dir):
        return JsonResponse({"error": "La carpeta contenedora no existe"}, status=404)
    tmp_path = file_obj.path + ".tmp_save"
    try:
        with open(tmp_path, "w", encoding="utf-8", newline="") as fh:
            fh.write(content)
        os.replace(tmp_path, file_obj.path)
    except PermissionError:
        return JsonResponse({"error": "No hay permisos para escribir este archivo (montaje de solo lectura)."}, status=403)
    except OSError as e:
        if getattr(e, "errno", None) == 30:
            return JsonResponse({"error": "El sistema de archivos está en solo lectura. Quita ':ro' del volumen en docker-compose para permitir edición."}, status=403)
        return JsonResponse({"error": f"No se pudo guardar el archivo: {e}"}, status=500)
    old_size = file_obj.file_size or 0
    file_obj.file_size = os.path.getsize(file_obj.path)
    file_obj.last_modified = os.path.getmtime(file_obj.path)
    file_obj.save()
    _adjust_folder_sizes(file_obj.parent, (file_obj.file_size or 0) - old_size)
    return JsonResponse({"ok": True, "id": file_obj.id, "name": file_obj.name, "size": file_obj.file_size})


def _upload_folder_parts(relative_path: str) -> list[str]:
    """Sanitize the relative directory parts of a webkitRelativePath upload."""
    parts = (relative_path or "").replace("\\", "/").split("/")[:-1]
    out = []
    for part in parts:
        safe = _safe_filename(part)
        if safe:
            out.append(safe)
    return out


def _ensure_upload_subfolders(parent: File, parts: list[str]):
    """Create nested folders on disk and in DB, returning the deepest (folder, path)."""
    cur_folder = parent
    cur_dir = _ensure_parent_dir(parent)
    for part in parts:
        candidate = os.path.join(cur_dir, part)
        if not _is_within_allowed(candidate):
            raise PermissionError("Ruta no permitida")
        os.makedirs(candidate, exist_ok=True)
        db_folder = File.objects.filter(parent=cur_folder, name=part, is_folder=True).first()
        if not db_folder:
            db_folder = File.objects.create(
                server=cur_folder.server,
                is_folder=True,
                name=part,
                path=candidate,
                parent=cur_folder,
                file_size=0,
            )
        cur_folder = db_folder
        cur_dir = candidate
    return cur_folder, cur_dir


@csrf_exempt
@login_required
@require_POST
def upload_file(request):
    """Upload one or multiple files and folders into a specific folder (disabled at root)."""
    parent_id = request.POST.get("parent")
    if not parent_id:
        return JsonResponse({"error": "La subida en Inicio está deshabilitada. Entra a una carpeta."}, status=400)
    parent = get_object_or_404(File, pk=parent_id, is_folder=True)
    parent_dir = _ensure_parent_dir(parent)

    uploads = request.FILES.getlist("files") or request.FILES.getlist("file")
    if not uploads:
        return JsonResponse({"error": "No se recibió ningún archivo"}, status=400)

    try:
        relative_paths = json.loads(request.POST.get("relative_paths") or "[]")
    except json.JSONDecodeError:
        relative_paths = []
    if not isinstance(relative_paths, list):
        relative_paths = []
    relative_paths += [""] * max(0, len(uploads) - len(relative_paths))

    action = (request.POST.get("action") or "").strip().lower()  # '', overwrite, rename
    plan = []
    for upload, rel_path in zip(uploads, relative_paths):
        name = _safe_filename(upload.name)
        if not name:
            return JsonResponse({"error": f"Nombre de archivo inválido: {upload.name}"}, status=400)
        parts = _upload_folder_parts(rel_path)
        dest_dir = os.path.join(parent_dir, *parts)
        dest_path = os.path.join(dest_dir, name)
        if not _is_within_allowed(dest_path):
            return JsonResponse({"error": "Ruta no permitida"}, status=403)
        existing = None
        if not parts:
            existing = File.objects.filter(parent=parent, name=name, is_folder=False).first()
        else:
            existing = File.objects.filter(path=dest_path, is_folder=False).first()
        plan.append({
            "upload": upload,
            "parts": parts,
            "dir": dest_dir,
            "path": dest_path,
            "name": name,
            "existing": existing,
            "conflict": os.path.exists(dest_path) or existing is not None,
            "display": "/".join(parts + [name]),
        })

    conflicts = [item["display"] for item in plan if item["conflict"]]
    if conflicts and action not in {"overwrite", "rename"}:
        if len(conflicts) == 1:
            message = f"Ya existe un archivo llamado '{conflicts[0]}'."
        else:
            message = f"Ya existen {len(conflicts)} archivos con el mismo nombre (por ejemplo '{conflicts[0]}')."
        return JsonResponse({
            "conflict": True,
            "message": message,
            "conflicts": conflicts,
            "name": conflicts[0],
        }, status=409)

    results = []
    for item in plan:
        target_folder, target_dir = _ensure_upload_subfolders(parent, item["parts"])
        name = item["name"]
        existing = item["existing"]
        dest_path = os.path.join(target_dir, name)
        if item["conflict"] and action == "rename":
            name = _unique_name(target_dir, name)
            dest_path = os.path.join(target_dir, name)
            existing = None
        if not _is_within_allowed(dest_path):
            return JsonResponse({"error": "Ruta no permitida"}, status=403)

        try:
            with open(dest_path, "wb+") as dest:
                for chunk in item["upload"].chunks():
                    dest.write(chunk)
        except PermissionError:
            return JsonResponse({"error": "No hay permisos para escribir en la carpeta destino. Si usas Docker, monta la carpeta sin ':ro'."}, status=403)
        except OSError as e:
            if getattr(e, "errno", None) == 30:  # Read-only file system
                return JsonResponse({"error": "La carpeta destino está en un volumen de solo lectura. Para subir archivos, monta la ruta con permisos de escritura (quita ':ro' en docker-compose)."}, status=403)
            return JsonResponse({"error": f"No se pudo guardar el archivo en disco: {e}"}, status=500)

        stat_size = os.path.getsize(dest_path)
        stat_mtime = os.path.getmtime(dest_path)
        old_size = existing.file_size if existing else 0
        if existing:
            file_obj = existing
            file_obj.name = name
            file_obj.path = dest_path
            file_obj.file_size = stat_size
            file_obj.last_modified = stat_mtime
            file_obj.parent = target_folder
            file_obj.server = target_folder.server
            file_obj.save()
        else:
            file_obj = File.objects.create(
                server=target_folder.server,
                is_folder=False,
                name=name,
                file_size=stat_size,
                last_modified=stat_mtime,
                path=dest_path,
                parent=target_folder,
            )
        _adjust_folder_sizes(target_folder, stat_size - old_size)
        results.append({"id": file_obj.id, "name": item["display"] if item["parts"] else file_obj.name, "size": file_obj.file_size})

    first = results[0] if results else {}
    return JsonResponse({
        "ok": True,
        "files": results,
        "count": len(results),
        "id": first.get("id"),
        "name": first.get("name"),
        "size": first.get("size"),
    })


# ---------- Subida masiva por chunks (Nube) ----------
CHUNK_SIZE = 4 * 1024 * 1024  # 4 MB por petición
UPLOAD_SESSIONS_DIR = os.path.join(settings.MEDIA_ROOT, "upload_sessions")
UUID_RE = re.compile(r"^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$")
CLIENT_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


def _upload_session_dir(upload_id: str) -> str:
    if not UUID_RE.fullmatch(upload_id or ""):
        raise ValueError("Sesión de subida inválida")
    return os.path.join(UPLOAD_SESSIONS_DIR, upload_id)


def _load_upload_session(upload_id: str) -> dict:
    session_dir = _upload_session_dir(upload_id)
    meta_path = os.path.join(session_dir, "session.json")
    if not os.path.isfile(meta_path):
        raise FileNotFoundError("Sesión de subida no encontrada o expirada")
    with open(meta_path, "r", encoding="utf-8") as fh:
        return json.load(fh)


def _save_upload_session(session_dir: str, session: dict):
    os.makedirs(session_dir, exist_ok=True)
    with open(os.path.join(session_dir, "session.json"), "w", encoding="utf-8") as fh:
        json.dump(session, fh)


def _chunk_path(session_dir: str, client_id: str, index: int) -> str:
    if not CLIENT_ID_RE.fullmatch(client_id or ""):
        raise ValueError("Identificador de archivo inválido")
    return os.path.join(session_dir, "chunks", client_id, f"{int(index):06d}.part")


@csrf_exempt
@login_required
@require_POST
def upload_init(request):
    """Create a chunked upload session; returns 409 with per-item conflicts when unresolved."""
    try:
        payload = json.loads(request.body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return JsonResponse({"error": "Cuerpo JSON inválido"}, status=400)
    parent_id = payload.get("parent")
    if not parent_id:
        return JsonResponse({"error": "La subida en Inicio está deshabilitada. Elige una carpeta destino."}, status=400)
    parent = get_object_or_404(File, pk=parent_id, is_folder=True)
    try:
        parent_dir = _ensure_parent_dir(parent)
    except Http404 as e:
        return JsonResponse({"error": str(e)}, status=404)

    items_in = payload.get("items") or []
    if not isinstance(items_in, list) or not items_in:
        return JsonResponse({"error": "No se recibió ningún archivo"}, status=400)
    if len(items_in) > 500:
        return JsonResponse({"error": "Máximo 500 archivos por lote"}, status=400)
    actions = payload.get("actions") or {}
    if not isinstance(actions, dict):
        actions = {}

    plan = []
    seen_ids = set()
    for entry in items_in:
        if not isinstance(entry, dict):
            continue
        client_id = str(entry.get("client_id") or "")
        if not CLIENT_ID_RE.fullmatch(client_id) or client_id in seen_ids:
            return JsonResponse({"error": "Identificador de archivo inválido o repetido"}, status=400)
        seen_ids.add(client_id)
        name = _safe_filename(entry.get("name"))
        if not name:
            return JsonResponse({"error": f"Nombre de archivo inválido: {entry.get('name')}"}, status=400)
        try:
            size = max(0, int(entry.get("size") or 0))
        except (TypeError, ValueError):
            size = 0
        parts = _upload_folder_parts(str(entry.get("path") or ""))
        dest_dir = os.path.join(parent_dir, *parts)
        dest_path = os.path.join(dest_dir, name)
        if not _is_within_allowed(dest_path):
            return JsonResponse({"error": "Ruta no permitida"}, status=403)
        existing = None
        if not parts:
            existing = File.objects.filter(parent=parent, name=name, is_folder=False).first()
        else:
            existing = File.objects.filter(path=dest_path, is_folder=False).first()
        conflict = os.path.exists(dest_path) or existing is not None
        action = str(actions.get(client_id) or "").strip().lower()
        if action and action not in {"overwrite", "rename", "skip"}:
            return JsonResponse({"error": f"Acción inválida para {name}"}, status=400)
        plan.append({
            "client_id": client_id,
            "name": name,
            "parts": parts,
            "display": "/".join(parts + [name]),
            "dest_dir": dest_dir,
            "dest_path": dest_path,
            "size": size,
            "existing": existing,
            "conflict": conflict,
            "action": action,
            "chunks": max(1, (size + CHUNK_SIZE - 1) // CHUNK_SIZE),
        })

    unresolved = [p for p in plan if p["conflict"] and not p["action"]]
    if unresolved:
        conflicts = [{"client_id": p["client_id"], "name": p["name"], "display": p["display"]} for p in unresolved]
        message = (f"Ya existe '{unresolved[0]['display']}'." if len(unresolved) == 1
                   else f"Ya existen {len(unresolved)} archivos con el mismo nombre.")
        return JsonResponse({"conflict": True, "message": message, "conflicts": conflicts}, status=409)

    upload_id = str(uuid.uuid4())
    session_dir = _upload_session_dir(upload_id)
    session_items = []
    reserved = set()
    for p in plan:
        final_name = p["name"]
        if p["conflict"] and p["action"] == "rename":
            base, ext = os.path.splitext(final_name)
            n = 1
            while (f"{final_name}".lower() in reserved or
                   os.path.exists(os.path.join(p["dest_dir"], final_name)) or
                   File.objects.filter(path=os.path.join(p["dest_dir"], final_name)).exists()):
                final_name = f"{base} ({n}){ext}"
                n += 1
        reserved.add(f"{final_name}".lower())
        session_items.append({
            "client_id": p["client_id"],
            "name": p["name"],
            "final_name": final_name,
            "parts": p["parts"],
            "display": p["display"],
            "dest_dir": p["dest_dir"],
            "dest_path": os.path.join(p["dest_dir"], final_name),
            "size": p["size"],
            "chunks": p["chunks"],
            "action": p["action"] if p["conflict"] else "",
            "existing_id": p["existing"].id if p["existing"] and p["action"] != "rename" else None,
            "status": "skip" if p["action"] == "skip" else "ready",
        })
    session = {"parent_id": parent.id, "chunk_size": CHUNK_SIZE, "items": session_items}
    _save_upload_session(session_dir, session)
    return JsonResponse({
        "upload_id": upload_id,
        "chunk_size": CHUNK_SIZE,
        "items": [{"client_id": i["client_id"], "final_name": i["final_name"],
                   "chunks": i["chunks"], "status": i["status"]} for i in session_items],
    })


@csrf_exempt
@login_required
@require_POST
def upload_chunk(request):
    """Store one chunk of a file in an active upload session."""
    upload_id = request.POST.get("upload_id") or ""
    client_id = request.POST.get("client_id") or ""
    try:
        session = _load_upload_session(upload_id)
        session_dir = _upload_session_dir(upload_id)
        chunk_path = _chunk_path(session_dir, client_id, request.POST.get("index"))
    except (ValueError, FileNotFoundError) as e:
        return JsonResponse({"error": str(e)}, status=400)
    item = next((i for i in session["items"] if i["client_id"] == client_id and i["status"] == "ready"), None)
    if not item:
        return JsonResponse({"error": "Archivo no encontrado en la sesión"}, status=404)
    try:
        index = int(request.POST.get("index"))
    except (TypeError, ValueError):
        return JsonResponse({"error": "Índice de chunk inválido"}, status=400)
    if index < 0 or index >= item["chunks"]:
        return JsonResponse({"error": "Índice de chunk fuera de rango"}, status=400)
    chunk = request.FILES.get("file")
    if not chunk:
        return JsonResponse({"error": "Falta el chunk"}, status=400)
    os.makedirs(os.path.dirname(chunk_path), exist_ok=True)
    try:
        with open(chunk_path, "wb+") as dest:
            for block in chunk.chunks():
                dest.write(block)
    except OSError as e:
        return JsonResponse({"error": f"No se pudo guardar el chunk: {e}"}, status=500)
    return JsonResponse({"ok": True, "index": index})


def _write_readonly_error(exc: OSError):
    if isinstance(exc, PermissionError) or getattr(exc, "errno", None) == 30:
        return "No hay permisos para escribir en la carpeta destino. Si usas Docker, monta la ruta sin ':ro'."
    return f"No se pudo guardar el archivo en disco: {exc}"


@csrf_exempt
@login_required
@require_POST
def upload_complete(request):
    """Assemble uploaded chunks into their final paths and update the DB."""
    try:
        payload = json.loads(request.body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return JsonResponse({"error": "Cuerpo JSON inválido"}, status=400)
    upload_id = str(payload.get("upload_id") or "")
    try:
        session = _load_upload_session(upload_id)
        session_dir = _upload_session_dir(upload_id)
    except (ValueError, FileNotFoundError) as e:
        return JsonResponse({"error": str(e)}, status=400)
    parent = get_object_or_404(File, pk=session["parent_id"], is_folder=True)
    results = []
    skipped = []
    try:
        for item in session["items"]:
            if item["status"] == "skip":
                skipped.append(item["display"])
                continue
            missing = [i for i in range(item["chunks"])
                       if not os.path.isfile(_chunk_path(session_dir, item["client_id"], i))]
            if missing:
                return JsonResponse({"error": f"Faltan chunks de '{item['display']}'"}, status=400)
            target_folder, target_dir = _ensure_upload_subfolders(parent, item["parts"])
            dest_path = os.path.join(target_dir, item["final_name"])
            if not _is_within_allowed(dest_path):
                return JsonResponse({"error": "Ruta no permitida"}, status=403)
            existing = File.objects.filter(pk=item["existing_id"]).first() if item["existing_id"] else None
            try:
                with open(dest_path, "wb+") as dest:
                    for idx in range(item["chunks"]):
                        with open(_chunk_path(session_dir, item["client_id"], idx), "rb") as part:
                            shutil.copyfileobj(part, dest)
            except OSError as e:
                return JsonResponse({"error": _write_readonly_error(e)}, status=403)
            stat_size = os.path.getsize(dest_path)
            stat_mtime = os.path.getmtime(dest_path)
            old_size = existing.file_size if existing else 0
            if existing:
                existing.name = item["final_name"]
                existing.path = dest_path
                existing.file_size = stat_size
                existing.last_modified = stat_mtime
                existing.parent = target_folder
                existing.server = target_folder.server
                existing.save()
                file_obj = existing
            else:
                file_obj = File.objects.create(
                    server=target_folder.server, is_folder=False, name=item["final_name"],
                    file_size=stat_size, last_modified=stat_mtime,
                    path=dest_path, parent=target_folder,
                )
            _adjust_folder_sizes(target_folder, stat_size - old_size)
            results.append({"id": file_obj.id, "name": item["display"] if item["parts"] else file_obj.name,
                            "size": file_obj.file_size, "client_id": item["client_id"]})
    finally:
        shutil.rmtree(session_dir, ignore_errors=True)
    return JsonResponse({"ok": True, "files": results, "count": len(results),
                         "skipped": skipped, "parent": parent.id})


@csrf_exempt
@login_required
@require_POST
def upload_cancel(request):
    """Discard an active chunked upload session."""
    try:
        payload = json.loads(request.body.decode("utf-8"))
        upload_id = str(payload.get("upload_id") or "")
        session_dir = _upload_session_dir(upload_id)
    except (UnicodeDecodeError, json.JSONDecodeError, ValueError):
        return JsonResponse({"error": "Sesión inválida"}, status=400)
    shutil.rmtree(session_dir, ignore_errors=True)
    return JsonResponse({"ok": True})


@csrf_exempt
@login_required
@require_POST
def rename_item(request, id):
    file_obj = get_object_or_404(File, pk=id)
    try:
        payload = json.loads(request.body.decode("utf-8") or "{}")
    except json.JSONDecodeError:
        return JsonResponse({"error": "JSON inválido"}, status=400)
    new_name_raw = payload.get("name", "")
    new_name = _safe_filename(new_name_raw)
    if not new_name:
        return JsonResponse({"error": "Nombre inválido"}, status=400)
    if not file_obj.path or not _is_within_allowed(file_obj.path):
        return JsonResponse({"error": "Ruta no permitida"}, status=403)

    old_path = file_obj.path
    parent_dir = os.path.dirname(old_path.rstrip("/"))
    fs_new_name = new_name.rstrip("/")
    if not fs_new_name:
        return JsonResponse({"error": "Nombre inválido"}, status=400)

    new_path = os.path.join(parent_dir, fs_new_name)
    if not _is_within_allowed(new_path):
        return JsonResponse({"error": "Ruta no permitida"}, status=403)

    # Conflict handling
    if os.path.normcase(_norm(old_path)) != os.path.normcase(_norm(new_path)) and os.path.exists(new_path):
        return JsonResponse({"conflict": True, "message": f"Ya existe '{fs_new_name}' en esta ubicación."}, status=409)

    try:
        if os.path.exists(old_path) and os.path.normcase(_norm(old_path)) != os.path.normcase(_norm(new_path)):
            os.rename(old_path, new_path)
    except PermissionError:
        return JsonResponse({"error": "No hay permisos para renombrar en esta ruta (montaje de solo lectura)."}, status=403)
    except OSError as e:
        if getattr(e, "errno", None) == 30:
            return JsonResponse({"error": "El sistema de archivos está en solo lectura. Quita ':ro' del volumen para permitir renombrar."}, status=403)
        return JsonResponse({"error": f"No se pudo renombrar: {e}"}, status=500)

    old_prefix = old_path
    file_obj.name = fs_new_name + ("/" if file_obj.is_folder else "")
    file_obj.path = new_path
    if os.path.exists(new_path):
        file_obj.last_modified = os.path.getmtime(new_path)
        if not file_obj.is_folder:
            try:
                file_obj.file_size = os.path.getsize(new_path)
            except OSError:
                pass
            # refresh mime/video flags by re-saving through model logic
            file_obj.is_video = False
            file_obj.mime_type = None
        file_obj.save()
    else:
        file_obj.save()

    # Update descendants paths for folders
    if file_obj.is_folder:
        descendants = File.objects.filter(path__startswith=old_prefix + os.sep)
        for child in descendants:
            child.path = new_path + child.path[len(old_prefix):]
            child.save()

    return JsonResponse({"ok": True, "id": file_obj.id, "name": file_obj.name})


@csrf_exempt
@login_required
@require_POST
def delete_item(request, id):
    file_obj = get_object_or_404(File, pk=id)
    target_path = file_obj.path
    if not target_path or not _is_within_allowed(target_path):
        return JsonResponse({"error": "Ruta no permitida"}, status=403)

    # Delete from disk
    try:
        if os.path.exists(target_path):
            if file_obj.is_folder:
                shutil.rmtree(target_path)
            else:
                os.remove(target_path)
    except PermissionError:
        return JsonResponse({"error": "No hay permisos para eliminar en esta ruta (montaje de solo lectura)."}, status=403)
    except OSError as e:
        if getattr(e, "errno", None) == 30:
            return JsonResponse({"error": "El sistema de archivos está en solo lectura. Quita ':ro' del volumen para permitir eliminar."}, status=403)
        return JsonResponse({"error": f"No se pudo eliminar: {e}"}, status=500)

    parent_obj = file_obj.parent
    removed_size = file_obj.file_size or 0
    parent_id = file_obj.parent_id
    file_obj.delete()  # cascade removes children
    _adjust_folder_sizes(parent_obj, -removed_size)
    return JsonResponse({"ok": True, "deleted_id": id, "parent_id": parent_id})

@csrf_exempt
def createFiles(request):
    if request.method != "POST":
        return JsonResponse({})

    # Primero limpiar archivos huérfanos
    cleanup_orphaned_files()

    data = json.loads(request.body.decode("utf-8"))
    ip = data.get("server")
    server = Server.objects.filter(ip=ip).first()
    if not server:
        server = Server.objects.create(ip=ip)

    for file in data.get("files", []):
        __recursiveAddFileToDb(file, server)

    return JsonResponse({})


@csrf_exempt
def deleteFiles(request):
    if request.method != "POST":
        return JsonResponse({})
    data = json.loads(request.body.decode("utf-8"))
    ip = data.get("server")
    server = Server.objects.filter(ip=ip).first()
    if not server:
        return JsonResponse({})
    File.objects.filter(server=server).delete()
    server.delete()
    return JsonResponse({})


def __recursiveAddFileToDb(file_data, server, parent=None):
    # Verificar si el archivo/carpeta ya existe
    existing_file = File.objects.filter(
        path=file_data.get("path"), server=server
    ).first()

    if existing_file:
        # Si existe, actualizarlo y establecer el parent correcto
        existing_file.name = file_data.get("name")
        existing_file.file_size = file_data.get("size", 0)
        existing_file.last_modified = file_data.get("last_modified", 0)
        existing_file.parent = parent
        existing_file.save()
        f = existing_file
    else:
        # Si no existe, crearlo
        f_dict = {
            "is_folder": file_data.get("type") == "folder",
            "name": file_data.get("name"),
            "file_size": file_data.get("size", 0),
            "last_modified": file_data.get("last_modified", 0),
            "parent": parent,
            "path": file_data.get("path"),
            "server": server,
        }
        f = File.objects.create(**f_dict)

    # Para carpetas, procesar archivos hijos
    if file_data.get("type") == "folder":
        for _f in file_data.get("files", []):
            __recursiveAddFileToDb(_f, server, f)


def file_list(request):
    files = File.objects.values("id", "path", "file_size", "last_modified")
    return JsonResponse(list(files), safe=False)


def cleanup_orphaned_files():
    """
    Elimina archivos de la base de datos que ya no existen en el sistema de archivos
    """
    all_files = File.objects.all()
    for file in all_files:
        if not os.path.exists(file.path):
            print(f"Eliminando archivo huérfano: {file.path}")
            file.delete()


@csrf_exempt
@login_required
@require_POST
def create_text_file(request):
    """Create a new .md or .txt file in a specific folder."""
    try:
        payload = json.loads(request.body.decode("utf-8") or "{}")
    except json.JSONDecodeError:
        return JsonResponse({"error": "JSON inválido"}, status=400)

    parent_id = payload.get("parent")
    if not parent_id:
        return JsonResponse({"error": "La creación en Inicio está deshabilitada. Entra a una carpeta."}, status=400)

    parent = get_object_or_404(File, pk=parent_id, is_folder=True)
    parent_dir = _ensure_parent_dir(parent)

    raw_name = (payload.get("name") or "").strip()
    ext = (payload.get("ext") or ".md").strip().lower()
    if ext not in {".md", ".txt"}:
        return JsonResponse({"error": "Solo se pueden crear archivos .md o .txt"}, status=400)

    if not raw_name:
        raw_name = "nuevo" + ext

    # If user included extension, normalize/check it
    base_name = _safe_filename(raw_name)
    if not base_name:
        return JsonResponse({"error": "Nombre inválido"}, status=400)

    root, current_ext = os.path.splitext(base_name)
    if current_ext:
        if current_ext.lower() not in {".md", ".txt"}:
            return JsonResponse({"error": "La extensión debe ser .md o .txt"}, status=400)
        ext = current_ext.lower()
        base_name = root
    base_name = _safe_filename(base_name)
    if not base_name:
        return JsonResponse({"error": "Nombre inválido"}, status=400)

    final_name = base_name + ext
    dest_path = os.path.join(parent_dir, final_name)
    if not _is_within_allowed(dest_path):
        return JsonResponse({"error": "Ruta no permitida"}, status=403)

    if os.path.exists(dest_path) or File.objects.filter(parent=parent, name=final_name, is_folder=False).exists():
        return JsonResponse({"conflict": True, "error": f"Ya existe un archivo llamado '{final_name}'."}, status=409)

    try:
        with open(dest_path, "x", encoding="utf-8", newline="") as fh:
            fh.write("")
    except FileExistsError:
        return JsonResponse({"conflict": True, "error": f"Ya existe un archivo llamado '{final_name}'."}, status=409)
    except PermissionError:
        return JsonResponse({"error": "No hay permisos para crear archivos en esta carpeta (montaje de solo lectura)."}, status=403)
    except OSError as e:
        if getattr(e, "errno", None) == 30:
            return JsonResponse({"error": "El sistema de archivos está en solo lectura. Quita ':ro' del volumen para permitir crear archivos."}, status=403)
        return JsonResponse({"error": f"No se pudo crear el archivo: {e}"}, status=500)

    stat_size = os.path.getsize(dest_path)
    stat_mtime = os.path.getmtime(dest_path)
    file_obj = File.objects.create(
        server=parent.server,
        is_folder=False,
        name=final_name,
        file_size=stat_size,
        last_modified=stat_mtime,
        path=dest_path,
        parent=parent,
    )
    _adjust_folder_sizes(parent, stat_size)
    return JsonResponse({"ok": True, "id": file_obj.id, "name": file_obj.name, "size": file_obj.file_size})


@require_GET
def folder_audio(request, id):
    """Return audio files under a folder recursively for playlist playback."""
    folder = get_object_or_404(File, pk=id, is_folder=True)
    # Gather descendant folder IDs
    folder_ids = [folder.id]
    frontier = [folder.id]
    while frontier:
        children = list(File.objects.filter(parent_id__in=frontier, is_folder=True).values_list("id", flat=True))
        folder_ids.extend(children)
        frontier = children

    items = File.objects.filter(
        parent_id__in=folder_ids, is_folder=False
    ).order_by("path")

    result = []
    for item in items:
        if item.is_audio and item.path and os.path.exists(item.path):
            result.append({
                "id": item.id,
                "name": item.name,
                "url": f"/files/stream-audio/{item.id}/",
            })
    return JsonResponse({"tracks": result, "folder": folder.name})


@require_GET
def folder_images(request, id):
    """Return image files under a folder recursively for the gallery viewer."""
    folder = get_object_or_404(File, pk=id, is_folder=True)
    folder_ids = _folder_descendant_ids(folder.id)
    items = File.objects.filter(parent_id__in=folder_ids, is_folder=False).order_by("path")

    result = []
    for item in items:
        if item.is_image and item.path and os.path.exists(item.path):
            result.append({
                "id": item.id,
                "name": item.name,
                "url": f"/files/stream/{item.id}/",
            })
    return JsonResponse({"images": result, "folder": folder.name})


@require_GET
def folder_videos(request, id):
    """Return video files under a folder recursively for the gallery viewer."""
    folder = get_object_or_404(File, pk=id, is_folder=True)
    folder_ids = _folder_descendant_ids(folder.id)
    items = File.objects.filter(parent_id__in=folder_ids, is_folder=False, is_video=True).order_by("path")

    result = []
    for item in items:
        if item.path and os.path.exists(item.path):
            result.append({
                "id": item.id,
                "name": item.name,
                "url": f"/files/stream/{item.id}/",
            })
    return JsonResponse({"videos": result, "folder": folder.name})


@login_required
@require_GET
def folder_tree(request):
    """List all folders for the move/copy destination picker (optionally excluding a subtree)."""
    exclude_raw = (request.GET.get("exclude") or "").strip()
    exclude_ids = set()
    if exclude_raw.isdigit():
        exclude_ids = _folder_descendant_ids(int(exclude_raw))

    roots = [str(p).rstrip("/") for p in (getattr(settings, "INDEX_PATHS", []) or []) if p]
    items = []
    for f in File.objects.filter(is_folder=True).order_by("path"):
        if f.id in exclude_ids:
            continue
        label = (f.path or f.name or "").rstrip("/")
        for root in roots:
            if label == root:
                label = "(raíz indexada)"
                break
            if label.startswith(root + "/"):
                label = label[len(root) + 1:]
                break
        items.append({
            "id": f.id,
            "name": (f.name or "").rstrip("/"),
            "parent_id": f.parent_id,
            "label": label or f.name,
        })
    return JsonResponse({"folders": items})


@csrf_exempt
@login_required
@require_POST
def create_folder(request):
    """Create a new folder inside an indexed folder (disabled at root)."""
    try:
        payload = json.loads(request.body.decode("utf-8") or "{}")
    except json.JSONDecodeError:
        return JsonResponse({"error": "JSON inválido"}, status=400)

    parent_id = payload.get("parent")
    if not parent_id:
        return JsonResponse({"error": "La creación en Inicio está deshabilitada. Entra a una carpeta."}, status=400)

    parent = get_object_or_404(File, pk=parent_id, is_folder=True)
    parent_dir = _ensure_parent_dir(parent)

    name = _safe_filename(payload.get("name", ""))
    if not name:
        return JsonResponse({"error": "Nombre de carpeta inválido"}, status=400)

    dest_path = os.path.join(parent_dir, name)
    if not _is_within_allowed(dest_path):
        return JsonResponse({"error": "Ruta no permitida"}, status=403)

    if os.path.exists(dest_path) or File.objects.filter(parent=parent, name=name, is_folder=True).exists():
        return JsonResponse({"conflict": True, "error": f"Ya existe una carpeta llamada '{name}'."}, status=409)

    try:
        os.makedirs(dest_path, exist_ok=False)
    except FileExistsError:
        return JsonResponse({"conflict": True, "error": f"Ya existe una carpeta llamada '{name}'."}, status=409)
    except PermissionError:
        return JsonResponse({"error": "No hay permisos para crear carpetas en esta ruta (montaje de solo lectura)."}, status=403)
    except OSError as e:
        if getattr(e, "errno", None) == 30:
            return JsonResponse({"error": "El sistema de archivos está en solo lectura. Quita ':ro' del volumen para permitir crear carpetas."}, status=403)
        return JsonResponse({"error": f"No se pudo crear la carpeta: {e}"}, status=500)

    file_obj = File.objects.create(
        server=parent.server,
        is_folder=True,
        name=name,
        path=dest_path,
        parent=parent,
        file_size=0,
        last_modified=os.path.getmtime(dest_path),
    )
    return JsonResponse({"ok": True, "id": file_obj.id, "name": name, "parent_id": parent.id})


def _transfer_item(request, id, move: bool):
    """Move or copy a file/folder (including its subtree) to another folder."""
    file_obj = get_object_or_404(File, pk=id)
    try:
        payload = json.loads(request.body.decode("utf-8") or "{}")
    except json.JSONDecodeError:
        return JsonResponse({"error": "JSON inválido"}, status=400)

    target_id = payload.get("target")
    if not target_id:
        return JsonResponse({"error": "Selecciona una carpeta destino"}, status=400)
    target = get_object_or_404(File, pk=target_id, is_folder=True)
    dest_dir = _ensure_parent_dir(target)

    source_path = (file_obj.path or "").rstrip(os.sep)
    if not source_path or not os.path.exists(source_path):
        return JsonResponse({"error": "El origen no existe en disco"}, status=404)
    if not _is_within_allowed(source_path):
        return JsonResponse({"error": "Ruta de origen no permitida"}, status=403)

    # Never allow moving/copying a folder into itself or one of its descendants
    if file_obj.is_folder and _is_descendant_path(dest_dir, source_path):
        return JsonResponse({"error": "No se puede seleccionar la propia carpeta o una subcarpeta como destino."}, status=400)

    base_name = os.path.basename(source_path)
    dest_path = os.path.join(dest_dir, base_name)
    action = (payload.get("action") or "rename").strip().lower()

    conflict = os.path.exists(dest_path) or File.objects.filter(
        parent=target, name=base_name, is_folder=file_obj.is_folder
    ).exists()
    removed_size = 0
    if conflict:
        if action == "rename":
            base_name = _unique_name(dest_dir, base_name)
            dest_path = os.path.join(dest_dir, base_name)
        elif action == "overwrite":
            removed_size = _remove_existing_destination(dest_path, target, base_name)
            _adjust_folder_sizes(target, -removed_size)
        else:
            return JsonResponse({
                "conflict": True,
                "message": f"Ya existe '{base_name}' en la carpeta destino.",
            }, status=409)

    if not _is_within_allowed(dest_path):
        return JsonResponse({"error": "Ruta destino no permitida"}, status=403)

    old_parent = file_obj.parent
    source_size = file_obj.file_size or 0
    db_old_prefix = source_path

    try:
        if move:
            shutil.move(source_path, dest_path)
        elif file_obj.is_folder:
            shutil.copytree(source_path, dest_path)
        else:
            shutil.copy2(source_path, dest_path)
    except PermissionError:
        return JsonResponse({"error": "No hay permisos para esta operación (montaje de solo lectura)."}, status=403)
    except OSError as e:
        if getattr(e, "errno", None) == 30:
            return JsonResponse({"error": "El sistema de archivos está en solo lectura. Quita ':ro' del volumen."}, status=403)
        return JsonResponse({"error": f"No se pudo {'mover' if move else 'copiar'}: {e}"}, status=500)

    if move:
        file_obj.name = base_name + ("/" if file_obj.is_folder else "")
        file_obj.path = dest_path
        file_obj.parent = target
        file_obj.server = target.server
        if os.path.exists(dest_path):
            file_obj.last_modified = os.path.getmtime(dest_path)
            if not file_obj.is_folder:
                file_obj.file_size = os.path.getsize(dest_path)
            # recalculate is_video / mime_type via model save()
            file_obj.is_video = False
            file_obj.mime_type = None
        file_obj.save()

        if file_obj.is_folder:
            for child in File.objects.filter(path__startswith=db_old_prefix + os.sep):
                if child.path.startswith(db_old_prefix + os.sep):
                    child.path = dest_path + child.path[len(db_old_prefix):]
                    child.save()

        _adjust_folder_sizes(old_parent, -source_size)
        _adjust_folder_sizes(target, source_size)
        return JsonResponse({
            "ok": True, "id": file_obj.id, "name": base_name,
            "target_id": target.id, "action": "move",
        })

    # Copy: create DB entry (and subtree entries for folders)
    new_size = os.path.getsize(dest_path) if os.path.isfile(dest_path) else 0
    new_root = File.objects.create(
        server=target.server,
        is_folder=file_obj.is_folder,
        name=base_name + ("/" if file_obj.is_folder else ""),
        file_size=new_size,
        last_modified=os.path.getmtime(dest_path),
        path=dest_path,
        parent=target,
    )
    total_size = new_size
    if file_obj.is_folder:
        descendants = list(
            File.objects.filter(path__startswith=db_old_prefix + os.sep).order_by("path")
        )
        mapping = {file_obj.id: new_root.id}
        for child in descendants:
            rel = child.path[len(db_old_prefix):]
            child_path = dest_path + rel
            new_child = File.objects.create(
                server=target.server,
                is_folder=child.is_folder,
                name=child.name,
                file_size=child.file_size,
                last_modified=child.last_modified,
                path=child_path,
                parent_id=mapping.get(child.parent_id, new_root.id),
            )
            mapping[child.id] = new_child.id
            if not child.is_folder:
                total_size += child.file_size or 0

    _adjust_folder_sizes(target, total_size)
    return JsonResponse({
        "ok": True, "id": new_root.id, "name": base_name,
        "target_id": target.id, "action": "copy",
    })


@csrf_exempt
@login_required
@require_POST
def move_item(request, id):
    return _transfer_item(request, id, move=True)


@csrf_exempt
@login_required
@require_POST
def copy_item(request, id):
    return _transfer_item(request, id, move=False)
