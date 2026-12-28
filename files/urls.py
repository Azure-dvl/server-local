from django.urls import path

from . import views

urlpatterns = [
    path("", views.FileListView.as_view(), name="files.index"),
    path("channel/", views.ChannelView.as_view(), name="files.channel"),
    path("login/", views.explorer_login, name="files.login"),
    path("logout/", views.explorer_logout, name="files.logout"),
    path("library/", views.library_feed, name="files.library"),
    path("search/", views.library_search, name="files.search"),
    path("download/<int:id>/", views.download, name="download"),
    path("stream/<int:id>/", views.stream_file, name="stream_file"),
    path("stream-audio/<int:id>/", views.stream_audio, name="stream_audio"),
    path("folder-audio/<int:id>/", views.folder_audio, name="folder_audio"),
    path("folder-images/<int:id>/", views.folder_images, name="folder_images"),
    path("folder-videos/<int:id>/", views.folder_videos, name="folder_videos"),
    path("folder-tree/", views.folder_tree, name="files.folder_tree"),
    path("download-folder/<int:id>/", views.download_folder, name="download_folder"),
    path("upload/", views.upload_file, name="files.upload"),
    path("upload-init/", views.upload_init, name="files.upload_init"),
    path("upload-chunk/", views.upload_chunk, name="files.upload_chunk"),
    path("upload-complete/", views.upload_complete, name="files.upload_complete"),
    path("upload-cancel/", views.upload_cancel, name="files.upload_cancel"),
    path("create-text/", views.create_text_file, name="files.create_text"),
    path("create-folder/", views.create_folder, name="files.create_folder"),
    path("item/<int:id>/content/", views.file_content, name="files.content"),
    path("item/<int:id>/save/", views.save_file_content, name="files.save_content"),
    path("item/<int:id>/rename/", views.rename_item, name="files.rename"),
    path("item/<int:id>/move/", views.move_item, name="files.move"),
    path("item/<int:id>/copy/", views.copy_item, name="files.copy"),
    path("item/<int:id>/delete/", views.delete_item, name="files.delete_item"),
]
