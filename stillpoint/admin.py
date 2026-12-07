from django.contrib import admin
from .models import AppToken, GuidedMeditation, StillpointSession


@admin.register(GuidedMeditation)
class GuidedMeditationAdmin(admin.ModelAdmin):
    list_display = ('title', 'order')
    list_editable = ('order',)
    search_fields = ('title',)


@admin.register(StillpointSession)
class StillpointSessionAdmin(admin.ModelAdmin):
    list_display = ('user', 'completed_at', 'duration_seconds', 'mode', 'guided_session')
    list_filter = ('mode', 'user')
    date_hierarchy = 'completed_at'


@admin.register(AppToken)
class AppTokenAdmin(admin.ModelAdmin):
    """Delete a row to sign that phone out of StillPoint."""
    list_display = ('user', 'created_at', 'last_used_at')
    list_filter = ('user',)
    readonly_fields = ('user', 'created_at', 'last_used_at')

    def has_add_permission(self, request):
        return False  # tokens are only made by signing in from the app
