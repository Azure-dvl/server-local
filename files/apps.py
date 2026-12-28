from django.apps import AppConfig


class FilesConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "files"

    def ready(self):
        # Registrar el usuario por defecto del .env tras cada migración,
        # cuando las tablas de auth ya existen.
        from django.conf import settings
        from django.contrib.auth import get_user_model
        from django.db.models.signals import post_migrate
        from django.dispatch import receiver

        @receiver(post_migrate, sender=self)
        def create_index_user(sender, **kwargs):
            username = getattr(settings, "INDEX_USER", "") or ""
            password = getattr(settings, "INDEX_PASSWORD", "") or ""
            if not username or not password:
                return
            User = get_user_model()
            user, created = User.objects.get_or_create(
                username=username,
                defaults={"is_staff": False, "is_superuser": False},
            )
            # Mantener la contraseña sincronizada con el .env en cada arranque/migración.
            if not user.check_password(password):
                user.set_password(password)
                user.save(update_fields=["password"])
