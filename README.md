# DuayChai Station POS

A staff ordering app for **DuayChai Station**, a coffee shop in Laos, built for a tablet (1180 × 820, landscape) and a phone (390 × 844).

**Live demo:** https://kiml3ank.github.io/DuayChai-Station-POS/ (pick a name and enter **PIN 1234**)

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

## Tech

Plain HTML, CSS and JavaScript, with no build step and no server. It installs as a PWA (add to home screen) and keeps the signed-in staff member, the next order number and the menu photos in the browser's local storage.

| File | What's in it |
|---|---|
| `js/data.js` | Menu, categories, staff, option prices, VAT, demo PIN (edit the shop here) |
| `js/app.js` | Screens and logic |
| `css/app.css` | Tablet and phone layouts |
| `docs/DuayChai-Station-POS-app-guide.pdf` | The original app guide this version was rebuilt from |

The tea and special drinks beyond ຊານົມ are sample items. Replace them with the shop's real menu in `js/data.js`.

## Run locally

```bash
python -m http.server 8000
# open http://localhost:8000
```
