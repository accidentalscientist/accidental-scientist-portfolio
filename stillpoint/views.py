import hashlib
import json
import secrets
from functools import wraps

from django.conf import settings
from django.contrib.auth import authenticate
from django.http import HttpResponse, JsonResponse
from django.shortcuts import render
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from django.views.decorators.csrf import csrf_exempt, csrf_protect
from django.views.decorators.http import require_http_methods

from config.login_throttle import LOCKED_OUT_MESSAGE, clear_failures, is_locked_out

from .bells import MARK_BELLS, OPENING_BELLS
from .models import AppToken, GuidedMeditation, StillpointSession

MAX_SESSIONS_RETURNED = 500


def timer(request):
    guided_sessions = GuidedMeditation.objects.all()
    return render(request, 'stillpoint/timer.html', {
        'guided_sessions': guided_sessions,
        'opening_bells': OPENING_BELLS,
        'mark_bells': MARK_BELLS,
        # ?rings=demo fills the rings with a sample of sits, on a local
        # development server only, to judge the drawing with real-looking data
        'rings_demo': settings.DEBUG and request.GET.get('rings') == 'demo',
    })


def _save_session(user, body):
    """Store one finished sit sent by the website or the app."""
    try:
        payload = json.loads(body)
    except (json.JSONDecodeError, UnicodeDecodeError):
        return JsonResponse({"error": "Invalid JSON."}, status=400)
    if not isinstance(payload, dict):
        return JsonResponse({"error": "Invalid session payload."}, status=400)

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
        user=user,
        completed_at=completed_at,
        defaults={
            # the longest dial setting is an hour; six is a generous ceiling
            "duration_seconds": min(max(0, int(duration_seconds)), 6 * 60 * 60),
            "mode": mode,
            "guided_session": guided_session,
        },
    )
    return JsonResponse({"status": "ok", "created": created})


def _list_sessions(user):
    queryset = StillpointSession.objects.filter(user=user).select_related('guided_session')[:MAX_SESSIONS_RETURNED]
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
        return _save_session(request.user, request.body)
    return _list_sessions(request.user)


# ── The phone app's API ──
# The app's page is not on this site (Android serves it from https://localhost),
# so it can't use the site's sign-in cookie. It signs in once with a username
# and password, keeps the token it is given, and sends that token with every
# call. CSRF protection guards cookies, which these calls never carry, so
# they are exempt; cross-origin calls are allowed only from the app's page.

def _digest(token):
    return hashlib.sha256(token.encode('utf-8')).hexdigest()


def _token_from(request):
    header = request.META.get('HTTP_AUTHORIZATION', '')
    scheme, _, token = header.partition(' ')
    if scheme.lower() != 'bearer' or not token.strip():
        return None
    return (
        AppToken.objects.select_related('user')
        .filter(digest=_digest(token.strip()), user__is_active=True)
        .first()
    )


def _app_api(methods):
    """Allow the app's page to call a view: answer the browser's preflight
    and label each reply as readable by that page, and by no other."""
    allowed = ', '.join(methods + ['OPTIONS'])

    def decorate(view):
        @csrf_exempt
        @wraps(view)
        def wrapped(request, *args, **kwargs):
            if request.method == 'OPTIONS':
                response = HttpResponse(status=204)
            elif request.method not in methods:
                response = HttpResponse(status=405)
                response['Allow'] = allowed
            else:
                response = view(request, *args, **kwargs)
            origin = request.META.get('HTTP_ORIGIN')
            if origin and origin in settings.STILLPOINT_APP_ORIGINS:
                response['Access-Control-Allow-Origin'] = origin
                response['Access-Control-Allow-Methods'] = allowed
                response['Access-Control-Allow-Headers'] = 'Authorization, Content-Type'
                response['Access-Control-Max-Age'] = '86400'
            response['Vary'] = 'Origin'
            return response
        return wrapped
    return decorate


@_app_api(['POST'])
def app_sign_in(request):
    """Exchange the site's username and password for an app token.

    Failed attempts count towards the same lock-out as the site's sign-in
    forms (config.login_throttle)."""
    if is_locked_out(request):
        return JsonResponse({"error": LOCKED_OUT_MESSAGE}, status=429)
    try:
        payload = json.loads(request.body)
    except (json.JSONDecodeError, UnicodeDecodeError):
        payload = None
    if not isinstance(payload, dict):
        return JsonResponse({"error": "Invalid JSON."}, status=400)
    username = str(payload.get('username') or '').strip()
    password = str(payload.get('password') or '')
    if not username or not password:
        return JsonResponse({"error": "Enter your username and password."}, status=400)

    # authenticate() fires user_login_failed on a wrong password, which the
    # throttle counts
    user = authenticate(request, username=username, password=password)
    if user is None:
        return JsonResponse({"error": "That username and password don't match."}, status=401)
    clear_failures(request)  # authenticate() alone doesn't fire user_logged_in

    token = secrets.token_urlsafe(32)
    AppToken.objects.create(user=user, digest=_digest(token))
    return JsonResponse({"token": token, "username": user.get_username()})


@_app_api(['POST'])
def app_sign_out(request):
    """Forget this phone's token. Signing out twice is not an error."""
    app_token = _token_from(request)
    if app_token is not None:
        app_token.delete()
    return JsonResponse({"status": "ok"})


@_app_api(['GET', 'POST'])
def app_sessions(request):
    """The app's version of sessions(): the same records, signed in by token.
    An unknown or revoked token is refused with 401, so the app keeps its
    sits and asks to sign in again."""
    app_token = _token_from(request)
    if app_token is None:
        return JsonResponse({"error": "Signed out. Sign in again to save your sits."}, status=401)
    now = timezone.now()
    if app_token.last_used_at is None or (now - app_token.last_used_at).total_seconds() > 3600:
        AppToken.objects.filter(pk=app_token.pk).update(last_used_at=now)
    if request.method == 'POST':
        return _save_session(app_token.user, request.body)
    return _list_sessions(app_token.user)
