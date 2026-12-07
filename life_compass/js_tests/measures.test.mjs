// Run with: node --test "life_compass/js_tests/*.test.mjs"
//
// Every view reads its figures from measures.js. These tests hold the figures
// to agreeing with each other, wherever they are shown.

import test from "node:test";
import assert from "node:assert/strict";
import * as M from "../static/life_compass/measures.js";

const TODAY = "2026-12-08";
const at = (iso, hour = 9) => `${iso}T${String(hour).padStart(2, "0")}:15:00+11:00`;
const daysAgo = n => M.dateIso(M.addDays(M.parseDate(TODAY), -n));

const SEASON = {id: "s2", start_date: "2026-11-02", end_date: "2027-01-24", status: "active"};
const LAST = {id: "s1", start_date: "2026-09-14", end_date: "2026-10-11", status: "closed"};

// A small record: Tasks crossed on the given days ago, the Wake built from them.
function stateWith(crossings, {openTasks = 3, extraWake = []} = {}) {
  const tasks = crossings.map((ago, index) => ({
    id: `t${index}`, project_id: index % 2 ? "p2" : "p1", title: `Task ${index}`,
    completed_at: at(daysAgo(ago)),
  }));
  for (let index = 0; index < openTasks; index += 1) {
    tasks.push({id: `o${index}`, project_id: index % 2 ? "p2" : "p1", title: `Open ${index}`, completed_at: null});
  }
  return {
    seasons: [LAST, SEASON],
    projects: [
      {id: "p1", season_id: "s2", state: "on_course"},
      {id: "p2", season_id: "s2", state: "on_course"},
    ],
    tasks,
    wake: [
      ...tasks.filter(task => task.completed_at).map(task => ({
        event_type: "task_completed", occurred_at: task.completed_at, project_id: task.project_id, metadata: {task_id: task.id},
      })),
      ...extraWake,
    ],
    main_focus_history: [],
    health_focus_history: [],
  };
}

test("today is earned exactly when the Wake holds a Task crossed today", () => {
  assert.equal(M.dayEarned(stateWith([0, 2]), TODAY), true);
  assert.equal(M.dayEarned(stateWith([1, 2]), TODAY), false);
});

test("a late-evening crossing counts on its Sydney day", () => {
  const state = stateWith([]);
  state.wake.push({event_type: "task_completed", occurred_at: "2026-12-07T13:30:00Z", project_id: "p1"});
  assert.equal(M.dayEarned(state, TODAY), true, "00:30 on the 8th in Sydney is still the 8th");
});

test("the Season clock adds up: days run plus days left is its length", () => {
  const timing = M.seasonTiming(SEASON, TODAY);
  assert.equal(timing.elapsed + timing.remaining, timing.length);
  assert.equal(timing.elapsed, 37);
});

test("marked days agree between the ledger, the months and the calendar", () => {
  const state = stateWith([0, 1, 2, 4, 9, 20, 30, 33]);
  const m = M.seasonMeasures(state, SEASON, TODAY);
  const months = M.seasonMonths(state, SEASON, TODAY);
  assert.equal(m.marked, months.reduce((sum, month) => sum + month.marked, 0));
  const december = M.monthMarks(state, 2026, 11, TODAY, {start: SEASON.start_date, end: SEASON.end_date});
  assert.equal(december.marked, months.find(month => month.month === 11 && month.year === 2026).marked);
  assert.equal(m.markedRate, m.marked / m.elapsed * 100);
});

test("one pace verdict: on track exactly when the rate held covers the rate needed", () => {
  for (let crossed = 0; crossed <= 30; crossed += 1) {
    for (const open of [0, 1, 5, 12, 40, 90]) {
      const state = stateWith(Array.from({length: crossed}, (_, index) => index % 36), {openTasks: open});
      const {pace, open: left, timing} = M.seasonMeasures(state, SEASON, TODAY);
      assert.equal(left, open);
      const byDays = left === 0 || (pace.daysNeeded != null && pace.daysNeeded <= timing.remaining);
      const byRate = left === 0 || pace.heldPerDay >= pace.neededPerDay;
      assert.equal(pace.onTrack, byDays, `${crossed} crossed, ${open} open`);
      assert.equal(pace.onTrack, byRate, `${crossed} crossed, ${open} open`);
      assert.equal(pace.heldPerWeek, pace.heldPerDay * 7);
    }
  }
});

test("Tasks crossed before the Season began do not inflate its pace", () => {
  const state = stateWith([0, 50, 60]); // two were crossed in the last Season
  const m = M.seasonMeasures(state, SEASON, TODAY);
  assert.equal(m.done, 3);
  assert.equal(m.crossedInSeason, 1);
  assert.equal(m.pace.heldPerDay, 1 / m.elapsed);
});

test("a month still under way is never drawn longer than a fuller finished month", () => {
  // 9 of 30 days in November, 6 of the first 8 in December
  const nov = [8, 10, 12, 14, 16, 18, 20, 22, 24];
  const dec = [0, 1, 2, 3, 5, 7];
  const months = M.recentMonths(stateWith([...nov, ...dec]), TODAY);
  const [november, december] = months.slice(-2);
  assert.equal(november.marked, 9);
  assert.equal(december.marked, 6);
  assert.ok(december.current);
  assert.ok(december.share < november.share, "bars are shares of the whole month");
  months.forEach(month => assert.ok(month.share <= 1));
});

test("a Project with a crossed Task always has a last advance, Wake or not", () => {
  const state = stateWith([3]);
  state.wake = []; // a crossing the Wake never recorded
  assert.ok(M.lastAdvance(state, "p1"));
  assert.equal(M.lastAdvance(state, "p2"), null);
});

test("Main Focus weeks count in the Season they were set in", () => {
  const state = stateWith([]);
  state.main_focus_history = [
    {week_start: "2026-09-14", season_id: "s1", project_id: "p1", completed_at: at("2026-09-18")},
    {week_start: "2026-11-02", season_id: "s2", project_id: "p1", completed_at: null},
  ];
  assert.deepEqual(
    [M.seasonFocusStats(state, LAST).mainTotal, M.seasonFocusStats(state, SEASON).mainTotal],
    [1, 1],
  );
});

test("the longest run is counted inside the Season", () => {
  const state = stateWith([0, 1, 2, 10, 11]);
  state.wake.push(...[40, 41, 42, 43, 44, 45].map(ago => ({event_type: "task_completed", occurred_at: at(daysAgo(ago)), project_id: null})));
  assert.equal(M.seasonMeasures(state, SEASON, TODAY).longest, 3);
  assert.equal(M.longestRun(state, TODAY), 6);
});
