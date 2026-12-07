import uuid

from django.conf import settings
from django.db import models
from simple_history.models import HistoricalRecords


class Strategy(models.Model):
    """One row per user holding the whole Strategy document. Sub-sections
    stay as JSON columns rather than becoming their own tables since they're
    authored and read together as one document, not queried independently.
    `history` gives a full row-level changelog going forward.
    """
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='life_compass_strategy')
    title = models.TextField(blank=True)
    principle = models.TextField(blank=True)
    north_star = models.TextField(blank=True)
    current_season = models.TextField(blank=True)
    career_compass = models.JSONField(default=dict, blank=True)
    season = models.JSONField(default=dict, blank=True)
    rules = models.JSONField(default=list, blank=True)
    career_story = models.JSONField(default=dict, blank=True)
    long_term_direction = models.JSONField(default=list, blank=True)
    updated_at = models.DateTimeField(auto_now=True)
    history = HistoricalRecords()

    def __str__(self):
        return f"Strategy for {self.user}"


class KanbanCard(models.Model):
    """A project/task card. Also stands in for the frontend's separate
    'archived' list (`archived_at`/`archived_from_column`) since an archived
    item is structurally the same card, not a different kind of record.
    """
    COLUMN_CHOICES = [
        ('Ideas', 'Ideas'),
        ('This Week', 'This Week'),
        ('Complete', 'Complete'),
        ('Parking Lot', 'Parking Lot'),
    ]

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='kanban_cards')
    client_id = models.CharField(max_length=64)
    title = models.TextField(blank=True)
    date = models.CharField(max_length=32, blank=True)
    description = models.TextField(blank=True)
    priority = models.CharField(max_length=16, blank=True)
    subtasks = models.JSONField(default=list, blank=True)
    column = models.CharField(max_length=16, choices=COLUMN_CHOICES, default='Ideas')
    created_at = models.DateTimeField(null=True, blank=True)
    updated_at = models.DateTimeField(null=True, blank=True)
    entered_this_week_at = models.DateTimeField(null=True, blank=True)
    archived_at = models.DateTimeField(null=True, blank=True)
    archived_from_column = models.CharField(max_length=16, blank=True)
    history = HistoricalRecords()

    class Meta:
        unique_together = [('user', 'client_id')]

    def __str__(self):
        return f"{self.title} ({self.column})"


class WeeklyFocus(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='weekly_focuses')
    week_key = models.CharField(max_length=16)
    main = models.TextField(blank=True)
    secondary = models.TextField(blank=True)
    health = models.TextField(blank=True)
    history = HistoricalRecords()

    class Meta:
        unique_together = [('user', 'week_key')]

    def __str__(self):
        return f"{self.user} — {self.week_key}"


class CalendarMark(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='calendar_marks')
    date = models.DateField()
    history = HistoricalRecords()

    class Meta:
        unique_together = [('user', 'date')]

    def __str__(self):
        return f"{self.user} — {self.date}"


class DailyTask(models.Model):
    """No stable frontend id for these — the sync view replaces the full
    set for (user, date) on each push rather than diffing, so no history."""
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='daily_tasks')
    date = models.DateField()
    text = models.TextField(blank=True)
    done = models.BooleanField(default=False)
    project = models.ForeignKey(KanbanCard, on_delete=models.SET_NULL, null=True, blank=True, related_name='daily_task_refs')
    subtask_client_id = models.CharField(max_length=64, blank=True)

    def __str__(self):
        return f"{self.user} — {self.date} — {self.text}"


class DoneLedgerEntry(models.Model):
    """Append-only completion log. The frontend already dedupes before
    pushing, so the sync view inserts anything not already present rather
    than replacing the set — the rows themselves are the history."""
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='done_ledger_entries')
    text = models.TextField()
    source = models.CharField(max_length=100, blank=True)
    date = models.DateTimeField()
    project = models.ForeignKey(KanbanCard, on_delete=models.SET_NULL, null=True, blank=True, related_name='done_ledger_entries')

    def __str__(self):
        return f"{self.user} — {self.text}"


class LifeCompassMeta(models.Model):
    """Catch-all for the two minor UI/counter keys (editMode, pomodoro
    counts) that aren't worth normalizing into their own tables."""
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='life_compass_meta')
    settings_data = models.JSONField(default=dict, blank=True)
    stats = models.JSONField(default=dict, blank=True)

    def __str__(self):
        return f"Life Compass meta for {self.user}"


# ---------------------------------------------------------------------------
# LifeCompass v2
#
# These models intentionally live beside the legacy Strategy/Kanban schema.
# The old records remain a recoverable archive while the new product model is
# proven. Nothing below reads from or deletes the legacy tables.


class CompassProfile(models.Model):
    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="life_compass_profile_v2",
    )
    purpose = models.TextField(blank=True)
    principles = models.JSONField(default=list, blank=True)
    appearance = models.CharField(max_length=12, default="auto")
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"LifeCompass profile for {self.user}"


class Ambition(models.Model):
    STATUS_CHOICES = [
        ("active", "Active"),
        ("retired", "Retired"),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="life_compass_ambitions",
    )
    title = models.CharField(max_length=180)
    description = models.TextField(blank=True)
    status = models.CharField(max_length=12, choices=STATUS_CHOICES, default="active")
    sort_order = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["sort_order", "created_at"]

    def __str__(self):
        return self.title


class Season(models.Model):
    STATUS_CHOICES = [
        ("draft", "Draft"),
        ("active", "Active"),
        ("closed", "Closed"),
    ]
    COMPLETION_CHOICES = [
        ("fixed_term", "Fixed term"),
        ("projects_complete", "Projects complete"),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="life_compass_seasons",
    )
    ambition = models.ForeignKey(
        Ambition,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="seasons",
    )
    sequence = models.PositiveIntegerField(default=1)
    name = models.CharField(max_length=180, blank=True)
    north_star = models.TextField()
    operating_bearing = models.TextField(blank=True)
    start_date = models.DateField()
    end_date = models.DateField()
    completion_mode = models.CharField(
        max_length=24,
        choices=COMPLETION_CHOICES,
        default="fixed_term",
    )
    status = models.CharField(max_length=12, choices=STATUS_CHOICES, default="draft")
    closing_reflection = models.TextField(blank=True)
    completion_evidence = models.JSONField(default=list, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["start_date", "sequence"]
        constraints = [
            models.UniqueConstraint(
                fields=["user"],
                condition=models.Q(status="active"),
                name="one_active_life_compass_season_per_user",
            )
        ]

    def __str__(self):
        return self.name or f"Season {self.sequence}"


class Project(models.Model):
    STATE_CHOICES = [
        ("idea", "Ideas"),
        ("on_course", "On Course"),
        ("victory", "Victories"),
        ("to_revisit", "To Revisit"),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="life_compass_projects_v2",
    )
    ambition = models.ForeignKey(
        Ambition,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="projects",
    )
    season = models.ForeignKey(
        Season,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="projects",
    )
    title = models.CharField(max_length=220)
    thesis = models.TextField(blank=True)
    finish_line = models.TextField(blank=True)
    evidence = models.TextField(blank=True)
    state = models.CharField(max_length=20, choices=STATE_CHOICES, default="idea")
    sort_order = models.PositiveIntegerField(default=0)
    completed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["sort_order", "created_at"]

    def __str__(self):
        return self.title


class SeasonPassage(models.Model):
    """One Project's time in one Season.

    A Project carries a single live Season, but over its life it can sail in
    several: left unfinished by one, it is brought aboard the next. Each
    passage keeps how it ended there, with the Tasks crossed at that point, so
    the next Season can say plainly that the Project came to it unfinished.
    """

    OUTCOME_CHOICES = [
        ("", "Under way"),
        ("victory", "Victory"),
        ("unfinished", "Unfinished when the Season ended"),
        ("left", "Left the Season before it ended"),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="passages")
    season = models.ForeignKey(Season, on_delete=models.CASCADE, related_name="passages")
    joined_at = models.DateTimeField()
    closed_at = models.DateTimeField(null=True, blank=True)
    outcome = models.CharField(max_length=12, choices=OUTCOME_CHOICES, blank=True)
    tasks_done = models.PositiveSmallIntegerField(null=True, blank=True)
    tasks_total = models.PositiveSmallIntegerField(null=True, blank=True)

    class Meta:
        ordering = ["joined_at"]
        constraints = [
            models.UniqueConstraint(fields=["project", "season"], name="one_life_compass_passage_per_season"),
        ]

    def __str__(self):
        return f"{self.project} in {self.season}"


class ProjectTask(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="tasks")
    title = models.CharField(max_length=240)
    description = models.TextField(blank=True)
    sort_order = models.PositiveIntegerField(default=0)
    completed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["sort_order", "created_at"]

    @property
    def done(self):
        return self.completed_at is not None

    def __str__(self):
        return self.title


class TaskDependency(models.Model):
    task = models.ForeignKey(ProjectTask, on_delete=models.CASCADE, related_name="dependencies")
    prerequisite = models.ForeignKey(
        ProjectTask,
        on_delete=models.CASCADE,
        related_name="unlocks",
    )

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["task", "prerequisite"],
                name="unique_life_compass_task_dependency",
            ),
            models.CheckConstraint(
                condition=~models.Q(task=models.F("prerequisite")),
                name="life_compass_task_not_own_dependency",
            ),
        ]


class WeeklyMainFocus(models.Model):
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="life_compass_weekly_main_focuses",
    )
    # The Season the week was set in. A Project can later sail on into the next
    # Season, so reading the week through project.season would move it there too.
    season = models.ForeignKey(
        Season,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="main_focuses",
    )
    week_start = models.DateField()
    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="weekly_focuses")
    finish_line = models.TextField()
    completed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["user", "week_start"],
                name="one_life_compass_main_focus_per_week",
            )
        ]


class WeeklyHealthFocus(models.Model):
    METRIC_CHOICES = [
        ("weekly_total", "Weekly total"),
        ("days", "Number of days"),
        ("daily_threshold", "Daily threshold"),
        ("every_scheduled_day", "Every scheduled day"),
        ("single", "Single achievement"),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="life_compass_health_focuses",
    )
    season = models.ForeignKey(
        Season,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="health_focuses",
    )
    week_start = models.DateField()
    title = models.CharField(max_length=220)
    metric_type = models.CharField(max_length=24, choices=METRIC_CHOICES)
    unit = models.CharField(max_length=40, blank=True)
    target_value = models.DecimalField(max_digits=10, decimal_places=2, default=1)
    target_days = models.PositiveSmallIntegerField(default=1)
    scheduled_days = models.JSONField(default=list, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["user", "week_start"],
                name="one_life_compass_health_focus_per_week",
            )
        ]


class HealthEntry(models.Model):
    focus = models.ForeignKey(WeeklyHealthFocus, on_delete=models.CASCADE, related_name="entries")
    date = models.DateField()
    value = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    note = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["focus", "date"],
                name="one_life_compass_health_entry_per_day",
            )
        ]


class FocusWatch(models.Model):
    STATUS_CHOICES = [
        ("underway", "Underway"),
        ("completed", "Completed"),
        ("ended_early", "Ended early"),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="life_compass_focus_watches",
    )
    task = models.ForeignKey(
        ProjectTask,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="focus_watches",
    )
    started_at = models.DateTimeField()
    ended_at = models.DateTimeField(null=True, blank=True)
    planned_minutes = models.PositiveSmallIntegerField(default=50)
    status = models.CharField(max_length=16, choices=STATUS_CHOICES, default="underway")

    def __str__(self):
        return f"{self.user} — {self.started_at} — {self.status}"


class DailyPlan(models.Model):
    """The one locked set of Tasks chosen at the beginning of a day."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="life_compass_daily_plans",
    )
    date = models.DateField()
    locked_at = models.DateTimeField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["user", "date"],
                name="one_life_compass_daily_plan_per_day",
            )
        ]

    def __str__(self):
        return f"{self.user} — {self.date}"


class DailyPlanTask(models.Model):
    plan = models.ForeignKey(DailyPlan, on_delete=models.CASCADE, related_name="items")
    task = models.ForeignKey(ProjectTask, on_delete=models.PROTECT, related_name="daily_plan_items")
    position = models.PositiveSmallIntegerField()

    class Meta:
        ordering = ["position"]
        constraints = [
            models.UniqueConstraint(
                fields=["plan", "position"],
                name="one_life_compass_task_per_daily_position",
            ),
            models.UniqueConstraint(
                fields=["plan", "task"],
                name="unique_life_compass_task_in_daily_plan",
            ),
        ]


class WakeEvent(models.Model):
    EVENT_CHOICES = [
        ("task_completed", "Task completed"),
        ("project_victory", "Project victory"),
        ("health_logged", "Health logged"),
        ("health_focus_completed", "Health focus completed"),
        ("main_focus_completed", "Main focus completed"),
        ("watch_completed", "Focus Watch completed"),
        ("season_closed", "Season closed"),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="life_compass_wake_events",
    )
    event_type = models.CharField(max_length=28, choices=EVENT_CHOICES)
    occurred_at = models.DateTimeField()
    title = models.CharField(max_length=240)
    project = models.ForeignKey(
        Project,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="wake_events",
    )
    metadata = models.JSONField(default=dict, blank=True)

    class Meta:
        ordering = ["-occurred_at"]

    def __str__(self):
        return f"{self.event_type}: {self.title}"
