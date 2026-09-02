const body = document.body;
const apiUrl = body.dataset.apiUrl;
const authenticated = body.dataset.authenticated === "true";
const csrfToken = document.querySelector('meta[name="csrf-token"]')?.content || "";
const demoStorageKey = "lifeCompass.v2.publicDemo";
const appearanceStorageKey = "lifeCompass.v2.appearance";
const MAX_PROJECT_TASKS = 9;

let state = null;
let currentView = body.dataset.initialView || "today";
let currentMapView = "overview";
let currentProjectFilter = "all";
let selectedProject = null;
let viewedSeason = null; // a Season id when reading one that is not the active crossing
let currentProjectSeason = "all";
let watchTimer = null;
let seasonTab = "dashboard"; // "dashboard" | "victory"

const qs = (selector, root = document) => root.querySelector(selector);
const qsa = (selector, root = document) => [...root.querySelectorAll(selector)];
const esc = (value = "") => String(value).replace(/[&<>'"]/g, character => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;"}[character]));
const icon = name => `<i class="bi bi-${name}" aria-hidden="true"></i>`;
const todayIso = () => new Intl.DateTimeFormat("en-CA", {timeZone: "Australia/Sydney", year: "numeric", month: "2-digit", day: "2-digit"}).format(new Date());
const parseDate = value => value ? new Date(`${value}T12:00:00`) : null;
const dateIso = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const addDays = (date, days) => { const copy = new Date(date); copy.setDate(copy.getDate() + days); return copy; };
const startOfWeek = value => { const date = new Date(value); const day = (date.getDay() + 6) % 7; date.setHours(12, 0, 0, 0); date.setDate(date.getDate() - day); return date; };
const fmtDate = (value, options = {day: "numeric", month: "short", year: "numeric"}) => value ? new Intl.DateTimeFormat("en-AU", options).format(new Date(value.length === 10 ? `${value}T12:00:00` : value)) : "";
const fmtTime = value => new Intl.DateTimeFormat("en-AU", {timeZone: "Australia/Sydney", hour: "2-digit", minute: "2-digit", hour12: false}).format(new Date(value));
const fmtMoment = value => value ? new Intl.DateTimeFormat("en-AU", {timeZone: "Australia/Sydney", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit"}).format(new Date(value)) : "Not completed";
const eventSydneyDate = value => new Intl.DateTimeFormat("en-CA", {timeZone: "Australia/Sydney", year: "numeric", month: "2-digit", day: "2-digit"}).format(new Date(value));
const projectById = id => state.projects.find(project => project.id === id);
const seasonById = id => state.seasons.find(season => season.id === id);
const ambitionById = id => state.ambitions.find(ambition => ambition.id === id);
const tasksForProject = id => state.tasks.filter(task => task.project_id === id);
const completedTasksForProject = id => tasksForProject(id).filter(task => task.completed_at);
const activeSeason = () => state.seasons.find(season => season.status === "active") || null;
const projectLabel = id => projectById(id)?.title || "Unassigned Project";

function showToast(message, error = false) {
  const toast = qs("[data-toast]");
  toast.textContent = message;
  toast.classList.toggle("is-error", error);
  toast.hidden = false;
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => { toast.hidden = true; }, 3600);
}

function dayOfYear(date) {
  const start = new Date(Date.UTC(date.getUTCFullYear(), 0, 0));
  return Math.floor((date - start) / 86400000);
}

function solarUtcHour(date, sunrise) {
  const latitude = -33.8688;
  const longitude = 151.2093;
  const rad = Math.PI / 180;
  const zenith = 90.833;
  const n = dayOfYear(date);
  const longitudeHour = longitude / 15;
  const t = n + ((sunrise ? 6 : 18) - longitudeHour) / 24;
  const meanAnomaly = (0.9856 * t) - 3.289;
  let trueLongitude = meanAnomaly + 1.916 * Math.sin(meanAnomaly * rad) + 0.020 * Math.sin(2 * meanAnomaly * rad) + 282.634;
  trueLongitude = (trueLongitude + 360) % 360;
  let rightAscension = Math.atan(0.91764 * Math.tan(trueLongitude * rad)) / rad;
  rightAscension = (rightAscension + 360) % 360;
  rightAscension += Math.floor(trueLongitude / 90) * 90 - Math.floor(rightAscension / 90) * 90;
  rightAscension /= 15;
  const sinDeclination = 0.39782 * Math.sin(trueLongitude * rad);
  const cosDeclination = Math.cos(Math.asin(sinDeclination));
  const cosHour = (Math.cos(zenith * rad) - sinDeclination * Math.sin(latitude * rad)) / (cosDeclination * Math.cos(latitude * rad));
  if (cosHour > 1 || cosHour < -1) return sunrise ? 6 : 18;
  let hourAngle = sunrise ? 360 - Math.acos(cosHour) / rad : Math.acos(cosHour) / rad;
  hourAngle /= 15;
  const localMeanTime = hourAngle + rightAscension - 0.06571 * t - 6.622;
  return (localMeanTime - longitudeHour + 24) % 24;
}

// How far Sydney is ahead of UTC at this instant (+10 AEST, +11 AEDT).
function sydneyOffsetMs(when) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Australia/Sydney", year: "numeric", month: "2-digit",
    day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(when);
  const v = Object.fromEntries(parts.map(part => [part.type, part.value]));
  const asIfUtc = Date.UTC(Number(v.year), Number(v.month) - 1, Number(v.day), Number(v.hour) % 24, Number(v.minute));
  return asIfUtc - Math.floor(when.getTime() / 60000) * 60000;
}

function isSydneyDaylight(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {timeZone: "Australia/Sydney", year: "numeric", month: "2-digit", day: "2-digit"}).formatToParts(now);
  const v = Object.fromEntries(parts.map(part => [part.type, part.value]));
  const year = Number(v.year), month = Number(v.month) - 1, day = Number(v.day);
  const localDate = new Date(Date.UTC(year, month, day));

  // solarUtcHour returns the hour *in UT*, and Sydney runs 10-11 hours ahead —
  // so sunrise here falls on the previous UTC date. Anchor both events inside
  // the 24 hours that actually make up this Sydney day.
  const dayStart = Date.UTC(year, month, day) - sydneyOffsetMs(now);
  const place = hour => {
    let instant = Date.UTC(year, month, day) + hour * 3600000;
    while (instant < dayStart) instant += 86400000;
    while (instant >= dayStart + 86400000) instant -= 86400000;
    return instant;
  };
  const sunrise = place(solarUtcHour(localDate, true));
  const sunset = place(solarUtcHour(localDate, false));
  const at = now.getTime();
  return at >= sunrise && at < sunset;
}

function applyAppearance(choice, persist = true) {
  const selected = ["auto", "dawn", "dusk"].includes(choice) ? choice : "auto";
  const theme = selected === "auto" ? (isSydneyDaylight() ? "dawn" : "dusk") : selected;
  document.documentElement.dataset.appearance = selected;
  document.documentElement.dataset.theme = theme;
  qsa("[data-appearance-button]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.appearanceButton === selected)));
  if (persist) localStorage.setItem(appearanceStorageKey, selected);
}

async function loadState(resetDemo = false) {
  const response = await fetch(apiUrl, {headers: {Accept: "application/json"}});
  if (!response.ok) throw new Error("LifeCompass could not be loaded.");
  const serverState = (await response.json()).data;
  if (serverState.mode === "demo" && !resetDemo) {
    const stored = localStorage.getItem(demoStorageKey);
    if (stored) {
      try { state = JSON.parse(stored); } catch { state = serverState; }
    } else state = serverState;
  } else {
    state = serverState;
    if (serverState.mode === "demo") localStorage.removeItem(demoStorageKey);
  }
  applyAppearance(localStorage.getItem(appearanceStorageKey) || state.profile.appearance || "auto", false);
  currentProjectSeason = activeSeason()?.id || "all";
  renderAll();
}

async function act(action, data = {}) {
  if (state.mode === "demo") {
    applyDemoAction(action, data);
    localStorage.setItem(demoStorageKey, JSON.stringify(state));
    renderAll();
    return;
  }
  const response = await fetch(apiUrl, {
    method: "POST",
    headers: {"Content-Type": "application/json", "X-CSRFToken": csrfToken, Accept: "application/json"},
    body: JSON.stringify({action, data}),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "The change could not be saved.");
  state = result.data;
  renderAll();
}

function applyDemoAction(action, data) {
  const now = new Date().toISOString();
  if (action === "save_profile") state.profile = {...state.profile, ...data};
  if (action === "create_ambition") state.ambitions.push({id: crypto.randomUUID(), title: data.title, description: data.description || "", status: "active"});
  if (action === "create_season") {
    if (data.status === "active" && state.seasons.some(season => season.status === "active")) throw new Error("Close the current Season formally before beginning another one.");
    if (data.status === "draft" && state.seasons.some(season => season.status === "draft")) throw new Error("A Horizon is already plotted. One next Season is enough.");
    state.seasons.push({id: crypto.randomUUID(), sequence: state.seasons.length + 1, ambition_title: ambitionById(data.ambition_id)?.title || "", closing_reflection: "", completion_evidence: [], ...data});
  }
  if (action === "create_project") {
    const season = seasonById(data.season_id);
    const ambitionId = season?.ambition_id || data.ambition_id || null;
    if (!ambitionId) throw new Error("Every Project belongs to an Ambition. Choose one.");
    const {tasks = [], ...projectData} = data;
    const project = {id: crypto.randomUUID(), completed_at: null, thesis: "", finish_line: "", evidence: "", ...projectData, ambition_id: ambitionId};
    state.projects.push(project);
    tasks.slice(0, MAX_PROJECT_TASKS).forEach(title => state.tasks.push({id: crypto.randomUUID(), project_id: project.id, title, description: "", completed_at: null}));
  }
  if (action === "set_project_state") {
    const project = projectById(data.project_id);
    if (project) {
      if (data.state === "victory" && (!tasksForProject(project.id).length || tasksForProject(project.id).some(task => !task.completed_at))) throw new Error("Complete every required Task before declaring Project Victory.");
      project.state = data.state;
      project.completed_at = data.state === "victory" ? now : null;
      if (data.state === "victory") state.wake.unshift({id: crypto.randomUUID(), event_type: "project_victory", occurred_at: now, title: project.title, project_id: project.id, metadata: {}});
    }
  }
  if (action === "create_task") {
    if (tasksForProject(data.project_id).length >= MAX_PROJECT_TASKS) throw new Error(`A Project holds at most ${MAX_PROJECT_TASKS} Tasks.`);
    state.tasks.push({id: crypto.randomUUID(), project_id: data.project_id, title: data.title, description: data.description || "", completed_at: null});
  }
  if (action === "complete_task") {
    const task = state.tasks.find(item => item.id === data.task_id);
    if (task && !task.completed_at) {
      task.completed_at = now;
      state.wake.unshift({id: crypto.randomUUID(), event_type: "task_completed", occurred_at: now, title: task.title, project_id: task.project_id, metadata: {task_id: task.id}});
      const project = projectById(task.project_id);
      if (project && tasksForProject(project.id).length && tasksForProject(project.id).every(item => item.completed_at)) {
        project.state = "victory";
        project.completed_at = now;
        state.wake.unshift({id: crypto.randomUUID(), event_type: "project_victory", occurred_at: now, title: project.title, project_id: project.id, metadata: {}});
        if (state.main_focus?.project_id === project.id && !state.main_focus.completed_at) {
          state.main_focus.completed_at = now;
          const history = (state.main_focus_history || []).find(item => item.week_start === state.main_focus.week_start);
          if (history) history.completed_at = now;
          state.wake.unshift({id: crypto.randomUUID(), event_type: "main_focus_completed", occurred_at: now, title: project.title, project_id: project.id, metadata: {week_start: state.main_focus.week_start}});
        }
      }
    }
  }
  if (action === "set_main_focus") {
    if (state.main_focus) throw new Error("This week's Main Focus is locked.");
    const project = projectById(data.project_id);
    state.main_focus = {week_start: dateIso(startOfWeek(new Date())), project_id: data.project_id, finish_line: project?.finish_line || project?.title || "", completed_at: null};
    state.main_focus_history = [...(state.main_focus_history || []), {...state.main_focus, project_title: projectLabel(data.project_id), season_id: projectById(data.project_id)?.season_id || null}];
  }
  if (action === "save_season_bearings") {
    const season = seasonById(data.season_id);
    if (season) season.operating_bearing = data.operating_bearing || "";
  }
  if (action === "set_health_focus") {
    if (state.health_focus) throw new Error("This week's Upkeep is locked.");
    const existingEntries = state.health_focus?.entries || [];
    state.health_focus = {id: state.health_focus?.id || crypto.randomUUID(), week_start: dateIso(startOfWeek(new Date())), season_id: data.season_id || activeSeason()?.id || null, completed_at: null, entries: existingEntries, ...data};
    state.health_focus_history = [...(state.health_focus_history || []), {week_start: state.health_focus.week_start, season_id: state.health_focus.season_id, title: state.health_focus.title, completed_at: null}];
  }
  if (action === "log_health" && state.health_focus) {
    const focus = state.health_focus;
    const entry = {date: data.date || todayIso(), value: Number(data.value), note: data.note || ""};
    if (entry.date !== todayIso()) throw new Error("Upkeep can only be logged on the day it happens.");
    const index = focus.entries.findIndex(item => item.date === entry.date);
    if (!entry.value) { if (index >= 0) focus.entries.splice(index, 1); }
    else if (index >= 0) focus.entries[index] = entry;
    else focus.entries.push(entry);
    state.wake = state.wake.filter(event => !(event.event_type === "health_logged" && event.metadata?.date === entry.date));
    if (entry.value > 0) state.wake.unshift({id: crypto.randomUUID(), event_type: "health_logged", occurred_at: now, title: focus.title, project_id: null, metadata: {value: entry.value, unit: focus.unit, date: entry.date}});
    const progress = healthProgress(focus);
    const met = progress.value >= progress.target;
    const history = (state.health_focus_history || []).find(item => item.week_start === focus.week_start);
    if (met && !focus.completed_at) {
      focus.completed_at = now;
      if (history) history.completed_at = now;
    } else if (!met && focus.completed_at) {
      focus.completed_at = null;
      if (history) history.completed_at = null;
    }
  }
  if (action === "set_daily_plan") {
    if (state.daily_plan) throw new Error("Today's Tasks are already locked.");
    state.daily_plan = {date: todayIso(), locked_at: now, task_ids: data.task_ids};
  }
  if (action === "start_watch" && !state.active_watch) state.active_watch = {id: crypto.randomUUID(), task_id: data.task_id || null, started_at: now, planned_minutes: 50, status: "underway"};
  if (action === "end_watch" && state.active_watch) {
    const elapsed = Date.now() - new Date(state.active_watch.started_at).getTime();
    if (elapsed >= 50 * 60000) state.wake.unshift({id: crypto.randomUUID(), event_type: "watch_completed", occurred_at: now, title: "50-minute Focus Watch", project_id: state.active_watch.task_id ? state.tasks.find(task => task.id === state.active_watch.task_id)?.project_id : null, metadata: {}});
    state.active_watch = null;
  }
}

function setView(view) {
  currentView = view;
  qsa("[data-view]").forEach(section => { section.hidden = section.dataset.view !== view; });
  qsa("[data-view-button]").forEach(button => button.setAttribute("aria-current", button.dataset.viewButton === view ? "page" : "false"));
  history.replaceState(null, "", `#${view}`);
}

function needleDates() {
  return new Set(state.wake.filter(event => event.event_type === "task_completed").map(event => eventSydneyDate(event.occurred_at)));
}

function healthDates() {
  return new Set((state.health_focus?.entries || []).filter(entry => Number(entry.value) > 0).map(entry => entry.date));
}

function weekCompletionsForDate(iso) {
  const weekStart = dateIso(startOfWeek(parseDate(iso)));
  return {
    main: (state.main_focus_history || []).some(focus => focus.week_start === weekStart && focus.completed_at),
    health: (state.health_focus_history || []).some(focus => focus.week_start === weekStart && focus.completed_at),
  };
}

function seasonFocusStats(season) {
  const main = (state.main_focus_history || []).filter(focus => focus.season_id === season.id);
  const health = (state.health_focus_history || []).filter(focus => focus.season_id === season.id);
  return {
    mainComplete: main.filter(focus => focus.completed_at).length,
    mainTotal: main.length,
    healthComplete: health.filter(focus => focus.completed_at).length,
    healthTotal: health.length,
  };
}

function bindDialogOpeners(root) {
  qsa("[data-open-dialog]", root).forEach(button => button.addEventListener("click", () => {
    populateForms();
    if (button.dataset.openDialog === "project-dialog") resetProjectTaskEditor();
    document.getElementById(button.dataset.openDialog)?.showModal();
  }));
}

function renderToday() {
  const season = activeSeason();
  qs("[data-today-context]").textContent = season
    ? `North Star · Season ${season.sequence}${season.name ? " — " + season.name : ""}`
    : "North Star";
  qs("[data-today-north-star]").textContent = season?.north_star || "Plot a Season from the Map to set a North Star.";
  const dateEl = qs("[data-today-date]");
  if (dateEl) dateEl.textContent = new Intl.DateTimeFormat("en-AU", {timeZone: "Australia/Sydney", weekday: "long", day: "numeric", month: "long"}).format(new Date());
  renderMainFocus();
  renderHealthMini();
  renderTodayTasks();
  renderWorkHealth();
  renderChain();
  renderMonthPanel();
  renderWatch();
  renderTodayWake();
}

/* ---- Today: the month at a glance, with effort beneath it ---- */
function renderMonthPanel() {
  const target = qs("[data-month-panel]");
  if (!target) return;
  const ref = parseDate(todayIso());
  const needles = needleDates();
  const daysInMonth = new Date(ref.getFullYear(), ref.getMonth() + 1, 0).getDate();
  const elapsed = ref.getDate();
  let marked = 0;
  for (let day = 1; day <= elapsed; day += 1) marked += needles.has(dateIso(new Date(ref.getFullYear(), ref.getMonth(), day, 12))) ? 1 : 0;

  const season = activeSeason();
  const effort = season ? effortByProject(season) : [];
  const effortTotal = effort.reduce((sum, item) => sum + item.days, 0);

  target.innerHTML = `<div class="lc-panel-heading"><div><h2>${new Intl.DateTimeFormat("en-AU", {month: "long", year: "numeric"}).format(ref)}</h2><p class="lc-sub">${marked} of ${elapsed} days marked</p></div></div>`
    + voyageHtml(season)
    + calendarGridHtml(ref, {compact: true})
    + (effortTotal
      ? `<div class="lc-month-effort"><p class="lc-label">Effort by Project · ${effortTotal} Needle Day${effortTotal === 1 ? "" : "s"}</p>`
        + `<div class="lc-effort-bar">${effort.map((item, index) => `<i style="flex:${item.days};background:${EFFORT_COLOURS[index % EFFORT_COLOURS.length]}"></i>`).join("")}</div>`
        + `<div class="lc-effort-key">${effort.map((item, index) => `<span><i style="background:${EFFORT_COLOURS[index % EFFORT_COLOURS.length]}"></i>${esc(item.title)} · ${item.days}d</span>`).join("")}</div></div>`
      : "");
}

function voyageHtml(season) {
  if (!season) return `<div class="lc-voyage"><p class="lc-voyage-sub">No active Season — plot one from the Map.</p></div>`;
  const t = seasonTiming(season);
  const segs = Array.from({length: Math.max(t.weeks, 1)}, (_, i) => `<i class="${i < t.current ? "on" : ""}"></i>`).join("");
  return `<div class="lc-voyage">`
    + `<div class="lc-voyage-top"><span class="lc-voyage-num">${t.remaining}</span><span class="lc-voyage-lab">days<br>remaining</span></div>`
    + `<div class="lc-voyage-weeks" aria-hidden="true">${segs}</div>`
    + `<p class="lc-voyage-sub">Week ${t.current} of ${t.weeks}${season.end_date ? " · ends " + fmtDate(season.end_date, {day: "numeric", month: "short"}) : ""}</p>`
    + `</div>`;
}

function dashSegments(done, total) {
  const n = Math.max(total, 1);
  return `<span class="lc-dashbar">${Array.from({length: n}, (_, i) => `<i class="${i < done ? "on" : ""}"></i>`).join("")}</span>`;
}

function dotSegments(done, total) {
  const n = Math.min(Math.max(total, 1), 10);
  return `<span class="lc-dots">${Array.from({length: n}, (_, i) => `<i class="${i < done ? "on" : ""}"></i>`).join("")}</span>`;
}

function renderMainFocus() {
  const target = qs("[data-main-focus]");
  const focus = state.main_focus;
  const project = focus ? projectById(focus.project_id) : null;
  if (!focus || !project) {
    target.innerHTML = `<p class="lc-mini-k">Main Focus · this week</p><button type="button" class="lc-mini-set lc-private-control" data-open-dialog="main-focus-dialog">Set the Main Focus &rarr;</button>`;
    bindDialogOpeners(target);
    return;
  }
  const resolved = Boolean(focus.completed_at || project.state === "victory");
  const tasks = tasksForProject(project.id);
  const done = tasks.filter(task => task.completed_at).length;
  target.innerHTML = `<p class="lc-mini-k">Main Focus · this week</p>`
    + `<div class="lc-mini-title ${resolved ? "is-done" : ""}">${esc(project.title)}</div>`
    + `<div class="lc-mini-prog">${dashSegments(done, tasks.length)}<small>${resolved ? "Victory — week complete" : `${done} of ${tasks.length}`}</small></div>`;
}

function renderHealthMini() {
  const target = qs("[data-health-mini]");
  const focus = state.health_focus;
  if (!focus) {
    target.innerHTML = `<p class="lc-mini-k">Upkeep · this week</p><button type="button" class="lc-mini-set lc-private-control" data-open-dialog="health-focus-dialog">Define this week's Upkeep &rarr;</button>`;
    bindDialogOpeners(target);
    return;
  }
  const progress = healthProgress(focus);
  const complete = Boolean(focus.completed_at || progress.value >= progress.target);
  const today = (focus.entries || []).find(entry => entry.date === todayIso());
  const loggedToday = healthDayCounts(focus, today);
  target.innerHTML = `<p class="lc-mini-k">Upkeep · this week</p>`
    + `<div class="lc-mini-title ${complete ? "is-done" : ""}">${esc(focus.title)}</div>`
    + `<div class="lc-mini-prog">${dotSegments(progress.value, progress.target)}<small>${esc(progress.label)}</small>`
    + `<button type="button" class="lc-mini-log ${loggedToday ? "is-logged" : ""}" data-hero-log>${loggedToday ? "Logged ✓" : "Log today"}</button></div>`;
  qs("[data-hero-log]", target)?.addEventListener("click", async () => {
    if (!healthIsFrequency(focus)) {
      // an accumulating focus needs a number, so send the reader to the strip
      qs("[data-health-focus]")?.scrollIntoView({behavior: "smooth", block: "center"});
      qs(".lc-hday.is-today")?.click();
      return;
    }
    const next = loggedToday ? 0 : Number(focus.target_value || 1);
    try { await act("log_health", {date: todayIso(), value: next}); showToast(next ? "Today marked in the Upkeep record." : "Today cleared."); }
    catch (error) { showToast(error.message, true); }
  });
}

function healthProgress(focus) {
  if (!focus) return {value: 0, target: 1, label: "0 / 1"};
  const entries = focus.entries || [];
  if (focus.metric_type === "weekly_total") {
    const value = entries.reduce((sum, entry) => sum + Number(entry.value || 0), 0);
    return {value, target: Number(focus.target_value), label: `${Number(value.toFixed(2))} / ${focus.target_value} ${focus.unit || "units"}`};
  }
  if (focus.metric_type === "single") {
    const value = Math.max(0, ...entries.map(entry => Number(entry.value || 0)));
    return {value, target: Number(focus.target_value), label: `${value} / ${focus.target_value} ${focus.unit}`};
  }
  const threshold = focus.metric_type === "days" ? 0 : Number(focus.target_value);
  const value = entries.filter(entry => Number(entry.value) > threshold || (threshold > 0 && Number(entry.value) >= threshold)).length;
  const target = focus.metric_type === "every_scheduled_day" && focus.scheduled_days?.length ? focus.scheduled_days.length : Number(focus.target_days || 1);
  return {value, target, label: `${value} / ${target} days`};
}

function healthSentence(focus) {
  if (!focus) return "";
  if (focus.metric_type === "weekly_total") return `Reach ${focus.target_value} ${focus.unit || "units"} in total this week.`;
  if (focus.metric_type === "days") return `Do this on ${focus.target_days} days this week.`;
  if (focus.metric_type === "daily_threshold") return `Reach ${focus.target_value} ${focus.unit || "units"} on ${focus.target_days} days.`;
  if (focus.metric_type === "every_scheduled_day") return `Reach ${focus.target_value} ${focus.unit || "units"} on every scheduled day.`;
  return `Complete one achievement of at least ${focus.target_value} ${focus.unit || "units"}.`;
}

/* An Upkeep commitment is either a frequency (a day either counts or it does not) or
   an accumulation (a number adds up across the week). The strip below adapts. */
function healthIsFrequency(focus) {
  return ["days", "daily_threshold", "every_scheduled_day"].includes(focus.metric_type);
}

function healthDayCounts(focus, entry) {
  if (!entry) return false;
  const value = Number(entry.value || 0);
  if (focus.metric_type === "days") return value > 0;
  return value >= Number(focus.target_value || 1);
}

function renderWorkHealth() {
  const target = qs("[data-health-focus]");
  const focus = state.health_focus;
  if (!focus) { target.innerHTML = ""; target.hidden = true; return; }
  target.hidden = false;
  const progress = healthProgress(focus);
  const complete = Boolean(focus.completed_at || progress.value >= progress.target);
  const frequency = healthIsFrequency(focus);
  const entries = focus.entries || [];
  const monday = startOfWeek(parseDate(todayIso()));
  const today = todayIso();

  const days = Array.from({length: 7}, (_, index) => {
    const date = addDays(monday, index);
    const iso = dateIso(date);
    const entry = entries.find(item => item.date === iso);
    const isToday = iso === today;
    const counts = healthDayCounts(focus, entry);
    const letter = new Intl.DateTimeFormat("en-AU", {weekday: "narrow"}).format(date);
    const value = entry ? Number(entry.value) : null;
    const readout = frequency
      ? (counts ? "&#10003;" : iso > today ? "" : "&middot;")
      : (value ? Number(value.toFixed(value < 10 ? 1 : 0)) : iso > today ? "" : "&middot;");
    // only today is live: a day already closed is a record, not a control
    const hint = isToday ? "" : iso > today ? " · not yet" : " · closed";
    return `<button type="button" class="lc-hday ${counts ? "is-on" : ""} ${isToday ? "is-today" : ""} ${isToday ? "" : "is-sealed"}" `
      + `data-health-day="${iso}" ${isToday ? "" : "disabled"} `
      + `title="${fmtDate(iso)}${entry ? " · " + entry.value + " " + esc(focus.unit || "") : " · nothing logged"}${hint}">`
      + `<span class="lc-hday-d">${letter}</span><span class="lc-hday-v">${readout}</span></button>`;
  }).join("");

  target.innerHTML = `<div class="lc-wh-row ${complete ? "is-done" : ""}">`
    + `<div class="lc-wh-lead"><span class="lc-kicker is-plain">Upkeep</span><span class="lc-wh-title">${esc(focus.title)}</span></div>`
    + `<div class="lc-hstrip">${days}</div>`
    + `<div class="lc-wh-tail"><span class="lc-wh-count">${esc(progress.label)}</span>`
    + (complete ? `<span class="lc-wh-done">Complete &#10003;</span>` : `<span class="lc-wh-hint">${frequency ? "log today" : "log today in " + esc(focus.unit || "a value")}</span>`)
    + `</div></div>`
    + `<div class="lc-hentry" data-health-entry hidden></div>`;

  qsa("[data-health-day]", target).forEach(button => button.addEventListener("click", async () => {
    const iso = button.dataset.healthDay;
    const entry = entries.find(item => item.date === iso);
    if (frequency) {
      const next = healthDayCounts(focus, entry) ? 0 : Number(focus.target_value || 1);
      try { await act("log_health", {date: iso, value: next}); showToast(next ? "Today marked in the Upkeep record." : "Today cleared."); }
      catch (error) { showToast(error.message, true); }
      return;
    }
    openHealthEntry(target, focus, iso, entry);
  }));
}

function openHealthEntry(target, focus, iso, entry) {
  const box = qs("[data-health-entry]", target);
  box.hidden = false;
  box.innerHTML = `<span class="lc-sub">${fmtDate(iso)}</span>`
    + `<input type="number" min="0" step="0.01" data-health-value value="${entry ? esc(entry.value) : ""}" placeholder="${esc(focus.unit || "value")}">`
    + `<button type="button" class="lc-primary-button" data-save-health>Save</button>`
    + (entry ? `<button type="button" class="lc-text-button" data-clear-health>Clear</button>` : "")
    + `<button type="button" class="lc-text-button" data-cancel-health>Cancel</button>`;
  qs("[data-health-value]", box).focus();
  const send = async value => {
    try { await act("log_health", {date: iso, value}); showToast("Upkeep record updated."); }
    catch (error) { showToast(error.message, true); }
  };
  qs("[data-save-health]", box).addEventListener("click", () => {
    const value = qs("[data-health-value]", box).value;
    if (value === "") return showToast("Enter a value first.", true);
    send(value);
  });
  qs("[data-clear-health]", box)?.addEventListener("click", () => send(0));
  qs("[data-cancel-health]", box).addEventListener("click", () => { box.hidden = true; box.innerHTML = ""; });
}

function renderTodayTasks() {
  const target = qs("[data-today-tasks]");
  const plan = state.daily_plan;
  const lockEl = qs("[data-work-lock]");
  const tallyEl = qs("[data-task-count]");
  if (!plan) {
    if (lockEl) lockEl.textContent = "not locked";
    if (tallyEl) tallyEl.textContent = "0 / 0";
    target.innerHTML = `<div class="lc-empty"><strong>Choose the work before beginning it.</strong><p>Select one to three required Tasks. The list then locks for today.</p><button type="button" class="lc-primary-button" data-choose-daily-tasks>Choose Today’s Tasks</button></div>`;
    qs("[data-choose-daily-tasks]", target).addEventListener("click", () => {
      populateDailyTaskPicker();
      qs("#daily-plan-dialog").showModal();
    });
    return;
  }
  const tasks = plan.task_ids.map(id => state.tasks.find(task => task.id === id)).filter(Boolean);
  const done = tasks.filter(task => task.completed_at).length;
  if (lockEl) lockEl.textContent = `locked ${fmtTime(plan.locked_at)} · cannot change today`;
  if (tallyEl) tallyEl.innerHTML = `${done}<span> / ${tasks.length}</span>`;
  const verdictEl = qs("[data-day-verdict]");
  if (verdictEl) {
    verdictEl.textContent = done ? "the day is earned" : "the day is not yet earned";
    verdictEl.classList.toggle("is-earned", done > 0);
  }
  const watchButton = qs(".lc-work-tally [data-begin-watch]");
  if (watchButton) {
    watchButton.textContent = state.active_watch ? "Watch underway" : "Focus Watch";
    watchButton.classList.toggle("is-underway", Boolean(state.active_watch));
  }
  target.innerHTML = tasks.map(task => `<div class="lc-task-row ${task.completed_at ? "is-done" : ""}"><i class="lc-row-sweep" aria-hidden="true"></i>${task.completed_at ? `<span class="lc-task-check is-checked">${icon("check-lg")}</span>` : `<button type="button" class="lc-task-check lc-hold-complete" data-complete-task="${task.id}" aria-label="Hold to complete ${esc(task.title)}"><span class="lc-task-check-ring"></span></button>`}<div><span class="lc-task-title">${esc(task.title)}</span><span class="lc-task-project">${esc(projectLabel(task.project_id))}</span></div>${task.completed_at ? `<span class="lc-task-project">In the Wake · ${fmtTime(task.completed_at)}</span>` : `<span class="lc-task-actions"><span class="lc-task-hint">hold to cross</span><button type="button" class="lc-task-watch" data-start-task-watch="${task.id}">Watch</button></span>`}</div>`).join("");
  qsa("[data-complete-task]", target).forEach(button => bindHoldButton(button, async () => {
    await act("complete_task", {task_id: button.dataset.completeTask});
    showToast("Needle Day earned. The Task is in the Wake.");
  }, 1250));
  qsa("[data-start-task-watch]", target).forEach(button => button.addEventListener("click", () => beginWatch(button.dataset.startTaskWatch)));
}

function bindHoldButton(button, callback, duration = 1250) {
  const surface = button.closest(".lc-task-row") || button;
  let timer = null;
  let started = false;
  const cancel = () => {
    window.clearTimeout(timer);
    timer = null;
    started = false;
    button.classList.remove("is-holding");
    surface.classList.remove("is-holding");
  };
  const start = event => {
    if (event.type === "keydown" && !["Enter", " "].includes(event.key)) return;
    if (event.type === "keydown" && event.repeat) return;
    event.preventDefault();
    if (started) return;
    started = true;
    button.style.setProperty("--hold-duration", `${duration}ms`);
    surface.style.setProperty("--hold-duration", `${duration}ms`);
    button.classList.add("is-holding");
    surface.classList.add("is-holding");
    timer = window.setTimeout(async () => {
      cancel();
      button.disabled = true;
      try { await callback(); } catch (error) { button.disabled = false; showToast(error.message, true); }
    }, duration);
  };
  button.addEventListener("pointerdown", start);
  button.addEventListener("pointerup", cancel);
  button.addEventListener("pointerleave", cancel);
  button.addEventListener("pointercancel", cancel);
  button.addEventListener("keydown", start);
  button.addEventListener("keyup", cancel);
  button.addEventListener("blur", cancel);
}

function longestNeedleRun(needleSet, upto, window = 90) {
  let best = 0;
  let run = 0;
  for (let offset = window; offset >= 0; offset -= 1) {
    if (needleSet.has(dateIso(addDays(upto, -offset)))) { run += 1; best = Math.max(best, run); }
    else run = 0;
  }
  return best;
}

function renderChain() {
  const target = qs("[data-chain]");
  const needles = needleDates();
  const health = healthDates();
  const today = parseDate(todayIso());
  const first = addDays(today, -13);
  const days = Array.from({length: 14}, (_, index) => addDays(first, index));
  const crossed = days.filter(day => needles.has(dateIso(day))).length;
  const narrow = new Intl.DateTimeFormat("en-AU", {weekday: "narrow"});

  target.innerHTML = `<div class="lc-tape">${days.map((day, index) => {
    const iso = dateIso(day);
    const isNeedle = needles.has(iso);
    const isToday = iso === todayIso();
    const mark = isNeedle ? "&times;" : isToday ? "&#9670;" : "";
    return `<div class="lc-tape-day ${isNeedle ? "is-crossed" : ""} ${isToday ? "is-today" : ""} ${index % 7 === 0 ? "is-week" : ""}" title="${fmtDate(iso)}${isNeedle ? " · Project work crossed" : ""}">`
      + `<span class="lc-tape-mark">${mark}</span>`
      + `<span class="lc-tape-tick"></span>`
      + `<span class="lc-tape-lab">${narrow.format(day)}<b>${day.getDate()}</b></span>`
      + (health.has(iso) ? `<span class="lc-tape-health" aria-hidden="true"></span>` : "")
      + `</div>`;
  }).join("")}</div>`;

  let run = 0;
  for (let cursor = new Date(today); needles.has(dateIso(cursor)); cursor = addDays(cursor, -1)) run += 1;
  const best = longestNeedleRun(needles, today);
  const count = qs("[data-chain-count]");
  if (count) count.textContent = `${run} day${run === 1 ? "" : "s"}`;
  const meta = qs("[data-chain-meta]");
  if (meta) meta.textContent = `${crossed} crossing${crossed === 1 ? "" : "s"} in 14 days · longest run ${best}`;
}

const WATCH_MS = 50 * 60000;
const DIAL_CIRCUMFERENCE = 2 * Math.PI * 88;

async function beginWatch(taskId = null) {
  if (state.active_watch) { openWatchOverlay(); return; }
  try { await act("start_watch", {task_id: taskId}); openWatchOverlay(); showToast("The 50-minute Watch has begun."); }
  catch (error) { showToast(error.message, true); }
}

function openWatchOverlay() {
  const dialog = qs("#watch-dialog");
  if (dialog && !dialog.open) dialog.showModal();
}

/* The Watch is a full-screen crossing: the task, a bronze dial that closes as
   the fifty minutes run, and nothing else to look at. */
function renderWatch() {
  window.clearInterval(watchTimer);
  const dialog = qs("#watch-dialog");
  if (!dialog) return;
  const watch = state.active_watch;
  const actions = qs("[data-watch-actions]", dialog);
  const dial = qs("[data-watch-dial]", dialog);
  if (dial) dial.style.strokeDasharray = `${DIAL_CIRCUMFERENCE}`;

  if (!watch) {
    if (dialog.open) dialog.close();
    qs("[data-watch-time]", dialog).textContent = "50:00";
    if (dial) dial.style.strokeDashoffset = "0";
    qs("[data-watch-task]", dialog).textContent = "A fifty-minute crossing";
    qs("[data-watch-copy]", dialog).textContent = "No pause, no resume.";
    actions.innerHTML = `<button type="button" class="lc-watch-button" data-begin-watch>Begin the Watch</button>`;
    qs("[data-begin-watch]", actions).addEventListener("click", () => beginWatch());
    return;
  }

  const task = watch.task_id ? state.tasks.find(item => item.id === watch.task_id) : null;
  qs("[data-watch-task]", dialog).textContent = task ? task.title : "A fifty-minute crossing";
  qs("[data-watch-copy]", dialog).textContent = task ? projectLabel(task.project_id) : "No pause, no resume.";
  actions.innerHTML = `<button type="button" class="lc-watch-button" data-end-watch>Stop Focusing</button>`;
  qs("[data-end-watch]", actions).addEventListener("click", async () => {
    try { await act("end_watch"); showToast("The Watch ended. An early ending does not count as a completed Watch."); }
    catch (error) { showToast(error.message, true); }
  });

  const update = async () => {
    const remaining = Math.max(0, new Date(watch.started_at).getTime() + WATCH_MS - Date.now());
    const minutes = Math.floor(remaining / 60000);
    const seconds = Math.floor((remaining % 60000) / 1000);
    qs("[data-watch-time]", dialog).textContent = `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
    // the ring starts whole and is eaten away as the fifty minutes run
    if (dial) dial.style.strokeDashoffset = `${DIAL_CIRCUMFERENCE * (1 - remaining / WATCH_MS)}`;
    if (remaining === 0) {
      window.clearInterval(watchTimer);
      try { await act("end_watch"); showToast("Focus Watch completed and entered in the Wake."); }
      catch (error) { showToast(error.message, true); }
    }
  };
  update();
  watchTimer = window.setInterval(update, 1000);
}

function renderTodayWake() {
  const target = qs("[data-today-wake]");
  const all = state.wake.filter(event => eventSydneyDate(event.occurred_at) === todayIso());
  const events = all.slice(0, 6);
  const count = qs("[data-wake-count]");
  if (count) count.textContent = all.length ? `${all.length} ${all.length === 1 ? "entry" : "entries"}` : "";
  const WAKE_LABEL = {
    task_completed: ["Task crossed", "×", "star"],
    project_victory: ["Project Victory", "◆", "star"],
    health_logged: ["Upkeep logged", "●", "olive"],
    health_focus_completed: ["Upkeep met", "●", "olive"],
    watch_completed: ["Watch completed", "◇", "brass"],
    season_closed: ["Season closed", "◈", "navy"],
  };
  target.innerHTML = events.length
    ? `<div class="lc-wake-list">${events.map(event => {
        const [label, glyph, tone] = WAKE_LABEL[event.event_type] || ["Recorded", "·", "navy"];
        const minutes = event.metadata?.minutes || (event.event_type === "watch_completed" ? 50 : null);
        const lead = event.event_type === "watch_completed" && minutes ? `${label} · ${minutes} min` : label;
        const source = event.project_id ? projectLabel(event.project_id) : (event.event_type.startsWith("health") ? "Upkeep evidence" : esc(event.title));
        return `<div class="lc-wake-item"><time>${fmtTime(event.occurred_at)}</time>`
          + `<span><b>${esc(lead)} <i class="lc-wake-glyph is-${tone}">${glyph}</i></b><small>${esc(source)}</small></span></div>`;
      }).join("")}</div>`
    : `<div class="lc-empty">The Wake will record what moves today.</div>`;
}

function bindProjectCards(root = document) {
  qsa("[data-project-card]", root).forEach(button => {
    if (button.dataset.bound) return;
    button.dataset.bound = "1";
    button.addEventListener("click", () => {
      selectedProject = selectedProject === button.dataset.projectCard ? null : button.dataset.projectCard;
      renderProjects();
      if (selectedProject) qs("[data-project-detail-panel]")?.scrollIntoView({behavior: "smooth", block: "nearest"});
    });
  });
}

function renderProjects() {
  const seasonSelect = qs("[data-project-season-filter]");
  if (currentProjectSeason !== "all" && !state.seasons.some(season => season.id === currentProjectSeason)) currentProjectSeason = activeSeason()?.id || "all";
  seasonSelect.innerHTML = `<option value="all">All Seasons</option>${state.seasons.map(season => `<option value="${season.id}" ${season.id === currentProjectSeason ? "selected" : ""}>Season ${season.sequence}: ${esc(season.name || season.north_star)}${season.status === "active" ? " — current" : ""}</option>`).join("")}`;
  const states = [
    ["idea", "Ideas"], ["on_course", "On Course"], ["victory", "Victories"], ["to_revisit", "To Revisit"],
  ];
  let projects = [...state.projects];
  if (currentProjectSeason !== "all") projects = projects.filter(project => project.season_id === currentProjectSeason);
  const board = qs("[data-project-board]");
  const labels = Object.fromEntries(states);

  if (currentProjectFilter !== "all") {
    // a single category → one full-width list, rows stacked one after another
    const items = projects.filter(project => project.state === currentProjectFilter);
    const heading = labels[currentProjectFilter];
    board.className = "lc-project-list";
    board.innerHTML = `<div class="lc-project-list-head"><p class="lc-kicker is-plain">${esc(heading)}</p><span class="lc-count">${items.length} project${items.length === 1 ? "" : "s"}</span></div>`
      + (items.length ? items.map(projectRow).join("") : `<div class="lc-empty">No projects in this category.</div>`);
    bindProjectCards(board);
    return;
  }

  const VISIBLE = 5;
  board.className = "lc-project-board";
  board.innerHTML = states.map(([key, label]) => {
    const items = projects.filter(project => project.state === key);
    const head = items.slice(0, VISIBLE).map(projectCard).join("");
    const rest = items.slice(VISIBLE).map(projectCard).join("");
    return `<section class="lc-project-column" data-column="${key}"><div class="lc-project-column-heading"><strong>${label}</strong><span>${items.length}</span></div><div class="lc-project-stack">${items.length ? head : `<div class="lc-empty">None</div>`}${rest ? `<div class="lc-project-rest" hidden>${rest}</div><button type="button" class="lc-project-more" data-project-more>Show ${items.length - VISIBLE} more</button>` : ""}</div></section>`;
  }).join("");
  bindProjectCards();
  qsa("[data-project-more]").forEach(button => button.addEventListener("click", () => {
    const rest = button.previousElementSibling;
    rest.hidden = false;
    bindProjectCards(rest);
    button.remove();
  }));
  renderProjectDetail();
}

/* The selected Project opens beneath the board, full width, so the board it came
   from stays readable. Replaces the modal entirely. */
function renderProjectDetail() {
  const target = qs("[data-project-detail-panel]");
  if (!target) return;
  const project = selectedProject ? projectById(selectedProject) : null;
  if (!project) {
    target.hidden = false;
    target.className = "lc-project-detail-panel is-empty";
    target.innerHTML = `<p class="lc-guidance">Select a Project to read its thesis and required Tasks.</p>`;
    return;
  }
  const tasks = tasksForProject(project.id);
  const done = tasks.filter(task => task.completed_at).length;
  const atCap = tasks.length >= MAX_PROJECT_TASKS;
  const planned = state.daily_plan?.task_ids || [];
  target.hidden = false;
  target.className = `lc-project-detail-panel lc-panel is-open`;
  target.dataset.state = project.state;
  target.innerHTML = `<div class="lc-detail-grid">
      <div class="lc-detail-main">
        <p class="lc-kicker">${esc(project.state.replaceAll("_", " "))} &middot; ${esc(ambitionById(project.ambition_id)?.title || "No Ambition")}</p>
        <h2>${esc(project.title)}</h2>
        <p class="lc-detail-thesis">${esc(project.thesis || "No thesis written yet.")}</p>
        <p class="lc-label">${done} of ${tasks.length} required Tasks complete</p>
        <div class="lc-project-detail-actions">
          ${project.state === "victory" ? `<span class="lc-completion-note">Victory is immutable. The Project remains in the record.</span>` : ""}
          ${["idea", "to_revisit"].includes(project.state) ? `<button type="button" class="lc-secondary-button lc-private-control" data-project-state="on_course">Put On Course</button>` : ""}
          ${project.state === "on_course" ? `<span class="lc-guidance">Victory is automatic when the final required Task is completed.</span><button type="button" class="lc-text-button lc-private-control" data-project-state="to_revisit">To Revisit</button>` : ""}
        </div>
      </div>
      <div class="lc-detail-tasks">
        <div class="lc-detail-tasks-head"><p class="lc-label">Required Tasks</p><span class="lc-count">${tasks.length} / ${MAX_PROJECT_TASKS}</span></div>
        ${tasks.length ? tasks.map(task => {
          const status = task.completed_at ? "In the Wake" : planned.includes(task.id) ? "In today's Work" : "Available to choose";
          return `<div class="lc-detail-task ${task.completed_at ? "is-done" : ""}"><span class="lc-detail-task-mark">${task.completed_at ? "×" : ""}</span><span class="lc-detail-task-title">${esc(task.title)}</span><span class="lc-detail-task-status">${status}</span></div>`;
        }).join("") : `<div class="lc-empty">No Tasks yet.</div>`}
        ${project.state !== "victory" && !atCap ? `<form class="lc-inline-add lc-private-control" data-add-task-form><input type="text" data-new-task placeholder="Add a required Task" maxlength="240" required><button type="submit" class="lc-secondary-button">Add</button></form>` : ""}
        ${atCap ? `<p class="lc-guidance">A Project holds at most ${MAX_PROJECT_TASKS} Tasks.</p>` : ""}
      </div>
    </div>`;
  qs("[data-add-task-form]", target)?.addEventListener("submit", async event => {
    event.preventDefault();
    const title = qs("[data-new-task]", target).value.trim();
    if (!title) return;
    try { await act("create_task", {project_id: project.id, title}); }
    catch (error) { showToast(error.message, true); }
  });
  qsa("[data-project-state]", target).forEach(button => button.addEventListener("click", async () => {
    try {
      await act("set_project_state", {project_id: project.id, state: button.dataset.projectState});
      showToast("Project state updated.");
    } catch (error) { showToast(error.message, true); }
  }));
}

function projectRow(project) {
  const tasks = tasksForProject(project.id);
  const done = tasks.filter(task => task.completed_at).length;
  const progress = tasks.length ? Math.round(done / tasks.length * 100) : 0;
  const ambition = ambitionById(project.ambition_id)?.title || "No Ambition";
  return `<button type="button" class="lc-project-row" data-state="${project.state}" data-project-card="${project.id}">`
    + `<span class="lc-project-row-main"><span class="lc-project-row-title">${esc(project.title)}</span><span class="lc-project-row-thesis">${esc(project.thesis || "Not yet argued.")}</span></span>`
    + `<span class="lc-project-row-prog"><span class="lc-progress-track"><i class="lc-progress-fill" style="--progress:${progress}%"></i></span><small>${tasks.length ? `${done} / ${tasks.length} Tasks` : "No tasks yet"}</small></span>`
    + `<span class="lc-project-row-meta"><b>${esc(ambition)}</b><small>${esc(seasonById(project.season_id)?.name || "No Season")}</small></span>`
    + `</button>`;
}

/* The phrase that answers "why is this Project here?" — the design's card footers
   say something specific rather than repeating the column name. */
function projectStanding(project) {
  if (state.main_focus?.project_id === project.id) return "Main Focus this week";
  const planned = state.daily_plan?.task_ids || [];
  if (state.tasks.some(task => task.project_id === project.id && planned.includes(task.id))) return "In today's Work";
  if (project.state === "victory") {
    return project.completed_at ? `Victory · ${relativeDays(project.completed_at)}` : "Victory";
  }
  const last = state.wake
    .filter(event => event.project_id === project.id && event.event_type === "task_completed")
    .map(event => event.occurred_at).sort().pop();
  if (last) return `Advanced ${relativeDays(last)}`;
  if (project.state === "to_revisit") {
    const from = seasonById(project.season_id);
    return from ? `Returned from Season ${from.sequence}` : "Returned to be revisited";
  }
  if (!tasksForProject(project.id).length) return "No Tasks yet";
  return "Not yet begun";
}

function relativeDays(moment) {
  const days = Math.round((parseDate(todayIso()) - parseDate(eventSydneyDate(moment))) / 86400000);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  return `${days} days ago`;
}

function projectCard(project) {
  const tasks = tasksForProject(project.id);
  const completed = tasks.filter(task => task.completed_at).length;
  const progress = tasks.length ? Math.round(completed / tasks.length * 100) : 0;
  const ambition = ambitionById(project.ambition_id)?.title || "No Ambition";
  return `<button type="button" class="lc-project-card ${project.id === selectedProject ? "is-selected" : ""}" data-state="${project.state}" data-project-card="${project.id}">`
    + `<h3>${esc(project.title)}</h3>`
    + `<p class="lc-label">${esc(ambition)}</p>`
    + `<div class="lc-progress-track"><div class="lc-progress-fill" style="--progress:${progress}%"></div></div>`
    + `<div class="lc-project-meta"><span>${tasks.length ? `${completed} of ${tasks.length} tasks` : "No tasks yet"}</span><span>${esc(projectStanding(project))}</span></div>`
    + `</button>`;
}

function seasonTiming(season) {
  if (!season) return {weeks: 0, current: 0, remaining: 0};
  const start = parseDate(season.start_date);
  const end = parseDate(season.end_date);
  const today = parseDate(todayIso());
  const weeks = Math.max(2, Math.ceil((end - start + 86400000) / (7 * 86400000)));
  const current = Math.min(weeks, Math.max(1, Math.floor((today - start) / (7 * 86400000)) + 1));
  const remaining = Math.max(0, Math.ceil((end - today) / 86400000));
  return {weeks, current, remaining};
}

function bearingLines(value) {
  return String(value || "").split(/\r?\n/).map(item => item.trim()).filter(Boolean);
}

// "Title | point one; point two" -> {title, detail, points[]}
function directionParts(value) {
  const [title, ...rest] = String(value || "").split("|");
  const detail = rest.join("|").trim();
  const points = detail ? detail.split(";").map(item => item.trim()).filter(Boolean) : [];
  return {title: title.trim(), detail, points};
}
const principleParts = directionParts;

function expandableDirection(index, value, open = false) {
  const {title, detail, points} = directionParts(value);
  const head = `<span class="lc-direction-num">${index + 1}</span><span class="lc-direction-title">${esc(title)}</span>`;
  if (!detail) return `<article class="lc-direction-card is-flat"><div class="lc-direction-head">${head}</div></article>`;
  const body = points.length > 1
    ? `<ol class="lc-direction-points">${points.map(point => `<li>${esc(point)}</li>`).join("")}</ol>`
    : `<p>${esc(detail)}</p>`;
  return `<details class="lc-direction-card"${open ? " open" : ""}><summary class="lc-direction-head">${head}</summary>${body}</details>`;
}

function horizonSeason() {
  return [...state.seasons].filter(season => season.status === "draft").sort((a, b) => a.start_date.localeCompare(b.start_date))[0] || null;
}

const EFFORT_COLOURS = ["var(--terracotta)", "var(--aegean)", "var(--olive)", "var(--bronze)", "var(--navy-soft)", "var(--terracotta-dark)"];

function effortByProject(season) {
  const buckets = new Map();
  state.wake
    .filter(event => event.event_type === "task_completed" && event.project_id)
    .forEach(event => {
      const iso = eventSydneyDate(event.occurred_at);
      if (iso < season.start_date || iso > season.end_date) return;
      if (!buckets.has(event.project_id)) buckets.set(event.project_id, new Set());
      buckets.get(event.project_id).add(iso);
    });
  return [...buckets.entries()]
    .map(([id, days]) => ({title: projectLabel(id), days: days.size}))
    .sort((a, b) => b.days - a.days);
}

function wakeBehind() {
  const needles = needleDates();
  const now = parseDate(todayIso());
  return Array.from({length: 4}, (_, index) => {
    const ref = new Date(now.getFullYear(), now.getMonth() - (3 - index), 1);
    const daysInMonth = new Date(ref.getFullYear(), ref.getMonth() + 1, 0).getDate();
    const current = ref.getFullYear() === now.getFullYear() && ref.getMonth() === now.getMonth();
    const of = current ? now.getDate() : daysInMonth;
    let marked = 0;
    for (let day = 1; day <= of; day += 1) marked += needles.has(dateIso(new Date(ref.getFullYear(), ref.getMonth(), day, 12))) ? 1 : 0;
    return {label: new Intl.DateTimeFormat("en-AU", {month: "short"}).format(ref), marked, of, current, year: ref.getFullYear(), month: ref.getMonth()};
  });
}

/* ---- Season measures, so this crossing can be read against the last ---- */
function seasonMeasures(season) {
  if (!season) return null;
  const start = parseDate(season.start_date);
  const today = parseDate(todayIso());
  const end = parseDate(season.end_date);
  const last = end < today ? end : today;
  const elapsed = Math.max(1, Math.round((last - start) / 86400000) + 1);
  const marked = [...needleDates()].filter(iso => iso >= season.start_date && iso <= _iso(last)).length;
  const projects = state.projects.filter(project => project.season_id === season.id);
  const watches = state.wake.filter(event => event.event_type === "watch_completed"
    && eventSydneyDate(event.occurred_at) >= season.start_date
    && eventSydneyDate(event.occurred_at) <= _iso(last)).length;
  return {
    markedRate: marked / elapsed * 100,
    watches,
    perWeek: marked / Math.max(1, elapsed / 7),
    victories: projects.filter(project => project.state === "victory").length,
    marked, elapsed,
  };
}

function _iso(date) { return dateIso(date); }

// Every month the crossing touches, with the days marked in each
function seasonMonths(season) {
  const needles = needleDates();
  const out = [];
  const start = parseDate(season.start_date);
  const end = parseDate(season.end_date);
  const cursor = new Date(start.getFullYear(), start.getMonth(), 1, 12);
  while (cursor <= end) {
    const y = cursor.getFullYear(), m = cursor.getMonth();
    const days = new Date(y, m + 1, 0).getDate();
    let marked = 0;
    for (let d = 1; d <= days; d += 1) {
      const iso = dateIso(new Date(y, m, d, 12));
      if (iso >= season.start_date && iso <= season.end_date && needles.has(iso)) marked += 1;
    }
    out.push({label: new Intl.DateTimeFormat("en-AU", {month: "short"}).format(cursor), marked, year: y, month: m});
    cursor.setMonth(cursor.getMonth() + 1);
  }
  return out;
}

function comparisonPanel(season) {
  const prior = [...state.seasons]
    .filter(other => other.id !== season.id && other.start_date < season.start_date)
    .sort((a, b) => b.start_date.localeCompare(a.start_date))[0];
  const now = seasonMeasures(season);
  const head = (title, sub, count = "") =>
    `<div class="lc-panel-heading"><div><h2>${title}</h2>${sub ? `<p class="lc-sub">${sub}</p>` : ""}</div>${count ? `<span class="lc-count">${count}</span>` : ""}</div>`;
  if (!prior || !now) {
    return `<section class="lc-panel lc-rail-navy lc-compare">${head("Against the last Season", "no earlier crossing")}`
      + `<div class="lc-empty">The first crossing has nothing to be read against. It sets the mark.</div></section>`;
  }
  const then = seasonMeasures(prior);
  const rows = [
    ["Marked-day rate", now.markedRate, then.markedRate, v => `${Math.round(v)}%`],
    ["Watches held", now.watches, then.watches, v => String(Math.round(v))],
    ["Crossings a week", now.perWeek, then.perWeek, v => v.toFixed(1)],
    ["Victories", now.victories, then.victories, v => String(Math.round(v))],
  ];
  /* A percentage against a near-empty prior Season is noise — "+1291%" says
     nothing. Report a multiple past a threshold, and say plainly when there is
     nothing to compare against. */
  const change = (a, b) => {
    if (!a && !b) return {text: "—", tone: "is-flat"};
    if (!b) return {text: "new", tone: "is-up"};
    const ratio = a / b;
    if (ratio >= 3) return {text: `×${ratio.toFixed(1)}`, tone: "is-up"};
    const pct = Math.round((a - b) / b * 100);
    return {text: `${pct >= 0 ? "+" : ""}${pct}%`, tone: pct >= 0 ? "is-up" : "is-down"};
  };
  return `<section class="lc-panel lc-rail-navy lc-compare">
    ${head("Against the last Season", `Season ${prior.sequence}${prior.name ? " — " + esc(prior.name) : ""}`)}
    ${rows.map(([label, a, b, fmt]) => {
      const peak = Math.max(a, b, 0.0001);
      const {text, tone} = change(a, b);
      return `<div class="lc-cmp-row">
        <div class="lc-cmp-head"><span>${label}</span><b class="${tone}">${text}</b></div>
        <div class="lc-cmp-bar is-now"><i style="width:${a / peak * 100}%"></i></div>
        <div class="lc-cmp-bar is-then"><i style="width:${b / peak * 100}%"></i></div>
        <div class="lc-cmp-foot"><span>${fmt(a)}</span><span>${fmt(b)}</span></div>
      </div>`;
    }).join("")}
    <p class="lc-guidance">Navy this Season &middot; grey the last</p>
  </section>`;
}

function monthsPanel(season) {
  const months = seasonMonths(season);
  const peak = Math.max(1, ...months.map(month => month.marked));
  const total = months.reduce((sum, month) => sum + month.marked, 0);
  const current = `${parseDate(todayIso()).getFullYear()}-${parseDate(todayIso()).getMonth()}`;
  return `<section class="lc-panel lc-rail-brass lc-months-panel">
    <div class="lc-panel-heading"><div><h2>Months of consistency</h2><p class="lc-sub">${total} marked day${total === 1 ? "" : "s"}</p></div></div>
    <div class="lc-month-rows">${months.map(month => `<button type="button" class="lc-month-row ${`${month.year}-${month.month}` === current ? "is-current" : ""}" data-goto-month="${month.year}-${month.month}" title="Show ${month.label} on the calendar">`
      + `<span class="lc-month-lab">${month.label}</span>`
      + `<span class="lc-month-track"><i style="width:${month.marked / peak * 100}%"></i></span>`
      + `<b>${month.marked}</b></button>`).join("")}</div>
    <p class="lc-guidance">Across ${months.length} month${months.length === 1 ? "" : "s"} of the crossing. Select one to read it below.</p>
  </section>`;
}

/* Every Season — closed, active, drafted — is read in the Season view. */
function openSeason(id) {
  viewedSeason = id === activeSeason()?.id ? null : id;
  seasonTab = "dashboard";
  setView("season");
  renderSeason();
  window.scrollTo({top: 0, behavior: "smooth"});
}

function renderSeason() {
  const target = qs("[data-season-dashboard]");
  if (viewedSeason && !seasonById(viewedSeason)) viewedSeason = null;
  const season = viewedSeason ? seasonById(viewedSeason) : activeSeason();
  const isViewing = Boolean(viewedSeason) && viewedSeason !== activeSeason()?.id;
  if (!season) {
    target.innerHTML = `<div class="lc-empty"><h2>No active Season</h2><p>Create an Ambition, then plot a fixed Season from Map → Seasons.</p><button type="button" class="lc-primary-button" data-go-map>Open the Map</button></div>`;
    qs("[data-go-map]", target).addEventListener("click", () => { setView("map"); setMapView("seasons"); });
    return;
  }
  const timing = seasonTiming(season);
  const projects = state.projects.filter(project => project.season_id === season.id);
  const victories = projects.filter(project => project.state === "victory").length;
  const seasonTasks = state.tasks.filter(task => projects.some(project => project.id === task.project_id));
  const completedTasks = seasonTasks.filter(task => task.completed_at).length;
  const needles = [...needleDates()].filter(date => date >= season.start_date && date <= season.end_date).length;
  const drift = projects.find(project => project.state === "on_course" && !state.wake.some(event => event.event_type === "task_completed" && event.project_id === project.id && new Date(event.occurred_at) > addDays(new Date(), -9)));

  const effort = effortByProject(season);
  const effortTotal = effort.reduce((sum, item) => sum + item.days, 0);
  const months = wakeBehind();
  const monthsMarked = months.reduce((sum, item) => sum + item.marked, 0);

  // --- Where are we going: honest distance-to-Victory ---
  const remainingProjects = projects.filter(project => project.state !== "victory" && tasksForProject(project.id).length);
  const openTasks = remainingProjects.reduce((sum, project) => sum + tasksForProject(project.id).filter(task => !task.completed_at).length, 0);
  // for a closed Season the denominator is its own length, not the days since it began
  const lastDay = season.end_date < todayIso() ? season.end_date : todayIso();
  const daysElapsed = Math.max(1, Math.round((parseDate(lastDay) - parseDate(season.start_date)) / 86400000) + 1);
  const pacePerDay = completedTasks / daysElapsed;
  const daysNeeded = pacePerDay > 0 ? Math.round(openTasks / pacePerDay) : null;
  const verdictState = projects.length && victories === projects.length
    ? "Destination reached — every required Project is a Victory."
    : `${remainingProjects.length} required Project${remainingProjects.length === 1 ? "" : "s"} still between you and Victory.`;
  const paceNote = daysNeeded == null
    ? "No Tasks completed yet — the pace is not set."
    : `${openTasks} required Task${openTasks === 1 ? "" : "s"} remain. At this pace (${pacePerDay.toFixed(2)}/day) that is about ${daysNeeded} days; ${timing.remaining} remain — ${daysNeeded <= timing.remaining ? "on track." : "behind. The clearest lever is finishing this week's Main Focus."}`;

  const band = `<div class="lc-band lc-band--season">
    <div class="lc-band-body">
      <p class="lc-kicker">Season ${season.sequence}${season.name ? " — " + esc(season.name) : ""} &middot; ${esc(season.status)} &middot; ${fmtDate(season.start_date, {day: "numeric", month: "short"})} – ${fmtDate(season.end_date, {day: "numeric", month: "short", year: "numeric"})}</p>
      <h1 class="lc-band-title">${esc(season.north_star)}</h1>
      <div class="lc-band-foot lc-filter-row" role="tablist">
        <button type="button" data-season-tab="dashboard" aria-pressed="${seasonTab === "dashboard"}">Season</button>
        <button type="button" data-season-tab="victory" aria-pressed="${seasonTab === "victory"}">Victory</button>
      </div>
    </div>
    <div class="lc-band-side">
      ${isViewing ? `<button type="button" class="lc-primary-button" data-back-to-active>Back to the current Season</button>` : ""}
      <p class="lc-band-meta">${season.status === "closed"
        ? `Crossing recorded &middot; ${timing.weeks} weeks &middot; ${verdictState}`
        : `<b>${timing.remaining}</b> days left &middot; week <b>${timing.current}</b> of ${timing.weeks} &middot; ${verdictState}`}</p>
    </div>
  </div>`;
  const tabs = "";

  // one ledger: what is committed, what has been earned, and where the effort went
  const kept = seasonFocusStats(season);
  const daysWorkedPct = Math.round(needles / Math.max(daysElapsed, 1) * 100);
  const perWeek = (completedTasks / Math.max(timing.current, 1)).toFixed(1);
  const stat = (value, sub, label, tone = "") =>
    `<div class="${tone}"><strong>${value}${sub ? `<span>/${sub}</span>` : ""}</strong><small>${label}</small></div>`;

  const ledger = `<section class="lc-panel lc-rail-sea lc-ledger">
      <div class="lc-panel-heading"><div><h2>${isViewing ? "This Season’s record" : "This Season"}</h2><p class="lc-sub">${isViewing ? `${timing.weeks} weeks` : `Week ${timing.current} of ${timing.weeks}`}</p></div><span class="lc-count">${isViewing ? esc(season.status) : `${timing.remaining} days left`}</span></div>
      ${isViewing
        ? `<div class="lc-side-focus is-main"><span class="lc-sub">Closing reflection</span><strong>${esc(season.closing_reflection || (season.status === "draft" ? "Not yet begun." : "No closing reflection recorded."))}</strong></div>`
          + (season.completion_evidence?.length ? `<div class="lc-side-focus is-health"><span class="lc-sub">Completion evidence</span><strong>${season.completion_evidence.map(esc).join(" &middot; ")}</strong></div>` : "")
        : `<div class="lc-side-focus is-main"><span class="lc-sub">Main Focus · this week</span><strong>${state.main_focus ? esc(projectLabel(state.main_focus.project_id)) : "Not set"}</strong></div>`
          + `<div class="lc-side-focus is-health"><span class="lc-sub">Upkeep · this week</span><strong>${state.health_focus ? esc(state.health_focus.title) : "Not set"}</strong></div>`}
      <div class="lc-score-grid">
        ${stat(victories, projects.length, "Victories")}
        ${stat(completedTasks, seasonTasks.length, "Req. Tasks")}
        ${stat(kept.mainComplete, kept.mainTotal, "Main weeks")}
        ${stat(kept.healthComplete, kept.healthTotal, "Upkeep weeks")}
        ${stat(needles, "", "Needle Days")}
        ${stat(perWeek, "", "Tasks / week")}
      </div>
      <div class="lc-ledger-meter" role="img" aria-label="${daysWorkedPct}% of elapsed days carry a crossing">
        <div class="lc-ledger-meter-bar"><i style="width:${daysWorkedPct}%"></i></div>
        <p class="lc-sub">${daysWorkedPct}% of ${isViewing ? `its ${daysElapsed} days` : `the ${daysElapsed} days so far`} carry a crossing</p>
      </div>
      <div class="lc-ledger-effort">
        <p class="lc-label">Effort by Project<span>${effortTotal} Needle Day${effortTotal === 1 ? "" : "s"}</span></p>
        ${effortTotal
          ? `<div class="lc-effort-bar">${effort.map((item, index) => `<i style="flex:${item.days};background:${EFFORT_COLOURS[index % EFFORT_COLOURS.length]}" title="${esc(item.title)} · ${item.days}d"></i>`).join("")}</div>`
            + `<div class="lc-effort-key">${effort.map((item, index) => `<span><i style="background:${EFFORT_COLOURS[index % EFFORT_COLOURS.length]}"></i>${esc(item.title)} · ${item.days}d</span>`).join("")}</div>`
          : `<div class="lc-empty">No Project Tasks completed yet.</div>`}
        <p class="lc-guidance">A strong chain can still leave a required Project untouched.</p>
      </div>
    </section>`;

  const calendar = `<section class="lc-panel lc-rail-sea lc-season-calendar" data-season-calendar>${calendarHtml(season)}</section>`;

  const projectList = `<section class="lc-panel lc-season-projects"><div class="lc-panel-heading"><div><h2>Required outcomes</h2></div></div><div class="lc-season-project-list">${projects.length ? projects.map(project => { const tasks = tasksForProject(project.id); const completed = completedTasksForProject(project.id).length; const progress = tasks.length ? Math.round(completed / tasks.length * 100) : 0; const label = project.state.replaceAll("_", " ");
    return `<div class="lc-season-project-item">`
      + `<div class="lc-season-project-head"><strong>${esc(project.title)}</strong><b>${completed} / ${tasks.length}</b></div>`
      + `<div class="lc-progress-track"><div class="lc-progress-fill" style="--progress:${progress}%"></div></div>`
      + `<span class="lc-season-project-state ${project.state === "victory" ? "is-victory" : ""}">${esc(label)}</span></div>`; }).join("") : `<div class="lc-empty">No Projects assigned.</div>`}</div>${drift ? `<div class="lc-drift"><strong>Drift Warning</strong><br>${esc(drift.title)} has received no Project Task completion in nine days.</div>` : ""}</section>`;

  // three measures across the top, then the calendar with outcomes beside it
  const measures = `<div class="lc-season-measures">${comparisonPanel(season)}${monthsPanel(season)}${ledger}</div>`;
  const dashboard = measures + `<div class="lc-season-top">${calendar}<div class="lc-season-sidebar">${projectList}</div></div>`;

  target.innerHTML = `${band}${tabs}${seasonTab === "victory" ? seasonVictoryHtml(season, {timing, projects, victories, seasonTasks, completedTasks, remainingProjects, openTasks, pacePerDay, daysNeeded, verdictState, paceNote, months, monthsMarked, drift}) : dashboard}`;

  qs("[data-back-to-active]", target)?.addEventListener("click", () => { viewedSeason = null; renderSeason(); });
  qsa("[data-goto-month]", target).forEach(button => button.addEventListener("click", () => {
    scrollCalendarTo(button.dataset.gotoMonth);
    qsa("[data-goto-month]", target).forEach(other => other.classList.toggle("is-current", other === button));
  }));
  qsa("[data-season-tab]", target).forEach(button => button.addEventListener("click", () => {
    seasonTab = button.dataset.seasonTab;
    renderSeason();
  }));
  if (seasonTab === "dashboard") bindSeasonCalendar(season);
}

/* ---- Season → Victory: what is done, what remains, and the honest pace ---- */
function seasonVictoryHtml(season, d) {
  const done = d.projects.filter(project => project.state === "victory");
  const bearings = bearingLines(season.operating_bearing);
  const reached = d.projects.length && d.victories === d.projects.length;

  const nextAction = state.main_focus && !state.main_focus.completed_at
    ? `Finish this week's Main Focus: <b>${esc(projectLabel(state.main_focus.project_id))}</b>.`
    : d.remainingProjects.length
      ? `Set a Main Focus on <b>${esc(d.remainingProjects[0].title)}</b> — it carries the most open Tasks.`
      : "Nothing is required. The Victory conditions are met.";

  const remaining = `<section class="lc-panel lc-rail-star">
    <div class="lc-panel-heading"><div><h2>What remains</h2></div><span class="lc-count">${d.openTasks} open Task${d.openTasks === 1 ? "" : "s"}</span></div>
    ${d.remainingProjects.length ? `<div class="lc-vic-list">${d.remainingProjects.map(project => {
      const tasks = tasksForProject(project.id);
      const open = tasks.filter(task => !task.completed_at);
      const drifting = d.drift && d.drift.id === project.id;
      return `<div class="lc-vic-row"><div class="lc-vic-name">${esc(project.title)}</div>`
        + `<div class="lc-vic-meta">${tasks.length - open.length} of ${tasks.length} Tasks · ${esc(project.state.replaceAll("_", " "))}</div>`
        + `<div class="lc-vic-next ${drifting ? "is-drift" : ""}">${drifting ? "drifting · no Task in nine days" : open.length ? "next: " + esc(open[0].title) : "every Task is crossed"}</div></div>`;
    }).join("")}</div>` : `<div class="lc-empty">Every required Project has reached Victory.</div>`}
  </section>`;

  const completed = `<section class="lc-panel lc-rail-olive">
    <div class="lc-panel-heading"><div><h2>Completed, with evidence</h2></div><span class="lc-count">${done.length} Victor${done.length === 1 ? "y" : "ies"}</span></div>
    ${done.length ? `<div class="lc-vic-list">${done.map(project => `<div class="lc-vic-row is-won"><div class="lc-vic-name">${esc(project.title)}</div><div class="lc-vic-meta">${project.completed_at ? "Victory " + fmtDate(eventSydneyDate(project.completed_at)) : "Victory"}</div><div class="lc-vic-next is-evidence">${esc(project.evidence || "No evidence recorded.")}</div></div>`).join("")}</div>` : `<div class="lc-empty">No Project has reached Victory yet.</div>`}
  </section>`;

  const pace = `<section class="lc-panel lc-rail-brass">
    <div class="lc-panel-heading"><div><h2>Pace, plainly</h2></div></div>
    <p class="lc-pace">${d.paceNote}</p>
    <p class="lc-label" style="margin-top:12px">Clearest next action</p>
    <p class="lc-vic-action">${nextAction}</p>
  </section>`;

  const wake = `<section class="lc-panel lc-months">
    <div class="lc-panel-heading"><div><h2>The Wake behind you</h2></div><span class="lc-count">${d.monthsMarked} days marked</span></div>
    ${d.months.map(month => `<button type="button" class="lc-month-row ${month.current ? "is-current" : ""}" data-cal-month="${month.year}-${month.month}"><span class="lc-month-label">${esc(month.label)}</span><div class="lc-progress-track"><div class="lc-progress-fill ${month.current ? "" : "lc-progress-fill--navy"}" style="--progress:${Math.round(month.marked / Math.max(month.of, 1) * 100)}%"></div></div><span class="lc-month-value">${month.marked}</span></button>`).join("")}
    <p class="lc-guidance">The point is not a perfect month — it is that the bars keep getting longer. Click one to open it.</p>
  </section>`;

  const bearingsPanel = `<section class="lc-panel lc-rail-sea">
    <div class="lc-panel-heading"><div><h2>Operating Bearings</h2></div></div>
    ${bearings.length ? `<div class="lc-direction-grid">${bearings.map((bearing, index) => expandableDirection(index, bearing, false)).join("")}</div>` : `<div class="lc-empty">No Operating Bearings set for this Season.</div>`}
  </section>`;

  const ending = `<section class="lc-panel lc-rail-navy">
    <div class="lc-panel-heading"><div><h2>When this Season ends</h2></div></div>
    <p class="lc-vic-ending">It seals on <b>${fmtDate(season.end_date)}</b> (hard end) or the moment every required Project reaches Victory — whichever comes first. Completed Projects are sealed with their evidence. Anything unfinished moves to <b>To Revisit</b>, the original attempt kept immutable. A snapshot is written to the Map.</p>
  </section>`;

  return `<section class="lc-panel lc-rail-star lc-vic-head">
      <p class="lc-kicker">Distance to Victory</p>
      <h2 class="lc-vic-state">${reached ? "Destination reached." : d.verdictState}</h2>
      <p class="lc-guidance">${d.remainingProjects.length} required Project${d.remainingProjects.length === 1 ? "" : "s"} · ${d.timing.remaining} days · no probability score, just the honest picture.</p>
    </section>`
    + `<div class="lc-season-top">${remaining}<div class="lc-season-sidebar">${pace}${ending}</div></div>`
    + `<div class="lc-victory-row">${completed}${wake}</div>`
    + `<div class="lc-victory-row is-full">${bearingsPanel}</div>`;
}

function calMonthKey(date) { return `${date.getFullYear()}-${date.getMonth()}`; }

function refreshSeasonCalendar(season) {
  const panel = qs("[data-season-calendar]");
  if (!panel) return;
  panel.innerHTML = calendarHtml(season);
  bindSeasonCalendar(season);
}

function bindSeasonCalendar(season) {
  // open on the current month of an active Season; on the last month of a closed one
  const scroll = qs("[data-cal-scroll]");
  if (!scroll) return;
  const today = parseDate(todayIso());
  const wanted = season.end_date < todayIso() ? parseDate(season.end_date) : today;
  // wait for layout, or offsetTop is still zero
  requestAnimationFrame(() => scrollCalendarTo(`${wanted.getFullYear()}-${wanted.getMonth()}`));
}

/* Bring one month of the crossing to the top of the calendar and mark it. */
function scrollCalendarTo(key) {
  const scroll = qs("[data-cal-scroll]");
  if (!scroll) return;
  const target = qs(`[data-cal-month="${key}"]`, scroll) || scroll.lastElementChild;
  if (!target) return;
  // measured from rects, so it holds whatever the offsetParent happens to be.
  // Instant, not smooth: smooth scrolling in this container does not settle, and a
  // month you asked for should simply be there.
  scroll.scrollTop += target.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
  qsa("[data-cal-month]", scroll).forEach(month => month.classList.toggle("is-shown", month === target));
}

/* The month grid. Each week carries a left rail whose two halves report that
   week's commitments: upper = Main Focus, lower = Upkeep. A whole-row
   tint reinforces it without colliding with the day marks. */
function calendarGridHtml(reference, {compact = false, season = null} = {}) {
  const year = reference.getFullYear();
  const month = reference.getMonth();
  const first = new Date(year, month, 1, 12);
  const offset = (first.getDay() + 6) % 7; // Monday-first
  const total = new Date(year, month + 1, 0).getDate();
  const needles = needleDates();
  const health = healthDates();

  const cells = [];
  for (let i = 0; i < offset; i += 1) cells.push(null);
  for (let d = 1; d <= total; d += 1) cells.push(new Date(year, month, d, 12));
  while (cells.length % 7) cells.push(null);

  let grid = "";
  for (let w = 0; w < cells.length / 7; w += 1) {
    const rowCells = cells.slice(w * 7, w * 7 + 7);
    const anchor = rowCells.find(Boolean);
    const week = anchor ? weekCompletionsForDate(dateIso(anchor)) : {main: false, health: false};
    const days = rowCells.map(date => {
      if (!date) return `<span class="lc-cal-day is-blank"></span>`;
      const iso = dateIso(date);
      const outside = season && (iso < season.start_date || iso > season.end_date);
      return `<span class="lc-cal-day ${needles.has(iso) ? "is-needle" : ""} ${health.has(iso) ? "has-health" : ""} ${iso === todayIso() ? "is-today" : ""} ${outside ? "is-outside" : ""}">${date.getDate()}</span>`;
    }).join("");
    const label = [week.main ? "Main Focus" : null, week.health ? "Upkeep" : null].filter(Boolean).join(" and ");
    // the week's verdict is drawn as rules under the row, not beside it
    const ledger = `<span class="lc-wk-ledger" title="${label ? label + " completed this week" : "No weekly commitment completed"}" aria-hidden="true"></span>`;
    grid += `<div class="lc-cal-week ${week.main ? "has-main" : ""} ${week.health ? "has-health" : ""}">${days}${anchor ? ledger : ""}</div>`;
  }

  const names = compact ? ["M", "T", "W", "T", "F", "S", "S"] : ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const weekdays = names.map(day => `<span class="lc-cal-weekday">${day}</span>`).join("");
  return `<div class="lc-cal-grid ${compact ? "is-compact" : ""}"><div class="lc-cal-week lc-cal-weekdays">${weekdays}</div>${grid}</div>`;
}

function calendarHtml(season) {
  const months = seasonMonths(season);
  const needles = needleDates();
  const health = healthDates();
  const span = `${fmtDate(season.start_date, {month: "long"})} – ${fmtDate(season.end_date, {month: "long", year: "numeric"})}`;
  const body = months.map(({year, month, label}) => {
    const ref = new Date(year, month, 1, 12);
    const days = new Date(year, month + 1, 0).getDate();
    let inSeason = 0, marked = 0;
    for (let d = 1; d <= days; d += 1) {
      const iso = dateIso(new Date(year, month, d, 12));
      if (iso < season.start_date || iso > season.end_date || iso > todayIso()) continue;
      inSeason += 1;
      if (needles.has(iso) || health.has(iso)) marked += 1;
    }
    return `<div class="lc-cal-month" data-cal-month="${year}-${month}">`
      + `<div class="lc-cal-month-head"><h3>${new Intl.DateTimeFormat("en-AU", {month: "long", year: "numeric"}).format(ref)}</h3>`
      + `<span>${inSeason ? `${marked} of ${inSeason} days marked` : "not yet begun"}</span></div>`
      + calendarGridHtml(ref, {season})
      + `</div>`;
  }).join("");
  return `<div class="lc-calendar-header">`
    + `<div><p class="lc-kicker">Season calendar</p><h2>${esc(span)}</h2></div>`
    + `<div class="lc-cal-legend"><span><span class="lc-lg-x">&times;</span> Project Task</span><span><span class="lc-lg-h"></span> upkeep</span>`
    + `<span class="lc-lg-break"></span>`
    + `<span><span class="lc-lg-m"></span> week Main Focus met</span><span><span class="lc-lg-hw"></span> Upkeep met</span></div>`
    + `</div>`
    + `<div class="lc-cal-scroll" data-cal-scroll>${body || `<div class="lc-empty">This Season covers no months yet.</div>`}</div>`;
}

function setMapView(view) {
  currentMapView = view;
  qsa("[data-map-view]").forEach(section => { section.hidden = section.dataset.mapView !== view; });
  qsa("[data-map-view-button]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.mapViewButton === view)));
}

// "Under way" — how long the whole voyage has run, and whether the next leg exists
function renderPassage() {
  const el = qs("[data-passage]");
  if (!el) return;
  const seasons = [...state.seasons].sort((a, b) => (a.start_date || "").localeCompare(b.start_date || ""));
  const first = seasons.find(season => season.start_date);
  const crossed = seasons.filter(season => season.status === "closed").length;
  const current = activeSeason();
  const next = seasons.find(season => season.start_date && current && season.start_date > (current.end_date || current.start_date));
  const parts = [];
  if (first) parts.push(`Since ${fmtDate(first.start_date, {month: "short", year: "numeric"})}`);
  parts.push(`${crossed} Season${crossed === 1 ? "" : "s"} crossed`);
  parts.push(next
    ? `Season ${next.sequence} drafted for ${fmtDate(next.start_date, {month: "short", year: "numeric"})}`
    : "no next Season drafted");
  el.textContent = parts.join(" · ");
}

function renderMap() {
  qs("[data-purpose]").textContent = state.profile.purpose || "Write the Purpose that your Ambitions are meant to serve.";
  renderPassage();
  renderMapOverview();
  renderAmbitions();
  renderSeasonArchive();
}

function routeSeasons() {
  return [...state.seasons].sort((a, b) => a.start_date.localeCompare(b.start_date));
}

function renderMapOverview() {
  const route = routeSeasons();
  const horizon = horizonSeason();
  qs("[data-season-route]").innerHTML = route.length ? route.map(season => {
    const projects = state.projects.filter(project => project.season_id === season.id);
    const victories = projects.filter(project => project.state === "victory").length;
    const focus = seasonFocusStats(season);
    const weeks = seasonTiming(season).weeks;
    const isHorizon = horizon?.id === season.id;
    const measures = season.start_date <= todayIso() ? seasonMeasures(season) : null;
    const rate = measures && measures.elapsed ? Math.round(measures.markedRate) : null;
    return `<button type="button" class="lc-route-card ${season.status === "active" ? "is-current" : ""} ${season.status === "draft" ? "is-draft" : ""}" data-route-season="${season.id}"><div><p class="lc-kicker">${isHorizon ? "The Horizon · next Season" : `Season ${season.sequence}`} · ${fmtDate(season.start_date, {month: "short"})}–${fmtDate(season.end_date, {month: "short", year: "numeric"})}</p><span class="lc-route-status">${season.status === "closed" ? "Crossing recorded" : season.status === "active" ? "Current Season" : isHorizon ? "Horizon" : "Drafted future"}</span></div><div><p class="lc-label">North Star · ${esc(season.ambition_title || "No Ambition")}</p><h3>${esc(season.north_star)}</h3></div><div class="lc-progress-track"><div class="lc-progress-fill ${season.status === "active" ? "" : "lc-progress-fill--navy"}" style="--progress:${rate || 0}%"></div></div>`
      + `<div class="lc-route-card-footer">${rate == null ? "Not yet begun" : `${rate}% marked`} · ${victories} Victor${victories === 1 ? "y" : "ies"}<br>${weeks} weeks · ${projects.length} Projects · ${focus.mainComplete}/${focus.mainTotal} Main</div></button>`;
  }).join("") : `<div class="lc-empty">Plot a Season to begin the route.</div>`;
  qsa("[data-route-season]").forEach(button => button.addEventListener("click", () => openSeason(button.dataset.routeSeason)));
  const season = activeSeason();
  const bearings = bearingLines(season?.operating_bearing);
  qs("[data-operating-bearing]").innerHTML = season
    ? (bearings.length
      ? `<div class="lc-direction-grid">${bearings.map((bearing, index) => expandableDirection(index, bearing, false)).join("")}</div><p class="lc-guidance">Set when the Season begins. Bearings can be clarified during the crossing; the North Star, required Projects and hard end cannot.</p>`
      : `<div class="lc-empty">No Operating Bearings set.</div>`)
    : `<div class="lc-empty">Begin a Season to set its Operating Bearings.</div>`;
  qs("[data-principles]").innerHTML = state.profile.principles?.length
    ? `<div class="lc-direction-grid">${state.profile.principles.map((value, index) => expandableDirection(index, value, false)).join("")}</div><p class="lc-guidance">Enduring rules across every Season. The same set can be carried forward.</p>`
    : `<div class="lc-empty">No durable Principles written yet.</div>`;
}

function renderAmbitions() {
  const target = qs("[data-ambitions]");
  const northStarId = activeSeason()?.ambition_id;
  target.innerHTML = state.ambitions.length ? state.ambitions.map((ambition, index) => {
    const seasons = state.seasons.filter(season => season.ambition_id === ambition.id);
    const projects = state.projects.filter(project => project.ambition_id === ambition.id);
    const victories = projects.filter(project => project.state === "victory").length;
    const isNorthStar = ambition.id === northStarId;
    const progress = projects.length ? Math.round(victories / projects.length * 100) : 0;
    const tone = isNorthStar ? "star" : ["sea", "brass", "olive"][index % 3];
    return `<button type="button" class="lc-ambition-card lc-top-${tone} ${isNorthStar ? "is-north-star" : ""}" data-ambition-card="${ambition.id}">`
      + `<p class="lc-kicker">${isNorthStar ? "Current North Star" : "Ambition"}</p>`
      + `<h2>${esc(ambition.title)}</h2><p>${esc(ambition.description || "No description yet.")}</p>`
      + `<div class="lc-progress-track"><div class="lc-progress-fill" style="--progress:${progress}%"></div></div>`
      + `<div class="lc-ambition-stats"><span>${seasons.length} Season${seasons.length === 1 ? "" : "s"}</span><span>${victories} Victories</span><span>${projects.length} Projects</span></div></button>`;
  }).join("") : `<div class="lc-empty"><h2>No Ambitions yet</h2><p>Ambitions are enduring directions. Create one before plotting a Season.</p></div>`;
  qsa("[data-ambition-card]").forEach(button => button.addEventListener("click", () => openAmbitionDetail(button.dataset.ambitionCard)));
}

function openAmbitionDetail(id) {
  const ambition = ambitionById(id);
  if (!ambition) return;
  const dialog = qs("#ambition-detail-dialog");
  const seasons = [...state.seasons].filter(season => season.ambition_id === id).sort((a, b) => a.start_date.localeCompare(b.start_date));
  const projects = state.projects.filter(project => project.ambition_id === id);
  const projectIds = new Set(projects.map(project => project.id));
  const byState = key => projects.filter(project => project.state === key);
  const taskEvents = state.wake.filter(event => event.event_type === "task_completed" && projectIds.has(event.project_id));
  const needleDayCount = new Set(taskEvents.map(event => eventSydneyDate(event.occurred_at))).size;
  const lastAdvance = taskEvents.map(event => event.occurred_at).sort().at(-1);
  const isNorthStar = activeSeason()?.ambition_id === id;

  const seasonRow = season => {
    const sp = state.projects.filter(project => project.season_id === season.id);
    const victories = sp.filter(project => project.state === "victory").length;
    const label = season.status === "active" ? "current" : season.status === "draft" ? "drafted" : "closed";
    return `<li><div><strong>${esc(season.name || season.north_star)}</strong><small>${fmtDate(season.start_date)} – ${fmtDate(season.end_date)} · ${label}</small></div><p>${esc(season.north_star)}</p><small>${sp.length} Projects · ${victories} Victories · ${esc(season.closing_reflection || (season.status === "active" ? "still underway" : "no reflection recorded"))}</small></li>`;
  };
  const projectGroup = (label, items, tone) => items.length ? `<div class="lc-amb-group"><p class="lc-label">${label} · ${items.length}</p><ul class="lc-amb-project-list ${tone}">${items.map(project => {
    const tasks = tasksForProject(project.id);
    const done = tasks.filter(task => task.completed_at).length;
    const where = project.season_id ? esc(seasonById(project.season_id)?.name || "a Season") : "no Season";
    return `<li><strong>${esc(project.title)}</strong><small>${done}/${tasks.length} Tasks · ${where}${project.completed_at ? ` · Victory ${fmtDate(eventSydneyDate(project.completed_at))}` : ""}</small></li>`;
  }).join("")}</ul></div>` : "";

  qs("[data-ambition-detail]", dialog).innerHTML = `
    <div class="lc-dialog-heading"><div><p class="lc-kicker">Enduring direction${isNorthStar ? " · current North Star" : ""}</p><h2>${esc(ambition.title)}</h2></div><button type="button" data-close-ambition aria-label="Close">×</button></div>
    <p>${esc(ambition.description || "No description written yet.")}</p>
    <div class="lc-amb-stats">
      <div><strong>${seasons.length}</strong><span>Seasons steered</span></div>
      <div><strong>${byState("victory").length}</strong><span>Victories</span></div>
      <div><strong>${needleDayCount}</strong><span>Needle Days</span></div>
      <div><strong>${lastAdvance ? fmtDate(eventSydneyDate(lastAdvance)) : "—"}</strong><span>Last advance</span></div>
    </div>
    <div><p class="lc-label">Seasons with this North Star</p>${seasons.length ? `<ul class="lc-amb-season-list">${seasons.map(seasonRow).join("")}</ul>` : `<p class="lc-guidance">Not yet chosen as a Season's North Star. Plot a Season to give it a finite crossing.</p>`}</div>
    ${projectGroup("Victories", byState("victory"), "is-victory")}
    ${projectGroup("On Course", byState("on_course"), "is-on-course")}
    ${projectGroup("Ideas", byState("idea"), "is-idea")}
    ${projectGroup("To Revisit", byState("to_revisit"), "is-revisit")}
    ${projects.length ? "" : `<p class="lc-guidance">No Projects carry this Ambition yet.</p>`}
  `;
  qs("[data-close-ambition]", dialog).addEventListener("click", () => dialog.close());
  dialog.showModal();
}

function renderSeasonArchive() {
  const sorted = [...state.seasons].sort((a, b) => a.start_date.localeCompare(b.start_date));
  const horizon = horizonSeason();
  const plotSeasonButton = qs("[data-plot-season-button]");
  if (plotSeasonButton) plotSeasonButton.hidden = Boolean(horizon);
  // one full-width row per Season: state, north star, marked-day rate, victories
  qs("[data-season-archive]").innerHTML = sorted.length ? sorted.map(season => {
    const projects = state.projects.filter(project => project.season_id === season.id);
    const victories = projects.filter(project => project.state === "victory").length;
    const status = horizon?.id === season.id ? "horizon" : season.status;
    const measures = season.start_date <= todayIso() ? seasonMeasures(season) : null;
    const rate = measures && measures.elapsed ? Math.round(measures.markedRate) : null;
    return `<button type="button" class="lc-season-row is-${esc(status)}" data-season-card="${season.id}">
      <div class="lc-season-row-when"><p class="lc-kicker">${esc(status)}</p><span>${fmtDate(season.start_date, {day: "numeric", month: "short"})} – ${fmtDate(season.end_date, {day: "numeric", month: "short", year: "numeric"})}</span></div>
      <div class="lc-season-row-what"><h2>${esc(season.north_star)}</h2><p class="lc-label">Season ${season.sequence}${season.name ? " — " + esc(season.name) : ""}</p></div>
      <div class="lc-season-row-rate">
        <div class="lc-progress-track"><div class="lc-progress-fill ${season.status === "active" ? "" : "lc-progress-fill--navy"}" style="--progress:${rate || 0}%"></div></div>
        <div class="lc-season-row-rate-foot"><span>Marked-day rate</span><b>${rate == null ? "—" : rate + "%"}</b></div>
      </div>
      <div class="lc-season-row-score"><b>${victories}</b><span>Victories</span></div>
    </button>`;
  }).join("") : `<div class="lc-empty">No Seasons recorded yet.</div>`;
  qsa("[data-season-card]").forEach(button => button.addEventListener("click", () => openSeason(button.dataset.seasonCard)));
}

function projectTaskRow(value = "") {
  return `<div class="lc-task-editor-row"><input type="text" data-task-input placeholder="A task this Project needs" value="${esc(value)}"><button type="button" class="lc-task-editor-remove" data-remove-task-row aria-label="Remove task">×</button></div>`;
}

/* ---- phrase + description editor (Bearings, Principles) ---- */
function pairRow(phrase = "", detail = "") {
  return `<div class="lc-pair-row"><input type="text" data-pair-phrase placeholder="Phrase" value="${esc(phrase)}"><input type="text" data-pair-detail placeholder="Why it matters (optional)" value="${esc(detail)}"><button type="button" class="lc-task-editor-remove" data-remove-pair-row aria-label="Remove">×</button></div>`;
}

function bindPairRows() {
  qsa("[data-remove-pair-row]").forEach(button => {
    if (button.dataset.bound) return;
    button.dataset.bound = "1";
    button.addEventListener("click", () => {
      const editorRows = button.closest("[data-pair-rows]");
      const row = button.closest(".lc-pair-row");
      if (editorRows.children.length > 1) row.remove();
      else { qs("[data-pair-phrase]", row).value = ""; qs("[data-pair-detail]", row).value = ""; }
    });
  });
}

function fillPairEditor(editor, value) {
  const rows = qs("[data-pair-rows]", editor);
  const list = Array.isArray(value)
    ? value
    : String(value || "").split(/\r?\n/).map(item => item.trim()).filter(Boolean);
  const parts = list.map(directionParts);
  while (parts.length < 3) parts.push({title: "", detail: ""});
  rows.innerHTML = parts.map(part => pairRow(part.title, part.detail)).join("");
  bindPairRows();
}

function serializePairEditor(editor) {
  return qsa(".lc-pair-row", editor).map(row => {
    const phrase = qs("[data-pair-phrase]", row).value.trim();
    const detail = qs("[data-pair-detail]", row).value.trim();
    if (!phrase) return null;
    return detail ? `${phrase} | ${detail}` : phrase;
  }).filter(Boolean);
}

function bindProjectTaskRows() {
  qsa("[data-remove-task-row]").forEach(button => {
    if (button.dataset.bound) return;
    button.dataset.bound = "1";
    button.addEventListener("click", () => {
      const rows = qs("[data-task-rows]");
      if (rows.children.length > 1) button.closest(".lc-task-editor-row").remove();
      else qs("[data-task-input]", button.closest(".lc-task-editor-row")).value = "";
    });
  });
}

function resetProjectTaskEditor() {
  const rows = qs("[data-task-rows]");
  if (!rows) return;
  rows.innerHTML = projectTaskRow() + projectTaskRow() + projectTaskRow();
  bindProjectTaskRows();
  const add = qs("[data-add-task-row]");
  if (add) add.disabled = false;
}

function populateDailyTaskPicker() {
  const target = qs("[data-daily-task-picker]");
  const focusId = state.main_focus?.project_id;
  const openByProject = new Map();
  state.tasks.filter(task => !task.completed_at).forEach(task => {
    if (!openByProject.has(task.project_id)) openByProject.set(task.project_id, []);
    openByProject.get(task.project_id).push(task);
  });
  const order = [...openByProject.keys()].sort((a, b) => {
    if (a === focusId) return -1;
    if (b === focusId) return 1;
    return Number(projectById(b)?.state === "on_course") - Number(projectById(a)?.state === "on_course");
  });
  if (!order.length) {
    target.innerHTML = `<div class="lc-empty">No open Tasks anywhere. Add Tasks to a Project first.</div>`;
    return;
  }
  target.innerHTML = order.map(pid => {
    const isFocus = pid === focusId;
    const proj = projectById(pid);
    const tasks = openByProject.get(pid);
    return `<div class="lc-plan-group ${isFocus ? "is-focus" : ""}">`
      + `<p class="lc-plan-group-head"><span class="lc-sub">${isFocus ? "Main Focus Project" : esc((proj?.state || "project").replaceAll("_", " "))}</span><strong>${esc(projectLabel(pid))}</strong></p>`
      + tasks.map((task, index) => `<label class="lc-daily-choice"><input type="checkbox" name="task_ids" value="${task.id}" ${isFocus && index === 0 ? "checked" : ""}><span><strong>${esc(task.title)}</strong>${isFocus && index === 0 ? `<small>the next Task on this week's Main Focus</small>` : ""}</span></label>`).join("")
      + `</div>`;
  }).join("");
  const sync = () => {
    const selected = qsa('input[name="task_ids"]:checked', target);
    qsa('input[name="task_ids"]:not(:checked)', target).forEach(item => { item.disabled = selected.length >= 3; });
  };
  qsa('input[name="task_ids"]', target).forEach(input => input.addEventListener("change", sync));
  sync();
}

function populateForms() {
  const ambitionOptions = state.ambitions.map(item => `<option value="${item.id}">${esc(item.title)}</option>`).join("");
  const seasonOptions = state.seasons.map(item => `<option value="${item.id}">Season ${item.sequence}: ${esc(item.name || item.north_star)}${item.status === "active" ? " — current" : ""}</option>`).join("");
  qsa('select[name="ambition_id"]').forEach(select => {
    const blank = select.closest('[data-form="project"]') ? `<option value="" disabled ${select.value ? "" : "selected"}>Choose an Ambition</option>` : "";
    select.innerHTML = blank + ambitionOptions;
  });
  qsa('select[name="season_id"]').forEach(select => { select.innerHTML = `<option value="">No Season yet</option>` + seasonOptions; });
  const focusSelect = qs('[data-form="main_focus"] select[name="project_id"]');
  if (focusSelect) focusSelect.innerHTML = state.projects.filter(project => project.state === "on_course" && project.season_id === activeSeason()?.id).map(project => `<option value="${project.id}">${esc(project.title)}</option>`).join("");
  const dialogOpen = form => form?.closest("dialog")?.open;
  const profileForm = qs('[data-form="profile"]');
  if (profileForm && !dialogOpen(profileForm)) {
    profileForm.elements.purpose.value = state.profile.purpose || "";
    fillPairEditor(qs("[data-pair-editor]", profileForm), state.profile.principles || []);
  }
  const bearingsForm = qs('[data-form="bearings"]');
  if (bearingsForm && !dialogOpen(bearingsForm)) fillPairEditor(qs("[data-pair-editor]", bearingsForm), activeSeason()?.operating_bearing || "");
  const seasonForm = qs('[data-form="season"]');
  if (seasonForm && !dialogOpen(seasonForm)) fillPairEditor(qs("[data-pair-editor]", seasonForm), "");
  populateDailyTaskPicker();
  updateHealthPreview();
}

function updateHealthPreview() {
  const form = qs('[data-form="health_focus"]');
  if (!form || !state) return;
  const data = Object.fromEntries(new FormData(form).entries());
  data.target_days = Number(data.target_days || 1);
  data.target_value = Number(data.target_value || 1);
  data.scheduled_days = data.scheduled_days ? data.scheduled_days.split(",").map(item => item.trim()).filter(Boolean) : [];
  qs("[data-health-preview]", form).textContent = data.title ? `${data.title}. ${healthSentence(data)}` : "Your focus will appear here as one clear, measurable sentence.";
}

function renderAll() {
  if (!state) return;
  renderToday();
  renderProjects();
  renderSeason();
  renderMap();
  populateForms();
  setView(currentView);
  setMapView(currentMapView);
}

function formData(form) {
  const data = Object.fromEntries(new FormData(form).entries());
  if (form.dataset.form === "profile") data.principles = serializePairEditor(qs("[data-pair-editor]", form));
  if (form.dataset.form === "health_focus") {
    data.target_value = Number(data.target_value || 1);
    data.target_days = Number(data.target_days || 1);
    data.scheduled_days = data.scheduled_days.split(",").map(item => item.trim().toLowerCase()).filter(Boolean);
    data.season_id = activeSeason()?.id || null;
  }
  if (form.dataset.form === "daily_plan") {
    data.task_ids = qsa('input[name="task_ids"]:checked', form).map(input => input.value);
  }
  if (form.dataset.form === "bearings") {
    data.season_id = activeSeason()?.id || null;
    data.operating_bearing = serializePairEditor(qs("[data-pair-editor]", form)).join("\n");
  }
  if (form.dataset.form === "season") {
    delete data.duration_weeks;
    data.operating_bearing = serializePairEditor(qs("[data-pair-editor]", form)).join("\n");
  }
  if (form.dataset.form === "project") {
    data.tasks = qsa("[data-task-input]", form).map(input => input.value.trim()).filter(Boolean);
    delete data.season_id;
  }
  return data;
}

function updateSeasonEndDate() {
  const form = qs('[data-form="season"]');
  if (!form) return;
  const weeks = form.elements.duration_weeks.value;
  form.elements.end_date.readOnly = weeks !== "custom";
  if (weeks === "custom" || !form.elements.start_date.value) return;
  const start = parseDate(form.elements.start_date.value);
  form.elements.end_date.value = dateIso(addDays(start, Number(weeks) * 7 - 1));
}

// a live character count wherever a field is capped
function bindCounters() {
  qsa("[data-counted]").forEach(field => {
    const readout = field.parentElement?.querySelector("[data-counter]");
    if (!readout || field.dataset.counterBound) return;
    field.dataset.counterBound = "1";
    const max = field.maxLength;
    const sync = () => {
      readout.textContent = `${field.value.length} / ${max}`;
      readout.classList.toggle("is-full", field.value.length >= max);
    };
    field.addEventListener("input", sync);
    sync();
  });
}

function bindEvents() {
  bindCounters();
  qsa("[data-view-button]").forEach(button => button.addEventListener("click", () => setView(button.dataset.viewButton)));
  qsa("[data-map-view-button]").forEach(button => button.addEventListener("click", () => setMapView(button.dataset.mapViewButton)));
  qsa("[data-appearance-button]").forEach(button => button.addEventListener("click", () => applyAppearance(button.dataset.appearanceButton)));
  qsa("[data-open-dialog]").forEach(button => button.addEventListener("click", () => {
    populateForms();
    if (button.dataset.openDialog === "project-dialog") resetProjectTaskEditor();
    const dialog = document.getElementById(button.dataset.openDialog);
    if (dialog) dialog.showModal();
  }));
  qsa("[data-close-dialog]").forEach(button => button.addEventListener("click", () => button.closest("dialog")?.close()));
  qs(".lc-work-tally [data-begin-watch]")?.addEventListener("click", () => beginWatch());
  qs("[data-add-task-row]")?.addEventListener("click", event => {
    const rows = qs("[data-task-rows]");
    if (rows.children.length >= MAX_PROJECT_TASKS) return;
    rows.insertAdjacentHTML("beforeend", projectTaskRow());
    bindProjectTaskRows();
    if (rows.children.length >= MAX_PROJECT_TASKS) event.target.disabled = true;
  });
  qsa("[data-add-pair-row]").forEach(button => button.addEventListener("click", () => {
    qs("[data-pair-rows]", button.closest("[data-pair-editor]")).insertAdjacentHTML("beforeend", pairRow());
    bindPairRows();
  }));
  qsa("[data-project-filter]").forEach(button => button.addEventListener("click", () => {
    currentProjectFilter = button.dataset.projectFilter;
    qsa("[data-project-filter]").forEach(item => item.setAttribute("aria-pressed", String(item === button)));
    renderProjects();
  }));
  qs("[data-project-season-filter]").addEventListener("change", event => { currentProjectSeason = event.target.value; renderProjects(); });
  qs("[data-reset-demo]")?.addEventListener("click", async () => { localStorage.removeItem(demoStorageKey); await loadState(true); showToast("The public demonstration has been reset."); });
  qs('[data-form="health_focus"]')?.addEventListener("input", updateHealthPreview);
  qs('[data-form="season"] [name="start_date"]')?.addEventListener("change", updateSeasonEndDate);
  qs('[data-form="season"] [name="duration_weeks"]')?.addEventListener("change", updateSeasonEndDate);
  qsa("[data-form]").forEach(form => form.addEventListener("submit", async event => {
    event.preventDefault();
    const type = form.dataset.form;
    const actions = {profile: "save_profile", bearings: "save_season_bearings", ambition: "create_ambition", season: "create_season", project: "create_project", main_focus: "set_main_focus", health_focus: "set_health_focus", daily_plan: "set_daily_plan"};
    try {
      await act(actions[type], formData(form));
      form.closest("dialog").close();
      if (!["profile", "health_focus", "main_focus"].includes(type)) form.reset();
      showToast(`${type.replace("_", " ")} saved.`);
    } catch (error) { showToast(error.message, true); }
  }));
  window.addEventListener("hashchange", () => {
    const view = location.hash.slice(1);
    if (["today", "projects", "season", "map"].includes(view)) setView(view);
  });
  window.setInterval(() => {
    if ((localStorage.getItem(appearanceStorageKey) || "auto") === "auto") applyAppearance("auto", false);
  }, 60000);
}

bindEvents();
const hashView = location.hash.slice(1);
if (["today", "projects", "season", "map"].includes(hashView)) currentView = hashView;
loadState().catch(error => showToast(error.message, true));
