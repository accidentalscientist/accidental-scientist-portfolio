from datetime import timedelta

import django.db.models.deletion
from django.db import migrations, models


def attribute_past_weeks(apps, schema_editor):
    """Give every Main Focus week the Season whose dates held it.

    Until now a week was read through its Project's current Season, so a week
    set in Season 1 moved to Season 2 when its Project carried forward. The
    dates are the honest record; the Project's Season is only the fallback for
    a week that falls between Seasons.
    """
    WeeklyMainFocus = apps.get_model("life_compass", "WeeklyMainFocus")
    Season = apps.get_model("life_compass", "Season")
    for focus in WeeklyMainFocus.objects.filter(season__isnull=True).select_related("project"):
        held = Season.objects.filter(user_id=focus.user_id).exclude(status="draft")
        # the Season under way on the Monday, else one that began later that week
        season = (
            held.filter(start_date__lte=focus.week_start, end_date__gte=focus.week_start).first()
            or held.filter(
                start_date__gt=focus.week_start,
                start_date__lte=focus.week_start + timedelta(days=6),
            ).order_by("start_date").first()
        )
        focus.season_id = season.id if season else focus.project.season_id
        if focus.season_id:
            focus.save(update_fields=["season"])


class Migration(migrations.Migration):

    dependencies = [
        ("life_compass", "0007_remove_weeklyhealthfocus_revision_note_and_more"),
    ]

    operations = [
        migrations.AddField(
            model_name="weeklymainfocus",
            name="season",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name="main_focuses",
                to="life_compass.season",
            ),
        ),
        migrations.RunPython(attribute_past_weeks, migrations.RunPython.noop),
    ]
