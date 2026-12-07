import json
import os
import shutil
import tempfile
from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import patch

from django.core.cache import cache
from django.core.management import call_command
from django.test import SimpleTestCase, TestCase, override_settings
from django.urls import reverse
from django.utils import timezone

from .email_service import ContactDeliveryError, send_contact_notification
from .models import BlogImage, BlogPost, Contact, Project


@override_settings(ALLOWED_HOSTS=['testserver'])
class PageSmokeTests(TestCase):
    def test_home_ok(self):
        self.assertEqual(self.client.get(reverse('home')).status_code, 200)

    def test_projects_ok(self):
        response = self.client.get(reverse('projects'))
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, 'NEM Dashboard')
        self.assertContains(response, 'ChargeTrace')
        self.assertContains(response, 'FlowTrace')
        # Status labels are deliberately consolidated to four: NEM Dashboard
        # keeps its own, its three children plus Stillpoint share "Live tool",
        # World Ledger is "Live model", Life Compass and Portfolio Pulse are
        # "Live demo". "Live tool" appearing three times (the NEM children)
        # is the intended state, not a leaked fallback.
        self.assertContains(response, 'Market data suite')
        self.assertContains(response, 'Live tool', count=3)
        self.assertContains(response, 'Live model')
        self.assertContains(response, 'Live demo', count=2)

    def test_nem_suite_is_first_and_database_duplicates_are_hidden(self):
        Project.objects.create(
            title='NEM Fuel Generation Dashboard', slug='nem-fuelmix',
            description='old', project_url='/nem/',
        )
        Project.objects.create(
            title='FlowTrace', slug='east-coast-gas-system-stress-monitor',
            description='old', project_url='/gas/',
        )
        response = self.client.get(reverse('projects'))
        body = response.content.decode()
        self.assertEqual(body.count('>NEM Dashboard<'), 1)
        self.assertEqual(body.count('>FlowTrace<'), 1)
        self.assertLess(body.index('>NEM Dashboard<'), body.index('>World Ledger<'))

    def test_old_energy_urls_redirect_to_nem_suite(self):
        self.assertRedirects(
            self.client.get('/charge-trace/'), '/nem/charge-trace/',
            status_code=301, fetch_redirect_response=False,
        )
        self.assertRedirects(
            self.client.get('/gas/'), '/nem/flow-trace/',
            status_code=301, fetch_redirect_response=False,
        )

    def test_life_compass_ok(self):
        self.assertEqual(self.client.get(reverse('life_compass:home')).status_code, 200)
        self.assertEqual(self.client.get(reverse('life_compass:strategy')).status_code, 301)
        self.assertEqual(self.client.get(reverse('life_compass:strategy'))['Location'], '/life-compass/#map')
        self.assertEqual(self.client.get(reverse('life_compass:execution')).status_code, 301)
        self.assertEqual(self.client.get(reverse('life_compass:execution'))['Location'], '/life-compass/')

    def test_portfolio_pulse_ok(self):
        self.assertEqual(self.client.get(reverse('portfolio_pulse:dashboard')).status_code, 200)

    def test_blog_list_ok(self):
        self.assertEqual(self.client.get(reverse('blog')).status_code, 200)

    def test_about_ok(self):
        response = self.client.get(reverse('about'))
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, 'data-contact-form')
        self.assertContains(response, 'aria-keyshortcuts="Control+Shift+Enter"')
        self.assertContains(response, 'Ctrl + Shift + Enter')
        self.assertContains(response, 'form.checkValidity()')
        self.assertContains(response, 'form.requestSubmit(submitButton)')

    def test_contact_redirects_to_about(self):
        self.assertEqual(self.client.get(reverse('contact')).status_code, 301)

    def test_sitemap_and_robots(self):
        self.assertEqual(self.client.get('/sitemap.xml').status_code, 200)
        self.assertEqual(self.client.get('/robots.txt').status_code, 200)


@override_settings(ALLOWED_HOSTS=['testserver'])
class BlogVisibilityTests(TestCase):
    def setUp(self):
        BlogPost.objects.create(
            title="Published", slug="published", summary="s", content="body",
            status=BlogPost.Status.PUBLISHED, published=timezone.now() - timedelta(days=1),
        )
        BlogPost.objects.create(
            title="Draft", slug="draft", summary="s", content="body",
            status=BlogPost.Status.DRAFT, published=timezone.now() - timedelta(days=1),
        )
        BlogPost.objects.create(
            title="Future", slug="future", summary="s", content="body",
            status=BlogPost.Status.PUBLISHED, published=timezone.now() + timedelta(days=5),
        )

    def test_published_detail_ok(self):
        resp = self.client.get(reverse('blog_detail', kwargs={'slug': 'published'}))
        self.assertEqual(resp.status_code, 200)

    def test_draft_hidden(self):
        resp = self.client.get(reverse('blog_detail', kwargs={'slug': 'draft'}))
        self.assertEqual(resp.status_code, 404)

    def test_future_hidden(self):
        resp = self.client.get(reverse('blog_detail', kwargs={'slug': 'future'}))
        self.assertEqual(resp.status_code, 404)

    def test_article_images_open_in_accessible_lightbox(self):
        post = BlogPost.objects.get(slug='published')
        post.image = 'blog/cover.png'
        post.content = 'Before.\n\n[[image1]]\n\nAfter.'
        post.save()
        BlogImage.objects.create(
            post=post,
            image='blog/chart.png',
            caption='Forecast distribution',
            order=0,
        )

        response = self.client.get(reverse('blog_detail', kwargs={'slug': post.slug}))

        self.assertContains(response, 'class="article-image-trigger article-image-trigger--cover"')
        self.assertContains(response, 'class="article-image-trigger"')
        self.assertContains(response, 'aria-label="Expand image: Forecast distribution"')
        self.assertContains(response, 'id="article-image-lightbox"')
        self.assertContains(response, 'js/article_lightbox.js')


@override_settings(
    ALLOWED_HOSTS=['testserver'],
    RESEND_API_KEY='re_test_key',
    DEFAULT_FROM_EMAIL='from@example.com',
    CONTACT_EMAIL='to@example.com',
)
class ContactFormTests(TestCase):
    def setUp(self):
        cache.clear()

    def _post(self, **extra):
        data = {'name': 'Ada', 'email': 'ada@example.com', 'message': 'Hello there', 'website': ''}
        data.update(extra)
        return self.client.post(reverse('about'), data)

    @patch('portfolio.views.send_contact_notification', return_value='email_test_id')
    def test_valid_submission_saves_message_and_sends_notification(self, send_notification):
        resp = self._post()
        self.assertRedirects(resp, reverse('contact_success'))
        contact = Contact.objects.get()
        self.assertEqual(contact.email, 'ada@example.com')
        send_notification.assert_called_once_with(contact)

    @patch('portfolio.views.send_contact_notification')
    def test_honeypot_drops_silently(self, send_notification):
        resp = self._post(website='http://spam.example')
        self.assertRedirects(resp, reverse('contact_success'))
        self.assertEqual(Contact.objects.count(), 0)
        send_notification.assert_not_called()

    @patch('portfolio.views.send_contact_notification')
    def test_invalid_submission_no_500(self, send_notification):
        resp = self.client.post(reverse('about'), {'name': '', 'email': 'bad', 'message': ''})
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(Contact.objects.count(), 0)
        send_notification.assert_not_called()

    @patch(
        'portfolio.views.send_contact_notification',
        side_effect=ContactDeliveryError('provider unavailable'),
    )
    def test_delivery_failure_is_visible_but_message_remains_saved(self, send_notification):
        resp = self._post()
        self.assertEqual(resp.status_code, 200)
        self.assertContains(resp, 'something went wrong sending your message')
        self.assertContains(resp, 'alert-danger')
        self.assertEqual(Contact.objects.count(), 1)
        send_notification.assert_called_once()

    def test_success_page_is_a_stable_destination(self):
        resp = self.client.get(reverse('contact_success'))
        self.assertEqual(resp.status_code, 200)
        self.assertContains(resp, 'Your message made it through the portal.')
        self.assertContains(resp, 'There is no need to send a duplicate across the multiverse.')
        self.assertContains(resp, 'Explore Infinite Energies')
        self.assertContains(resp, reverse('nem_dashboard:nem_dashboard'))
        self.assertContains(resp, 'Return to Dimension C-137')
        self.assertContains(resp, reverse('about'))
        self.assertNotContains(resp, 'Explore the multiverse')


@override_settings(
    RESEND_API_KEY='re_test_key',
    RESEND_API_URL='https://api.resend.test/emails',
    RESEND_TIMEOUT_SECONDS=7,
    DEFAULT_FROM_EMAIL='hello@example.com',
    CONTACT_EMAIL='hello@example.com',
)
class ResendContactDeliveryTests(SimpleTestCase):
    @patch('portfolio.email_service.urlopen')
    def test_payload_uses_branded_sender_and_visitor_reply_to(self, open_url):
        response = open_url.return_value.__enter__.return_value
        response.read.return_value = b'{"id":"email_123"}'
        contact = SimpleNamespace(
            pk=42,
            name='Ada',
            email='ada@example.com',
            message='Hello there',
        )

        message_id = send_contact_notification(contact)

        self.assertEqual(message_id, 'email_123')
        request = open_url.call_args.args[0]
        payload = json.loads(request.data.decode('utf-8'))
        self.assertEqual(payload['from'], 'Accidental Scientist Website <hello@example.com>')
        self.assertEqual(payload['to'], ['hello@example.com'])
        self.assertEqual(payload['reply_to'], 'ada@example.com')
        self.assertEqual(open_url.call_args.kwargs['timeout'], 7)
        self.assertEqual(request.get_header('Idempotency-key'), 'contact-form-42')

    @override_settings(RESEND_API_KEY='')
    def test_missing_api_key_fails_before_network_request(self):
        contact = SimpleNamespace(pk=42, name='Ada', email='ada@example.com', message='Hello')

        with self.assertRaisesMessage(ContactDeliveryError, 'RESEND_API_KEY is not configured'):
            send_contact_notification(contact)


class ImportIdempotencyTests(TestCase):
    def test_reimport_updates_by_slug_no_duplicate(self):
        tmp = tempfile.mkdtemp()
        pkg = os.path.join(tmp, 'articles', '01_demo')
        os.makedirs(pkg)
        with open(os.path.join(pkg, 'article.md'), 'w', encoding='utf-8') as f:
            f.write("# Demo\n\nBody.")
        with open(os.path.join(pkg, 'metadata.json'), 'w', encoding='utf-8') as f:
            json.dump({
                'title': 'Demo article', 'slug': 'demo-article', 'category': 'energy',
                'summary': 'A demo.', 'key_takeaway': 'Idempotent.',
            }, f)

        with override_settings(ELITE_ARTICLES_DIR=tmp):
            call_command('import_elite_articles', '--publish')
            call_command('import_elite_articles', '--publish')

        self.assertEqual(BlogPost.objects.filter(slug='demo-article').count(), 1)


# A minimal valid 1x1 PNG, enough for ImageField/Pillow to accept on save.
_PNG_1PX = bytes.fromhex(
    '89504e470d0a1a0a0000000d49484452000000010000000108020000009077'
    '53de0000000c49444154089963f8cf00000001010027187a5b0000000049454e44ae426082'
)


@override_settings(ALLOWED_HOSTS=['testserver'])
class ImportFigureStorageTests(TestCase):
    """The import must not leave an orphan media file on disk for every figure on
    every re-import (the cause of media/blog growing to ~90% dead weight)."""

    def setUp(self):
        self.media_root = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.media_root, ignore_errors=True)
        self.source_root = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.source_root, ignore_errors=True)

    def _write_package(self, folder, slug, *, cover='99-synthesis-board.png',
                       figures=('part3_02.png', 'part3_04.png')):
        pkg = os.path.join(self.source_root, 'articles', folder)
        os.makedirs(pkg)
        with open(os.path.join(pkg, 'article.md'), 'w', encoding='utf-8') as handle:
            handle.write('# Demo\n\n' + '\n\n'.join(f'[[image{i + 1}]]' for i in range(len(figures))))
        for name in (cover, *figures):
            with open(os.path.join(pkg, name), 'wb') as handle:
                handle.write(_PNG_1PX)
        with open(os.path.join(pkg, 'metadata.json'), 'w', encoding='utf-8') as handle:
            json.dump({
                'title': f'Demo {slug}', 'slug': slug, 'category': 'energy',
                'summary': 'A demo.', 'key_takeaway': 'Stable paths.',
                'cover_image': cover,
                'inline_figures': [
                    {'file': name, 'caption': f'Figure {i + 1}'}
                    for i, name in enumerate(figures)
                ],
            }, handle)
        return pkg

    def _blog_files(self):
        base = os.path.join(self.media_root, 'blog')
        found = []
        for root, _, names in os.walk(base):
            for name in names:
                found.append(os.path.relpath(os.path.join(root, name), self.media_root).replace('\\', '/'))
        return sorted(found)

    def test_reimport_keeps_one_file_per_figure(self):
        self._write_package('01_demo', 'demo-a')
        with override_settings(ELITE_ARTICLES_DIR=self.source_root, MEDIA_ROOT=self.media_root):
            call_command('import_elite_articles', '--publish')
            first = self._blog_files()
            call_command('import_elite_articles', '--publish')
            call_command('import_elite_articles', '--publish')
            second = self._blog_files()

        self.assertEqual(first, second)
        self.assertEqual(len(second), 3)  # one cover + two inline figures, no suffixed copies
        self.assertTrue(all(path.startswith('blog/demo-a/') for path in second), second)

    def test_shared_figure_names_across_packages_do_not_collide(self):
        self._write_package('01_demo', 'demo-a')
        self._write_package('02_demo', 'demo-b')
        with override_settings(ELITE_ARTICLES_DIR=self.source_root, MEDIA_ROOT=self.media_root):
            call_command('import_elite_articles', '--publish')
            call_command('import_elite_articles', '--publish')

        files = self._blog_files()
        self.assertEqual(len(files), 6)
        self.assertIn('blog/demo-a/99-synthesis-board.png', files)
        self.assertIn('blog/demo-b/99-synthesis-board.png', files)

    def test_shortened_figure_list_drops_stale_rows_and_files(self):
        self._write_package('01_demo', 'demo-a', figures=('part3_02.png', 'part3_04.png', 'part3_05.png'))
        with override_settings(ELITE_ARTICLES_DIR=self.source_root, MEDIA_ROOT=self.media_root):
            call_command('import_elite_articles', '--publish')
            self.assertEqual(BlogImage.objects.count(), 3)

            shutil.rmtree(os.path.join(self.source_root, 'articles'))
            self._write_package('01_demo', 'demo-a', figures=('part3_02.png',))
            call_command('import_elite_articles', '--publish')

        self.assertEqual(BlogImage.objects.count(), 1)
        self.assertEqual(self._blog_files(), ['blog/demo-a/99-synthesis-board.png', 'blog/demo-a/part3_02.png'])

    def test_prune_orphan_media_reports_then_deletes(self):
        self._write_package('01_demo', 'demo-a')
        with override_settings(ELITE_ARTICLES_DIR=self.source_root, MEDIA_ROOT=self.media_root):
            call_command('import_elite_articles', '--publish')
            orphan = os.path.join(self.media_root, 'blog', 'demo-a', 'left-behind.png')
            with open(orphan, 'wb') as handle:
                handle.write(_PNG_1PX)

            call_command('prune_orphan_media')
            self.assertTrue(os.path.exists(orphan))  # dry run leaves it

            call_command('prune_orphan_media', '--delete')
            self.assertFalse(os.path.exists(orphan))
            self.assertEqual(len(self._blog_files()), 3)  # the referenced files survive


from django.test import TestCase as _TestCase, override_settings as _override_settings
from django.urls import reverse as _reverse


@_override_settings(
    ALLOWED_HOSTS=['testserver', 'www.accidentalscientist.net'],
    SITE_URL='https://accidentalscientist.net',
)
class CanonicalHostTests(_TestCase):
    """A page reached on another hostname must still point at the one public origin."""

    WWW = {'HTTP_HOST': 'www.accidentalscientist.net'}

    def test_canonical_and_og_url_ignore_the_request_host(self):
        response = self.client.get('/', **self.WWW)
        self.assertContains(response, '<link rel="canonical" href="https://accidentalscientist.net/">')
        self.assertContains(response, '<meta property="og:url" content="https://accidentalscientist.net/">')

    def test_robots_points_at_the_canonical_sitemap(self):
        response = self.client.get('/robots.txt', **self.WWW)
        self.assertContains(response, 'Sitemap: https://accidentalscientist.net/sitemap.xml')

    def test_sitemap_locations_use_the_canonical_host(self):
        response = self.client.get('/sitemap.xml', **self.WWW)
        self.assertContains(response, '<loc>https://accidentalscientist.net/</loc>')
        self.assertNotContains(response, 'www.accidentalscientist.net')

    def test_utility_pages_are_not_indexed(self):
        for url in (_reverse('life_compass:login'), _reverse('contact_success')):
            self.assertContains(self.client.get(url), '<meta name="robots" content="noindex">')

    def test_life_compass_declares_its_canonical(self):
        response = self.client.get(_reverse('life_compass:home'), **self.WWW)
        self.assertContains(response, '<link rel="canonical" href="https://accidentalscientist.net/life-compass/">')
@_override_settings(ALLOWED_HOSTS=['testserver'])
class EditorUploadTests(_TestCase):
    """The article editor's image upload wrote files for anyone until 2.10.1."""

    def setUp(self):
        self.media = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.media, ignore_errors=True)

    def _png(self):
        import io
        from PIL import Image
        buffer = io.BytesIO()
        Image.new('RGB', (4, 4), 'red').save(buffer, 'PNG')
        buffer.seek(0)
        buffer.name = 'probe.png'
        return buffer

    def _stored(self):
        return [name for _, _, files in os.walk(self.media) for name in files]

    def test_an_anonymous_visitor_cannot_upload(self):
        with _override_settings(MEDIA_ROOT=self.media):
            response = self.client.post('/markdownx/upload/', {'image': self._png()}, HTTP_X_REQUESTED_WITH='XMLHttpRequest')
            self.assertEqual(response.status_code, 302)
            self.assertIn('/admin/login/', response['Location'])
            self.assertEqual(self._stored(), [])

    def test_a_signed_in_non_staff_user_cannot_upload(self):
        from django.contrib.auth.models import User
        User.objects.create_user('reader', password='pw12345a')
        self.client.login(username='reader', password='pw12345a')
        with _override_settings(MEDIA_ROOT=self.media):
            self.client.post('/markdownx/upload/', {'image': self._png()}, HTTP_X_REQUESTED_WITH='XMLHttpRequest')
            self.assertEqual(self._stored(), [])

    def test_staff_can_still_upload_from_the_editor(self):
        from django.contrib.auth.models import User
        User.objects.create_user('editor', password='pw12345a', is_staff=True)
        self.client.login(username='editor', password='pw12345a')
        with _override_settings(MEDIA_ROOT=self.media):
            response = self.client.post('/markdownx/upload/', {'image': self._png()}, HTTP_X_REQUESTED_WITH='XMLHttpRequest')
            self.assertEqual(response.status_code, 200)
            self.assertEqual(len(self._stored()), 1)

    def test_svg_is_no_longer_an_accepted_upload_type(self):
        from django.conf import settings
        self.assertNotIn('image/svg+xml', settings.MARKDOWNX_UPLOAD_CONTENT_TYPES)
        self.assertEqual(_reverse('markdownx_upload'), '/markdownx/upload/')
@_override_settings(ALLOWED_HOSTS=['testserver'])
class LoginThrottleTests(_TestCase):
    def setUp(self):
        from django.contrib.auth.models import User
        cache.clear()
        User.objects.create_user('owner', password='right-password-1')

    def _attempt(self, path, password, ip='203.0.113.9'):
        return self.client.post(path, {'username': 'owner', 'password': password}, HTTP_X_FORWARDED_FOR=ip)

    def test_ten_failures_lock_out_further_attempts_from_that_address(self):
        for _ in range(10):
            self.assertEqual(self._attempt('/life-compass/login/', 'wrong').status_code, 200)
        self.assertEqual(self._attempt('/life-compass/login/', 'right-password-1').status_code, 429)
        self.assertEqual(self._attempt('/admin/login/', 'wrong').status_code, 429)
        # another address is unaffected
        self.assertEqual(self._attempt('/life-compass/login/', 'right-password-1', ip='198.51.100.7').status_code, 302)

    def test_a_forged_first_forwarded_address_does_not_dodge_the_count(self):
        for n in range(10):
            self._attempt('/life-compass/login/', 'wrong', ip=f'10.0.0.{n}, 203.0.113.9')
        self.assertEqual(self._attempt('/life-compass/login/', 'right-password-1', ip='10.9.9.9, 203.0.113.9').status_code, 429)

    def test_a_successful_sign_in_clears_the_count(self):
        for _ in range(9):
            self._attempt('/life-compass/login/', 'wrong')
        self.assertEqual(self._attempt('/life-compass/login/', 'right-password-1').status_code, 302)
        self.client.logout()
        for _ in range(9):
            self._attempt('/life-compass/login/', 'wrong')
        self.assertEqual(self._attempt('/life-compass/login/', 'right-password-1').status_code, 302)
