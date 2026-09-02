"""Rebuild a rich, testable LifeCompass v2 dataset for one user.

    python manage.py seed_life_compass --user you@example.com --reset

`--reset` clears that user's v2 rows first (Ambitions, Seasons, Projects,
Tasks, weekly focuses, health entries, daily plans, focus watches, wake
events). The legacy Strategy/Kanban tables are never touched.

The dataset mirrors the public demo but as real ORM rows: one active
Season ("Green Energy Career Transition"), a Main Focus Project with three
Tasks already done and three still open, today's plan locked onto the open
Tasks so hold-to-complete can be exercised, four prior weeks of completed
weekly commitments, and a Wake history that fills the chain and the
month bars.
"""

from datetime import date, datetime, time, timedelta

from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from life_compass.models import (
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


def _monday(value):
    return value - timedelta(days=value.weekday())


def _dt(day, hour=9, minute=0):
    return timezone.make_aware(datetime.combine(day, time(hour, minute)))


class Command(BaseCommand):
    help = "Rebuild a rich, testable LifeCompass v2 dataset for one user."

    def add_arguments(self, parser):
        parser.add_argument("--user", required=True, help="username or email of the account to seed")
        parser.add_argument("--reset", action="store_true", help="delete the user's existing v2 rows first")

    @transaction.atomic
    def handle(self, *args, **options):
        User = get_user_model()
        ident = options["user"]
        user = (
            User.objects.filter(username=ident).first()
            or User.objects.filter(email__iexact=ident).first()
        )
        if not user:
            raise CommandError(f"No user matches {ident!r} (tried username and email).")

        if options["reset"]:
            WakeEvent.objects.filter(user=user).delete()
            DailyPlan.objects.filter(user=user).delete()
            FocusWatch.objects.filter(user=user).delete()
            WeeklyHealthFocus.objects.filter(user=user).delete()
            WeeklyMainFocus.objects.filter(user=user).delete()
            ProjectTask.objects.filter(project__user=user).delete()
            Project.objects.filter(user=user).delete()
            Season.objects.filter(user=user).delete()
            Ambition.objects.filter(user=user).delete()
            self.stdout.write(self.style.WARNING("Cleared existing v2 rows."))

        today = timezone.localdate()
        monday = _monday(today)
        season_start = monday - timedelta(weeks=4)
        season_end = season_start + timedelta(weeks=15) - timedelta(days=1)

        # ---- Profile -----------------------------------------------------
        CompassProfile.objects.update_or_create(
            user=user,
            defaults={
                "purpose": "Build a useful life through finished work, durable relationships and sustained curiosity.",
                "principles": [
                    "Useful over impressive | Ship the clear version before the clever one; a small finished thing beats a grand abandoned one; let the work be judged, not the intention.",
                    "Consistency before intensity | Show up on ordinary days, not only heroic ones; keep the daily ask small enough to repeat; trust that steady effort compounds.",
                    "Finish what earns its place | Close what is open before starting what is new; retire a commitment deliberately when it stops earning attention.",
                ],
                "appearance": "auto",
            },
        )

        # ---- Ambitions --------------------------------------------------
        amb_energy = Ambition.objects.create(user=user, title="Green Energy Career Transition", sort_order=0,
            description="Move from generalist analysis into a credible, well-paid role in electricity-market and energy-transition work.")
        amb_piano = Ambition.objects.create(user=user, title="Piano", sort_order=1,
            description="Play with real musicality — sight-read comfortably and hold a small repertoire from memory.")
        amb_lang = Ambition.objects.create(user=user, title="Language and Culture", sort_order=2,
            description="Develop French to genuinely conversational through sustained, practical use.")
        amb_vitality = Ambition.objects.create(user=user, title="Vitality and Connection", sort_order=3,
            description="Keep the physical and social condition that lets the rest of the work happen.")

        # ---- Seasons --------------------------------------------------
        season_one = Season.objects.create(user=user, ambition=amb_energy, sequence=1, name="Foundations",
            north_star="Establish a dependable weekly analysis practice.",
            operating_bearing="Frequency over intensity | Four short sessions beat one long one; protect the cadence before the ambition.",
            start_date=season_start - timedelta(weeks=26), end_date=season_start - timedelta(weeks=15, days=1),
            completion_mode="fixed_term", status="closed",
            closing_reflection="A smaller weekly promise made the practice survive a busy month.",
            completion_evidence=["11 active weeks", "Two short written analyses"])
        season_two = Season.objects.create(user=user, ambition=amb_energy, sequence=2, name="Public Work",
            north_star="Turn private study into work other people can read.",
            operating_bearing="Useful over impressive | Publish the plain version.\nWorking and public beats perfect and private | A rough note shipped teaches more than a polished draft withheld.",
            start_date=season_start - timedelta(weeks=14), end_date=season_start - timedelta(days=1),
            completion_mode="projects_complete", status="closed",
            closing_reflection="Finished pieces created sharper questions than more preparation would have.",
            completion_evidence=["Two Project Victories", "28 Needle Days"])
        season_now = Season.objects.create(user=user, ambition=amb_energy, sequence=3, name="Demonstrable Competence",
            north_star="Become demonstrably competitive for energy-market analyst roles through a body of published, technically credible work.",
            operating_bearing="Publish something every week | However small; momentum is the point.\nProtect one deep block a day | Fifty uninterrupted minutes before any reactive work.\nLet the reader set the scope | Cut anything a first-time reader would not need.",
            start_date=season_start, end_date=season_end, completion_mode="fixed_term", status="active")
        Season.objects.create(user=user, ambition=amb_lang, sequence=4, name="Speaking Intensive",
            north_star="Complete a four-week French speaking intensive without falling back on translation.",
            operating_bearing="Speak before translating | Accept the clumsy sentence.",
            start_date=season_end + timedelta(days=8), end_date=season_end + timedelta(weeks=5),
            completion_mode="fixed_term", status="draft")

        # ---- Projects + Tasks ---------------------------------------
        def project(ambition, season, title, state, thesis="", finish_line="", evidence="", completed_days_ago=None, order=0):
            return Project.objects.create(
                user=user, ambition=ambition, season=season, title=title, state=state,
                thesis=thesis, finish_line=finish_line, evidence=evidence, sort_order=order,
                completed_at=(timezone.now() - timedelta(days=completed_days_ago)) if completed_days_ago else None,
            )

        def tasks(proj, rows):
            """rows: list of (title, done) where done is None or days-ago int."""
            made = []
            for i, (title, done) in enumerate(rows):
                made.append(ProjectTask.objects.create(
                    project=proj, title=title, sort_order=i,
                    completed_at=(timezone.now() - timedelta(days=done)) if done is not None else None,
                ))
            return made

        p_nem = project(amb_energy, season_now, "NEM Curtailment Note", "on_course", order=0,
            thesis="A concrete, well-sourced explainer proves judgment better than another private course.",
            finish_line="Publish a complete, technically credible illustrated explainer.",
            evidence="Public URL and reader feedback.")
        nem_tasks = tasks(p_nem, [
            ("Define the central curtailment question", 12),
            ("Assemble and validate the NEM data", 4),
            ("Chart curtailment by region", 1),
            ("Draft the explanatory narrative", None),
            ("Design the final figures", None),
            ("Publish and gather reader feedback", None),
        ])
        open_nem = [t for t in nem_tasks if not t.completed_at]

        p_portfolio = project(amb_energy, season_now, "Energy Portfolio Site", "victory", order=1,
            thesis="One place that collects the work makes it legible to a hiring manager.",
            finish_line="Ship a live portfolio site with three pieces.", evidence="Live URL.",
            completed_days_ago=19)
        tasks(p_portfolio, [("Choose the stack", 30), ("Draft the three case studies", 25),
                            ("Design and build the pages", 22), ("Deploy and share", 19)])

        p_models = project(amb_energy, season_now, "Understand the Market Models", "victory", order=2,
            thesis="I cannot credibly analyse dispatch outcomes without the model in my head.",
            finish_line="Explain unit commitment and dispatch from memory.", evidence="Written explainer.",
            completed_days_ago=9)
        tasks(p_models, [("Work through the dispatch formulation", 16), ("Reproduce a toy example", 13),
                         ("Write the plain-language explainer", 11), ("Get it checked by a practitioner", 9)])

        p_convos = project(amb_energy, season_now, "Industry Conversations", "on_course", order=3,
            thesis="Real conversations reveal which problems actually matter to employers.",
            finish_line="Hold and record four practitioner conversations.", evidence="Conversation notes.")
        tasks(p_convos, [("Draft five useful questions", None), ("List twelve people to approach", None),
                         ("Send the first four invitations", None), ("Hold and write up the first two", None)])

        p_cv = project(amb_energy, season_now, "Targeted CV and Career Narrative", "on_course", order=4,
            thesis="A specific story beats a general one at every stage of a search.",
            finish_line="Approve a one-page CV and a spoken 90-second story.", evidence="Final PDF.")
        tasks(p_cv, [("Draft the narrative", None), ("Cut the CV to one page", None), ("Rehearse the spoken version", None)])

        project(amb_piano, None, "Sight-reading habit", "idea", order=5,
            thesis="Ten minutes of new material a day is what actually moves sight-reading.")
        project(amb_energy, None, "Newsletter experiment", "to_revisit", order=6,
            thesis="Might be worth doing after the note lands — not now.")

        # ---- Weekly commitments (this week + 4 prior) --------------
        wk = [monday - timedelta(weeks=n) for n in range(4, -1, -1)]  # oldest -> current
        health_defaults = dict(metric_type="days", unit="days", target_value=1, target_days=5, scheduled_days=[])
        main_projects = [p_portfolio, p_models, p_nem, p_nem, p_nem]
        for i, w in enumerate(wk):
            is_current = w == monday
            done_main = None if is_current else _dt(w + timedelta(days=4), 16)
            WeeklyMainFocus.objects.create(
                user=user, week_start=w, project=main_projects[i],
                finish_line=main_projects[i].finish_line or main_projects[i].title,
                completed_at=done_main,
            )
            hf = WeeklyHealthFocus.objects.create(
                user=user, week_start=w, season=season_now, title="Reach 8,000 steps on five days",
                completed_at=(None if is_current else _dt(w + timedelta(days=6), 19)), **health_defaults,
            )
            entry_days = 2 if is_current else 5
            for d in range(entry_days):
                HealthEntry.objects.create(focus=hf, date=w + timedelta(days=d), value=8200 + 400 * d, note="Walk")

        # ---- Today's locked plan (the open NEM tasks) --------------
        plan = DailyPlan.objects.create(user=user, date=today, locked_at=_dt(today, 9, 19))
        for pos, t in enumerate(open_nem):
            DailyPlanTask.objects.create(plan=plan, task=t, position=pos)

        # ---- Wake history ----------------------------------------
        events = []

        def wake(kind, when, title, proj=None, meta=None):
            events.append(WakeEvent(user=user, event_type=kind, occurred_at=when, title=title,
                                    project=proj, metadata=meta or {}))

        # scatter task completions across the season so the chain and month bars fill
        for n in range(1, 40):
            day = today - timedelta(days=n)
            if day.weekday() in (5, 6) and n % 3:  # thin out weekends
                continue
            if n % 4 == 0:
                continue
            proj = p_nem if n % 2 else (p_models if n < 14 else p_portfolio)
            wake("task_completed", _dt(day, 10, 0), "Meaningful Project Task completed", proj,
                 {"task_id": ""})
        for t in nem_tasks:
            if t.completed_at:
                wake("task_completed", t.completed_at, t.title, p_nem, {"task_id": str(t.id)})
        wake("project_victory", p_portfolio.completed_at, p_portfolio.title, p_portfolio)
        wake("project_victory", p_models.completed_at, p_models.title, p_models)
        wake("main_focus_completed", _dt(wk[0] + timedelta(days=4), 16), p_portfolio.title, p_portfolio,
             {"week_start": wk[0].isoformat()})
        wake("main_focus_completed", _dt(wk[1] + timedelta(days=4), 16), p_models.title, p_models,
             {"week_start": wk[1].isoformat()})

        # The two closed Seasons need their own record, or every cross-Season
        # measure (marked-day rate, the comparison panel, the Map chart) reads
        # zero for them. Season 1 runs thinner than Season 2 on purpose, so the
        # record shows a practice that improved.
        for prior, keep in ((season_one, 3), (season_two, 5)):
            day = prior.start_date
            n = 0
            while day <= min(prior.end_date, today - timedelta(days=1)):
                n += 1
                if n % 7 < keep and not (day.weekday() == 6 and n % 2):
                    wake("task_completed", _dt(day, 11, 0),
                         "Project Task completed", None, {"task_id": ""})
                if day.weekday() == 0 and n % 14 < 7:
                    wake("watch_completed", _dt(day, 8, 30), "50-minute Focus Watch", None,
                         {"minutes": 50})
                day += timedelta(days=1)

        WakeEvent.objects.bulk_create(events)

        self.stdout.write(self.style.SUCCESS(
            f"Seeded LifeCompass for {user} — active Season '{season_now.name}', "
            f"Main Focus '{p_nem.title}' with {len(open_nem)} open Tasks locked into today's plan."
        ))
