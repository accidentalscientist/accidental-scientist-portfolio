import json
from pathlib import Path

from django.conf import settings
from django.core.files import File
from django.core.management.base import BaseCommand, CommandError
from django.utils.dateparse import parse_date

from portfolio.models import BlogImage, BlogPost


def _store_figure(field_file, slug, source_path):
    """Store ``source_path`` for an article image field at a stable, per-article
    path and overwrite any previous file for that slot in place.

    The destination is always ``blog/<slug>/<source basename>``. Namespacing by
    slug stops the generic figure names every package reuses (``99-synthesis-board.png``,
    ``part3_02.png``) from colliding across articles, and overwriting in place
    stops Django's ``get_available_name`` from minting a fresh ``_XXXXXXX`` copy on
    every re-import. Without this, one idempotent ``import_elite_articles`` run per
    content update left a new orphan image on disk for every figure in the corpus.

    The write is skipped when an identical file (same size) is already in place.
    """
    storage = field_file.storage
    desired_rel = f'{slug}/{source_path.name}'
    desired_name = f'blog/{desired_rel}'
    source_size = source_path.stat().st_size

    # A file recorded under any other name is a stale predecessor for this slot
    # (a pre-namespacing flat path, or a get_available_name suffix): remove it so
    # the repoint does not leave the old copy orphaned on disk.
    if field_file.name and field_file.name != desired_name:
        storage.delete(field_file.name)

    if (
        field_file.name == desired_name
        and storage.exists(desired_name)
        and storage.size(desired_name) == source_size
    ):
        return False

    if storage.exists(desired_name):
        storage.delete(desired_name)

    with source_path.open('rb') as handle:
        field_file.save(desired_rel, File(handle), save=False)
    return True


class Command(BaseCommand):
    help = 'Import structured Elite Analytics article packages into BlogPost records.'

    def add_arguments(self, parser):
        parser.add_argument(
            '--source-dir',
            default=Path(settings.ELITE_ARTICLES_DIR) / 'articles',
            help='Directory containing one folder per article package.',
        )
        parser.add_argument(
            '--slug',
            help='Import only one article package by slug.',
        )
        parser.add_argument(
            '--publish',
            action='store_true',
            help='Publish imported articles. Omit to import them as drafts.',
        )

    def handle(self, *args, **options):
        source_dir = Path(options['source_dir'])
        if not source_dir.is_dir():
            raise CommandError(f'Article directory does not exist: {source_dir}')

        packages = sorted(path for path in source_dir.iterdir() if path.is_dir())
        if options['slug']:
            packages = [
                path
                for path in packages
                if (path / 'metadata.json').is_file()
                and json.loads((path / 'metadata.json').read_text(encoding='utf-8-sig')).get('slug')
                == options['slug']
            ]
        if not packages:
            raise CommandError('No matching article packages were found.')

        status = BlogPost.Status.PUBLISHED if options['publish'] else BlogPost.Status.DRAFT
        imported = 0

        for package in packages:
            metadata_path = package / 'metadata.json'
            article_path = package / 'article.md'
            if not metadata_path.is_file() or not article_path.is_file():
                raise CommandError(f'{package.name} needs metadata.json and article.md')

            metadata = json.loads(metadata_path.read_text(encoding='utf-8-sig'))
            required = {'title', 'slug', 'category', 'summary', 'key_takeaway'}
            missing = required - metadata.keys()
            if missing:
                raise CommandError(f'{package.name} is missing: {", ".join(sorted(missing))}')

            slug = metadata['slug']
            sources = metadata.get('source_notebooks', [])
            defaults = {
                'title': metadata['title'],
                'summary': metadata['summary'],
                'key_takeaway': metadata['key_takeaway'],
                'content': article_path.read_text(encoding='utf-8'),
                'category': metadata['category'],
                'status': status,
                'is_featured': bool(metadata.get('featured', False)),
                'external_url': sources[0] if sources else None,
            }

            date_str = metadata.get('date')
            if date_str:
                published_date = parse_date(date_str)
                if published_date is None:
                    raise CommandError(
                        f'{package.name} has an invalid date: {date_str!r} (expected YYYY-MM-DD)'
                    )
                defaults['published'] = published_date

            post, created = BlogPost.objects.update_or_create(
                slug=slug,
                defaults=defaults,
            )

            cover_image = metadata.get('cover_image')
            if cover_image:
                cover_path = package / cover_image
                if not cover_path.is_file():
                    raise CommandError(f'Cover image does not exist: {cover_path}')
                if _store_figure(post.image, slug, cover_path):
                    post.save(update_fields=['image'])
            elif post.image:
                # The package dropped its cover: don't leave the old file behind.
                post.image.delete(save=True)

            figures = metadata.get('inline_figures', [])
            for order, figure in enumerate(figures):
                figure_path = package / figure['file']
                if not figure_path.is_file():
                    raise CommandError(f'Inline figure does not exist: {figure_path}')
                image, _ = BlogImage.objects.get_or_create(post=post, order=order)
                image.caption = figure.get('caption', '')
                _store_figure(image.image, slug, figure_path)
                image.save()

            # A shortened figure list leaves higher-order rows (and their files)
            # pointing at figures the article no longer shows.
            stale = BlogImage.objects.filter(post=post, order__gte=len(figures))
            for image in stale:
                image.image.delete(save=False)
            stale.delete()

            imported += 1
            self.stdout.write(self.style.SUCCESS(
                f'{"Created" if created else "Updated"}: {post.title}'
            ))

        self.stdout.write(self.style.SUCCESS(f'Imported {imported} article package(s) as {status}.'))
