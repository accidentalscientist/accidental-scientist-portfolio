import * as M from "./measures.js?v=20261208e";

const body = document.body;
const apiUrl = body.dataset.apiUrl;
const authenticated = body.dataset.authenticated === "true";
const csrfToken = document.querySelector('meta[name="csrf-token"]')?.content || "";
// Versioned: a demo saved before its data changed shape is dropped, not replayed.
const demoStorageKey = "lifeCompass.v2.publicDemo.3";
["lifeCompass.v2.publicDemo", "lifeCompass.v2.publicDemo.2"].forEach(key => localStorage.removeItem(key));
const appearanceStorageKey = "lifeCompass.v2.appearance";
const MAX_PROJECT_TASKS = 9;

let state = null;
let currentView = body.dataset.initialView || "today";
let currentMapView = "overview";
let currentProjectFilter = "all";
let selectedProject = null;
let editingProjectRecord = null; // a Project id while its record is open for editing
let seasonCalMonth = null; // the month shown on the Season calendar, or null for the current one
let viewedSeason = null; // a Season id when reading one that is not the active crossing
let currentProjectSeason = "all";
let watchTimer = null;
let seasonTab = "dashboard"; // "dashboard" | "victory"

const qs = (selector, root = document) => root.querySelector(selector);
const qsa = (selector, root = document) => [...root.querySelectorAll(selector)];
const esc = (value = "") => String(value).replace(/[&<>'"]/g, character => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;"}[character]));
// one of the drawn brass seals defined at the top of app.html
const icon = name => `<svg class="lc-glyph" aria-hidden="true"><use href="#lc-seal-${name}"/></svg>`;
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
// No Season, or only one that has closed: free to join the crossing under way.
const withoutOpenSeason = project => !project.season_id || seasonById(project.season_id)?.status === "closed";
const ambitionById = id => state.ambitions.find(ambition => ambition.id === id);
const tasksForProject = id => state.tasks.filter(task => task.project_id === id);
const completedTasksForProject = id => tasksForProject(id).filter(task => task.completed_at);
const activeSeason = () => state.seasons.find(season => season.status === "active") || null;
// The Season most recently ended: what the Season view reads between crossings.
const lastClosedSeason = () => [...state.seasons].filter(season => season.status === "closed").sort((a, b) => b.end_date.localeCompare(a.end_date))[0] || null;
const isArchived = ambition => ambition?.status === "retired";
const projectLabel = id => projectById(id)?.title || "Unassigned Project";
// A Project's time in each Season it has sailed in, oldest first.
const passagesFor = id => (state.passages || []).filter(passage => passage.project_id === id)
  .sort((a, b) => (a.joined_at || "").localeCompare(b.joined_at || ""));
// The last earlier Season that ended with this Project unfinished, if any.
const carriedFrom = project => passagesFor(project.id)
  .filter(passage => passage.outcome === "unfinished" && passage.season_id !== project.season_id).at(-1) || null;
const seasonShort = season => season ? `Season ${season.sequence}` : "an earlier Season";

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
  lastLoadedAt = Date.now();
  renderAll();
}

// A tab left open on another device shows what was true when it loaded. When it
// comes back into view, read the server again so a phone and a laptop agree.
let lastLoadedAt = 0;
const STALE_AFTER_MS = 30000;
async function refreshIfStale() {
  if (!state || state.mode !== "private" || document.visibilityState !== "visible") return;
  if (Date.now() - lastLoadedAt < STALE_AFTER_MS) return;
  // never pull the page out from under something being written
  if (qs("dialog[open]") || editingProjectRecord) return;
  try {
    const response = await fetch(apiUrl, {headers: {Accept: "application/json"}});
    if (!response.ok) return;
    const fresh = (await response.json()).data;
    if (fresh.mode !== "private") {
      showToast("You have been signed out on this device. Sign in again to keep saving.", true);
      return;
    }
    state = fresh;
    lastLoadedAt = Date.now();
    renderAll();
  } catch { /* offline: keep what is on screen */ }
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
  // a refused session answers with an HTML page, not JSON
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) throw new Error("You have been signed out on this device. Sign in again, then repeat the change.");
    throw new Error(result.error || "The change could not be saved.");
  }
  state = result.data;
  lastLoadedAt = Date.now();
  renderAll();
}

/* ---- The demo's copy of the server's Season rules (views._set_project_season,
   _close_season and _take_aboard), so a Project's passages read the same here. */
function demoClosePassage(project, season, outcome, at) {
  state.passages = state.passages || [];
  let passage = state.passages.find(item => item.project_id === project.id && item.season_id === season.id);
  if (!passage) { passage = {project_id: project.id, season_id: season.id, joined_at: at}; state.passages.push(passage); }
  const tasks = tasksForProject(project.id);
  Object.assign(passage, {closed_at: at, outcome, tasks_done: tasks.filter(task => task.completed_at).length, tasks_total: tasks.length});
}

function demoSetSeason(project, season, at) {
  state.passages = state.passages || [];
  const previous = seasonById(project.season_id);
  if (previous && previous.id !== season?.id) {
    if (previous.status === "active") demoClosePassage(project, previous, "left", at);
    else if (previous.status === "draft") state.passages = state.passages.filter(item => !(item.project_id === project.id && item.season_id === previous.id));
  }
  project.season_id = season?.id || null;
  if (!season) return;
  const passage = state.passages.find(item => item.project_id === project.id && item.season_id === season.id);
  if (!passage) state.passages.push({project_id: project.id, season_id: season.id, joined_at: at, closed_at: null, outcome: "", tasks_done: null, tasks_total: null});
  else if (passage.closed_at && season.status !== "closed") Object.assign(passage, {closed_at: null, outcome: "", tasks_done: null, tasks_total: null});
}

function demoBringAboard(season, project, at) {
  if (project.state === "victory") throw new Error(`${project.title} is a Victory. Its record stays where it was won.`);
  demoSetSeason(project, season, at);
  if (season.status === "active") project.state = "on_course";
}

function demoTakeAboard(season, at, projectIds) {
  const unfinished = state.projects.filter(project => project.state === "on_course" && withoutOpenSeason(project));
  const planned = state.projects.filter(project => project.season_id === season.id);
  if (!Array.isArray(projectIds)) {
    unfinished.forEach(project => demoSetSeason(project, season, at));
    planned.forEach(project => demoBringAboard(season, project, at));
    return;
  }
  const chosen = new Set(projectIds);
  state.projects.filter(project => chosen.has(project.id)).forEach(project => demoBringAboard(season, project, at));
  [...unfinished, ...planned].filter(project => !chosen.has(project.id)).forEach(project => {
    if (project.season_id === season.id) demoSetSeason(project, null, at);
    if (project.state === "on_course") project.state = "to_revisit";
  });
}

function applyDemoAction(action, data) {
  const now = new Date().toISOString();
  if (action === "save_profile") state.profile = {...state.profile, ...data};
  if (action === "update_ambition") {
    const ambition = ambitionById(data.ambition_id);
    if (!ambition) throw new Error("That Ambition could not be found.");
    if (!(data.title || "").trim()) throw new Error("An Ambition needs a title.");
    Object.assign(ambition, {title: data.title.trim(), description: data.description || ""});
  }
  if (action === "create_ambition") state.ambitions.push({id: crypto.randomUUID(), title: data.title, description: data.description || "", status: "active"});
  if (action === "delete_ambition") {
    const ambition = state.ambitions.find(item => item.id === data.ambition_id);
    if (!ambition) throw new Error("That Ambition could not be found.");
    if ((data.confirm_title || "").trim() !== ambition.title.trim()) throw new Error("Type the Ambition's name exactly to delete it.");
    if (state.seasons.some(season => season.ambition_id === ambition.id)) throw new Error("This Ambition has steered a Season, so it stays in the record.");
    if (state.projects.some(project => project.ambition_id === ambition.id)) throw new Error("This Ambition still carries Projects. It can only be deleted once it carries none.");
    state.ambitions = state.ambitions.filter(item => item.id !== ambition.id);
  }
  if (action === "archive_ambition" || action === "restore_ambition") {
    const ambition = ambitionById(data.ambition_id);
    if (!ambition) throw new Error("That Ambition could not be found.");
    if (action === "archive_ambition") {
      state.seasons.filter(season => season.ambition_id === ambition.id && season.status === "active").forEach(season => applyDemoAction("end_season", {season_id: season.id, confirm: true}));
      const plotted = new Set(state.seasons.filter(season => season.ambition_id === ambition.id && season.status === "draft").map(season => season.id));
      state.seasons = state.seasons.filter(season => !plotted.has(season.id));
      state.projects.forEach(project => { if (plotted.has(project.season_id)) project.season_id = null; });
      state.passages = (state.passages || []).filter(passage => !plotted.has(passage.season_id));
    }
    ambition.status = action === "archive_ambition" ? "retired" : "active";
  }
  if (action === "end_season") {
    const season = seasonById(data.season_id);
    if (!season || season.status !== "active") throw new Error("Only the Season under way can be ended.");
    season.end_date = todayIso() > season.start_date ? todayIso() : season.start_date;
    season.status = "closed";
    state.projects.filter(project => project.season_id === season.id)
      .forEach(project => demoClosePassage(project, season, project.state === "victory" ? "victory" : "unfinished", now));
    state.wake.unshift({id: crypto.randomUUID(), event_type: "season_closed", occurred_at: now, title: season.name || `Season ${season.sequence}`, project_id: null, metadata: {season_id: season.id, reason: "ended_early"}});
  }
  if (action === "save_closing_reflection") {
    const season = seasonById(data.season_id);
    if (!season || season.status !== "closed") throw new Error("A closing reflection belongs to a Season that has ended.");
    season.closing_reflection = (data.closing_reflection || "").trim();
  }
  if (action === "begin_season") {
    const season = seasonById(data.season_id);
    if (!season || season.status !== "draft") throw new Error("Only the plotted Horizon can be begun.");
    if (activeSeason()) throw new Error("Close the current Season formally before beginning another one.");
    if (season.end_date < todayIso()) throw new Error("This Horizon's hard end has already passed. Plot a new Season instead.");
    if (season.start_date > todayIso()) {
      // setting sail early keeps the Season's planned length, as on the server
      const length = Math.round((parseDate(season.end_date) - parseDate(season.start_date)) / 86400000);
      season.start_date = todayIso();
      season.end_date = dateIso(addDays(parseDate(todayIso()), length));
    }
    season.status = "active";
    demoTakeAboard(season, now, data.project_ids);
  }
  if (action === "bring_aboard") {
    const season = seasonById(data.season_id);
    if (!season || season.status === "closed") throw new Error("Projects can join the Season under way or the Horizon, not one that has ended.");
    const projects = state.projects.filter(project => (data.project_ids || []).includes(project.id));
    if (!projects.length) throw new Error("Choose at least one Project to bring aboard.");
    projects.forEach(project => demoBringAboard(season, project, now));
  }
  if (action === "release_project") {
    const project = projectById(data.project_id);
    if (!project) throw new Error("Project not found.");
    if (project.state === "victory") throw new Error("A Victory stays in the Season where it was won.");
    if (!project.season_id || seasonById(project.season_id)?.status === "closed") throw new Error("This Project is not in a Season under way or planned.");
    demoSetSeason(project, null, now);
    if (project.state === "on_course") project.state = "to_revisit";
  }
  if (action === "create_season") {
    if (data.status === "active" && state.seasons.some(season => season.status === "active")) throw new Error("Close the current Season formally before beginning another one.");
    if (data.status === "draft" && state.seasons.some(season => season.status === "draft")) throw new Error("A Horizon is already plotted. One next Season is enough.");
    const season = {id: crypto.randomUUID(), sequence: state.seasons.length + 1, ambition_title: ambitionById(data.ambition_id)?.title || "", closing_reflection: "", completion_evidence: [], ...data};
    state.seasons.push(season);
    // beginning a crossing takes aboard the Projects already On Course, including any left unfinished by a closed Season
    if (season.status === "active") demoTakeAboard(season, now, data.project_ids);
  }
  if (action === "create_project") {
    const season = data.season_id ? seasonById(data.season_id) : null;
    if (data.season_id && !season) throw new Error("That Season could not be found.");
    if (season?.status === "closed") throw new Error("That Season has closed. Plot the Project into the current Season or the Horizon.");
    const ambitionId = data.ambition_id || season?.ambition_id || null;
    if (!ambitionId) throw new Error("Every Project belongs to an Ambition. Choose one.");
    const {tasks = [], ...projectData} = data;
    // a plotted Project is always an Idea; the other states are earned later
    const project = {id: crypto.randomUUID(), completed_at: null, thesis: "", finish_line: "", evidence: "", ...projectData, ambition_id: ambitionId, state: "idea", season_id: null};
    state.projects.push(project);
    if (season) demoSetSeason(project, season, now);
    tasks.slice(0, MAX_PROJECT_TASKS).forEach(title => state.tasks.push({id: crypto.randomUUID(), project_id: project.id, title, description: "", completed_at: null}));
  }
  if (action === "set_project_state") {
    const project = projectById(data.project_id);
    if (project) {
      if (data.state === "victory" && (!tasksForProject(project.id).length || tasksForProject(project.id).some(task => !task.completed_at))) throw new Error("Complete every required Task before declaring Project Victory.");
      project.state = data.state;
      project.completed_at = data.state === "victory" ? now : null;
      if (data.state === "on_course" && withoutOpenSeason(project) && activeSeason()) demoSetSeason(project, activeSeason(), now);
      else if (["idea", "to_revisit"].includes(data.state) && seasonById(project.season_id)?.status === "active") demoSetSeason(project, null, now);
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
    const season = activeSeason();
    if (!season) throw new Error("Begin a Season before setting a Main Focus.");
    if (!project || project.state !== "on_course") throw new Error("Choose one On Course Project from the active Season.");
    if (withoutOpenSeason(project)) demoSetSeason(project, season, now);
    else if (project.season_id !== season.id) throw new Error("That Project belongs to a different Season.");
    state.main_focus = {week_start: dateIso(startOfWeek(new Date())), project_id: data.project_id, finish_line: project?.finish_line || project?.title || "", completed_at: null};
    state.main_focus_history = [...(state.main_focus_history || []), {...state.main_focus, project_title: projectLabel(data.project_id), season_id: season.id}];
  }
  if (action === "save_season_bearings") {
    const season = seasonById(data.season_id);
    if (season) season.operating_bearing = data.operating_bearing || "";
  }
  if (action === "set_health_focus") {
    if (state.health_focus) throw new Error("This week's Vitality is locked.");
    const existingEntries = state.health_focus?.entries || [];
    state.health_focus = {id: state.health_focus?.id || crypto.randomUUID(), week_start: dateIso(startOfWeek(new Date())), season_id: data.season_id || activeSeason()?.id || null, completed_at: null, entries: existingEntries, ...data};
    state.health_focus_history = [...(state.health_focus_history || []), {week_start: state.health_focus.week_start, season_id: state.health_focus.season_id, title: state.health_focus.title, completed_at: null}];
  }
  if (action === "log_health" && state.health_focus) {
    const focus = state.health_focus;
    const entry = {date: data.date || todayIso(), value: Number(data.value), note: data.note || ""};
    if (entry.date !== todayIso()) throw new Error("Vitality can only be logged on the day it happens.");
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
  if (action === "save_project_details") {
    const project = state.projects.find(item => item.id === data.project_id);
    if (project) Object.assign(project, {thesis: data.thesis || "", finish_line: data.finish_line || "", evidence: data.evidence || ""});
  }
  if (action === "save_task_details") {
    const task = state.tasks.find(item => item.id === data.task_id);
    if (task) {
      if (data.title) task.title = data.title;
      task.description = data.description || "";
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

// Marked days, the Season clock and every rate come from measures.js, so each
// view reads the same figure.
const needleDates = () => M.crossedDates(state);

function healthDates() {
  return new Set((state.health_focus?.entries || []).filter(entry => Number(entry.value) > 0).map(entry => entry.date));
}

const weekCompletionsForDate = iso => M.weekKept(state, dateIso(startOfWeek(parseDate(iso))));
const seasonFocusStats = season => M.seasonFocusStats(state, season);

function bindDialogOpeners(root) {
  qsa("[data-open-dialog]", root).forEach(button => button.addEventListener("click", () => {
    populateForms();
    if (button.dataset.openDialog === "project-dialog") resetProjectTaskEditor();
    document.getElementById(button.dataset.openDialog)?.showModal();
  }));
}

/* Both weekly commitments reset on Monday. Until they are set, the week has no
   destination — so Today says so plainly rather than leaving two quiet
   placeholders in the hero. */
function renderWeekPrompt() {
  const target = qs("[data-week-prompt]");
  if (!target) return;
  const needsMain = !state.main_focus;
  const needsHealth = !state.health_focus;
  if (!needsMain && !needsHealth) { target.hidden = true; target.innerHTML = ""; return; }

  const monday = startOfWeek(parseDate(todayIso()));
  const isMonday = parseDate(todayIso()).getDay() === 1;
  const missing = [needsMain ? "Main Focus" : null, needsHealth ? "Vitality" : null].filter(Boolean);
  target.hidden = false;
  target.innerHTML = `<div class="lc-week-prompt-main">`
      + `<p class="lc-kicker">${isMonday ? "A new week" : `Week of ${fmtDate(dateIso(monday), {day: "numeric", month: "long"})}`}</p>`
      + `<h2>Set this week's ${missing.join(" and ")}.</h2>`
      + `<p class="lc-guidance">The week has no destination until it is chosen, and it locks once set.</p>`
    + `</div>`
    + `<div class="lc-week-prompt-actions">`
      + (needsMain ? `<button type="button" class="lc-primary-button lc-private-control" data-open-dialog="main-focus-dialog">Set the Main Focus</button>` : "")
      + (needsHealth ? `<button type="button" class="lc-secondary-button lc-private-control" data-open-dialog="health-focus-dialog">Set this week's Vitality</button>` : "")
    + `</div>`;
  bindDialogOpeners(target);
}

function renderToday() {
  const season = activeSeason();
  const ended = season ? null : lastClosedSeason();
  qs("[data-today-context]").textContent = season
    ? `North Star · Season ${season.sequence}${season.name ? " — " + season.name : ""}`
    : ended ? `Between Seasons · Season ${ended.sequence} ended ${fmtDate(ended.end_date, {day: "numeric", month: "short"})}` : "North Star";
  qs("[data-today-north-star]").textContent = season?.north_star
    || (ended ? "The last crossing is recorded. Open the Season to reflect on it and begin the next." : "Plot a Season from the Map to set a North Star.");
  const dateEl = qs("[data-today-date]");
  if (dateEl) dateEl.textContent = new Intl.DateTimeFormat("en-AU", {timeZone: "Australia/Sydney", weekday: "long", day: "numeric", month: "long"}).format(new Date());
  renderWeekPrompt();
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
  const {marked, sofar: elapsed} = M.monthMarks(state, ref.getFullYear(), ref.getMonth(), todayIso());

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
    target.innerHTML = `<p class="lc-mini-k">Vitality · this week</p><button type="button" class="lc-mini-set lc-private-control" data-open-dialog="health-focus-dialog">Define this week's Vitality &rarr;</button>`;
    bindDialogOpeners(target);
    return;
  }
  const progress = healthProgress(focus);
  const complete = Boolean(focus.completed_at || progress.value >= progress.target);
  const today = (focus.entries || []).find(entry => entry.date === todayIso());
  const loggedToday = healthDayCounts(focus, today);
  target.innerHTML = `<p class="lc-mini-k">Vitality · this week</p>`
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
    try { await act("log_health", {date: todayIso(), value: next}); showToast(next ? "Today marked in the Vitality record." : "Today cleared."); }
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

/* An Vitality commitment is either a frequency (a day either counts or it does not) or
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
    + `<div class="lc-wh-lead"><span class="lc-kicker is-plain">Vitality</span><span class="lc-wh-title">${esc(focus.title)}</span></div>`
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
      try { await act("log_health", {date: iso, value: next}); showToast(next ? "Today marked in the Vitality record." : "Today cleared."); }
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
    try { await act("log_health", {date: iso, value}); showToast("Vitality record updated."); }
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
    // A day is earned by any Project Task crossed today, the same test the Wake,
    // the tape and the calendar use.
    const earned = M.dayEarned(state, todayIso());
    verdictEl.textContent = earned ? "the day is earned" : "the day is not yet earned";
    verdictEl.classList.toggle("is-earned", earned);
  }
  const watchButton = qs(".lc-work-tally [data-begin-watch]");
  if (watchButton) {
    watchButton.textContent = state.active_watch ? "Watch underway" : "Focus Watch";
    watchButton.classList.toggle("is-underway", Boolean(state.active_watch));
  }
  target.innerHTML = tasks.map(task => `<div class="lc-task-row ${task.completed_at ? "is-done" : ""}"><i class="lc-row-sweep" aria-hidden="true"></i>${task.completed_at ? `<span class="lc-task-check is-checked">${icon("check")}</span>` : `<button type="button" class="lc-task-check lc-hold-complete" data-complete-task="${task.id}" aria-label="Hold to complete ${esc(task.title)}"><span class="lc-task-check-ring"></span></button>`}<div><span class="lc-task-title">${esc(task.title)}</span><span class="lc-task-project">${esc(projectLabel(task.project_id))}</span></div>${task.completed_at ? `<span class="lc-task-project">In the Wake · ${fmtTime(task.completed_at)}</span>` : `<span class="lc-task-actions"><span class="lc-task-hint">hold to cross</span><button type="button" class="lc-task-watch" data-start-task-watch="${task.id}">Watch</button></span>`}</div>`).join("");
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


/* One day on the tape. */
function tapeDayHtml(day, needles, health, narrow, startsWeek = false) {
  const iso = dateIso(day);
  const isNeedle = needles.has(iso);
  const isToday = iso === todayIso();
  const mark = isNeedle ? "&times;" : isToday ? "&#9670;" : "";
  return `<div class="lc-tape-day ${isNeedle ? "is-crossed" : ""} ${isToday ? "is-today" : ""} ${startsWeek ? "starts-week" : ""}" title="${fmtDate(iso)}${isNeedle ? " · Project work crossed" : ""}">`
    + `<span class="lc-tape-mark">${mark}</span>`
    + `<span class="lc-tape-tick"></span>`
    + `<span class="lc-tape-lab">${narrow.format(day)}<b>${day.getDate()}</b></span>`
    + (health.has(iso) ? `<span class="lc-tape-health" aria-hidden="true"></span>` : "")
    + `</div>`;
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

  // One continuous tape, grouped by real calendar weeks. The window rarely starts
  // on a Monday, so the groups are uneven — each verdict spans only the days of
  // its own week, and the hairline falls exactly at every Sunday-to-Monday seam.
  const groups = [];
  days.forEach(day => {
    const weekStart = dateIso(startOfWeek(day));
    const last = groups[groups.length - 1];
    if (last && last.weekStart === weekStart) last.days.push(day);
    else groups.push({weekStart, days: [day]});
  });

  target.innerHTML = `<div class="lc-tape">`
    + groups.map(group => {
        const verdict = weekCompletionsForDate(group.weekStart);
        const label = fmtDate(group.weekStart, {day: "numeric", month: "short"});
        return `<div class="lc-tape-verdict" style="grid-column: span ${group.days.length}" title="Week of ${label}">`
          + `<i class="${verdict.main ? "is-on is-main" : ""}" title="Main Focus ${verdict.main ? "met" : "not met"} in the week of ${label}"></i>`
          + `<i class="${verdict.health ? "is-on is-health" : ""}" title="Vitality ${verdict.health ? "met" : "not met"} in the week of ${label}"></i>`
          + `</div>`;
      }).join("")
    + days.map(day => tapeDayHtml(day, needles, health, narrow, day.getDay() === 1)).join("")
    + `</div>`;


  const run = M.currentRun(state, todayIso());
  // the same longest run the Season and Victory views show, when a Season is under way
  const season = activeSeason();
  const best = season ? M.seasonMeasures(state, season, todayIso()).longest : M.longestRun(state, todayIso());
  const count = qs("[data-chain-count]");
  if (count) count.textContent = `${run} day${run === 1 ? "" : "s"}`;
  const meta = qs("[data-chain-meta]");
  if (meta) meta.textContent = `${crossed} crossing${crossed === 1 ? "" : "s"} in 14 days · longest run ${best}${season ? " this Season" : ""}`;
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
    health_logged: ["Vitality logged", "●", "olive"],
    health_focus_completed: ["Vitality met", "●", "olive"],
    watch_completed: ["Watch completed", "◇", "brass"],
    season_closed: ["Season closed", "◈", "navy"],
  };
  target.innerHTML = events.length
    ? `<div class="lc-wake-list">${events.map(event => {
        const [label, glyph, tone] = WAKE_LABEL[event.event_type] || ["Recorded", "·", "navy"];
        const minutes = event.metadata?.minutes || (event.event_type === "watch_completed" ? 50 : null);
        const lead = event.event_type === "watch_completed" && minutes ? `${label} · ${minutes} min` : label;
        const source = event.project_id ? projectLabel(event.project_id) : (event.event_type.startsWith("health") ? "Vitality evidence" : esc(event.title));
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
      editingProjectRecord = null;
      renderProjects();
      // The record opens beneath the board, usually below the fold, so bring it to
      // the top of the view and move focus to its title. "nearest" left it out of
      // sight whenever the board filled the screen. The jump is instant: smooth
      // scrolling does not reliably settle here (see the calendar's notes).
      const panel = selectedProject && qs("[data-project-detail-panel]");
      if (panel) {
        panel.scrollIntoView({behavior: "instant", block: "start"});
        qs("[data-detail-title]", panel)?.focus({preventScroll: true});
      }
    });
  });
}

/* The season filter as a drawn menu rather than a native select: the closed
   state is gold type on the artwork, and the open list is the app's own paper. */
function renderSeasonMenu() {
  const root = qs("[data-season-menu]");
  if (!root) return;
  const options = [{id: "all", label: "All Seasons", note: ""}].concat(
    state.seasons.map(season => ({
      id: season.id,
      label: `Season ${season.sequence}: ${season.name || season.north_star}`,
      note: season.status === "active" ? "current" : season.status,
    })));
  const chosen = options.find(option => option.id === currentProjectSeason) || options[0];
  qs("[data-season-menu-label]", root).textContent = chosen.label;
  qs("[data-season-menu-list]", root).innerHTML = options.map(option =>
    `<button type="button" role="option" aria-selected="${option.id === chosen.id}" data-season-option="${option.id}">`
    + `<span>${esc(option.label)}</span>${option.note ? `<small>${esc(option.note)}</small>` : ""}</button>`).join("");
}

function bindSeasonMenu() {
  const root = qs("[data-season-menu]");
  if (!root) return;
  const button = qs("[data-season-menu-button]", root);
  const list = qs("[data-season-menu-list]", root);
  const close = () => { list.hidden = true; button.setAttribute("aria-expanded", "false"); };
  // The band clips its artwork, so the list is placed in a fixed layer over it.
  const place = () => {
    const rect = button.getBoundingClientRect();
    list.style.left = `${rect.left}px`;
    list.style.top = `${rect.bottom + 7}px`;
    list.style.minWidth = `${rect.width}px`;
  };
  button.addEventListener("click", event => {
    event.stopPropagation();
    const open = list.hidden;
    if (open) place();
    list.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
  });
  window.addEventListener("resize", () => { if (!list.hidden) place(); });
  window.addEventListener("scroll", () => { if (!list.hidden) place(); }, true);
  list.addEventListener("click", event => {
    const option = event.target.closest("[data-season-option]");
    if (!option) return;
    currentProjectSeason = option.dataset.seasonOption;
    close();
    renderProjects();
  });
  document.addEventListener("click", event => { if (!root.contains(event.target)) close(); });
  document.addEventListener("keydown", event => { if (event.key === "Escape") close(); });
}

function renderProjects() {
  if (currentProjectSeason !== "all" && !state.seasons.some(season => season.id === currentProjectSeason)) currentProjectSeason = activeSeason()?.id || "all";
  renderSeasonMenu();
  const states = [
    ["idea", "Ideas"], ["on_course", "On Course"], ["victory", "Victories"], ["to_revisit", "To Revisit"],
  ];
  // Ideas and To Revisit are the backlog: they belong to no crossing yet, or have
  // left one, so the Season filter never hides them. It narrows only the Projects
  // a Season actually carried: On Course and Victories.
  const backlog = new Set(["idea", "to_revisit"]);
  let projects = [...state.projects];
  if (currentProjectSeason !== "all") projects = projects.filter(project => backlog.has(project.state) || project.season_id === currentProjectSeason);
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
    const plot = key === "idea"
      ? `<button type="button" class="lc-plot-card lc-private-control" data-open-dialog="project-dialog"><span>+</span>Plot a Project</button>`
      : "";
    return `<section class="lc-project-column" data-column="${key}"><div class="lc-project-column-heading"><strong>${label}</strong><span>${items.length}</span></div><div class="lc-project-stack">${plot}${items.length ? head : (key === "idea" ? "" : `<div class="lc-empty">None</div>`)}${rest ? `<div class="lc-project-rest" hidden>${rest}</div><button type="button" class="lc-project-more" data-project-more>Show ${items.length - VISIBLE} more</button>` : ""}</div></section>`;
  }).join("");
  bindProjectCards();
  bindDialogOpeners(board);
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
  // Label or placeholder, never both saying the same thing.
  const field = (key, label, hint, value) =>
    `<div class="lc-detail-field"><p class="lc-label">${label}</p>`
    + `<textarea data-detail-field="${key}" rows="2" placeholder="${hint}">${esc(value || "")}</textarea></div>`;
  // A written record reads as prose. The form only appears when it is asked for.
  const prose = (label, value, hint) =>
    `<div class="lc-record-field"><p class="lc-label">${label}</p>`
    + (value
      ? `<p class="lc-record-prose">${esc(value).replace(/\n/g, "<br>")}</p>`
      : `<p class="lc-record-empty">${hint}</p>`)
    + `</div>`;
  // Evidence is retrospective: it cannot be answered until the Project is sailing,
  // so asking for it beside Landfall at plotting only invites the same sentence twice.
  const underway = project.state !== "idea";
  const editing = editingProjectRecord === project.id;
  const record = editing
    ? field("thesis", "Thesis", "Why is this worth doing?", project.thesis)
      + field("finish_line", "Landfall", "What does arrival look like?", project.finish_line)
      + (underway ? field("evidence", "Evidence", "What proves you arrived?", project.evidence) : "")
      + `<div class="lc-detail-actions-row">`
      + `<button type="button" class="lc-primary-button lc-private-control" data-save-details>Save the record</button>`
      + `<button type="button" class="lc-text-button" data-cancel-record>Cancel</button></div>`
    : prose("Thesis", project.thesis, "Why is this worth doing?")
      + prose("Landfall", project.finish_line, "What does arrival look like?")
      + (underway ? prose("Evidence", project.evidence, "What proves you arrived?") : "")
      + `<div class="lc-detail-actions-row">`
      + `<button type="button" class="lc-secondary-button lc-private-control" data-edit-record>Edit the record</button>`
      + `<span class="lc-label">${done} of ${tasks.length} required Tasks complete</span></div>`;

  target.innerHTML = `<div class="lc-detail-grid">
      <div class="lc-detail-main ${editing ? "is-editing" : ""}">
        <p class="lc-kicker">${esc(project.state.replaceAll("_", " "))} &middot; ${esc(ambitionById(project.ambition_id)?.title || "No Ambition")}</p>
        <h2 tabindex="-1" data-detail-title>${esc(project.title)}</h2>
        ${record}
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
          const written = Boolean(task.description);
          return `<details class="lc-detail-task ${task.completed_at ? "is-done" : ""}">`
            + `<summary><span class="lc-detail-task-mark">${task.completed_at ? "×" : ""}</span>`
            + `<span class="lc-detail-task-title">${esc(task.title)}</span>`
            + `<span class="lc-detail-task-status">${status}</span></summary>`
            + `<div class="lc-detail-task-body">`
            + (written
              ? `<div class="lc-task-read"><p class="lc-record-prose">${esc(task.description).replace(/\n/g, "<br>")}</p>`
                + `<button type="button" class="lc-text-button lc-private-control" data-edit-task>Edit</button></div>`
              : "")
            + `<div class="lc-task-edit" ${written ? "hidden" : ""}>`
            + `<textarea data-task-note="${task.id}" rows="2" placeholder="What this Task is, and what must be true to cross it.">${esc(task.description || "")}</textarea>`
            + `<button type="button" class="lc-secondary-button lc-private-control" data-save-task="${task.id}">Save</button>`
            + `</div></div></details>`;
        }).join("") : `<div class="lc-empty">No Tasks yet.</div>`}
        ${project.state !== "victory" && !atCap ? `<form class="lc-inline-add lc-private-control" data-add-task-form><input type="text" data-new-task placeholder="Add a required Task" aria-label="Add a required Task" maxlength="240" required><button type="submit" class="lc-secondary-button">Add</button></form>` : ""}
        ${atCap ? `<p class="lc-guidance">A Project holds at most ${MAX_PROJECT_TASKS} Tasks.</p>` : ""}
        ${passageHtml(project)}
      </div>
    </div>`;

  // Text areas grow with what is written instead of scrolling inside a small box.
  const fitArea = area => {
    if (!area.offsetParent) return;
    area.style.height = "auto";
    area.style.height = `${area.scrollHeight + 2}px`;
  };
  qsa("textarea", target).forEach(area => {
    area.addEventListener("input", () => fitArea(area));
    fitArea(area);
  });
  qsa("details.lc-detail-task", target).forEach(item => item.addEventListener("toggle", () => qsa("textarea", item).forEach(fitArea)));

  qsa("[data-bring-into]", target).forEach(button => button.addEventListener("click", async () => {
    const season = seasonById(button.dataset.bringInto);
    try {
      await act("bring_aboard", {season_id: season.id, project_ids: [project.id]});
      showToast(`${project.title} ${season.status === "draft" ? "is planned for" : "has joined"} ${seasonShort(season)}.`);
    } catch (error) { showToast(error.message, true); }
  }));
  qs("[data-release-project]", target)?.addEventListener("click", async () => {
    try {
      await act("release_project", {project_id: project.id});
      showToast(`${project.title} is back in the backlog.`);
    } catch (error) { showToast(error.message, true); }
  });
  qs("[data-edit-record]", target)?.addEventListener("click", () => {
    editingProjectRecord = project.id;
    renderProjectDetail();
    qs("[data-detail-field]", target)?.focus();
  });
  qs("[data-cancel-record]", target)?.addEventListener("click", () => {
    editingProjectRecord = null;
    renderProjectDetail();
  });
  qs("[data-save-details]", target)?.addEventListener("click", async () => {
    const read = key => qs(`[data-detail-field="${key}"]`, target)?.value.trim() || "";
    const payload = {project_id: project.id, thesis: read("thesis"), finish_line: read("finish_line"), evidence: underway ? read("evidence") : (project.evidence || "")};
    try {
      await act("save_project_details", payload);
      editingProjectRecord = null;
      renderProjectDetail();
      showToast("The Project record is saved.");
    } catch (error) { showToast(error.message, true); }
  });
  qsa("[data-edit-task]", target).forEach(button => button.addEventListener("click", () => {
    const body = button.closest(".lc-detail-task-body");
    qs(".lc-task-read", body).hidden = true;
    const editor = qs(".lc-task-edit", body);
    editor.hidden = false;
    const area = qs("textarea", editor);
    fitArea(area);
    area.focus();
  }));
  qsa("[data-save-task]", target).forEach(button => button.addEventListener("click", async () => {
    const id = button.dataset.saveTask;
    try {
      await act("save_task_details", {task_id: id, description: qs(`[data-task-note="${id}"]`, target).value.trim()});
      showToast("The Task record is saved.");
    } catch (error) { showToast(error.message, true); }
  }));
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
  // from the Project's own Tasks, so it can never read "Not yet begun" beside "1 of 2 tasks"
  const last = M.lastAdvance(state, project.id);
  if (last) return `Advanced ${relativeDays(last)}`;
  if (project.state === "to_revisit") {
    const from = seasonById(passagesFor(project.id).at(-1)?.season_id) || seasonById(project.season_id);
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

// "Carried from Season 2 · 3/7 there": the note a Project keeps once an earlier
// Season ended with it unfinished.
function carriedTagHtml(project) {
  const from = carriedFrom(project);
  // only once it sails in a later Season; a Project set aside already says where it came from
  if (!from || !project.season_id || project.state === "idea") return "";
  const tally = from.tasks_total ? ` · ${from.tasks_done}/${from.tasks_total} there` : "";
  return `<span class="lc-carried-tag" title="${esc(seasonShort(seasonById(from.season_id)))} ended with this Project unfinished">Carried from ${esc(seasonShort(seasonById(from.season_id)))}${tally}</span>`;
}

const PASSAGE_WORDS = {victory: "Victory", unfinished: "unfinished when it ended", left: "left before it ended", "": "sailing now"};

// The Project's line through the Seasons, and where it can go next.
function passageHtml(project) {
  const passages = passagesFor(project.id);
  const current = activeSeason();
  const horizon = horizonSeason();
  const home = seasonById(project.season_id);
  const rows = passages.map(passage => {
    const season = seasonById(passage.season_id);
    if (!season) return "";
    const word = season.status === "draft" ? "planned" : PASSAGE_WORDS[passage.outcome] ?? passage.outcome;
    const tally = passage.tasks_total ? ` · ${passage.tasks_done} of ${passage.tasks_total} Tasks` : "";
    return `<li class="is-${passage.outcome || (season.status === "draft" ? "planned" : "open")}"><b>${esc(seasonShort(season))}</b>`
      + `<span>${fmtDate(season.start_date, {month: "short"})}–${fmtDate(season.end_date, {month: "short", year: "numeric"})}</span>`
      + `<em>${esc(word)}${tally}</em></li>`;
  }).join("");
  const moves = [];
  if (project.state !== "victory") {
    if (current && project.season_id !== current.id) moves.push(`<button type="button" class="lc-secondary-button lc-private-control" data-bring-into="${current.id}">Bring into ${esc(seasonShort(current))}</button>`);
    if (horizon && project.season_id !== horizon.id && home?.status !== "active") moves.push(`<button type="button" class="lc-text-button lc-private-control" data-bring-into="${horizon.id}">Plan for ${esc(seasonShort(horizon))}</button>`);
    // leaving the Season under way is the "To Revisit" action beside the record
    if (home?.status === "draft") moves.push(`<button type="button" class="lc-text-button lc-private-control" data-release-project>Take out of the Horizon</button>`);
  }
  if (!rows && !moves.length) return "";
  return `<div class="lc-passage"><p class="lc-label">Seasons</p>`
    + (rows ? `<ol class="lc-passage-line">${rows}</ol>` : `<p class="lc-record-empty">Not in a Season yet.</p>`)
    + (moves.length ? `<div class="lc-passage-moves">${moves.join("")}</div>` : "")
    + `</div>`;
}

function projectCard(project) {
  const tasks = tasksForProject(project.id);
  const completed = tasks.filter(task => task.completed_at).length;
  const progress = tasks.length ? Math.round(completed / tasks.length * 100) : 0;
  const ambition = ambitionById(project.ambition_id)?.title || "No Ambition";
  return `<button type="button" class="lc-project-card ${project.id === selectedProject ? "is-selected" : ""}" data-state="${project.state}" data-project-card="${project.id}">`
    + `<h3>${esc(project.title)}</h3>`
    + `<p class="lc-label">${esc(ambition)}</p>`
    + carriedTagHtml(project)
    + `<div class="lc-progress-track"><div class="lc-progress-fill" style="--progress:${progress}%"></div></div>`
    + `<div class="lc-project-meta"><span>${tasks.length ? `${completed} of ${tasks.length} tasks` : "No tasks yet"}</span><span>${esc(projectStanding(project))}</span></div>`
    + `</button>`;
}

const seasonTiming = season => M.seasonTiming(season, todayIso());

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

const effortByProject = season => M.effortByProject(state, season, todayIso())
  .map(item => ({...item, title: projectLabel(item.projectId)}));

const monthLabel = item => new Intl.DateTimeFormat("en-AU", {month: "short"}).format(new Date(item.year, item.month, 1, 12));

// The last four months of the whole record, each against every day it has.
const wakeBehind = () => M.recentMonths(state, todayIso()).map(item => ({...item, label: monthLabel(item)}));

/* ---- Season measures, so this crossing can be read against the last ---- */
const seasonMeasures = season => (season ? M.seasonMeasures(state, season, todayIso()) : null);

// Every month the crossing touches, counting only its own days
const seasonMonths = season => M.seasonMonths(state, season, todayIso()).map(item => ({...item, label: monthLabel(item)}));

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
    ["Needle Days a week", now.needleDaysPerWeek, then.needleDaysPerWeek, v => v.toFixed(1)],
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
  const total = months.reduce((sum, month) => sum + month.marked, 0);
  const current = `${parseDate(todayIso()).getFullYear()}-${parseDate(todayIso()).getMonth()}`;
  return `<section class="lc-panel lc-rail-brass lc-months-panel">
    <div class="lc-panel-heading"><div><h2>Months of consistency</h2><p class="lc-sub">${total} marked day${total === 1 ? "" : "s"} in this Season</p></div></div>
    <div class="lc-month-rows">${months.map(month => `<button type="button" class="lc-month-row ${`${month.year}-${month.month}` === current ? "is-current" : ""}" data-goto-month="${month.year}-${month.month}" title="Show ${month.label} on the calendar">`
      + `<span class="lc-month-lab">${month.label}</span>`
      + `<span class="lc-month-track"><i style="width:${Math.round(month.share * 100)}%"></i></span>`
      + `<b>${month.marked}<small>/${month.days}</small></b></button>`).join("")}</div>
    <p class="lc-guidance">Each bar is the share of that month's Season days marked. Select one to read it on the calendar.</p>
  </section>`;
}

/* Every Season — closed, active, drafted — is read in the Season view. */
function openSeason(id) {
  viewedSeason = id === activeSeason()?.id ? null : id;
  seasonCalMonth = null;
  seasonTab = "dashboard";
  setView("season");
  renderSeason();
  window.scrollTo({top: 0, behavior: "smooth"});
}

const SEASON_STATUS_WORDS = {active: "under way", closed: "ended", draft: "planned"};
const seasonStatusWord = season => SEASON_STATUS_WORDS[season.status] || season.status;

// One line on an ended Season, from its live Projects or, once they have sailed
// on into the next Season, from its closing snapshot.
/* How an ended Season's Projects came out of it, from their passages (the
   record each Project keeps), falling back to the closing snapshot for a
   Season closed before passages were kept. "unfinished" lists where each
   unfinished Project went afterwards. */
function seasonOutcome(season, projects = [], victories = 0) {
  const closed = (state.passages || []).filter(passage => passage.season_id === season.id && passage.outcome && passage.outcome !== "left");
  if (closed.length) {
    const unfinished = closed.filter(passage => passage.outcome === "unfinished").map(passage => {
      const project = projectById(passage.project_id);
      const now = seasonById(project?.season_id);
      const where = !project ? "removed"
        : project.state === "victory" ? `won in ${seasonShort(now)}`
        : now && now.id !== season.id ? (now.status === "draft" ? `planned for ${seasonShort(now)}` : `sailing in ${seasonShort(now)}`)
        : project.state === "to_revisit" ? "set aside to revisit"
        : "waiting for the next Season";
      return {title: project?.title || "A removed Project", where};
    });
    return {total: closed.length, won: closed.filter(passage => passage.outcome === "victory").length, unfinished};
  }
  const snapshot = season.completion_evidence || [];
  const total = projects.length || snapshot.length;
  const won = projects.length ? victories : snapshot.filter(line => /Victor/i.test(line)).length;
  return {total, won, unfinished: null};
}

function endedVerdict(season, projects, victories) {
  const {total, won} = seasonOutcome(season, projects, victories);
  if (!total) return `Ended ${fmtDate(season.end_date)}.`;
  return `Ended ${fmtDate(season.end_date)}: ${won} of ${total} Project${total === 1 ? "" : "s"} won, ${total - won} left unfinished.`;
}

// The closing snapshot ("Misogi 2026: 2/7 Tasks, On Course") as a readable list.
function completionEvidenceHtml(season) {
  const lines = season.completion_evidence || [];
  if (!lines.length) return "";
  const rows = lines.map(line => {
    const match = String(line).match(/^(.*):\s*(\d+)\/(\d+) Tasks?,\s*(.+)$/);
    if (!match) return `<li><span class="lc-ev-name">${esc(line)}</span></li>`;
    const [, name, done, total, standing] = match;
    const pct = Number(total) ? Math.round(Number(done) / Number(total) * 100) : 0;
    const won = /victor/i.test(standing);
    return `<li class="${won ? "is-won" : ""}"><span class="lc-ev-name">${esc(name.trim())}</span><span class="lc-ev-count">${done}/${total}</span>`
      + `<span class="lc-ev-bar"><i style="width:${pct}%"></i></span><span class="lc-ev-state">${won ? "Victory" : "carried forward"}</span></li>`;
  }).join("");
  return `<div class="lc-side-focus is-health lc-evidence"><span class="lc-sub">Where each Project stood when it ended</span><ul>${rows}</ul></div>`;
}

/* ---- Bringing Projects aboard a Season ----
   One dialog for both moments: beginning the Horizon ("begin": the choice of
   what sails with it) and any time during a Season ("join"). Projects keep
   their history, so one left unfinished by an earlier Season says so here and
   everywhere it appears after. */
function aboardCandidates(season, mode) {
  const groups = [
    {key: "unfinished", label: "Left unfinished by an earlier Season", checked: true, items: []},
    {key: "planned", label: `Planned for ${seasonShort(season)}`, checked: true, items: []},
    {key: "loose", label: "On Course, without a Season", checked: true, items: []},
    {key: "horizon", label: "Planned for the Horizon", checked: false, items: []},
    {key: "to_revisit", label: "To Revisit", checked: false, items: []},
    {key: "idea", label: "Ideas", checked: false, items: []},
  ];
  const put = (key, project) => groups.find(group => group.key === key).items.push(project);
  state.projects.forEach(project => {
    if (project.state === "victory") return;
    const home = seasonById(project.season_id);
    if (project.season_id === season.id) { if (mode === "begin") put("planned", project); return; }
    if (home?.status === "active") return; // sailing in the crossing under way already
    if (home?.status === "draft") { put("horizon", project); return; }
    if (project.state === "on_course") { put(home ? "unfinished" : "loose", project); return; }
    put(project.state === "to_revisit" ? "to_revisit" : "idea", project);
  });
  return groups.filter(group => group.items.length);
}

function aboardNote(project) {
  const tasks = tasksForProject(project.id);
  const done = tasks.filter(task => task.completed_at).length;
  // every Season that ended with it unfinished, e.g. "unfinished in Seasons 2 and 3"
  const left = passagesFor(project.id).filter(passage => passage.outcome === "unfinished")
    .map(passage => seasonById(passage.season_id)?.sequence).filter(Boolean);
  const parts = [esc(ambitionById(project.ambition_id)?.title || "No Ambition"), tasks.length ? `${done} of ${tasks.length} Tasks` : "no Tasks yet"];
  if (left.length) parts.push(`unfinished in Season${left.length > 1 ? "s" : ""} ${left.length > 1 ? left.slice(0, -1).join(", ") + " and " + left.at(-1) : left[0]}`);
  return parts.join(" · ");
}

function openAboard(season, mode = "join") {
  const dialog = qs("#aboard-dialog");
  const form = qs("[data-aboard-form]", dialog);
  if (!season || !form) return;
  const groups = aboardCandidates(season, mode);
  const name = `Season ${season.sequence}${season.name ? " — " + season.name : ""}`;
  qs("[data-aboard-season]", form).textContent = name;
  qs("[data-aboard-title]", form).textContent = mode === "begin" ? "What sails with this Season?" : "Bring Projects aboard";
  qs("[data-aboard-explainer]", form).textContent = mode === "begin"
    ? "Ticked Projects sail On Course. Each keeps its history, so one left unfinished by an earlier Season carries that note with it. Unfinished Projects you leave unticked go to To Revisit; nothing is lost, and you can bring them aboard later."
    : season.status === "draft"
      ? "Ticked Projects are planned into the Horizon and sail when it begins."
      : "Ticked Projects join this Season On Course. Each keeps its history, so one left unfinished by an earlier Season says so.";
  qs("[data-aboard-submit]", form).textContent = mode === "begin" ? `Begin Season ${season.sequence}` : "Bring aboard";
  qs("[data-aboard-groups]", form).innerHTML = groups.length
    ? groups.map(group => `<fieldset class="lc-aboard-group"><legend>${esc(group.label)}<span>${group.items.length}</span></legend>`
      + group.items.map(project => `<label class="lc-aboard-row"><input type="checkbox" value="${project.id}" ${group.checked ? "checked" : ""}>`
        + `<span><strong>${esc(project.title)}</strong><small>${aboardNote(project)}</small></span></label>`).join("")
      + `</fieldset>`).join("")
    : `<div class="lc-empty">Every Project is already sailing or won. Plot a new one from Projects.</div>`;
  form.onsubmit = async event => {
    event.preventDefault();
    const projectIds = qsa("input[type=checkbox]:checked", form).map(input => input.value);
    try {
      if (mode === "begin") {
        await act("begin_season", {season_id: season.id, project_ids: projectIds});
        viewedSeason = null;
        seasonCalMonth = null;
        currentProjectSeason = season.id; // the board follows the crossing just begun
        showToast(`Season ${season.sequence} has begun with ${projectIds.length} Project${projectIds.length === 1 ? "" : "s"} aboard.`);
      } else {
        if (!projectIds.length) { showToast("Tick at least one Project.", true); return; }
        await act("bring_aboard", {season_id: season.id, project_ids: projectIds});
        showToast(`${projectIds.length} Project${projectIds.length === 1 ? "" : "s"} brought aboard ${seasonShort(season)}.`);
      }
      dialog.close();
      renderSeason();
    } catch (error) { showToast(error.message, true); }
  };
  dialog.showModal();
}

/* ---- Closing a crossing and beginning the next ---- */
// A Season closes itself at its hard end. What is left to the sailor is the
// reflection, and the decision to begin the next one.
function seasonStepsHtml(season, current) {
  // Ending the active Season early lives at the foot of the Season ledger
  // (endSeasonHtml), away from the band, because it cannot be undone.
  const steps = [];
  if (season.status === "closed") {
    steps.push(`<button type="button" class="lc-band-action lc-private-control" data-write-reflection="${season.id}">${season.closing_reflection ? "Edit the closing reflection" : "Write the closing reflection"}</button>`);
  }
  if (!current) {
    const horizon = horizonSeason();
    steps.push(horizon
      ? `<button type="button" class="lc-band-action lc-private-control" data-begin-season="${horizon.id}">Begin Season ${horizon.sequence}${horizon.name ? " — " + esc(horizon.name) : ""}</button>`
      : `<button type="button" class="lc-band-action lc-private-control" data-plot-next>Plot the next Season</button>`);
  }
  return steps.join("");
}

function endSeasonHtml(season) {
  if (season.status !== "active") return "";
  return `<div class="lc-ledger-end lc-private-control">`
    + `<button type="button" class="lc-warn-button" data-end-season="${season.id}">End this Season early…</button>`
    + `<p>Dates it to today instead of ${esc(fmtDate(season.end_date))}. This cannot be undone.</p></div>`;
}

function openReflection(season) {
  const form = qs('[data-form="reflection"]');
  if (!season || !form) return;
  form.elements.season_id.value = season.id;
  form.elements.closing_reflection.value = season.closing_reflection || "";
  qs("[data-reflection-season]", form).textContent = `Season ${season.sequence}${season.name ? " — " + season.name : ""} · ${fmtDate(season.start_date, {day: "numeric", month: "short"})} – ${fmtDate(season.end_date)}`;
  form.closest("dialog").showModal();
}

function bindSeasonSteps(root) {
  qs("[data-write-reflection]", root)?.addEventListener("click", event => openReflection(seasonById(event.currentTarget.dataset.writeReflection)));
  qs("[data-end-season]", root)?.addEventListener("click", async event => {
    const season = seasonById(event.currentTarget.dataset.endSeason);
    if (!season) return;
    const planned = fmtDate(season.end_date);
    const sailing = state.projects.filter(project => project.season_id === season.id && project.state === "on_course").length;
    const carried = sailing
      ? `${sailing} unfinished Project${sailing === 1 ? "" : "s"} will be marked unfinished here. When you begin the next Season you choose which sail on.`
      : "No unfinished Projects are On Course.";
    if (!window.confirm(`End Season ${season.sequence} today instead of ${planned}?\n\nIts record is kept exactly as it stands. ${carried} This cannot be undone.`)) return;
    try {
      await act("end_season", {season_id: season.id, confirm: true});
      viewedSeason = season.id;
      renderSeason();
      showToast(`Season ${season.sequence} has ended.`);
      openReflection(seasonById(season.id));
    } catch (error) { showToast(error.message, true); }
  });
  qs("[data-begin-season]", root)?.addEventListener("click", async event => {
    // Beginning is where the choice of what sails is made, so it opens the
    // aboard dialog; its button begins the Season.
    openAboard(seasonById(event.currentTarget.dataset.beginSeason), "begin");
  });
  qs("[data-plot-next]", root)?.addEventListener("click", () => {
    populateForms();
    const form = qs('[data-form="season"]');
    if (form) form.elements.status.value = "active";
    document.getElementById("season-dialog")?.showModal();
  });
}

function renderSeason() {
  const target = qs("[data-season-dashboard]");
  if (viewedSeason && !seasonById(viewedSeason)) viewedSeason = null;
  const current = activeSeason();
  // Between crossings the Season view reads the one just ended, not an empty page.
  const season = viewedSeason ? seasonById(viewedSeason) : (current || lastClosedSeason());
  const isViewing = Boolean(season) && season.id !== current?.id;
  if (!season) {
    target.innerHTML = `<div class="lc-empty"><h2>No active Season</h2><p>Create an Ambition, then plot a fixed Season from Map → Seasons.</p><button type="button" class="lc-primary-button" data-go-map>Open the Map</button></div>`;
    qs("[data-go-map]", target).addEventListener("click", () => { setView("map"); setMapView("seasons"); });
    return;
  }
  // Every figure on this page comes from one calculation (measures.js).
  const m = M.seasonMeasures(state, season, todayIso());
  const {timing, projects, victories} = m;
  const nineDaysAgo = dateIso(addDays(parseDate(todayIso()), -9));
  const drift = season.status === "active" && projects.find(project => {
    if (project.state !== "on_course") return false;
    // nine days without a crossing, counted from when it joined this Season
    const joined = passagesFor(project.id).find(passage => passage.season_id === season.id)?.joined_at;
    const last = [M.lastAdvance(state, project.id), joined].filter(Boolean).sort().at(-1);
    return !last || eventSydneyDate(last) < nineDaysAgo;
  });

  const effort = effortByProject(season);
  const effortTotal = effort.reduce((sum, item) => sum + item.days, 0);
  const months = wakeBehind();
  const monthsMarked = months.reduce((sum, item) => sum + item.marked, 0);
  const verdictState = m.reached
    ? "Destination reached — every required Project is a Victory."
    : `${m.remainingProjects.length} required Project${m.remainingProjects.length === 1 ? "" : "s"} still between you and Victory.`;

  const band = `<div class="lc-band lc-band--season">
    <div class="lc-band-body">
      <p class="lc-kicker">Season ${season.sequence}${season.name ? " — " + esc(season.name) : ""} &middot; ${esc(seasonStatusWord(season))} &middot; ${fmtDate(season.start_date, {day: "numeric", month: "short"})} – ${fmtDate(season.end_date, {day: "numeric", month: "short", year: "numeric"})}</p>
      <h1 class="lc-band-title">${esc(season.north_star)}</h1>
      <div class="lc-band-foot lc-filter-row" role="tablist">
        <button type="button" data-season-tab="dashboard" aria-pressed="${seasonTab === "dashboard"}">Season</button>
        <button type="button" data-season-tab="victory" aria-pressed="${seasonTab === "victory"}">Victory</button>
      </div>
    </div>
    <div class="lc-band-side">
      ${isViewing && current ? `<button type="button" class="lc-primary-button" data-back-to-active>Back to the current Season</button>` : ""}
      ${seasonStepsHtml(season, current)}
      <div class="lc-band-line is-static"><span class="lc-band-line-k">${season.status === "closed" ? "Crossing recorded" : "Time remaining"}</span>
        <span class="lc-band-line-t">${season.status === "closed"
          ? `${timing.weeks} weeks sailed`
          : `<b>${timing.remaining}</b> days left &middot; week <b>${timing.current}</b> of ${timing.weeks}`}</span></div>
      <div class="lc-band-line is-static"><span class="lc-band-line-k">${season.status === "closed" ? "How it ended" : "Distance to Victory"}</span>
        <span class="lc-band-line-t">${season.status === "closed" ? endedVerdict(season, projects, victories) : verdictState}</span></div>
    </div>
  </div>`;
  const tabs = "";

  // one ledger: what is committed, what has been earned, and where the effort went
  const kept = m.focus;
  const daysWorkedPct = Math.round(m.markedRate);
  // the effort warning is only shown when a required Project really has nothing
  const untouched = projects.filter(project => project.state !== "victory"
    && tasksForProject(project.id).length
    && !effort.some(item => item.title === project.title));
  const stat = (value, sub, label, tone = "") =>
    `<div class="${tone}"><strong>${value}${sub ? `<span>/${sub}</span>` : ""}</strong><small>${label}</small></div>`;

  const ledger = `<section class="lc-panel lc-rail-sea lc-ledger">
      <div class="lc-panel-heading"><div><h2>${isViewing ? "This Season’s record" : "This Season"}</h2><p class="lc-sub">${isViewing ? `${timing.weeks} weeks` : `Week ${timing.current} of ${timing.weeks}`}</p></div><span class="lc-count">${season.status === "closed" ? `ended ${fmtDate(season.end_date, {day: "numeric", month: "short", year: "numeric"})}` : isViewing ? esc(seasonStatusWord(season)) : `${timing.remaining} days left`}</span></div>
      ${isViewing
        ? `<div class="lc-side-focus is-main"><span class="lc-sub">Closing reflection</span><strong>${esc(season.closing_reflection || (season.status === "draft" ? "Not yet begun." : "Not written yet. Use “Write the closing reflection” above."))}</strong></div>`
          + completionEvidenceHtml(season)
        : `<div class="lc-side-focus is-main"><span class="lc-sub">Main Focus · this week</span><strong>${state.main_focus ? esc(projectLabel(state.main_focus.project_id)) : "Not set"}</strong></div>`
          + `<div class="lc-side-focus is-health"><span class="lc-sub">Vitality · this week</span><strong>${state.health_focus ? esc(state.health_focus.title) : "Not set"}</strong></div>`}
      <div class="lc-score-grid">
        ${stat(victories, projects.length, "Victories")}
        ${stat(m.done, m.tasks, "Req. Tasks")}
        ${stat(kept.mainComplete, kept.mainTotal, "Main weeks", "is-main")}
        ${stat(kept.healthComplete, kept.healthTotal, "Vitality weeks", "is-health")}
        ${stat(m.marked, "", "Needle Days")}
        ${stat(m.pace.heldPerWeek.toFixed(1), "", "Tasks a week")}
      </div>
      <div class="lc-ledger-meter" role="img" aria-label="${daysWorkedPct}% of elapsed days carry a crossing">
        <div class="lc-ledger-meter-bar"><i style="width:${daysWorkedPct}%"></i></div>
        <p class="lc-sub">${daysWorkedPct}% of ${isViewing ? `its ${m.elapsed} days` : `the ${m.elapsed} days so far`} carry a crossing</p>
      </div>
      <div class="lc-ledger-effort">
        <p class="lc-label">Effort by Project<span>${effortTotal} Needle Day${effortTotal === 1 ? "" : "s"}</span></p>
        ${effortTotal
          ? `<div class="lc-effort-bar">${effort.map((item, index) => `<i style="flex:${item.days};background:${EFFORT_COLOURS[index % EFFORT_COLOURS.length]}" title="${esc(item.title)} · ${item.days}d"></i>`).join("")}</div>`
            + `<div class="lc-effort-key">${effort.map((item, index) => `<span><i style="background:${EFFORT_COLOURS[index % EFFORT_COLOURS.length]}"></i>${esc(item.title)} · ${item.days}d</span>`).join("")}</div>`
          : `<div class="lc-empty">No Project Tasks completed yet.</div>`}
        ${untouched.length
          ? `<p class="lc-guidance is-warning">A strong chain has still left ${untouched.map(p => esc(p.title)).join(", ")} untouched.</p>`
          : ""}
      </div>
      ${endSeasonHtml(season)}
    </section>`;

  const calendar = `<section class="lc-panel lc-rail-sea lc-season-calendar" data-season-calendar>${calendarHtml(season)}</section>`;

  const projectList = `<section class="lc-panel lc-season-projects"><div class="lc-panel-heading"><div><h2>Required outcomes</h2></div>${season.status !== "closed" ? `<button type="button" class="lc-text-button lc-private-control" data-open-aboard="${season.id}">Bring Projects aboard</button>` : ""}</div><div class="lc-season-project-list">${projects.length ? projects.map(project => { const tasks = tasksForProject(project.id); const completed = completedTasksForProject(project.id).length; const progress = tasks.length ? Math.round(completed / tasks.length * 100) : 0; const label = project.state.replaceAll("_", " ");
    return `<div class="lc-season-project-item">`
      + `<div class="lc-season-project-head"><strong>${esc(project.title)}</strong><b>${completed} / ${tasks.length}</b></div>`
      + carriedTagHtml(project)
      + `<div class="lc-progress-track"><div class="lc-progress-fill" style="--progress:${progress}%"></div></div>`
      + `<span class="lc-season-project-state ${project.state === "victory" ? "is-victory" : ""}">${esc(label)}</span></div>`; }).join("") : `<div class="lc-empty">No Projects assigned.</div>`}</div>${drift ? `<div class="lc-drift"><strong>Drift Warning</strong><br>${esc(drift.title)} has received no Project Task completion in nine days.</div>` : ""}</section>`;

  // The calendar is the page. Every measure sits in the rail beside it —
  // nothing above it, nothing below it.
  const dashboard = `<div class="lc-season-top">${calendar}`
    + `<div class="lc-season-sidebar">${ledger}${projectList}${comparisonPanel(season)}${monthsPanel(season)}</div></div>`;

  target.innerHTML = `${band}${tabs}${seasonTab === "victory" ? seasonVictoryHtml(season, m, {verdictState, months, monthsMarked, drift}) : dashboard}`;

  qs("[data-back-to-active]", target)?.addEventListener("click", () => { viewedSeason = null; seasonCalMonth = null; renderSeason(); });
  bindSeasonSteps(target);
  qs("[data-open-aboard]", target)?.addEventListener("click", event => openAboard(seasonById(event.currentTarget.dataset.openAboard), "join"));
  qsa("[data-open-project]", target).forEach(button => button.addEventListener("click", event => {
    event.preventDefault();
    selectedProject = button.dataset.openProject;
    currentProjectFilter = "all";
    setView("projects");
    renderProjects();
    qs("[data-project-detail-panel]")?.scrollIntoView({behavior: "smooth", block: "center"});
  }));
  qsa("[data-cal-month]", target).forEach(button => button.addEventListener("click", () => {
    const [year, month] = button.dataset.calMonth.split("-").map(Number);
    seasonCalMonth = new Date(year, month, 1, 12);
    seasonTab = "dashboard";
    renderSeason();
  }));
  qsa("[data-goto-month]", target).forEach(button => button.addEventListener("click", () => {
    const [year, month] = button.dataset.gotoMonth.split("-").map(Number);
    seasonCalMonth = new Date(year, month, 1, 12);
    refreshSeasonCalendar(season);
    qsa("[data-goto-month]", target).forEach(other => other.classList.toggle("is-current", other === button));
  }));
  qsa("[data-season-tab]", target).forEach(button => button.addEventListener("click", () => {
    seasonTab = button.dataset.seasonTab;
    renderSeason();
  }));
  if (seasonTab === "dashboard") bindSeasonCalendar(season);
}

/* ---- Season → Victory: what is done, what remains, and the honest pace ---- */
/* Two rates side by side should never read as equal when one falls short, so
   they take a second decimal whenever one place would make them match. */
function ratePair(needed, held) {
  if (!Number.isFinite(needed)) return ["—", held.toFixed(1)];
  const places = needed.toFixed(1) === held.toFixed(1) && needed !== held ? 2 : 1;
  return [needed.toFixed(places), held.toFixed(places)];
}

// The one sentence on pace. Its verdict is m.pace.onTrack, the same one the
// rates, the guidance line and the track above all show.
function paceSentence(m) {
  const {open, timing, pace} = m;
  if (!open) return "Every required Task is crossed.";
  const remain = `${open} required Task${open === 1 ? "" : "s"} remain${open === 1 ? "s" : ""} and ${timing.remaining} day${timing.remaining === 1 ? "" : "s"} are left.`;
  if (pace.daysNeeded == null) return `${remain} No Task has been crossed in this Season yet, so the pace is not set.`;
  return `${remain} At ${pace.heldPerWeek.toFixed(1)} Tasks a week that is about ${pace.daysNeeded} days of work: ${pace.onTrack ? "on track." : "behind. The clearest lever is finishing this week's Main Focus."}`;
}

function seasonVictoryHtml(season, m, d) {
  const done = m.projects.filter(project => project.state === "victory");
  const bearings = bearingLines(season.operating_bearing);
  const reached = m.reached;
  // An ended Season is a record, not a race: no clock, no "still needed".
  const ended = season.status === "closed";
  const endedOn = fmtDate(season.end_date);
  const evidenceCount = (season.completion_evidence || []).length;
  // Once the next Season begins, unfinished Projects sail on with it, so an
  // ended Season counts from its closing snapshot rather than live links.
  const fromSnapshot = ended && !m.projects.length && evidenceCount > 0;
  const outcome = ended ? seasonOutcome(season, m.projects, m.victories) : null;
  const projTotal = ended ? outcome.total : m.projects.length;
  const projWon = ended ? outcome.won : m.victories;
  const projCarried = projTotal - projWon;

  const nextAction = state.main_focus && !state.main_focus.completed_at
    ? `Finish this week's Main Focus: <b>${esc(projectLabel(state.main_focus.project_id))}</b>.`
    : m.remainingProjects.length
      ? `Set a Main Focus on <b>${esc(m.remainingProjects[0].title)}</b> — it carries the most open Tasks.`
      : "Nothing is required. The Victory conditions are met.";

  const remaining = `<section class="lc-panel lc-rail-star">
    <div class="lc-panel-heading"><div><h2>${ended ? "Left unfinished" : "What remains"}</h2></div><span class="lc-count">${m.open} open Task${m.open === 1 ? "" : "s"}</span></div>
    ${m.remainingProjects.length ? `<div class="lc-vic-list">${m.remainingProjects.map(project => {
      const tasks = tasksForProject(project.id);
      const open = tasks.filter(task => !task.completed_at);
      const drifting = d.drift && d.drift.id === project.id;
      const progress = tasks.length ? Math.round((tasks.length - open.length) / tasks.length * 100) : 0;
      return `<details class="lc-vic-row ${drifting ? "is-drifting" : ""}">`
        + `<summary><div class="lc-vic-top"><div class="lc-vic-name">${esc(project.title)}</div><b>${tasks.length - open.length} / ${tasks.length}</b></div>`
        + `<div class="lc-vic-meta">${esc(ambitionById(project.ambition_id)?.title || "No Ambition")}</div>`
        + `<div class="lc-progress-track"><div class="lc-progress-fill" style="--progress:${progress}%"></div></div>`
        + `<div class="lc-vic-next ${drifting ? "is-drift" : ""}">${drifting ? "Drifting — no Task crossed in nine days" : open.length ? "Next: " + esc(open[0].title) : "Every Task is crossed"}</div></summary>`
        + `<ol class="lc-vic-tasks">${tasks.map(task => `<li class="${task.completed_at ? "is-done" : ""}"><span>${esc(task.title)}</span><small>${task.completed_at ? "In the Wake" : "open"}</small></li>`).join("")}</ol>`
        + `<button type="button" class="lc-text-button" data-open-project="${project.id}">Open in Projects &rarr;</button>`
        + `</details>`;
    }).join("")}</div>` : `<div class="lc-empty">Every required Project has reached Victory.</div>`}
  </section>`;

  const completed = `<section class="lc-panel lc-rail-olive">
    <div class="lc-panel-heading"><div><h2>Completed, with evidence</h2></div><span class="lc-count">${done.length} Victor${done.length === 1 ? "y" : "ies"}</span></div>
    ${done.length ? `<div class="lc-vic-list">${done.map(project => {
      const tasks = tasksForProject(project.id);
      return `<details class="lc-vic-row is-won">`
        + `<summary><div class="lc-vic-top"><div class="lc-vic-name">${esc(project.title)}</div><b>${tasks.length} / ${tasks.length}</b></div>`
        + `<div class="lc-vic-meta">${project.completed_at ? "Victory " + fmtDate(eventSydneyDate(project.completed_at)) : "Victory"}</div>`
        + `<div class="lc-vic-next is-evidence">${esc(project.evidence || "No evidence recorded.")}</div></summary>`
        + `<ol class="lc-vic-tasks">${tasks.map(task => `<li class="is-done"><span>${esc(task.title)}</span><small>${task.completed_at ? fmtDate(eventSydneyDate(task.completed_at)) : "crossed"}</small></li>`).join("")}</ol>`
        + `<button type="button" class="lc-text-button" data-open-project="${project.id}">Open in Projects &rarr;</button>`
        + `</details>`;
    }).join("")}</div>` : `<div class="lc-empty">No Project has reached Victory yet.</div>`}
  </section>`;

  // The arithmetic of whether this can land: the rate the Season still demands,
  // set against the rate actually being held.
  const kept = m.focus;
  const [needText, heldText] = ratePair(m.pace.neededPerWeek, m.pace.heldPerWeek);
  const vicStat = (value, label, tone = "") => `<div class="${tone}"><b>${value}</b><span>${label}</span></div>`;

  const pace = ended ? `<section class="lc-panel lc-rail-brass">
    <div class="lc-panel-heading"><div><h2>How it ended</h2></div><span class="lc-count">ended ${endedOn}</span></div>
    <p class="lc-pace">${projWon} of ${projTotal} required Project${projTotal === 1 ? "" : "s"} reached Victory${fromSnapshot ? "" : `, with ${m.done} of ${m.tasks} Tasks crossed`} over ${m.timing.weeks} weeks.</p>
    <div class="lc-vic-stats">
      ${vicStat(m.needleDaysPerWeek.toFixed(1), "Needle Days a week")}
      ${vicStat(`${Math.round(m.markedRate)}%`, "Marked-day rate")}
      ${vicStat(m.watches, "Watches held")}
      ${vicStat(m.longest, "Longest run")}
      ${vicStat(`${kept.mainComplete}<i>/${kept.mainTotal}</i>`, "Main weeks", "is-main")}
      ${vicStat(`${kept.healthComplete}<i>/${kept.healthTotal}</i>`, "Vitality weeks", "is-health")}
    </div>
    <p class="lc-label">What carries forward</p>
    ${outcome?.unfinished?.length
      ? `<ul class="lc-carry-list">${outcome.unfinished.map(item => `<li><b>${esc(item.title)}</b><span>${esc(item.where)}</span></li>`).join("")}</ul>`
      : `<p class="lc-vic-action">${projCarried
        ? `${projCarried} unfinished Project${projCarried === 1 ? "" : "s"}. Choose which sail on when you begin the next Season.`
        : "Nothing: every required Project reached Victory."}</p>`}
  </section>` : `<section class="lc-panel lc-rail-brass">
    <div class="lc-panel-heading"><div><h2>Pace, plainly</h2></div><span class="lc-count">${m.timing.remaining} days left</span></div>
    <p class="lc-pace">${paceSentence(m)}</p>
    <div class="lc-rate-pair">
      <div class="lc-rate ${m.pace.onTrack ? "" : "is-short"}"><b>${needText}</b><span>Tasks a week still needed</span></div>
      <div class="lc-rate is-held"><b>${heldText}</b><span>Tasks a week held in this Season</span></div>
    </div>
    <p class="lc-guidance ${m.pace.onTrack ? "" : "is-warning"}">${m.pace.onTrack
      ? "The rate you are holding is enough to land this Season."
      : "The rate you are holding will not land this Season. Either the pace rises or a Project moves to To Revisit."}</p>
    <div class="lc-vic-stats">
      ${vicStat(m.needleDaysPerWeek.toFixed(1), "Needle Days a week")}
      ${vicStat(`${Math.round(m.markedRate)}%`, "Marked-day rate")}
      ${vicStat(m.watches, "Watches held")}
      ${vicStat(m.longest, "Longest run")}
      ${vicStat(`${kept.mainComplete}<i>/${kept.mainTotal}</i>`, "Main weeks", "is-main")}
      ${vicStat(`${kept.healthComplete}<i>/${kept.healthTotal}</i>`, "Vitality weeks", "is-health")}
    </div>
    <p class="lc-label">Clearest next action</p>
    <p class="lc-vic-action">${nextAction}</p>
  </section>`;

  // Each bar is drawn against every day of its month, so a month under way is a
  // bar still filling rather than a rate that outruns a finished month.
  const wake = `<section class="lc-panel lc-months">
    <div class="lc-panel-heading"><div><h2>The Wake behind you</h2><p class="lc-sub">Every Project, last four months</p></div><span class="lc-count">${d.monthsMarked} days marked</span></div>
    ${d.months.map(month => `<button type="button" class="lc-month-row ${month.current ? "is-current" : ""}" data-cal-month="${month.year}-${month.month}" title="${month.marked} of ${month.days} days marked${month.current ? ", month under way" : ""}"><span class="lc-month-label">${esc(month.label)}</span><div class="lc-progress-track"><div class="lc-progress-fill ${month.current ? "" : "lc-progress-fill--navy"}" style="--progress:${Math.round(month.share * 100)}%"></div></div><span class="lc-month-value">${month.marked}<small>/${month.days}</small></span></button>`).join("")}
    <p class="lc-guidance">Each bar is the share of the month's days marked; this month is still filling. Click one to open it.</p>
  </section>`;

  const bearingsPanel = `<section class="lc-panel lc-rail-sea">
    <div class="lc-panel-heading"><div><h2>Operating Bearings</h2></div></div>
    ${bearings.length ? `<div class="lc-direction-grid">${bearings.map((bearing, index) => expandableDirection(index, bearing, false)).join("")}</div>` : `<div class="lc-empty">No Operating Bearings set for this Season.</div>`}
  </section>`;

  const ending = ended
    ? `<section class="lc-panel lc-rail-navy">
    <div class="lc-panel-heading"><div><h2>This Season has ended</h2></div></div>
    <p class="lc-vic-ending">It ended on <b>${endedOn}</b>. Its record is fixed${evidenceCount ? `, with a snapshot of where each of its ${evidenceCount} Projects stood` : ""}. ${season.closing_reflection ? "Its closing reflection is written." : "Write its closing reflection from the Season tab, then begin the next Season."}</p>
  </section>`
    : `<section class="lc-panel lc-rail-navy">
    <div class="lc-panel-heading"><div><h2>When this Season ends</h2></div></div>
    <p class="lc-vic-ending">It ends on <b>${fmtDate(season.end_date)}</b> (its hard end)${season.completion_mode === "projects_complete" ? ", or sooner, the moment every required Project reaches Victory" : ""}. Each Project keeps a note of where it stood. When you begin the next Season you choose which unfinished Projects sail on; they carry the note that this Season left them unfinished. It can also be ended early, deliberately, from the Season tab.</p>
  </section>`;

  // One track for the Season. Work done against time spent — the gap between the
  // two markers is the honest picture the figures alone could not give.
  const crossed = m.done;
  const totalTasks = m.tasks;
  const workPct = m.workPct;
  const elapsed = m.timePct;
  const verdict = reached ? "Destination reached" : m.pace.onTrack ? "on pace to land" : "behind the pace needed";

  if (ended) {
    return `<section class="lc-panel lc-rail-star lc-vic-head ${reached ? "is-reached" : ""}">
      <div class="lc-vic-head-main">
        <p class="lc-kicker">Crossing recorded &middot; ended ${endedOn}</p>
        <h2 class="lc-vic-state">${projTotal && !projCarried ? "Every required Project reached Victory." : `${projWon} of ${projTotal} Projects won; ${projCarried} left unfinished.`}</h2>
      </div>
      <div class="lc-pace-track">
        <div class="lc-pace-rule"><i class="lc-pace-elapsed" style="width:100%"></i><span class="lc-pace-mark is-work" style="left:${workPct}%" title="${crossed} of ${totalTasks} required Tasks crossed"></span></div>
        <div class="lc-pace-read"><span><b>${workPct}%</b> of the work done</span><span>Season complete</span><span><b>${m.timing.weeks}</b> weeks sailed</span></div>
      </div>
    </section>`
      + `<div class="lc-victory-grid"><div class="lc-victory-col">${remaining}${completed}${wake}</div><div class="lc-victory-col">${pace}${bearingsPanel}${ending}</div></div>`;
  }
  return `<section class="lc-panel lc-rail-star lc-vic-head ${reached ? "is-reached" : ""}">
      <div class="lc-vic-head-main">
        <p class="lc-kicker">Distance to Victory</p>
        <h2 class="lc-vic-state">${reached ? "Destination reached." : d.verdictState}</h2>
      </div>
      <div class="lc-pace-track">
        <div class="lc-pace-rule">
          <i class="lc-pace-elapsed" style="width:${elapsed}%"></i>
          <span class="lc-pace-mark is-work" style="left:${workPct}%" title="${crossed} of ${totalTasks} required Tasks crossed"></span>
        </div>
        <div class="lc-pace-read">
          <span><b>${workPct}%</b> of the work</span>
          <span class="${reached || m.pace.onTrack ? "is-ahead" : "is-behind"}">${verdict}</span>
          <span><b>${elapsed}%</b> of the Season</span>
        </div>
        <div class="lc-pace-figs">
          <span><b>${m.remainingProjects.length}</b> Projects left</span>
          <span><b>${m.open}</b> open Tasks</span>
          <span><b>${m.timing.remaining}</b> days left</span>
          <span><b>${m.victories}</b>/${m.projects.length} Victories</span>
        </div>
      </div>
    </section>`
    + `<div class="lc-victory-grid"><div class="lc-victory-col">${remaining}${completed}${wake}</div><div class="lc-victory-col">${pace}${bearingsPanel}${ending}</div></div>`;
}

function calMonthKey(date) { return `${date.getFullYear()}-${date.getMonth()}`; }

function refreshSeasonCalendar(season) {
  const panel = qs("[data-season-calendar]");
  if (!panel) return;
  panel.innerHTML = calendarHtml(season);
  bindSeasonCalendar(season);
}

function seasonCalRef(season) {
  const first = parseDate(season.start_date);
  const last = parseDate(season.end_date);
  const today = parseDate(todayIso());
  const fallback = today >= first && today <= last ? today : last;
  const ref = seasonCalMonth || fallback;
  return new Date(ref.getFullYear(), ref.getMonth(), 1, 12);
}

function bindSeasonCalendar(season) {
  qsa("[data-cal-step]").forEach(button => button.addEventListener("click", () => {
    const ref = seasonCalRef(season);
    seasonCalMonth = new Date(ref.getFullYear(), ref.getMonth() + Number(button.dataset.calStep), 1, 12);
    refreshSeasonCalendar(season);
  }));
}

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
    // The verdict lives in its own column at the end of the week — a ledger column
    // reads as a fact about that week, where a rule under it read as a divider.
    const label = [week.main ? "Main Focus" : null, week.health ? "Vitality" : null].filter(Boolean).join(" and ");
    const seal = anchor
      ? `<span class="lc-wk-seal" title="${label ? label + " met this week" : "No weekly commitment met"}">`
        + `<i class="${week.main ? "is-on is-main" : ""}"></i><i class="${week.health ? "is-on is-health" : ""}"></i></span>`
      : `<span class="lc-wk-seal is-blank"></span>`;
    grid += `<div class="lc-cal-week ${week.main ? "has-main" : ""} ${week.health ? "has-health" : ""}">${days}${seal}</div>`;
  }

  const names = compact ? ["M", "T", "W", "T", "F", "S", "S"] : ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const weekdays = names.map(day => `<span class="lc-cal-weekday">${day}</span>`).join("");
  return `<div class="lc-cal-grid ${compact ? "is-compact" : ""}"><div class="lc-cal-week lc-cal-weekdays">${weekdays}<span class="lc-cal-weekday">Week</span></div>${grid}</div>`;
}

function calendarHtml(season) {
  const ref = seasonCalRef(season);
  // "marked" means a Project Task crossed, here as everywhere else
  const {marked, sofar: inSeason} = M.monthMarks(state, ref.getFullYear(), ref.getMonth(), todayIso(), {start: season.start_date, end: season.end_date});
  const step = (delta) => {
    const probe = new Date(ref.getFullYear(), ref.getMonth() + delta, 1, 12);
    const first = new Date(parseDate(season.start_date).getFullYear(), parseDate(season.start_date).getMonth(), 1, 12);
    const last = new Date(parseDate(season.end_date).getFullYear(), parseDate(season.end_date).getMonth(), 1, 12);
    return probe >= first && probe <= last;
  };
  return `<div class="lc-calendar-header">`
    + `<div><p class="lc-kicker">Season calendar</p><h2>${new Intl.DateTimeFormat("en-AU", {month: "long", year: "numeric"}).format(ref)}</h2></div>`
    + `<div class="lc-cal-tools">`
      + `<div class="lc-cal-legend">`
      + `<span class="lc-lg-group">Days</span><span><span class="lc-lg-x">&times;</span> Project Task</span><span><span class="lc-lg-h"></span> Vitality</span>`
      + `<span class="lc-lg-break"></span>`
      + `<span class="lc-lg-group">Weeks</span><span><span class="lc-lg-m"></span> Main Focus</span><span><span class="lc-lg-hw"></span> Vitality</span></div>`
      + `<div class="lc-cal-nav"><button type="button" data-cal-step="-1" ${step(-1) ? "" : "disabled"} aria-label="Previous month">&lsaquo;</button>`
      + `<span class="lc-cal-count">${inSeason ? `${marked} of ${inSeason} marked` : "not yet begun"}</span>`
      + `<button type="button" data-cal-step="1" ${step(1) ? "" : "disabled"} aria-label="Next month">&rsaquo;</button></div>`
    + `</div></div>`
    + calendarGridHtml(ref, {season});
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
  const current = activeSeason();
  const next = seasons.find(season => season.start_date && current && season.start_date > (current.end_date || current.start_date));
  const crossed = seasons.filter(season => season.status === "closed").length;
  const parts = [];
  if (first) parts.push(`since ${fmtDate(first.start_date, {month: "short", year: "numeric"})}`);
  parts.push(`${crossed} Season${crossed === 1 ? "" : "s"} crossed`);
  parts.push(next ? `Season ${next.sequence} drafted` : "no next Season drafted");
  el.textContent = parts.join(" · ");
}

function renderMap() {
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
    // An ended Season's Projects may have sailed on; its passages still count them.
    const sailed = (state.passages || []).filter(passage => passage.season_id === season.id && passage.outcome !== "left");
    const projectCount = season.status === "closed" && sailed.length ? sailed.length : projects.length;
    const victories = season.status === "closed" && sailed.length ? sailed.filter(passage => passage.outcome === "victory").length : projects.filter(project => project.state === "victory").length;
    const focus = seasonFocusStats(season);
    const weeks = seasonTiming(season).weeks;
    const isHorizon = horizon?.id === season.id;
    const measures = season.start_date <= todayIso() ? seasonMeasures(season) : null;
    const rate = measures && measures.elapsed ? Math.round(measures.markedRate) : null;
    return `<button type="button" class="lc-route-card ${season.status === "active" ? "is-current" : ""} ${season.status === "draft" ? "is-draft" : ""}" data-route-season="${season.id}"><div><p class="lc-kicker">${isHorizon ? "The Horizon · next Season" : `Season ${season.sequence}`} · ${fmtDate(season.start_date, {month: "short"})}–${fmtDate(season.end_date, {month: "short", year: "numeric"})}</p><span class="lc-route-status">${season.status === "closed" ? "Crossing recorded" : season.status === "active" ? "Current Season" : isHorizon ? "Horizon" : "Drafted future"}</span></div><div><p class="lc-label">North Star · ${esc(season.ambition_title || "No Ambition")}</p><h3>${esc(season.north_star)}</h3></div><div class="lc-progress-track"><div class="lc-progress-fill ${season.status === "active" ? "" : "lc-progress-fill--navy"}" style="--progress:${rate || 0}%"></div></div>`
      + `<div class="lc-route-card-footer">${rate == null ? "Not yet begun" : `${rate}% marked`} · ${victories} Victor${victories === 1 ? "y" : "ies"}<br>${weeks} weeks · ${projectCount} Project${projectCount === 1 ? "" : "s"} · ${focus.mainComplete}/${focus.mainTotal} Main</div></button>`;
  }).join("") : `<div class="lc-empty">Plot a Season to begin the route.</div>`;
  qsa("[data-route-season]").forEach(button => button.addEventListener("click", () => openSeason(button.dataset.routeSeason)));
  const season = activeSeason();
  const bearings = bearingLines(season?.operating_bearing);
  qs("[data-operating-bearing]").innerHTML = season
    ? (bearings.length
      ? `<div class="lc-direction-grid">${bearings.map((bearing, index) => expandableDirection(index, bearing, false)).join("")}</div>`
      : `<div class="lc-empty">No Operating Bearings set.</div>`)
    : `<div class="lc-empty">Begin a Season to set its Operating Bearings.</div>`;
  qs("[data-principles]").innerHTML = state.profile.principles?.length
    ? `<div class="lc-direction-grid">${state.profile.principles.map((value, index) => expandableDirection(index, value, false)).join("")}</div>`
    : `<div class="lc-empty">No durable Principles written yet.</div>`;
}

function renderAmbitions() {
  const target = qs("[data-ambitions]");
  const northStarId = activeSeason()?.ambition_id;
  const live = state.ambitions.filter(ambition => !isArchived(ambition));
  const archived = state.ambitions.filter(isArchived);
  // Archived Ambitions leave the grid but stay in the record, one click away.
  const archiveShelf = archived.length
    ? `<details class="lc-ambition-archive"><summary>Archived Ambitions · ${archived.length}</summary><ul>${archived.map(ambition => {
        const projects = state.projects.filter(project => project.ambition_id === ambition.id);
        const seasons = state.seasons.filter(season => season.ambition_id === ambition.id);
        return `<li><button type="button" class="lc-ambition-archive-row" data-ambition-card="${ambition.id}"><strong>${esc(ambition.title)}</strong><small>${seasons.length} Season${seasons.length === 1 ? "" : "s"} · ${projects.length} Project${projects.length === 1 ? "" : "s"}</small></button></li>`;
      }).join("")}</ul></details>`
    : "";
  target.innerHTML = (live.length ? live.map((ambition, index) => {
    const seasons = state.seasons.filter(season => season.ambition_id === ambition.id);
    const projects = state.projects.filter(project => project.ambition_id === ambition.id);
    const victories = projects.filter(project => project.state === "victory").length;
    const isNorthStar = ambition.id === northStarId;
    const progress = projects.length ? Math.round(victories / projects.length * 100) : 0;
    const tone = isNorthStar ? "star" : ["sea", "brass", "olive"][index % 3];
    return `<button type="button" class="lc-ambition-card lc-top-${tone} ${isNorthStar ? "is-north-star" : ""}" data-ambition-card="${ambition.id}">`
      + `<p class="lc-kicker">${isNorthStar ? "Current North Star" : "Ambition"}</p>`
      + `<h2>${esc(ambition.title)}</h2>${ambitionDescriptionHtml(ambition.description, {compact: true})}`
      + `<div class="lc-progress-track"><div class="lc-progress-fill" style="--progress:${progress}%"></div></div>`
      + `<div class="lc-ambition-stats"><span>${seasons.length} Season${seasons.length === 1 ? "" : "s"}</span><span>${victories} Victories</span><span>${projects.length} Projects</span></div></button>`;
  }).join("") : `<div class="lc-empty"><h2>${archived.length ? "Every Ambition is archived" : "No Ambitions yet"}</h2><p>Ambitions are enduring directions. Create one before plotting a Season.</p></div>`) + archiveShelf;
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

  // Deleting is deliberately cumbersome: it sits behind a disclosure, it is refused
  // while anything depends on the Ambition, and the exact name must be retyped.
  const blockers = [
    seasons.length ? `${seasons.length} Season${seasons.length === 1 ? "" : "s"}` : null,
    projects.length ? `${projects.length} Project${projects.length === 1 ? "" : "s"}` : null,
  ].filter(Boolean);
  // Archiving is the everyday way to set an Ambition aside: reversible, and nothing is lost.
  const steering = seasons.find(season => season.status === "active");
  const plotted = seasons.find(season => season.status === "draft");
  const archiveConsequence = [
    steering ? `Season ${steering.sequence}${steering.name ? ` (${steering.name})` : ""}, which it steers now, will end today and keep its record.` : "",
    plotted ? `The planned Season ${plotted.sequence}${plotted.name ? ` (${plotted.name})` : ""} will be removed; nothing has happened in it yet.` : "",
  ].filter(Boolean).join(" ");
  const archiveControl = isArchived(ambition)
    ? `<div class="lc-amb-archive lc-private-control"><p class="lc-guidance">Archived. Its Seasons, Projects and Victories stay in the record, but it takes no new Seasons or Projects.</p><button type="button" class="lc-secondary-button" data-restore-ambition>Restore this Ambition</button></div>`
    : `<div class="lc-amb-archive lc-private-control"><p class="lc-guidance">Set it aside without losing anything: its history stays, and it can be restored at any time.${archiveConsequence ? ` <b>${esc(archiveConsequence)}</b>` : ""}</p><button type="button" class="lc-secondary-button" data-archive-ambition>Archive this Ambition</button></div>`;
  const dangerZone = `<details class="lc-danger-zone lc-private-control">
      <summary>Delete this Ambition</summary>
      ${blockers.length
        ? `<p class="lc-guidance">It cannot be deleted while it carries ${blockers.join(" and ")}.${seasons.length ? " An Ambition that has steered a Season stays in the record." : ""}</p>`
        : `<p class="lc-guidance">This removes the Ambition permanently. It carries no Seasons and no Projects, so nothing else is lost. There is no undo.</p>
          <label class="lc-danger-confirm"><span>Type <b>${esc(ambition.title)}</b> to confirm</span>
            <input type="text" data-delete-confirm autocomplete="off" spellcheck="false"></label>
          <button type="button" class="lc-danger-button" data-delete-ambition disabled>Delete this Ambition permanently</button>`}
    </details>`;

  qs("[data-ambition-detail]", dialog).innerHTML = `
    <div class="lc-dialog-heading"><div><p class="lc-kicker">Enduring direction${isNorthStar ? " · current North Star" : ""}${isArchived(ambition) ? " · archived" : ""}</p><h2>${esc(ambition.title)}</h2></div><div class="lc-dialog-heading-tools"><button type="button" class="lc-secondary-button lc-private-control" data-edit-ambition>Edit</button><button type="button" data-close-ambition aria-label="Close">×</button></div></div>
    <div class="lc-amb-description">${ambitionDescriptionHtml(ambition.description)}</div>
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
    ${archiveControl}
    ${dangerZone}
  `;
  qs("[data-close-ambition]", dialog).addEventListener("click", () => dialog.close());
  qs("[data-edit-ambition]", dialog)?.addEventListener("click", () => { dialog.close(); openAmbitionForm(ambition); });
  qsa("[data-archive-ambition], [data-restore-ambition]", dialog).forEach(button => button.addEventListener("click", async () => {
    const archiving = button.hasAttribute("data-archive-ambition");
    if (archiving && archiveConsequence && !window.confirm(`Archive “${ambition.title}”?\n\n${archiveConsequence}`)) return;
    try {
      await act(archiving ? "archive_ambition" : "restore_ambition", {ambition_id: ambition.id, confirm: true});
      dialog.close();
      showToast(archiving ? `“${ambition.title}” was archived.` : `“${ambition.title}” was restored.`);
    } catch (error) { showToast(error.message, true); }
  }));
  const confirmInput = qs("[data-delete-confirm]", dialog);
  const deleteButton = qs("[data-delete-ambition]", dialog);
  confirmInput?.addEventListener("input", () => {
    deleteButton.disabled = confirmInput.value.trim() !== ambition.title.trim();
  });
  deleteButton?.addEventListener("click", async () => {
    if (confirmInput.value.trim() !== ambition.title.trim()) return;
    try {
      await act("delete_ambition", {ambition_id: ambition.id, confirm_title: confirmInput.value.trim()});
      dialog.close();
      showToast(`“${ambition.title}” was deleted.`);
    } catch (error) { showToast(error.message, true); }
  });
  if (!dialog.open) dialog.showModal();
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
  return `<div class="lc-task-editor-row"><input type="text" data-task-input placeholder="A task this Project needs" aria-label="A task this Project needs" value="${esc(value)}"><button type="button" class="lc-task-editor-remove" data-remove-task-row aria-label="Remove task">×</button></div>`;
}

/* ---- phrase + description editor (Bearings, Principles) ---- */
function pairRow(phrase = "", detail = "", editor = null) {
  const phraseHint = editor?.dataset.pairPlaceholder || "Phrase";
  const detailHint = editor?.dataset.pairDetailPlaceholder || "Why it matters (optional)";
  return `<div class="lc-pair-row"><input type="text" data-pair-phrase placeholder="${esc(phraseHint)}" aria-label="${esc(phraseHint)}" value="${esc(phrase)}"><input type="text" data-pair-detail placeholder="${esc(detailHint)}" aria-label="${esc(detailHint)}" value="${esc(detail)}"><button type="button" class="lc-task-editor-remove" data-remove-pair-row aria-label="Remove this line">×</button></div>`;
}

/* ---- Ambitions: a name, one line on what it is, then numbered points ----
   Stored in `description` as the subtitle on its first line and one point per
   following line ("Point | what it means"). An older single paragraph such as
   "Think widely. 1. Great Green Trench - a vision… 2. Civilisation…" is read
   the same way, so nothing written before needs rewriting. */
function ambitionParts(description) {
  // only trailing space is trimmed: an empty first line means "no subtitle"
  const text = String(description || "").replace(/\s+$/, "");
  if (!text.trim()) return {subtitle: "", points: []};
  const lines = text.split(/\r?\n/).map(line => line.trim());
  let subtitle, rawPoints;
  if (lines.length > 1) {
    subtitle = lines[0];
    rawPoints = lines.slice(1).filter(Boolean);
  } else {
    // one paragraph with an inline "1. … 2. …" list
    const pieces = text.split(/(?:^|\s)\d{1,2}[.)]\s+/);
    subtitle = pieces.shift().trim();
    rawPoints = pieces;
  }
  const points = rawPoints.map(raw => {
    const clean = raw.replace(/^\s*(?:\d{1,2}[.)]|[-•*])\s+/, "").trim();
    if (clean.includes("|")) return directionParts(clean);
    const dash = clean.match(/^(.{2,80}?)\s+[-–—:]\s+(.+)$/);
    return dash ? {title: dash[1].trim(), detail: dash[2].trim()} : {title: clean, detail: ""};
  }).filter(point => point.title);
  return {subtitle, points};
}

function ambitionDescriptionHtml(description, {compact = false} = {}) {
  const {subtitle, points} = ambitionParts(description);
  if (!subtitle && !points.length) return `<p class="lc-amb-sub is-empty">No description yet.</p>`;
  const list = points.length
    ? `<ol class="lc-amb-points${compact ? " is-compact" : ""}">${points.map(point => `<li><strong>${esc(point.title)}</strong>${point.detail && !compact ? `<span>${esc(point.detail)}</span>` : ""}</li>`).join("")}</ol>`
    : "";
  return `${subtitle ? `<p class="lc-amb-sub">${esc(subtitle)}</p>` : ""}${list}`;
}

function openAmbitionForm(ambition = null) {
  const dialog = document.getElementById("ambition-dialog");
  const form = qs('[data-form="ambition"]', dialog);
  const {subtitle, points} = ambitionParts(ambition?.description);
  form.reset();
  form.elements.ambition_id.value = ambition?.id || "";
  form.elements.title.value = ambition?.title || "";
  form.elements.subtitle.value = subtitle;
  fillPairEditor(qs("[data-pair-editor]", form), points.map(point => point.detail ? `${point.title} | ${point.detail}` : point.title));
  qs("[data-ambition-form-title]", form).textContent = ambition ? "Edit the Ambition" : "Create an Ambition";
  qs("[data-ambition-submit]", form).textContent = ambition ? "Save" : "Create";
  dialog.showModal();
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
  rows.innerHTML = parts.map(part => pairRow(part.title, part.detail, editor)).join("");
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
  // An archived Ambition keeps its record but takes no new Seasons or Projects.
  const ambitionOptions = state.ambitions.filter(item => !isArchived(item)).map(item =>`<option value="${item.id}">${esc(item.title)}</option>`).join("");
  qsa('select[name="ambition_id"]').forEach(select => {
    const blank = select.closest('[data-form="project"]') ? `<option value="" disabled ${select.value ? "" : "selected"}>Choose an Ambition</option>` : "";
    select.innerHTML = blank + ambitionOptions;
  });
  // A new Project can be plotted into the crossing under way or the Horizon,
  // never into a Season that has closed. It defaults to the current Season.
  qsa("[data-project-season]").forEach(select => {
    const current = activeSeason();
    const horizon = horizonSeason();
    const chosen = select.value;
    select.innerHTML = `<option value="">No Season yet</option>`
      + (current ? `<option value="${current.id}">Season ${current.sequence}: ${esc(current.name || current.north_star)} — current</option>` : "")
      + (horizon ? `<option value="${horizon.id}">The Horizon: ${esc(horizon.name || horizon.north_star)}</option>` : "");
    select.value = [current?.id, horizon?.id].includes(chosen) && chosen ? chosen : (current?.id || "");
  });
  const focusSelect = qs('[data-form="main_focus"] select[name="project_id"]');
  if (focusSelect) {
    // An On Course Project with no Season yet, or whose Season has closed, joins
    // the active one when it is chosen.
    const season = activeSeason();
    const eligible = season
      ? state.projects.filter(project => project.state === "on_course" && (withoutOpenSeason(project) || project.season_id === season.id))
      : [];
    focusSelect.innerHTML = eligible.map(project => `<option value="${project.id}">${esc(project.title)}</option>`).join("");
    // An empty dropdown says nothing; say why there is nothing to choose.
    const empty = qs("[data-main-focus-empty]");
    if (empty) {
      empty.hidden = eligible.length > 0;
      empty.textContent = !season
        ? "No Season is under way. Begin one from Map \u2192 Seasons, then set the Main Focus."
        : "No Project is On Course yet. Open a Project, put it On Course, then set it here.";
    }
    focusSelect.closest("label").hidden = eligible.length === 0;
    const submit = qs('[data-form="main_focus"] [data-submit]');
    if (submit) submit.disabled = eligible.length === 0;
  }
  const dialogOpen = form => form?.closest("dialog")?.open;
  const profileForm = qs('[data-form="profile"]');
  if (profileForm && !dialogOpen(profileForm)) {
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
  if (form.dataset.form === "ambition") {
    const points = serializePairEditor(qs("[data-pair-editor]", form));
    data.description = [String(data.subtitle || "").trim(), ...points].filter((line, index) => line || (index === 0 && points.length)).join("\n");
    delete data.subtitle;
    if (!data.ambition_id) delete data.ambition_id;
  }
  if (form.dataset.form === "season") {
    delete data.duration_weeks;
    data.operating_bearing = serializePairEditor(qs("[data-pair-editor]", form)).join("\n");
  }
  if (form.dataset.form === "project") {
    data.tasks = qsa("[data-task-input]", form).map(input => input.value.trim()).filter(Boolean);
    if (!data.season_id) delete data.season_id;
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
    if (button.dataset.openDialog === "ambition-dialog") { openAmbitionForm(); return; }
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
    const editor = button.closest("[data-pair-editor]");
    qs("[data-pair-rows]", editor).insertAdjacentHTML("beforeend", pairRow("", "", editor));
    bindPairRows();
  }));
  qsa("[data-project-filter]").forEach(button => button.addEventListener("click", () => {
    currentProjectFilter = button.dataset.projectFilter;
    qsa("[data-project-filter]").forEach(item => item.setAttribute("aria-pressed", String(item === button)));
    renderProjects();
  }));
  bindSeasonMenu();
  qs("[data-reset-demo]")?.addEventListener("click", async () => { localStorage.removeItem(demoStorageKey); await loadState(true); showToast("The public demonstration has been reset."); });
  qs('[data-form="health_focus"]')?.addEventListener("input", updateHealthPreview);
  qs('[data-form="season"] [name="start_date"]')?.addEventListener("change", updateSeasonEndDate);
  qs('[data-form="season"] [name="duration_weeks"]')?.addEventListener("change", updateSeasonEndDate);
  qsa("[data-form]").forEach(form => form.addEventListener("submit", async event => {
    event.preventDefault();
    const type = form.dataset.form;
    const actions = {profile: "save_profile", bearings: "save_season_bearings", ambition: "create_ambition", season: "create_season", project: "create_project", main_focus: "set_main_focus", health_focus: "set_health_focus", daily_plan: "set_daily_plan", reflection: "save_closing_reflection"};
    try {
      const payload = formData(form);
      await act(type === "ambition" && payload.ambition_id ? "update_ambition" : actions[type], payload);
      form.closest("dialog").close();
      if (!["profile", "health_focus", "main_focus"].includes(type)) form.reset();
      showToast(`${type.replace("_", " ")} saved.`);
      // A Season begun straight away took its unfinished Projects aboard; offer the rest.
      if (type === "season" && payload.status === "active" && activeSeason() && aboardCandidates(activeSeason(), "join").length) openAboard(activeSeason(), "join");
    } catch (error) { showToast(error.message, true); }
  }));
  window.addEventListener("hashchange", () => {
    const view = location.hash.slice(1);
    if (["today", "projects", "season", "map"].includes(view)) setView(view);
  });
  window.setInterval(() => {
    if ((localStorage.getItem(appearanceStorageKey) || "auto") === "auto") applyAppearance("auto", false);
  }, 60000);
  document.addEventListener("visibilitychange", refreshIfStale);
  window.addEventListener("pageshow", event => { if (event.persisted) refreshIfStale(); });
}

bindEvents();
const hashView = location.hash.slice(1);
if (["today", "projects", "season", "map"].includes(hashView)) currentView = hashView;
loadState().catch(error => showToast(error.message, true));
