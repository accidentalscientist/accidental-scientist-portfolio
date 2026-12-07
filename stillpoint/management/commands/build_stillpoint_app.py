"""Build the StillPoint Android app's web folder from the website's own files.

    python manage.py build_stillpoint_app stillpoint_app/www
    python manage.py build_stillpoint_app stillpoint_app/www --site http://localhost:8000

--site is the website the app signs in to and saves sits on: the live site
unless given (a local server is only for trying the app in a browser).

Renders stillpoint/app.html (the shared StillPoint markup with app=True) and
copies the timer, styles and bells beside it, so the app always carries the
same timer and bells as the site. App-only files (native-bells.js, account.js, app.css)
come from stillpoint_app/web/. Vendor files (Bootstrap, fonts) are copied in
by the app's own build script from its node_modules.
"""
import shutil
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand
from django.template.loader import render_to_string

from stillpoint.bells import MARK_BELLS, OPENING_BELLS

APP_STATIC = Path(__file__).resolve().parents[2] / 'static' / 'stillpoint'
SITE_CSS = Path(settings.BASE_DIR) / 'static' / 'css'
APP_WEB = Path(settings.BASE_DIR) / 'stillpoint_app' / 'web'
LIVE_SITE = 'https://accidentalscientist.net'


class Command(BaseCommand):
    help = "Build the StillPoint Android app's web folder from the website's StillPoint files."

    def add_arguments(self, parser):
        parser.add_argument('out_dir', help='The folder to write, e.g. stillpoint_app/www (emptied first).')
        parser.add_argument('--site', default=LIVE_SITE, help=f'The website the app signs in to (default {LIVE_SITE}).')

    def handle(self, *args, **options):
        out = Path(options['out_dir']).resolve()
        site = options['site'].rstrip('/')
        if out.exists():
            # only ever a generated folder: refuse anything that doesn't look like one
            generated = {'index.html', 'css', 'js', 'audio', 'vendor'}
            stray = [item.name for item in out.iterdir() if item.name not in generated]
            if stray:
                self.stderr.write(f'{out} holds files this build did not make ({", ".join(stray)}); not touching it.')
                return
            # empty it rather than remove it, since Windows can't delete a folder another program has open
            for item in out.iterdir():
                if item.is_dir():
                    shutil.rmtree(item)
                else:
                    item.unlink()
        out.mkdir(parents=True, exist_ok=True)
        for sub in ('css', 'js', 'audio', 'vendor'):
            (out / sub).mkdir(parents=True, exist_ok=True)

        html = render_to_string('stillpoint/app.html', {
            'app': True, 'opening_bells': OPENING_BELLS, 'mark_bells': MARK_BELLS, 'guided_sessions': [],
            'site_url': site,
        })
        (out / 'index.html').write_text(html, encoding='utf-8')

        shutil.copy2(APP_STATIC / 'js' / 'timer.js', out / 'js' / 'timer.js')
        for name in ('tokens.css', 'base.css', 'stillpoint.css'):
            shutil.copy2(SITE_CSS / name, out / 'css' / name)
        for name in OPENING_BELLS + MARK_BELLS:
            shutil.copy2(APP_STATIC / 'audio' / name, out / 'audio' / name)
        for name in ('native-bells.js', 'account.js'):
            shutil.copy2(APP_WEB / name, out / 'js' / name)
        shutil.copy2(APP_WEB / 'app.css', out / 'css' / 'app.css')

        self.stdout.write(self.style.SUCCESS(
            f'Built {out}: page, timer, 3 stylesheets and {len(OPENING_BELLS) + len(MARK_BELLS)} bells; '
            f'signs in to {site}.'
        ))
