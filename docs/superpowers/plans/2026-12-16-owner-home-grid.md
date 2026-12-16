# Owner Home Grid Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the owner-area sidebar with a home screen (logo, date, today strip, 3 × 2 tile grid) that opens each section full width, with a "← ໜ້າຫຼັກ" pill back.

**Architecture:** Front-end only. `index.html` gets a new `#tab-home` panel and loses the `<aside>`; `js/app.js` gets a `home` entry in `PAGES` and a `renderHome()`; `css/app.css` replaces the `.admin-side/.admin-nav` rules with `.home-*` / `.tile*` rules.

**Tech Stack:** Vanilla JS, plain CSS, Node `node:test` server tests (unchanged), visual check in Chrome at iPad (1180×820) and phone (390×844) sizes.

**Spec:** `docs/superpowers/specs/2026-12-16-owner-home-grid-design.md`

## Global Constraints

- DuayChai palette only: existing `--app --card --sunk --line --ink --muted --dark`; tile tints: coffee `#7a5a43`, sage `#5f7a64`, clay `#a0614a`, slate `#4f6478`, sand `#9a8457`, charcoal `#3a3a3a` (white icon on each passes 4.5:1).
- Font Noto Sans Lao (`var(--lao)`); radii from `--r`; pill buttons as `.pill-btn`.
- All labels in Lao, unchanged section names: ພາບລວມ, ອໍເດີ, ເມນູ ແລະ ລາຄາ, ພະນັກງານ, ລາຍຈ່າຍ, ຕັ້ງຄ່າ.
- Bump `css/app.css?v=43` → `v=44` and `js/app.js?v=35` → `v=36` in `index.html`, and `VERSION = 'dcs-v52'` → `'dcs-v53'` in `sw.js`, so iPads pick up the change.
- No server changes.

## Review Focus

- Unsaved menu/staff/settings changes, then "ໜ້າຫຼັກ": first tap warns with the existing toast, second tap leaves and drops the draft (same as back-to-sales).
- Offline / server down: the home strip shows "—" instead of hanging or throwing; tiles still work.
- Opening the owner area again returns to home, not the last section.
- Phone (≤ 600px): grid is 2 columns, nothing scrolls sideways.
- Keyboard / VoiceOver: tiles are `<button>`s with the Lao name as their text; badge numbers have an aria-label.

---

### Task 1: Home panel markup and tile styles

**Files:**
- Modify: `index.html` (lines 195–212 owner area)
- Modify: `css/app.css` (lines 275–287 and 611–619)

**Interfaces:**
- Produces: `#tab-home` panel containing `#home-date`, `#home-strip`, `#home-grid`; each tile `<button class="tile" data-tab="report|orders|menu|staff|expenses|settings">` with `<span class="tile-ic t-coffee|t-sage|…">svg</span><span class="tile-name">…</span><span class="tile-badge" data-badge="orders|expenses"></span>`; `#admin-home` pill button in `.admin-head`, plus existing `#admin-back` moved into the home panel header.

- [ ] **Step 1:** Remove the `<aside class="admin-side">`; keep the six SVG paths and reuse them inside the tiles (order: report/coffee, orders/clay, menu/sage, staff/slate, expenses/sand, settings/charcoal).
- [ ] **Step 2:** Add `#tab-home` as the first `.admin-panel` (logo `assets/logo.png` ~120px, `#home-date`, `#home-strip` with three stat cells, `#home-grid`); `#admin-back` ("ກັບໄປໜ້າຂາຍ") goes top right of the home header.
- [ ] **Step 3:** Add `<button class="pill-btn plain" id="admin-home">← ໜ້າຫຼັກ</button>` before the title in `.admin-head`.
- [ ] **Step 4:** CSS: `.admin` becomes a single column centred `max-width:1080px`; `.home-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:18px}`; `.tile` is a `--card` card with centred 64px `.tile-ic` (radius 18px, white stroke icon 30px), name below, `:active{transform:scale(.97)}`; `.tile-badge` small muted text under the name. At `max-width:600px` grid becomes 2 columns. Delete the now-unused `.admin-side/.admin-nav/.admin-logo` rules.
- [ ] **Step 5:** Run `npm test` → 14 pass (the "serves the web app" test still loads `index.html`).
- [ ] **Step 6:** Commit `index.html css/app.css` "Owner area: home screen markup and tile styles".

### Task 2: Navigation, unsaved guard, home strip numbers

**Files:**
- Modify: `js/app.js` (lines 849–886)

**Interfaces:**
- Consumes: Task 1 ids; existing `loadSales(from,to) → {sales, live}`, `summarize(sales)`, `loadExpenses(from,to) → [{amount}]`, `kip(n)`, `dayKey()`.
- Produces: `PAGES.home = { title: 'ຈັດການຮ້ານ', sub: '' }`; `renderHome(): Promise<void>`; `leaveSection(go: () => void)` shared by `#admin-home` and `#admin-back`.

- [ ] **Step 1:** Add `home` to `PAGES` and `'home'` to the panel list in `setTab`; `#admin-home` and `.admin-head` are hidden when `t === 'home'` (home panel has its own header).
- [ ] **Step 2:** `openAdmin()` always calls `setTab('home')`.
- [ ] **Step 3:** Tile clicks: `$$('#home-grid .tile')` → `setTab(tile.dataset.tab)`; remove the `#admin-nav` listeners.
- [ ] **Step 4:** `leaveSection(go)`: if `dirty && !leaveArmed` → arm + existing toast and return; else `sd = null; dirty = false; leaveArmed = false; syncSaveBar(); go()`. `#admin-home` → `leaveSection(() => setTab('home'))`; `#admin-back` → `leaveSection(openPos)`.
- [ ] **Step 5:** `renderHome()`: date text in Lao (`toLocaleDateString('lo-LA', {weekday:'long', day:'numeric', month:'long'})`); load today's sales and month expenses in parallel, each `.catch(() => null)`; strip shows ຍອດຂາຍມື້ນີ້ `kip(total)`, ບິນ `sales.length`, ກຳໄລມື້ນີ້ `kip(total − vat − todayExpenses)`; badges: orders "N ບິນ", expenses `kip(monthTotal)` with `aria-label`. On failure show "—". Guard with a sequence counter like `repSeq`.
- [ ] **Step 6:** `npm test` → 14 pass.
- [ ] **Step 7:** Commit `js/app.js` "Owner area: home grid navigation and today numbers".

### Task 3: Cache bump and check in the browser

**Files:**
- Modify: `index.html` (asset `?v=`), `sw.js` (cache name)

- [ ] **Step 1:** Bump versions per Global Constraints.
- [ ] **Step 2:** `npm start`, log in as owner (PIN 123456 on a fresh DB), and in Chrome at 1180×820 and 390×844 check every Review Focus line plus: each tile opens the right section; "ກັບໄປໜ້າຂາຍ" returns to sales.
- [ ] **Step 3:** `npm test` → 14 pass; commit `index.html sw.js` "Owner home grid: bump cache".
