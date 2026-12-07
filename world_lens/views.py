import json
from pathlib import Path

from django.http import Http404
from django.shortcuts import render


DATA_DIR = Path(__file__).resolve().parent / 'data'
# The reviewed datasets, kept in git and shipped with each release.
DATA_PATH = DATA_DIR / 'world_lens.json'
DATA_PATH_V2 = DATA_DIR / 'world_lens_v2.json'
# Where the monthly server refresh writes (ignored by git, so a deploy's
# git pull never collides with it).
LIVE_DIR = DATA_DIR / 'live'


def _read(path):
    try:
        return json.loads(path.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return None


def published_payload(name):
    """The dataset the site shows: the monthly refresh's copy or the reviewed
    copy from git, whichever was generated more recently. A release that
    ships newer reviewed data therefore wins over an older automatic refresh,
    and the next refresh wins again."""
    candidates = [payload for payload in (_read(LIVE_DIR / name), _read(DATA_DIR / name)) if payload]
    if not candidates:
        return None
    return max(candidates, key=lambda payload: payload['meta'].get('generated_at', ''))


def dashboard(request):
    payload = published_payload(DATA_PATH.name)
    if payload is None:
        raise Http404('World Ledger data has not been prepared.')

    payload_v2 = published_payload(DATA_PATH_V2.name)
    return render(
        request,
        'world_lens/dashboard.html',
        {
            'dashboard_data': payload,
            'dashboard_data_v2': payload_v2,
            'cohort_count': payload['meta']['cohort_count'],
            'dataset_version': payload['meta']['dataset'],
            'data_updated': payload['meta']['data_updated'],
            'score_start': payload['meta']['score_start'],
            'score_end': payload['meta']['score_end'],
            'atlas_year': payload['meta']['atlas_year'],
        },
    )
