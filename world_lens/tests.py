import json
from unittest import SkipTest

from django.test import SimpleTestCase
from django.urls import reverse

from .views import DATA_PATH, DATA_PATH_V2


class WorldLedgerDashboardTests(SimpleTestCase):
    def test_dashboard_renders_giga_dataset_and_visual_stories(self):
        response = self.client.get(reverse('world_lens:dashboard'))

        self.assertEqual(response.status_code, 200)
        self.assertContains(response, 'World Ledger')
        self.assertContains(response, 'Giga Dataset version 1.0')
        self.assertContains(response, 'What drives the ranking?')
        self.assertContains(response, 'Trade constellation')
        self.assertContains(response, 'Harvard Growth Lab Atlas of Economic Complexity')
        self.assertContains(response, 'world-lens-data')

    def test_giga_v1_uses_one_complete_48_economy_cohort(self):
        payload = json.loads(DATA_PATH.read_text(encoding='utf-8'))

        self.assertEqual(payload['meta']['product'], 'World Ledger')
        self.assertEqual(payload['meta']['dataset'], 'Giga Dataset version 1.0')
        self.assertEqual(payload['meta']['cohort_count'], 48)
        self.assertEqual(len(payload['countries']), 48)
        self.assertEqual(
            payload['meta']['models']['power']['components'],
            ['domestic_market', 'productive_base', 'trade_power', 'financial_buffer', 'population_base'],
        )
        self.assertIn('conversion_capacity', payload['meta']['models']['potential']['components'])
        self.assertIn('resource_optionality', payload['meta']['models']['potential']['components'])
        for pillar in payload['meta']['pillars'].values():
            self.assertEqual(len(pillar['inputs']), 3)
        for country in payload['countries']:
            self.assertEqual(set(country['models']), {'power', 'potential'})

    def test_china_and_india_are_in_the_strict_cohort(self):
        payload = json.loads(DATA_PATH.read_text(encoding='utf-8'))
        iso3_codes = {country['iso3'] for country in payload['countries']}

        self.assertIn('CHN', iso3_codes)
        self.assertIn('IND', iso3_codes)

    def test_trade_links_only_point_to_real_world_bank_economies(self):
        payload = json.loads(DATA_PATH.read_text(encoding='utf-8'))

        for country in payload['countries']:
            self.assertNotIn('USP', {link['iso3'] for link in country['trade_links']})

    def test_old_world_lens_url_redirects_to_world_ledger(self):
        response = self.client.get('/world-lens/')

        self.assertRedirects(response, reverse('world_lens:dashboard'), status_code=301)


class WorldLedgerGigaV2Tests(SimpleTestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        if not DATA_PATH_V2.is_file():
            raise SkipTest('Giga Dataset v2 has not been generated yet.')
        cls.payload = json.loads(DATA_PATH_V2.read_text(encoding='utf-8'))

    def test_dashboard_embeds_the_v2_dataset_and_switcher(self):
        response = self.client.get(reverse('world_lens:dashboard'))

        self.assertContains(response, 'world-lens-data-v2')
        self.assertContains(response, 'Giga v2')

    def test_giga_v2_expands_to_ten_pillars_per_model(self):
        self.assertEqual(self.payload['meta']['dataset'], 'Giga Dataset version 2.0')
        self.assertEqual(self.payload['meta']['cohort_count'], 60)
        self.assertEqual(len(self.payload['countries']), 60)
        self.assertEqual(len(self.payload['meta']['models']['power']['components']), 10)
        self.assertEqual(len(self.payload['meta']['models']['potential']['components']), 10)
        for pillar_key in self.payload['meta']['models']['power']['components'] + self.payload['meta']['models']['potential']['components']:
            self.assertEqual(len(self.payload['meta']['pillars'][pillar_key]['inputs']), 3)

    def test_china_and_india_remain_in_the_v2_cohort(self):
        iso3_codes = {country['iso3'] for country in self.payload['countries']}

        self.assertIn('CHN', iso3_codes)
        self.assertIn('IND', iso3_codes)

    def test_military_panel_is_present_and_unscored(self):
        for country in self.payload['countries']:
            self.assertIn('military', country)
            self.assertNotIn('military', country['models'])

    def test_sipri_is_declared_as_a_source(self):
        source_names = {source['name'] for source in self.payload['meta']['sources']}

        self.assertIn('SIPRI Arms Transfers Database', source_names)

    def test_approximated_values_are_explicitly_flagged(self):
        for country in self.payload['countries']:
            for model in country['models'].values():
                for component in model['components'].values():
                    for item in component['inputs'].values():
                        if item.get('approximated'):
                            self.assertIn('approximation_basis', item)
                            self.assertGreater(len(item['approximation_basis']), 0)


class MonthlyRefreshTests(SimpleTestCase):
    """The monthly server job writes to data/live; the page shows whichever
    copy is newer, and --guard refuses a refresh that looks wrong."""

    @staticmethod
    def dataset(generated_at, cohort, score_end=2025, atlas_year=2024, label='Giga Dataset version 1.0'):
        return {
            'meta': {
                'dataset': label, 'generated_at': generated_at, 'cohort_count': len(cohort),
                'score_end': score_end, 'atlas_year': atlas_year,
            },
            'countries': [{'iso3': code} for code in cohort],
        }

    def test_the_newer_copy_is_published(self):
        import tempfile
        from pathlib import Path
        from unittest import mock

        from . import views

        with tempfile.TemporaryDirectory() as folder:
            data_dir = Path(folder)
            (data_dir / 'live').mkdir()
            reviewed = self.dataset('2026-07-13T00:00:00+00:00', ['CHN', 'IND'])
            live = self.dataset('2026-12-01T00:00:00+00:00', ['CHN', 'IND', 'USA'])
            (data_dir / 'world_lens.json').write_text(json.dumps(reviewed), encoding='utf-8')
            with mock.patch.object(views, 'DATA_DIR', data_dir), mock.patch.object(views, 'LIVE_DIR', data_dir / 'live'):
                self.assertEqual(views.published_payload('world_lens.json'), reviewed)
                (data_dir / 'live' / 'world_lens.json').write_text(json.dumps(live), encoding='utf-8')
                self.assertEqual(views.published_payload('world_lens.json'), live)
                # a release shipping newer reviewed data takes over again
                newer = self.dataset('2027-01-15T00:00:00+00:00', ['CHN', 'IND'])
                (data_dir / 'world_lens.json').write_text(json.dumps(newer), encoding='utf-8')
                self.assertEqual(views.published_payload('world_lens.json'), newer)

    def test_guard_accepts_a_normal_refresh(self):
        from .management.commands.refresh_world_lens_data import Command

        cohort = ['CHN', 'IND'] + [f'C{n:02d}' for n in range(46)]
        moved = cohort[:-3] + ['N01', 'N02', 'N03']
        self.assertEqual(Command._guard_problems(self.dataset('b', moved), self.dataset('a', cohort, 2024)), [])
        self.assertEqual(Command._guard_problems(self.dataset('b', cohort), None), [])

    def test_guard_refuses_churn_regression_and_a_missing_china(self):
        from .management.commands.refresh_world_lens_data import Command

        cohort = ['CHN', 'IND'] + [f'C{n:02d}' for n in range(46)]
        churned = cohort[:-8] + [f'N{n:02d}' for n in range(8)]
        self.assertIn('leave the cohort', ' '.join(Command._guard_problems(self.dataset('b', churned), self.dataset('a', cohort))))
        older = self.dataset('b', cohort, score_end=2023)
        self.assertIn('backwards', ' '.join(Command._guard_problems(older, self.dataset('a', cohort))))
        no_china = self.dataset('b', ['USA'] + cohort[1:])
        self.assertIn('China or India', ' '.join(Command._guard_problems(no_china, self.dataset('a', cohort))))


class BlocTests(SimpleTestCase):
    """Blocs: members added together, scored against the country cohort,
    never ranked within it."""

    def test_blocs_are_scored_but_take_no_rank(self):
        for path in (DATA_PATH, DATA_PATH_V2):
            if not path.is_file():
                continue
            payload = json.loads(path.read_text(encoding='utf-8'))
            self.assertTrue(payload['blocs'])
            for bloc in payload['blocs']:
                self.assertTrue(bloc['bloc'])
                for model in bloc['models'].values():
                    self.assertIn('score', model)
                    self.assertNotIn('default_rank', model)
            # the cohort's ranks are still exactly 1..N, untouched by blocs
            ranks = sorted(c['models']['power']['default_rank'] for c in payload['countries'])
            self.assertEqual(ranks, list(range(1, payload['meta']['cohort_count'] + 1)))

    def test_bloc_values_add_up_and_respect_coverage(self):
        from . import blocs
        from .management.commands.refresh_world_lens_data import INDICATORS, Command

        def member(gdp, pop, inflation):
            return {
                'gdp_ppp': {'raw': gdp, 'year': 2025, 'observations': 1},
                'population': {'raw': pop, 'year': 2025, 'observations': 1},
                'inflation': {'raw': inflation, 'start_year': 2016, 'end_year': 2025, 'observations': 10},
            }

        prepared = {'AAA': member(900.0, 10.0, 2.0), 'BBB': member(100.0, 90.0, 12.0)}
        atlas = {'locations_by_id': {}, 'bilateral': {}, 'products': {}, 'natural_resource_products': set()}
        args = (prepared, {}, atlas, {'AAA', 'BBB'}, INDICATORS, Command._valid, (2016, 2025, 5))

        values = blocs.build_bloc_values(['AAA', 'BBB'], *args)
        self.assertEqual(values['gdp_ppp']['raw'], 1000.0)
        self.assertEqual(values['population']['raw'], 100.0)
        self.assertAlmostEqual(values['inflation']['raw'], 0.9 * 2.0 + 0.1 * 12.0)  # weighted by GDP

        # a measure reported only by members holding under 90% of bloc GDP is left out
        del prepared['BBB']['inflation']
        prepared['BBB']['gdp_ppp']['raw'] = 200.0
        values = blocs.build_bloc_values(['AAA', 'BBB'], *args)
        self.assertNotIn('inflation', values)
