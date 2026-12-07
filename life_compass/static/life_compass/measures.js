/* Every figure LifeCompass shows is worked out here, once.

   The views used to compute their own figures, and they drifted: Today said
   the day was not earned while the Wake showed a Task crossed, and the Pace
   panel said "on track" one line above "will not land". Each view now reads
   the same figure from the same function, and js_tests/measures.test.mjs
   checks that they agree.

   Pure functions only: each takes the app state and today's date (an ISO
   string in Sydney time) and returns plain values. No DOM, no globals. */

const DAY_MS = 86400000;

export const parseDate = value => (value ? new Date(`${value}T12:00:00`) : null);
export const dateIso = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
export const addDays = (date, days) => { const copy = new Date(date); copy.setDate(copy.getDate() + days); return copy; };
export const sydneyDate = value => new Intl.DateTimeFormat("en-CA", {timeZone: "Australia/Sydney", year: "numeric", month: "2-digit", day: "2-digit"}).format(new Date(value));
const daysBetween = (fromIso, toIso) => Math.round((parseDate(toIso) - parseDate(fromIso)) / DAY_MS);
const minIso = (a, b) => (a < b ? a : b);

/* ---- Days ---- */

// A marked day (a Needle Day) is a day on which a Project Task was crossed.
// The Wake is the record of that, so it is the one source for every view.
export function crossedDates(state) {
  return new Set((state.wake || [])
    .filter(event => event.event_type === "task_completed")
    .map(event => sydneyDate(event.occurred_at)));
}

export function dayEarned(state, today) {
  return crossedDates(state).has(today);
}

export function currentRun(state, today) {
  const crossed = crossedDates(state);
  let run = 0;
  for (let cursor = parseDate(today); crossed.has(dateIso(cursor)); cursor = addDays(cursor, -1)) run += 1;
  return run;
}

export function longestRun(state, today, window = 90) {
  const crossed = crossedDates(state);
  const upto = parseDate(today);
  let best = 0;
  let run = 0;
  for (let offset = window; offset >= 0; offset -= 1) {
    if (crossed.has(dateIso(addDays(upto, -offset)))) { run += 1; best = Math.max(best, run); }
    else run = 0;
  }
  return best;
}

// Marked days in [from, to], never counting past today.
export function markedBetween(state, from, to, today) {
  const last = minIso(to, today);
  if (last < from) return {marked: 0, days: 0};
  const crossed = crossedDates(state);
  let marked = 0;
  for (const iso of crossed) if (iso >= from && iso <= last) marked += 1;
  return {marked, days: daysBetween(from, last) + 1};
}

/* One month: how many of its days are marked, out of every day it has.
   The bar is drawn against the whole month, so a month still under way is a
   bar still filling, not a rate that outruns a finished month. A Season
   window, when given, limits the days that count to that Season. */
export function monthMarks(state, year, month, today, window = null) {
  const monthStart = dateIso(new Date(year, month, 1, 12));
  const monthEnd = dateIso(new Date(year, month + 1, 0, 12));
  const from = window && window.start > monthStart ? window.start : monthStart;
  const to = window && window.end < monthEnd ? window.end : monthEnd;
  const days = to >= from ? daysBetween(from, to) + 1 : 0;
  const {marked, days: sofar} = markedBetween(state, from, to, today);
  const current = today >= monthStart && today <= monthEnd;
  return {
    year, month, marked, days, sofar, current,
    share: days ? marked / days : 0,
  };
}

// The last few calendar months of the whole record, oldest first.
export function recentMonths(state, today, count = 4) {
  const now = parseDate(today);
  return Array.from({length: count}, (_, index) => {
    const ref = new Date(now.getFullYear(), now.getMonth() - (count - 1 - index), 1, 12);
    return monthMarks(state, ref.getFullYear(), ref.getMonth(), today);
  });
}

// Every month a Season touches, counting only its own days.
export function seasonMonths(state, season, today) {
  const out = [];
  const end = parseDate(season.end_date);
  const start = parseDate(season.start_date);
  for (let cursor = new Date(start.getFullYear(), start.getMonth(), 1, 12); cursor <= end; cursor.setMonth(cursor.getMonth() + 1)) {
    out.push(monthMarks(state, cursor.getFullYear(), cursor.getMonth(), today, {start: season.start_date, end: season.end_date}));
  }
  return out;
}

/* ---- Seasons ---- */

/* The Season clock. Elapsed counts today; remaining counts the days after it,
   so elapsed + remaining is the Season's length while it is under way. */
export function seasonTiming(season, today) {
  if (!season) return {weeks: 0, current: 0, remaining: 0, elapsed: 0, length: 0};
  const length = daysBetween(season.start_date, season.end_date) + 1;
  const weeks = Math.max(2, Math.ceil(length / 7));
  const begun = today >= season.start_date;
  const elapsed = begun ? Math.min(length, daysBetween(season.start_date, today) + 1) : 0;
  const remaining = Math.max(0, daysBetween(today, season.end_date));
  const current = Math.min(weeks, Math.max(1, Math.floor(daysBetween(season.start_date, today) / 7) + 1));
  return {weeks, current, remaining, elapsed, length};
}

export function seasonFocusStats(state, season) {
  const main = (state.main_focus_history || []).filter(focus => focus.season_id === season.id);
  const health = (state.health_focus_history || []).filter(focus => focus.season_id === season.id);
  return {
    mainComplete: main.filter(focus => focus.completed_at).length,
    mainTotal: main.length,
    healthComplete: health.filter(focus => focus.completed_at).length,
    healthTotal: health.length,
  };
}

// Needle Days per Project inside the Season, most first.
export function effortByProject(state, season, today) {
  const last = minIso(season.end_date, today);
  const buckets = new Map();
  (state.wake || [])
    .filter(event => event.event_type === "task_completed" && event.project_id)
    .forEach(event => {
      const iso = sydneyDate(event.occurred_at);
      if (iso < season.start_date || iso > last) return;
      if (!buckets.has(event.project_id)) buckets.set(event.project_id, new Set());
      buckets.get(event.project_id).add(iso);
    });
  return [...buckets.entries()]
    .map(([projectId, days]) => ({projectId, days: days.size}))
    .sort((a, b) => b.days - a.days);
}

/* Everything one Season's views show, from one place.

   Pace is one calculation with one verdict. The rate held is the Tasks
   crossed inside this Season over the days it has run; the rate needed is the
   open Tasks over the days left. "On track" means the first is at least the
   second, which is the same thing as "the days needed at this pace fit in the
   days left", so no panel can say one while another says the other. */
export function seasonMeasures(state, season, today) {
  const timing = seasonTiming(season, today);
  const projects = state.projects.filter(project => project.season_id === season.id);
  const projectIds = new Set(projects.map(project => project.id));
  const tasks = state.tasks.filter(task => projectIds.has(task.project_id));
  const tasksOf = id => tasks.filter(task => task.project_id === id);
  const victories = projects.filter(project => project.state === "victory").length;
  const remainingProjects = projects.filter(project => project.state !== "victory" && tasksOf(project.id).length);
  const done = tasks.filter(task => task.completed_at).length;
  const open = remainingProjects.reduce((sum, project) => sum + tasksOf(project.id).filter(task => !task.completed_at).length, 0);
  const last = minIso(season.end_date, today);
  const crossedInSeason = tasks.filter(task => {
    if (!task.completed_at) return false;
    const iso = sydneyDate(task.completed_at);
    return iso >= season.start_date && iso <= last;
  }).length;

  const {marked} = markedBetween(state, season.start_date, season.end_date, today);
  const elapsed = Math.max(1, timing.elapsed);
  const watches = (state.wake || []).filter(event => {
    if (event.event_type !== "watch_completed") return false;
    const iso = sydneyDate(event.occurred_at);
    return iso >= season.start_date && iso <= last;
  }).length;

  const heldPerDay = timing.elapsed ? crossedInSeason / elapsed : 0;
  const neededPerDay = open ? (timing.remaining ? open / timing.remaining : Infinity) : 0;
  const daysNeeded = open === 0 ? 0 : heldPerDay > 0 ? Math.ceil(open / heldPerDay) : null;
  const onTrack = open === 0 || (daysNeeded != null && daysNeeded <= timing.remaining);

  const totalTasks = tasks.length;
  const workPct = totalTasks ? Math.round(done / totalTasks * 100) : 0;
  const timePct = timing.length ? Math.min(100, Math.round(timing.elapsed / timing.length * 100)) : 0;

  return {
    timing,
    projects, victories, remainingProjects,
    reached: projects.length > 0 && victories === projects.length,
    tasks: totalTasks, done, open, crossedInSeason,
    marked, elapsed: timing.elapsed,
    markedRate: timing.elapsed ? marked / elapsed * 100 : 0,
    needleDaysPerWeek: timing.elapsed ? marked / elapsed * 7 : 0,
    watches,
    // the longest unbroken run of marked days inside this Season
    longest: timing.elapsed ? longestRun(state, last, timing.elapsed - 1) : 0,
    pace: {
      heldPerDay,
      heldPerWeek: heldPerDay * 7,
      neededPerDay,
      neededPerWeek: neededPerDay * 7,
      daysNeeded,
      onTrack,
    },
    workPct, timePct,
    focus: seasonFocusStats(state, season),
  };
}

/* ---- Projects ---- */

// The last day a Project moved, from its own Tasks.
export function lastAdvance(state, projectId) {
  return state.tasks
    .filter(task => task.project_id === projectId && task.completed_at)
    .map(task => task.completed_at)
    .sort()
    .pop() || null;
}

/* ---- Weeks ---- */

export function weekKept(state, weekStart) {
  return {
    main: (state.main_focus_history || []).some(focus => focus.week_start === weekStart && focus.completed_at),
    health: (state.health_focus_history || []).some(focus => focus.week_start === weekStart && focus.completed_at),
  };
}
