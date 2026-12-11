/* DuayChai Station POS: server.
   Serves the web app and an API backed by SQLite (Node's built-in node:sqlite, no npm packages).
   Requires Node.js 22.13 or newer.  Start:  node server/server.js
   Env: PORT (3000), HOST (127.0.0.1: put Caddy/nginx in front for HTTPS), DATA_DIR (./data),
        TZ (set to Asia/Vientiane so "today" matches the shop).
   On Railway: HOST defaults to 0.0.0.0 and DATA_DIR to the attached volume. */
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.resolve(__dirname, '..');
const ON_RAILWAY = !!process.env.RAILWAY_ENVIRONMENT;
const DATA_DIR = path.resolve(process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(ROOT, 'data'));
const PORT = +process.env.PORT || 3000;
const HOST = process.env.HOST || (ON_RAILWAY ? '0.0.0.0' : '127.0.0.1');
if (ON_RAILWAY && !process.env.DATA_DIR && !process.env.RAILWAY_VOLUME_MOUNT_PATH)
  console.warn('WARNING: no Railway volume attached. Sales are kept on a temporary disk and are LOST on every deploy. Attach a volume at /data.');
const TOKEN_DAYS = 30;
const KEEP_BACKUPS = 30;
const DEFAULT_PIN = '1234';

/* ---------------- Database ---------------- */
fs.mkdirSync(path.join(DATA_DIR, 'backups'), { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'pos.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS staff (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL,
    salt TEXT NOT NULL, pin_check TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY, staff_id TEXT NOT NULL, created INTEGER NOT NULL, last_used INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS sales (
    id TEXT PRIMARY KEY, day TEXT NOT NULL, at INTEGER NOT NULL, no INTEGER NOT NULL, staff_id TEXT,
    total INTEGER NOT NULL, method TEXT NOT NULL, void INTEGER NOT NULL DEFAULT 0,
    data TEXT NOT NULL, received_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS sales_day ON sales(day);
  CREATE TABLE IF NOT EXISTS images (id TEXT PRIMARY KEY, data TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS expenses (
    id TEXT PRIMARY KEY, day TEXT NOT NULL, category TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
    amount INTEGER NOT NULL, by_name TEXT, created INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS expenses_day ON expenses(day);
  CREATE TABLE IF NOT EXISTS slips (
    sale_id TEXT PRIMARY KEY, qr TEXT, photo TEXT, created INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS slips_qr ON slips(qr);
`);
// LaoQR slip check: the QR printed on a bank slip (BCEL One, Indochina Bank…) is unique per transfer.
// A slip already attached to another (not voided) bill is reported as used.
function slipUsedBy(qr, exceptSaleId) {
  if (!qr) return null;
  const r = db.prepare(`SELECT s.data FROM slips p JOIN sales s ON s.id = p.sale_id
    WHERE p.qr = ? AND p.sale_id != ? AND s.void = 0 ORDER BY s.at LIMIT 1`).get(qr, exceptSaleId || '');
  if (!r) return null;
  const d = JSON.parse(r.data); return d.code || ('#' + d.no);
}
const getKV = (k, d) => { const r = db.prepare('SELECT v FROM kv WHERE k = ?').get(k); return r ? JSON.parse(r.v) : d; };
const setKV = (k, v) => db.prepare('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(k, JSON.stringify(v));
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
// The same check is computed in the browser (Web Crypto) so a signed-in iPad can also log staff in offline.
const pinCheck = (salt, pin) => sha(salt + ':' + pin);
const tx = (fn) => { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };

// First start: seed the shop from js/data.js (the same starting data the app uses).
function loadDefaults() {
  const ctx = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', 'data.js'), 'utf8') +
    '\n;this.__d = { SHOP, STAFF, CATEGORIES, OPTIONS, SHOT, MENU };', ctx);
  return JSON.parse(JSON.stringify(ctx.__d));
}
if (!getKV('config')) {
  const d = loadDefaults();
  tx(() => {
    setKV('config', { shop: d.SHOP, categories: d.CATEGORIES, options: d.OPTIONS, shot: d.SHOT, menu: d.MENU });
    d.STAFF.forEach((s, i) => {
      const salt = crypto.randomBytes(12).toString('hex');
      db.prepare('INSERT INTO staff (id, name, role, salt, pin_check, sort) VALUES (?, ?, ?, ?, ?, ?)')
        .run(s.id, s.name, s.role || 'staff', salt, pinCheck(salt, s.pin || DEFAULT_PIN), i);
    });
  });
  console.log('New database created in', DATA_DIR, '- every staff PIN is', DEFAULT_PIN);
}

const activeStaff = () => db.prepare('SELECT * FROM staff WHERE active = 1 ORDER BY sort').all();
function staffForClient(withChecks, owner) {
  return activeStaff().map(s => {
    const o = { id: s.id, name: s.name, role: s.role };
    if (withChecks) { o.salt = s.salt; o.check = s.pin_check; }
    if (owner) o.isDefaultPin = s.pin_check === pinCheck(s.salt, DEFAULT_PIN);
    return o;
  });
}
// Bill numbers restart every day: 03122026-1, 03122026-2 … `no` is the day's count, `code` the printed number.
function nextNo(day) {
  if (!DAY.test(day || '')) return null;
  const r = db.prepare("SELECT MAX(no) AS m FROM sales WHERE day = ? AND json_extract(data, '$.code') IS NOT NULL").get(day);
  return { day, no: (r.m || 0) + 1 };
}

/* ---------------- Sessions + login limits ---------------- */
function auth(req) {
  const m = /^Bearer ([\w-]{20,})$/.exec(req.headers.authorization || '');
  if (!m) return null;
  const h = sha(m[1]);
  const row = db.prepare(`SELECT s.staff_id, s.last_used, st.role, st.name FROM sessions s
    JOIN staff st ON st.id = s.staff_id AND st.active = 1 WHERE s.token_hash = ?`).get(h);
  if (!row) return null;
  const now = Date.now();
  if (now - row.last_used > TOKEN_DAYS * 864e5) { db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(h); return null; }
  if (now - row.last_used > 36e5) db.prepare('UPDATE sessions SET last_used = ? WHERE token_hash = ?').run(now, h);
  return { id: row.staff_id, role: row.role, name: row.name };
}
const fails = new Map();     // ip|staff → { n, until }
const clientIp = (req) => (req.socket.remoteAddress === '127.0.0.1' || req.socket.remoteAddress === '::1')
  ? String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',')[0].trim() : req.socket.remoteAddress;

/* ---------------- Validation ---------------- */
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isInt = (n) => Number.isInteger(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER;
function cleanSale(s) {
  if (!s || typeof s !== 'object') return null;
  if (typeof s.id !== 'string' || s.id.length > 120 || !DAY.test(s.day) || !isInt(s.at) || !isInt(s.no) || !isInt(s.total)) return null;
  if (!['cash', 'card', 'qr'].includes(s.method) || !Array.isArray(s.lines) || s.lines.length > 200) return null;
  if (s.code != null && (typeof s.code !== 'string' || !/^\d{8}-\d{1,6}$/.test(s.code))) return null;
  if (s.slip != null) {
    if (typeof s.slip !== 'object') return null;
    if (s.slip.qr != null && (typeof s.slip.qr !== 'string' || s.slip.qr.length > 600)) return null;
    if (s.slip.photo != null && (typeof s.slip.photo !== 'string' || !s.slip.photo.startsWith('data:image/') || s.slip.photo.length > 1.5e6)) return null;
  }
  const copy = { ...s }; delete copy.synced;
  return copy;
}
function cleanConfig(c) {
  if (!c || typeof c !== 'object' || !c.shop || !Array.isArray(c.menu) || !Array.isArray(c.categories) || !c.options || !c.shot) return 'bad config';
  if (!String(c.shop.name || '').trim()) return 'shop name required';
  for (const m of c.menu) if (!m || !m.id || !String(m.name || '').trim() || !isInt(m.price)) return 'bad menu item';
  if (!Array.isArray(c.staff) || !c.staff.length) return 'staff required';
  if (!c.staff.some(s => s.role === 'owner')) return 'at least one owner required';
  for (const s of c.staff) {
    if (!s.id || !String(s.name || '').trim() || !['owner', 'staff'].includes(s.role)) return 'bad staff';
    if (s.pin != null && s.pin !== '' && !/^\d{4}$/.test(s.pin)) return 'PIN must be 4 digits';
  }
  return '';
}

/* ---------------- API ---------------- */
async function api(req, res, url, send) {
  const route = req.method + ' ' + url.pathname.replace(/\/+$/, '');
  const user = auth(req);
  const need = (role) => {
    if (!user) { send(401, { error: 'login required' }); return false; }
    if (role === 'owner' && user.role !== 'owner') { send(403, { error: 'owner only' }); return false; }
    return true;
  };

  if (route === 'GET /api/health') return send(200, { ok: true, app: 'duaychai-pos' });

  if (route === 'GET /api/staff') return send(200, { staff: staffForClient(false, false) });

  if (route === 'POST /api/login') {
    const b = await body(req);
    const key = clientIp(req) + '|' + b.staffId, f = fails.get(key) || { n: 0, until: 0 };
    if (Date.now() < f.until) return send(429, { error: 'locked', wait: Math.ceil((f.until - Date.now()) / 1000) });
    const s = activeStaff().find(x => x.id === b.staffId);
    const ok = s && typeof b.pin === 'string' &&
      crypto.timingSafeEqual(Buffer.from(pinCheck(s.salt, b.pin)), Buffer.from(s.pin_check));
    if (!ok) {
      f.n++; if (f.n >= 5) { f.n = 0; f.until = Date.now() + 30000; }
      fails.set(key, f);
      return send(401, { error: 'wrong pin' });
    }
    fails.delete(key);
    const token = crypto.randomBytes(32).toString('base64url');
    db.prepare('INSERT INTO sessions (token_hash, staff_id, created, last_used) VALUES (?, ?, ?, ?)').run(sha(token), s.id, Date.now(), Date.now());
    return send(200, { token, staff: { id: s.id, name: s.name, role: s.role } });
  }

  if (route === 'POST /api/logout') {
    const m = /^Bearer ([\w-]+)$/.exec(req.headers.authorization || '');
    if (m) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(m[1]));
    return send(200, { ok: true });
  }

  if (route === 'GET /api/config') {
    if (!need()) return;
    return send(200, { config: { ...getKV('config'), staff: staffForClient(true, user.role === 'owner') }, qr: getKV('qr', null), nextNo: nextNo(url.searchParams.get('day')), me: user });
  }

  if (route === 'PUT /api/config') {
    if (!need('owner')) return;
    const b = await body(req), c = b.config, err = cleanConfig(c);
    if (err) return send(400, { error: err });
    const existing = new Map(db.prepare('SELECT * FROM staff').all().map(s => [s.id, s]));
    for (const s of c.staff) if (!existing.has(s.id) && !s.pin) return send(400, { error: 'new staff need a PIN: ' + s.name });
    if (!c.staff.some(s => s.id === user.id && s.role === 'owner')) return send(400, { error: 'you cannot remove your own owner role' });
    tx(() => {
      const { staff, ...rest } = c;
      setKV('config', rest);
      if ('qr' in b) setKV('qr', b.qr || null);
      const keep = new Set();
      staff.forEach((s, i) => {
        keep.add(s.id);
        const old = existing.get(s.id);
        if (old) {
          db.prepare('UPDATE staff SET name = ?, role = ?, sort = ?, active = 1 WHERE id = ?').run(s.name.trim(), s.role, i, s.id);
          if (s.pin) {
            const salt = crypto.randomBytes(12).toString('hex');
            db.prepare('UPDATE staff SET salt = ?, pin_check = ? WHERE id = ?').run(salt, pinCheck(salt, s.pin), s.id);
            if (s.id !== user.id) db.prepare('DELETE FROM sessions WHERE staff_id = ?').run(s.id);   // new PIN: log that person out
          }
        } else {
          const salt = crypto.randomBytes(12).toString('hex');
          db.prepare('INSERT INTO staff (id, name, role, salt, pin_check, sort) VALUES (?, ?, ?, ?, ?, ?)').run(s.id, s.name.trim(), s.role, salt, pinCheck(salt, s.pin), i);
        }
      });
      for (const id of existing.keys()) if (!keep.has(id)) {          // removed staff: keep their history, block log-in
        db.prepare('UPDATE staff SET active = 0 WHERE id = ?').run(id);
        db.prepare('DELETE FROM sessions WHERE staff_id = ?').run(id);
      }
    });
    return send(200, { ok: true });
  }

  if (route === 'POST /api/sales') {
    if (!need()) return;
    const b = await body(req);
    if (!Array.isArray(b.sales) || b.sales.length > 500) return send(400, { error: 'bad sales' });
    const accepted = [];
    tx(() => {
      for (const raw of b.sales) {
        const s = cleanSale(raw);
        if (!s) continue;
        const old = db.prepare('SELECT void, data FROM sales WHERE id = ?').get(s.id);
        if (!old && s.slip) {                                          // keep the photo out of the sales list
          const photo = s.slip.photo || null; delete s.slip.photo;
          if (photo) s.slip.hasPhoto = true;
          const used = slipUsedBy(s.slip.qr, s.id); if (used) s.slip.dupOf = used;
          db.prepare('INSERT OR REPLACE INTO slips (sale_id, qr, photo, created) VALUES (?, ?, ?, ?)').run(s.id, s.slip.qr || null, photo, Date.now());
        }
        if (!old) {
          db.prepare(`INSERT INTO sales (id, day, at, no, staff_id, total, method, void, data, received_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(s.id, s.day, s.at, s.no, s.staff || null, s.total, s.method,
            s.void && user.role === 'owner' ? 1 : 0, JSON.stringify(user.role === 'owner' ? s : { ...s, void: false }), Date.now());
        } else if (s.void && !old.void && user.role === 'owner') {     // only owners can void a bill
          const d = JSON.parse(old.data); d.void = true; d.voidBy = s.voidBy || user.name; d.voidAt = s.voidAt || Date.now();
          db.prepare('UPDATE sales SET void = 1, data = ? WHERE id = ?').run(JSON.stringify(d), s.id);
        }
        accepted.push(s.id);
      }
    });
    return send(200, { ok: true, ids: accepted, nextNo: nextNo(b.today) });
  }

  if (route === 'GET /api/sales') {
    if (!need()) return;
    const from = url.searchParams.get('from'), to = url.searchParams.get('to');
    if (!DAY.test(from) || !DAY.test(to)) return send(400, { error: 'from/to required (YYYY-MM-DD)' });
    if (user.role !== 'owner') {                                        // staff: today (and yesterday for late shifts) only
      const y = new Date(Date.now() - 36 * 36e5), min = y.getFullYear() + '-' + String(y.getMonth() + 1).padStart(2, '0') + '-' + String(y.getDate()).padStart(2, '0');
      if (from < min) return send(403, { error: 'staff can only see today' });
    }
    const rows = db.prepare('SELECT data FROM sales WHERE day BETWEEN ? AND ? ORDER BY at').all(from, to);
    return send(200, { sales: rows.map(r => JSON.parse(r.data)) });
  }

  if (route === 'GET /api/slips/check') {
    if (!need()) return;
    return send(200, { usedBy: slipUsedBy(String(url.searchParams.get('qr') || '').slice(0, 600)) });
  }

  const slipPhoto = /^GET \/api\/slips\/([\w-]{1,120})$/.exec(route);
  if (slipPhoto) {
    if (!need('owner')) return;
    const r = db.prepare('SELECT qr, photo FROM slips WHERE sale_id = ?').get(slipPhoto[1]);
    return r ? send(200, r) : send(404, { error: 'no slip' });
  }

  if (route === 'GET /api/images') {
    if (!need()) return;
    const out = {}; db.prepare('SELECT id, data FROM images').all().forEach(r => { out[r.id] = r.data; });
    return send(200, { images: out });
  }

  const img = /^PUT \/api\/images\/([\w-]{1,60})$/.exec(route);
  if (img) {
    if (!need()) return;
    const b = await body(req);
    if (typeof b.data !== 'string' || !b.data.startsWith('data:image/') || b.data.length > 1.5e6) return send(400, { error: 'bad image' });
    db.prepare('INSERT INTO images (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data').run(img[1], b.data);
    return send(200, { ok: true });
  }

  if (route === 'GET /api/expenses') {
    if (!need('owner')) return;
    const from = url.searchParams.get('from'), to = url.searchParams.get('to');
    if (!DAY.test(from) || !DAY.test(to)) return send(400, { error: 'from/to required (YYYY-MM-DD)' });
    const rows = db.prepare('SELECT id, day, category, note, amount, by_name AS byName, created FROM expenses WHERE day BETWEEN ? AND ? ORDER BY day DESC, created DESC').all(from, to);
    return send(200, { expenses: rows });
  }

  if (route === 'POST /api/expenses') {
    if (!need('owner')) return;
    const e = await body(req);
    if (typeof e.id !== 'string' || e.id.length > 80 || !DAY.test(e.day) || !isInt(e.amount) || e.amount <= 0 ||
        typeof e.category !== 'string' || e.category.length > 40 || (e.note != null && String(e.note).length > 200)) return send(400, { error: 'bad expense' });
    db.prepare(`INSERT INTO expenses (id, day, category, note, amount, by_name, created) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET day = excluded.day, category = excluded.category, note = excluded.note, amount = excluded.amount`)
      .run(e.id, e.day, e.category, String(e.note || ''), e.amount, user.name, Date.now());
    return send(200, { ok: true });
  }

  const exp = /^DELETE \/api\/expenses\/([\w-]{1,80})$/.exec(route);
  if (exp) {
    if (!need('owner')) return;
    db.prepare('DELETE FROM expenses WHERE id = ?').run(exp[1]);
    return send(200, { ok: true });
  }

  const imgDel = /^DELETE \/api\/images\/([\w-]{1,60})$/.exec(route);
  if (imgDel) {                                                   // back to the default photo
    if (!need('owner')) return;
    db.prepare('DELETE FROM images WHERE id = ?').run(imgDel[1]);
    return send(200, { ok: true });
  }

  if (route === 'GET /api/backup') {
    if (!need('owner')) return;
    return send(200, {
      app: 'duaychai-pos', version: 1, at: new Date().toISOString(), server: true,
      config: { ...getKV('config'), staff: staffForClient(false, false) }, qr: getKV('qr', null),
      sales: db.prepare('SELECT data FROM sales ORDER BY at').all().map(r => JSON.parse(r.data)),
      expenses: db.prepare('SELECT id, day, category, note, amount, by_name AS byName, created FROM expenses ORDER BY day').all()
    });
  }

  send(404, { error: 'not found' });
}

function body(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 4e6) { reject(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch (e) { reject(Object.assign(new Error('bad json'), { status: 400 })); } });
    req.on('error', reject);
  });
}

/* ---------------- Static files (the web app) ---------------- */
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.pdf': 'application/pdf', '.json': 'application/json' };
const PUBLIC = /^\/(index\.html|sw\.js|manifest\.webmanifest|(css|js|assets|docs)\/[\w.\-\/]+)$/;
function serveStatic(req, res, url) {
  let p = decodeURIComponent(url.pathname);
  if (p === '/') p = '/index.html';
  if (!PUBLIC.test(p) || p.includes('..')) { res.writeHead(404); return res.end('Not found'); }
  const file = path.join(ROOT, p);
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Content-Length': st.size,
      'Cache-Control': /\.(png|jpg|svg|pdf)$/.test(p) ? 'public, max-age=86400' : 'no-store' });   // app files: always fresh (iPad home-screen apps cache hard)
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

/* ---------------- Server ---------------- */
const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  const url = new URL(req.url, 'http://x');
  const send = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
  if (url.pathname.startsWith('/api/')) {
    try { await api(req, res, url, send); }
    catch (e) { if (!res.headersSent) send(e.status || 500, { error: e.status ? e.message : 'server error' }); if (!e.status) console.error(e); }
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
  serveStatic(req, res, url);
});

/* ---------------- Daily backup: data/backups/pos-YYYY-MM-DD.db, keeps 30 ---------------- */
function backup() {
  const d = new Date(), name = 'pos-' + d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + '.db';
  const dir = path.join(DATA_DIR, 'backups'), file = path.join(dir, name);
  try {
    if (!fs.existsSync(file)) { db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`); console.log('Backup written', file); }
    fs.readdirSync(dir).filter(f => /^pos-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort().slice(0, -KEEP_BACKUPS).forEach(f => fs.unlinkSync(path.join(dir, f)));
  } catch (e) { console.error('Backup failed', e); }
}

if (require.main === module) {
  server.listen(PORT, HOST, () => console.log(`DuayChai POS server on http://${HOST}:${PORT}  (data: ${DATA_DIR})`));
  backup(); setInterval(backup, 36e5).unref();
  const stop = () => { server.close(); db.close(); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
}
module.exports = { server, db };
