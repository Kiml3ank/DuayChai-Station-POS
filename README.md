# DuayChai Station POS

A staff ordering app for **DuayChai Station**, a coffee shop in Laos, built for a tablet (1180 × 820, landscape) and a phone (390 × 844).

**Web app:** https://kiml3ank.github.io/DuayChai-Station-POS/ (first start: every staff member has **PIN 123456**; the owner changes them in **ຈັດການ → ຕັ້ງຄ່າ**)

- **Language:** Lao
- **Currency:** kip (₭), with 10% VAT included in the prices
- **Payments:** cash, card, LaoQR

## Flow

1. **Log in:** pick your name and enter a 6-digit PIN (checked after the last digit). The app asks for the PIN every time it opens, and again after it has been in the background for a while (owner sets: straight away / 1 / 5 minutes); the order in progress is kept.
2. **Menu:** categories (with icons) on the left on a tablet, along the top on a phone. Search, photo cards (default Unsplash photos, replaceable by the owner), and a badge with how many are already in the order.
3. **Customize a drink:** temperature, size, sweetness, milk and any option groups the owner adds (e.g. toppings), extra shots and a note; the price updates live.
4. **Current order:** dine-in (table) or takeaway (name), + / − / remove, clear. Total includes 10% VAT.
5. **Checkout, cash:** quick amounts and a keypad; shows what is still owed, then the change.
6. **Checkout, LaoQR:** (1) the customer pays the shop's LaoQR; (2) staff photograph the customer's transfer slip. The app reads the slip's QR from the photo (BCEL One "One proof", Indochina Bank and other Lao bank slips) and **a slip can be used on one bill only**: a reused slip is blocked, across all iPads. The slip photo is kept with the bill for the owner. Card: confirm when the terminal approves.
7. **Payment complete:** the bill is shown on screen and can be printed. Bills are numbered by day: **03122026-1, 03122026-2, …** (the count restarts every day).

## Install on the iPad

1. Open the web app link in **Safari** on the iPad.
2. Tap **Share** → **Add to Home Screen** → **Add**. The DuayChai POS icon appears on the home screen and opens full screen, like an app.
3. Open it once while online; after that it also works without internet.
4. Log in as the owner (ພອຍ, PIN 123456), open **ຈັດການ → ຕັ້ງຄ່າ**, and set: each person's own PIN, the real menu and prices, shop address/phone for the receipt, receipt paper size, and the shop's LaoQR image. Tap **ບັນທຶກການຕັ້ງຄ່າ**.

Use the home-screen app, not a Safari tab: data saved by the home-screen app is kept by iOS, and it is separate from Safari's.

## Owner area (ຈັດການ, owner only)

Staff do not see the ຈັດການ button. The owner gets a sidebar with:

- **ພາບລວມ (Dashboard):** sales for today / 7 days / this month or any dates, with the change against the previous period (today is compared with yesterday up to the same time); bills, average bill, expenses and profit; sales by hour or by day; payment mix; best-selling drinks; sales per staff member; how profit is worked out (sales − VAT − expenses). Print it on the receipt printer or download CSV for Excel.
- **ອໍເດີ (Orders):** every bill of a day: reprint or void.
- **ເມນູ ແລະ ລາຄາ (Menu):** drinks by category, prices, options, sold-out switch, option prices.
- **ພະນັກງານ (Staff):** names, PINs, owner / staff role.
- **ລາຍຈ່າຍ (Expenses):** record costs (ingredients, cups, salaries, rent, utilities, other); monthly total by category.
- **ຕັ້ງຄ່າ (Settings):** shop and receipt, LaoQR image, backup.

Five wrong PINs in a row lock the keypad for 30 seconds, and longer each time after that. Offline, staff who have logged in on that iPad before can still log in; the owner always needs internet.

LaoQR bills in **ອໍເດີ** are tagged ✓ slip / check slip / reused slip, with the slip reference and photo. The owner can also rename, add and delete categories, add option choices and whole option groups, and set a photo for each drink.

## Receipts

Receipts print through the iPad print dialog (AirPrint), on 58 mm, 80 mm or A4 paper. Use an AirPrint receipt printer (for example Epson TM-m30III or Star mC-Print3 with AirPrint), or any AirPrint printer. Turn on **auto print** in Settings to print after every payment.

## Where the data lives

- **With the server (recommended):** run [`server/`](server/README.md) on Railway or a VPS (Node.js + SQLite, setup guides included) and open the app from its address. Everything is stored in the cloud database; the iPad only queues bills while offline and sends them when the internet is back. The header shows the connection: ● connected, ○ offline, ⟳ sending.
- **Without a server** (e.g. GitHub Pages): everything stays on that one iPad. Back up every week in Settings → **ດາວໂຫຼດໄຟລ໌ສຳຮອງ**.

## Tech

Plain HTML, CSS and JavaScript, with no build step. It installs as a PWA (add to home screen); `sw.js` caches the app so it opens offline, and the app checks for a newer version and reloads itself at a safe moment (the version shows on the login screen). Slip QR codes are read in the browser with [jsQR](https://github.com/cozmo/jsQR) (Apache-2.0, bundled in `js/vendor/`). Sales are kept in IndexedDB; settings, the signed-in staff member, today's bill count, the LaoQR image and menu photos in local storage.

| File | What's in it |
|---|---|
| `js/data.js` | Starting menu, categories, staff + PINs, option prices, VAT (after the owner saves Settings, the saved copy is used) |
| `sw.js` | Offline cache. Bump `VERSION` after changing any file so iPads update |
| `js/app.js` | Screens and logic |
| `assets/menu/` | Default drink photos (Unsplash, see `CREDITS.md`) |
| `server/` | Optional cloud server: Node.js + SQLite, API, tests, VPS guide |
| `css/app.css` | Tablet and phone layouts |
| `docs/DuayChai-Station-POS-app-guide.pdf` | The original app guide this version was rebuilt from |

The tea and special drinks beyond ຊານົມ are sample items. Replace them with the shop's real menu in Settings (or in `js/data.js` before installing).

## Run locally

```bash
python -m http.server 8000
# open http://localhost:8000
```

## Author

Created by **Phisith THIPPHAVONG** · +856 20 9830 8033 · kimbank258@gmail.com
