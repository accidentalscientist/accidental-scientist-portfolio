# LifeCompass — roadmap

Ideas accepted but not yet built. Ordered by the pass that proposed them.
Implemented work is recorded in `V2_DESIGN.md`, not here.

## Next up

### A way back to the rest of the site
LifeCompass renders standalone, and the brand mark in the top left links to LifeCompass's own
home (`life_compass:home`), so there is no route back to the portfolio's Projects page short of
editing the URL. Signing out is the only built-in exit, because `logout` redirects to
`/projects/`. Wanted: an unobtrusive way out, such as a small *Accidental Scientist* back link
beside the brand, or the brand linking to `/projects/` with LifeCompass's own home kept on the
nav. It is wayfinding, so it stays out of the hero.

### Dusk artwork: experiment
The Dusk ground is `bireme_following_nightsky.png` under a navy veil
(`rgba(6,18,27,.62)` to `rgba(5,15,24,.78)`), and the hero bands reuse the same image. It works,
but reads murky. Try these side by side: a lighter veil with a stronger panel edge; a moonlit
variant of the landfall image, so Dawn and Dusk share one composition; a gradient-only night
ground with the illustration kept to the bands; a different crop per band. Judge each at 90%
zoom and on a phone.

### Reordering Tasks, and sequential Tasks
`ProjectTask.sort_order` exists and Task ordering already uses it, but nothing lets you change
it. Two ideas to explore:

- **Reorder**: drag, or up and down controls, in the Project detail panel's Required Tasks list,
  saved to `sort_order`.
- **Sequential Tasks**: mark a Project's Tasks as a sequence, so only the next open Task can be
  chosen for Today's Work and the later ones read as locked. The schema has a head start:
  `TaskDependency` (a Task and its prerequisite, with unique and not-its-own-dependency
  constraints) exists but has never been written. A simple sequence is each Task depending on
  the one before; decide whether a per-Project *sequential* switch is clearer than exposing
  dependencies directly.

Open questions: does a sequence block *crossing* a later Task, or only *choosing* it for the
day? And when the only available Task is a hard one, what happens to the chain?

### Iconography: a drawn set, not Bootstrap Icons
The interface currently borrows Bootstrap Icons for the primary nav (`bi-compass`,
`bi-brightness-alt-high`, `bi-bullseye`, `bi-award`, `bi-map`) and a check glyph. They are
generic UI icons in an interface that otherwise refuses generic UI — every other mark on the
page is drawn from the product's own language: the needle cross, the week squares, the chain
tape, the rotated-square kicker bullet.

Wanted: one drawn set in the app's own hand — compass rose, ship, anchor, sextant, wheel, seal,
flag, chain, log — replacing every Bootstrap glyph, at a single stroke weight, inline as SVG
`<symbol>`s so they take `currentColor` and need no third-party stylesheet. Removing the
jsDelivr link would also drop one external request from every page load.

**Research first (added 2026-09-13).** Before drawing anything, survey what reads well at nav
size: a custom single-stroke set, an open line set restyled to the palette (Phosphor, Lucide,
Tabler), or engraved-style marks that match the bireme artwork. Compare candidates at 16px and
24px, in Dawn and Dusk, and at 90% zoom before committing to one.

### Mobile layout
Reported clunky on a phone after the 2.9.0 deploy. The interface was designed and reviewed at
desktop widths (1440–1680 CSS px); the hero bands, the two-pane Season workspace, the Victory
grid and the Project detail panel collapse to single columns by media query but were never
reviewed at that size. Needs a dedicated pass at 375–430px: band height and title size, the
chain's fourteen columns, the calendar's eighth WEEK column, touch targets for hold-to-cross,
and the fixed-position season menu.

**Reported again 2026-09-13: lots of overlap, and it looks hasty.** Test on a real phone, not
only an emulated viewport, and list every overlap view by view. Fix by reflowing rather than
shrinking type: the band's right third stacked under the title, a horizontally scrolling chain,
a collapsible calendar, and panels that stop sharing rows.

## Open: how to draw a met week

Four attempts so far. The current one is **option 2** — a `WEEK` ledger column at the end of
each row holding two squares, aegean for Main Focus and olive for Vitality, hollow when unmet.
Rejected before it: two bars on the day cells' bottom edge (collided with the marks), a split
rail down the left of the row, two stacked rules under the row (read as a table divider), and
labelled chips at the row's end.

What is actually hard: a mark that spans the week reads as **structure**, and a mark inside a
day reads as a **day fact**. The column is the first shape that says "this is a fact about the
week" — if it still fails, the remaining ideas are:

3. A bar **above** the week rather than below, so it reads as a header rather than a divider.
4. Two dots in the Sunday cell's corner.
5. The week number in a left gutter, underlined in the two colours.
6. Shown only on hover or when a week is selected — no permanent mark at all.
7. Weeks as rows in a separate small ledger beside the calendar, not on it.

## Reverted — needs a different treatment

### 0. Record across every Season (Map)
Built and pulled the same day: four figures (Seasons sailed, Victories, Days earned,
longest run) over a column chart of marked-day rate per Season.

**Why it came out:** it unbalanced the Map. Overview is already a route of five Season
cards plus Bearings and Principles; a fourth block of statistics made the page read as a
dashboard rather than a chart of direction. The figures themselves are worth keeping —
they need somewhere that is about the record rather than the route. Candidates: a fourth
Map tab, or the head of the Seasons tab.

## Tier 3 — from the *Today Redesign — second pass* review (2026-09-02)

Accepted in principle, deferred after Tier 1 and 2 shipped.

### 1. Season header stat row
Put `1 VICTORIES · 3/8 REQ. TASKS · 21 DAYS EARNED · 21 DAYS LEFT` inline in the Season
header as four figures, the way the design does.

**Open question:** we currently say it as a sentence in the band's right third
(*"3 required Projects still between you and Victory"*), which carries a verdict the
figures do not. Take the figures only if we can keep the verdict somewhere.

### 2. Calendar day-cell anatomy
Three corners, no collision: day number top-left, `×` top-right, Upkeep `●` bottom-left.
We centre the `×` and tuck Upkeep top-right, which is why the `×` had to grow to 3.2rem
to read clearly. Fixing the anatomy would let it shrink again.

### 3. Two-line calendar legend
Split *what a day means* from *what a week means*:

```
× PROJECT TASK · ● UPKEEP
▬ WEEK MAIN FOCUS MET · ▬ UPKEEP MET
```

Partly done — the legend now wraps at `.lc-lg-break`. Remaining work is the visual
separation between the two lines.

### 4. Vitality as a distinct Ambition
Give the health Ambition its own treatment: olive rail, `RUNS BESIDE EVERY SEASON`
kicker, footer `EVERY SEASON · CONDITION · UPKEEP`. It renders the thesis as a card —
health supports the crossing without competing to be the North Star. Needs no new data.

## Carried from the `3ae2ef10` artifact review (2026-09-02)

### 5. The wax seal for hold-to-cross
Replace the plain hold-to-complete circle with a stamped seal that presses closed
(`--seal-face` terracotta). The most characterful control in that design, and it maps
onto a gesture we already have.

### 6. Section glyphs
A small drawn glyph per panel head — rose, wheel, ship, anchor, sextant, seal, flag,
chain, log. We use Bootstrap Icons in the nav only.

### 7. Two-tone panel fill
`linear-gradient(180deg, var(--card), var(--card-2))` on every panel, so large panels
stop reading as flat slabs. Try the Season ledger first.

### 8. A second rule weight
Introduce `--line-soft` for rules *within* a panel, lighter than the panel border.
One weight for both is why dense panels like Required outcomes read busy.

## Known gaps

- A Project cannot be moved to a different Ambition, so an Ambition that carries Projects can never be deleted, including an accidental duplicate that already had a Project plotted under it.
- The Upkeep **target** is immutable once set — a mis-typed target ruins the week.
  Allow edits until the first entry lands.
- Upkeep history is visible only for the current week.
- Closed Seasons in the demo data have no `main_focus_history`, so route cards read
  `0/0 Main` for them.
- Everything should be clickable through to its own view. Projects and Seasons now are;
  Ambitions still open a dialog.
