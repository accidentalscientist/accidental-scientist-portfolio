import os
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from portfolio.models import BlogImage, BlogPost, Project

# Only these directories under MEDIA_ROOT hold article/project imagery. Upload
# staging areas (fuel_data_uploads/) and guided audio (stillpoint/) are left
# alone unless explicitly named, so a stray glob can never reach them.
KNOWN_TREES = ('blog', 'projects')

IMAGE_SUFFIXES = {'.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg'}


class Command(BaseCommand):
    help = (
        'Report (and optionally delete) files under media/blog and media/projects '
        'that no BlogPost, BlogImage or Project row references. Dry run unless --delete.'
    )

    def add_arguments(self, parser):
        parser.add_argument(
            '--path',
            action='append',
            choices=KNOWN_TREES,
            help=(
                'Limit to one media subtree (repeatable). '
                f'Default: {", ".join(KNOWN_TREES)}.'
            ),
        )
        parser.add_argument(
            '--delete',
            action='store_true',
            help='Actually remove the orphaned files. Without it the command only reports.',
        )
        parser.add_argument(
            '--limit',
            type=int,
            default=40,
            help='How many orphan paths to list in the report (default 40).',
        )

    def handle(self, *args, **options):
        media_root = Path(settings.MEDIA_ROOT)
        if not media_root.is_dir():
            raise CommandError(f'MEDIA_ROOT does not exist: {media_root}')

        trees = options['path'] or list(KNOWN_TREES)

        referenced = set()
        for post in BlogPost.objects.exclude(image=''):
            if post.image:
                referenced.add(post.image.name)
        for blog_image in BlogImage.objects.exclude(image=''):
            if blog_image.image:
                referenced.add(blog_image.image.name)
        for project in Project.objects.exclude(image=''):
            if project.image:
                referenced.add(project.image.name)

        on_disk = {}
        for tree in trees:
            base = media_root / tree
            if not base.is_dir():
                continue
            for path in base.rglob('*'):
                if not path.is_file():
                    continue
                rel = path.relative_to(media_root).as_posix()
                on_disk[rel] = path

        orphans = sorted(
            rel for rel, path in on_disk.items()
            if rel not in referenced and path.suffix.lower() in IMAGE_SUFFIXES
        )
        skipped_non_image = sorted(
            rel for rel, path in on_disk.items()
            if rel not in referenced and path.suffix.lower() not in IMAGE_SUFFIXES
        )

        total_bytes = sum(p.stat().st_size for p in on_disk.values())
        orphan_bytes = sum(on_disk[rel].stat().st_size for rel in orphans)

        self.stdout.write(
            f'Scanned {", ".join(trees)}: {len(on_disk)} files, '
            f'{len(referenced)} referenced by the database.'
        )
        self.stdout.write(
            f'Orphans: {len(orphans)} image files, '
            f'{orphan_bytes / 1024 / 1024:.1f} MB of {total_bytes / 1024 / 1024:.1f} MB '
            f'({(100 * orphan_bytes / total_bytes) if total_bytes else 0:.0f}%).'
        )
        if skipped_non_image:
            self.stdout.write(
                f'Ignored {len(skipped_non_image)} unreferenced non-image file(s); '
                'this command only removes images.'
            )

        limit = options['limit']
        for rel in orphans[:limit]:
            self.stdout.write(f'  {rel}  ({on_disk[rel].stat().st_size / 1024:.0f} KB)')
        if len(orphans) > limit:
            self.stdout.write(f'  ... and {len(orphans) - limit} more')

        if not options['delete']:
            self.stdout.write(self.style.WARNING(
                'Dry run. Re-run with --delete to remove these files. '
                'Confirm a media backup exists first.'
            ))
            return

        removed = 0
        for rel in orphans:
            os.remove(on_disk[rel])
            removed += 1
        self.stdout.write(self.style.SUCCESS(
            f'Deleted {removed} orphan file(s), reclaimed {orphan_bytes / 1024 / 1024:.1f} MB.'
        ))
