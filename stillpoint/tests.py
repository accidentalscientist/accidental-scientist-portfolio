import json

from django.contrib.auth.models import User
from django.test import TestCase, override_settings
from django.urls import reverse

from .models import StillpointSession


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
