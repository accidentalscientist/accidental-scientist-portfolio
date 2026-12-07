import json
from io import StringIO

from django.contrib.auth.models import User
from django.test import TestCase, override_settings
from django.urls import reverse

from .models import AppToken, StillpointSession


@override_settings(ALLOWED_HOSTS=['testserver'])
class StillpointTests(TestCase):
    def test_timer_ok(self):
        self.assertEqual(self.client.get('/stillpoint/').status_code, 200)


@override_settings(ALLOWED_HOSTS=['testserver'])
class StillpointSessionSyncTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user('sp_user', password='pw12345a', is_staff=False, is_superuser=False)
        self.url = reverse('stillpoint:sessions')

    def test_anonymous_get_returns_empty_without_error(self):
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {'sessions': []})

    def test_signed_out_post_is_refused_so_the_browser_keeps_it(self):
        # A 200 here used to tell a phone whose sign-in had expired that its
        # session was saved, when it had been thrown away.
        response = self.client.post(
            self.url,
            data=json.dumps({'completedAt': '2026-08-19T09:00:00Z', 'durationSeconds': 900, 'mode': 'master'}),
            content_type='application/json',
        )
        self.assertEqual(response.status_code, 401)
        self.assertEqual(StillpointSession.objects.count(), 0)

    def test_the_same_sit_sent_twice_is_stored_once(self):
        self.client.login(username='sp_user', password='pw12345a')
        payload = json.dumps({'completedAt': '2026-08-19T09:00:00.123Z', 'durationSeconds': 900, 'mode': 'master'})
        first = self.client.post(self.url, data=payload, content_type='application/json')
        retry = self.client.post(self.url, data=payload, content_type='application/json')
        self.assertEqual((first.status_code, retry.status_code), (200, 200))
        self.assertEqual((first.json()['created'], retry.json()['created']), (True, False))
        self.assertEqual(StillpointSession.objects.filter(user=self.user).count(), 1)

    def test_a_session_saved_from_the_phone_is_read_on_the_laptop(self):
        from django.test import Client
        phone, laptop = Client(enforce_csrf_checks=True), Client(enforce_csrf_checks=True)
        for device in (phone, laptop):
            self.assertTrue(device.login(username='sp_user', password='pw12345a'))
            device.get(reverse('stillpoint:timer'))  # hands the browser its CSRF cookie
        response = phone.post(
            self.url,
            data=json.dumps({'completedAt': '2026-11-27T07:15:00Z', 'durationSeconds': 900, 'mode': 'master'}),
            content_type='application/json',
            HTTP_X_CSRFTOKEN=phone.cookies['csrftoken'].value,  # read from the cookie, as the page now does
        )
        self.assertEqual(response.status_code, 200)
        sessions = laptop.get(self.url).json()['sessions']
        self.assertEqual([s['completedAt'] for s in sessions], ['2026-11-27T07:15:00+00:00'])

    def test_timer_page_has_the_unsaved_notice_and_login_link(self):
        response = self.client.get(reverse('stillpoint:timer'))
        self.assertContains(response, 'id="sp-notice"')
        self.assertContains(response, f'STILLPOINT_LOGIN_URL = "{reverse("life_compass:login")}"')

    def test_the_rings_are_hidden_inside_the_guide_until_asked_for(self):
        body = self.client.get(reverse('stillpoint:timer')).content.decode()
        guide = body.split('class="stillpoint__guide"')[1].split('</details>')[0]
        self.assertIn('id="sp-rings-trigger"', guide)
        self.assertIn('aria-expanded="false"', guide)
        self.assertRegex(guide, r'<figure class="sp-rings" id="sp-rings" hidden>')

    def test_authenticated_post_then_get_round_trips(self):
        self.client.login(username='sp_user', password='pw12345a')
        response = self.client.post(
            self.url,
            data=json.dumps({'completedAt': '2026-08-19T09:00:00Z', 'durationSeconds': 900, 'mode': 'master'}),
            content_type='application/json',
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(StillpointSession.objects.filter(user=self.user).count(), 1)

        get_response = self.client.get(self.url)
        sessions = get_response.json()['sessions']
        self.assertEqual(len(sessions), 1)
        self.assertEqual(sessions[0]['durationSeconds'], 900)
        self.assertEqual(sessions[0]['mode'], 'master')

    def test_post_rejects_invalid_payload(self):
        self.client.login(username='sp_user', password='pw12345a')
        response = self.client.post(
            self.url,
            data=json.dumps({'completedAt': '', 'durationSeconds': 900, 'mode': 'master'}),
            content_type='application/json',
        )
        self.assertEqual(response.status_code, 400)


class RingsSampleTests(TestCase):
    """?rings=demo shows sample sits on a local server only, never live."""

    @override_settings(DEBUG=False)
    def test_sample_is_off_on_the_live_site(self):
        response = self.client.get(reverse('stillpoint:timer') + '?rings=demo')
        self.assertContains(response, 'window.STILLPOINT_RINGS_DEMO = false;')

    @override_settings(DEBUG=True)
    def test_sample_is_on_locally_only_when_asked(self):
        self.assertContains(self.client.get(reverse('stillpoint:timer') + '?rings=demo'),
                            'window.STILLPOINT_RINGS_DEMO = true;')
        self.assertContains(self.client.get(reverse('stillpoint:timer')),
                            'window.STILLPOINT_RINGS_DEMO = false;')


class AndroidAppBuildTests(TestCase):
    """The Android app's page is built from the same markup, timer and bells
    as the website, minus what needs the server."""

    def test_app_build_carries_the_sites_timer_and_bells(self):
        import tempfile
        from pathlib import Path

        from django.core.management import call_command

        from .bells import MARK_BELLS, OPENING_BELLS

        with tempfile.TemporaryDirectory() as folder:
            out = Path(folder) / 'www'
            call_command('build_stillpoint_app', str(out), stdout=StringIO())
            html = (out / 'index.html').read_text(encoding='utf-8')
            self.assertIn('id="sp-ring"', html)
            self.assertIn('js/native-bells.js', html)
            self.assertIn('js/account.js', html)
            self.assertTrue((out / 'js' / 'account.js').is_file())
            self.assertIn("window.STILLPOINT_APP_SITE = 'https://accidentalscientist.net';", html)
            self.assertIn('id="sp-account-form"', html)  # the app signs in by token, in place
            self.assertNotIn('Guide me', html)          # guided sessions live on the server
            self.assertNotIn('Log in', html)            # no link to the website's login page
            for name in OPENING_BELLS + MARK_BELLS:
                self.assertIn(f'"audio/{name}"', html)
                self.assertTrue((out / 'audio' / name).is_file())
            site_timer = Path(__file__).parent / 'static' / 'stillpoint' / 'js' / 'timer.js'
            self.assertEqual((out / 'js' / 'timer.js').read_bytes(), site_timer.read_bytes())

    def test_website_page_still_offers_both_modes_and_every_bell(self):
        from .bells import MARK_BELLS, OPENING_BELLS

        response = self.client.get('/stillpoint/')
        self.assertContains(response, 'Guide me')
        for name in OPENING_BELLS + MARK_BELLS:
            self.assertContains(response, f'stillpoint/audio/{name}')


@override_settings(ALLOWED_HOSTS=['testserver'], STILLPOINT_APP_ORIGINS=['https://localhost'])
class AppSignInTests(TestCase):
    """The phone app signs in with a token instead of the site's cookie."""

    APP = 'https://localhost'

    def setUp(self):
        from django.core.cache import cache
        cache.clear()  # the sign-in lock-out counts live in the cache
        self.user = User.objects.create_user('sp_app', password='pw12345a')
        self.sit = {'completedAt': '2026-12-08T07:30:00+00:00', 'durationSeconds': 900, 'mode': 'master'}

    def sign_in(self, password='pw12345a', **extra):
        return self.client.post(
            reverse('stillpoint:app_sign_in'),
            data=json.dumps({'username': 'sp_app', 'password': password}),
            content_type='application/json', HTTP_ORIGIN=self.APP, **extra,
        )

    def token(self):
        return self.sign_in().json()['token']

    def bearer(self, token):
        return {'HTTP_AUTHORIZATION': f'Bearer {token}', 'HTTP_ORIGIN': self.APP}

    def test_sign_in_gives_a_token_and_stores_only_its_digest(self):
        response = self.sign_in()
        self.assertEqual(response.status_code, 200)
        token = response.json()['token']
        self.assertEqual(response.json()['username'], 'sp_app')
        self.assertEqual(response['Access-Control-Allow-Origin'], self.APP)
        stored = AppToken.objects.get(user=self.user)
        self.assertNotEqual(stored.digest, token)
        self.assertEqual(len(stored.digest), 64)

    def test_a_wrong_password_is_refused(self):
        response = self.sign_in(password='wrong')
        self.assertEqual(response.status_code, 401)
        self.assertFalse(AppToken.objects.exists())

    def test_repeated_wrong_passwords_lock_the_app_sign_in_too(self):
        for _ in range(10):
            self.sign_in(password='wrong')
        response = self.sign_in()
        self.assertEqual(response.status_code, 429)
        self.assertEqual(response['Access-Control-Allow-Origin'], self.APP)  # so the app can read why

    def test_the_browser_preflight_is_answered_for_the_app_only(self):
        url = reverse('stillpoint:app_sessions')
        response = self.client.options(url, HTTP_ORIGIN=self.APP, HTTP_ACCESS_CONTROL_REQUEST_METHOD='POST')
        self.assertEqual(response.status_code, 204)
        self.assertEqual(response['Access-Control-Allow-Origin'], self.APP)
        self.assertIn('Authorization', response['Access-Control-Allow-Headers'])
        other = self.client.options(url, HTTP_ORIGIN='https://example.com')
        self.assertNotIn('Access-Control-Allow-Origin', other)

    def test_a_sit_saved_from_the_app_is_in_the_account(self):
        token = self.token()
        url = reverse('stillpoint:app_sessions')
        saved = self.client.post(url, data=json.dumps(self.sit), content_type='application/json', **self.bearer(token))
        self.assertEqual(saved.status_code, 200)
        again = self.client.post(url, data=json.dumps(self.sit), content_type='application/json', **self.bearer(token))
        self.assertFalse(again.json()['created'])
        self.assertEqual(StillpointSession.objects.filter(user=self.user).count(), 1)
        listed = self.client.get(url, **self.bearer(token)).json()['sessions']
        self.assertEqual([s['durationSeconds'] for s in listed], [900])
        self.assertIsNotNone(AppToken.objects.get().last_used_at)

    def test_the_website_sees_sits_saved_from_the_app(self):
        token = self.token()
        self.client.post(reverse('stillpoint:app_sessions'), data=json.dumps(self.sit),
                         content_type='application/json', **self.bearer(token))
        self.client.login(username='sp_app', password='pw12345a')
        listed = self.client.get(reverse('stillpoint:sessions')).json()['sessions']
        self.assertEqual(len(listed), 1)

    def test_without_a_valid_token_the_app_is_told_it_is_signed_out(self):
        url = reverse('stillpoint:app_sessions')
        for headers in ({}, self.bearer('not-a-token'), {'HTTP_AUTHORIZATION': 'Token x'}):
            response = self.client.post(url, data=json.dumps(self.sit), content_type='application/json', **headers)
            self.assertEqual(response.status_code, 401)
        self.assertFalse(StillpointSession.objects.exists())

    def test_the_site_cookie_alone_does_not_sign_the_app_api_in(self):
        self.client.login(username='sp_app', password='pw12345a')
        response = self.client.get(reverse('stillpoint:app_sessions'))
        self.assertEqual(response.status_code, 401)

    def test_signing_out_revokes_the_token(self):
        token = self.token()
        out = self.client.post(reverse('stillpoint:app_sign_out'), **self.bearer(token))
        self.assertEqual(out.status_code, 200)
        self.assertFalse(AppToken.objects.exists())
        response = self.client.get(reverse('stillpoint:app_sessions'), **self.bearer(token))
        self.assertEqual(response.status_code, 401)

    def test_a_deactivated_account_is_signed_out(self):
        token = self.token()
        self.user.is_active = False
        self.user.save()
        response = self.client.get(reverse('stillpoint:app_sessions'), **self.bearer(token))
        self.assertEqual(response.status_code, 401)

    def test_other_methods_are_refused(self):
        self.assertEqual(self.client.get(reverse('stillpoint:app_sign_in'), HTTP_ORIGIN=self.APP).status_code, 405)
