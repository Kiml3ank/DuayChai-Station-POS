# Owner area: home screen with app-icon grid (DuayChai style)

**Why:** the owner should find sections faster and the area should feel like a shop-management app, inspired by a Chinese POS "icon launcher" screenshot, but in DuayChai's own look (warm off-white, charcoal, black-and-white logo, Noto Sans Lao, pill buttons).

**Goals**
- Owner area opens on a home screen: logo + today's date, a strip with today's sales / bills / profit, then a 3 × 2 grid of large tiles (2 × 3 on phone).
- Each tile: rounded-square icon (~64px) in a muted tint (coffee brown, sage, clay, slate blue, sand, charcoal) with white line icon and its Lao name below. Some tiles carry a small live number (orders: today's bill count; expenses: this month's total).
- Tapping a tile opens that section full width; a "← ໜ້າຫຼັກ" pill at top left goes back home. The sidebar is removed.
- Leaving menu/staff/settings with unsaved changes keeps the existing "press again to leave without saving" guard (both for home and for back-to-sales).

**Non-goals:** no changes to what each section does; no new sections; no server changes.

**Anti-goals:** bright rainbow colours that clash with the logo; losing unsaved settings silently.

**Approaches considered**
1. Home grid replacing the sidebar (picked: matches the picture, simplest to use on iPad).
2. Keep the sidebar and add a home grid page: two ways to navigate, more clutter.
3. Restyle the sidebar icons only: doesn't give the launcher feel the owner liked.

**Left to the builder:** exact tint hex values (keep contrast ≥ 4.5:1 for white icons where used as meaning), the home strip's data source (reuse the report's today numbers), tile press animation.
