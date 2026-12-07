"""Blocs for World Ledger: groups of economies added together and scored
against the country cohort, shown beside it but never ranked within it.

The simple method: every measure is built from the members' own values, as if
the bloc were a country whose numbers are the members' combined. Totals are
summed; rates and shares are averaged with the weight that makes them add up
(GDP for shares of GDP, population for shares of people, exports for trade
quality); growth is rebuilt year by year from the members' growth, so the
bloc's volatility is its own, not an average of its members'; and network
breadth (trade partners, export products) is recomputed from the members'
combined flows. Trade between members still counts as trade, which is the
simple method's known flattery of a close-knit bloc's trade measures.

Membership is as of the scoring window's end year (2025). Changes since are
deliberately not applied retroactively.
"""
import math
import statistics

BLOCS = {
    'EU': {
        'name': 'European Union',
        'members': [
            'AUT', 'BEL', 'BGR', 'HRV', 'CYP', 'CZE', 'DNK', 'EST', 'FIN', 'FRA', 'DEU', 'GRC', 'HUN', 'IRL',
            'ITA', 'LVA', 'LTU', 'LUX', 'MLT', 'NLD', 'POL', 'PRT', 'ROU', 'SVK', 'SVN', 'ESP', 'SWE',
        ],
    },
    'USMCA': {'name': 'United States, Mexico and Canada', 'members': ['USA', 'MEX', 'CAN']},
    'G7': {'name': 'Group of Seven', 'members': ['CAN', 'FRA', 'DEU', 'ITA', 'JPN', 'GBR', 'USA']},
    'BRICS': {
        'name': 'BRICS',
        # Saudi Arabia was invited in 2024 but has not confirmed membership, so it is left out.
        'members': ['BRA', 'RUS', 'IND', 'CHN', 'ZAF', 'EGY', 'ETH', 'IRN', 'ARE', 'IDN'],
    },
    'ASEAN': {
        'name': 'ASEAN',
        'members': ['BRN', 'KHM', 'IDN', 'LAO', 'MYS', 'MMR', 'PHL', 'SGP', 'THA', 'VNM', 'TLS'],
    },
    'GCC': {'name': 'Gulf Cooperation Council', 'members': ['SAU', 'ARE', 'QAT', 'KWT', 'OMN', 'BHR']},
    # Venezuela is suspended, so it is left out; Bolivia became a full member in 2024.
    'MERCOSUR': {'name': 'Mercosur', 'members': ['ARG', 'BRA', 'PRY', 'URY', 'BOL']},
}

# A bloc measure is only built when the members reporting it hold at least
# this share of the bloc's GDP at PPP.
MIN_COVERAGE = 0.9

SUM = 'sum'
GROWTH = 'growth'
NETWORK = 'network'

# How each measure combines across members: SUM, GROWTH (rebuilt from the
# yearly series), NETWORK (recomputed from combined flows), 'reserve_cover',
# or the name of the weight for a weighted average.
RULES = {
    'gdp_ppp': SUM, 'household_consumption': SUM, 'gdp_current': SUM, 'manufacturing_usd': SUM,
    'industry_usd': SUM, 'population': SUM, 'reserves_usd': SUM, 'working_age_population': SUM,
    'urban_population': SUM, 'atlas_exports': SUM, 'atlas_imports': SUM, 'resource_exports': SUM,
    'labor_force': SUM, 'fdi_outflows_usd': SUM, 'primary_income_receipts': SUM,
    'patent_apps_resident': SUM, 'ip_royalty_receipts': SUM, 'journal_articles': SUM,
    'armed_forces_personnel': SUM,
    'gdp_growth': GROWTH, 'gdp_per_capita_growth': GROWTH, 'recent_growth': GROWTH, 'growth_volatility': GROWTH,
    'trade_diversity': NETWORK, 'product_diversity': NETWORK, 'resource_product_diversity': NETWORK,
    'reserve_import_cover': 'reserve_cover',
    # shares of GDP add up with GDP at market prices as the weight
    'investment': 'gdp_current', 'gross_savings': 'gdp_current', 'fdi_inflows': 'gdp_current',
    'current_account': 'gdp_current', 'manufacturing_share': 'gdp_current', 'resource_rents': 'gdp_current',
    'credit_private_gdp': 'gdp_current', 'market_cap_gdp': 'gdp_current', 'stocks_traded_gdp': 'gdp_current',
    'fdi_outflows_gdp': 'gdp_current', 'rd_expenditure_gdp': 'gdp_current',
    'military_expenditure_gdp': 'gdp_current',
    # price, institutional and efficiency measures weighted by economic size
    'inflation': 'gdp_ppp', 'government_effectiveness': 'gdp_ppp', 'regulatory_quality': 'gdp_ppp',
    'wgi_rule_of_law': 'gdp_ppp', 'wgi_control_corruption': 'gdp_ppp', 'wgi_political_stability': 'gdp_ppp',
    'energy_intensity': 'gdp_ppp',
    # shares of people add up with population as the weight
    'working_age': 'population', 'youth_share': 'population', 'population_growth': 'population',
    'broadband': 'population', 'elec_consumption_pc': 'population', 'elec_access': 'population',
    'energy_use_pcap': 'population', 'researchers_per_million': 'population',
    'tertiary_enrollment': 'population',
    # trade quality weighted by what each member sells
    'eci': 'atlas_exports', 'hightech_exports': 'atlas_exports', 'lpi_overall': 'atlas_exports',
    'lpi_infrastructure': 'atlas_exports', 'lpi_intl_shipments': 'atlas_exports',
    # energy mix weighted by how much energy or electricity each member uses
    'renewable_energy_share': 'energy_total', 'renew_electricity_output': 'electricity_total',
}


def _weight(values, name):
    if name == 'energy_total':
        a, b = values.get('energy_use_pcap'), values.get('population')
        return a['raw'] * b['raw'] if a and b else None
    if name == 'electricity_total':
        a, b = values.get('elec_consumption_pc'), values.get('population')
        return a['raw'] * b['raw'] if a and b else None
    item = values.get(name)
    return item['raw'] if item else None


def _period(items):
    """Combined period metadata for a bloc value from its members' values."""
    years = [item['year'] for item in items if 'year' in item]
    if years:
        return {'year': min(years), 'observations': 1}
    return {
        'start_year': min(item.get('start_year', 0) for item in items),
        'end_year': max(item.get('end_year', 0) for item in items),
        'observations': min(item.get('observations', 1) for item in items),
    }


def _inverse_herfindahl(values):
    total = sum(values)
    if not total:
        return 0
    return 1 / sum((value / total) ** 2 for value in values)


def build_bloc_values(members, prepared, observations, atlas, valid_iso3s, indicators, is_valid, window):
    """Every measure the bloc can support, keyed like a country's prepared
    values, plus the coverage of each. Measures below MIN_COVERAGE are left
    out, exactly as a country lacking a measure would be."""
    start_year, end_year, min_observations = window
    present = [iso3 for iso3 in members if iso3 in prepared and prepared[iso3].get('gdp_ppp')]
    bloc_gdp = sum(prepared[iso3]['gdp_ppp']['raw'] for iso3 in present)
    if not bloc_gdp:
        return {}

    def coverage(reporting):
        return sum(prepared[iso3]['gdp_ppp']['raw'] for iso3 in reporting if iso3 in present) / bloc_gdp

    def valid_members(key):
        return [
            iso3 for iso3 in present
            if key in prepared[iso3] and is_valid(prepared[iso3][key], indicators[key])
        ]

    def finish(key, raw, reporting, period):
        share = coverage(reporting)
        if share < MIN_COVERAGE or raw is None or not math.isfinite(raw):
            return
        estimated = [iso3 for iso3 in reporting if prepared[iso3].get(key, {}).get('approximated')]
        value = {'raw': raw, **period, 'coverage': round(share, 4), 'members_reporting': len(reporting)}
        if estimated:
            value['approximated'] = True
            value['approximation_method'] = 'Includes Compatriot Estimation Method values for some members'
            value['approximation_basis'] = estimated
        values[key] = value

    values = {}
    for key, rule in RULES.items():
        if key not in indicators or rule in (GROWTH, NETWORK, 'reserve_cover'):
            continue
        reporting = valid_members(key)
        if not reporting:
            continue
        items = [prepared[iso3][key] for iso3 in reporting]
        if rule == SUM:
            finish(key, sum(item['raw'] for item in items), reporting, _period(items))
            continue
        weighted = [(prepared[iso3][key]['raw'], _weight(prepared[iso3], rule)) for iso3 in reporting]
        weighted = [(value, weight) for value, weight in weighted if weight]
        weight_total = sum(weight for _, weight in weighted)
        if not weight_total:
            continue
        reporting = [iso3 for iso3 in reporting if _weight(prepared[iso3], rule)]
        finish(key, sum(value * weight for value, weight in weighted) / weight_total, reporting, _period(items))

    _add_growth(values, present, prepared, observations, coverage, start_year, end_year, min_observations)
    _add_networks(values, members, present, prepared, atlas, valid_iso3s, coverage, finish)
    if 'reserves_usd' in values and 'atlas_imports' in values:
        reporting = [
            iso3 for iso3 in present
            if prepared[iso3].get('reserves_usd') and prepared[iso3].get('atlas_imports')
        ]
        finish(
            'reserve_import_cover',
            sum(prepared[iso3]['reserves_usd']['raw'] for iso3 in reporting)
            / sum(prepared[iso3]['atlas_imports']['raw'] for iso3 in reporting),
            reporting, {'year': min(values['reserves_usd']['year'], values['atlas_imports']['year']), 'observations': 1},
        )
    return values


def _add_growth(values, present, prepared, observations, coverage, start_year, end_year, min_observations):
    """The bloc's own yearly growth: each year, its members' growth weighted by
    their GDP at PPP, kept only for years the reporting members cover enough
    of the bloc. Mean, recent mean and volatility then come from that series,
    so a bloc of members whose cycles offset each other is steadier than any
    of them, as it really is."""
    for series_key, mean_key in (('gdp_growth', 'gdp_growth'), ('gdp_per_capita_growth', 'gdp_per_capita_growth')):
        series = []
        for year in range(start_year, end_year + 1):
            points = []
            for iso3 in present:
                match = [item['value'] for item in observations.get(iso3, {}).get(series_key, []) if item['year'] == year]
                if match:
                    points.append((iso3, match[0]))
            if not points or coverage([iso3 for iso3, _ in points]) < MIN_COVERAGE:
                continue
            weights = {iso3: prepared[iso3]['gdp_ppp']['raw'] for iso3, _ in points}
            total = sum(weights.values())
            series.append((year, sum(value * weights[iso3] for iso3, value in points) / total, coverage([i for i, _ in points])))
        if len(series) < min_observations:
            continue
        lowest = round(min(share for _, _, share in series), 4)
        period = {'start_year': series[0][0], 'end_year': series[-1][0], 'observations': len(series), 'coverage': lowest}
        values[mean_key] = {'raw': statistics.fmean(value for _, value, _ in series), **period}
        if series_key == 'gdp_growth':
            recent = series[-3:]
            values['recent_growth'] = {
                'raw': statistics.fmean(value for _, value, _ in recent), 'start_year': recent[0][0],
                'end_year': recent[-1][0], 'observations': len(recent), 'coverage': lowest,
            }
            values['growth_volatility'] = {'raw': statistics.pstdev(value for _, value, _ in series), **period}


def _add_networks(values, members, present, prepared, atlas, valid_iso3s, coverage, finish):
    """Trade-partner and export-product breadth from the members' combined
    flows. In the simple method a member is also a partner of the others."""
    locations = atlas['locations_by_id']
    partners, products = {}, {}
    reporting = []
    for iso3 in present:
        if not prepared[iso3].get('trade_diversity'):
            continue
        reporting.append(iso3)
        for edge in atlas['bilateral'].get(iso3, []):
            if edge['value'] > 0 and locations.get(edge['partner_id'], {}).get('iso3Code') in valid_iso3s:
                partners[edge['partner_id']] = partners.get(edge['partner_id'], 0) + edge['value']
        for product_id, value in atlas['products'].get(iso3, {}).items():
            if value > 0:
                products[product_id] = products.get(product_id, 0) + value
    if not reporting:
        return
    year = {'year': prepared[reporting[0]]['trade_diversity']['year'], 'observations': 1}
    finish('trade_diversity', _inverse_herfindahl(list(partners.values())), reporting, year)
    finish('product_diversity', _inverse_herfindahl(list(products.values())), reporting, year)
    resources = [value for product_id, value in products.items() if product_id in atlas['natural_resource_products']]
    finish('resource_product_diversity', _inverse_herfindahl(resources), reporting, year)


def bloc_trade_links(members, atlas, valid_iso3s):
    """The bloc's six largest export destinations outside the bloc."""
    locations = atlas['locations_by_id']
    member_set = set(members)
    totals = {}
    for iso3 in members:
        for edge in atlas['bilateral'].get(iso3, []):
            location = locations.get(edge['partner_id'], {})
            code = location.get('iso3Code')
            if code in valid_iso3s and code not in member_set and not location.get('formerCountry'):
                totals[edge['partner_id']] = totals.get(edge['partner_id'], 0) + edge['value']
    total = sum(totals.values())
    links = []
    for partner_id, value in sorted(totals.items(), key=lambda item: item[1], reverse=True)[:6]:
        location = locations[partner_id]
        links.append({
            'iso3': location['iso3Code'], 'name': location.get('nameShortEn') or location['iso3Code'],
            'value': round(value, 2), 'share': round(value / total, 5) if total else 0,
        })
    return links
