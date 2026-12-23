# HomeServer

Servidor local en Django para navegar, reproducir y descargar archivos.

## Configuración

1. Copia `.env.example` a `.env` y ajusta los valores:
   - `SECRET_KEY`
   - `DEBUG`
   - `ALLOWED_HOSTS`
   - `INDEX_PATHS` (rutas a indexar, separadas por coma)
   - `INDEX_SERVER_NAME`
   - `INDEX_API_BASE`

## Ejecución con Docker

```bash
docker compose up --build
```

La app quedará disponible en `http://localhost:8000`.

## Indexar archivos

Con el servicio corriendo:

```bash
docker compose exec web python manage.py load_files
```

> Nota: en `docker-compose.yml` se monta el host en `/data` como ejemplo. Ajusta el volumen y `INDEX_PATHS` según tus carpetas reales. Si quieres subir/editar/eliminar archivos desde la app, monta la carpeta con permisos de escritura (no uses `:ro`).
