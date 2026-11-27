import json

from django.http import JsonResponse
from django.shortcuts import render
from django.utils.dateparse import parse_datetime
from django.views.decorators.csrf import csrf_protect
from django.views.decorators.http import require_http_methods

from .models import GuidedMeditation, StillpointSession

MAX_SESSIONS_RETURNED = 500


def timer(request):
    guided_sessions = GuidedMeditation.objects.all()
    return render(request, 'stillpoint/timer.html', {
        'guided_sessions': guided_sessions,
    })


@csrf_protect
@require_http_methods(["GET", "POST"])
def sessions(request):
    """Server-side session log for signed-in users only. Anonymous visitors
    keep the localStorage-only demo and never post here.

    A POST without a session is refused with 401 rather than quietly
    accepted: it means a page that was signed in has since lost its sign-in
    (expired, or signed out elsewhere), and the browser must keep the
    session and retry after signing in, not believe it was saved.
    """
    if not request.user.is_authenticated:
        if request.method == "POST":
            return JsonResponse({"error": "Signed out. Log in to save this session."}, status=401)
        return JsonResponse({"sessions": []})

    if request.method == "POST":
        try:
            payload = json.loads(request.body)
        except (json.JSONDecodeError, UnicodeDecodeError):
            return JsonResponse({"error": "Invalid JSON."}, status=400)

        completed_at = parse_datetime(payload.get("completedAt") or "")
        duration_seconds = payload.get("durationSeconds")
        mode = payload.get("mode")
        if not completed_at or not isinstance(duration_seconds, (int, float)) or mode not in ('master', 'student'):
            return JsonResponse({"error": "Invalid session payload."}, status=400)

        guided_session = None
        guided_session_id = payload.get("guidedSessionId")
        if guided_session_id:
            guided_session = GuidedMeditation.objects.filter(pk=guided_session_id).first()

        # The browser retries a session until it hears back, so the same sit can
        # arrive twice (a reply lost on a phone signal). Its completion moment
        # identifies it: the second arrival is acknowledged, not stored again.
        _, created = StillpointSession.objects.get_or_create(
            user=request.user,
            completed_at=completed_at,
            defaults={
                "duration_seconds": max(0, int(duration_seconds)),
                "mode": mode,
                "guided_session": guided_session,
            },
        )
        return JsonResponse({"status": "ok", "created": created})

    queryset = StillpointSession.objects.filter(user=request.user)[:MAX_SESSIONS_RETURNED]
    return JsonResponse({
        "sessions": [
            {
                "completedAt": session.completed_at.isoformat(),
                "durationSeconds": session.duration_seconds,
                "mode": session.mode,
                "guidedSessionTitle": session.guided_session.title if session.guided_session_id else None,
            }
            for session in queryset
        ],
    })
