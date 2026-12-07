document.addEventListener('DOMContentLoaded', function () {
  const $ = id => document.getElementById(id);

  const ring = $('sp-ring');
  const progress = $('sp-progress');
  const timeEl = $('sp-time');
  const phaseEl = $('sp-phase');
  const quoteEl = $('sp-quote');
  const pillEl = $('sp-begin');
  const calibrationEl = $('sp-calibration');
  const calibrationLinesEl = $('sp-calibration-lines');
  const guidedEl = $('sp-guided');
  const select = $('sp-audio-select');
  const audio = $('sp-audio');
  const statSessions = $('sp-stat-sessions');
  const recentDaysEl = $('sp-recent-days');

  const R = 110;
  const CIRC = 2 * Math.PI * R;
  progress.style.strokeDasharray = CIRC;

  // Signed-in users are database-only, full stop — clear any local demo
  // data left over from before they logged in (or from an earlier
  // anonymous visit on this browser) so it can never resurface and be
  // mistaken for real, synced history.
  if (window.STILLPOINT_AUTHENTICATED) {
    try { localStorage.removeItem('stillpoint.sessions'); } catch (e) { /* ignore */ }
  }

  let mode = 'master';
  let durationSec = 15 * 60;
  let remaining = durationSec;
  let running = false;
  let armed = false;
  let endAt = 0;
  let rafId = null;
  let completionTimer = null;
  let armTimer = null;
  let disarmTextTimer = null;
  let wakeLock = null;
  let bellTimers = [];

  // Inside the StillPoint Android app, the bells are played by a native
  // service instead (app-only native-bells.js defines this), so they ring
  // with the screen off. On the website this is always null.
  const nativeBells = window.StillPointNativeBells || null;
  // The app also signs in its own way: by a token kept on the phone
  // (app-only account.js), since its page is not on the website and can't
  // use the site's sign-in cookie. On the website this is always null.
  const account = window.StillPointAccount || null;

  // ── Bells. Two kinds, loaded once up front so they're ready by the time
  // anyone presses Begin:
  //   opening bells: each sit picks one at random and keeps it, so the bell
  //     that begins a sit is the bell that ends it. Played at full level.
  //   mark bells: a wider pool, one picked at random at each two-minute mark,
  //     all mastered to the same loudness and played well below the opening
  //     bell, so the start and end stay unmistakable.
  // If a recording hasn't finished loading, a synthesized tone stands in,
  // so a sit is never silently missing its bell.
  const OPENING_LEVEL = 1.0;
  const MARK_LEVEL = 0.5;
  let audioCtx = null;
  function decodeAll(urls) {
    return Promise.all((urls || []).map(url =>
      fetch(url)
        .then(r => r.arrayBuffer())
        .then(data => {
          audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
          return audioCtx.decodeAudioData(data);
        })
        .catch(() => null)
    ));
  }
  // index-aligned with STILLPOINT_OPENING_BELL_URLS, null where one failed,
  // so a sit's chosen index means the same bell after a reload
  let openingBuffers = [];
  let openingLoadPromise = null;
  function loadOpeningBowls() {
    if (!openingLoadPromise) openingLoadPromise = decodeAll(window.STILLPOINT_OPENING_BELL_URLS).then(b => { openingBuffers = b; });
    return openingLoadPromise;
  }
  loadOpeningBowls();

  let intervalBowlBuffers = [];
  let intervalBowlLoadPromise = null;
  function loadIntervalBowls() {
    if (!intervalBowlLoadPromise) intervalBowlLoadPromise = decodeAll(window.STILLPOINT_INTERVAL_BELL_URLS).then(b => { intervalBowlBuffers = b.filter(Boolean); });
    return intervalBowlLoadPromise;
  }
  loadIntervalBowls();

  // This sit's opening bell, as an index into the opening list.
  let sitBell = 0;
  function pickSitBell() {
    const n = (window.STILLPOINT_OPENING_BELL_URLS || []).length;
    sitBell = n ? Math.floor(Math.random() * n) : 0;
  }

  // Shared playback for any decoded bowl buffer: tiny fades at each end
  // guard against a click at the sample boundary (the recording's own
  // strike-and-decay already does the "soft start, slow fade" shape).
  function playBowlBuffer(buffer, peak) {
    const now = audioCtx.currentTime;
    const source = audioCtx.createBufferSource();
    const gain = audioCtx.createGain();
    source.buffer = buffer;
    source.connect(gain);
    gain.connect(audioCtx.destination);
    const fadeOutStart = Math.max(0, buffer.duration - 0.3);
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.01);
    gain.gain.setValueAtTime(peak, now + fadeOutStart);
    gain.gain.linearRampToValueAtTime(0, now + buffer.duration);
    source.start(now);
  }

  // Fallback only — four inharmonic partials, each a pair of oscillators a
  // fraction of a Hz apart so the pair slowly beats against itself, soft
  // swell in, slow fade over ~12s.
  function synthesizedChime() {
    const now = audioCtx.currentTime;
    const duration = 12;
    const partials = [
      { freq: 220, gain: 0.30 },
      { freq: 396, gain: 0.16 },
      { freq: 583, gain: 0.10 },
      { freq: 887, gain: 0.06 }
    ];
    partials.forEach(({ freq, gain }) => {
      [-0.6, 0.6].forEach(detune => {
        const osc = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq + detune;
        osc.connect(g);
        g.connect(audioCtx.destination);
        g.gain.setValueAtTime(0.0001, now);
        g.gain.exponentialRampToValueAtTime(gain / 2, now + 3.2);
        g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
        osc.start(now);
        osc.stop(now + duration + 0.2);
      });
    });
  }

  function chime() {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      // this sit's bell; if that one failed to load, any opening bell that did
      const buffer = openingBuffers[sitBell] || openingBuffers.find(Boolean);
      if (buffer) { playBowlBuffer(buffer, OPENING_LEVEL); return; }
      synthesizedChime();
      loadOpeningBowls(); // in case the first attempt hasn't kicked off yet
    } catch (e) { /* audio not available: stay silent */ }
  }

  // A quieter, single-tone variant for interval bells during Master mode —
  // distinct from the start/end chime so it reads as a gentle marker, not
  // another completion signal. Used only as a fallback when none of the
  // recorded interval bowls have finished decoding yet.
  function softBell() {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.value = 528;
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.18, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 2.2);
      osc.start(now);
      osc.stop(now + 2.3);
    } catch (e) { /* audio not available: stay silent */ }
  }

  // Picks one of the mark bells at random (repeats allowed, so a long sit
  // sometimes hears the same one twice rather than a rotation a listener
  // could learn) and plays it at the steady, lower mark level. Falls back to the synthesized soft bell if the recordings
  // haven't finished loading.
  function intervalBell() {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (intervalBowlBuffers.length) {
        const buffer = intervalBowlBuffers[Math.floor(Math.random() * intervalBowlBuffers.length)];
        playBowlBuffer(buffer, MARK_LEVEL);
        return;
      }
      softBell();
      loadIntervalBowls(); // in case the first attempt hasn't kicked off yet
    } catch (e) { /* audio not available: stay silent */ }
  }

  // Every bell of a Master sit, chosen up front, for the native service:
  // the opening bell now, a random mark bell at each two minutes, and the
  // same opening bell again at the end.
  function nativePlan() {
    const opening = (window.STILLPOINT_OPENING_BELL_URLS || [])[sitBell];
    const marks = window.STILLPOINT_INTERVAL_BELL_URLS || [];
    const startAt = endAt - durationSec * 1000;
    const bells = [];
    if (opening && remaining >= durationSec - 1) bells.push({ at: Date.now(), url: opening, level: OPENING_LEVEL });
    for (let mark = 120; mark < durationSec; mark += 120) {
      const at = startAt + mark * 1000;
      if (at > Date.now() && marks.length) {
        bells.push({ at: at, url: marks[Math.floor(Math.random() * marks.length)], level: MARK_LEVEL });
      }
    }
    if (opening) bells.push({ at: endAt, url: opening, level: OPENING_LEVEL });
    return { endAt: endAt, bells: bells };
  }

  // Interval bells always run in Master mode, no toggle — scheduled from
  // the point a session (re)starts, not from a fixed session start, so
  // resuming after a pause only schedules whatever marks are still ahead
  // rather than replaying missed ones.
  function scheduleIntervalBells() {
    clearIntervalBells();
    if (nativeBells) return; // the native service already has them
    const intervalSec = 2 * 60;
    const elapsedAtStart = durationSec - remaining;
    for (let mark = intervalSec; mark < durationSec; mark += intervalSec) {
      if (mark <= elapsedAtStart) continue;
      const delayMs = (mark - elapsedAtStart) * 1000;
      bellTimers.push(setTimeout(() => { if (running) intervalBell(); }, delayMs));
    }
  }
  function clearIntervalBells() {
    bellTimers.forEach(id => clearTimeout(id));
    bellTimers = [];
  }

  // ── Screen wake lock ──
  // Best-effort: unsupported browsers just never acquire one, and the lock
  // is released automatically by the browser whenever the tab is hidden,
  // which the visibilitychange handler below re-acquires on return.
  // ── Fullscreen: compels focus on desktop/web-app use, where a browser
  // chrome full of tabs and bookmarks is one glance away from a session.
  // Skipped on touch-primary, narrow-viewport devices — mobile fullscreen
  // support is inconsistent (iOS Safari has none at all for non-video
  // elements) and the OS chrome there is already minimal, so there's
  // little to gain and a real risk of a jarring no-op or layout jump.
  function isMobileLike() {
    return window.matchMedia('(pointer: coarse)').matches && window.innerWidth < 768;
  }
  function enterFullscreenIfDesktop() {
    if (isMobileLike() || document.fullscreenElement) return;
    const request = document.documentElement.requestFullscreen;
    if (request) request.call(document.documentElement).catch(() => {});
  }
  function exitFullscreenIfActive() {
    if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
  }

  // ── Cursor auto-hide ──
  // A stationary mouse is a stray bit of chrome sitting on top of the
  // circle for the whole sit. `cursor: none` can't distinguish "resting"
  // from "gone", so this pairs it with a plain inactivity timer: any
  // pointer movement reveals it and restarts the clock; 2.5s of no
  // movement hides it again. Keyed to sp-focus specifically, so it never
  // touches the idle/setup screens where the cursor is still a normal
  // pointer for clicking calibration marks etc.
  const CURSOR_IDLE_MS = 2500;
  let cursorIdleTimer = null;
  function hideCursor() {
    document.body.classList.add('sp-cursor-idle');
  }
  function showCursor() {
    document.body.classList.remove('sp-cursor-idle');
    clearTimeout(cursorIdleTimer);
    if (document.body.classList.contains('sp-focus')) {
      cursorIdleTimer = setTimeout(hideCursor, CURSOR_IDLE_MS);
    }
  }
  function startCursorAutoHide() {
    clearTimeout(cursorIdleTimer);
    cursorIdleTimer = setTimeout(hideCursor, CURSOR_IDLE_MS);
  }
  function stopCursorAutoHide() {
    clearTimeout(cursorIdleTimer);
    document.body.classList.remove('sp-cursor-idle');
  }
  ['mousemove', 'mousedown', 'touchstart', 'keydown'].forEach(evt => {
    document.addEventListener(evt, showCursor, { passive: true });
  });

  async function acquireWakeLock() {
    if (nativeBells) return; // in the app the screen may sleep: the bells ring anyway
    if (!('wakeLock' in navigator)) return;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
    } catch (e) { /* wake lock unavailable (e.g. low battery): stay unlocked */ }
  }
  function releaseWakeLock() {
    if (!wakeLock) return;
    wakeLock.release().catch(() => {});
    wakeLock = null;
  }

  // ── Session history: localStorage always (anonymous demo fallback),
  // plus the server when signed in, so sessions survive across devices. ──
  function isoDateFor(date) {
    return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
  }
  function loadSessions() {
    try {
      const parsed = JSON.parse(localStorage.getItem('stillpoint.sessions') || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) { return []; }
  }
  function currentGuidedSessionId() {
    if (!select) return null;
    const opt = select.options[select.selectedIndex];
    return opt && opt.dataset.id ? opt.dataset.id : null;
  }
  let serverSessionDates = null;
  let serverSessions = null; // the full rows, kept for the rings
  // How each call to the sessions API proves who it is: the site's cookie
  // (plus its CSRF token when saving), or in the app its token.
  function signedRequest(init) {
    if (account) {
      init.credentials = 'omit';
      init.headers = Object.assign({}, init.headers, account.headers());
    } else {
      init.credentials = 'same-origin';
      if (init.method === 'POST') init.headers = Object.assign({}, init.headers, { 'X-CSRFToken': csrfToken() });
    }
    return init;
  }
  function fetchServerSessions() {
    if (!window.STILLPOINT_AUTHENTICATED || !window.STILLPOINT_SESSIONS_URL) return;
    fetch(window.STILLPOINT_SESSIONS_URL, signedRequest({ cache: 'no-store' }))
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        if (!data || !Array.isArray(data.sessions)) return;
        serverSessions = data.sessions;
        serverSessionDates = data.sessions.map(s => isoDateFor(new Date(s.completedAt)));
        renderStats();
        if (ringsOpen()) drawRings();
      })
      .catch(() => {});
  }

  // ── Saving a signed-in session reliably ──
  // A phone is where saves used to vanish: a sign-in that had quietly
  // expired, a reply lost on a weak signal, or a page the browser reloaded.
  // So a finished sit goes into a small outbox on this device first, and
  // leaves it only once the server confirms it. Anything still in the
  // outbox is retried on load, on return to the tab, and when the
  // connection comes back. The server ignores a repeat of the same sit.
  const OUTBOX_KEY = 'stillpoint.pending';
  const noticeEl = $('sp-notice');
  function readJson(key, fallback) {
    try {
      const value = JSON.parse(localStorage.getItem(key) || 'null');
      return value == null ? fallback : value;
    } catch (e) { return fallback; }
  }
  function writeJson(key, value) {
    try {
      if (value == null) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(value));
    } catch (e) { /* storage unavailable (private mode): nothing to keep */ }
  }
  function loadOutbox() {
    const list = readJson(OUTBOX_KEY, []);
    return Array.isArray(list) ? list : [];
  }
  // Read the CSRF token from its cookie at send time, not from the page: if
  // you signed in again in another tab, the token baked into this page has
  // been replaced and would be refused.
  function csrfToken() {
    const match = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
    return match ? decodeURIComponent(match[1]) : window.STILLPOINT_CSRF_TOKEN;
  }
  function setNotice(html) {
    if (!noticeEl) return;
    noticeEl.innerHTML = html || '';
    noticeEl.hidden = !html;
  }
  function describeOutbox(signedOut) {
    const waiting = loadOutbox().length;
    if (!waiting) { setNotice(''); return; }
    const what = waiting === 1 ? 'One session is' : waiting + ' sessions are';
    if (account && (signedOut || !window.STILLPOINT_AUTHENTICATED)) {
      setNotice(what + ' kept on this phone but not saved to your account yet. <button type="button" class="stillpoint__notice-link" data-sp-sign-in>Sign in</button> and it will save itself.');
    } else if (signedOut || !window.STILLPOINT_AUTHENTICATED) {
      const login = (window.STILLPOINT_LOGIN_URL || '/life-compass/login/') + '?next=' + encodeURIComponent(location.pathname);
      setNotice(what + ' kept on this device but not saved yet: you have been signed out here. <a href="' + login + '">Log in</a> and it will save itself.');
    } else {
      setNotice(what + ' kept on this device and will save as soon as the connection allows.');
    }
  }
  let flushing = false;
  async function flushOutbox() {
    if (flushing || !window.STILLPOINT_SESSIONS_URL) return;
    if (!window.STILLPOINT_AUTHENTICATED) { describeOutbox(true); return; }
    let outbox = loadOutbox();
    if (!outbox.length) { setNotice(''); fetchServerSessions(); return; }
    flushing = true;
    let signedOut = false;
    for (const entry of outbox.slice()) {
      let response;
      try {
        response = await fetch(window.STILLPOINT_SESSIONS_URL, signedRequest({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // lets a save finish as the page closes; the app's page isn't
          // closed that way, and its cross-site call can't use it
          keepalive: !account,
          body: JSON.stringify(entry)
        }));
      } catch (e) { break; } // offline: keep everything for the next try
      if (response.ok || response.status === 400) {
        // saved, or malformed and never going to be: either way it leaves
        outbox = loadOutbox().filter(item => item.completedAt !== entry.completedAt);
        writeJson(OUTBOX_KEY, outbox.length ? outbox : null);
      } else if (response.status === 401 || response.status === 403) {
        signedOut = true;
        break;
      } else {
        break; // the server is having a moment: try again later
      }
    }
    flushing = false;
    if (signedOut && account) account.signedOut();
    describeOutbox(signedOut);
    fetchServerSessions();
  }
  function recordSession(durationSeconds, sessionMode, completedAt, guidedSessionId) {
    const when = completedAt || new Date();
    if (window.STILLPOINT_AUTHENTICATED) {
      // Signed in: the database is the record; the outbox only holds a sit
      // until the database has it.
      const entry = {
        completedAt: when.toISOString(),
        durationSeconds: Math.round(durationSeconds),
        mode: sessionMode
      };
      const guidedId = sessionMode === 'student' ? (guidedSessionId || currentGuidedSessionId()) : null;
      if (guidedId) entry.guidedSessionId = guidedId;
      writeJson(OUTBOX_KEY, loadOutbox().concat([entry]));
      flushOutbox();
    } else {
      const sessions = loadSessions();
      // the whole sit, not just its day, so the app can move it into an
      // account if this phone signs in later
      sessions.push({
        date: isoDateFor(when),
        completedAt: when.toISOString(),
        durationSeconds: Math.round(durationSeconds),
        mode: sessionMode
      });
      writeJson('stillpoint.sessions', sessions);
    }
    renderStats();
  }

  // ── A sit that outlives its page ──
  // Locking a phone or switching apps can let the browser throw the page
  // away mid-sit. The running Master session is kept on this device, so the
  // next visit either picks the countdown back up or, if the bell time has
  // already passed, records the sit that was completed. Closing or leaving
  // the page on purpose mid-sit is treated as ending early, as before.
  const ACTIVE_KEY = 'stillpoint.active';
  const RECOVER_WITHIN_MS = 12 * 60 * 60 * 1000;
  function saveActive() {
    if (mode !== 'master') return; // guided audio stops with its page, so there is nothing to recover
    writeJson(ACTIVE_KEY, { mode: 'master', endAt: endAt, durationSec: durationSec, bell: sitBell });
  }
  function clearActive() { writeJson(ACTIVE_KEY, null); }
  window.addEventListener('pagehide', event => {
    // persisted: the page is only being suspended (back/forward cache), so the sit continues
    if (running && !event.persisted) clearActive();
  });
  // A quieter alternative to a numeric streak: the last two days trail to
  // the left, today is the rightmost dot with nothing after it — filled in
  // if a session happened that day.
  const RECENT_DAY_OFFSETS = [2, 1, 0]; // two days ago, yesterday, today (rightmost)
  function renderStats() {
    if (!statSessions) return;
    // Signed-in: server data only, even mid-load (empty, not localStorage,
    // while the fetch is in flight) — a logged-in user's stats must never
    // be able to show local-only numbers.
    // A sit still in the outbox counts straight away: it happened, and it is
    // on its way to the server.
    const dates = window.STILLPOINT_AUTHENTICATED
      ? (serverSessionDates || []).concat(loadOutbox().map(entry => isoDateFor(new Date(entry.completedAt))))
      : loadSessions().map(s => s.date);
    statSessions.textContent = dates.length;
    if (!recentDaysEl) return;
    const days = new Set(dates);
    const dayEls = recentDaysEl.querySelectorAll('.sp-day');
    dayEls.forEach((el, index) => {
      const offset = RECENT_DAY_OFFSETS[index];
      const cursor = new Date();
      cursor.setDate(cursor.getDate() - offset);
      el.classList.toggle('is-done', days.has(isoDateFor(cursor)));
      el.classList.toggle('is-today', offset === 0);
    });
  }
  // ── The rings: a hidden record of sitting over time ──
  // Like a tree's growth rings, each week is one ring, the newest outermost,
  // and each day sat lights its seventh of that ring. No streaks, no score:
  // just the shape of the practice. Opened from a faint mark inside "How to
  // meditate", drawn in place, never a page of its own.
  const ringsTrigger = $('sp-rings-trigger');
  const ringsFigure = $('sp-rings');
  const ringsChart = $('sp-rings-chart');
  const ringsCaption = $('sp-rings-caption');
  const RING_WEEKS_MAX = 26;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  function ringsOpen() { return Boolean(ringsFigure && !ringsFigure.hidden); }
  // A fixed sample for judging the drawing: 20 sits over the last two months,
  // growing more regular lately. Only on a local server, via ?rings=demo.
  function sampleSits(add) {
    let seed = 20;
    const rand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
    const picked = new Set();
    while (picked.size < 20) {
      const back = Math.floor(Math.pow(rand(), 1.35) * 60); // nearer days more likely
      picked.add(back);
    }
    picked.forEach(back => {
      const d = new Date(); d.setDate(d.getDate() - back); d.setHours(7, 0, 0, 0);
      add(d, (8 + Math.round(rand() * 22)) * 60);
    });
  }
  function sittingDays() {
    // day key -> seconds sat that day (null where the length is not known)
    const days = new Map();
    const add = (date, seconds) => {
      const key = isoDateFor(date);
      const known = days.has(key) ? days.get(key) : 0;
      days.set(key, seconds == null || known == null ? null : known + seconds);
    };
    if (window.STILLPOINT_RINGS_DEMO) {
      sampleSits(add);
    } else if (window.STILLPOINT_AUTHENTICATED) {
      (serverSessions || []).forEach(s => add(new Date(s.completedAt), s.durationSeconds));
      loadOutbox().forEach(e => add(new Date(e.completedAt), e.durationSeconds));
    } else {
      loadSessions().forEach(s => add(new Date(s.date + 'T12:00:00'), typeof s.durationSeconds === 'number' ? s.durationSeconds : null));
    }
    return days;
  }
  function mondayOf(date) {
    const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return d;
  }
  function svgEl(name, attrs) {
    const el = document.createElementNS(SVG_NS, name);
    Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
    return el;
  }
  function pointAt(r, degrees) {
    const a = (degrees - 90) * Math.PI / 180;
    return [80 + r * Math.cos(a), 80 + r * Math.sin(a)];
  }
  function drawRings() {
    if (!ringsChart) return;
    ringsChart.textContent = '';
    if (window.STILLPOINT_AUTHENTICATED && serverSessions === null && !window.STILLPOINT_RINGS_DEMO) {
      ringsCaption.textContent = 'Gathering your sits…';
      return;
    }
    const days = sittingDays();
    const today = new Date();
    const thisMonday = mondayOf(today);
    const keys = [...days.keys()].sort();
    const earliest = keys.length ? mondayOf(new Date(keys[0] + 'T12:00:00')) : thisMonday;
    const limit = new Date(thisMonday); limit.setDate(limit.getDate() - 7 * (RING_WEEKS_MAX - 1));
    const firstMonday = earliest < limit ? limit : earliest;
    const weeks = Math.round((thisMonday - firstMonday) / (7 * 864e5)) + 1;
    const outer = 72, inner = 10;
    const step = weeks > 1 ? Math.min(9, (outer - inner) / (weeks - 1)) : 0;
    const ringR = w => outer - (weeks - 1 - w) * step; // w = 0 is the oldest week
    const slice = 360 / 7, gap = 4;
    let sits = 0, seconds = 0, lengthKnown = true;

    ringsChart.appendChild(svgEl('circle', { cx: 80, cy: 80, r: 2.2, class: 'sp-rings__seed' }));
    for (let w = 0; w < weeks; w++) {
      const r = ringR(w);
      ringsChart.appendChild(svgEl('circle', { cx: 80, cy: 80, r: r, class: 'sp-rings__guide' }));
      for (let d = 0; d < 7; d++) {
        const date = new Date(firstMonday); date.setDate(date.getDate() + w * 7 + d);
        if (date > today) break;
        const key = isoDateFor(date);
        if (!days.has(key)) continue;
        sits += 1;
        const sat = days.get(key);
        if (sat == null) lengthKnown = false; else seconds += sat;
        const [x0, y0] = pointAt(r, d * slice + gap / 2);
        const [x1, y1] = pointAt(r, (d + 1) * slice - gap / 2);
        const arc = svgEl('path', {
          d: `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r.toFixed(2)} ${r.toFixed(2)} 0 0 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`,
          class: 'sp-rings__day', pathLength: 1,
        });
        arc.style.animationDelay = (w * 55 + d * 8) + 'ms';
        // older weeks settle toward the centre, the recent ones glow
        arc.style.opacity = (weeks > 1 ? 0.28 + 0.72 * (w / (weeks - 1)) : 1).toFixed(2);
        // a thicker stroke where the ring has room; a longer sit is a little bolder
        const base = weeks > 1 ? Math.max(1.2, Math.min(4.2, step * 0.5)) : 4.2;
        const weight = sat == null ? 1 : Math.min(1.25, 0.8 + sat / 3600);
        arc.style.strokeWidth = (base * weight).toFixed(2);
        ringsChart.appendChild(arc);
      }
    }
    // today, a small open mark on the outermost ring
    const [tx, ty] = pointAt(outer, ((today.getDay() + 6) % 7 + 0.5) * slice);
    ringsChart.appendChild(svgEl('circle', { cx: tx.toFixed(2), cy: ty.toFixed(2), r: 2.4, class: 'sp-rings__today' }));

    const span = weeks === 1 ? 'this week' : `${weeks} weeks`;
    let line = sits ? `${sits} ${sits === 1 ? 'day' : 'days'} sat across ${span}` : 'Your first sit will draw the first ring.';
    if (window.STILLPOINT_RINGS_DEMO) line = 'Sample: ' + line;
    if (sits && lengthKnown && seconds) {
      const mins = Math.round(seconds / 60);
      line += ` · ${mins >= 60 ? Math.floor(mins / 60) + ' h ' + (mins % 60) + ' min' : mins + ' min'} of stillness`;
    }
    ringsCaption.innerHTML = '';
    ringsCaption.append(line);
    const note = document.createElement('small');
    note.textContent = 'Each ring is a week, the newest outermost.';
    ringsCaption.append(note);
  }
  // The rings open as a card floating over the guide text: closed by its
  // own button, by Escape (focus goes back to the mark), or a click outside.
  function setRings(open, { returnFocus = false } = {}) {
    ringsFigure.hidden = !open;
    ringsTrigger.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) drawRings(); // redrawn each time, so it grows in again
    else if (returnFocus) ringsTrigger.focus();
  }
  if (ringsTrigger && ringsFigure) {
    ringsTrigger.addEventListener('click', () => setRings(!ringsOpen()));
    const ringsClose = $('sp-rings-close');
    if (ringsClose) ringsClose.addEventListener('click', () => setRings(false, { returnFocus: true }));
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && ringsOpen()) setRings(false, { returnFocus: true });
    });
    document.addEventListener('click', e => {
      if (ringsOpen() && !ringsFigure.contains(e.target) && !ringsTrigger.contains(e.target)) setRings(false);
    });
  }

  flushOutbox(); // saves anything left from before, then loads the count
  window.addEventListener('online', flushOutbox);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    flushOutbox(); // also refreshes the count, so a sit on another device shows up here
  });

  // ── Rendering ──
  function fmt(sec) {
    sec = Math.max(0, Math.ceil(sec));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return m + ':' + String(s).padStart(2, '0');
  }
  function setProgress(frac) {
    progress.style.strokeDashoffset = CIRC * (1 - Math.max(0, Math.min(1, frac)));
  }
  function renderTime() {
    timeEl.textContent = fmt(remaining);
    setProgress(durationSec ? remaining / durationSec : 0);
  }
  // The pill is a plain <span> inside the ring, not its own control — the
  // ring itself is the button, so clicking the pill or anywhere else on
  // the circle does the exact same thing.
  function setPillLabel(text) { pillEl.textContent = text; }
  // Blank/hidden at idle rather than "Press begin" — the pill already says
  // that; this caption is reserved for actual state (Breathe, Guided,
  // Complete, the end-early confirm) so it's never just repeating the pill.
  function setPhase(text) {
    if (text) {
      phaseEl.textContent = text;
      phaseEl.hidden = false;
    } else {
      phaseEl.textContent = '';
      phaseEl.hidden = true;
    }
  }

  // A short line to sit under "Complete for today." — one picked at random
  // per completion, not the same one every time. Kept to real short-form
  // stoic/quiet/minimalist lines, not paraphrased.
  const QUIET_QUOTES = [
    '"Silence is a source of great strength." — Lao Tzu',
    '"The quieter you become, the more you can hear." — Rumi',
    '"Very little is needed to make a happy life." — Marcus Aurelius',
    '"Simplicity is the ultimate sophistication." — Leonardo da Vinci',
    '"Nothing can bring you peace but yourself." — Ralph Waldo Emerson',
    '"Less but better." — Dieter Rams',
    '"It is quality rather than quantity that matters." — Seneca',
    '"We suffer more often in imagination than in reality." — Seneca',
    '"Be here now." — Ram Dass',
    '"Wherever you go, there you are." — Jon Kabat-Zinn',
    '"Breathing in, I calm body and mind. Breathing out, I smile." — Thich Nhat Hanh',
    '"Feelings come and go like clouds in a windy sky. Conscious breathing is my anchor." — Thich Nhat Hanh',
    '"Within you there is a stillness and a sanctuary to which you can retreat at any time." — Hermann Hesse',
    '"Almost everything will work again if you unplug it for a few minutes, including you." — Anne Lamott',
    '"All of humanity\'s problems stem from man\'s inability to sit quietly in a room alone." — Blaise Pascal',
    '"In the midst of movement and chaos, keep stillness inside of you." — Deepak Chopra',
    '"Sit for twenty minutes a day, unless you are too busy. Then sit for an hour." — Zen saying'
  ];
  function setQuote(text) {
    if (!quoteEl) return;
    if (text) {
      quoteEl.textContent = text;
      quoteEl.hidden = false;
    } else {
      quoteEl.textContent = '';
      quoteEl.hidden = true;
    }
  }
  function randomQuote() {
    return QUIET_QUOTES[Math.floor(Math.random() * QUIET_QUOTES.length)];
  }

  // ── Master mode (silent countdown) ──
  // requestAnimationFrame is throttled or fully suspended once a tab is
  // backgrounded or a phone screen locks, so it can't be trusted alone to
  // ever call finish() — a session that ends while hidden would otherwise
  // silently never chime. scheduleCompletionCheck() is a setTimeout keyed
  // to the real end time as a backstop, and the visibilitychange listener
  // below catches up (and fires finish() if it's already overdue) the
  // instant the tab becomes visible again, independent of whether rAF or
  // the timeout actually fired while hidden.
  function scheduleCompletionCheck() {
    clearTimeout(completionTimer);
    const msRemaining = endAt - Date.now();
    completionTimer = setTimeout(() => {
      if (running && Date.now() >= endAt) finish();
    }, Math.max(0, msRemaining) + 50);
  }
  function tick() {
    if (!running) return;
    remaining = (endAt - Date.now()) / 1000;
    if (remaining <= 0) {
      remaining = 0;
      renderTime();
      finish();
      return;
    }
    renderTime();
    rafId = requestAnimationFrame(tick);
  }
  function startMaster() {
    endAt = Date.now() + remaining * 1000;
    pickSitBell();
    if (nativeBells) nativeBells.start(nativePlan()); else chime();
    enterFullscreenIfDesktop();
    runMaster();
    saveActive();
  }
  // The running state shared by a fresh start and a sit picked back up
  // after the page was reloaded (which gets no opening bell and no
  // fullscreen, since neither can happen without a tap).
  function runMaster() {
    running = true;
    ring.classList.add('is-breathing');
    setPhase('Breathe');
    setPillLabel('End early');
    ring.setAttribute('aria-label', 'End meditation early');
    document.body.classList.add('sp-focus');
    startCursorAutoHide();
    rafId = requestAnimationFrame(tick);
    scheduleCompletionCheck();
    scheduleIntervalBells();
    acquireWakeLock();
  }
  function finish() {
    clearActive();
    running = false;
    armed = false;
    clearTimeout(armTimer);
    cancelAnimationFrame(rafId);
    clearTimeout(completionTimer);
    clearIntervalBells();
    releaseWakeLock();
    exitFullscreenIfActive();
    stopCursorAutoHide();
    ring.classList.remove('is-breathing', 'is-armed');
    document.body.classList.remove('sp-focus', 'is-armed');
    document.body.classList.add('is-complete');
    if (!nativeBells) chime();
    setProgress(1);
    setPhase('Complete for today.');
    setQuote(randomQuote());
    setPillLabel('Return home');
    ring.setAttribute('aria-label', 'Return home');
    // dated to when the bell was due, even if the page only noticed later
    recordSession(durationSec, 'master', new Date(Math.min(endAt, Date.now())));
  }
  function endMasterEarly() {
    if (nativeBells) nativeBells.stop();
    cancelAnimationFrame(rafId);
    clearTimeout(completionTimer);
    clearIntervalBells();
    remaining = durationSec;
    renderTime();
    endEarlyCommon();
  }

  // ── Student mode (audio-led) ──
  function startStudent() {
    if (!audio || !audio.src) return;
    running = true;
    pickSitBell(); // guided sits have no opening bell, but close on one
    audio.play();
    ring.classList.add('is-breathing');
    setPhase('Guided');
    setPillLabel('End early');
    ring.setAttribute('aria-label', 'End meditation early');
    document.body.classList.add('sp-focus');
    enterFullscreenIfDesktop();
    startCursorAutoHide();
    acquireWakeLock();
  }
  function finishStudent() {
    running = false;
    armed = false;
    clearTimeout(armTimer);
    releaseWakeLock();
    exitFullscreenIfActive();
    stopCursorAutoHide();
    ring.classList.remove('is-breathing', 'is-armed');
    document.body.classList.remove('sp-focus', 'is-armed');
    document.body.classList.add('is-complete');
    chime();
    setProgress(1);
    setPhase('Complete for today.');
    setQuote(randomQuote());
    setPillLabel('Return home');
    ring.setAttribute('aria-label', 'Return home');
    recordSession(audio && !isNaN(audio.duration) ? audio.duration : durationSec, 'student');
  }
  function endStudentEarly() {
    if (audio) { audio.pause(); audio.currentTime = 0; }
    endEarlyCommon();
  }

  // ── Ending early: a light guilt trip, not a hard stop. The first click
  // while running arms a confirmation (amber accent, gentle nudge, pill
  // stays visible instead of only-on-hover); a second click within the
  // window actually ends the session. Nothing is recorded to the session
  // history — the point is that it's not the same as sitting the whole
  // time.
  const GUILT_MESSAGE = "The bell hasn't rung yet — end early?";
  function armEndEarly() {
    armed = true;
    clearTimeout(armTimer);
    document.body.classList.add('is-armed');
    ring.classList.add('is-armed');
    setPhase(GUILT_MESSAGE);
    setPillLabel('Yes, end early');
    ring.setAttribute('aria-label', 'Confirm end session early');
    armTimer = setTimeout(disarmEndEarly, 4000);
  }
  function disarmEndEarly() {
    if (!armed) return;
    armed = false;
    clearTimeout(armTimer);
    document.body.classList.remove('is-armed');
    ring.classList.remove('is-armed');
    setPhase(mode === 'master' ? 'Breathe' : 'Guided');
    setPillLabel('End early');
    ring.setAttribute('aria-label', 'End meditation early');
  }
  function endEarlyCommon() {
    clearActive();
    running = false;
    armed = false;
    clearTimeout(armTimer);
    releaseWakeLock();
    exitFullscreenIfActive();
    stopCursorAutoHide();
    ring.classList.remove('is-breathing', 'is-armed');
    document.body.classList.remove('sp-focus', 'is-armed');
    setPhase('Ended early. The stillness will keep.');
    setPillLabel('Begin');
    ring.setAttribute('aria-label', 'Begin meditation');
    clearTimeout(disarmTextTimer);
    disarmTextTimer = setTimeout(() => {
      if (!running) setPhase('');
    }, 2600);
  }

  if (audio) {
    audio.addEventListener('loadedmetadata', () => {
      // Only let the audio length drive the timer while in guided mode;
      // otherwise Master mode would get clobbered to the track's length.
      if (mode !== 'student') return;
      durationSec = audio.duration || durationSec;
      remaining = durationSec - audio.currentTime;
      renderTime();
    });
    audio.addEventListener('timeupdate', () => {
      if (mode !== 'student' || isNaN(audio.duration)) return;
      remaining = audio.duration - audio.currentTime;
      renderTime();
    });
    audio.addEventListener('ended', finishStudent);
  }

  // ── Shared idle state ── used for mode switches and before a fresh start
  function goIdle() {
    if (running && nativeBells) nativeBells.stop(); // a sit still in progress; a finished one keeps its closing bell
    clearActive();
    running = false;
    armed = false;
    cancelAnimationFrame(rafId);
    clearTimeout(completionTimer);
    clearTimeout(armTimer);
    clearTimeout(disarmTextTimer);
    clearIntervalBells();
    releaseWakeLock();
    stopCursorAutoHide();
    ring.classList.remove('is-breathing', 'is-armed');
    document.body.classList.remove('sp-focus', 'is-armed', 'is-complete');
    if (mode === 'student' && audio) { audio.pause(); audio.currentTime = 0; }
    if (mode === 'student' && audio && !isNaN(audio.duration)) {
      durationSec = audio.duration;
    }
    remaining = durationSec;
    renderTime();
    setPhase('');
    setQuote('');
    setPillLabel('Begin');
    ring.setAttribute('aria-label', 'Begin meditation');
  }

  // Master mode's rAF loop can go stale or fully stop while the tab is
  // hidden; recompute and catch up (including firing a now-overdue finish())
  // the moment the tab is visible again, rather than trusting rAF to have
  // kept ticking the whole time. The wake lock is also released by the
  // browser automatically on hide, so re-acquire it here too.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !running) return;
    acquireWakeLock();
    if (mode !== 'master') return;
    remaining = (endAt - Date.now()) / 1000;
    if (remaining <= 0) {
      remaining = 0;
      renderTime();
      finish();
      return;
    }
    renderTime();
    cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(tick);
  });

  // ── Controls ── the ring is the only control (the pill inside it is just
  // its visible label) — Begin / End early, no pause, no separate reset.
  ring.addEventListener('click', () => {
    if (running) {
      if (armed) {
        clearTimeout(armTimer);
        if (mode === 'master') endMasterEarly(); else endStudentEarly();
      } else {
        armEndEarly();
      }
      return;
    }
    // Completion is a dead end on purpose — the only way out is home, not
    // a same-click restart, so there's always a way to actually leave
    // rather than getting looped back into another sit.
    if (document.body.classList.contains('is-complete')) {
      window.location.href = window.STILLPOINT_HOME_URL || '/';
      return;
    }
    goIdle();
    if (mode === 'master') startMaster(); else startStudent();
  });

  // Duration calibration marks (master) — same behaviour as the old preset
  // buttons, just renamed to match the dial-marking markup/classes. Each
  // number has a matching radial line (same data-min) in the calibration
  // SVG; both get their active class toggled together so the line stays
  // in sync with the number it points to.
  if (calibrationEl) {
    calibrationEl.querySelectorAll('.sp-calmark').forEach(btn => {
      btn.addEventListener('click', () => {
        if (running) return;
        calibrationEl.querySelectorAll('.sp-calmark').forEach(b => b.classList.remove('sp-calmark--active'));
        btn.classList.add('sp-calmark--active');
        if (calibrationLinesEl) {
          calibrationLinesEl.querySelectorAll('.sp-calibration-line').forEach(l => l.classList.remove('sp-calibration-line--active'));
          const line = calibrationLinesEl.querySelector('[data-min="' + btn.dataset.min + '"]');
          if (line) line.classList.add('sp-calibration-line--active');
        }
        durationSec = parseInt(btn.dataset.min, 10) * 60;
        remaining = durationSec;
        renderTime();
        document.body.classList.remove('is-complete');
        setPhase('');
      });
    });
  }

  // Guided session picker (student)
  if (select && audio) {
    const load = () => { audio.src = select.value; audio.load(); };
    select.addEventListener('change', load);
    load();
  }

  // Mode switching
  document.querySelectorAll('.stillpoint__mode').forEach(btn => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.mode;
      if (next === mode) return;
      mode = next;
      document.querySelectorAll('.stillpoint__mode').forEach(b => {
        const active = b === btn;
        b.classList.toggle('stillpoint__mode--active', active);
        b.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      if (calibrationEl) calibrationEl.hidden = mode !== 'master';
      if (guidedEl) guidedEl.hidden = mode !== 'student';

      // Disable begin in guided mode when no audio is configured.
      ring.disabled = (mode === 'student' && !window.STILLPOINT_HAS_AUDIO);

      if (mode === 'master') { durationSec = (parseInt((calibrationEl.querySelector('.sp-calmark--active') || {}).dataset?.min, 10) || 15) * 60; }
      goIdle();
    });
  });

  // Pick up a Master sit the browser discarded mid-way (see ACTIVE_KEY above).
  function recoverActive() {
    const saved = readJson(ACTIVE_KEY, null);
    if (!saved || saved.mode !== 'master' || !saved.endAt || !saved.durationSec) return;
    const now = Date.now();
    if (now < saved.endAt) {
      durationSec = saved.durationSec;
      endAt = saved.endAt;
      sitBell = saved.bell || 0; // close on the bell this sit opened with
      remaining = (endAt - now) / 1000;
      const mark = calibrationEl && calibrationEl.querySelector('.sp-calmark[data-min="' + Math.round(durationSec / 60) + '"]');
      if (mark) mark.click(); // keeps the dial in step; harmless while not yet running
      durationSec = saved.durationSec;
      remaining = (endAt - now) / 1000;
      renderTime();
      runMaster();
      return;
    }
    clearActive();
    if (now - saved.endAt > RECOVER_WITHIN_MS) return; // too long ago to be sure it was sat
    recordSession(saved.durationSec, 'master', new Date(saved.endAt));
    setPhase('Your last sit finished while this page was closed. It has been recorded.');
  }

  renderTime();
  renderStats();
  recoverActive();
});
