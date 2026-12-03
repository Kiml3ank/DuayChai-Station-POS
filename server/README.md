# DuayChai POS server (cloud database)

The server is the shop's database. Staff, menu, settings and every sale are stored here, so every
iPad and the owner's phone see the same data, and nothing is lost if an iPad breaks.

How the app uses it: open the app from the server's address and it connects automatically.
Each sale is saved on the iPad first and sent to the server within seconds. With no internet the
iPad keeps selling, queues the bills ("ລໍຖ້າສົ່ງ") and sends them when the connection is back.
Staff who have logged in online before can still log in offline. Reports and settings need internet.

- **Node.js 22.13+**, no npm packages (uses the built-in `node:sqlite`).
- One SQLite file: `data/pos.db`. Daily copies in `data/backups/` (30 days kept).
- PINs are never stored as plain text. Logins give a 30-day token. Five wrong PINs → 30 s lock.
- Owners: dashboard, expenses, settings, void bills, backup. Staff: sell and print receipts.

## Try it on your computer

```bash
npm start          # http://localhost:3000   (first start creates data/pos.db, every PIN 1234)
npm test           # API tests on a temporary database
```

## Put it on a VPS (Ubuntu 24.04, ~$5/month)

You need: a small VPS (DigitalOcean, Vultr, Linode, Hetzner…; pick Singapore for Laos) and a
domain or subdomain, e.g. `pos.yourshop.com`, with an **A record** pointing to the VPS IP.

```bash
# 1. Node.js 22 LTS + Caddy (HTTPS)
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo bash -
sudo apt install -y nodejs caddy git

# 2. The app
sudo useradd --system --home /opt/duaychai-pos duaychai
sudo git clone https://github.com/kiml3ank/DuayChai-Station-POS.git /opt/duaychai-pos
sudo mkdir -p /opt/duaychai-pos/data && sudo chown -R duaychai /opt/duaychai-pos/data

# 3. Run it as a service (starts on boot, restarts if it stops)
sudo cp /opt/duaychai-pos/server/deploy/duaychai-pos.service /etc/systemd/system/
sudo systemctl enable --now duaychai-pos
sudo systemctl status duaychai-pos

# 4. HTTPS: edit the domain in the Caddyfile first
sudo cp /opt/duaychai-pos/server/deploy/Caddyfile /etc/caddy/Caddyfile
sudo nano /etc/caddy/Caddyfile
sudo systemctl reload caddy

# 5. Firewall: only SSH and web
sudo ufw allow OpenSSH && sudo ufw allow 80 && sudo ufw allow 443 && sudo ufw enable
```

Open `https://pos.yourshop.com` on the iPad → Share → Add to Home Screen.
Then log in as the owner and **change every PIN** right away.

### Update to a new version

```bash
cd /opt/duaychai-pos && sudo git pull && sudo systemctl restart duaychai-pos
```
(Bump `VERSION` in `sw.js` with each release so iPads load the new files.)

### Backups

- Automatic: `data/backups/pos-YYYY-MM-DD.db`, one per day, 30 kept.
- Also copy them off the server now and then, e.g. from your computer:
  `scp root@VPS_IP:/opt/duaychai-pos/data/backups/*.db ./duaychai-backups/`
- Restore: stop the service, copy a backup over `data/pos.db`, start it again.
- Logs: `journalctl -u duaychai-pos -f`

## API

All JSON. Send `Authorization: Bearer <token>` after logging in.

| Method | Path | Who | What |
|---|---|---|---|
| GET | `/api/health` | anyone | `{ ok, app }` |
| GET | `/api/staff` | anyone | names for the log-in screen (no PINs) |
| POST | `/api/login` | anyone | `{ staffId, pin }` → `{ token, staff }` |
| POST | `/api/logout` | signed in | ends this token |
| GET | `/api/config?day=YYYY-MM-DD` | signed in | shop, menu, options, staff, LaoQR, next bill number for that day |
| PUT | `/api/config` | owner | save settings; `staff[].pin` only when changing it |
| POST | `/api/sales` | signed in | `{ sales: [...] }` upload (safe to send twice; only owners can void) |
| GET | `/api/sales?from=YYYY-MM-DD&to=YYYY-MM-DD` | owner (staff: today) | bills in a date range |
| GET / PUT | `/api/images`, `/api/images/:id` | signed in | shared menu photos |
| GET | `/api/expenses?from=…&to=…` | owner | expenses in a date range |
| POST | `/api/expenses` | owner | add or edit one expense `{ id, day, category, note, amount }` |
| DELETE | `/api/expenses/:id` | owner | delete one expense |
| GET | `/api/backup` | owner | everything as one JSON file |
