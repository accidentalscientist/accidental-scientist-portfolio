# LifeCompass v2 — Thesis and implementation record

## Design principles

The visual system is held to seven rules. When two pull against each other, the earlier one wins.

1. **Tasks are the page.** Today is one working surface. The North Star sets it; Focus Watch, the Wake and the chain are marginal. Nothing on Today competes with the list of things to do.
2. **Terracotta means a crossing — nothing else.** The accent is reserved for completed Project work: crossed Tasks, needle marks on the chain, a finished Main Focus. Health is olive. Navigation and structure are navy. Links are aegean. Time and ornament are bronze.
3. **Instruments, not illustrations.** A data view is drawn like a navigational instrument — the chain is a measuring tape, effort is a rule, months are bars. If it can't be an instrument it is type. No decorative SVG scenes.
4. **One rule, one rhythm.** Serif (Playfair) for headlines only. Sans (Inter) for body. Mono (IBM Plex Mono) for every eyebrow label, figure and timestamp, uppercase at `.16em` with a small rotated-square bullet. One radius, one shadow. Every panel carries a coloured left rail keyed to its section, and shares the page grid and gutter.
5. **Antiquity in the material, not the costume.** Parchment ground, aegean and bronze, the chart as texture. Corner brackets and a compass motif, not nautical nouns bolted onto every control. Themes are **Dawn** and **Dusk**.
6. **Evidence flows up.** Every action leaves a visible trace in the Wake, which rolls into the chain, the month bars and the Season record. `Task → Wake → chain → month → Season`.
7. **Calm by default.** Fixed panel heights, generous whitespace, no element that resizes or jumps between screens. Motion only to confirm a deliberate act (hold-to-cross).

The two claude.ai artifacts these are drawn from — [[lifecompass-design-artifacts]] — are `3ae2ef10` (preferred) and `452989ab`.

## Thesis

LifeCompass is a personal navigation system that turns enduring Ambitions into finite Seasons of deliberate progress.

The Map keeps the whole direction visible. A Season selects one Ambition as its North Star and gives that attention a finite Season Outcome. Projects define the victories required. Today advances the next required Task. The Wake preserves the evidence that consistency compounds.

The system exists to close one specific gap: **the distance between what a person says matters and what they did this week.** Long-term direction is easy to state and easy to leave unexamined; daily work is easy to do and easy to do in the wrong direction. Every screen answers one question in that chain — the Map asks *where am I going*, the Season asks *what must be true by the end*, Projects asks *what is required*, and Today asks *what is the next thing*. Nothing is asked twice, and nothing is recorded that no view reads.

Two commitments are made each week and both lock once set: a **Main Focus**, one Project of the active Season, and **Vitality**, one measurable condition. Locking is the point — a commitment that can be revised mid-week is a preference, not a promise, and the record of a revised week teaches nothing.

> One course at a time. One meaningful Task today. Never lose sight of the distance travelled.

The system is deliberately not a general-purpose knowledge base, life dashboard, habit tracker or project-management suite. Its strength is the link between long-term direction and present action:

`Ambitions → chosen North Star → Season Outcome → Projects → Tasks → Wake`

Vitality runs beside this hierarchy as a Season Condition. It supports the crossing without becoming a competing North Star.

## Product rules now encoded

1. The primary navigation is **Today, Projects, Season, Map**.
2. Map contains only **Overview, Ambitions, Seasons**.
3. Overview shows the last two Seasons, current Season and next two drafted Seasons.
4. Seasons absorbs the old Logbook responsibility. Opening a Season reveals its Projects, final dispositions, completion timing, evidence, Operating Bearing, reflection and accumulated Wake.
5. Exactly one Main Focus may exist for a user and week. It is one active-Season Project, not a second goal layered over that Project.
6. Main Focus completion has no independent control. Completing the final required Task automatically creates Project Victory and completes that week's Main Focus.
7. A completed Project Task creates a Needle Day automatically. There is no separate “mark the day” action.
8. Vitality evidence appears on the calendar as secondary information but never creates a Project Needle Day.
9. Weekly Vitality commitments support totals, frequency, daily thresholds, scheduled-day thresholds and one-off achievements. They are logged only on the day they happen.
10. Main Focus and Vitality lock when set. There is no mid-week revision flow; the commitment is assessed and archived as made.
11. One drafted next Season is shown as the Horizon. Once plotted, another cannot replace it; once active, the North Star Ambition and hard dates are inescapable.
12. A Focus Watch is always 50 minutes. Its states are Ready, Underway, Completed or Ended Early. No pause or resume action exists.
13. Appearance defaults automatically according to calculated sunrise and sunset for Sydney. Day and Dusk remain explicit overrides.
14. Anonymous visitors receive generic demonstration data only. Authenticated users receive only their own database rows.

## Public demonstration and private accounts

The same interface has two data providers.

### Anonymous mode

- The server constructs a generic, deterministic demonstration graph.
- The graph contains four generic Ambitions, two past Seasons, one current Season, two drafted Seasons, Projects, Tasks, a Main Focus, Vitality evidence and Wake events.
- It never reads any user-owned LifeCompass table.
- Browser changes remain in a demo-specific local-storage key.
- Anonymous POST requests to the v2 API return HTTP 401.
- Reset Demo removes the browser copy and restores the canonical generic dataset.
- No shared writable “demo account” exists.

### Authenticated mode

- The v2 endpoint serialises only records owned by `request.user`.
- A new private account receives a genuinely empty private state rather than silently inheriting public demo data.
- Every mutation resolves Ambitions, Seasons, Projects and Tasks through the authenticated owner before changing them.
- The old sync API remains available temporarily for legacy data; the v2 UI does not use it.

## Data architecture

The v2 migration is additive. Legacy Strategy, Kanban, Daily Task, Calendar Mark, Done Ledger and Meta tables have not been deleted or rewritten.

New entities:

- `CompassProfile`: durable Principles and appearance preference. (`purpose` remains as a column but is no longer read or written.)
- `Ambition`: an enduring direction that can own many Seasons and Projects.
- `Season`: one bounded campaign with fixed start/end dates, one Ambition selected as North Star, one finite outcome, multiple newline-separated Operating Bearings and a closing record.
- `Project`: a finite outcome with thesis, Landfall, evidence and one of Ideas, On Course, Victories or To Revisit. Every Project is plotted as an Idea; the other states are earned.
- `ProjectTask`: a required executable action. There is no subtask layer.
- `TaskDependency`: optional dependency between required Tasks.
- `WeeklyMainFocus`: one Project and one finish line per week.
- `WeeklyHealthFocus`: a configurable measurable weekly condition, called **Vitality** in the interface.
- `HealthEntry`: one numeric/evidentiary Vitality record per date.
- `DailyPlan` and `DailyPlanTask`: one locked daily selection of one to three required Tasks.
- `FocusWatch`: immutable start, optional end, fixed 50-minute duration and no pause fields.
- `WakeEvent`: append-only evidence for Task completion, Project Victory, Vitality logging, completed Vitality, completed Focus Watch and closed Season.

Only one active Season is allowed per user. Only one Main Focus and one Vitality commitment are allowed per user/week.

## Interface implemented

### Today

- Current North Star Ambition.
- One Main Focus Project with required-Task progress and automatic completion at Project Victory.
- One separately styled Vitality commitment with progress and same-day evidence entry.
- One to three Tasks chosen at the beginning of the day and then locked. While the weekly Main Focus is unresolved, at least one must come from that Project.
- Task completion requires a deliberate hold gesture and is available only from Today.
- A fourteen-day chain in two rows of seven.
- Project crossings use terracotta; health evidence is a small olive marker.
- A compact 50-minute Focus Watch with Begin and End only.
- Today’s Wake.

### Projects

- Four-column overview: Ideas, On Course, Victories, To Revisit.
- State filter, This Week filter and Season filter.
- Project cards show Season, Task completion and progress.
- Project detail shows thesis, finish line, evidence and required Tasks.
- Users can add Tasks, complete Tasks and change the Project’s final disposition.

### Season

- North Star Ambition, Season Outcome, Operating Bearings, dates and time remaining.
- Compact numbered week route with elapsed/current/future distinction.
- Main Focus and Vitality shown side by side without implying equal strategic priority.
- Current month calendar with Project crossings and secondary health markers.
- Completed weekly Main Focus and Vitality commitments appear as two squares in the calendar's WEEK column.
- Required Project progress and one Drift Warning.
- High-value statistics only: Victories, required Tasks, Needle Days and days remaining.

### Map

- A single Purpose-led visual hero.
- **Overview:** left-to-right five-Season route, one labelled Horizon, current Operating Bearings and six expandable durable Principles.
- **Ambitions:** all enduring directions, with Season and Victory counts.
- **Seasons:** a horizontally browsable archive. Selecting a Season opens the former Logbook detail in place.
- Direction Codes, currencies of life, playbooks and personal-system categories are intentionally absent.

## Visual language

- Day uses parchment, Aegean blue, terracotta, olive and bronze.
- Dusk uses deep Mediterranean navy with brighter celestial accents.
- Existing antiquity artwork is used as concentrated scene-setting, not wallpaper behind every control.
- Display typography is historical without turning functional language into costume.
- Nautical language is limited to concepts that clarify the product: Map, North Star, Bearing, Watch, Wake and crossing.
- Status labels remain plain: Ideas, On Course, Victories, To Revisit.
- Desktop favours one useful viewport. Mobile folds the same information into a single priority-preserving column.

## Behaviour verified

- Django system check passes.
- The additive migration applies successfully.
- All 30 LifeCompass tests pass.
- Tests prove anonymous demonstration responses exclude private rows.
- Tests prove anonymous users cannot write v2 data.
- Tests prove authenticated data is isolated by user.
- Tests prove Task completion creates a Project Wake event.
- Tests prove a Task must be selected into the locked daily plan before completion.
- Tests prove weekly Main and Health Focus commitments cannot be silently revised after setting.
- Tests prove Main Focus cannot be completed directly and instead completes with automatic Project Victory on the final required Task.
- Tests prove health logging cannot create a Task-completion/Needle event.
- Tests prove Focus Watches are fixed at 50 minutes and a pause action is rejected.
- Browser checks covered Today, Projects, Season, Map, Day, Dusk/Auto, Task completion, demo reset and Watch controls.

## Design pass — 2026-08-31

Presentation-only changes to `app.html` / `v2.css` / `v2.js`. No API, model or behaviour changes; all 30 tests still pass. Cache-buster `?v=20260831f`.

- **Consistent header band.** All four screens (Today, Projects, Season, Map) now open with one `.lc-band` component — same ~132 px height, the antiquity artwork behind a directional scrim, a serif title and a sub line. Replaces the three differently-sized heroes (`lc-page-heading--today`, `lc-season-hero`, `lc-map-hero`) and the imageless Projects heading. Old hero CSS is left in place, unused, for a later cleanup.
- **North Star is the Today headline.** The slogan "Advance the course." is gone; the band title is now the Season Outcome sentence (`season.north_star`), with the Ambition + week shown small beneath it. This matches how Season already presents it.
- **Bespoke icon set.** A small inline SVG sprite (`#lc-i-rose`, `-sun`, `-amphora`, `-laurel`, `-map`, `-trireme`, `-lighthouse`, `-bearing`) replaces the unicode glyphs (`✦ ◁ × ◇ ✓`) in the brand mark, primary nav, Focus Watch art and completed tasks.
- **Hold-to-complete** is now ~1250 ms and animates a green (`--olive`) sweep across the whole task row, not a fill inside the 28 px circle.
- **Chain shrunk** — `.lc-chain-mark` capped (`max-width: 46px`, `aspect-ratio: 1.1`), tighter gaps, smaller crossing mark.
- **Nav spaced out** — larger gap and padding; each button carries its icon.
- **Season page** — the 12-week `.lc-week-route` strip above the calendar is removed; the Main/Health Focus block is a compact `.lc-focus-strip` (was a full-width two-panel row); high-value stats sit above the calendar.
- **Season stats restored** — Effort by Project (stacked bar of Needle Days per Project this Season), Projects Advanced (required-Task bars per On Course Project), and The Wake behind you (marked-days-per-month over four months). These were previously cut per rule 106; they are back as three compact panels beside the calendar.
- **Map foundations** — "Operating Bearings" and "Principles" now share one renderer: `<details>` cards, numbered, with a numbered `<ol>` when the source line uses "Title | point one; point two". The "Edit direction" button and the Bearings "Edit" button are gone — the Purpose text and each section heading are themselves the edit trigger (`.lc-band-edit`, `.lc-inline-edit`).

## Visual-language pass — 2026-08-31 (second)

Presentation and demo-data changes only. No API, model or behaviour changes; all 30 tests still pass. Cache-buster `?v=20260831h`.

- **Bootstrap Icons throughout.** The bespoke inline SVG sprite is removed. `app.html` loads `bootstrap-icons@1.11.1` (the same set `nem_dashboard` uses) and every glyph is now `<i class="bi bi-*">` — brand mark (`bi-compass`), primary nav, each Today panel heading (`bi-bullseye`, `bi-check2-square`, `bi-link-45deg`, `bi-heart-pulse`, `bi-hourglass-split`, `bi-water`) and the Focus Watch art (`bi-triangle-fill`, `bi-brightness-high-fill`). `.lc-icn` / `.lc-sprite` rules are retired.
- **Fixed header band.** `.lc-band` is now a fixed `height: 156px` (168px stacked on mobile), vertically centred, so it no longer resizes between Today / Projects / Season / Map. The scrim gradient is more even (0.88 → 0.46 across the width instead of 0.92 → 0.16), the text column is wider (`max-width: 64ch`), and `.lc-band-title` is clamped to two lines so a long Season Outcome cannot change the height.
- **Today rebalanced.** The grid is closer to 52/48 (`minmax(0,1.04fr) minmax(330px,.96fr)`) so Today's Wake, Health Focus and the Focus Watch are no longer cramped. The 14-day chain is capped at `max-width: 300px` with smaller 32 px marks so it stays contained.
- **Task completion is the loud signal.** Incomplete Tasks show a dashed terracotta ring that solidifies on hover; the hold sweep and the completed state are both terracotta (was olive); a done row is tinted and the check becomes a filled terracotta disc with a white tick.
- **Projects columns are capped.** `.lc-project-stack` is `max-height: 552px; overflow-y: auto` so Victories no longer runs off the page.
- **Calendar is Monday-first** with a full-width bar under each week row: terracotta when that week's Main Focus completed, olive when the Health Focus completed, split when both. Per-cell 2 px stubs are gone.
- **Principles and Operating Bearings are identical.** Both render through `expandableDirection` on the Map, both as numbered expandable cards with the same restyled look (numbered bronze disc, hover lift, rotate-to-× toggle). The demo data now carries the "Title | point; point" convention for both so the numbered expansion is visible out of the box.
- **Ambitions are selectable.** Each Ambition card is a button opening `#ambition-detail-dialog`: description, four stats (Seasons steered, Victories, Needle Days, last advance), the Seasons that used it as North Star, and its Projects grouped by state. The active Season's Ambition is badged "Current North Star".
- **Dusk is nocturnal, not just darker.** Under `data-theme="dusk"` the body gains a fixed starfield and a faint aegean skyglow, panels and the band pick up an aegean edge. Day is unchanged parchment. A fuller Day/Dusk divergence is still a later pass.
- **Demo data enriched.** `_demo_state()` principles and the current Season's Operating Bearings use the "Title | point; point" convention; three prior weeks of Main/Health Focus history are marked complete so the calendar week bars and the weekly ledger have something to show. Demo daily-plan Tasks are left incomplete for the hold-to-complete demo. (A signed-in private account keeps its own rows and is unaffected — reseed it separately to see uncompleted Tasks there.)

## Density + behaviour pass — 2026-08-31 (third)

Cache-buster `?v=20260831j`. Adds the first real behaviour fixes since v2 shipped; all 30 tests still pass.

**Behaviour**

- **Dialog Cancel / × now work.** They were `<button value="cancel">` inside `<form method="dialog">`; with any `required` field empty the browser blocked the implicit submit, so the submit handler never ran and the dialog never closed. They are now `type="button"` with `data-close-dialog`, wired to `dialog.close()` directly.
- **Every Project belongs to an Ambition.** The Plot-a-Project Ambition field is `required` with a disabled "Choose an Ambition" placeholder (no "No Ambition yet"). `_apply_v2_action` and the demo reducer both reject a Project with neither an Ambition nor a Season.
- **Projects defaults to the current Season.** `currentProjectSeason` initialises to the active Season on load; the filter `<option>`s and the dialog Season lists mark it "— current".
- **Map route shows the whole voyage.** `routeSeasons()` returns every Season (was a 5-wide slice that dropped Season 1); `.lc-season-route` scrolls horizontally with `grid-auto-flow: column`. Each route card is now a button — clicking it switches to Map → Seasons and opens that Season's full record.

**Density / layout**

- **Header band bigger, image readable.** `height: 178px`, lighter scrim (0.8 → 0.16 across the width) so the artwork shows, title clamp raised to 3 lines, subtle text-shadow for contrast on the lighter wash.
- **Today regrouped.** Main Focus + Health Focus are a matched full-width pair (`.lc-focus-pair`) with identical headings — the redundant "This week" / "Season condition" kickers are gone. Below, a two-column grid puts Today's Tasks on the left and a single right-hand stack of The chain (marks back up to 44 px), Focus Watch and Today's Wake — the consistency-and-evidence group is together.
- **Season regrouped.** A `.lc-season-head` row: Main + Health Focus and the Season end date on the left; a compact four-number scoreboard (Victories, Req. Tasks, Needle Days, Days left) and the four Months-of-consistency bars on the right. The old spread-out `.lc-stat-row` and the full-width Months panel are gone; calendar and Projects sit below. Everything fits one viewport at 90% zoom.
- **Panels are tighter** (`14px 16px` padding, 10 px heading gap) and Season-filter select is larger with the negative-margin hack removed.
- **Projects columns show five, then "Show N more".** The `max-height/overflow` scroll cap is replaced by a reveal button per column.

## Texture + fit pass — 2026-08-31 (fourth)

Cache-buster `?v=20260831k`.

- **Full-bleed background image.** `body` now carries a fixed antique-map wash (`map-hero.png` in Day, `bireme_following_nightsky.png` in Dusk) under a ~0.6–0.9 paper/navy veil, replacing the flat gradient. Panels are fully opaque (`var(--paper-strong)`, heavier shadow) so text stays crisp over it. The Phase-9 Dusk starfield is folded into this.
- **Hero fits the whole North Star.** `.lc-band` dropped its fixed `height` for `min-height: 170px` and real vertical padding; `.lc-band-title` has no line-clamp and a smaller clamp() size, `.lc-band-body` widened to `76ch`. A long Season Outcome now grows the band instead of being cut with an ellipsis. (This trades the strict cross-screen height match for showing the whole sentence, per explicit request.)
- **Principles / Bearings render identically with or without detail.** `expandableDirection` always emits `.lc-direction-head` (a `<summary>` when expandable, a `<div>` when flat) wrapping the same number badge + title; only the `+` toggle is conditional. No more mis-aligned flat card.
- **"Open the full record" text removed** from Ambition and route cards — the whole card is the button; the hover lift is the affordance.
- **`seed_life_compass` management command.** `python manage.py seed_life_compass --user <name|email> [--reset]` rebuilds a full, realistic v2 dataset for one account (active "Demonstrable Competence" Season, Main Focus with three open Tasks locked into today's plan so hold-to-complete can be tested, four prior completed weeks, a Wake history that fills the chain and month bars). `--reset` clears that user's v2 rows first, in FK-safe order; legacy tables untouched. Replaces the ad-hoc shell seeding of the private account.

## Structure + input pass — 2026-08-31 (fifth)

Cache-buster `?v=20260831l`.

**Background**

- Illustration background is now the **heavily-faded "landfall at Athens"** seascape (Day) / night-sky bireme (Dusk), full-bleed and `fixed`. A **toggle in the header** (`data-bg-toggle`, image icon) flips `html[data-bg]` between `image` and `plain` (flat wash), persisted in `localStorage` — for A/B comparison.

**Hero**

- Fixed `height: 208px` again — **consistent across all four screens** — bigger than before, title clamped to 5 lines.
- The sub-line is now `★ NORTH STAR · week N of M · … days remaining` with a star-icon pill and **no Ambition name** (the North Star is the Season Outcome sentence; the underlying Ambition can still be reconsidered). Season kicker is "The Season".

**Today**

- The chain moved **under Today's Tasks** in a left `.lc-today-main` column; Focus Watch + Today's Wake are the right `.lc-today-side` column.
- Main Focus / Health Focus cards are **shorter** — the "Project destination / finish line" line and the automatic-completion guidance paragraph are gone; just title, progress bar, count.

**Season**

- The head is **three equal panels**: *This Season* (Main + Health Focus + a 4-number scoreboard) · *Months of consistency* · *Effort by Project*.
- Below, the **calendar is ~2/3 width** with *Required outcomes* / *Projects Advanced* stacked in the right 1/3.

**Plot a Project dialog — rebuilt**

- Kicker "Finite outcome" removed; title is just "Plot a Project".
- Fields reduced to **Name · Ambition (required) · Thesis · Tasks · State**. "Finish line", "Completion evidence" and "Season" are gone — a Project is a name, a thesis, a list of Tasks, tied to an Ambition.
- An **inline Tasks editor** (repeating rows + "Add a task") — `create_project` accepts `data.tasks: string[]` and bulk-creates `ProjectTask`s (server + demo reducer).
- A short explainer box: *Ambitions create Projects; Projects create Tasks; completed Tasks become Victories.* The Projects view carries the same line as a `.lc-flow-note`.

**Operating Bearings / Principles input**

- The single `Title | detail; detail` textarea is replaced by a **phrase + description row editor** (`.lc-pair-editor`) in the Bearings dialog, the Season dialog and the profile/Principles dialog. It parses from and serializes back to the existing `Phrase | detail` newline storage, so display and the flat/expandable cards are unchanged.

**Fixes**

- **"All Seasons" in the Projects filter now works** — the guard that reset an unknown season id was also clobbering the deliberate `"all"` choice.
- Flat direction cards (no detail) already share the expandable card's exact layout (from the previous pass); confirmed under the new editor.

## System pass toward the artifacts — 2026-09-01 (sixth)

Cache-buster `?v=20260901b`. Aligns the app to the "Design principles" above and the `3ae2ef10` artifact. All 30 tests pass.

- **Principles written and applied** (see top of this doc). The three the user stated on the "Proposed" mock — tasks are the page, terracotta only for crossings, chain as a measuring tape — are principles 1–3.
- **Type system.** IBM Plex Mono added as `--mono`. Every `.lc-kicker` / `.lc-label` is now mono, uppercase, `.16em`, with a rotated-square bronze bullet. The Focus Watch timer is mono, not serif.
- **Panel rails.** `.lc-panel` gets a 4 px coloured `border-left` via `--rail`; `.lc-rail-star|sea|navy|brass|olive` set the colour. `.lc-brackets` adds corner tick marks. Terracotta is pulled off the primary-nav, filter and map-nav active states (now navy) — reserved for crossings.
- **The chain is a measuring tape.** `renderChain` draws a horizontal ruler: a baseline, a tick per day, a terracotta `×` above each crossed day, a taller bronze tick at the week boundary, a `◆` at today, mono day labels beneath, an olive dot for health evidence. Header reads `N crossings in 14 days · longest run M`.
- **Focus Watch de-cluttered.** The triangle/sun/dashed-line SVG art is gone. The panel is now the mono kicker, a state pill, the big mono timer, one line of copy, one button ("Begin 50 minutes"). Answer to "will it always look trashy": it looks fine once it stops trying to be a picture.
- **Dawn / Dusk.** The `day` appearance is renamed `dawn` end to end (button, `applyAppearance`, `isSydneyDaylight`). No CSS breakage — the light palette lives on bare `:root`.
- **Today header.** The full-bleed image band on Today is replaced by a `.lc-northstar` panel (star-rail + corner brackets): a mono line of `date · week · days left`, `North Star · <Ambition>`, then the Season Outcome as a serif headline. Bands remain on Projects / Season / Map.
- **Add-a-Task is consistent.** The `window.prompt()` in the project-detail dialog is replaced by the same inline row + button used at creation. Both enforce **9 Tasks per Project** (client, demo reducer and server); the detail dialog shows `Tasks · n / 9` and hides the field at the cap.

## Redesign-parity pass — 2026-09-02 (seventh)

Cache-buster `?v=20260902b`. Replicates layout from the `3ae2ef10` artifact per the user's annotated screenshots. All 30 tests pass.

**Today**
- The `.lc-northstar` panel is reverted to the **image-band hero** (`.lc-band--today.lc-hero`): North Star headline on the left (roomy), two nested focus mini-cards on the right (`.lc-mini--main` terracotta rail with a dash-segment bar, `.lc-mini--health` olive rail with dot pips), and the `days remaining · Week x of y · ends …` line moved beneath them so the headline gets the space.
- The standalone Main/Health Focus panels are gone. The tasks panel is renamed **"Today's Work"** with a mono `Locked hh:mm · cannot change today` line and a `n / 3 · The day is earned` tally. **Health logging is folded into the bottom of that card** as `.lc-wh-row` (title · pips · count · inline log input) — deletes the old dead space.
- The right column is **Today's Wake, then Focus Watch snug beneath it**. The Watch regains a tasteful instrument: a dashed `Harbour → Landfall` course line with a small hull that advances with `--watch-progress` as the 50 minutes run. No scene, no clip-art.

**Projects**
- Selecting any single category pill (or "This week") switches the 4-column board to a **single full-width list** — `.lc-project-row`s stacked one after another with a section header, rail-coloured by state, showing thesis, a progress bar, and the Ambition / Season. "All" keeps the board.

**Season**
- The **calendar is pulled up directly under the band and made large** (its own full-width `.lc-rail-sea` panel; bigger day cells).
- Week-completion marks are redrawn as **lines through the cells**: an aegean line for a completed Main Focus week and an olive line for a completed Health Focus week, stacked (`.lc-cal-week.wk-main::before` / `.wk-health::after`, `z-index` above the day cells).
- **Month navigation**: `‹ ›` in the calendar header (next disabled at the current month, clamped to the Season start), and every **Months-of-consistency** row is now a button that opens that month. `seasonCalMonth` holds the shown month.
- Layout below is `.lc-season-head` (This Season / Months / Effort, unchanged) then `.lc-season-lower` (Required outcomes + Projects Advanced).

**Background**
- The illustration layer is zoomed out — `background-size: min(1700px, 118%) auto`, top-anchored, `no-repeat`, so the whole landfall scene shows and parchment continues below it rather than a tight `cover` crop.

## Consolidation pass — 2026-09-02 (eighth)

Cache-buster `?v=20260902e`. Tightens the previous pass against the user's screenshot annotations; density in one view is the priority. All 30 tests pass.

**Hero — consistent, packed**
- Every `.lc-band` is a fixed **224 px** now (Today / Projects / Season / Map identical).
- Today hero-side is reordered: a **voyage widget** (`.lc-voyage`) at the top — a serif `N` + `days remaining`, a dashed week-segment bar (`.on` = elapsed), `Week x of y · ends dd Mon` — then Main Focus + Health Focus mini-cards under it. The North Star headline shrank (`clamp(1.35rem … 2rem)`).
- The Focus Watch scene is the fuller **harbour → landfall** drawing: a sea band, a bronze lighthouse on the right, a hull that sails across as `--watch-progress` fills. Still pure CSS, no icons.
- The Projects band carries the flow line in mono caps: **AMBITIONS CREATE PROJECTS · PROJECTS CREATE TASKS · COMPLETED TASKS BECOME VICTORIES** (`.lc-band-flow`).

**Fewer micro-labels**
- Panel headings lost their redundant kicker: "Today's Work", "The chain", "Focus Watch", "Today's Wake" are just the `<h2>`; a small `.lc-sub` under the heading carries `Locked hh:mm` / `N days` where useful. Season sub-panels dropped their icons and eyebrow kickers too.

**Season — one plate + a sidebar**
- Layout is `.lc-season-top` (**big calendar** left ~2⁄3, a **narrow sidebar** right) then two `.lc-season-row`s (Months of consistency + Effort by Project; then Required outcomes + Required-Task progress).
- The sidebar holds **This Season** (Main/Health Focus + a 2×2 of Victories / Req. Tasks / Needle Days / Days left) and a re-added **"Where are we going"** panel — an honest distance-to-Victory: a headline of how many required Projects remain, the remaining Projects with their task counts, and a pace note (`tasks/day so far → ~N days needed vs. N remain → on track / behind`).
- Calendar viz cleaned: the `×` is **centred** in the day square; week-completion bars are a thin aegean (Main) / olive (Health) plate at the **bottom edge** of the week row, stacked, not through the cells. The grid is one tinted plate with 3 px gaps.

**Choose Today's Tasks — by Project**
- The picker is grouped by Project (`.lc-plan-group`): the **Main Focus Project first with its next open Task pre-checked**, then On Course Projects, then the rest. You pick within a Project rather than off a flat list.

**Background**
- Reverted to `cover` (fills the space); `center 30%`. The zoom-out experiment is dropped; the `data-bg` toggle stays.

## Victory + Thesis pass — 2026-09-02 (ninth)

Cache-buster `?v=20260902h`. All 30 tests pass.

**Today**
- The hero splits **two thirds North Star / one third the week**: `.lc-hero-main { flex: 2 }`, `.lc-hero-side { flex: 0 0 clamp(240px, 31%, 380px) }`. The headline is back up to `clamp(1.9rem … 3.1rem)`.
- The `.lc-voyage` rule moved **below** the two focus mini-cards, and is now the `24 DAYS REMAINING · [week dashes] · WEEK 5 OF 8 · ENDS 24 SEP` treatment from the reference screenshot: a serif numeral, a mono two-line label, a dashed week run, dates. Bands grew to **248 px** to hold it (all four still identical).
- "Today's Work" keeps only `locked 07:16` as a small mono sub next to the heading — the `cannot change today` and `cross one to earn the day` lines are gone (that behaviour is documented in the Thesis).
- **The Focus Watch is a drawn scene**: an inline SVG with sky, sea, a swell line, a stone **harbour** with bollards on the left and a bronze **lighthouse with a beam** at landfall on the right; a separate SVG **sailing boat** (hull, mast, mainsail, jib) sails between them with `--watch-progress` and bobs gently.

**The Thesis**
- A `The Thesis` button sits in the Map band (same treatment as `Plot a Project`), opening `#thesis-dialog`: the lede, the `Purpose → … → Wake` chain, and nine short definitions (Ambition, Season, Project, Main Focus, Health Focus, Today's Work, The chain, Focus Watch, The Wake) covering the rules that used to be scattered as inline hints.

**Season → Victory**
- Season gains a **tab strip** (`Season` | `Victory`, `seasonTab`).
- **Season tab**: big calendar (2⁄3) + a sidebar of *This Season* (focus + 2×2 scoreboard) and *Effort by Project*; below, *Required outcomes* + *Required-Task progress*.
- **Victory tab** replicates the `452989ab` artifact: a `Distance to Victory` headline, **What remains** (each open Project with its next Task, drift flagged), **Pace, plainly** + *Clearest next action*, **When this Season ends**, **Completed, with evidence**, **The Wake behind you** (the months bars, renamed) and **Operating Bearings**.
- Clicking a month bar from Victory jumps back to the Season tab with that month open.

**Calendar week lines**
- The overlapping bottom-edge bars are replaced by a **two-track week ledger** (`.lc-cal-wk`) drawn under every week: Main above, Health below, both always present as a faint hairline and filled aegean / olive when that week was earned. Stacked, never colliding, and legible as a scale even on empty weeks.

**Background**
- The `data-bg` toggle is removed. The illustration is always on: landfall in Dawn, night sky in Dusk.

## Symmetry pass — 2026-09-02 (tenth)

Cache-buster `?v=20260902o`. All 30 tests pass.

**The Focus Watch is a full-screen crossing again**
- The in-panel Watch card and its harbour/lighthouse drawing are gone. `#watch-dialog` is a modal over `star_compass.png`: `◇ FOCUSING ON`, the Task in serif, a bronze SVG ring that starts whole and is eaten away over the fifty minutes, the clock, and `Stop Focusing` — the old version's treatment.
- It opens only when a Watch is *started* (task **Watch** button, or **Focus Watch** in the Today's Work heading), never on re-render. While one runs the heading button reads **Watch underway** in bronze and re-opens it.

**Today**
- The hero mini-cards keep their dark plate only where the artwork demands it; the panel that replaced the Watch is a **month card** in the right rail: month name, `n of m days marked`, a compact month grid, then **Effort by Project**. Beneath it, **Today's Wake** — the reference layout.
- `calendarHtml` was split into `calendarGridHtml(ref, {compact})` + a header, so Today and Season draw the *same* grid at two scales.

**Health Focus — the seven-day strip**
- The single "log today" field is replaced by `.lc-hstrip`: the week Mon–Sun, one cell per day, future days disabled.
- **Frequency focuses** (`days`, `daily_threshold`, `every_scheduled_day` — "8,000 steps on five days") toggle on tap: the cell fills olive with a tick.
- **Accumulating focuses** (`weekly_total`, `single` — "run 30 km this week") open a small inline entry under the strip with Save / Clear / Cancel, and each cell shows its number.
- Past days are editable, so a missed or mistyped day can be corrected. `log_health` no longer refuses once the week is complete; it bounds entries to the committed week instead, and **un-completes** the Focus if a correction drops it back under target (server and demo reducer both).

**One dialog system**
- Every dialog now shares a shell: bronze top rule, kicker + serif title, hairline under the header, round close button, one padding scale.
- The Thesis uses the app's own card language — nine rail-coloured cards cycling aegean / olive / bronze, the `Purpose → … → Wake` chain in a bronze-railed strip.

**Map**
- Operating Bearings and Principles no longer auto-open their first card.
- The section header that triggers the edit dialog is now a real affordance: a full-width header rule with an **Edit** pill on the right, instead of a hover-only hint.

**Season**
- The stats no longer wrap under the calendar. `.lc-season-sidebar` is a strict single column holding *This Season*, *Effort by Project*, *Required outcomes* and *Required-Task progress*; the calendar is sticky beside them.
- Root cause of the earlier two-column wrap: stale `.lc-season-projects { grid-column: 2 }` / `.lc-advanced { grid-column: 2 }` rules from the old Season grid were still forcing an implicit second column. Removed, along with the orphaned `.lc-season-grid` / `.lc-season-focus-row` block.

**Calendar completion marks**
- Reworked again: each week row carries a **split rail down its left edge** — upper half Main Focus, lower half Health Focus — plus a matching hairline under that week's day cells. Stacked, always present as a faint scale, never crossing the `×` marks.

## Hero pass — 2026-09-02 (eleventh)

Cache-buster `?v=20260902q`. All 30 tests pass.

**One hero, four views**
- Today no longer has a bespoke `.lc-hero` treatment. Every band is now `.lc-band-body` (left two thirds: kicker, serif title, and a **selector row along the bottom**) plus `.lc-band-side` (right third: meta and actions). Today's outsized `clamp(1.9rem, 3.6vw, 3.1rem)` title drops to the shared `clamp(1.3rem, 2.35vw, 2rem)` and clamps at four lines, so it no longer overruns the band.
- The selectors moved onto the artwork: Project categories, Map sections, and the Season / Victory tabs are all `.lc-band-foot .lc-filter-row` pills — translucent navy, bronze when pressed.
- Right thirds: Today keeps Main Focus / Health Focus / voyage; Projects takes **Plot a Project** + the Season select + the Ambitions→Victories chain; Map takes **The Thesis** + the editable purpose line; Season carries `53 days left · week 5 of 12 · 3 required Projects still between you and Victory.`
- The Map nav switched from `aria-selected` to `aria-pressed`, matching every other selector in the app.
- Deleted: `.lc-hero-main`, `.lc-hero-side`, `.lc-hero-title`, `.lc-hero-bearings`, `.lc-band-flow`, `.lc-season-tabs`, `.lc-season-filter`, and the standalone `.lc-map-nav` pill rules — one selector system now serves all four.

**Removed**
- The **This week** Project category. It duplicated the Main Focus, which the Today hero already states.
- **Required-Task progress** from Season. *Required outcomes* already draws each Project's Task progress; the second bar chart said it twice.

**Map**
- The `Edit` pill is gone. The section title *is* the trigger — a heading rule with a `›` chevron that slides on hover, the same affordance as every other clickable heading.

**Dusk**
- The night-sky illustration was being buried under an 0.84–0.92 veil. Now 0.5–0.66 with the image anchored at `center 30%`, so the ship and constellations actually read.

## Symmetry & Upkeep pass — 2026-09-02 (twelfth)

Cache-buster `?v=20260902u`. All 30 tests pass.

**The selector row sits on the floor of every band**
- `.lc-band` children now stretch; `.lc-band-body` reserves 44px and `.lc-band-foot` is absolutely pinned to `bottom: 0`. Measured across all four views: the row's baseline is **19px off the band floor in every one**, regardless of whether the title runs one line or four.

**Today**
- The voyage strip (`74 days remaining · week 5 of 15 · ends 15 Nov`) leaves the hero and joins the **month card**, drawn above the grid in paper tones instead of on the artwork. `renderVoyage` became `voyageHtml(season)` so the panel can embed it.
- With the strip gone, Main Focus and Upkeep take the full right third.

**Map — three taglines of equal weight**
- The Thesis is no longer a button. It, the Purpose, and a new **Under way** line are three `.lc-band-line` cards at the same size: bronze mono kicker, one sentence beneath, hairline rail down the left.
- `renderPassage()` states the whole voyage in one line: *Since Feb 2026 · 2 Seasons crossed · Season 4 drafted for Nov 2026* — or *no next Season drafted* when the horizon is empty.

**Projects**
- The `Ambitions create Projects…` chain returns directly under the title where it belongs, as `.lc-band-flow`.
- The Season selector is a bronze-ringed pill with its own mono label and a drawn chevron, replacing the browser default.

**Season — one ledger**
- *This Season* and *Effort by Project* merged into `.lc-ledger`: the two commitments, a six-cell hairline grid (Victories, Req. Tasks, **Main weeks**, **Upkeep weeks**, Needle Days, **Tasks / week**), a consistency meter reading *"22% of the 30 days so far carry a crossing"*, then Effort by Project below a rule.
- The calendar stretches to meet the sidebar (`align-items: stretch`, `grid-auto-rows: minmax(52px, 1fr)`, hard ceiling `max-height: 860px`). Measured: calendar and sidebar both **825px**.

**Health Focus is now Upkeep**
- Renamed throughout the interface — mini card, strip, Season ledger, calendar legend, weekly record, dialog heading, Thesis, server messages. The data model keeps `health_focus` / `WeeklyHealthFocus`; only the language changed.
- **Logged on the day only.** `log_health` rejects any date but today. A closed day renders `.is-sealed` — dashed border, dimmed, `disabled` — a record rather than a control. Verified: 6 sealed, 1 live.
- **Same-day undo** stays: clearing today's value deletes the entry and its Wake event, and un-completes the week if that drops it under target. Server and demo reducer both.

## Calendar & Auto pass — 2026-09-02 (thirteenth)

Cache-buster `?v=20260902x`. All 30 tests pass.

**The North Star is bounded**
- `.lc-band-body` is capped at `flex: 0 1 60%` (57% of the band once padding is taken), so a long North Star can no longer run three quarters of the way across.
- The title clamps at **3 lines** (`-webkit-line-clamp: 3`), and the Season Outcome field is capped at **140 characters** with a live `.lc-counter` that turns terracotta at the limit.

**The calendar is ruled like a ledger**
- The side rail is gone. Weeks are now separated by a hairline (`.lc-cal-week + .lc-cal-week { border-top }`), and each week's verdict is drawn as **two rules along the floor of the row**: olive (Upkeep) at the very bottom, aegean (Main Focus) 3px above it. Both are solid at the week's ends and fade through the middle, so they read as a measured span rather than a bar.
- Needle crosses are **roughly doubled** — 1.7rem → 3.2rem in Season, 1.05rem → 1.6rem in the Today month card.

**Dusk was unreadable**
- Lightening the body veil last pass made the illustration visible but left panels floating: `--paper-strong` (#102f40) sat within a few percent of the veiled night sky, so cards had almost no edge.
- Fixed on three fronts: panel surfaces lifted (`--paper-strong: #16394d`, `--paper-soft: #1d465a`), the veil deepened a little (0.62/0.78), and every panel given a **lit top edge** — `inset 0 1px 0` in aegean plus a deeper drop shadow.
- The top of the page is now one plate: header and demo notice share a ground (`#07161f`) and a single aegean rule, instead of stacking three different darks. The current-view pill uses `--navy-soft` rather than cream.

**Auto was broken — it always resolved to Dusk**
- `solarUtcHour()` returns the hour **in UT**, but `isSydneyDaylight()` anchored both events to UTC midnight of the *Sydney* date. Sydney runs 10–11 hours ahead, so its sunrise falls on the **previous UTC day**: the computed sunrise landed *after* the computed sunset (e.g. 2 Sep: sunrise 20:13 UTC, sunset 07:37 UTC on the same UTC date), and `now >= sunrise && now < sunset` could never be true.
- New `sydneyOffsetMs()` derives the live offset (+10 AEST / +11 AEDT) from `Intl`, and both events are normalised into the 24 hours that actually make up that Sydney day.
- Verified against real Sydney times: 21 Jun dawn 07:00 / dusk 16:54, 21 Dec 05:42 / 20:06, 2 Sep 06:14 / 17:38, and the 4 Oct DST changeover.

## Second-pass adoption — 2026-09-02 (fourteenth)

Cache-buster `?v=20260902y`. All 30 tests pass. Built from screenshots of the Claude Design
*Today Redesign — second pass*; the project files themselves were never readable from this
machine (`DesignSync` needs a `/design-login` that a non-interactive session cannot run).

**Today**
- The tally is now a verdict: a large serif `1 / 3` with **the day is earned** beneath it in
  mono, terracotta once any Task is crossed. `locked 7:12 am · cannot change today` moved above
  the heading as a mono eyebrow.
- The work panel states its own rules in a footer: *Crossing any one Task earns the day.* /
  *Chosen from Projects · locked at dawn*.
- The Wake became a ledger: a time gutter, then a named event with its glyph
  (`Task crossed ×`, `Watch completed · 50 min`, `Upkeep logged ●`) and the source in mono caps.

**Season — three measures across the top**
- **Against Season N** — the crossing read against the one before it. Four measures
  (marked-day rate, Watches held, crossings a week, Victories), each drawn as a navy bar over a
  grey one with the percentage delta in the corner. Falls back to an honest note on a first Season.
- **Months of consistency** — one bronze bar per month the Season touches, with the marked-day
  count at the right.
- Effort by Project keeps the design's caution: *A strong chain can still leave a required
  Project untouched.*

**Map**
- **Record across every Season** — four figures (Seasons sailed, Victories, Days earned, longest
  run) over a column chart of marked-day rate per Season, the current one in terracotta.
  The longest run is computed across the whole record, not per Season.
- The Seasons tab is now **full-width rows** rather than cards: state and dates, the North Star,
  a marked-day-rate bar, and the Victory count — with a left rail keyed to state.

**Not adopted, deliberately**
- The design drops the hero image band on Projects, Season and Map in favour of a text header.
  Kept the bands — they were asked for explicitly and approved two passes ago.
- The design labels the light theme **Day**; ours stays **Dawn** by earlier instruction.
- The design splits each calendar week's underline left/right (main | upkeep). Ours stacks them,
  olive under aegean, as specified verbally.

## Tier 1 & 2 adoption — 2026-09-02 (fifteenth)

Cache-buster `?v=20260903b`. All 30 tests pass. Tier 3 and the remaining artifact ideas
moved to `life_compass/ROADMAP.md`.

**Tier 1 — one real view per object**
- **The selected Project opens beneath the board**, full width, instead of in a modal.
  `#project-detail-dialog` and `openProjectDetail()` are gone; `renderProjectDetail()` draws
  thesis on the left and Required Tasks on the right, each Task labelled *In the Wake*,
  *In today's Work* or *Available to choose*. Clicking the open card closes it again.
- **The Season calendar is the whole crossing**, month by month in one scroller
  (`.lc-cal-scroll`), each month captioned `n of m days marked`, days outside the Season
  greyed. Month-stepping (`seasonCalMonth`, `seasonCalendarRef`, `clampCalMonth`, the
  prev/next buttons) is retired. It opens on the current month of an active Season and the
  last month of a closed one.
- **Every Season renders in the Season view.** `openSeason(id)` is the single entry point,
  used by both the Map route cards and the Seasons rows; `renderSeasonDetail()` and its
  bespoke layout are gone. The band names the Season and its state, and offers *Back to the
  current Season*; the ledger swaps this week's commitments for the closing reflection and
  completion evidence when the Season is not the active one; `daysElapsed` counts a closed
  Season's own length rather than the days since it began.

**Tier 2**
- Coloured top edges on the four Project columns and on Ambition cards (`.lc-top-*`).
- Project cards answer *why is this here?* — `projectStanding()` returns **Main Focus this
  week**, **In today's Work**, **Advanced yesterday**, **Victory · 23 days ago**,
  **Returned from Season 2**, rather than repeating the column name.
- **Log today** sits on the hero Upkeep card. A frequency Upkeep toggles in place; an
  accumulating one scrolls to the strip and opens the value editor, because it needs a number.
- Map route cards carry the **marked-day rate** and a progress bar — the measure that
  compares across Seasons of different lengths, and the one the new panels already use.

**Seed data**
- Both the seed command and the anonymous demo now write a Wake for the two closed Seasons
  (Season 1 thinner than Season 2, so the record shows a practice that improved). Without it
  every cross-Season measure read zero. Demo now reports S1 49%, S2 64%, S3 32%.

## Sync pass — 2026-09-02 (sixteenth)

Cache-buster `?v=20260903h`. All 30 tests pass.

**Reverted: Record across every Season**
- Removed from the Map and moved to `ROADMAP.md` with the reasoning. It made Overview read
  as a dashboard rather than a chart of direction.
- Removing it exposed two CSS faults worth recording. A backwards string slice had
  **duplicated ~430 lines** of the stylesheet (1407 lines where 978 were intended), and
  `.lc-season-row` was being used for two unrelated things — the Victory tab's two-column
  rows and the Map's Season rows. The Victory usage is now `.lc-victory-row`.

**The calendar is navigable again**
- The **Months of consistency** bars are buttons: selecting one brings that month to the
  top of the Season calendar and marks it `▸ shown`.
- Month headings are **sticky** inside the scroller, so the month being read is always
  named; the last month can now reach the top (`padding-bottom: 60vh` on the final month).
- Two scrolling faults fixed: `scroll-behavior: smooth` on the container **never settles**
  in this environment (measured: `scrollTop` still 0 after 700ms), so the jump is explicit
  and instant; and after `.lc-cal-scroll` gained `position: relative`, `offsetTop` was being
  double-subtracted — the position is now measured from bounding rects, which holds whatever
  the offsetParent happens to be. All three months verified landing at the top exactly.
- Day cells reduced to `clamp(40px, 4.4vw, 54px)` and the needle × to 2.5rem, so a
  four-month crossing is readable without the cells looking empty.
- The scrollbar is styled rather than left to the platform.

**Things that were not in sync**
- **The three Season measures presented three different ways** — two mono `.lc-label`
  headings and one serif `h2`, one rail between them, three different heights. All three now
  use the same `head()` shape (serif `h2` + mono sub), carry a rail (navy / brass / sea) and
  are stretched to equal height, with the closing note pinned to the bottom of each.
- **Operating Bearings and Principles** were the last mono-only panel heads on the Map.
  Both now read kicker + serif `h2`, matching every other panel.
- **The comparison deltas were nonsense against a thin prior Season** — the live account
  showed `+1291%`. Percentages are now reported only within a sane range: past 3× it reads
  `×13.9`, a prior of zero reads `new`, and both-zero reads `—` rather than `+0%`.
- **Required outcomes** rows were a cramped mono line. Title and `1 / 4` now share a row,
  the bar sits under them, and the state reads beneath in mono — terracotta for a Victory.

## Season as two panes — 2026-09-09 (seventeenth)

Cache-buster `?v=20260909b`. All 317 tests pass.

**Correcting a drift.** The rule for this view was stated twice — *"the calendar should be
higher, but leave some space on the right and then have the view have some of the stats"* and
*"have calendar the same size but only have stats graphs to its right never below, otherwise
it gets confused"*. The fourteenth pass put three measure panels in a row **above** the
calendar, taken from the Claude Design second-pass screenshots. That reference has **no hero
band** on Season, so its stat row sits at the very top and the calendar follows immediately;
keeping our band and adding the row underneath made the calendar the third thing on the page
and cut it to 60% width. The two layouts do not compose.

**Now.** `.lc-season-top` is a two-pane workspace of fixed height
(`clamp(620px, calc(100vh - 148px), 1040px)`), both panes stretched to it and each scrolling
its own overflow:

- **Left, ~68%:** the Season calendar, full height, all months.
- **Right rail:** *This Season*, *Against the last Season*, *Months of consistency*,
  *Required outcomes* — compacted for the narrower column, scrolling as one column.

Nothing sits above the calendar or below it. `.lc-season-measures` is deleted.

**Also fixed:** `.lc-season-calendar .lc-cal-day { min-height: 0 }` and
`grid-auto-rows: minmax(52px, 1fr)` were left over from when the calendar stretched to meet a
short sidebar. With the grid no longer flexing, they collapsed day cells to ~26px and the
needle × overflowed them. Both removed; cells measure 54px again. A duplicate
`.lc-season-calendar .lc-cal-grid` rule was also removed.

## Victory, week marks, and wide-screen proportion — 2026-09-09 (eighteenth)

Cache-buster `?v=20260909f`. All 317 tests pass. Release deferred.

**Victory was broken by the seventeenth pass.** It reused `.lc-season-top`, which had just
been given a fixed height for the two-pane Season layout, so *What remains* was stretched to
802px and read as a mostly-empty box. It now has its own `.lc-victory-top` / `.lc-victory-side`,
sized to content.

**Victory, rebuilt while fixing it**
- The head states the distance once and carries the figures beside it: **Projects left**,
  **open Tasks**, **days left**, **Victories** — four serif numerals with hairline dividers.
- Each remaining Project reads as a standing rather than three stacked lines: title with
  `1 / 4` on the same line, a progress bar, then the next Task beneath. A drifting Project
  tints its whole row rather than only colouring its caption.

**One language for Main Focus and Upkeep completion**
- The week rules under the calendar were two 2px hairlines fading to 28% at the middle —
  at 90% browser zoom they fell below a device pixel and read as a smudge. Now **3px each,
  fading only to 62%**, rounded, with the week row given the room to carry them.
- The same colour pair is now stated wherever completion is counted: aegean for Main Focus,
  olive for Upkeep — the calendar rules, the legend swatches (widened to 18px), and the
  **Main weeks** / **Upkeep weeks** figures in the Season ledger, which now carry a matching
  dash before their label and the colour on the numeral.

**Proportion at wide viewports and zoomed-out**
- `.lc-band` was a fixed 248px. At 1680 CSS px — a 1512 display at 90% zoom — that is a
  6.6:1 letterbox with the title stranded in empty space. Now
  `clamp(248px, 30vh, 316px)`, so the proportion holds as the window grows and all four
  bands stay identical (measured 285px each at 1680×950).

**The calendar's opening position**
- It marked the current month but landed at `scrollTop: 0`. The scroller has no measured
  height until the pane's flex layout resolves, and a `scrollTop` set before then clamps to
  zero — two `requestAnimationFrame`s were not enough. It now positions on the next
  macrotask and retries once if it was still too early. `scrollCalendarTo` also prefers
  `offsetTop` (exact, needs no paint, and `.lc-cal-scroll` is the offsetParent) over rects.
  Verified: opens at 510px with September exactly at the top; month buttons still land exactly.

## Space, symmetry and the Project record — 2026-09-09 (nineteenth)

Cache-buster `?v=20260909j`. All 317 tests pass. Release still deferred.

**The bands give space back.** `clamp(198px, 23vh, 248px)` — 219px at 1680×950, down from 285 —
with the title at `clamp(1.2rem, 2vw, 1.72rem)` clamped to two lines.

**Every right third now speaks the same way.** Today had dark mini cards, Map had three
tagline plates, Projects had a bare button and a select, and Season had loose mono text on the
artwork. All four are now the same plate: hairline border, bronze left rule, mono kicker, one
value. Season's text became two plates (**Time remaining**, **Distance to Victory**); the
Projects season selector became a plate with the chevron drawn on it.

**The Season calendar is one month again**, with `‹ ›` stepping bounded to the Season's own
months and the marked count between them. The multi-month scroller, its sticky heads and
`scrollCalendarTo` are gone. The grid flexes to fill the pane, so a month always fits exactly
(66px cells at 614px). *Months of consistency* and the Victory *Wake* bars both step it.

**A new mark for Main Focus and Upkeep completion.** The stacked rules were the third attempt
and the third rejection. The reason they kept failing: a line spanning the full week reads as a
**table divider**, not a verdict — weight and colour could not fix a shape problem. It is now a
**stamp**: small labelled chips (`MAIN`, `UPKEEP`) in aegean and olive, tucked at the end of
the week they belong to. The legend swatches match the chip shape.

**Victory, tightened.** *"No probability score — the honest picture"* removed; it earned
nothing. `.lc-victory-top` rebalanced 1.6fr → 1.15fr so *What remains* stops sprawling. Each
remaining Project is now a `<details>` — it opens to list its Tasks, crossed and open, with
**Open in Projects →** carrying you to the full record. Operating Bearings is 233px, not the
full-height block it had become.

**Product logic that existed in one place and nowhere else**
- **A plotted Project is always an Idea.** The state selector is gone from the plot dialog;
  On Course and To Revisit are earned by a later, deliberate move. Enforced server-side too.
- **Evidence is back.** `evidence` and `finish_line` were on the model and serialized but had
  no write path and no display. New `save_project_details` action, and the detail panel now
  carries Thesis, Finish line and Evidence as editable fields — the Project's whole record in
  the one place it is read.
- **Tasks can say what completes them.** `ProjectTask.description` was accepted by
  `create_task` and never shown. Each Task in the detail panel is a `<details>` holding
  *"What this Task is, and what completes it"*, saved through a new `save_task_details` action.

## Vocabulary, Purpose, and the honest picture — 2026-09-09 (twentieth)

Cache-buster `?v=20260909l`. All 317 tests pass. Release still deferred.

**Upkeep is now Vitality.** Upkeep named a chore; the weekly health commitment serves the
**Vitality** Ambition, so it takes that name. Same word, same thing, and the collision is the
logic rather than a clash.

**Purpose is removed.** It was the only node in the hierarchy with no behaviour — nothing read
it, nothing was constrained by it, and Principles already carry the enduring rules. The chain
is now `Ambitions → North Star → Season Outcome → Projects → Tasks → Wake`. The Map band drops
to two plates and the profile dialog is simply **Principles**. `CompassProfile.purpose` stays
as a column so no text is destroyed; it is no longer read or written.

**Landfall replaces Finish line, and Evidence is staged.** The two fields asked the same
question — *"what makes it finished"* and *"what will show it was done"* — and the demo data
proved it (*"Publish a complete illustrated guide"* / *"Public URL"*). They are the same content
at two different times, so they are now separated by time: **Landfall** is set at plotting;
**Evidence** appears only once the Project is out of Idea, when it can actually be answered.
Neither old name was nautical; Landfall is.

**Explainers cut, or made conditional**
- Gone: the Bearings rule from the reading surface (it moved into the edit dialog, where it is
  actionable), the Principles caption, and *"Past · present · drafted future"* — the cards'
  own status kickers already say it.
- Kept but conditional: *"A strong chain can still leave a required Project untouched."* It is
  the most useful sentence in the app, so it now appears **only when it is true**, naming the
  Projects that have nothing.
- **Rule adopted: label or placeholder, never both saying the same thing.** The Task note had
  its own sentence twice over; the label is gone and the placeholder carries it.

**The hero controls**
- The season selector is plain gold type on the artwork — serif at 1.12rem over a bronze
  hairline with a drawn chevron. The nested plate-inside-a-pill is gone.
- **Plot a Project moved out of the band** onto the board, as a dashed bronze card at the head
  of the Ideas column. The action now sits where its result appears.
- **Under way** became a small gold instrument: one bar per Season at its marked-day rate, the
  current one lit and drafted ones hollow, read as *"2 crossed · since Feb 2026 · S4 drafted"*.

**Victory**
- The four unjudged figures became **one pace track**: a rule for the Season, a filled portion
  for time elapsed, a terracotta marker for work crossed. The gap between them is the verdict —
  *"5 points ahead of the clock"*. The raw figures survive as small type beneath, and the
  separate Pace paragraph is no longer carrying that job alone.
- Operating Bearings moved off its full-width block into a **50/50 row beside Completed**, and
  Completed rows now open like What remains — Tasks, dates, and through to the record.

**The met week is a ledger column** (roadmap option 2). An eighth `WEEK` column holds two
squares, aegean and olive, hollow when unmet. The reasoning and the remaining options are in
`ROADMAP.md` — a mark spanning the week reads as structure, a mark inside a day reads as a day
fact, and a column is the first shape that says *this is a fact about the week*.

**The chain is cut into weeks**, each carrying the same two squares, so weekly commitments can
be read on the tape. The calendar legend is now two labelled groups, **Days** and **Weeks**,
instead of one undifferentiated run.

## Gold on the image — 2026-09-09 (twenty-first)

Cache-buster `?v=20260909m`. All 317 tests pass. Release still deferred.

**The chain is one unbroken tape again.** Splitting it into two rows broke the thing the chain
is for — a continuous run. It is now a single 14-column grid: one row of days, with each week's
two commitment squares riding in a row above, spanning exactly the seven days they cover
(measured: two spans of 524px across a 1048px tape). The only break is a **hairline in the gap
between Sunday and Monday**, drawn from the first day of the second week.

**Nothing on the artwork is a box any more.** `.lc-band-line` had become a plate with a border,
a fill and a left rule — four of them stacked on Map and Season read as panels dropped on a
painting. They are now type only: a gold mono kicker and one line of value, with a text shadow
to hold them against the image. Measured: zero border, transparent background, zero padding.

**The season filter is a drawn menu, not a `<select>`.** The native control could not be made
to behave — the closed state clipped its own label mid-word and the open list was the operating
system's, complete with a blue highlight that belongs to no part of this app. It is now a gold
serif button over a bronze hairline, opening a parchment list with each Season's state in mono
at the right. `renderSeasonMenu()` / `bindSeasonMenu()`.

**Plot a Project is in both places** — a bronze-outlined `.lc-band-action` in the hero, and the
dashed card at the head of the Ideas column.

**The Under way chart is gone.** Five thin gold bars said less than the sentence they replaced,
and at hero scale they read as noise rather than an instrument. Back to one line of gold type:
*since Feb 2026 · 2 Seasons crossed · Season 4 drafted*.

## Victory in line — 2026-09-09 (twenty-second)

Cache-buster `?v=20260909n`. All 317 tests pass. Release still deferred.

**Victory is one grid of two equal columns.** It had been three different layouts stacked —
a 1.15fr/1fr row, an even row, then a full-width Wake — so nothing lined up and the Wake bars
dominated a page they only support. `.lc-victory-grid` is now `1fr 1fr` with six panels in
three rows: *What remains* | *Pace, plainly* · *Completed* | *Operating Bearings* ·
*The Wake behind you* | *When this Season ends*. Measured: every panel 811px, left column at
x=16 and right at x=839. `When this Season ends` moved down to partner the Wake, which is what
made three clean rows possible.

**The hero statement carries weight.** `clamp(1.45rem, 2.5vw, 2.15rem)` at weight **700** with
a deeper shadow — 34.4px at 1680 wide, up from 27.5px at 600.

**The season menu escapes the band.** `.lc-band` sets `overflow: hidden` to clip its artwork to
the rounded corner, which was also clipping the open list — only two of six options were
reachable. The list is now `position: fixed`, placed from the button's rect on open and
repositioned on scroll and resize. Verified: list bottom at 659px against a band bottom of
357px, all six options visible.

## Real weeks on the chain — 2026-09-09 (twenty-third)

Cache-buster `?v=20260909o`. All 317 tests pass. Release still deferred.

**The chain's divider now falls on a Monday.** It had been drawn at index 7 — seven days ago,
an arbitrary day that only lands on a Sunday-to-Monday seam one week in seven. The tape is now
grouped by real calendar weeks (`startOfWeek`), so the window's three uneven groups each span
only their own days and the hairline sits at every true seam. Verified for the 14 days to
9 Sep: dividers before **M31** and **M7**, both Mondays, with groups of 4, 7 and 3 days. Each
week's two commitment squares span its own group rather than a fixed seven columns.

**The week is prompted, not just left blank.** Both weekly commitments already reset on Monday
— the API scopes `WeeklyMainFocus` and `WeeklyHealthFocus` to `_week_start()`, so they come back
null and the hero cards fall to their placeholders. That was too quiet for the one decision the
week depends on. `renderWeekPrompt()` now puts a bronze-railed callout above Today's grid
whenever either is unset: *"A new week"* on a Monday, *"Week of 7 September"* after it, naming
which commitments are missing and offering only the buttons that are still needed. It
disappears the moment both are set.

## Pace, with the arithmetic — 2026-09-09 (twenty-fourth)

Cache-buster `?v=20260909q`. All 317 tests pass. Release still deferred.

**Victory's right column was mostly air.** *Pace, plainly* held one paragraph and a next
action against a 420px *What remains* — a 269px hole. It now carries the number the page was
missing: **can this Season land?**

- A **rate pair**: Tasks a week still needed (`openTasks / weeks remaining`) against Tasks a
  week held so far (`completedTasks / weeks elapsed`). The needed figure turns terracotta when
  the held rate cannot reach it, and a line says so plainly — *"the rate you are holding will
  not land this Season. Either the pace rises or a Project moves to To Revisit."*
- A **six-cell measure grid**: crossings a week, marked-day rate, Watches held, longest run,
  and Main / Vitality weeks kept, the last two carrying their aegean and olive marks so the
  page keeps using one language for the two commitments.

Pace grew 151px → **380px** against What remains at 420px, so the row reads as a pair.

**Each remaining Project names its Ambition**, in mono under the title — the context that says
why a Project is required at all.

## First issues after the 2.9.0 deploy — 2026-09-11 (twenty-fifth)

Cache-buster `?v=20260911a`. All 320 tests pass. Released as `2.9.1`.

**Ambitions can be deleted, and it is deliberately hard.** There was no way to remove one, so a
duplicate created by accident was permanent. New `delete_ambition` action. Three guards:

- It sits behind a closed **Delete this Ambition** disclosure at the foot of the Ambition dialog.
- The **exact name must be retyped** before the button enables — case-sensitive, checked again
  on the server.
- It is **refused while anything depends on the Ambition.** This matters more than it looks:
  `Season.ambition` is `PROTECT`, but `Project.ambition` is `SET_NULL`, so a bare delete would
  have silently orphaned every Project under it. An Ambition carrying Seasons or Projects says
  exactly what it carries and offers no input at all.

Three tests: the exact name is required; deletion is refused while Seasons or Projects depend
on it (and the Project is left attached); another user's Ambition cannot be reached.

**A Project's record reads as prose.** Once a Thesis and Landfall were written, the panel was a
column of small scrolling text boxes — a form, not a record. The record now opens in **read
mode**: each field as a paragraph under its label, an unwritten one showing its question in
muted italic. **Edit the record** swaps in the fields; **Cancel** discards. Text areas grow with
their content instead of scrolling (measured: 64px → 86px on added lines, `overflow: hidden`).
Written Task descriptions follow the same pattern, each with its own **Edit**.

**The plot dialog's placeholder** read *NEM Curtailment Note* — a real Project's name leaking in
as example text. It now reads *Name this Project*.

**Mobile** was reported clunky and is on `ROADMAP.md` for its own pass.

## A Main Focus that can actually be set — 2026-09-14 (twenty-sixth)

Cache-buster `?v=20260914a`. All 330 tests pass. Folded into `2.9.2`.

**The bug, live in production.** The Main Focus dialog's Project list was empty. Both the
dropdown and `set_main_focus` accept only an On Course Project **in the active Season**, but no
path through the v2 interface ever put a Project into a Season: the plot form drops
`season_id`, `set_project_state` never touched it, and beginning a Season attached nothing. Only
seeded or v1-imported Projects had one, which is why the demo always worked and a real account
never could.

**Fix — a Project joins the crossing under way at the moment it sets sail:**

- **Put On Course** while a Season is active → the Project joins that Season.
- **Begin a Season** → every Project already On Course without a Season joins it. Ideas stay
  unattached; they have not set sail.
- **Choose a Main Focus** → an On Course Project with no Season is adopted into the active one,
  so Projects sailed before this fix are selectable with no data repair. An Idea, a Project from
  a different Season, or no active Season at all are still refused, each with its own message.
- **An empty dropdown now explains itself** and disables *Set focus*: *No Season is under way…*
  or *No Project is On Course yet…*.

Demo reducers mirror all four. Five tests: On Course joins the active Season; beginning a Season
takes aboard sailing Projects but not Ideas; Main Focus adopts an unattached Project; Ideas and
other Seasons are refused; no active Season is refused. Checked in the demo with every On Course
Project stripped of its Season: all three listed, the chosen one adopted into the active Season,
the other two left alone; with no active Season the dialog shows the explanation and no list.

## Deliberately not done yet

- No legacy data has been deleted or automatically converted.
- No production deployment has been triggered.
- The local private account was populated directly in its database with three illustrative closed Seasons and one drafted future Season. No personal seed data is stored in repository code, and the generic anonymous demonstration remains completely separate.
- Task dependencies exist in the data model but do not yet have a visual dependency editor.
- Season closing, reflection editing and project carry-forward shipped in 2.10.0: a Season closes at its hard end (or when a projects-complete Season's Projects are all Victories), can be ended early with confirmation, takes a closing reflection, and keeps a `completion_evidence` snapshot; the next Season takes aboard unfinished On Course Projects. Moving unfinished Projects to To Revisit at close was deliberately not done.
- Calendar day-detail drawers and richer cross-month comparisons remain to be added.
- The project-detail “Add Task” flow is still a `window.prompt()`; it should become an inline field.
- To Revisit is still a manually selectable Project state; it should be populated only by the Season-close workflow.
- Old hero CSS (`lc-season-hero`, `lc-map-hero`, `lc-page-heading--today`, `lc-week-route`, `lc-bearing-*`, `lc-principle-*`, `lc-calendar-week-lines`, `lc-icn`, `lc-sprite`, `lc-focus-strip`, `lc-focus-cell`, `lc-stat-row`, `lc-stat`, `lc-today-column`, `lc-main-focus-panel`) is orphaned after the three passes and can be deleted.
- Day and Dusk still share one layout and type scale; only surface, palette and the Dusk starfield differ. A genuinely separate Dusk treatment (quieter density, celestial framing) is still open.
- `expandableDirection` only renders a `<details>` when the source line has a `|` detail; a plain one-line Principle or Bearing is a static card. Consistent only because the demo data always supplies detail.
- Ambition detail is richer but still has no "future Season ideas" section and no inline edit.
- The claude.ai "Model A" mockup (`life-compass-v5.html`) also carries a warmer palette (limestone/papyrus, Spectral + Hanken Grotesk), a bronze "measuring key" motif, and a `.today { outline: bronze }` current-item marker — not yet adopted here beyond the background direction.
- The hero is fixed at 248px; a North Star longer than ~3 lines at that size will overflow its box rather than shrink.
- `.lc-band` still uses its own per-screen artwork (`bireme_journey` / `landfall`) independent of the page background image.
- The project card's design rationale is described in chat but not yet written into this doc.
- The Upkeep **target** is still immutable once set — a mis-typed target ruins the week. Entries are now editable; the definition is not. Allowing the target to change until the first entry lands is the remaining fix.
- Upkeep history is still only visible for the current week; past weeks live in the Season record.
- The Victory tab's "Completed, with evidence" reads `project.evidence`, which is no longer collected by the Plot-a-Project dialog (that field was cut). Existing Projects keep theirs; new ones show "No evidence recorded."

## Next implementation pass

1. Behaviour fixes deferred from the design pass: inline Add-Task, remove manual `to_revisit`, default Projects to the active Season, align the North Star/Season-Outcome wording everywhere.
2. Add designed edit flows for existing Ambitions, Seasons, Projects and Tasks.
3. Add the formal Season closing ceremony and immutable closing snapshots — including automatic move of unfinished Projects to To Revisit.
4. Add calendar month navigation and day-detail drawers.
5. Perform production configuration/privacy review, then deploy the additive migrations and new assets.
