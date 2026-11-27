import json
import re
from datetime import date as date_cls, datetime, time, timedelta
from decimal import Decimal, InvalidOperation

from django.contrib.auth.decorators import login_required
from django.db import models, transaction
from django.http import JsonResponse
from django.shortcuts import redirect, render
from django.urls import reverse
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from django.views.decorators.csrf import csrf_protect
from django.views.decorators.http import require_http_methods

from .models import (
    CalendarMark,
    DailyTask,
    DoneLedgerEntry,
    KanbanCard,
    LifeCompassMeta,
    Strategy,
    WeeklyFocus,
    Ambition,
    CompassProfile,
    DailyPlan,
    DailyPlanTask,
    FocusWatch,
    HealthEntry,
    Project,
    ProjectTask,
    Season,
    WakeEvent,
    WeeklyHealthFocus,
    WeeklyMainFocus,
)

# Generous but bounded: a real strategy+execution export is a few KB; this
# just stops an abusive or corrupt payload from growing storage unbounded.
MAX_PAYLOAD_BYTES = 512_000
MAX_PROJECT_TASKS = 9

DAILY_TASK_KEY_RE = re.compile(r'^lifeCompass\.dailyTasks\.(\d{4}-\d{2}-\d{2})$')
WEEKLY_FOCUS_KEY_RE = re.compile(r'^lifeCompass\.weeklyFocus\.([0-9]{4}-[0-9]{2})$')

KANBAN_COLUMNS = ['Ideas', 'This Week', 'Complete', 'Parking Lot']


def home(request):
    return render(request, "life_compass/app.html", {"initial_view": "today"})


def strategy(request):
    # v1's Strategy page is v2's Map. One URL per page, so old links redirect.
    return redirect(f"{reverse('life_compass:home')}#map", permanent=True)


def execution(request):
    # v1's Execution page is v2's Today.
    return redirect(reverse("life_compass:home"), permanent=True)


def _as_str(value):
    return value if isinstance(value, str) else ('' if value is None else str(value))


# ── POST: decompose the frontend's flat namespaced dict into rows ──

def _save_strategy(user, payload):
    if not isinstance(payload, dict):
        return
    Strategy.objects.update_or_create(
        user=user,
        defaults={
            'title': _as_str(payload.get('title')),
            'principle': _as_str(payload.get('principle')),
            'north_star': _as_str(payload.get('northStar')),
            'current_season': _as_str(payload.get('currentSeason')),
            'career_compass': payload.get('careerCompass') or {},
            'season': payload.get('season') or {},
            'rules': payload.get('rules') or [],
            'career_story': payload.get('careerStory') or {},
            'long_term_direction': payload.get('longTermDirection') or [],
        },
    )


def _save_kanban_and_archive(user, kanban_payload, archive_payload):
    seen_client_ids = set()

    if isinstance(kanban_payload, dict):
        for column in KANBAN_COLUMNS:
            for item in kanban_payload.get(column) or []:
                client_id = item.get('id')
                if not client_id:
                    continue
                seen_client_ids.add(client_id)
                KanbanCard.objects.update_or_create(
                    user=user,
                    client_id=client_id,
                    defaults={
                        'title': _as_str(item.get('title')),
                        'date': _as_str(item.get('date')),
                        'description': _as_str(item.get('description')),
                        'priority': _as_str(item.get('priority')),
                        'subtasks': item.get('subtasks') or [],
                        'column': column,
                        'created_at': parse_datetime(item.get('createdAt')) if item.get('createdAt') else None,
                        'updated_at': parse_datetime(item.get('updatedAt')) if item.get('updatedAt') else None,
                        'entered_this_week_at': parse_datetime(item['enteredThisWeekAt']) if item.get('enteredThisWeekAt') else None,
                        'archived_at': None,
                        'archived_from_column': '',
                    },
                )

    if isinstance(archive_payload, list):
        for item in archive_payload:
            client_id = item.get('id')
            if not client_id:
                continue
            seen_client_ids.add(client_id)
            archived_from = _as_str(item.get('archivedFromColumn'))
            KanbanCard.objects.update_or_create(
                user=user,
                client_id=client_id,
                defaults={
                    'title': _as_str(item.get('title')),
                    'date': _as_str(item.get('date')),
                    'description': _as_str(item.get('description')),
                    'priority': _as_str(item.get('priority')),
                    'subtasks': item.get('subtasks') or [],
                    'column': archived_from or 'Parking Lot',
                    'created_at': parse_datetime(item.get('createdAt')) if item.get('createdAt') else None,
                    'updated_at': parse_datetime(item.get('updatedAt')) if item.get('updatedAt') else None,
                    'entered_this_week_at': parse_datetime(item['enteredThisWeekAt']) if item.get('enteredThisWeekAt') else None,
                    'archived_at': parse_datetime(item.get('archivedAt')) if item.get('archivedAt') else None,
                    'archived_from_column': archived_from,
                },
            )

    if isinstance(kanban_payload, dict) or isinstance(archive_payload, list):
        KanbanCard.objects.filter(user=user).exclude(client_id__in=seen_client_ids).delete()


def _save_calendar(user, payload):
    if not isinstance(payload, dict):
        return
    true_dates = set()
    for key, value in payload.items():
        if not value:
            continue
        try:
            true_dates.add(date_cls.fromisoformat(key))
        except ValueError:
            continue

    CalendarMark.objects.filter(user=user).exclude(date__in=true_dates).delete()
    existing = set(CalendarMark.objects.filter(user=user).values_list('date', flat=True))
    CalendarMark.objects.bulk_create(
        [CalendarMark(user=user, date=d) for d in true_dates - existing]
    )


def _kanban_lookup(user):
    return {card.client_id: card for card in KanbanCard.objects.filter(user=user)}


def _save_daily_tasks(user, iso_date, items, cards_by_client_id):
    try:
        parsed_date = date_cls.fromisoformat(iso_date)
    except ValueError:
        return
    DailyTask.objects.filter(user=user, date=parsed_date).delete()
    if not isinstance(items, list):
        return
    DailyTask.objects.bulk_create([
        DailyTask(
            user=user,
            date=parsed_date,
            text=_as_str(item.get('text')),
            done=bool(item.get('done')),
            project=cards_by_client_id.get(item.get('projectId')),
            subtask_client_id=_as_str(item.get('subtaskId')),
        )
        for item in items if isinstance(item, dict)
    ])


def _save_weekly_focus(user, week_key, payload):
    if not isinstance(payload, dict):
        return
    WeeklyFocus.objects.update_or_create(
        user=user,
        week_key=week_key,
        defaults={
            'main': _as_str(payload.get('main')),
            'secondary': _as_str(payload.get('secondary')),
            'health': _as_str(payload.get('health')),
        },
    )


def _save_done_ledger(user, payload, cards_by_client_id):
    if not isinstance(payload, list):
        return
    for item in payload:
        if not isinstance(item, dict):
            continue
        text = _as_str(item.get('text'))
        source = _as_str(item.get('source'))
        parsed_date = parse_datetime(item.get('date')) if item.get('date') else None
        if not parsed_date:
            continue
        exists = DoneLedgerEntry.objects.filter(
            user=user, text=text, source=source, date=parsed_date,
        ).exists()
        if exists:
            continue
        DoneLedgerEntry.objects.create(
            user=user,
            text=text,
            source=source,
            date=parsed_date,
            project=cards_by_client_id.get(item.get('projectId')),
        )


def _save_meta(user, data):
    settings_payload = data.get('lifeCompass.settings')
    stats_payload = data.get('lifeCompass.stats')
    if settings_payload is None and stats_payload is None:
        return
    defaults = {}
    if isinstance(settings_payload, dict):
        defaults['settings_data'] = settings_payload
    if isinstance(stats_payload, dict):
        defaults['stats'] = stats_payload
    obj, created = LifeCompassMeta.objects.get_or_create(user=user, defaults=defaults)
    if not created and defaults:
        LifeCompassMeta.objects.filter(pk=obj.pk).update(**defaults)


@transaction.atomic
def _decompose_and_save(user, data):
    _save_strategy(user, data.get('lifeCompass.strategy'))
    _save_kanban_and_archive(user, data.get('lifeCompass.kanban'), data.get('lifeCompass.archive'))
    _save_calendar(user, data.get('lifeCompass.calendar'))

    cards_by_client_id = _kanban_lookup(user)
    for key, value in data.items():
        daily_match = DAILY_TASK_KEY_RE.match(key)
        if daily_match:
            _save_daily_tasks(user, daily_match.group(1), value, cards_by_client_id)
            continue
        weekly_match = WEEKLY_FOCUS_KEY_RE.match(key)
        if weekly_match:
            _save_weekly_focus(user, weekly_match.group(1), value)

    _save_done_ledger(user, data.get('lifeCompass.doneLedger'), cards_by_client_id)
    _save_meta(user, data)


# ── GET: reassemble the same flat namespaced dict from the tables ──

def _reconstruct(user):
    has_any = (
        Strategy.objects.filter(user=user).exists()
        or KanbanCard.objects.filter(user=user).exists()
        or WeeklyFocus.objects.filter(user=user).exists()
        or CalendarMark.objects.filter(user=user).exists()
        or DailyTask.objects.filter(user=user).exists()
        or DoneLedgerEntry.objects.filter(user=user).exists()
        or LifeCompassMeta.objects.filter(user=user).exists()
    )
    if not has_any:
        return {}

    data = {}

    strat = Strategy.objects.filter(user=user).first()
    if strat:
        data['lifeCompass.strategy'] = {
            'title': strat.title,
            'principle': strat.principle,
            'northStar': strat.north_star,
            'currentSeason': strat.current_season,
            'careerCompass': strat.career_compass,
            'season': strat.season,
            'rules': strat.rules,
            'careerStory': strat.career_story,
            'longTermDirection': strat.long_term_direction,
        }

    def card_to_item(card):
        return {
            'id': card.client_id,
            'title': card.title,
            'date': card.date,
            'description': card.description,
            'priority': card.priority,
            'subtasks': card.subtasks,
            'createdAt': card.created_at.isoformat() if card.created_at else None,
            'updatedAt': card.updated_at.isoformat() if card.updated_at else None,
            'enteredThisWeekAt': card.entered_this_week_at.isoformat() if card.entered_this_week_at else None,
        }

    active_cards = list(KanbanCard.objects.filter(user=user, archived_at__isnull=True))
    kanban = {column: [] for column in KANBAN_COLUMNS}
    for card in active_cards:
        kanban.setdefault(card.column, []).append(card_to_item(card))
    data['lifeCompass.kanban'] = kanban
    data['lifeCompass.parkingLot'] = kanban.get('Parking Lot', [])

    archived_cards = KanbanCard.objects.filter(user=user, archived_at__isnull=False)
    data['lifeCompass.archive'] = [
        {
            **card_to_item(card),
            'archivedAt': card.archived_at.isoformat() if card.archived_at else None,
            'archivedFromColumn': card.archived_from_column,
        }
        for card in archived_cards
    ]

    calendar = {}
    for mark in CalendarMark.objects.filter(user=user):
        calendar[mark.date.isoformat()] = True
    data['lifeCompass.calendar'] = calendar

    for focus in WeeklyFocus.objects.filter(user=user):
        data[f'lifeCompass.weeklyFocus.{focus.week_key}'] = {
            'main': focus.main,
            'secondary': focus.secondary,
            'health': focus.health,
        }

    daily_dates = DailyTask.objects.filter(user=user).values_list('date', flat=True).distinct()
    for daily_date in daily_dates:
        tasks = DailyTask.objects.filter(user=user, date=daily_date)
        data[f'lifeCompass.dailyTasks.{daily_date.isoformat()}'] = [
            {
                'text': task.text,
                'done': task.done,
                'projectId': task.project.client_id if task.project_id else None,
                'subtaskId': task.subtask_client_id or None,
            }
            for task in tasks
        ]

    data['lifeCompass.doneLedger'] = [
        {
            'text': entry.text,
            'source': entry.source,
            'date': entry.date.isoformat(),
            **({'projectId': entry.project.client_id} if entry.project_id else {}),
        }
        for entry in DoneLedgerEntry.objects.filter(user=user).order_by('date')
    ]

    meta = LifeCompassMeta.objects.filter(user=user).first()
    data['lifeCompass.settings'] = meta.settings_data if meta else {}
    data['lifeCompass.stats'] = meta.stats if meta else {}

    return data


@login_required(login_url='life_compass:login')
@csrf_protect
@require_http_methods(["GET", "POST"])
def sync_data(request):
    """The frontend's entire lifeCompass.* localStorage export, as one flat
    namespaced dict, scoped to the logged-in user only. Decomposed into
    normalized tables on save and reassembled into the same flat shape on
    read, so the frontend's contract never changes.
    """
    if request.method == "POST":
        if len(request.body) > MAX_PAYLOAD_BYTES:
            return JsonResponse({"error": "Payload too large."}, status=413)
        try:
            payload = json.loads(request.body)
        except (json.JSONDecodeError, UnicodeDecodeError):
            return JsonResponse({"error": "Invalid JSON."}, status=400)
        data = payload.get("data")
        if not isinstance(data, dict):
            return JsonResponse({"error": "Expected a 'data' object."}, status=400)
        _decompose_and_save(request.user, data)
        return JsonResponse({"status": "ok"})

    return JsonResponse({"data": _reconstruct(request.user)})


# ---------------------------------------------------------------------------
# LifeCompass v2 API


def _week_start(value=None):
    value = value or timezone.localdate()
    return value - timedelta(days=value.weekday())


def _iso(value):
    return value.isoformat() if value else None


def _decimal(value, default="0"):
    try:
        return Decimal(str(value))
    except (InvalidOperation, TypeError, ValueError):
        return Decimal(default)


def _demo_state():
    """Generic, deterministic public data. It never reads a user table."""
    today = timezone.localdate()
    monday = _week_start(today)
    current_start = monday - timedelta(weeks=4)
    current_end = current_start + timedelta(weeks=11, days=6)

    ambition_ids = {
        "craft": "10000000-0000-4000-8000-000000000001",
        "language": "10000000-0000-4000-8000-000000000002",
        "vitality": "10000000-0000-4000-8000-000000000003",
        "community": "10000000-0000-4000-8000-000000000004",
    }
    season_ids = {
        "past2": "20000000-0000-4000-8000-000000000001",
        "past1": "20000000-0000-4000-8000-000000000002",
        "current": "20000000-0000-4000-8000-000000000003",
        "next1": "20000000-0000-4000-8000-000000000004",
        "next2": "20000000-0000-4000-8000-000000000005",
    }
    project_ids = {
        "guide": "30000000-0000-4000-8000-000000000001",
        "brief": "30000000-0000-4000-8000-000000000002",
        "conversations": "30000000-0000-4000-8000-000000000003",
        "idea": "30000000-0000-4000-8000-000000000004",
        "victory": "30000000-0000-4000-8000-000000000005",
        "revisit": "30000000-0000-4000-8000-000000000006",
    }
    task_ids = [f"40000000-0000-4000-8000-{number:012d}" for number in range(1, 11)]
    completed_dates = [
        today - timedelta(days=offset)
        for offset in (0, 1, 2, 4, 5, 6, 8, 9, 11, 12)
    ]

    ambitions = [
        {"id": ambition_ids["craft"], "title": "Professional Craft", "description": "Build useful skills and make the evidence visible.", "status": "active"},
        {"id": ambition_ids["language"], "title": "Language and Culture", "description": "Develop a language through sustained, practical use.", "status": "active"},
        {"id": ambition_ids["vitality"], "title": "Vitality", "description": "Maintain the condition to do meaningful work well.", "status": "active"},
        {"id": ambition_ids["community"], "title": "Community", "description": "Invest in durable relationships and contribution.", "status": "active"},
    ]
    seasons = [
        {
            "id": season_ids["past2"], "sequence": 1, "name": "Foundations", "ambition_id": ambition_ids["craft"],
            "ambition_title": "Professional Craft", "north_star": "Establish a dependable weekly practice.",
            "operating_bearing": "Frequency over intensity.", "start_date": _iso(current_start - timedelta(weeks=24)),
            "end_date": _iso(current_start - timedelta(weeks=13, days=1)), "completion_mode": "fixed_term",
            "status": "closed", "closing_reflection": "A smaller promise made the practice durable.",
            "completion_evidence": ["10 active weeks", "Two finished pieces"],
        },
        {
            "id": season_ids["past1"], "sequence": 2, "name": "Useful Work", "ambition_id": ambition_ids["craft"],
            "ambition_title": "Professional Craft", "north_star": "Turn learning into work other people can use.",
            "operating_bearing": "Useful over impressive.", "start_date": _iso(current_start - timedelta(weeks=12)),
            "end_date": _iso(current_start - timedelta(days=1)), "completion_mode": "projects_complete",
            "status": "closed", "closing_reflection": "Finished work created better questions than private preparation.",
            "completion_evidence": ["Three Project Victories", "31 Needle Days"],
        },
        {
            "id": season_ids["current"], "sequence": 3, "name": "Public Proof", "ambition_id": ambition_ids["craft"],
            "ambition_title": "Professional Craft", "north_star": "Build proof through useful public work.",
            "operating_bearing": "Publish something every week | A public artefact each week, however small; a rough thing shipped teaches more than a polished thing withheld; momentum is the point.\nProtect one deep block a day | Fifty uninterrupted minutes before any reactive work; guard it like a meeting that cannot move.\nLet the reader set the scope | Cut anything a first-time reader would not need; their clarity beats your completeness.", "start_date": _iso(current_start),
            "end_date": _iso(current_end), "completion_mode": "fixed_term", "status": "active",
            "closing_reflection": "", "completion_evidence": [],
        },
        {
            "id": season_ids["next1"], "sequence": 4, "name": "Conversation", "ambition_id": ambition_ids["community"],
            "ambition_title": "Community", "north_star": "Turn public work into generous professional conversations.",
            "operating_bearing": "Give before asking.", "start_date": _iso(current_end + timedelta(days=8)),
            "end_date": _iso(current_end + timedelta(weeks=9)), "completion_mode": "fixed_term", "status": "draft",
            "closing_reflection": "", "completion_evidence": [],
        },
        {
            "id": season_ids["next2"], "sequence": 5, "name": "Language Intensive", "ambition_id": ambition_ids["language"],
            "ambition_title": "Language and Culture", "north_star": "Complete a four-week speaking intensive.",
            "operating_bearing": "Speak before translating.", "start_date": _iso(current_end + timedelta(weeks=10)),
            "end_date": _iso(current_end + timedelta(weeks=14)), "completion_mode": "fixed_term", "status": "draft",
            "closing_reflection": "", "completion_evidence": [],
        },
    ]
    projects = [
        {"id": project_ids["guide"], "ambition_id": ambition_ids["craft"], "season_id": season_ids["current"], "title": "Publish a practical data guide", "thesis": "A useful guide demonstrates judgment more clearly than another private course.", "finish_line": "Publish a complete illustrated guide.", "evidence": "Public URL and reader feedback.", "state": "on_course", "completed_at": None},
        {"id": project_ids["brief"], "ambition_id": ambition_ids["craft"], "season_id": season_ids["current"], "title": "Write a concise project brief", "thesis": "Clear framing makes the work easier to finish and share.", "finish_line": "Approve a two-page brief.", "evidence": "Final PDF.", "state": "on_course", "completed_at": None},
        {"id": project_ids["conversations"], "ambition_id": ambition_ids["community"], "season_id": season_ids["current"], "title": "Hold three practitioner conversations", "thesis": "Real conversations reveal which problems matter.", "finish_line": "Complete and record three conversations.", "evidence": "Conversation notes.", "state": "on_course", "completed_at": None},
        {"id": project_ids["idea"], "ambition_id": ambition_ids["language"], "season_id": None, "title": "Create a language field notebook", "thesis": "", "finish_line": "", "evidence": "", "state": "idea", "completed_at": None},
        {"id": project_ids["victory"], "ambition_id": ambition_ids["craft"], "season_id": season_ids["past1"], "title": "Publish a public checklist", "thesis": "", "finish_line": "Publish the checklist.", "evidence": "Public link.", "state": "victory", "completed_at": _iso(timezone.now() - timedelta(days=23))},
        {"id": project_ids["revisit"], "ambition_id": ambition_ids["community"], "season_id": None, "title": "Monthly salon experiment", "thesis": "", "finish_line": "", "evidence": "", "state": "to_revisit", "completed_at": None},
    ]
    tasks = [
        {"id": task_ids[0], "project_id": project_ids["guide"], "title": "Outline the reader's problem", "description": "", "completed_at": _iso(timezone.now() - timedelta(days=2))},
        {"id": task_ids[1], "project_id": project_ids["guide"], "title": "Chart the first worked example", "description": "", "completed_at": None},
        {"id": task_ids[2], "project_id": project_ids["guide"], "title": "Write the explanatory draft", "description": "", "completed_at": None},
        {"id": task_ids[3], "project_id": project_ids["guide"], "title": "Complete the visual pass", "description": "", "completed_at": None},
        {"id": task_ids[4], "project_id": project_ids["brief"], "title": "State the project thesis", "description": "", "completed_at": _iso(timezone.now() - timedelta(days=5))},
        {"id": task_ids[5], "project_id": project_ids["brief"], "title": "Define completion evidence", "description": "", "completed_at": None},
        {"id": task_ids[6], "project_id": project_ids["conversations"], "title": "Draft five useful questions", "description": "", "completed_at": _iso(timezone.now() - timedelta(days=8))},
        {"id": task_ids[7], "project_id": project_ids["conversations"], "title": "Invite the first practitioner", "description": "", "completed_at": None},
        {"id": task_ids[8], "project_id": project_ids["victory"], "title": "Publish the final checklist", "description": "", "completed_at": _iso(timezone.now() - timedelta(days=23))},
        {"id": task_ids[9], "project_id": project_ids["revisit"], "title": "Write the first invitation", "description": "", "completed_at": None},
    ]
    wake = []
    for index, completed_date in enumerate(completed_dates):
        wake.append({
            "id": f"50000000-0000-4000-8000-{index + 1:012d}",
            "event_type": "task_completed",
            "occurred_at": datetime.combine(completed_date, time(9, 0)).isoformat(),
            "title": "Meaningful Project Task completed",
            "project_id": project_ids["guide"] if index % 2 == 0 else project_ids["brief"],
            "metadata": {},
        })

    # The two closed Seasons need a record of their own, or every cross-Season
    # measure — marked-day rate, the comparison panel, the Map chart — reads
    # zero for them. Season 1 runs thinner than Season 2, so the record shows a
    # practice that improved rather than one that appeared from nowhere.
    serial = len(wake)
    for span_start, span_end, keep in (
        (current_start - timedelta(weeks=24), current_start - timedelta(weeks=13, days=1), 4),
        (current_start - timedelta(weeks=12), current_start - timedelta(days=1), 5),
    ):
        day, n = span_start, 0
        while day <= min(span_end, today - timedelta(days=1)):
            n += 1
            if n % 7 < keep and not (day.weekday() == 6 and n % 2):
                serial += 1
                wake.append({
                    "id": f"50000000-0000-4000-8000-{serial:012d}",
                    "event_type": "task_completed",
                    "occurred_at": datetime.combine(day, time(11, 0)).isoformat(),
                    "title": "Project Task completed",
                    "project_id": None,
                    "metadata": {},
                })
            if day.weekday() == 0 and n % 14 < 7:
                serial += 1
                wake.append({
                    "id": f"50000000-0000-4000-8000-{serial:012d}",
                    "event_type": "watch_completed",
                    "occurred_at": datetime.combine(day, time(8, 30)).isoformat(),
                    "title": "50-minute Focus Watch",
                    "project_id": None,
                    "metadata": {"minutes": 50},
                })
            day += timedelta(days=1)

    return {
        "mode": "demo",
        "profile": {
            "purpose": "Build a useful life through finished work, durable relationships and sustained curiosity.",
            "principles": [
                "Useful over impressive | Ship the clear version before the clever one; a small finished thing beats a grand abandoned one; let the work be judged, not the intention.",
                "Consistency before intensity | Show up on ordinary days, not only heroic ones; keep the daily ask small enough to repeat; trust that steady effort compounds.",
                "Finish what earns its place | Close what is open before starting what is new; retire a commitment deliberately when it stops earning attention; a short live list keeps direction legible.",
            ],
            "appearance": "auto",
        },
        "ambitions": ambitions,
        "seasons": seasons,
        "projects": projects,
        "tasks": tasks,
        "main_focus": {
            "week_start": _iso(monday), "project_id": project_ids["guide"],
            "finish_line": "Publish the first complete explanatory draft.", "completed_at": None,
        },
        "health_focus": {
            "id": "60000000-0000-4000-8000-000000000001", "week_start": _iso(monday),
            "season_id": season_ids["current"], "title": "Move on five days", "metric_type": "days",
            "unit": "days", "target_value": 1, "target_days": 5, "scheduled_days": [],
            "completed_at": None,
            "entries": [
                {"date": _iso(monday), "value": 1, "note": "Walk"},
                {"date": _iso(monday + timedelta(days=1)), "value": 1, "note": "Run"},
            ],
        },
        "daily_plan": {
            "date": _iso(today),
            "locked_at": datetime.combine(today, time(7, 30)).isoformat(),
            "task_ids": task_ids[1:4],
        },
        "main_focus_history": [
            {"week_start": _iso(monday - timedelta(weeks=3)), "project_id": project_ids["guide"], "project_title": "Publish a practical data guide", "season_id": season_ids["current"], "finish_line": "Land the guide outline.", "completed_at": datetime.combine(monday - timedelta(weeks=3, days=-4), time(16, 0)).isoformat()},
            {"week_start": _iso(monday - timedelta(weeks=2)), "project_id": project_ids["brief"], "project_title": "Write a concise project brief", "season_id": season_ids["current"], "finish_line": "Approve the two-page brief.", "completed_at": None},
            {"week_start": _iso(monday - timedelta(weeks=1)), "project_id": project_ids["guide"], "project_title": "Publish a practical data guide", "season_id": season_ids["current"], "finish_line": "Finish the first worked example.", "completed_at": datetime.combine(monday - timedelta(days=3), time(15, 30)).isoformat()},
            {"week_start": _iso(monday), "project_id": project_ids["guide"], "project_title": "Publish a practical data guide", "season_id": season_ids["current"], "finish_line": "Publish the first complete explanatory draft.", "completed_at": None},
        ],
        "health_focus_history": [
            {"week_start": _iso(monday - timedelta(weeks=3)), "season_id": season_ids["current"], "title": "Move on five days", "metric_type": "days", "unit": "days", "target_value": 1, "target_days": 5, "scheduled_days": [], "completed_at": datetime.combine(monday - timedelta(weeks=3, days=-6), time(19, 0)).isoformat()},
            {"week_start": _iso(monday - timedelta(weeks=2)), "season_id": season_ids["current"], "title": "Move on five days", "metric_type": "days", "unit": "days", "target_value": 1, "target_days": 5, "scheduled_days": [], "completed_at": datetime.combine(monday - timedelta(weeks=2, days=-6), time(19, 0)).isoformat()},
            {"week_start": _iso(monday - timedelta(weeks=1)), "season_id": season_ids["current"], "title": "Move on five days", "metric_type": "days", "unit": "days", "target_value": 1, "target_days": 5, "scheduled_days": [], "completed_at": datetime.combine(monday - timedelta(days=1), time(18, 30)).isoformat()},
            {"week_start": _iso(monday), "season_id": season_ids["current"], "title": "Move on five days", "metric_type": "days", "unit": "days", "target_value": 1, "target_days": 5, "scheduled_days": [], "completed_at": None},
        ],
        "active_watch": None,
        "wake": wake,
    }


PROJECT_STATE_LABELS = dict(Project.STATE_CHOICES)


def _season_snapshot(season):
    """Where each of a Season's Projects stood when it closed, as readable lines.

    Unfinished Projects sail on into the next Season, so the closed Season
    keeps this record of what it carried rather than relying on live links.
    """
    lines = []
    for project in Project.objects.filter(season=season).prefetch_related("tasks"):
        tasks = list(project.tasks.all())
        done = sum(1 for task in tasks if task.completed_at)
        lines.append(f"{project.title.strip()}: {done}/{len(tasks)} Tasks, {PROJECT_STATE_LABELS.get(project.state, project.state)}")
    return lines


def _close_season(user, season, occurred_at, reason, **detail):
    season.status = "closed"
    season.completion_evidence = _season_snapshot(season)
    season.save(update_fields=["status", "completion_evidence", "updated_at"])
    WakeEvent.objects.create(
        user=user, event_type="season_closed", occurred_at=occurred_at,
        title=season.name or f"Season {season.sequence}",
        metadata={"season_id": str(season.id), "reason": reason, **detail},
    )


@transaction.atomic
def _close_ended_seasons(user):
    """Close the active Season once its hard end has passed, or, for a
    projects-complete Season, once every one of its Projects is a Victory.

    A Season's dates cannot be escaped, so nothing else closes one: this runs
    whenever the user's data is read or changed, the way a finished Focus
    Watch is completed on read.
    """
    today = timezone.localdate()
    for season in Season.objects.select_for_update().filter(user=user, status="active"):
        if season.end_date < today:
            # Recorded at the end of its last day, not whenever it was noticed.
            ended = timezone.make_aware(datetime.combine(season.end_date, time(23, 59)))
            _close_season(user, season, ended, "hard_end")
        elif season.completion_mode == "projects_complete":
            projects = Project.objects.filter(season=season)
            if projects.exists() and not projects.exclude(state="victory").exists():
                _close_season(user, season, timezone.now(), "projects_complete")


def _end_season_early(user, season, now):
    """The deliberate way out of a crossing before its hard end. The Season keeps
    its record and is dated to the day it actually ended."""
    planned_end = season.end_date
    season.end_date = max(timezone.localdate(), season.start_date)
    season.save(update_fields=["end_date", "updated_at"])
    _close_season(user, season, now, "ended_early", planned_end=_iso(planned_end))


def _take_aboard(user, season, now):
    """Beginning a crossing takes aboard every On Course Project that has no
    Season yet, or whose Season has closed with it unfinished."""
    Project.objects.filter(user=user, state="on_course").filter(
        models.Q(season__isnull=True) | models.Q(season__status="closed")
    ).update(season=season, updated_at=now)  # update() skips auto_now, so set it.


def _serialize_v2(user):
    _close_ended_seasons(user)
    profile = CompassProfile.objects.filter(user=user).first()
    ambitions = list(Ambition.objects.filter(user=user))
    seasons = list(Season.objects.filter(user=user).select_related("ambition"))
    projects = list(Project.objects.filter(user=user).select_related("ambition", "season"))
    tasks = list(ProjectTask.objects.filter(project__user=user).select_related("project"))
    monday = _week_start()
    focus = WeeklyMainFocus.objects.filter(user=user, week_start=monday).select_related("project").first()
    health = WeeklyHealthFocus.objects.filter(user=user, week_start=monday).prefetch_related("entries").first()
    focus_history = list(WeeklyMainFocus.objects.filter(user=user).select_related("project", "project__season"))
    health_history = list(WeeklyHealthFocus.objects.filter(user=user).select_related("season"))
    daily_plan = DailyPlan.objects.filter(user=user, date=timezone.localdate()).prefetch_related("items").first()
    watch = FocusWatch.objects.filter(user=user, status="underway").select_related("task").order_by("-started_at").first()

    if watch and timezone.now() >= watch.started_at + timedelta(minutes=watch.planned_minutes):
        watch.status = "completed"
        watch.ended_at = watch.started_at + timedelta(minutes=watch.planned_minutes)
        watch.save(update_fields=["status", "ended_at"])
        WakeEvent.objects.get_or_create(
            user=user,
            event_type="watch_completed",
            occurred_at=watch.ended_at,
            title="50-minute Focus Watch",
            defaults={"project": watch.task.project if watch.task_id else None},
        )
        watch = None

    return {
        "mode": "private",
        "profile": {
            "purpose": profile.purpose if profile else "",
            "principles": profile.principles if profile else [],
            "appearance": profile.appearance if profile else "auto",
        },
        "ambitions": [
            {"id": str(item.id), "title": item.title, "description": item.description, "status": item.status}
            for item in ambitions
        ],
        "seasons": [
            {
                "id": str(item.id), "sequence": item.sequence, "name": item.name,
                "ambition_id": str(item.ambition_id) if item.ambition_id else None,
                "ambition_title": item.ambition.title if item.ambition_id else "",
                "north_star": item.north_star, "operating_bearing": item.operating_bearing,
                "start_date": _iso(item.start_date), "end_date": _iso(item.end_date),
                "completion_mode": item.completion_mode, "status": item.status,
                "closing_reflection": item.closing_reflection,
                "completion_evidence": item.completion_evidence,
            }
            for item in seasons
        ],
        "projects": [
            {
                "id": str(item.id), "ambition_id": str(item.ambition_id) if item.ambition_id else None,
                "season_id": str(item.season_id) if item.season_id else None, "title": item.title,
                "thesis": item.thesis, "finish_line": item.finish_line, "evidence": item.evidence,
                "state": item.state, "completed_at": _iso(item.completed_at),
            }
            for item in projects
        ],
        "tasks": [
            {
                "id": str(item.id), "project_id": str(item.project_id), "title": item.title,
                "description": item.description, "completed_at": _iso(item.completed_at),
            }
            for item in tasks
        ],
        "main_focus": ({
            "week_start": _iso(focus.week_start), "project_id": str(focus.project_id),
            "finish_line": focus.finish_line, "completed_at": _iso(focus.completed_at),
        } if focus else None),
        "main_focus_history": [
            {
                "week_start": _iso(item.week_start), "project_id": str(item.project_id),
                "project_title": item.project.title,
                "season_id": str(item.project.season_id) if item.project.season_id else None,
                "finish_line": item.finish_line, "completed_at": _iso(item.completed_at),
            }
            for item in focus_history
        ],
        "health_focus": ({
            "id": str(health.id), "week_start": _iso(health.week_start),
            "season_id": str(health.season_id) if health.season_id else None,
            "title": health.title, "metric_type": health.metric_type, "unit": health.unit,
            "target_value": float(health.target_value), "target_days": health.target_days,
            "scheduled_days": health.scheduled_days,
            "completed_at": _iso(health.completed_at),
            "entries": [
                {"date": _iso(entry.date), "value": float(entry.value), "note": entry.note}
                for entry in health.entries.all()
            ],
        } if health else None),
        "health_focus_history": [
            {
                "week_start": _iso(item.week_start),
                "season_id": str(item.season_id) if item.season_id else None,
                "title": item.title, "metric_type": item.metric_type, "unit": item.unit,
                "target_value": float(item.target_value), "target_days": item.target_days,
                "scheduled_days": item.scheduled_days, "completed_at": _iso(item.completed_at),
            }
            for item in health_history
        ],
        "daily_plan": ({
            "date": _iso(daily_plan.date), "locked_at": _iso(daily_plan.locked_at),
            "task_ids": [str(item.task_id) for item in daily_plan.items.all()],
        } if daily_plan else None),
        "active_watch": ({
            "id": str(watch.id), "task_id": str(watch.task_id) if watch.task_id else None,
            "started_at": _iso(watch.started_at), "planned_minutes": watch.planned_minutes,
            "status": watch.status,
        } if watch else None),
        "wake": [
            {
                "id": str(event.id), "event_type": event.event_type,
                "occurred_at": _iso(event.occurred_at), "title": event.title,
                "project_id": str(event.project_id) if event.project_id else None,
                "metadata": event.metadata,
            }
            for event in WakeEvent.objects.filter(user=user)[:500]
        ],
    }


def _owned(model, user, identifier):
    return model.objects.filter(user=user, pk=identifier).first()


def _health_completed(focus):
    entries = list(focus.entries.all())
    if focus.metric_type == "weekly_total":
        return sum((entry.value for entry in entries), Decimal("0")) >= focus.target_value
    if focus.metric_type == "days":
        return sum(1 for entry in entries if entry.value > 0) >= focus.target_days
    if focus.metric_type in {"daily_threshold", "every_scheduled_day"}:
        qualifying = sum(1 for entry in entries if entry.value >= focus.target_value)
        required = len(focus.scheduled_days) if focus.metric_type == "every_scheduled_day" and focus.scheduled_days else focus.target_days
        return qualifying >= required
    if focus.metric_type == "single":
        return any(entry.value >= focus.target_value for entry in entries)
    return False


def _record_project_victory(user, project, now):
    """Finish a Project, and therefore this week's Main Focus, once all Tasks are done."""
    if project.state == "victory" or not project.tasks.exists() or project.tasks.filter(completed_at__isnull=True).exists():
        return False
    project.state = "victory"
    project.completed_at = now
    project.save(update_fields=["state", "completed_at", "updated_at"])
    WakeEvent.objects.create(
        user=user, event_type="project_victory", occurred_at=now,
        title=project.title, project=project,
    )
    focus = WeeklyMainFocus.objects.filter(
        user=user, week_start=_week_start(), project=project, completed_at__isnull=True,
    ).first()
    if focus:
        focus.completed_at = now
        focus.save(update_fields=["completed_at", "updated_at"])
        WakeEvent.objects.create(
            user=user, event_type="main_focus_completed", occurred_at=now,
            title=project.title, project=project,
            metadata={"week_start": _iso(focus.week_start)},
        )
    return True


@transaction.atomic
def _apply_v2_action(user, action, data):
    now = timezone.now()
    # A Season past its hard end must be closed before anything acts on it.
    _close_ended_seasons(user)
    if action == "save_profile":
        profile, _ = CompassProfile.objects.get_or_create(user=user)
        profile.purpose = _as_str(data.get("purpose"))
        profile.principles = data.get("principles") if isinstance(data.get("principles"), list) else []
        if data.get("appearance") in {"auto", "day", "dusk"}:
            profile.appearance = data["appearance"]
        profile.save()
        return

    if action == "save_season_bearings":
        season = _owned(Season, user, data.get("season_id"))
        if not season or season.status != "active":
            raise ValueError("Operating Bearings can only be edited for the active Season.")
        season.operating_bearing = _as_str(data.get("operating_bearing")).strip()
        season.save(update_fields=["operating_bearing", "updated_at"])
        return

    if action == "create_ambition":
        title = _as_str(data.get("title")).strip()
        if not title:
            raise ValueError("An Ambition needs a title.")
        Ambition.objects.create(user=user, title=title, description=_as_str(data.get("description")))
        return

    if action == "delete_ambition":
        ambition = _owned(Ambition, user, data.get("ambition_id"))
        if not ambition:
            raise ValueError("That Ambition could not be found.")
        # Deliberately hard to do by accident: the exact name must be retyped.
        if _as_str(data.get("confirm_title")).strip() != ambition.title.strip():
            raise ValueError("Type the Ambition's name exactly to delete it.")
        # Season.ambition is PROTECT and Project.ambition is SET_NULL, so a bare
        # delete would either fail outright or silently orphan Projects.
        if ambition.seasons.exists():
            raise ValueError("This Ambition has steered a Season, so it stays in the record.")
        if ambition.projects.exists():
            raise ValueError("This Ambition still carries Projects. It can only be deleted once it carries none.")
        ambition.delete()
        return

    if action in {"archive_ambition", "restore_ambition"}:
        ambition = _owned(Ambition, user, data.get("ambition_id"))
        if not ambition:
            raise ValueError("That Ambition could not be found.")
        if action == "archive_ambition":
            # Archiving is always possible. Setting aside the North Star of the crossing
            # under way ends that Season today, and a plotted Horizon it steers is
            # removed (nothing has happened in it yet). Both need explicit confirmation.
            open_seasons = list(ambition.seasons.filter(status__in=["active", "draft"]))
            if open_seasons and data.get("confirm") is not True:
                raise ValueError("This Ambition steers the current or next Season. Confirm to end or remove that Season and archive it.")
            for season in open_seasons:
                if season.status == "active":
                    _end_season_early(user, season, now)
                else:
                    season.delete()  # its Projects simply return to having no Season
            ambition.status = "retired"
        else:
            ambition.status = "active"
        ambition.save(update_fields=["status", "updated_at"])
        return

    if action == "end_season":
        # The one deliberate way out of a crossing before its hard end. The Season
        # keeps its record and is dated to the day it actually ended.
        season = _owned(Season, user, data.get("season_id"))
        if not season or season.status != "active":
            raise ValueError("Only the Season under way can be ended.")
        if data.get("confirm") is not True:
            raise ValueError("Confirm that this Season should end now.")
        _end_season_early(user, season, now)
        return

    if action == "save_closing_reflection":
        season = _owned(Season, user, data.get("season_id"))
        if not season or season.status != "closed":
            raise ValueError("A closing reflection belongs to a Season that has ended.")
        season.closing_reflection = _as_str(data.get("closing_reflection")).strip()[:2000]
        season.save(update_fields=["closing_reflection", "updated_at"])
        return

    if action == "begin_season":
        season = _owned(Season, user, data.get("season_id"))
        if not season or season.status != "draft":
            raise ValueError("Only the plotted Horizon can be begun.")
        if Season.objects.filter(user=user, status="active").exists():
            raise ValueError("Close the current Season formally before beginning another one.")
        today = timezone.localdate()
        if season.end_date < today:
            raise ValueError("This Horizon's hard end has already passed. Plot a new Season instead.")
        if season.start_date > today:
            # Setting sail early keeps the Season's planned length.
            season.end_date = today + (season.end_date - season.start_date)
            season.start_date = today
        season.status = "active"
        season.save(update_fields=["status", "start_date", "end_date", "updated_at"])
        _take_aboard(user, season, now)
        return

    if action == "create_season":
        ambition = _owned(Ambition, user, data.get("ambition_id"))
        if not ambition:
            raise ValueError("Choose the Ambition that will become this Season's North Star.")
        if ambition.status == "retired":
            raise ValueError("That Ambition is archived. Restore it before it steers a Season.")
        start =date_cls.fromisoformat(data["start_date"])
        end = date_cls.fromisoformat(data["end_date"])
        duration = (end - start).days + 1
        if duration < 14 or duration > 182:
            raise ValueError("A Season must last between 2 and 26 weeks.")
        status = data.get("status", "draft")
        if status == "active" and Season.objects.filter(user=user, status="active").exists():
            raise ValueError("Close the current Season formally before beginning another one.")
        if status == "draft" and Season.objects.filter(user=user, status="draft").exists():
            raise ValueError("A Horizon is already plotted. One next Season is enough.")
        sequence = (Season.objects.filter(user=user).order_by("-sequence").values_list("sequence", flat=True).first() or 0) + 1
        season = Season.objects.create(
            user=user, ambition=ambition, sequence=sequence, name=_as_str(data.get("name")),
            north_star=_as_str(data.get("north_star")), operating_bearing=_as_str(data.get("operating_bearing")),
            start_date=start, end_date=end, completion_mode=data.get("completion_mode", "fixed_term"),
            status=status if status in {"draft", "active"} else "draft",
        )
        if season.status == "active":
            _take_aboard(user, season, now)
        return

    if action == "create_project":
        ambition = _owned(Ambition, user, data.get("ambition_id")) if data.get("ambition_id") else None
        season = _owned(Season, user, data.get("season_id")) if data.get("season_id") else None
        if season:
            ambition = season.ambition
        if not ambition:
            raise ValueError("Every Project belongs to an Ambition. Choose one.")
        if ambition.status == "retired":
            raise ValueError("That Ambition is archived. Restore it before plotting Projects under it.")
        title = _as_str(data.get("title")).strip()
        if not title:
            raise ValueError("A Project needs a title.")
        project = Project.objects.create(
            user=user, ambition=ambition, season=season, title=title,
            thesis=_as_str(data.get("thesis")), finish_line=_as_str(data.get("finish_line")),
            evidence=_as_str(data.get("evidence")),
            # A plotted Project is always an Idea. On Course and To Revisit are
            # earned by a later, deliberate move, not chosen at creation.
            state="idea",
        )
        task_titles = [
            _as_str(item).strip()
            for item in (data.get("tasks") if isinstance(data.get("tasks"), list) else [])
            if _as_str(item).strip()
        ][:MAX_PROJECT_TASKS]
        if task_titles:
            ProjectTask.objects.bulk_create([
                ProjectTask(project=project, title=title[:240], sort_order=index)
                for index, title in enumerate(task_titles)
            ])
        return

    if action == "set_project_state":
        project = _owned(Project, user, data.get("project_id"))
        if not project:
            raise ValueError("Project not found.")
        state = data.get("state")
        if state not in {"idea", "on_course", "victory", "to_revisit"}:
            raise ValueError("Unknown Project state.")
        if state == "victory" and (
            not project.tasks.exists() or project.tasks.filter(completed_at__isnull=True).exists()
        ):
            raise ValueError("Complete every required Task before declaring Project Victory.")
        was_victory = project.state == "victory"
        project.state = state
        project.completed_at = now if state == "victory" else None
        update_fields = ["state", "completed_at", "updated_at"]
        # A Project that sets sail joins the crossing under way. Without this, a
        # Project plotted in the interface never belongs to any Season, so it can
        # never be chosen as a Main Focus or counted as a required outcome.
        if state == "on_course" and project.season_id is None:
            active_season = Season.objects.filter(user=user, status="active").first()
            if active_season:
                project.season = active_season
                update_fields.append("season")
        project.save(update_fields=update_fields)
        if state == "victory" and not was_victory:
            WakeEvent.objects.create(user=user, event_type="project_victory", occurred_at=now, title=project.title, project=project)
            focus = WeeklyMainFocus.objects.filter(user=user, week_start=_week_start(), project=project, completed_at__isnull=True).first()
            if focus:
                focus.completed_at = now
                focus.save(update_fields=["completed_at", "updated_at"])
                WakeEvent.objects.create(
                    user=user, event_type="main_focus_completed", occurred_at=now,
                    title=project.title, project=project,
                    metadata={"week_start": _iso(focus.week_start)},
                )
        return

    if action == "save_project_details":
        project = _owned(Project, user, data.get("project_id"))
        if not project:
            raise ValueError("That Project could not be found.")
        project.thesis = _as_str(data.get("thesis"))
        project.finish_line = _as_str(data.get("finish_line"))
        project.evidence = _as_str(data.get("evidence"))
        project.save(update_fields=["thesis", "finish_line", "evidence", "updated_at"])
        return

    if action == "save_task_details":
        task = ProjectTask.objects.filter(id=data.get("task_id"), project__user=user).first()
        if not task:
            raise ValueError("That Task could not be found.")
        title = _as_str(data.get("title")).strip()
        if title:
            task.title = title[:240]
        task.description = _as_str(data.get("description"))
        task.save(update_fields=["title", "description", "updated_at"])
        return

    if action == "create_task":
        project = _owned(Project, user, data.get("project_id"))
        title = _as_str(data.get("title")).strip()
        if not project or not title:
            raise ValueError("A Task needs a Project and title.")
        if project.tasks.count() >= MAX_PROJECT_TASKS:
            raise ValueError(f"A Project holds at most {MAX_PROJECT_TASKS} Tasks.")
        ProjectTask.objects.create(project=project, title=title[:240], description=_as_str(data.get("description")))
        return

    if action == "complete_task":
        task = ProjectTask.objects.filter(project__user=user, pk=data.get("task_id")).select_related("project").first()
        if not task:
            raise ValueError("Task not found.")
        if not DailyPlanTask.objects.filter(
            plan__user=user,
            plan__date=timezone.localdate(),
            task=task,
        ).exists():
            raise ValueError("Choose and lock this Task into Today before completing it.")
        if task.dependencies.filter(prerequisite__completed_at__isnull=True).exists():
            raise ValueError("Complete this Task's prerequisites first.")
        if task.completed_at:
            return
        task.completed_at = now
        task.save(update_fields=["completed_at", "updated_at"])
        WakeEvent.objects.create(
            user=user, event_type="task_completed", occurred_at=now,
            title=task.title, project=task.project, metadata={"task_id": str(task.id)},
        )
        _record_project_victory(user, task.project, now)
        return

    if action == "set_main_focus":
        if WeeklyMainFocus.objects.filter(user=user, week_start=_week_start()).exists():
            raise ValueError("This week's Main Focus is locked.")
        project = _owned(Project, user, data.get("project_id"))
        active_season = Season.objects.filter(user=user, status="active").first()
        if not active_season:
            raise ValueError("Begin a Season before setting a Main Focus.")
        if not project or project.state != "on_course":
            raise ValueError("Choose one On Course Project from the active Season.")
        if project.season_id is None:
            # Projects put On Course before this fix never joined a Season. Adopt
            # them into the crossing under way instead of leaving them unselectable.
            project.season = active_season
            project.save(update_fields=["season", "updated_at"])
        elif project.season_id != active_season.id:
            raise ValueError("That Project belongs to a different Season.")
        WeeklyMainFocus.objects.create(
            user=user, week_start=_week_start(), project=project,
            finish_line=project.finish_line or project.title,
        )
        return

    if action == "set_health_focus":
        if WeeklyHealthFocus.objects.filter(user=user, week_start=_week_start()).exists():
            raise ValueError("This week's Vitality is locked.")
        title = _as_str(data.get("title")).strip()
        metric = data.get("metric_type")
        if not title or metric not in dict(WeeklyHealthFocus.METRIC_CHOICES):
            raise ValueError("Give the Vitality a title and measurement pattern.")
        season = _owned(Season, user, data.get("season_id")) if data.get("season_id") else None
        WeeklyHealthFocus.objects.create(
            user=user, week_start=_week_start(), season=season, title=title, metric_type=metric,
            unit=_as_str(data.get("unit")), target_value=_decimal(data.get("target_value"), "1"),
            target_days=max(1, min(7, int(data.get("target_days") or 1))),
            scheduled_days=data.get("scheduled_days") if isinstance(data.get("scheduled_days"), list) else [],
        )
        return

    if action == "set_daily_plan":
        if DailyPlan.objects.filter(user=user, date=timezone.localdate()).exists():
            raise ValueError("Today's Tasks are already locked.")
        task_ids = data.get("task_ids")
        if not isinstance(task_ids, list) or not 1 <= len(task_ids) <= 3 or len(set(task_ids)) != len(task_ids):
            raise ValueError("Choose between one and three different Tasks.")
        tasks = list(ProjectTask.objects.filter(project__user=user, pk__in=task_ids, completed_at__isnull=True))
        if len(tasks) != len(task_ids):
            raise ValueError("One of the selected Tasks is unavailable or already complete.")
        focus = WeeklyMainFocus.objects.filter(user=user, week_start=_week_start()).first()
        if focus and not focus.completed_at and not any(task.project_id == focus.project_id for task in tasks):
            raise ValueError("Include at least one Task from this week's Main Focus Project.")
        by_id = {str(task.id): task for task in tasks}
        plan = DailyPlan.objects.create(user=user, date=timezone.localdate(), locked_at=now)
        DailyPlanTask.objects.bulk_create([
            DailyPlanTask(plan=plan, task=by_id[task_id], position=position)
            for position, task_id in enumerate(task_ids)
        ])
        return

    if action == "log_health":
        focus = WeeklyHealthFocus.objects.filter(user=user, week_start=_week_start()).first()
        if not focus:
            raise ValueError("Create this week's Vitality first.")
        today = timezone.localdate()
        entry_date = date_cls.fromisoformat(data.get("date") or _iso(today))
        # Vitality is evidence of a day lived, so it may only be recorded on that
        # day. A same-day mistake can be corrected or cleared; once the day is
        # gone the record stands.
        if entry_date != today:
            raise ValueError("Vitality can only be logged on the day it happens.")
        if not focus.week_start <= entry_date <= focus.week_start + timedelta(days=6):
            raise ValueError("Vitality evidence belongs to the week it was committed to.")
        value = _decimal(data.get("value"))
        if value:
            HealthEntry.objects.update_or_create(
                focus=focus, date=entry_date,
                defaults={"value": value, "note": _as_str(data.get("note"))},
            )
        else:
            # clearing the day is the same-day undo
            HealthEntry.objects.filter(focus=focus, date=entry_date).delete()
        WakeEvent.objects.filter(
            user=user, event_type="health_logged", metadata__date=_iso(entry_date),
        ).delete()
        if value:
            WakeEvent.objects.create(
                user=user, event_type="health_logged", occurred_at=now, title=focus.title,
                metadata={"value": str(value), "unit": focus.unit, "date": _iso(entry_date)},
            )
        focus.refresh_from_db()
        met = _health_completed(focus)
        if met and not focus.completed_at:
            focus.completed_at = now
            focus.save(update_fields=["completed_at", "updated_at"])
            WakeEvent.objects.create(
                user=user, event_type="health_focus_completed", occurred_at=now, title=focus.title,
                metadata={"week_start": _iso(focus.week_start), "season_id": str(focus.season_id) if focus.season_id else None},
            )
        elif not met and focus.completed_at:
            # a correction dropped the week back below its target
            focus.completed_at = None
            focus.save(update_fields=["completed_at", "updated_at"])
            WakeEvent.objects.filter(
                user=user, event_type="health_focus_completed",
                metadata__week_start=_iso(focus.week_start),
            ).delete()
        return

    if action == "start_watch":
        if FocusWatch.objects.filter(user=user, status="underway").exists():
            raise ValueError("A Focus Watch is already underway.")
        task = None
        if data.get("task_id"):
            task = ProjectTask.objects.filter(project__user=user, pk=data["task_id"]).first()
        FocusWatch.objects.create(user=user, task=task, started_at=now, planned_minutes=50, status="underway")
        return

    if action == "end_watch":
        watch = FocusWatch.objects.filter(user=user, status="underway").order_by("-started_at").first()
        if not watch:
            raise ValueError("No Focus Watch is underway.")
        watch.ended_at = now
        watch.status = "completed" if now >= watch.started_at + timedelta(minutes=50) else "ended_early"
        watch.save(update_fields=["ended_at", "status"])
        if watch.status == "completed":
            WakeEvent.objects.create(
                user=user, event_type="watch_completed", occurred_at=now,
                title="50-minute Focus Watch", project=watch.task.project if watch.task_id else None,
            )
        return

    raise ValueError("Unknown LifeCompass action.")


@csrf_protect
@require_http_methods(["GET", "POST"])
def v2_data(request):
    if request.method == "GET":
        if not request.user.is_authenticated:
            return JsonResponse({"data": _demo_state()})
        return JsonResponse({"data": _serialize_v2(request.user)})

    if not request.user.is_authenticated:
        return JsonResponse({"error": "Sign in to save private LifeCompass data."}, status=401)
    if len(request.body) > MAX_PAYLOAD_BYTES:
        return JsonResponse({"error": "Payload too large."}, status=413)
    try:
        payload = json.loads(request.body)
        action = payload.get("action")
        data = payload.get("data") or {}
        if not isinstance(data, dict):
            raise ValueError("Expected an action data object.")
        _apply_v2_action(request.user, action, data)
    except (json.JSONDecodeError, KeyError, TypeError, ValueError) as exc:
        return JsonResponse({"error": str(exc) or "Invalid request."}, status=400)
    return JsonResponse({"status": "ok", "data": _serialize_v2(request.user)})
