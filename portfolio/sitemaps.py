from urllib.parse import urlsplit

from django.conf import settings
from django.contrib.sitemaps import Sitemap
from django.urls import reverse
from django.utils import timezone

from .models import BlogPost


class CanonicalHostSitemap(Sitemap):
    """Every <loc> is written on SITE_URL, whichever hostname fetched the sitemap."""

    def get_domain(self, site=None):
        return urlsplit(settings.SITE_URL).netloc

    def get_protocol(self, protocol=None):
        return urlsplit(settings.SITE_URL).scheme or "https"


class StaticViewSitemap(CanonicalHostSitemap):
    priority = 0.6
    changefreq = "monthly"

    def items(self):
        return [
            'home',
            'blog',
            'projects',
            'about',
            'nem_dashboard:nem_dashboard',
            'nem_price_lab:lab',
            'nem_battery_explorer:explorer',
            'gas_monitor:monitor',
            'stillpoint:timer',
            'life_compass:home',
            'portfolio_pulse:dashboard',
            'world_lens:dashboard',
        ]

    def location(self, item):
        return reverse(item)


class BlogSitemap(CanonicalHostSitemap):
    priority = 0.8
    changefreq = "weekly"

    def items(self):
        return (
            BlogPost.objects
            .filter(status=BlogPost.Status.PUBLISHED, published__lte=timezone.now())
            .order_by('-published')
        )

    def lastmod(self, obj):
        return obj.updated_at

    def location(self, obj):
        return reverse('blog_detail', kwargs={'slug': obj.slug})
