"""A brake on password guessing at the site's sign-in forms.

Ten failed attempts from one address within fifteen minutes and further
sign-in POSTs from it are refused (HTTP 429) until the window passes; a
successful sign-in clears the count. Counts live in Django's default cache.
With the local-memory cache each Gunicorn worker counts separately, so the
effective limit is ten per worker: a brake, not a wall. A shared cache would
make it exact.

The StillPoint app's sign-in (stillpoint.views.app_sign_in) shares the same
count through is_locked_out(), and answers 429 itself, so its reply carries
the headers the app needs to read it.
"""
from django.contrib.auth.signals import user_logged_in, user_login_failed
from django.core.cache import cache
from django.dispatch import receiver
from django.http import HttpResponse

LOGIN_PATHS = ('/admin/login/', '/life-compass/login/')
MAX_FAILURES = 10
WINDOW_SECONDS = 15 * 60


def client_ip(request):
    """The visitor's address as nginx saw it.

    nginx's proxy_params *appends* the real peer to X-Forwarded-For, so the
    last entry is the trustworthy one; anything before it was supplied by the
    client and can be forged.
    """
    forwarded = request.META.get('HTTP_X_FORWARDED_FOR', '')
    if forwarded:
        return forwarded.split(',')[-1].strip()
    return request.META.get('REMOTE_ADDR', '')


def _key(request):
    return f'login-failures:{client_ip(request)}'


def is_locked_out(request):
    return cache.get(_key(request), 0) >= MAX_FAILURES


def clear_failures(request):
    cache.delete(_key(request))


LOCKED_OUT_MESSAGE = 'Too many failed sign-in attempts from this address. Try again in 15 minutes.'


@receiver(user_login_failed)
def _count_failure(sender, credentials, request=None, **kwargs):
    if request is None:
        return
    key = _key(request)
    if cache.add(key, 1, WINDOW_SECONDS):
        return
    try:
        cache.incr(key)
    except ValueError:  # expired between add() and incr()
        cache.set(key, 1, WINDOW_SECONDS)


@receiver(user_logged_in)
def _clear_failures(sender, request=None, user=None, **kwargs):
    if request is not None:
        clear_failures(request)


class LoginThrottleMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if (
            request.method == 'POST'
            and request.path in LOGIN_PATHS
            and is_locked_out(request)
        ):
            return HttpResponse(
                LOCKED_OUT_MESSAGE,
                status=429, content_type='text/plain; charset=utf-8',
            )
        return self.get_response(request)
