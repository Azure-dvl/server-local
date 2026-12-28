"""
URL configuration for python_casa project.

The `urlpatterns` list routes URLs to views. For more information please see:
    https://docs.djangoproject.com/en/5.2/topics/http/urls/
Examples:
Function views
    1. Add an import:  from my_app import views
    2. Add a URL to urlpatterns:  path('', views.home, name='home')
Class-based views
    1. Add an import:  from other_app.views import Home
    2. Add a URL to urlpatterns:  path('', Home.as_view(), name='home')
Including another URLconf
    1. Import the include() function: from django.urls import include, path
    2. Add a URL to urlpatterns:  path('blog/', include('blog.urls'))
"""

import mimetypes

from django.contrib import admin
from django.contrib.staticfiles import finders
from django.http import FileResponse, Http404
from django.urls import path, include, re_path

from files.views import ChannelView


def serve_static(request, path):
    """Sirve archivos estáticos incluso si DEBUG=False (runserver local)."""
    found = finders.find(path)
    if not found:
        raise Http404("Archivo estático no encontrado")
    content_type, encoding = mimetypes.guess_type(found)
    response = FileResponse(open(found, "rb"), content_type=content_type or "application/octet-stream")
    if encoding:
        response["Content-Encoding"] = encoding
    return response


urlpatterns = [
    path("", ChannelView.as_view(), name="index.index"),
    path("files/", include("files.urls")),
    path("api/files/", include("files.urls_api")),
    path("admin/", admin.site.urls),
    re_path(r"^static/(?P<path>.*)$", serve_static, name="serve_static"),
]
