# DuayChai Station POS

A staff ordering app for **DuayChai Station**, a coffee shop in Laos, built for a tablet (1180 × 820, landscape) and a phone (390 × 844).

**Web app:** https://kiml3ank.github.io/DuayChai-Station-POS/ (first start: every staff member has **PIN 1234**; the owner changes them in **ຈັດການ → ຕັ້ງຄ່າ**)

- **Language:** Lao
- **Currency:** kip (₭), with 10% VAT included in the prices
- **Payments:** cash, card, LaoQR

## Flow

1. **Log in:** pick your name and enter a 4-digit PIN. The PIN is checked automatically after the 4th digit; a wrong PIN clears the dots and shows a red message.
2. **Menu:** on a tablet the categories sit in the left sidebar and the order stays open on the right. On a phone the categories scroll along the top and the order opens from the bar at the bottom. Search filters drinks by name. Each card shows its photo, its price and how many are already in the order. Drop a photo onto a card, or use **browse files**, to set the menu picture (saved on that device).
3. **Customize a drink:** set temperature, size, sweetness and milk; the extra cost is shown on each option. Add up to 3 extra shots at +₭8,000 each, and a note for special requests. The price updates as the options change. Tap a line in the order to reopen it and **Update**.
4. **Current order:** choose dine-in (table number) or takeaway (customer name). Use + and − on each line, **Remove** a line, or **Clear** the whole order. The total includes 10% VAT; **Charge** opens checkout.
5. **Checkout, cash:** quick-amount buttons (exact, next ₭10,000, next ₭100,000) and a keypad. The change is calculated live, and **Confirm** unlocks once enough cash is entered.
6. **Checkout, card or LaoQR:** staff confirm once the card terminal approves, or once they see the customer's transfer slip. The QR shown is a demo pattern, not a real payment code. **Back** returns to the order without losing it.
7. **Payment complete:** shows the amount paid, the order number, the method and the change. **New order** clears everything and moves to the next order number; staff stay signed in.

## Install on the iPad

1. Open the web app link in **Safari** on the iPad.
2. Tap **Share** → **Add to Home Screen** → **Add**. The DuayChai POS icon appears on the home screen and opens full screen, like an app.
3. Open it once while online; after that it also works without internet.
4. Log in as the owner (ພອຍ, PIN 1234), open **ຈັດການ → ຕັ້ງຄ່າ**, and set: each person's own PIN, the real menu and prices, shop address/phone for the receipt, receipt paper size, and the shop's LaoQR image. Tap **ບັນທຶກການຕັ້ງຄ່າ**.

Use the home-screen app, not a Safari tab: data saved by the home-screen app is kept by iOS, and it is separate from Safari's.

## Owner area (ຈັດການ, owner only)

Staff do not see the ຈັດການ button. The owner gets a sidebar with:

- **ພາບລວມ (Dashboard):** sales for today / 7 days / this month or any dates, with the change against the previous period (today is compared with yesterday up to the same time); bills, average bill, expenses and profit; sales by hour or by day; payment mix; best-selling drinks; sales per staff member; how profit is worked out (sales − VAT − expenses). Print it on the receipt printer or download CSV for Excel.
- **ອໍເດີ (Orders):** every bill of a day: reprint or void.
- **ເມນູ ແລະ ລາຄາ (Menu):** drinks by category, prices, options, sold-out switch, option prices.
- **ພະນັກງານ (Staff):** names, PINs, owner / staff role.
- **ລາຍຈ່າຍ (Expenses):** record costs (ingredients, cups, salaries, rent, utilities, other); monthly total by category.
- **ຕັ້ງຄ່າ (Settings):** shop and receipt, LaoQR image, backup.

Five wrong PINs in a row lock the keypad for 30 seconds.

## Receipts

Receipts print through the iPad print dialog (AirPrint), on 58 mm, 80 mm or A4 paper. Use an AirPrint receipt printer (for example Epson TM-m30III or Star mC-Print3 with AirPrint), or any AirPrint printer. Turn on **auto print** in Settings to print after every payment.

## Where the data lives

- **With the server (recommended):** run [`server/`](server/README.md) on a VPS (Node.js + SQLite, setup guide included) and open the app from its address. Everything is stored in the cloud database; the iPad only queues bills while offline and sends them when the internet is back. The header shows the connection: ● connected, ○ offline, ⟳ sending.
- **Without a server** (e.g. GitHub Pages): everything stays on that one iPad. Back up every week in Settings → **ດາວໂຫຼດໄຟລ໌ສຳຮອງ**.

## Tech

Plain HTML, CSS and JavaScript, with no build step and no server. It installs as a PWA (add to home screen); `sw.js` caches the app so it opens offline. Sales are kept in IndexedDB; settings, the signed-in staff member, the next order number, the LaoQR image and menu photos in local storage.

| File | What's in it |
|---|---|
| `js/data.js` | Starting menu, categories, staff + PINs, option prices, VAT (after the owner saves Settings, the saved copy is used) |
| `sw.js` | Offline cache. Bump `VERSION` after changing any file so iPads update |
| `js/app.js` | Screens and logic |
| `css/app.css` | Tablet and phone layouts |
| `docs/DuayChai-Station-POS-app-guide.pdf` | The original app guide this version was rebuilt from |

The tea and special drinks beyond ຊານົມ are sample items. Replace them with the shop's real menu in Settings (or in `js/data.js` before installing).

## Run locally

```bash
python -m http.server 8000
# open http://localhost:8000
```
