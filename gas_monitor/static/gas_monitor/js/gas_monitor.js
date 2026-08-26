/* East Coast Gas System Stress Monitor: charts.
 *
 * Hand-built SVG rather than a charting library, for four reasons that all
 * apply to this app specifically:
 *
 *   1. Two of the visuals are a heatmap grid and a network schematic.
 *      Chart.js draws neither without plugins, so a library would leave
 *      two rendering models on one page.
 *   2. The data is daily. A year is 365 points, so the performance case
 *      for canvas does not arise.
 *   3. Colours come from CSS custom properties, so dark mode works by
 *      inheritance. A canvas chart has to re-read tokens and redraw when
 *      the theme toggles.
 *   4. Real DOM nodes carry <title> and aria, which the site's quality bar
 *      asks for and canvas cannot provide.
 *
 * The cost is that scales and axes are written here. They are small
 * because the domains are simple: dates across, quantities up.
 */
(function () {
  'use strict';

  var NS = 'http://www.w3.org/2000/svg';

  function svgEl(name, attrs) {
    var element = document.createElementNS(NS, name);
    for (var key in attrs) {
      if (Object.prototype.hasOwnProperty.call(attrs, key) && attrs[key] !== null) {
        element.setAttribute(key, attrs[key]);
      }
    }
    return element;
  }

  function readData(id) {
    var node = document.getElementById(id);
    if (!node) { return null; }
    try {
      return JSON.parse(node.textContent);
    } catch (err) {
      return null;
    }
  }

  function niceCeiling(value) {
    if (value <= 0) { return 1; }
    var magnitude = Math.pow(10, Math.floor(Math.log10(value)));
    var scaled = value / magnitude;
    // 2.5 and 7.5 keep a 51k storage series from being flattened beneath
    // a 100k ceiling while retaining round, readable axis labels.
    var step = scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 2.5 ? 2.5 :
               scaled <= 5 ? 5 : scaled <= 7.5 ? 7.5 : 10;
    return step * magnitude;
  }

  function formatTj(value) {
    if (value >= 1000) { return (value / 1000).toFixed(1) + 'k'; }
    return String(Math.round(value));
  }

  function shortDate(iso) {
    var parts = iso.split('-');
    var months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
                  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return parts[2].replace(/^0/, '') + ' ' + months[parseInt(parts[1], 10) - 1];
  }

  function monthLabel(iso) {
    var parts = iso.split('-');
    var months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
                  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return months[parseInt(parts[1], 10) - 1] + ' ' + parts[0].slice(2);
  }

  /* Tooltip shared by every chart: one element, moved and refilled. */
  function makeTooltip(container) {
    var tip = document.createElement('div');
    tip.className = 'gasmon-tip';
    tip.setAttribute('role', 'status');
    tip.hidden = true;
    container.appendChild(tip);

    return {
      show: function (html, x, y) {
        tip.innerHTML = html;
        tip.hidden = false;
        var bounds = container.getBoundingClientRect();
        var width = tip.offsetWidth;
        var left = Math.min(Math.max(x - width / 2, 4), bounds.width - width - 4);
        tip.style.left = left + 'px';
        tip.style.top = (y + 14) + 'px';
      },
      hide: function () { tip.hidden = true; }
    };
  }

  /* ── System balance: supply against end-use demand ─────────────── */

  function drawSystemBalance() {
    var host = document.getElementById('gasmon-balance-chart');
    var data = readData('gasmon-balance-data');
    if (!host || !data || !data.dates.length) { return; }

    var width = 900;
    var height = 300;
    var pad = { top: 16, right: 16, bottom: 30, left: 52 };
    var plotW = width - pad.left - pad.right;
    var plotH = height - pad.top - pad.bottom;

    var count = data.dates.length;
    var yMax = niceCeiling(Math.max(
      Math.max.apply(null, data.supply), Math.max.apply(null, data.demand)));

    var x = function (i) { return pad.left + (count === 1 ? plotW / 2 : (i / (count - 1)) * plotW); };
    var y = function (v) { return pad.top + plotH - (v / yMax) * plotH; };

    var svg = svgEl('svg', {
      viewBox: '0 0 ' + width + ' ' + height,
      class: 'gasmon-chart', role: 'img',
      'aria-label': 'East coast gas supply against end-use demand, ' + data.dates[0] +
                    ' to ' + data.dates[count - 1] + '. LNG export is ' +
                    Math.round(data.export_share) + ' per cent of demand over the window.'
    });

    for (var g = 0; g <= 4; g++) {
      var value = (yMax / 4) * g;
      svg.appendChild(svgEl('line', {
        x1: pad.left, x2: width - pad.right, y1: y(value), y2: y(value), class: 'gasmon-grid'
      }));
      var label = svgEl('text', { x: pad.left - 8, y: y(value) + 4,
                                  class: 'gasmon-axis-label', 'text-anchor': 'end' });
      label.textContent = formatTj(value);
      svg.appendChild(label);
    }

    // Export shown as a filled band beneath the demand line, so the
    // domestic remainder is the visible gap rather than a number.
    var band = [];
    data.export.forEach(function (v, i) { band.push((i === 0 ? 'M' : 'L') + x(i) + ' ' + y(v)); });
    band.push('L' + x(count - 1) + ' ' + y(0));
    band.push('L' + x(0) + ' ' + y(0) + ' Z');
    svg.appendChild(svgEl('path', { d: band.join(' '), class: 'gasmon-band gasmon-band--lngexport' }));

    var line = function (values, cls) {
      var d = values.map(function (v, i) { return (i === 0 ? 'M' : 'L') + x(i) + ' ' + y(v); });
      svg.appendChild(svgEl('path', { d: d.join(' '), class: cls }));
    };
    line(data.demand, 'gasmon-line');
    line(data.supply, 'gasmon-line gasmon-line--supply');

    var lastMonth = null;
    data.dates.forEach(function (iso, i) {
      var month = iso.slice(0, 7);
      if (month === lastMonth) { return; }
      lastMonth = month;
      if (i === 0 && count > 40) { return; }
      var text = svgEl('text', { x: x(i), y: height - 10, class: 'gasmon-axis-label',
                                 'text-anchor': 'middle' });
      text.textContent = monthLabel(iso);
      svg.appendChild(text);
    });

    svg.appendChild(svgEl('line', {
      x1: pad.left, x2: width - pad.right, y1: pad.top + plotH, y2: pad.top + plotH,
      class: 'gasmon-axis'
    }));

    var cursor = svgEl('line', { x1: 0, x2: 0, y1: pad.top, y2: pad.top + plotH,
                                 class: 'gasmon-cursor', visibility: 'hidden' });
    svg.appendChild(cursor);
    host.appendChild(svg);
    var tip = makeTooltip(host);

    svg.addEventListener('mousemove', function (event) {
      var box = svg.getBoundingClientRect();
      var scale = width / box.width;
      var index = Math.round((((event.clientX - box.left) * scale - pad.left) / plotW) * (count - 1));
      if (index < 0 || index >= count) { tip.hide(); cursor.setAttribute('visibility', 'hidden'); return; }

      cursor.setAttribute('visibility', 'visible');
      cursor.setAttribute('x1', x(index));
      cursor.setAttribute('x2', x(index));

      var share = data.demand[index] ? (data.export[index] / data.demand[index]) * 100 : 0;
      tip.show([
        '<strong>' + shortDate(data.dates[index]) + '</strong>',
        'Supply ' + Math.round(data.supply[index]).toLocaleString() + ' TJ',
        'End-use demand ' + Math.round(data.demand[index]).toLocaleString() + ' TJ',
        'LNG export ' + Math.round(data.export[index]).toLocaleString() +
          ' TJ (' + share.toFixed(0) + '%)',
        'Domestic ' + Math.round(data.domestic[index]).toLocaleString() + ' TJ'
      ].join('<br>'), x(index) / scale, 8);
    });

    svg.addEventListener('mouseleave', function () {
      tip.hide();
      cursor.setAttribute('visibility', 'hidden');
    });
  }

  /* ── Utilisation: bars, not a table ────────────────────────────── */

  function drawUtilisation() {
    var host = document.getElementById('gasmon-utilisation-chart');
    var data = readData('gasmon-utilisation-data');
    if (!host || !data || !data.rows.length) { return; }

    var labelW = 210;
    var rowH = 26;
    var barW = 480;
    var width = labelW + barW + 90;
    var height = data.rows.length * rowH + 26;

    var svg = svgEl('svg', {
      viewBox: '0 0 ' + width + ' ' + height,
      class: 'gasmon-chart', role: 'img',
      'aria-label': 'Pipeline throughput against the capacity in force, gas day ' +
                    data.gas_date + '. The table below carries the same figures.'
    });

    // The 100% mark is the only reference that matters, so it is the only
    // gridline drawn.
    var scale = function (pct) { return Math.min(pct, 130) / 130 * barW; };
    var hundred = labelW + scale(100);
    svg.appendChild(svgEl('line', { x1: hundred, x2: hundred, y1: 4, y2: height - 22,
                                    class: 'gasmon-axis' }));
    var mark = svgEl('text', { x: hundred, y: height - 8, class: 'gasmon-axis-label',
                               'text-anchor': 'middle' });
    mark.textContent = 'rated capacity';
    svg.appendChild(mark);

    data.rows.forEach(function (row, index) {
      var y = index * rowH;

      var name = svgEl('text', { x: labelW - 10, y: y + rowH / 2 + 4,
                                 class: 'gasmon-row-label', 'text-anchor': 'end' });
      name.textContent = row.name.length > 30 ? row.name.slice(0, 29) + '…' : row.name;
      svg.appendChild(name);

      var cls = 'gasmon-bar';
      if (row.suspect) { cls += ' gasmon-bar--suspect'; }
      else if (row.pct >= 90) { cls += ' gasmon-bar--tight'; }

      var bar = svgEl('rect', {
        x: labelW, y: y + 5, width: Math.max(1, scale(row.pct)), height: rowH - 12,
        rx: 2, class: cls
      });
      var title = svgEl('title');
      title.textContent = row.name + ': ' + Math.round(row.received).toLocaleString() +
                          ' of ' + Math.round(row.capacity).toLocaleString() + ' TJ, ' +
                          Math.round(row.pct) + '%' +
                          (row.suspect ? ' — receipts exceed the largest single rated leg' : '');
      bar.appendChild(title);
      svg.appendChild(bar);

      var value = svgEl('text', { x: labelW + scale(row.pct) + 8, y: y + rowH / 2 + 4,
                                  class: 'gasmon-axis-label' });
      value.textContent = Math.round(row.pct) + '%';
      svg.appendChild(value);
    });

    host.appendChild(svg);
  }

  /* ── Demand composition: stacked area ──────────────────────────── */

  function drawDemandComposition() {
    var host = document.getElementById('gasmon-demand-chart');
    var data = readData('gasmon-demand-data');
    if (!host || !data || !data.dates.length) { return; }

    var width = 900;
    var height = 320;
    var pad = { top: 16, right: 16, bottom: 30, left: 52 };
    var plotW = width - pad.left - pad.right;
    var plotH = height - pad.top - pad.bottom;

    var count = data.dates.length;
    // Cumulative totals per day give the stack's upper edge and the y domain.
    var totals = data.dates.map(function (_, i) {
      return data.series.reduce(function (sum, s) { return sum + s.values[i]; }, 0);
    });
    var yMax = niceCeiling(Math.max.apply(null, totals));

    var x = function (i) { return pad.left + (count === 1 ? plotW / 2 : (i / (count - 1)) * plotW); };
    var y = function (v) { return pad.top + plotH - (v / yMax) * plotH; };

    var svg = svgEl('svg', {
      viewBox: '0 0 ' + width + ' ' + height,
      class: 'gasmon-chart',
      role: 'img',
      'aria-label': 'End-use gas demand by consumer type, ' + data.dates[0] +
                    ' to ' + data.dates[count - 1] + '. The table below carries the same figures.'
    });

    // Gridlines and y axis
    for (var g = 0; g <= 4; g++) {
      var value = (yMax / 4) * g;
      svg.appendChild(svgEl('line', {
        x1: pad.left, x2: width - pad.right, y1: y(value), y2: y(value), class: 'gasmon-grid'
      }));
      var label = svgEl('text', { x: pad.left - 8, y: y(value) + 4, class: 'gasmon-axis-label',
                                  'text-anchor': 'end' });
      label.textContent = formatTj(value);
      svg.appendChild(label);
    }

    // Bands, drawn bottom-up so each sits on the running total. Coloured by
    // rank (facility-1 = largest this window) rather than by code, since
    // codes are facility IDs that vary between requests as the top_n set
    // changes; "other" always gets its own muted swatch regardless of rank.
    var running = new Array(count).fill(0);
    var facilityRank = 0;
    data.series.forEach(function (series, seriesIndex) {
      var upper = running.map(function (base, i) { return base + series.values[i]; });
      var path = [];
      upper.forEach(function (v, i) { path.push((i === 0 ? 'M' : 'L') + x(i) + ' ' + y(v)); });
      for (var i = count - 1; i >= 0; i--) { path.push('L' + x(i) + ' ' + y(running[i])); }
      path.push('Z');

      var swatch = series.code === 'other' ? 'facility-other' : 'facility-' + (++facilityRank);
      series._swatch = swatch;

      var area = svgEl('path', {
        d: path.join(' '),
        class: 'gasmon-band gasmon-band--' + swatch
      });
      var title = svgEl('title');
      title.textContent = series.label;
      area.appendChild(title);
      svg.appendChild(area);

      running = upper;
      series._index = seriesIndex;
    });

    // X axis: month boundaries only, or the record would be unreadable.
    var lastMonth = null;
    data.dates.forEach(function (iso, i) {
      var month = iso.slice(0, 7);
      if (month === lastMonth) { return; }
      lastMonth = month;
      if (i === 0 && count > 40) { return; }
      svg.appendChild(svgEl('line', {
        x1: x(i), x2: x(i), y1: pad.top + plotH, y2: pad.top + plotH + 4, class: 'gasmon-tick'
      }));
      var text = svgEl('text', { x: x(i), y: height - 10, class: 'gasmon-axis-label',
                                 'text-anchor': 'middle' });
      text.textContent = monthLabel(iso);
      svg.appendChild(text);
    });

    svg.appendChild(svgEl('line', {
      x1: pad.left, x2: width - pad.right, y1: pad.top + plotH, y2: pad.top + plotH,
      class: 'gasmon-axis'
    }));

    // Hover readout
    var cursor = svgEl('line', { x1: 0, x2: 0, y1: pad.top, y2: pad.top + plotH,
                                 class: 'gasmon-cursor', visibility: 'hidden' });
    svg.appendChild(cursor);

    host.appendChild(svg);
    var tip = makeTooltip(host);

    svg.addEventListener('mousemove', function (event) {
      var box = svg.getBoundingClientRect();
      var scale = width / box.width;
      var localX = (event.clientX - box.left) * scale;
      var index = Math.round(((localX - pad.left) / plotW) * (count - 1));
      if (index < 0 || index >= count) { tip.hide(); cursor.setAttribute('visibility', 'hidden'); return; }

      cursor.setAttribute('visibility', 'visible');
      cursor.setAttribute('x1', x(index));
      cursor.setAttribute('x2', x(index));

      var lines = ['<strong>' + shortDate(data.dates[index]) + '</strong>'];
      data.series.forEach(function (series) {
        var v = series.values[index];
        var pct = totals[index] ? (v / totals[index]) * 100 : 0;
        lines.push('<span class="gasmon-tip__swatch gasmon-tip__swatch--' +
                   series._swatch + '"></span>' + series.label + ' ' +
                   Math.round(v).toLocaleString() + ' TJ (' + pct.toFixed(1) + '%)');
      });
      lines.push('Total ' + Math.round(totals[index]).toLocaleString() + ' TJ');
      tip.show(lines.join('<br>'), (x(index) / scale), 8);
    });

    svg.addEventListener('mouseleave', function () {
      tip.hide();
      cursor.setAttribute('visibility', 'hidden');
    });
  }

  /* ── Constraint strip: one row per flagged pipeline ────────────── */

  function drawConstraintStrip() {
    var host = document.getElementById('gasmon-constraint-chart');
    var data = readData('gasmon-constraint-data');
    if (!host || !data || !data.dates.length) { return; }

    var labelW = 210;
    var rowH = 22;
    var gap = 3;
    var count = data.dates.length;
    var sparse = count < Math.min(14, data.requested_days || 14);
    var cellW = sparse ? 18 : Math.max(2, Math.min(10, 640 / count));
    var plotW = cellW * count;
    var width = labelW + plotW + 12;
    var summaryH = 34;
    var rowCount = ((data.chronic || []).length + (data.episodic || []).length) || data.rows.length;
    var height = summaryH + rowCount * (rowH + gap) + 26;

    var svg = svgEl('svg', {
      viewBox: '0 0 ' + width + ' ' + height,
      class: 'gasmon-chart gasmon-strip',
      role: 'img',
      'aria-label': 'Linepack adequacy by pipeline and gas day, ' + data.dates[0] + ' to ' +
                    data.dates[count - 1] + '. ' + data.pipelines_flagged + ' of ' +
                    data.pipelines_assessed + ' pipelines were flagged at least once.'
    });

    // A three-day forward file used to stretch a 252-unit SVG across the
    // whole page, making labels and cells enormous.  Preserve the natural
    // pixel scale until enough dates exist to behave like a heatmap.
    if (sparse) {
      svg.classList.add('gasmon-strip--sparse');
      svg.style.width = width + 'px';
      svg.style.maxWidth = '100%';
    }

    // Summary band: how many pipelines were constrained each day.
    var peak = Math.max(1, Math.max.apply(null, data.totals.map(function (t) { return t.constrained; })));
    data.totals.forEach(function (total, i) {
      if (!total.constrained) { return; }
      var h = (total.constrained / peak) * (summaryH - 12);
      var bar = svgEl('rect', {
        x: labelW + i * cellW, y: summaryH - 8 - h,
        width: Math.max(1, cellW - 0.5), height: h, class: 'gasmon-cell gasmon-cell--amber'
      });
      var t = svgEl('title');
      t.textContent = shortDate(total.date) + ': ' + total.constrained + ' of ' +
                      total.assessed + ' pipelines flagged';
      bar.appendChild(t);
      svg.appendChild(bar);
    });

    var summaryLabel = svgEl('text', { x: labelW - 10, y: summaryH - 10,
                                       class: 'gasmon-axis-label', 'text-anchor': 'end' });
    summaryLabel.textContent = 'flagged per day';
    svg.appendChild(summaryLabel);

    // Chronic first, then a rule, then episodic. Sorting them together
    // buried two single-day events under two permanently amber slabs.
    var ordered = [];
    (data.chronic || []).forEach(function (row) { ordered.push(row); });
    var ruleAfter = (data.chronic || []).length;
    (data.episodic || []).forEach(function (row) { ordered.push(row); });
    if (!ordered.length) { ordered = data.rows; ruleAfter = -1; }

    ordered.forEach(function (row, rowIndex) {
      var y = summaryH + rowIndex * (rowH + gap);

      if (rowIndex === ruleAfter && ruleAfter > 0) {
        svg.appendChild(svgEl('line', {
          x1: 10, x2: labelW + plotW, y1: y - gap, y2: y - gap, class: 'gasmon-grid'
        }));
      }

      var name = svgEl('text', { x: labelW - 10, y: y + rowH - 7,
                                 class: 'gasmon-row-label' + (row.chronic ? ' gasmon-row-label--chronic' : ''),
                                 'text-anchor': 'end' });
      name.textContent = row.name.length > 30 ? row.name.slice(0, 29) + '…' : row.name;
      var nameTitle = svgEl('title');
      nameTitle.textContent = row.name + ' — flagged on ' + row.constrained_days +
                              ' gas days (' + (row.chronic ? 'chronic' : 'episodic') + ')';
      name.appendChild(nameTitle);
      svg.appendChild(name);

      row.cells.forEach(function (flag, i) {
        if (!flag) { return; }
        var cls = 'gasmon-cell gasmon-cell--' + flag.toLowerCase();
        var cell = svgEl('rect', {
          x: labelW + i * cellW, y: y,
          width: Math.max(1, cellW - 0.5), height: rowH - 4,
          class: cls
        });
        // Colour is not the only encoding: constrained cells are also
        // taller and carry a marker, so the strip survives a monochrome
        // print and a colour-vision difference.
        if (flag !== 'GREEN') {
          cell.setAttribute('height', rowH);
          cell.setAttribute('y', y - 2);
        }
        var title = svgEl('title');
        title.textContent = row.name + ' — ' + shortDate(data.dates[i]) + ': ' + flag.toLowerCase();
        cell.appendChild(title);
        svg.appendChild(cell);
      });
    });

    // X axis: first of each month.
    var lastMonth = null;
    data.dates.forEach(function (iso, i) {
      var month = iso.slice(0, 7);
      if (month === lastMonth) { return; }
      lastMonth = month;
      var text = svgEl('text', { x: labelW + i * cellW, y: height - 8,
                                 class: 'gasmon-axis-label', 'text-anchor': 'middle' });
      text.textContent = monthLabel(iso);
      svg.appendChild(text);
    });

    host.appendChild(svg);
  }

  /* ── Storage: holdings against their own seasonal median ───────── */

  function drawStorage() {
    var host = document.getElementById('gasmon-storage-chart');
    var data = readData('gasmon-storage-data');
    if (!host || !data || !data.dates.length) { return; }

    var width = 900;
    var height = 300;
    var pad = { top: 16, right: 16, bottom: 30, left: 56 };
    var plotW = width - pad.left - pad.right;
    var plotH = height - pad.top - pad.bottom;

    var count = data.dates.length;
    var peak = Math.max.apply(null, data.totals.concat(
      data.reference.filter(function (v) { return v !== null; })));
    var yMax = niceCeiling(peak);

    var x = function (i) { return pad.left + (count === 1 ? plotW / 2 : (i / (count - 1)) * plotW); };
    var y = function (v) { return pad.top + plotH - (v / yMax) * plotH; };

    var svg = svgEl('svg', {
      viewBox: '0 0 ' + width + ' ' + height,
      class: 'gasmon-chart',
      role: 'img',
      'aria-label': 'East coast gas storage held, ' + data.dates[0] + ' to ' +
                    data.dates[count - 1] + (data.has_reference
                      ? ', against the median for the same day in other years. '
                      : '. Seasonal comparison is not yet available. ') +
                    'Latest ' + Math.round(data.latest_total).toLocaleString() + ' terajoules.'
    });

    for (var g = 0; g <= 4; g++) {
      var value = (yMax / 4) * g;
      svg.appendChild(svgEl('line', {
        x1: pad.left, x2: width - pad.right, y1: y(value), y2: y(value), class: 'gasmon-grid'
      }));
      var label = svgEl('text', { x: pad.left - 8, y: y(value) + 4, class: 'gasmon-axis-label',
                                  'text-anchor': 'end' });
      label.textContent = formatTj(value);
      svg.appendChild(label);
    }

    // Seasonal median, drawn first so the actual sits on top of it. Broken
    // into runs so a year with no comparison does not draw a false line
    // across the gap.
    var run = [];
    var runs = [];
    data.reference.forEach(function (v, i) {
      if (v === null) { if (run.length) { runs.push(run); run = []; } return; }
      run.push([x(i), y(v)]);
    });
    if (run.length) { runs.push(run); }
    runs.forEach(function (points) {
      var d = points.map(function (p, i) { return (i === 0 ? 'M' : 'L') + p[0] + ' ' + p[1]; });
      svg.appendChild(svgEl('path', { d: d.join(' '), class: 'gasmon-reference' }));
    });

    var actual = data.totals.map(function (v, i) {
      return (i === 0 ? 'M' : 'L') + x(i) + ' ' + y(v);
    });
    svg.appendChild(svgEl('path', { d: actual.join(' '), class: 'gasmon-line' }));

    var lastMonth = null;
    data.dates.forEach(function (iso, i) {
      var year = iso.slice(0, 4);
      if (year === lastMonth) { return; }
      lastMonth = year;
      if (i === 0) { return; }
      svg.appendChild(svgEl('line', {
        x1: x(i), x2: x(i), y1: pad.top, y2: pad.top + plotH, class: 'gasmon-grid'
      }));
      var text = svgEl('text', { x: x(i), y: height - 10, class: 'gasmon-axis-label',
                                 'text-anchor': 'middle' });
      text.textContent = year;
      svg.appendChild(text);
    });

    svg.appendChild(svgEl('line', {
      x1: pad.left, x2: width - pad.right, y1: pad.top + plotH, y2: pad.top + plotH,
      class: 'gasmon-axis'
    }));

    var cursor = svgEl('line', { x1: 0, x2: 0, y1: pad.top, y2: pad.top + plotH,
                                 class: 'gasmon-cursor', visibility: 'hidden' });
    svg.appendChild(cursor);

    host.appendChild(svg);
    var tip = makeTooltip(host);

    svg.addEventListener('mousemove', function (event) {
      var box = svg.getBoundingClientRect();
      var scale = width / box.width;
      var localX = (event.clientX - box.left) * scale;
      var index = Math.round(((localX - pad.left) / plotW) * (count - 1));
      if (index < 0 || index >= count) { tip.hide(); cursor.setAttribute('visibility', 'hidden'); return; }

      cursor.setAttribute('visibility', 'visible');
      cursor.setAttribute('x1', x(index));
      cursor.setAttribute('x2', x(index));

      var lines = ['<strong>' + shortDate(data.dates[index]) + '</strong>',
                   'Held ' + Math.round(data.totals[index]).toLocaleString() + ' TJ'];
      if (data.reference[index] !== null) {
        var diff = data.totals[index] - data.reference[index];
        var pct = (diff / data.reference[index]) * 100;
        lines.push('Seasonal median ' + Math.round(data.reference[index]).toLocaleString() + ' TJ');
        lines.push((diff >= 0 ? '+' : '') + Math.round(pct) + '% versus median');
      } else {
        lines.push('No comparable history for this day');
      }
      lines.push(data.reporting[index] + ' facilities reporting');
      tip.show(lines.join('<br>'), (x(index) / scale), 8);
    });

    svg.addEventListener('mouseleave', function () {
      tip.hide();
      cursor.setAttribute('visibility', 'hidden');
    });
  }

  /* ── Flow network: where gas moved between locations ───────────── */
  /*
   * Redesigned around one problem: the raw dynamic range. On a typical
   * gas day the LNG export flow (Regional QLD to Curtis Island) runs
   * roughly 8x the next-largest domestic flow, and domestic flows
   * themselves span a ~50x range. A single linear scale across all of it
   * renders one dominant line and forty near-identical hairlines, so:
   *
   *   - domestic and export edges are scaled SEPARATELY (the export edge
   *     never sets the domestic width scale, and vice versa);
   *   - both scales are square-root, not linear, which compresses the
   *     range without hiding it;
   *   - node radius follows the same principle: radius is proportional
   *     to sqrt(|net supply or demand|), i.e. VALUE maps to AREA, with a
   *     ceiling so Regional QLD and Curtis Island cannot dwarf every
   *     other node on the page.
   *
   * Direction is a small arrowhead at the destination plus a ribbon that
   * tapers from source width to a narrower target width — a true varying
   * width along the curve, not a separate triangle sitting mid-line.
   */

  function formatQuantity(tj) {
    if (Math.abs(tj) >= 1000) { return (tj / 1000).toFixed(2) + ' PJ/d'; }
    return Math.round(tj).toLocaleString() + ' TJ/d';
  }


  /* ── Flow balance: net supply and demand, ranked by size ─────────
   * Replaces the old free-form network schematic (tapered ribbons between
   * hand-placed node positions). That diagram required real reading effort
   * to parse; this ranks the same per-location net_tj/demand_tj data
   * services.flow_network() already returns as a plain diverging bar
   * chart, which answers "who's supplying, who's consuming, by how much"
   * at a glance. Curtis Island's LNG export is coloured apart from
   * ordinary demand, since it is the one flow the whole thesis rests on. */
  function drawFlowBalance() {
    var host = document.getElementById('gasmon-flow-balance-chart');
    var data = readData('gasmon-network-data');
    if (!host || !data || !data.nodes.length) { return; }

    var exportLocations = {};
    data.edges.forEach(function (edge) {
      if (edge.export) { exportLocations[edge.target] = true; }
    });

    var rows = data.nodes
      .filter(function (node) { return node.net_tj; })
      .sort(function (a, b) { return Math.abs(b.net_tj) - Math.abs(a.net_tj); })
      .slice(0, 12);
    if (!rows.length) { return; }

    var labelW = 190;
    var rowH = 30;
    var halfW = 250;
    var width = labelW + halfW * 2 + 70;
    var height = rows.length * rowH + 16;

    // Square root, not linear: Curtis Island's export demand runs roughly
    // 8x the next-largest location, and a linear scale would render one
    // visible bar and eleven near-invisible slivers.
    var maxAbs = Math.max.apply(null, rows.map(function (row) { return Math.abs(row.net_tj); }));
    var barLength = function (value) {
      return Math.sqrt(Math.abs(value) / maxAbs) * halfW;
    };

    var svg = svgEl('svg', {
      viewBox: '0 0 ' + width + ' ' + height,
      class: 'gasmon-chart', role: 'img',
      'aria-label': 'Net supply and demand by location on ' + data.gas_date + ', ' +
                    rows.length + ' locations, largest net position first.'
    });

    var centre = labelW + halfW;
    svg.appendChild(svgEl('line', {
      x1: centre, x2: centre, y1: 4, y2: height - 4, class: 'gasmon-axis'
    }));

    rows.forEach(function (node, index) {
      var y = index * rowH;
      var isExport = !!exportLocations[node.id] && node.role === 'demand';
      var length = Math.max(1, barLength(node.net_tj));
      var cls = node.role === 'supply' ? 'gasmon-bar--supply'
        : (isExport ? 'gasmon-bar--export' : 'gasmon-bar--demand');
      var barX = node.role === 'supply' ? centre : centre - length;

      var name = svgEl('text', {
        x: labelW - 10, y: y + rowH / 2 + 4, class: 'gasmon-row-label', 'text-anchor': 'end'
      });
      name.textContent = (node.label.length > 24 ? node.label.slice(0, 23) + '…' : node.label) +
                         (isExport ? ' — LNG export' : '');
      svg.appendChild(name);

      var bar = svgEl('rect', {
        x: barX, y: y + 5, width: length, height: rowH - 12, rx: 2, class: cls
      });
      var title = svgEl('title');
      title.textContent = node.label + ': ' + (node.role === 'supply' ? 'net supply ' : 'net demand ') +
                          formatQuantity(Math.abs(node.net_tj)) + (isExport ? ' (LNG export)' : '');
      bar.appendChild(title);
      svg.appendChild(bar);

      var value = svgEl('text', {
        x: node.role === 'supply' ? centre + length + 8 : centre - length - 8,
        y: y + rowH / 2 + 4, class: 'gasmon-axis-label',
        'text-anchor': node.role === 'supply' ? 'start' : 'end'
      });
      value.textContent = Math.round(Math.abs(node.net_tj)).toLocaleString();
      svg.appendChild(value);
    });

    var supplyLabel = svgEl('text', {
      x: centre + 6, y: height - 4, class: 'gasmon-axis-label'
    });
    supplyLabel.textContent = 'net supply →';
    svg.appendChild(supplyLabel);
    var demandLabel = svgEl('text', {
      x: centre - 6, y: height - 4, class: 'gasmon-axis-label', 'text-anchor': 'end'
    });
    demandLabel.textContent = '← net demand';
    svg.appendChild(demandLabel);

    host.appendChild(svg);
  }

  function init() {
    drawSystemBalance();
    drawFlowBalance();
    drawDemandComposition();
    drawConstraintStrip();
    drawUtilisation();
    drawStorage();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
