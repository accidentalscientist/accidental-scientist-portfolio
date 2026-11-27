import bisect
from datetime import timedelta

from django.core.cache import cache
from django.db.models import Avg, Count, Max, Min, Q
from django.db.models.functions import TruncDate
from django.shortcuts import render

from . import forecasting as fc
from . import services
from .constants import (
    BAND_LABELS, NEM_REGION, NEM_TZ, REGION_LABELS, REGION_SHORT, TIME_BANDS,
)
from .models import ForecastRun, RegionPrice

# A round ninety days, stated as ninety. The fuel-mix page's ~92-day window
# is described as "three months"; here the number itself is on the label, so
# it should be the number a reader would expect.
DAYS_HISTORY = 90
DAYS_RECENT = 7

# How long each region stays on screen while auto-cycling. Slower than the
# fuel-mix dashboard's 6 seconds because this page carries more to read per
# region. Published to the template so the control can state its own speed
# rather than leaving the reader to time it. Shared across the NEM suite so
# every auto-cycling dashboard rotates at the same pace.
CYCLE_SECONDS = 12

PAYLOAD_CACHE_SECONDS = 6 * 60 * 60

MODEL_COLORS = {
    fc.SEASONAL_NAIVE: '#b84a1a',     # terracotta: the baseline to beat
    fc.ROLLING_MEDIAN: '#3f7da6',     # cool blue: the free improvement
    fc.TEMP_ADJUSTED: '#2d6a2d',      # forest green: the hand-built model
    fc.RANDOM_FOREST: '#8e7cc3',      # violet: the first learned model
    fc.GRADIENT_BOOSTING: '#c2683a',  # burnt orange: the sharpest tree model
    fc.NEURAL_NETWORK: '#7a8b4a',     # olive: a different family entirely
}
ACTUAL_COLOR = '#1a2e1a'


def _headline_stats(region, latest):
    """Seven-day price character for one region.

    Average, range, and the share of intervals that cleared below zero.
    Negative prices are the single most counter-intuitive fact about the
    modern NEM, so they get their own number rather than being buried in
    an average that hides them.
    """
    window_start = latest - timedelta(days=DAYS_RECENT)
    aggregate = RegionPrice.objects.filter(
        region=region, interval_end__gt=window_start, interval_end__lte=latest
    ).aggregate(
        avg=Avg('rrp'),
        low=Min('rrp'),
        high=Max('rrp'),
        intervals=Count('id'),
        negative=Count('id', filter=Q(rrp__lt=0)),
        peak_demand=Max('total_demand'),
    )

    intervals = aggregate['intervals'] or 0
    return {
        'avg': round(aggregate['avg'], 2) if aggregate['avg'] is not None else None,
        'low': round(aggregate['low'], 2) if aggregate['low'] is not None else None,
        'high': round(aggregate['high'], 2) if aggregate['high'] is not None else None,
        'intervals': intervals,
        'negative_pct': round(aggregate['negative'] / intervals * 100, 1) if intervals else 0.0,
        'peak_demand': round(aggregate['peak_demand']) if aggregate['peak_demand'] is not None else None,
    }


def _history_series(region, latest):
    """Daily average, minimum and maximum price across the trend window."""
    start = latest - timedelta(days=DAYS_HISTORY)
    rows = (
        RegionPrice.objects
        .filter(region=region, interval_end__gt=start, interval_end__lte=latest)
        .annotate(day=TruncDate('interval_end', tzinfo=NEM_TZ))
        .values('day')
        .annotate(avg=Avg('rrp'), low=Min('rrp'), high=Max('rrp'))
        .order_by('day')
    )

    labels, avg, low, high = [], [], [], []
    for row in rows:
        labels.append(f"{row['day'].day} {row['day']:%b}")
        avg.append(round(row['avg'], 2))
        low.append(round(row['low'], 2))
        high.append(round(row['high'], 2))

    return {'labels': labels, 'avg': avg, 'low': low, 'high': high}


def _latest_origin(region):
    return (
        ForecastRun.objects
        .filter(region=region)
        .order_by('-issued_at')
        .values_list('issued_at', flat=True)
        .first()
    )


def _forecast_payload(region, origins):
    """The week before and the week ahead, on one timeline with one dividing
    line, for one or two origins.

    Two origins - the last completed week and the current one - is the
    normal case: the left half is a fully settled week showing exactly how
    each model's call compared to what happened, and the right half is the
    live forecast for the week just started, with actuals filled in as they
    clear. One dashed line in the middle marks where the current forecast
    began; there is no separate padding week before that, because the left
    half's own actual line already gives the chart somewhere to start from.
    Only a single origin exists before the archive has its first completed
    week, in which case a week of settled price is added before it instead,
    so the one forecast segment shown still has something to start from.
    """
    origins = sorted({o for o in origins if o})
    runs_by_origin = {}
    for origin in origins:
        runs = list(
            ForecastRun.objects.filter(region=region, issued_at=origin).prefetch_related('points')
        )
        if runs:
            runs_by_origin[origin] = runs
    origins = sorted(runs_by_origin)
    if not origins:
        return None

    all_intervals = sorted({
        point.interval_end
        for runs in runs_by_origin.values()
        for run in runs
        for point in run.points.all()
    })
    if not all_intervals:
        return None

    if len(origins) > 1:
        context = []
        actuals = services.price_map(region, origins[0], all_intervals[-1])
    else:
        context_start = origins[0] - timedelta(days=DAYS_RECENT)
        actuals = services.price_map(region, context_start, all_intervals[-1])
        # A week of settled price before the single origin gives the forecast
        # somewhere to start from visually, instead of a line beginning in mid-air.
        context = sorted(i for i in actuals if i <= origins[0])

    axis = context + all_intervals
    # Only the boundary between the two weeks is meaningful to draw; a
    # "marker" at index 0 (the very start of the chart) is skipped by the
    # chart itself.
    origin_indices = [
        len(context) + bisect.bisect_right(all_intervals, origin) for origin in origins
    ]

    # Merge every origin's points per model into one continuous line. A model
    # missing a run at one origin (rare, but the archive is never revised)
    # simply has a gap there rather than breaking the whole series.
    model_points = {}
    model_meta = {}
    for origin in origins:
        for run in runs_by_origin[origin]:
            model_points.setdefault(run.model_key, {}).update(
                dict(run.points.values_list('interval_end', 'predicted_rrp'))
            )
            meta = model_meta.setdefault(run.model_key, {
                'label': fc.MODEL_LABELS.get(run.model_key, run.model_key),
                'description': fc.MODEL_DESCRIPTIONS.get(run.model_key, ''),
                'color': MODEL_COLORS.get(run.model_key, '#5a6e52'),
                'leakage_safe': True,
                'temperature_source': run.temperature_source,
            })
            meta['leakage_safe'] = meta['leakage_safe'] and run.is_leakage_safe

    series = []
    for key in sorted(model_points, key=lambda k: fc.MODEL_ORDER.index(k) if k in fc.MODEL_ORDER else 99):
        predicted = model_points[key]
        meta = model_meta[key]
        series.append({
            'key': key,
            'label': meta['label'],
            'description': meta['description'],
            'color': meta['color'],
            # None across the context window: these lines only exist ahead of the origin.
            'values': [None] * len(context) + [
                round(predicted[i], 2) if i in predicted else None for i in all_intervals
            ],
            'leakage_safe': meta['leakage_safe'],
            'temperature_source': meta['temperature_source'],
        })

    # "Still running" progress is reported against the latest origin's own
    # week, not the combined span, so it keeps meaning "how much of the
    # current forecast has settled" even when a completed week is shown too.
    latest_origin = origins[-1]
    latest_intervals = sorted({
        point.interval_end for run in runs_by_origin[latest_origin] for point in run.points.all()
    })
    latest_settled = [i for i in latest_intervals if i in actuals]
    reference = runs_by_origin[latest_origin][0]

    return {
        'issued_at': latest_origin.astimezone(NEM_TZ).strftime('%d %b %Y'),
        'issued_at_iso': latest_origin.isoformat(),
        'previous_issued_at': (
            origins[0].astimezone(NEM_TZ).strftime('%d %b %Y') if len(origins) > 1 else None
        ),
        'labels': [i.astimezone(NEM_TZ).strftime('%a %d %b %H:%M') for i in axis],
        'origin_indices': origin_indices,
        'actual': [
            round(actuals[i], 2) if i in actuals else None for i in axis
        ],
        'actual_color': ACTUAL_COLOR,
        'series': series,
        'horizon_days': reference.horizon_days,
        'settled_intervals': len(latest_settled),
        'total_intervals': len(latest_intervals),
        'complete': len(latest_settled) == len(latest_intervals),
    }


def _performance_payload(region):
    """Last completed week and the running average across every week so far.

    Two horizons on purpose. One week can be won by luck; the running
    average is the number that carries weight as the archive grows, and it
    ships with the date it starts from so the reader can judge how much.
    """
    summary = services.performance_summary(region)
    if not summary:
        return None

    def pct(value):
        return round(value * 100, 1) if value is not None else None

    rows = []
    for row in summary['rows']:
        last = row['last_week']
        rows.append({
            'label': row['label'],
            'model_key': row['model_key'],
            'color': MODEL_COLORS.get(row['model_key'], '#5a6e52'),
            'is_baseline': row['model_key'] == fc.SEASONAL_NAIVE,
            'last_mae': round(last['mae'], 2) if last else None,
            'last_medae': round(last['medae'], 2) if last else None,
            'last_worst': round(last['max_error'], 2) if last else None,
            'last_skill': pct(row['last_week_skill']),
            'avg_mae': round(row['average_mae'], 2),
            'avg_medae': round(row['average_medae'], 2),
            'avg_skill': pct(row['average_skill']),
            'worst_ever': round(row['worst_ever'], 2),
            'weeks': row['weeks'],
            'leakage_safe': row['leakage_safe'],
        })

    latest = summary['latest_origin']
    horizon_end = latest + timedelta(days=7)
    return {
        'rows': rows,
        'last_week_from': latest.astimezone(NEM_TZ).strftime('%d %b %Y'),
        'last_week_to': horizon_end.astimezone(NEM_TZ).strftime('%d %b %Y'),
        'average_since': summary['first_origin'].astimezone(NEM_TZ).strftime('%d %b %Y'),
        'weeks': summary['weeks'],
    }


def _performance_history(region, weeks=8):
    """Average settled price vs each model's average predicted price, per
    completed week, over the last N weeks.

    The performance table already reduces each week to an error number; this
    puts the actual price back in as the reference line so a reader can see
    directly whether a model's predicted level tracks the real one over
    time, rather than trusting the error metric on faith.
    """
    origins = services.completed_origins(region, limit=weeks)
    if not origins:
        return None
    origins = list(reversed(origins))  # oldest first, so the chart reads left to right
    labels = [origin.astimezone(NEM_TZ).strftime('%d %b') for origin in origins]

    actual_avg = [None] * len(origins)
    by_model = {key: [None] * len(origins) for key in fc.MODEL_ORDER}

    for index, origin in enumerate(origins):
        runs = ForecastRun.objects.filter(region=region, issued_at=origin).prefetch_related('points')
        for run in runs:
            predictions = dict(run.points.values_list('interval_end', 'predicted_rrp'))
            if not predictions:
                continue
            actuals = services.price_map(region, min(predictions) - fc.INTERVAL, max(predictions))
            matched = [(value, actuals[i]) for i, value in predictions.items() if i in actuals]
            if not matched:
                continue
            if run.model_key in by_model:
                by_model[run.model_key][index] = round(
                    sum(value for value, _ in matched) / len(matched), 2,
                )
            if actual_avg[index] is None:
                actual_avg[index] = round(sum(a for _, a in matched) / len(matched), 2)

    series = [
        {
            'key': key,
            'label': fc.MODEL_LABELS[key],
            'color': MODEL_COLORS.get(key, '#5a6e52'),
            'values': by_model[key],
        }
        for key in fc.MODEL_ORDER
        if any(v is not None for v in by_model[key])
    ]
    if not series or all(v is None for v in actual_avg):
        return None
    return {
        'labels': labels,
        'actual': actual_avg,
        'actual_color': ACTUAL_COLOR,
        'series': series,
        'weeks': len(origins),
    }


def _model_cards(region, performance):
    """One card per model: what it is, what it eats, how it is doing.

    Built per region because the ranking genuinely differs between them.
    A model that wins in South Australia can lose in Tasmania, and showing a
    single global ordering would hide exactly that.
    """
    scores = {row['model_key']: row for row in (performance['rows'] if performance else [])}

    ranked = sorted(
        (row for row in scores.values() if row['avg_skill'] is not None
         and row['model_key'] != fc.SEASONAL_NAIVE),
        key=lambda row: row['avg_skill'],
        reverse=True,
    )
    best = ranked[0]['model_key'] if ranked else None

    cards = []
    for key in fc.MODEL_ORDER:
        row = scores.get(key)
        cards.append({
            'key': key,
            'label': fc.MODEL_LABELS[key],
            'family': fc.MODEL_FAMILIES[key],
            'inputs': fc.MODEL_INPUTS[key],
            'fitted': fc.MODEL_FITTED[key],
            'description': fc.MODEL_DESCRIPTIONS[key],
            'color': MODEL_COLORS.get(key, '#5a6e52'),
            'is_baseline': key == fc.SEASONAL_NAIVE,
            'is_best': key == best,
            'needs_training': key in fc.TREE_MODELS,
            'avg_mae': row['avg_mae'] if row else None,
            'avg_skill': row['avg_skill'] if row else None,
            'weeks': row['weeks'] if row else 0,
        })
    return cards


def _beta_payload(region, origin):
    """The fitted dollars-per-degree table, exactly as the model used it."""
    run = ForecastRun.objects.filter(
        region=region, model_key=fc.TEMP_ADJUSTED, issued_at=origin
    ).first()
    if not run:
        return None

    betas = (run.parameters or {}).get('betas') or {}
    diagnostics = (run.parameters or {}).get('diagnostics') or {}
    if not betas:
        return None

    rows = []
    for band in TIME_BANDS:
        key = band['key']
        diagnostic = diagnostics.get(key, {})
        coefficients = betas.get(key) or {}
        rows.append({
            'label': BAND_LABELS.get(key, key),
            'note': band['note'],
            'hours': f"{band['hours'][0]:02d}:00-{band['hours'][1]:02d}:59",
            'cooling': coefficients.get('cooling'),
            'heating': coefficients.get('heating'),
            'samples': diagnostic.get('samples', 0),
            'used': diagnostic.get('used', 0),
            'fitted': diagnostic.get('fitted', False),
            'reason': diagnostic.get('reason', ''),
        })
    # Paired series for the coefficient chart: the shape of the response
    # across the day is the point, and a table alone hides it.
    return {
        'rows': rows,
        'chart': {
            'labels': [row['label'] for row in rows],
            'cooling': [row['cooling'] if row['fitted'] else 0.0 for row in rows],
            'heating': [row['heating'] if row['fitted'] else 0.0 for row in rows],
            'cooling_color': '#b84a1a',
            'heating_color': '#3f7da6',
        },
        'training_weeks': (run.parameters or {}).get('training_weeks'),
        'comfort_base_c': (run.parameters or {}).get('comfort_base_c', fc.COMFORT_BASE_C),
        'temperature_source': run.temperature_source,
        'leakage_safe': run.is_leakage_safe,
    }


def _data_version():
    """A fingerprint of everything the page is built from.

    New prices add RegionPrice rows and a forecast run adds ForecastRun rows,
    so the newest row of each changes whenever the page's content can. It is
    four cheap index lookups, against the hundreds of queries the page
    itself needs.
    """
    prices = RegionPrice.objects.aggregate(last_id=Max('id'), last_interval=Max('interval_end'))
    runs = ForecastRun.objects.aggregate(last_id=Max('id'), count=Count('id'))
    return '{}:{}:{}:{}'.format(
        prices['last_id'], prices['last_interval'].isoformat() if prices['last_interval'] else '',
        runs['last_id'], runs['count'],
    )


def _build_payload(regions):
    payload = {}
    for region in regions:
        latest = services.latest_interval(region)
        origin = _latest_origin(region)
        performance = _performance_payload(region)
        last_completed = services.completed_origins(region, limit=1)
        payload[region] = {
            'label': REGION_LABELS.get(region, region),
            'short': REGION_SHORT.get(region, region),
            'derived': region == NEM_REGION,
            'latest': latest.astimezone(NEM_TZ).strftime('%d %b %Y %H:%M') if latest else None,
            'stats': _headline_stats(region, latest) if latest else None,
            'history': _history_series(region, latest) if latest else None,
            'forecast': _forecast_payload(region, [origin, *last_completed]),
            'performance': performance,
            'performance_history': _performance_history(region),
            'models': _model_cards(region, performance),
            'betas': _beta_payload(region, origin) if origin else None,
        }
    return payload


def lab(request):
    regions = services.available_regions()

    if not regions:
        return render(request, 'nem_price_lab/lab.html', {
            'has_data': False,
            'region_order': [],
            'region_pills': [],
            'regions_json': {},
            'default_region': '',
            'auto_cycle': False,
        })

    # Building the six regions' charts takes several seconds and the data only
    # changes when prices or a forecast run arrive, so the built payload is
    # kept until the data fingerprint moves. The time limit is only a backstop
    # for a correction that rewrites old rows in place.
    cache_key = f'nem_price_lab:payload:{_data_version()}:{",".join(regions)}'
    payload = cache.get(cache_key)
    if payload is None:
        payload = _build_payload(regions)
        cache.set(cache_key, payload, PAYLOAD_CACHE_SECONDS)

    # The market-wide view is the default, matching the fuel-mix dashboard.
    # An explicit ?region= pins that region and suppresses the auto-cycle.
    pinned = request.GET.get('region', '')
    default_region = pinned if pinned in payload else (
        NEM_REGION if NEM_REGION in payload else regions[0]
    )

    return render(request, 'nem_price_lab/lab.html', {
        'has_data': True,
        'has_forecast': any(entry['forecast'] for entry in payload.values()),
        'region_order': regions,
        'region_pills': [
            {
                'code': region,
                'short': REGION_SHORT.get(region, region),
                'label': REGION_LABELS.get(region, region),
            }
            for region in regions
        ],
        'cycle_seconds': CYCLE_SECONDS,
        'regions_json': payload,
        'default_region': default_region,
        'auto_cycle': not pinned,
        'model_order': [
            {
                'key': key,
                'label': fc.MODEL_LABELS[key],
                'description': fc.MODEL_DESCRIPTIONS[key],
                'color': MODEL_COLORS.get(key, '#5a6e52'),
                # The chart opens with the baseline and the temperature model
                # only. Three lines at once was unreadable; the rest are a
                # click away rather than always on.
                'default_on': key in (fc.SEASONAL_NAIVE, fc.TEMP_ADJUSTED),
                'is_baseline': key == fc.SEASONAL_NAIVE,
            }
            for key in fc.MODEL_ORDER
        ],
        'history_days': DAYS_HISTORY,
    })
