import json
from datetime import timedelta
from pathlib import Path

from django.conf import settings
from django.contrib.auth.models import User
from django.test import TestCase, override_settings
from django.urls import reverse
from django.utils import timezone

from .models import (
    Ambition,
    CalendarMark,
    DailyPlan,
    DailyPlanTask,
    FocusWatch,
    KanbanCard,
    Project,
    ProjectTask,
    Season,
    Strategy,
    WakeEvent,
    WeeklyFocus,
    WeeklyHealthFocus,
    WeeklyMainFocus,
)


@override_settings(ALLOWED_HOSTS=['testserver'])
class LifeCompassPageTests(TestCase):
    def test_pages_ok(self):
        self.assertEqual(self.client.get(reverse('life_compass:home')).status_code, 200)
        self.assertEqual(self.client.get(reverse('life_compass:strategy')).status_code, 301)
        self.assertEqual(self.client.get(reverse('life_compass:strategy'))['Location'], '/life-compass/#map')
        self.assertEqual(self.client.get(reverse('life_compass:execution')).status_code, 301)
        self.assertEqual(self.client.get(reverse('life_compass:execution'))['Location'], '/life-compass/')

    def test_anonymous_page_has_no_data_authenticated_true(self):
        response = self.client.get(reverse('life_compass:home'))
        self.assertContains(response, 'data-authenticated="false"')

    def test_v2_navigation_and_streamlined_map_are_present(self):
        response = self.client.get(reverse('life_compass:home'))
        self.assertContains(response, 'data-view-button="today"')
        self.assertContains(response, 'data-view-button="projects"')
        self.assertContains(response, 'data-view-button="season"')
        self.assertContains(response, 'data-view-button="map"')
        self.assertContains(response, 'data-map-view-button="overview"')
        self.assertContains(response, 'data-map-view-button="ambitions"')
        self.assertContains(response, 'data-map-view-button="seasons"')
        self.assertNotContains(response, 'data-map-view-button="logbook"')

    def test_public_page_explains_demo_privacy_boundary(self):
        response = self.client.get(reverse('life_compass:home'))
        self.assertContains(response, 'A sample voyage to explore freely')
        self.assertContains(response, 'never reach a real account')

    def test_watch_copy_has_no_pause_or_resume_control(self):
        response = self.client.get(reverse('life_compass:home'))
        self.assertContains(response, 'No pause, no resume')
        self.assertNotContains(response, '>Pause<')
        self.assertNotContains(response, '>Resume<')

    def test_readable_v2_assets_are_loaded(self):
        response = self.client.get(reverse('life_compass:home'))
        self.assertContains(response, '/static/life_compass/v2.js')
        self.assertContains(response, '/static/life_compass/v2.css')


@override_settings(ALLOWED_HOSTS=['testserver'])
class LifeCompassV2Tests(TestCase):
    def setUp(self):
        self.user_a = User.objects.create_user('v2_user_a', password='pw12345a')
        self.user_b = User.objects.create_user('v2_user_b', password='pw12345b')
        self.url = reverse('life_compass:v2_data')

    def post_action(self, action, data=None):
        return self.client.post(
            self.url,
            data=json.dumps({'action': action, 'data': data or {}}),
            content_type='application/json',
        )

    def test_anonymous_get_returns_generic_demo_without_querying_user_rows(self):
        Ambition.objects.create(user=self.user_a, title='PRIVATE AMBITION')
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200)
        data = response.json()['data']
        self.assertEqual(data['mode'], 'demo')
        self.assertNotIn('PRIVATE AMBITION', json.dumps(data))
        self.assertTrue(data['ambitions'])

    def test_anonymous_cannot_write_v2_data(self):
        response = self.post_action('create_ambition', {'title': 'Must not save'})
        self.assertEqual(response.status_code, 401)
        self.assertFalse(Ambition.objects.filter(title='Must not save').exists())

    def test_private_get_is_empty_and_does_not_fall_back_to_demo(self):
        self.client.login(username='v2_user_a', password='pw12345a')
        data = self.client.get(self.url).json()['data']
        self.assertEqual(data['mode'], 'private')
        self.assertEqual(data['ambitions'], [])
        self.assertEqual(data['projects'], [])

    def test_private_ambitions_are_isolated_by_user(self):
        self.client.login(username='v2_user_a', password='pw12345a')
        response = self.post_action('create_ambition', {'title': 'User A direction'})
        self.assertEqual(response.status_code, 200)
        self.client.logout()
        self.client.login(username='v2_user_b', password='pw12345b')
        data = self.client.get(self.url).json()['data']
        self.assertNotIn('User A direction', json.dumps(data))

    def test_delete_ambition_requires_the_exact_name(self):
        ambition = Ambition.objects.create(user=self.user_a, title='Duplicate direction')
        self.client.login(username='v2_user_a', password='pw12345a')
        for attempt in ('', 'duplicate direction', 'Duplicate'):
            response = self.post_action('delete_ambition', {'ambition_id': str(ambition.id), 'confirm_title': attempt})
            self.assertNotEqual(response.status_code, 200)
            self.assertTrue(Ambition.objects.filter(pk=ambition.pk).exists())
        response = self.post_action('delete_ambition', {'ambition_id': str(ambition.id), 'confirm_title': 'Duplicate direction'})
        self.assertEqual(response.status_code, 200)
        self.assertFalse(Ambition.objects.filter(pk=ambition.pk).exists())

    def test_delete_ambition_is_refused_while_anything_depends_on_it(self):
        from datetime import date
        from life_compass.models import Season
        with_project = Ambition.objects.create(user=self.user_a, title='Has a project')
        Project.objects.create(user=self.user_a, ambition=with_project, title='Attached')
        with_season = Ambition.objects.create(user=self.user_a, title='Has a season')
        Season.objects.create(
            user=self.user_a, ambition=with_season, sequence=1, north_star='A finite crossing',
            start_date=date(2026, 1, 5), end_date=date(2026, 3, 29), status='closed',
        )
        self.client.login(username='v2_user_a', password='pw12345a')
        for ambition in (with_project, with_season):
            response = self.post_action('delete_ambition', {'ambition_id': str(ambition.id), 'confirm_title': ambition.title})
            self.assertNotEqual(response.status_code, 200)
            self.assertTrue(Ambition.objects.filter(pk=ambition.pk).exists())
        # the Project was not silently orphaned by a partial delete
        self.assertTrue(Project.objects.filter(title='Attached', ambition=with_project).exists())

    def test_delete_ambition_cannot_reach_another_users_ambition(self):
        theirs = Ambition.objects.create(user=self.user_b, title='Not yours')
        self.client.login(username='v2_user_a', password='pw12345a')
        response = self.post_action('delete_ambition', {'ambition_id': str(theirs.id), 'confirm_title': 'Not yours'})
        self.assertNotEqual(response.status_code, 200)
        self.assertTrue(Ambition.objects.filter(pk=theirs.pk).exists())

    def _active_season(self, ambition):
        from datetime import timedelta
        from life_compass.models import Season
        today = timezone.localdate()
        return Season.objects.create(
            user=self.user_a, ambition=ambition, sequence=1, north_star='A crossing under way',
            start_date=today - timedelta(days=7), end_date=today + timedelta(days=60), status='active',
        )

    def test_putting_a_project_on_course_joins_the_active_season(self):
        ambition = Ambition.objects.create(user=self.user_a, title='Craft')
        season = self._active_season(ambition)
        project = Project.objects.create(user=self.user_a, ambition=ambition, title='Plotted in the interface')
        self.assertIsNone(project.season_id)
        self.client.login(username='v2_user_a', password='pw12345a')
        response = self.post_action('set_project_state', {'project_id': str(project.id), 'state': 'on_course'})
        self.assertEqual(response.status_code, 200)
        project.refresh_from_db()
        self.assertEqual(project.season_id, season.id)

    def test_main_focus_adopts_an_on_course_project_without_a_season(self):
        from life_compass.models import WeeklyMainFocus
        ambition = Ambition.objects.create(user=self.user_a, title='Craft')
        season = self._active_season(ambition)
        project = Project.objects.create(user=self.user_a, ambition=ambition, title='Sailed before the fix', state='on_course')
        self.client.login(username='v2_user_a', password='pw12345a')
        response = self.post_action('set_main_focus', {'project_id': str(project.id)})
        self.assertEqual(response.status_code, 200)
        project.refresh_from_db()
        self.assertEqual(project.season_id, season.id)
        self.assertTrue(WeeklyMainFocus.objects.filter(user=self.user_a, project=project).exists())

    def test_demo_vitality_never_logs_a_day_after_today(self):
        from datetime import date
        from unittest import mock
        from life_compass import views
        for today, expected in ((date(2026, 12, 7), 1), (date(2026, 12, 9), 2)):  # a Monday, a Wednesday
            with mock.patch.object(views.timezone, 'localdate', return_value=today):
                entries = views._demo_state()['health_focus']['entries']
            self.assertEqual(len(entries), expected)
            self.assertTrue(all(entry['date'] <= today.isoformat() for entry in entries))

    def test_main_focus_week_keeps_the_season_it_was_set_in(self):
        from life_compass.models import Season, WeeklyMainFocus
        ambition = Ambition.objects.create(user=self.user_a, title='Craft')
        season = self._active_season(ambition)
        project = Project.objects.create(user=self.user_a, ambition=ambition, season=season, title='Sails on', state='on_course')
        self.client.login(username='v2_user_a', password='pw12345a')
        self.assertEqual(self.post_action('set_main_focus', {'project_id': str(project.id)}).status_code, 200)
        self.assertEqual(WeeklyMainFocus.objects.get(user=self.user_a).season_id, season.id)

        # The Project carries forward into the next Season; its week stays behind.
        later = Season.objects.create(
            user=self.user_a, ambition=ambition, sequence=2, north_star='The next crossing',
            start_date=season.end_date, end_date=season.end_date, status='draft',
        )
        project.season = later
        project.save(update_fields=['season'])
        history = self.client.get(self.url).json()['data']['main_focus_history']
        self.assertEqual([week['season_id'] for week in history], [str(season.id)])

    def test_demo_tasks_wake_and_plan_tell_one_story(self):
        from datetime import date, datetime
        from life_compass import views
        data = views._demo_state()
        today = timezone.localdate()
        sydney_day = lambda value: timezone.localtime(datetime.fromisoformat(value)).date()
        tasks = {task['id']: task for task in data['tasks']}
        crossings = [event for event in data['wake'] if event['event_type'] == 'task_completed' and event['metadata'].get('task_id')]

        # every crossed Task is in the Wake at the same moment, and nothing else is
        crossed = {task_id: task for task_id, task in tasks.items() if task['completed_at']}
        self.assertEqual({event['metadata']['task_id'] for event in crossings}, set(crossed))
        for event in crossings:
            task = tasks[event['metadata']['task_id']]
            self.assertEqual(event['occurred_at'], task['completed_at'])
            self.assertEqual(event['project_id'], task['project_id'])

        # nothing is crossed after now
        for task in crossed.values():
            self.assertLessEqual(datetime.fromisoformat(task['completed_at']), timezone.now())

        # a Task crossed today was crossed from today's plan, so the tally and the Wake agree
        today_crossed = {task_id for task_id, task in crossed.items() if sydney_day(task['completed_at']) == today}
        self.assertTrue(today_crossed)
        self.assertLessEqual(today_crossed, set(data['daily_plan']['task_ids']))

        # each Main Focus week sits inside the Season it names
        seasons = {season['id']: season for season in data['seasons']}
        for week in data['main_focus_history']:
            season = seasons[week['season_id']]
            self.assertLessEqual(date.fromisoformat(season['start_date']), date.fromisoformat(week['week_start']))
            self.assertLessEqual(date.fromisoformat(week['week_start']), date.fromisoformat(season['end_date']))

        # every passage names a real Project and Season, and an open one is its Project's current Season
        project_seasons = {project['id']: project['season_id'] for project in data['projects']}
        for passage in data['passages']:
            self.assertIn(passage['project_id'], project_seasons)
            self.assertIn(passage['season_id'], seasons)
            if not passage['closed_at']:
                self.assertEqual(project_seasons[passage['project_id']], passage['season_id'])

        # a Victory's Tasks were crossed inside its own Season
        for project in data['projects']:
            if project['state'] != 'victory':
                continue
            season = seasons[project['season_id']]
            for task in (task for task in data['tasks'] if task['project_id'] == project['id']):
                self.assertLessEqual(sydney_day(task['completed_at']), date.fromisoformat(season['end_date']))

    def _horizon(self, ambition, sequence=3):
        from datetime import timedelta
        from life_compass.models import Season
        today = timezone.localdate()
        return Season.objects.create(
            user=self.user_a, ambition=ambition, sequence=sequence, north_star='The next crossing',
            start_date=today, end_date=today + timedelta(days=55), status='draft',
        )

    def test_ending_a_season_records_each_project_as_won_or_unfinished(self):
        from life_compass.models import ProjectTask, SeasonPassage
        ambition = Ambition.objects.create(user=self.user_a, title='Craft')
        season = self._active_season(ambition)
        self.client.login(username='v2_user_a', password='pw12345a')
        open_project = Project.objects.create(user=self.user_a, ambition=ambition, title='Half done', state='idea')
        ProjectTask.objects.create(project=open_project, title='One', completed_at=timezone.now())
        ProjectTask.objects.create(project=open_project, title='Two')
        won = Project.objects.create(user=self.user_a, ambition=ambition, title='Won', state='idea')
        ProjectTask.objects.create(project=won, title='Only', completed_at=timezone.now())
        for project, state in ((open_project, 'on_course'), (won, 'on_course')):
            self.assertEqual(self.post_action('set_project_state', {'project_id': str(project.id), 'state': state}).status_code, 200)
        self.post_action('set_project_state', {'project_id': str(won.id), 'state': 'victory'})
        self.assertEqual(self.post_action('end_season', {'season_id': str(season.id), 'confirm': True}).status_code, 200)

        unfinished = SeasonPassage.objects.get(project=open_project, season=season)
        self.assertEqual((unfinished.outcome, unfinished.tasks_done, unfinished.tasks_total), ('unfinished', 1, 2))
        self.assertIsNotNone(unfinished.closed_at)
        self.assertEqual(SeasonPassage.objects.get(project=won, season=season).outcome, 'victory')

    def test_beginning_a_season_takes_exactly_the_chosen_projects(self):
        from life_compass.models import SeasonPassage
        ambition = Ambition.objects.create(user=self.user_a, title='Craft')
        closed = self._closed_season(ambition)
        horizon = self._horizon(ambition)
        carried = Project.objects.create(user=self.user_a, ambition=ambition, season=closed, title='Carried', state='on_course')
        left_behind = Project.objects.create(user=self.user_a, ambition=ambition, season=closed, title='Left behind', state='on_course')
        idea = Project.objects.create(user=self.user_a, ambition=ambition, title='An idea', state='idea')
        SeasonPassage.objects.create(project=carried, season=closed, joined_at=timezone.now(), closed_at=timezone.now(), outcome='unfinished', tasks_done=2, tasks_total=5)
        self.client.login(username='v2_user_a', password='pw12345a')

        response = self.post_action('begin_season', {'season_id': str(horizon.id), 'project_ids': [str(carried.id), str(idea.id)]})
        self.assertEqual(response.status_code, 200)
        for project in (carried, left_behind, idea):
            project.refresh_from_db()
        self.assertEqual((carried.season_id, carried.state), (horizon.id, 'on_course'))
        self.assertEqual((idea.season_id, idea.state), (horizon.id, 'on_course'))
        self.assertEqual((left_behind.season_id, left_behind.state), (closed.id, 'to_revisit'))

        # the carried Project keeps its unfinished passage and gains a new one
        passages = response.json()['data']['passages']
        mine = [(item['season_id'], item['outcome']) for item in passages if item['project_id'] == str(carried.id)]
        self.assertEqual(mine, [(str(closed.id), 'unfinished'), (str(horizon.id), '')])

    def test_beginning_a_season_without_a_choice_still_carries_unfinished_work(self):
        ambition = Ambition.objects.create(user=self.user_a, title='Craft')
        closed = self._closed_season(ambition)
        horizon = self._horizon(ambition)
        carried = Project.objects.create(user=self.user_a, ambition=ambition, season=closed, title='Carried', state='on_course')
        self.client.login(username='v2_user_a', password='pw12345a')
        self.assertEqual(self.post_action('begin_season', {'season_id': str(horizon.id)}).status_code, 200)
        carried.refresh_from_db()
        self.assertEqual(carried.season_id, horizon.id)

    def test_projects_can_be_brought_aboard_a_season_under_way(self):
        from life_compass.models import SeasonPassage
        ambition = Ambition.objects.create(user=self.user_a, title='Craft')
        season = self._active_season(ambition)
        idea = Project.objects.create(user=self.user_a, ambition=ambition, title='Late idea', state='idea')
        revisit = Project.objects.create(user=self.user_a, ambition=ambition, title='Back again', state='to_revisit')
        self.client.login(username='v2_user_a', password='pw12345a')
        response = self.post_action('bring_aboard', {'season_id': str(season.id), 'project_ids': [str(idea.id), str(revisit.id)]})
        self.assertEqual(response.status_code, 200)
        for project in (idea, revisit):
            project.refresh_from_db()
            self.assertEqual((project.season_id, project.state), (season.id, 'on_course'))
            self.assertTrue(SeasonPassage.objects.filter(project=project, season=season, closed_at__isnull=True).exists())

    def test_bring_aboard_refuses_victories_and_ended_seasons(self):
        ambition = Ambition.objects.create(user=self.user_a, title='Craft')
        closed = self._closed_season(ambition)
        season = self._active_season(ambition)
        idea = Project.objects.create(user=self.user_a, ambition=ambition, title='Idea', state='idea')
        won = Project.objects.create(user=self.user_a, ambition=ambition, season=closed, title='Won', state='victory')
        self.client.login(username='v2_user_a', password='pw12345a')
        self.assertEqual(self.post_action('bring_aboard', {'season_id': str(closed.id), 'project_ids': [str(idea.id)]}).status_code, 400)
        self.assertEqual(self.post_action('bring_aboard', {'season_id': str(season.id), 'project_ids': [str(won.id)]}).status_code, 400)
        won.refresh_from_db()
        self.assertEqual(won.season_id, closed.id)

    def test_setting_a_project_aside_records_that_it_left_the_season(self):
        from life_compass.models import SeasonPassage
        ambition = Ambition.objects.create(user=self.user_a, title='Craft')
        season = self._active_season(ambition)
        project = Project.objects.create(user=self.user_a, ambition=ambition, title='Not now', state='idea')
        self.client.login(username='v2_user_a', password='pw12345a')
        self.post_action('set_project_state', {'project_id': str(project.id), 'state': 'on_course'})
        self.assertEqual(self.post_action('release_project', {'project_id': str(project.id)}).status_code, 200)
        project.refresh_from_db()
        self.assertEqual((project.season_id, project.state), (None, 'to_revisit'))
        self.assertEqual(SeasonPassage.objects.get(project=project, season=season).outcome, 'left')

    def _closed_season(self, ambition):
        from datetime import date
        from life_compass.models import Season
        return Season.objects.create(
            user=self.user_a, ambition=ambition, sequence=2, north_star='An earlier crossing',
            start_date=date(2025, 1, 6), end_date=date(2025, 3, 30), status='closed',
        )

    def test_main_focus_still_refuses_ideas_and_other_seasons(self):
        from datetime import timedelta
        from life_compass.models import Season, WeeklyMainFocus
        ambition = Ambition.objects.create(user=self.user_a, title='Craft')
        self._active_season(ambition)
        today = timezone.localdate()
        horizon = Season.objects.create(
            user=self.user_a, ambition=ambition, sequence=2, north_star='The next crossing',
            start_date=today + timedelta(days=70), end_date=today + timedelta(days=130), status='draft',
        )
        idea = Project.objects.create(user=self.user_a, ambition=ambition, title='Still an idea')
        elsewhere = Project.objects.create(user=self.user_a, ambition=ambition, season=horizon, title='Plotted for the Horizon', state='on_course')
        self.client.login(username='v2_user_a', password='pw12345a')
        for project in (idea, elsewhere):
            response = self.post_action('set_main_focus', {'project_id': str(project.id)})
            self.assertNotEqual(response.status_code, 200)
        self.assertFalse(WeeklyMainFocus.objects.filter(user=self.user_a).exists())

    def test_project_back_on_course_leaves_its_closed_season_for_the_active_one(self):
        ambition = Ambition.objects.create(user=self.user_a, title='Craft')
        closed = self._closed_season(ambition)
        season = self._active_season(ambition)
        project = Project.objects.create(user=self.user_a, ambition=ambition, season=closed, title='Set aside last Season', state='to_revisit')
        self.client.login(username='v2_user_a', password='pw12345a')
        response = self.post_action('set_project_state', {'project_id': str(project.id), 'state': 'on_course'})
        self.assertEqual(response.status_code, 200)
        project.refresh_from_db()
        self.assertEqual(project.season_id, season.id)

    def test_main_focus_adopts_an_on_course_project_from_a_closed_season(self):
        from life_compass.models import WeeklyMainFocus
        ambition = Ambition.objects.create(user=self.user_a, title='Craft')
        closed = self._closed_season(ambition)
        season = self._active_season(ambition)
        project = Project.objects.create(user=self.user_a, ambition=ambition, season=closed, title='Stuck on an old Season', state='on_course')
        self.client.login(username='v2_user_a', password='pw12345a')
        response = self.post_action('set_main_focus', {'project_id': str(project.id)})
        self.assertEqual(response.status_code, 200)
        project.refresh_from_db()
        self.assertEqual(project.season_id, season.id)
        self.assertTrue(WeeklyMainFocus.objects.filter(user=self.user_a, project=project).exists())

    def test_new_project_can_be_plotted_into_the_current_season(self):
        craft = Ambition.objects.create(user=self.user_a, title='Craft')
        community = Ambition.objects.create(user=self.user_a, title='Community')
        season = self._active_season(craft)
        self.client.login(username='v2_user_a', password='pw12345a')
        response = self.post_action('create_project', {
            'ambition_id': str(community.id), 'season_id': str(season.id), 'title': 'Plotted this Season',
        })
        self.assertEqual(response.status_code, 200)
        project = Project.objects.get(user=self.user_a, title='Plotted this Season')
        self.assertEqual(project.season_id, season.id)
        # the chosen Ambition stands, rather than the Season's North Star
        self.assertEqual(project.ambition_id, community.id)
        self.assertEqual(project.state, 'idea')

    def test_new_project_can_be_plotted_into_the_horizon(self):
        from datetime import timedelta
        from life_compass.models import Season
        ambition = Ambition.objects.create(user=self.user_a, title='Craft')
        today = timezone.localdate()
        horizon = Season.objects.create(
            user=self.user_a, ambition=ambition, sequence=1, north_star='The next crossing',
            start_date=today + timedelta(days=10), end_date=today + timedelta(days=70), status='draft',
        )
        self.client.login(username='v2_user_a', password='pw12345a')
        response = self.post_action('create_project', {
            'ambition_id': str(ambition.id), 'season_id': str(horizon.id), 'title': 'Waiting for the Horizon',
        })
        self.assertEqual(response.status_code, 200)
        self.assertEqual(Project.objects.get(title='Waiting for the Horizon').season_id, horizon.id)

    def test_new_project_cannot_be_plotted_into_a_closed_season(self):
        ambition = Ambition.objects.create(user=self.user_a, title='Craft')
        closed = self._closed_season(ambition)
        self.client.login(username='v2_user_a', password='pw12345a')
        response = self.post_action('create_project', {
            'ambition_id': str(ambition.id), 'season_id': str(closed.id), 'title': 'Too late',
        })
        self.assertNotEqual(response.status_code, 200)
        self.assertFalse(Project.objects.filter(title='Too late').exists())

    def test_beginning_a_season_takes_aboard_unattached_on_course_projects(self):
        from datetime import timedelta
        ambition = Ambition.objects.create(user=self.user_a, title='Craft')
        sailing = Project.objects.create(user=self.user_a, ambition=ambition, title='Already sailing', state='on_course')
        idea = Project.objects.create(user=self.user_a, ambition=ambition, title='Still an idea')
        self.client.login(username='v2_user_a', password='pw12345a')
        today = timezone.localdate()
        response = self.post_action('create_season', {
            'ambition_id': str(ambition.id), 'north_star': 'A new crossing', 'status': 'active',
            'start_date': today.isoformat(), 'end_date': (today + timedelta(days=55)).isoformat(),
        })
        self.assertEqual(response.status_code, 200)
        sailing.refresh_from_db()
        idea.refresh_from_db()
        self.assertIsNotNone(sailing.season_id)
        self.assertIsNone(idea.season_id)

    def test_main_focus_needs_a_season_under_way(self):
        from life_compass.models import WeeklyMainFocus
        ambition = Ambition.objects.create(user=self.user_a, title='Craft')
        project = Project.objects.create(user=self.user_a, ambition=ambition, title='No crossing', state='on_course')
        self.client.login(username='v2_user_a', password='pw12345a')
        response = self.post_action('set_main_focus', {'project_id': str(project.id)})
        self.assertNotEqual(response.status_code, 200)
        self.assertFalse(WeeklyMainFocus.objects.filter(user=self.user_a).exists())

    def test_project_task_completion_creates_needle_event(self):
        ambition = Ambition.objects.create(user=self.user_a, title='Craft')
        project = Project.objects.create(user=self.user_a, ambition=ambition, title='Publish guide', state='on_course')
        task = ProjectTask.objects.create(project=project, title='Write draft')
        plan = DailyPlan.objects.create(
            user=self.user_a,
            date=timezone.localdate(),
            locked_at=timezone.now(),
        )
        DailyPlanTask.objects.create(plan=plan, task=task, position=0)
        self.client.login(username='v2_user_a', password='pw12345a')
        response = self.post_action('complete_task', {'task_id': str(task.id)})
        self.assertEqual(response.status_code, 200)
        task.refresh_from_db()
        self.assertIsNotNone(task.completed_at)
        self.assertTrue(WakeEvent.objects.filter(user=self.user_a, event_type='task_completed', project=project).exists())

    def test_task_must_be_locked_into_today_before_completion(self):
        project = Project.objects.create(user=self.user_a, title='Publish guide', state='on_course')
        task = ProjectTask.objects.create(project=project, title='Write draft')
        self.client.login(username='v2_user_a', password='pw12345a')
        response = self.post_action('complete_task', {'task_id': str(task.id)})
        self.assertEqual(response.status_code, 400)
        task.refresh_from_db()
        self.assertIsNone(task.completed_at)

    def test_daily_plan_is_locked_and_includes_main_focus_work(self):
        ambition = Ambition.objects.create(user=self.user_a, title='Craft')
        main_project = Project.objects.create(user=self.user_a, ambition=ambition, title='Main course', state='on_course')
        other_project = Project.objects.create(user=self.user_a, ambition=ambition, title='Other course', state='on_course')
        main_task = ProjectTask.objects.create(project=main_project, title='Main task')
        other_task = ProjectTask.objects.create(project=other_project, title='Other task')
        WeeklyMainFocus.objects.create(
            user=self.user_a,
            week_start=timezone.localdate() - timedelta(days=timezone.localdate().weekday()),
            project=main_project,
            finish_line='Cross the line',
        )
        self.client.login(username='v2_user_a', password='pw12345a')
        rejected = self.post_action('set_daily_plan', {'task_ids': [str(other_task.id)]})
        self.assertEqual(rejected.status_code, 400)
        accepted = self.post_action('set_daily_plan', {'task_ids': [str(main_task.id), str(other_task.id)]})
        self.assertEqual(accepted.status_code, 200)
        second = self.post_action('set_daily_plan', {'task_ids': [str(main_task.id)]})
        self.assertEqual(second.status_code, 400)
        self.assertEqual(DailyPlanTask.objects.filter(plan__user=self.user_a).count(), 2)

    def test_weekly_focuses_are_immutable_after_setting(self):
        ambition = Ambition.objects.create(user=self.user_a, title='Craft')
        season = Season.objects.create(
            user=self.user_a,
            ambition=ambition,
            north_star='Publish useful work',
            start_date=timezone.localdate() - timedelta(days=7),
            end_date=timezone.localdate() + timedelta(days=35),
            status='active',
        )
        project = Project.objects.create(user=self.user_a, ambition=ambition, season=season, title='Publish guide', state='on_course')
        self.client.login(username='v2_user_a', password='pw12345a')
        first_main = self.post_action('set_main_focus', {'project_id': str(project.id), 'finish_line': 'Publish draft'})
        second_main = self.post_action('set_main_focus', {'project_id': str(project.id), 'finish_line': 'Revise draft'})
        self.assertEqual(first_main.status_code, 200)
        self.assertEqual(second_main.status_code, 400)
        health = {'title': 'Walk', 'metric_type': 'daily_threshold', 'unit': 'steps', 'target_value': 8000, 'target_days': 5}
        self.assertEqual(self.post_action('set_health_focus', health).status_code, 200)
        self.assertEqual(self.post_action('set_health_focus', health).status_code, 400)

    def test_final_project_task_completes_project_and_weekly_focus(self):
        project = Project.objects.create(user=self.user_a, title='Publish guide', state='on_course')
        task = ProjectTask.objects.create(project=project, title='Publish final draft')
        focus = WeeklyMainFocus.objects.create(
            user=self.user_a,
            week_start=timezone.localdate() - timedelta(days=timezone.localdate().weekday()),
            project=project,
            finish_line='Publish the draft',
        )
        plan = DailyPlan.objects.create(user=self.user_a, date=timezone.localdate(), locked_at=timezone.now())
        DailyPlanTask.objects.create(plan=plan, task=task, position=0)
        self.client.login(username='v2_user_a', password='pw12345a')
        response = self.post_action('complete_task', {'task_id': str(task.id)})
        self.assertEqual(response.status_code, 200)
        project.refresh_from_db()
        focus.refresh_from_db()
        self.assertEqual(project.state, 'victory')
        self.assertIsNotNone(focus.completed_at)
        self.assertTrue(WakeEvent.objects.filter(user=self.user_a, event_type='project_victory').exists())
        self.assertTrue(WakeEvent.objects.filter(user=self.user_a, event_type='main_focus_completed').exists())

    def test_main_focus_cannot_be_completed_directly(self):
        project = Project.objects.create(user=self.user_a, title='Publish guide', state='on_course')
        WeeklyMainFocus.objects.create(
            user=self.user_a,
            week_start=timezone.localdate() - timedelta(days=timezone.localdate().weekday()),
            project=project,
            finish_line='Publish the draft',
        )
        self.client.login(username='v2_user_a', password='pw12345a')
        response = self.post_action('complete_main_focus')
        self.assertEqual(response.status_code, 400)

    def test_health_log_does_not_create_project_needle_event(self):
        monday = timezone.localdate() - timedelta(days=timezone.localdate().weekday())
        WeeklyHealthFocus.objects.create(
            user=self.user_a,
            week_start=monday,
            title='Move on five days',
            metric_type='days',
            unit='days',
            target_value=1,
            target_days=5,
        )
        self.client.login(username='v2_user_a', password='pw12345a')
        response = self.post_action('log_health', {'date': timezone.localdate().isoformat(), 'value': 1})
        self.assertEqual(response.status_code, 200)
        self.assertTrue(WakeEvent.objects.filter(user=self.user_a, event_type='health_logged').exists())
        self.assertFalse(WakeEvent.objects.filter(user=self.user_a, event_type='task_completed').exists())

    def test_watch_is_fixed_to_fifty_minutes_and_has_no_pause_action(self):
        self.client.login(username='v2_user_a', password='pw12345a')
        start = self.post_action('start_watch')
        self.assertEqual(start.status_code, 200)
        watch = FocusWatch.objects.get(user=self.user_a)
        self.assertEqual(watch.planned_minutes, 50)
        self.assertEqual(watch.status, 'underway')
        pause = self.post_action('pause_watch')
        self.assertEqual(pause.status_code, 400)
        watch.refresh_from_db()
        self.assertEqual(watch.status, 'underway')

    def test_new_active_season_cannot_silently_close_current_season(self):
        ambition = Ambition.objects.create(user=self.user_a, title='Craft')
        today = timezone.localdate()
        Season.objects.create(
            user=self.user_a,
            ambition=ambition,
            north_star='Finish the current crossing',
            start_date=today - timedelta(days=14),
            end_date=today + timedelta(days=42),
            status='active',
        )
        self.client.login(username='v2_user_a', password='pw12345a')
        response = self.post_action('create_season', {
            'ambition_id': str(ambition.id),
            'north_star': 'Start another crossing',
            'start_date': today.isoformat(),
            'end_date': (today + timedelta(days=28)).isoformat(),
            'status': 'active',
        })
        self.assertEqual(response.status_code, 400)
        self.assertEqual(Season.objects.filter(user=self.user_a, status='active').count(), 1)

    def test_only_one_horizon_can_be_plotted(self):
        ambition = Ambition.objects.create(user=self.user_a, title='Craft')
        today = timezone.localdate()
        Season.objects.create(
            user=self.user_a,
            ambition=ambition,
            north_star='First future outcome',
            start_date=today + timedelta(days=60),
            end_date=today + timedelta(days=88),
            status='draft',
        )
        self.client.login(username='v2_user_a', password='pw12345a')
        response = self.post_action('create_season', {
            'ambition_id': str(ambition.id),
            'north_star': 'An escape hatch',
            'start_date': (today + timedelta(days=90)).isoformat(),
            'end_date': (today + timedelta(days=118)).isoformat(),
            'status': 'draft',
        })
        self.assertEqual(response.status_code, 400)
        self.assertEqual(Season.objects.filter(user=self.user_a, status='draft').count(), 1)

    def test_active_season_can_hold_multiple_operating_bearings(self):
        ambition = Ambition.objects.create(user=self.user_a, title='Craft')
        today = timezone.localdate()
        season = Season.objects.create(
            user=self.user_a,
            ambition=ambition,
            north_star='Publish useful work',
            start_date=today - timedelta(days=7),
            end_date=today + timedelta(days=35),
            status='active',
        )
        self.client.login(username='v2_user_a', password='pw12345a')
        response = self.post_action('save_season_bearings', {
            'season_id': str(season.id),
            'operating_bearing': 'Useful over impressive.\nReturn to the course each day.',
        })
        self.assertEqual(response.status_code, 200)
        season.refresh_from_db()
        self.assertEqual(season.operating_bearing.splitlines(), [
            'Useful over impressive.',
            'Return to the course each day.',
        ])

    def test_project_victory_requires_every_required_task(self):
        project = Project.objects.create(user=self.user_a, title='Publish guide', state='on_course')
        ProjectTask.objects.create(project=project, title='Write draft')
        self.client.login(username='v2_user_a', password='pw12345a')
        response = self.post_action('set_project_state', {'project_id': str(project.id), 'state': 'victory'})
        self.assertEqual(response.status_code, 400)
        project.refresh_from_db()
        self.assertEqual(project.state, 'on_course')

    # --- Seasons close themselves at their hard end ---

    def _season(self, ambition, start, end, status='active', **extra):
        return Season.objects.create(
            user=self.user_a, ambition=ambition, north_star='A finite crossing',
            start_date=start, end_date=end, status=status, **extra,
        )

    def test_season_past_its_hard_end_closes_when_read(self):
        ambition = Ambition.objects.create(user=self.user_a, title='Craft')
        today = timezone.localdate()
        season = self._season(ambition, today - timedelta(days=60), today - timedelta(days=1))
        project = Project.objects.create(user=self.user_a, ambition=ambition, season=season, title='Unfinished', state='on_course')
        ProjectTask.objects.create(project=project, title='Done', completed_at=timezone.now())
        ProjectTask.objects.create(project=project, title='Open')
        self.client.login(username='v2_user_a', password='pw12345a')
        data = self.client.get(self.url).json()['data']
        season.refresh_from_db()
        self.assertEqual(season.status, 'closed')
        self.assertEqual(data['seasons'][0]['status'], 'closed')
        # the record of what it carried survives the Projects sailing on
        self.assertEqual(season.completion_evidence, ['Unfinished: 1/2 Tasks, On Course'])
        closed = WakeEvent.objects.get(user=self.user_a, event_type='season_closed')
        self.assertEqual(timezone.localtime(closed.occurred_at).date(), season.end_date)
        # reading again does not close it twice
        self.client.get(self.url)
        self.assertEqual(WakeEvent.objects.filter(user=self.user_a, event_type='season_closed').count(), 1)

    def test_season_on_its_last_day_stays_open(self):
        ambition = Ambition.objects.create(user=self.user_a, title='Craft')
        today = timezone.localdate()
        season = self._season(ambition, today - timedelta(days=27), today)
        self.client.login(username='v2_user_a', password='pw12345a')
        self.client.get(self.url)
        season.refresh_from_db()
        self.assertEqual(season.status, 'active')

    def test_projects_complete_season_closes_when_every_project_is_a_victory(self):
        ambition = Ambition.objects.create(user=self.user_a, title='Craft')
        today = timezone.localdate()
        season = self._season(ambition, today - timedelta(days=7), today + timedelta(days=50), completion_mode='projects_complete')
        project = Project.objects.create(user=self.user_a, ambition=ambition, season=season, title='Finished', state='victory', completed_at=timezone.now())
        ProjectTask.objects.create(project=project, title='Done', completed_at=timezone.now())
        self.client.login(username='v2_user_a', password='pw12345a')
        self.client.get(self.url)
        season.refresh_from_db()
        self.assertEqual(season.status, 'closed')

    def test_an_ended_season_no_longer_blocks_beginning_the_next(self):
        ambition = Ambition.objects.create(user=self.user_a, title='Craft')
        today = timezone.localdate()
        old = self._season(ambition, today - timedelta(days=60), today - timedelta(days=10))
        carried = Project.objects.create(user=self.user_a, ambition=ambition, season=old, title='Carried over', state='on_course')
        won = Project.objects.create(user=self.user_a, ambition=ambition, season=old, title='Won', state='victory', completed_at=timezone.now())
        self.client.login(username='v2_user_a', password='pw12345a')
        response = self.post_action('create_season', {
            'ambition_id': str(ambition.id), 'north_star': 'The next crossing', 'status': 'active',
            'start_date': today.isoformat(), 'end_date': (today + timedelta(days=55)).isoformat(),
        })
        self.assertEqual(response.status_code, 200)
        new = Season.objects.get(user=self.user_a, status='active')
        carried.refresh_from_db()
        won.refresh_from_db()
        self.assertEqual(carried.season_id, new.id)
        self.assertEqual(won.season_id, old.id)

    def test_closing_reflection_is_only_written_for_a_closed_season(self):
        ambition = Ambition.objects.create(user=self.user_a, title='Craft')
        today = timezone.localdate()
        active = self._season(ambition, today - timedelta(days=7), today + timedelta(days=50))
        closed = self._season(ambition, today - timedelta(days=120), today - timedelta(days=70), status='closed')
        self.client.login(username='v2_user_a', password='pw12345a')
        refused = self.post_action('save_closing_reflection', {'season_id': str(active.id), 'closing_reflection': 'Too early'})
        self.assertEqual(refused.status_code, 400)
        response = self.post_action('save_closing_reflection', {'season_id': str(closed.id), 'closing_reflection': '  Smaller promises held.  '})
        self.assertEqual(response.status_code, 200)
        closed.refresh_from_db()
        self.assertEqual(closed.closing_reflection, 'Smaller promises held.')

    def test_closing_reflection_cannot_reach_another_users_season(self):
        ambition = Ambition.objects.create(user=self.user_b, title='Theirs')
        theirs = Season.objects.create(
            user=self.user_b, ambition=ambition, north_star='Not yours',
            start_date=timezone.localdate() - timedelta(days=90), end_date=timezone.localdate() - timedelta(days=40), status='closed',
        )
        self.client.login(username='v2_user_a', password='pw12345a')
        response = self.post_action('save_closing_reflection', {'season_id': str(theirs.id), 'closing_reflection': 'Overwritten'})
        self.assertEqual(response.status_code, 400)
        theirs.refresh_from_db()
        self.assertEqual(theirs.closing_reflection, '')

    def test_beginning_the_horizon_early_keeps_its_length(self):
        ambition = Ambition.objects.create(user=self.user_a, title='Craft')
        today = timezone.localdate()
        horizon = self._season(ambition, today + timedelta(days=10), today + timedelta(days=65), status='draft')
        sailing = Project.objects.create(user=self.user_a, ambition=ambition, title='Sailing', state='on_course')
        self.client.login(username='v2_user_a', password='pw12345a')
        response = self.post_action('begin_season', {'season_id': str(horizon.id)})
        self.assertEqual(response.status_code, 200)
        horizon.refresh_from_db()
        sailing.refresh_from_db()
        self.assertEqual(horizon.status, 'active')
        self.assertEqual(horizon.start_date, today)
        self.assertEqual(horizon.end_date, today + timedelta(days=55))
        self.assertEqual(sailing.season_id, horizon.id)

    def test_the_horizon_cannot_begin_while_a_season_is_under_way(self):
        ambition = Ambition.objects.create(user=self.user_a, title='Craft')
        today = timezone.localdate()
        self._season(ambition, today - timedelta(days=7), today + timedelta(days=50))
        horizon = self._season(ambition, today + timedelta(days=60), today + timedelta(days=100), status='draft')
        self.client.login(username='v2_user_a', password='pw12345a')
        response = self.post_action('begin_season', {'season_id': str(horizon.id)})
        self.assertEqual(response.status_code, 400)
        horizon.refresh_from_db()
        self.assertEqual(horizon.status, 'draft')

    # --- Ambitions can be archived and restored ---

    def test_archive_and_restore_an_ambition(self):
        ambition = Ambition.objects.create(user=self.user_a, title='Piano')
        project = Project.objects.create(user=self.user_a, ambition=ambition, title='Record a piece')
        self.client.login(username='v2_user_a', password='pw12345a')
        response = self.post_action('archive_ambition', {'ambition_id': str(ambition.id)})
        self.assertEqual(response.status_code, 200)
        ambition.refresh_from_db()
        self.assertEqual(ambition.status, 'retired')
        # nothing hanging from it is lost
        self.assertTrue(Project.objects.filter(pk=project.pk, ambition=ambition).exists())
        response = self.post_action('restore_ambition', {'ambition_id': str(ambition.id)})
        self.assertEqual(response.status_code, 200)
        ambition.refresh_from_db()
        self.assertEqual(ambition.status, 'active')

    def test_archiving_the_current_north_star_needs_confirming_and_ends_its_season(self):
        ambition = Ambition.objects.create(user=self.user_a, title='Craft')
        season = self._active_season(ambition)
        project = Project.objects.create(user=self.user_a, ambition=ambition, season=season, title='Under way', state='on_course')
        self.client.login(username='v2_user_a', password='pw12345a')
        unconfirmed = self.post_action('archive_ambition', {'ambition_id': str(ambition.id)})
        self.assertEqual(unconfirmed.status_code, 400)
        ambition.refresh_from_db()
        season.refresh_from_db()
        self.assertEqual((ambition.status, season.status), ('active', 'active'))
        response = self.post_action('archive_ambition', {'ambition_id': str(ambition.id), 'confirm': True})
        self.assertEqual(response.status_code, 200)
        ambition.refresh_from_db()
        season.refresh_from_db()
        self.assertEqual(ambition.status, 'retired')
        self.assertEqual(season.status, 'closed')
        self.assertEqual(season.end_date, timezone.localdate())
        # the work done under it stays in the record
        self.assertTrue(Project.objects.filter(pk=project.pk, ambition=ambition, season=season).exists())

    def test_archiving_an_ambition_removes_the_horizon_it_steers(self):
        ambition = Ambition.objects.create(user=self.user_a, title='Language')
        today = timezone.localdate()
        horizon = self._season(ambition, today + timedelta(days=90), today + timedelta(days=120), status='draft')
        idea = Project.objects.create(user=self.user_a, ambition=ambition, season=horizon, title='Field notebook')
        self.client.login(username='v2_user_a', password='pw12345a')
        response = self.post_action('archive_ambition', {'ambition_id': str(ambition.id), 'confirm': True})
        self.assertEqual(response.status_code, 200)
        self.assertFalse(Season.objects.filter(pk=horizon.pk).exists())
        idea.refresh_from_db()
        self.assertIsNone(idea.season_id)
        self.assertEqual(idea.ambition_id, ambition.id)

    def test_ambition_whose_season_has_ended_can_be_archived(self):
        ambition = Ambition.objects.create(user=self.user_a, title='Craft')
        today = timezone.localdate()
        self._season(ambition, today - timedelta(days=60), today - timedelta(days=5))
        self.client.login(username='v2_user_a', password='pw12345a')
        response = self.post_action('archive_ambition', {'ambition_id': str(ambition.id)})
        self.assertEqual(response.status_code, 200)

    def test_archived_ambition_takes_no_new_projects_or_seasons(self):
        ambition = Ambition.objects.create(user=self.user_a, title='Set aside', status='retired')
        today = timezone.localdate()
        self.client.login(username='v2_user_a', password='pw12345a')
        project = self.post_action('create_project', {'ambition_id': str(ambition.id), 'title': 'Should not plot'})
        season = self.post_action('create_season', {
            'ambition_id': str(ambition.id), 'north_star': 'Should not sail', 'status': 'active',
            'start_date': today.isoformat(), 'end_date': (today + timedelta(days=55)).isoformat(),
        })
        self.assertEqual(project.status_code, 400)
        self.assertEqual(season.status_code, 400)
        self.assertFalse(Project.objects.filter(title='Should not plot').exists())

    def test_archive_cannot_reach_another_users_ambition(self):
        theirs = Ambition.objects.create(user=self.user_b, title='Not yours')
        self.client.login(username='v2_user_a', password='pw12345a')
        response = self.post_action('archive_ambition', {'ambition_id': str(theirs.id)})
        self.assertEqual(response.status_code, 400)
        theirs.refresh_from_db()
        self.assertEqual(theirs.status, 'active')

    # --- Ending a Season early is possible, but only deliberately ---

    def test_end_season_early_closes_it_today_and_keeps_its_record(self):
        ambition = Ambition.objects.create(user=self.user_a, title='Craft')
        today = timezone.localdate()
        season = self._season(ambition, today - timedelta(days=20), today + timedelta(days=40))
        Project.objects.create(user=self.user_a, ambition=ambition, season=season, title='Half done', state='on_course')
        self.client.login(username='v2_user_a', password='pw12345a')
        unconfirmed = self.post_action('end_season', {'season_id': str(season.id)})
        self.assertEqual(unconfirmed.status_code, 400)
        response = self.post_action('end_season', {'season_id': str(season.id), 'confirm': True})
        self.assertEqual(response.status_code, 200)
        season.refresh_from_db()
        self.assertEqual(season.status, 'closed')
        self.assertEqual(season.end_date, today)
        self.assertEqual(season.completion_evidence, ['Half done: 0/0 Tasks, On Course'])
        event = WakeEvent.objects.get(user=self.user_a, event_type='season_closed')
        self.assertEqual(event.metadata['reason'], 'ended_early')
        self.assertEqual(event.metadata['planned_end'], (today + timedelta(days=40)).isoformat())
        # and its Ambition can now be archived
        self.assertEqual(self.post_action('archive_ambition', {'ambition_id': str(ambition.id)}).status_code, 200)

    def test_end_season_cannot_reach_another_users_season(self):
        ambition = Ambition.objects.create(user=self.user_b, title='Theirs')
        today = timezone.localdate()
        theirs = Season.objects.create(
            user=self.user_b, ambition=ambition, north_star='Not yours',
            start_date=today - timedelta(days=5), end_date=today + timedelta(days=30), status='active',
        )
        self.client.login(username='v2_user_a', password='pw12345a')
        response = self.post_action('end_season', {'season_id': str(theirs.id), 'confirm': True})
        self.assertEqual(response.status_code, 400)
        theirs.refresh_from_db()
        self.assertEqual(theirs.status, 'active')

    # --- One account, several devices ---

    def _device(self):
        """A separate browser: its own session cookie and CSRF token, as a real phone or laptop has."""
        from django.test import Client
        device = Client(enforce_csrf_checks=True)
        self.assertTrue(device.login(username='v2_user_a', password='pw12345a'))
        device.get(reverse('life_compass:home'))  # the page hands the browser its CSRF cookie
        return device

    def _device_post(self, device, action, data=None):
        return device.post(
            self.url, data=json.dumps({'action': action, 'data': data or {}}),
            content_type='application/json', HTTP_X_CSRFTOKEN=device.cookies['csrftoken'].value,
        )

    def test_a_change_on_one_device_is_what_the_other_device_reads(self):
        laptop, phone = self._device(), self._device()
        self.assertNotEqual(laptop.cookies['sessionid'].value, phone.cookies['sessionid'].value)
        self.assertEqual(self._device_post(laptop, 'create_ambition', {'title': 'Written on the laptop'}).status_code, 200)
        on_phone = phone.get(self.url).json()['data']
        self.assertEqual(on_phone['mode'], 'private')
        self.assertIn('Written on the laptop', [item['title'] for item in on_phone['ambitions']])
        # and back the other way
        ambition_id = on_phone['ambitions'][0]['id']
        self.assertEqual(self._device_post(phone, 'archive_ambition', {'ambition_id': ambition_id}).status_code, 200)
        on_laptop = laptop.get(self.url).json()['data']
        self.assertEqual(on_laptop['ambitions'][0]['status'], 'retired')

    def test_signing_in_or_out_on_one_device_leaves_the_other_signed_in(self):
        laptop = self._device()
        phone = self._device()  # signing in on the phone must not end the laptop's session
        self.assertEqual(self._device_post(laptop, 'create_ambition', {'title': 'Still signed in'}).status_code, 200)
        phone.post(reverse('life_compass:logout'), HTTP_X_CSRFTOKEN=phone.cookies['csrftoken'].value)
        self.assertEqual(phone.get(self.url).json()['data']['mode'], 'demo')
        self.assertEqual(laptop.get(self.url).json()['data']['mode'], 'private')
        self.assertEqual(self._device_post(laptop, 'create_ambition', {'title': 'After the phone signed out'}).status_code, 200)

    def test_a_signed_out_device_cannot_save_into_the_account(self):
        phone = self._device()
        phone.post(reverse('life_compass:logout'), HTTP_X_CSRFTOKEN=phone.cookies['csrftoken'].value)
        response = self._device_post(phone, 'create_ambition', {'title': 'Lost write'})
        self.assertIn(response.status_code, (401, 403))
        self.assertFalse(Ambition.objects.filter(title='Lost write').exists())

    def test_an_ambition_can_be_edited_into_a_subtitle_and_points(self):
        ambition = Ambition.objects.create(user=self.user_a, title='Idea Atlas', description='Think widely. 1. Great Green Trench - a vision')
        self.client.login(username='v2_user_a', password='pw12345a')
        description = 'Think widely.\nGreat Green Trench | a vision of energy and nation-building\nCivilisation Game Design'
        response = self.post_action('update_ambition', {'ambition_id': str(ambition.id), 'title': ' Idea Atlas ', 'description': description})
        self.assertEqual(response.status_code, 200)
        ambition.refresh_from_db()
        self.assertEqual(ambition.title, 'Idea Atlas')
        self.assertEqual(ambition.description, description)
        self.assertEqual(self.post_action('update_ambition', {'ambition_id': str(ambition.id), 'title': '  '}).status_code, 400)

    def test_an_ambition_cannot_be_edited_by_another_user(self):
        theirs = Ambition.objects.create(user=self.user_b, title='Not yours')
        self.client.login(username='v2_user_a', password='pw12345a')
        response = self.post_action('update_ambition', {'ambition_id': str(theirs.id), 'title': 'Taken over'})
        self.assertEqual(response.status_code, 400)
        theirs.refresh_from_db()
        self.assertEqual(theirs.title, 'Not yours')

    def test_page_links_back_to_the_portfolio_projects(self):
        response = self.client.get(reverse('life_compass:home'))
        self.assertContains(response, f'class="lc-site-back" href="{reverse("projects")}"')


@override_settings(ALLOWED_HOSTS=['testserver'])
class LifeCompassSyncTests(TestCase):
    def setUp(self):
        self.user_a = User.objects.create_user('lc_user_a', password='pw12345a', is_staff=False, is_superuser=False)
        self.user_b = User.objects.create_user('lc_user_b', password='pw12345b', is_staff=False, is_superuser=False)
        self.url = reverse('life_compass:sync_data')

    def full_payload(self):
        return {
            'lifeCompass.strategy': {
                'title': 'The map before action.',
                'principle': 'Strategy is the map.',
                'northStar': 'Build a meaningful career',
                'currentSeason': 'Create visible progress',
                'careerCompass': {'title': 'Direction', 'items': [{'label': 'Capability', 'text': 'Build skills.'}]},
                'season': {'title': 'Season', 'summary': 'A focused season.', 'points': ['Ship it.'], 'tags': ['Focus']},
                'rules': [{'number': '01', 'name': 'Protect Momentum', 'summary': 'Keep going.', 'text': 'Small steps.'}],
                'careerStory': {'title': 'Story', 'body': 'Body text.', 'points': ['Point one.']},
                'longTermDirection': ['Build a useful career.'],
            },
            'lifeCompass.kanban': {
                'Ideas': [],
                'This Week': [
                    {
                        'id': 'card-1',
                        'title': 'Write project brief',
                        'date': '2026-08-19',
                        'description': 'Draft the brief.',
                        'priority': 'high',
                        'subtasks': [{'id': 'sub-1', 'text': 'Outline', 'done': True}],
                        'createdAt': '2026-08-01T00:00:00Z',
                        'updatedAt': '2026-08-19T00:00:00Z',
                        'enteredThisWeekAt': '2026-08-15T00:00:00Z',
                    }
                ],
                'Complete': [],
                'Parking Lot': [],
            },
            'lifeCompass.parkingLot': [],
            'lifeCompass.archive': [],
            'lifeCompass.calendar': {'2026-08-19': True},
            'lifeCompass.dailyTasks.2026-08-19': [
                {'text': 'Draft the brief', 'done': False, 'projectId': 'card-1', 'subtaskId': None},
            ],
            'lifeCompass.weeklyFocus.2026-34': {'main': 'Draft the brief', 'secondary': 'Review', 'health': 'Walk'},
            'lifeCompass.doneLedger': [
                {'text': 'Outline', 'source': 'Daily task', 'date': '2026-08-19T09:00:00Z'},
            ],
            'lifeCompass.settings': {'editMode': False},
            'lifeCompass.stats': {'pomodoroCount': 2, 'taskCompletionCount': 1},
        }

    def test_anonymous_is_redirected_to_login(self):
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 302)
        self.assertIn(reverse('life_compass:login'), response.url)

    def test_get_before_any_save_returns_empty(self):
        self.client.login(username='lc_user_a', password='pw12345a')
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {'data': {}})

    def test_post_then_get_round_trips(self):
        self.client.login(username='lc_user_a', password='pw12345a')
        payload = {'data': self.full_payload()}
        post_response = self.client.post(self.url, data=json.dumps(payload), content_type='application/json')
        self.assertEqual(post_response.status_code, 200)

        get_response = self.client.get(self.url)
        got = get_response.json()['data']
        self.assertEqual(got['lifeCompass.strategy']['title'], 'The map before action.')
        self.assertEqual(got['lifeCompass.kanban']['This Week'][0]['id'], 'card-1')
        self.assertEqual(got['lifeCompass.calendar'], {'2026-08-19': True})
        self.assertEqual(got['lifeCompass.dailyTasks.2026-08-19'][0]['text'], 'Draft the brief')
        self.assertEqual(got['lifeCompass.weeklyFocus.2026-34']['main'], 'Draft the brief')
        self.assertEqual(got['lifeCompass.doneLedger'][0]['text'], 'Outline')
        self.assertEqual(got['lifeCompass.settings'], {'editMode': False})
        self.assertEqual(got['lifeCompass.stats'], {'pomodoroCount': 2, 'taskCompletionCount': 1})

    def test_second_post_updates_rows_instead_of_duplicating(self):
        self.client.login(username='lc_user_a', password='pw12345a')
        payload = self.full_payload()
        self.client.post(self.url, data=json.dumps({'data': payload}), content_type='application/json')

        payload['lifeCompass.strategy']['title'] = 'Updated title'
        payload['lifeCompass.kanban']['Complete'] = payload['lifeCompass.kanban']['This Week']
        payload['lifeCompass.kanban']['This Week'] = []
        self.client.post(self.url, data=json.dumps({'data': payload}), content_type='application/json')

        self.assertEqual(Strategy.objects.filter(user=self.user_a).count(), 1)
        self.assertEqual(Strategy.objects.get(user=self.user_a).title, 'Updated title')
        self.assertEqual(KanbanCard.objects.filter(user=self.user_a, client_id='card-1').count(), 1)
        self.assertEqual(KanbanCard.objects.get(user=self.user_a, client_id='card-1').column, 'Complete')
        self.assertEqual(WeeklyFocus.objects.filter(user=self.user_a).count(), 1)
        self.assertEqual(CalendarMark.objects.filter(user=self.user_a).count(), 1)

        history = Strategy.objects.get(user=self.user_a).history.all()
        self.assertEqual(history.count(), 2)
        card_history = KanbanCard.objects.get(user=self.user_a, client_id='card-1').history.all()
        self.assertEqual(card_history.count(), 2)

    def test_data_is_isolated_per_user(self):
        self.client.login(username='lc_user_a', password='pw12345a')
        self.client.post(
            self.url,
            data=json.dumps({'data': self.full_payload()}),
            content_type='application/json',
        )
        self.client.logout()

        self.client.login(username='lc_user_b', password='pw12345b')
        response = self.client.get(self.url)
        self.assertEqual(response.json(), {'data': {}})

    def test_post_rejects_non_object_data(self):
        self.client.login(username='lc_user_a', password='pw12345a')
        response = self.client.post(
            self.url, data=json.dumps({'data': 'not an object'}), content_type='application/json',
        )
        self.assertEqual(response.status_code, 400)

    def test_post_rejects_invalid_json(self):
        self.client.login(username='lc_user_a', password='pw12345a')
        response = self.client.post(self.url, data='not json', content_type='application/json')
        self.assertEqual(response.status_code, 400)

    def test_login_view_rejects_wrong_password(self):
        response = self.client.post(reverse('life_compass:login'), data={'username': 'lc_user_a', 'password': 'wrong'})
        self.assertEqual(response.status_code, 200)
        self.assertFalse(response.context['user'].is_authenticated)
