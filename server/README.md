# DuayChai POS server (cloud database)

The server is the shop's database. Staff, menu, settings and every sale are stored here, so every
iPad and the owner's phone see the same data, and nothing is lost if an iPad breaks.

How the app uses it: open the app from the server's address and it connects automatically.
Each sale is saved on the iPad first and sent to the server within seconds. With no internet the
iPad keeps selling, queues the bills ("ລໍຖ້າສົ່ງ") and sends them when the connection is back.
Staff who have logged in online before can still log in offline. Reports and settings need internet.

- **Node.js 22.13+**, no npm packages (uses the built-in `node:sqlite`).
- One SQLite file: `data/pos.db`. Daily copies in `data/backups/` (30 days kept).
- PINs are 6 digits, stored only as scrypt hashes, and the hashes never leave the server. Logins give a 30-day token.
- Wrong PINs: 5 from one device → wait 30 s, doubling up to 15 min; 20 for one name from anywhere in 15 min → that name
  is locked for 15 min, except on iPads already signed in. Behind Railway the real client IP is read from `X-Forwarded-For`
  (set `TRUST_PROXY=1` behind another proxy).
- Offline log-in uses a check each iPad makes itself (PBKDF2) for staff who logged in there before; never for owners.
- Owners: dashboard, expenses, settings, void bills, backup. Staff: sell and print receipts.

## Try it on your computer

```bash
npm start          # http://localhost:3000   (first start creates data/pos.db, every PIN 123456)
npm test           # API tests on a temporary database
```

## Put it on Railway (recommended, ~$5/month, no server to look after)

Railway runs `server.js` for you: HTTPS, restarts and updates are handled. The settings are in
[`railway.json`](../railway.json). The database lives on a Railway **volume**, a disk that is kept
between deploys. Without a volume every sale is lost on the next deploy.

1. Sign up at [railway.com](https://railway.com) with GitHub and choose the **Hobby** plan.
2. **New Project → Deploy from GitHub repo →** pick `DuayChai-Station-POS`.
3. Open the service → **Variables** → add `TZ` = `Asia/Vientiane` (so "today" and bill numbers follow Lao time).
4. Right-click the service (or press ⌘K / Ctrl K) → **Attach volume** → mount path `/data`.
   The server finds the volume by itself; you do not need to set `DATA_DIR`.
5. **Settings → Networking → Generate Domain** (gives `something.up.railway.app`), or **Custom Domain**
   for `pos.yourshop.com` and add the CNAME record Railway shows you.
6. Wait for the deploy to turn green, then open `https://<your domain>/api/health`: it should show `{"ok":true,…}`.
   The deploy log should say `data: /data`. If it shows a WARNING about no volume, do step 4.

Open the address on the iPad → Share → Add to Home Screen. Log in as the owner and **change every PIN** right away.

**Updates:** every push to `main` on GitHub deploys by itself. Bump `VERSION` in `sw.js` with each release.
The app is offline for about a minute during a deploy; iPads queue bills meanwhile and send them after.

**Backups on Railway:**
- Daily copies are still written to `/data/backups/` on the volume (30 kept).
- Turn on the volume's own backups: open the volume → **Backups** → schedule daily or weekly.
- Keep a copy off Railway too: owner → **ຕັ້ງຄ່າ → ດາວໂຫຼດໄຟລ໌ສຳຮອງ** once a week.

**Logs:** the service's **Deployments → View logs**.

## Or put it on your own VPS (Ubuntu 24.04, ~$5/month)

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
