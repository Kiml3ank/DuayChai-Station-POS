/* Server tests: node --test server/server.test.js   (uses a temporary database, nothing touches data/) */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'dcs-test-'));
const { server, db, oneCupMenu } = require('./server.js');

let base;
const call = async (method, p, body, token, headers) => {
  const r = await fetch(base + p, {
    method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(headers || {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  return { status: r.status, json: (r.headers.get('content-type') || '').includes('json') ? await r.json() : await r.text() };
};
const sale = (id, extra) => ({ id, day: '2026-12-03', at: Date.now(), no: 1, code: '03122026-1', staff: 'noy', staffName: 'ນ້ອຍ', mode: 'dine', ref: '',
  lines: [{ id: 'latte', name: 'ລາເຕ້', opts: '', qty: 1, unit: 30000, total: 30000 }], count: 1, total: 30000, vat: 2727,
  method: 'cash', received: 30000, change: 0, void: false, ...extra });

test.before(() => new Promise(r => server.listen(0, '127.0.0.1', () => { base = 'http://127.0.0.1:' + server.address().port; r(); })));
test.after(() => { server.close(); db.close(); fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });

test('one-cup update: an old menu loses sizes, keeps only fresh and oat milk, prices unchanged', () => {
  const old = { shop: { name: 'X' }, categories: [], shot: {},
    options: { temp: { choices: [{ id: 'hot', add: 0 }] }, size: { choices: [{ id: 'S', add: 0 }, { id: 'L', add: 10000 }] },
      milk: { label: 'ນົມ', defaultIndex: 1, choices: [{ id: 'fresh', name: 'ນົມສົດ', add: 0 }, { id: 'oat', name: 'ນົມໂອ໊ດ', add: 10000 },
        { id: 'almond', name: 'A', add: 10000 }, { id: 'lactose', name: 'B', add: 5000 }] } },
    menu: [{ id: 'latte', price: 31000, opts: ['temp', 'size', 'sweet', 'milk'] }, { id: 'own', price: 9000, opts: ['size'] }] };
  const before = JSON.stringify(old), c = oneCupMenu(old);
  assert.equal(JSON.stringify(old), before);
  assert.deepEqual(c.menu.map(m => [m.price, m.opts]), [[31000, ['temp', 'sweet', 'milk']], [9000, []]]);
  assert.deepEqual(c.options.milk.choices.map(x => [x.id, x.add]), [['fresh', 0], ['oat', 0]]);
  assert.equal(c.options.milk.defaultIndex, 0);
  assert.deepEqual(c.shop, old.shop);
  assert.deepEqual(oneCupMenu(c), c);
  old.options.milk.choices.splice(1, 1);                          // oat was already deleted: it comes back
  assert.deepEqual(oneCupMenu(old).options.milk.choices.map(x => x.id), ['fresh', 'oat']);
});

test('a new database starts with one cup size and two milks', () => {
  const c = JSON.parse(db.prepare("SELECT v FROM kv WHERE k = 'config'").get().v);
  assert.ok(c.menu.every(m => !m.opts.includes('size')));
  assert.deepEqual(c.options.milk.choices.map(x => [x.id, x.add]), [['fresh', 0], ['oat', 0]]);
});

let owner, staff;
test('serves the web app but not the server code or database', async () => {
  assert.equal((await call('GET', '/')).status, 200);
  assert.equal((await call('GET', '/js/app.js')).status, 200);
  assert.equal((await call('GET', '/server/server.js')).status, 404);
  assert.equal((await call('GET', '/data/pos.db')).status, 404);
  assert.equal((await call('GET', '/js/../server/server.js')).status, 404);
});

test('health and public staff list (no PINs)', async () => {
  assert.equal((await call('GET', '/api/health')).json.app, 'duaychai-pos');
  const r = await call('GET', '/api/staff');
  assert.equal(r.json.staff.length, 3);
  assert.ok(!('check' in r.json.staff[0]) && !('salt' in r.json.staff[0]));
});

test('PINs are 6 digits, stored as scrypt, never as plain text', async () => {
  const rows = db.prepare('SELECT * FROM staff').all();
  assert.ok(rows.every(r => r.pin_check.startsWith('s1$') && r.pin_len === 6 && r.is_default === 1));
  assert.ok(!JSON.stringify(rows).includes('123456'));
  assert.equal((await call('GET', '/api/staff')).json.staff[0].pinLen, 6);
});

test('login: wrong PIN rejected, lockout after 5, right PIN gives a token', async () => {
  assert.equal((await call('POST', '/api/login', { staffId: 'kham', pin: '000000' })).status, 401);
  for (let i = 0; i < 4; i++) await call('POST', '/api/login', { staffId: 'kham', pin: '000000' });
  const locked = await call('POST', '/api/login', { staffId: 'kham', pin: '123456' });
  assert.equal(locked.status, 429); assert.equal(locked.json.wait, 30);
  assert.equal((await call('POST', '/api/login', { staffId: 'poy', pin: '1234' })).status, 401);   // the old 4-digit default is gone
  const o = await call('POST', '/api/login', { staffId: 'poy', pin: '123456' });
  assert.equal(o.status, 200); owner = o.json.token;
  assert.equal(o.json.staff.pinLen, 6); assert.ok(o.json.staff.pinTag);
  staff = (await call('POST', '/api/login', { staffId: 'noy', pin: '123456' })).json.token;
});

test('no device ever receives PIN hashes or salts, owner included', async () => {
  for (const t of [owner, staff]) {
    const st = (await call('GET', '/api/config', null, t)).json.config.staff;
    assert.ok(st.every(x => !('check' in x) && !('salt' in x) && x.pinTag));
  }
});

test('per-name limit: 20 wrong from many addresses locks the name, except on a signed-in iPad', async () => {
  // a fresh name: 20 wrong guesses spread over 5 addresses (4 each, under the per-address limit)
  db.prepare("INSERT INTO staff (id, name, role, salt, pin_check, pin_len, sort) SELECT 'brute', 'B', 'staff', salt, pin_check, pin_len, 9 FROM staff WHERE id = 'kham'").run();
  for (let ip = 1; ip <= 5; ip++) for (let i = 0; i < 4; i++)
    await call('POST', '/api/login', { staffId: 'brute', pin: '000000' }, null, { 'X-Forwarded-For': '10.0.0.' + ip });
  const r = await call('POST', '/api/login', { staffId: 'brute', pin: '123456' }, null, { 'X-Forwarded-For': '10.0.0.9' });
  assert.equal(r.status, 429);
  assert.equal((await call('POST', '/api/login', { staffId: 'brute', pin: '123456', device: staff }, null, { 'X-Forwarded-For': '10.0.0.9' })).status, 200);
  db.prepare("DELETE FROM staff WHERE id = 'brute'").run();
});

test('an old database: default 1234 becomes 123456, a custom 4-digit PIN keeps working and is upgraded', async () => {
  const crypto = require('node:crypto');
  const sha = (x) => crypto.createHash('sha256').update(x).digest('hex');
  db.prepare("INSERT INTO staff (id, name, role, salt, pin_check, pin_len, sort) VALUES ('old4', 'O', 'staff', 'abc', ?, 4, 10)").run(sha('abc:4321'));
  assert.equal((await call('GET', '/api/staff')).json.staff.find(x => x.id === 'old4').pinLen, 4);
  assert.equal((await call('POST', '/api/login', { staffId: 'old4', pin: '4321' })).status, 200);
  assert.ok(db.prepare("SELECT pin_check FROM staff WHERE id = 'old4'").get().pin_check.startsWith('s1$'));
  assert.equal((await call('POST', '/api/login', { staffId: 'old4', pin: '4321' })).status, 200);   // still works after the upgrade
  db.prepare("DELETE FROM staff WHERE id = 'old4'").run();
});

test('config needs login; owner sees default-PIN warning', async () => {
  assert.equal((await call('GET', '/api/config')).status, 401);
  const r = await call('GET', '/api/config?day=2026-12-03', null, owner);
  assert.equal(r.json.config.shop.name, 'DuayChai Station');
  assert.equal(r.json.config.menu.length, 14);
  assert.equal(r.json.config.staff[0].isDefaultPin, true);
  assert.equal((await call('GET', '/api/config', null, staff)).json.config.staff[0].isDefaultPin, undefined);
  assert.deepEqual(r.json.nextNo, { day: '2026-12-03', no: 1 });
});

test('only the owner can change settings; changing a PIN logs that person out', async () => {
  const cfg = (await call('GET', '/api/config', null, owner)).json.config;
  assert.equal((await call('PUT', '/api/config', { config: cfg }, staff)).status, 403);
  const before = (await call('GET', '/api/config', null, owner)).json.config.staff.find(x => x.id === 'noy').pinTag;
  cfg.staff = cfg.staff.map(s => ({ id: s.id, name: s.name, role: s.role, pin: s.id === 'noy' ? '5678' : '' }));
  assert.equal((await call('PUT', '/api/config', { config: cfg }, owner)).status, 400);   // 4 digits: too short now
  cfg.staff.find(s => s.id === 'noy').pin = '567890';
  cfg.staff.push({ id: 'new1', name: 'ແກ້ວ', role: 'staff', pin: '' });
  assert.equal((await call('PUT', '/api/config', { config: cfg }, owner)).status, 400);   // new staff without PIN
  cfg.staff[3].pin = '432109';
  assert.equal((await call('PUT', '/api/config', { config: cfg }, owner)).status, 200);
  assert.equal((await call('GET', '/api/config', null, staff)).status, 401);             // noy's old session ended
  assert.equal((await call('POST', '/api/login', { staffId: 'noy', pin: '123456' })).status, 401);
  staff = (await call('POST', '/api/login', { staffId: 'noy', pin: '567890' })).json.token;
  assert.ok(staff);
  const after = (await call('GET', '/api/config', null, owner)).json.config.staff;
  assert.notEqual(after.find(x => x.id === 'noy').pinTag, before);                     // iPads drop their old offline check
  assert.equal(after.find(x => x.id === 'noy').isDefaultPin, false);
  assert.equal((await call('POST', '/api/login', { staffId: 'new1', pin: '432109' })).status, 200);
});

test('sales sync is idempotent; staff cannot void, owner can', async () => {
  let r = await call('POST', '/api/sales', { sales: [sale('a1'), sale('a2', { no: 2, code: '03122026-2' }), { id: 'bad' }, sale('a3', { code: 'x' })], today: '2026-12-03' }, staff);
  assert.deepEqual(r.json.ids, ['a1', 'a2']);
  r = await call('POST', '/api/sales', { sales: [sale('a1')], today: '2026-12-03' }, staff);   // same bill sent twice
  assert.equal((await call('GET', '/api/sales?from=2026-12-03&to=2026-12-03', null, owner)).json.sales.length, 2);
  await call('POST', '/api/sales', { sales: [sale('a1', { void: true })] }, staff);
  let list = (await call('GET', '/api/sales?from=2026-12-03&to=2026-12-03', null, owner)).json.sales;
  assert.equal(list.find(s => s.id === 'a1').void, false);
  await call('POST', '/api/sales', { sales: [sale('a1', { void: true, voidBy: 'ພອຍ' })] }, owner);
  list = (await call('GET', '/api/sales?from=2026-12-03&to=2026-12-03', null, owner)).json.sales;
  assert.equal(list.find(s => s.id === 'a1').void, true);
  assert.deepEqual(r.json.nextNo, { day: '2026-12-03', no: 3 });                 // the day's count continues
  r = await call('POST', '/api/sales', { sales: [], today: '2026-12-04' }, staff);
  assert.deepEqual(r.json.nextNo, { day: '2026-12-04', no: 1 });                 // a new day starts at 1
});

test('staff cannot read old sales or download the backup', async () => {
  assert.equal((await call('GET', '/api/sales?from=2020-01-01&to=2026-12-03', null, staff)).status, 403);
  assert.equal((await call('GET', '/api/backup', null, staff)).status, 403);
  const b = await call('GET', '/api/backup', null, owner);
  assert.equal(b.json.sales.length, 2);
  assert.ok(!JSON.stringify(b.json).includes('"check"'));
});

test('menu photos are shared', async () => {
  assert.equal((await call('PUT', '/api/images/latte', { data: 'data:image/jpeg;base64,AAAA' }, staff)).status, 200);
  assert.equal((await call('GET', '/api/images', null, owner)).json.images.latte, 'data:image/jpeg;base64,AAAA');
  assert.equal((await call('DELETE', '/api/images/latte', null, staff)).status, 403);  // only the owner removes photos
  assert.equal((await call('DELETE', '/api/images/latte', null, owner)).status, 200);
  assert.equal((await call('GET', '/api/images', null, owner)).json.images.latte, undefined);
});

test('expenses: owner only, add, edit, list by date, delete', async () => {
  const e = { id: 'e1', day: '2026-12-03', category: 'ingredients', note: 'ນົມສົດ 10 ລິດ', amount: 250000 };
  assert.equal((await call('POST', '/api/expenses', e, staff)).status, 403);
  assert.equal((await call('POST', '/api/expenses', { ...e, amount: -5 }, owner)).status, 400);
  assert.equal((await call('POST', '/api/expenses', e, owner)).status, 200);
  assert.equal((await call('POST', '/api/expenses', { ...e, amount: 300000 }, owner)).status, 200);   // edit
  let r = await call('GET', '/api/expenses?from=2026-12-01&to=2026-12-31', null, owner);
  assert.equal(r.json.expenses.length, 1);
  assert.equal(r.json.expenses[0].amount, 300000);
  assert.equal(r.json.expenses[0].byName, 'ພອຍ');
  assert.equal((await call('GET', '/api/expenses?from=2026-12-01&to=2026-12-31', null, staff)).status, 403);
  assert.equal((await call('DELETE', '/api/expenses/e1', null, owner)).status, 200);
  r = await call('GET', '/api/expenses?from=2026-12-01&to=2026-12-31', null, owner);
  assert.equal(r.json.expenses.length, 0);
});

test('LaoQR slips: each slip QR counts once, photo stored apart, owner can view it', async () => {
  const photo = 'data:image/jpeg;base64,' + 'A'.repeat(200);
  const s1 = sale('q1', { day: '2026-12-05', no: 1, code: '05122026-1', method: 'qr', slip: { qr: 'IB132TESTREF', photo } });
  let r = await call('POST', '/api/sales', { sales: [s1], today: '2026-12-05' }, staff);
  assert.deepEqual(r.json.ids, ['q1']);
  assert.equal((await call('GET', '/api/slips/check?qr=IB132TESTREF', null, staff)).json.usedBy, '05122026-1');
  assert.equal((await call('GET', '/api/slips/check?qr=OTHER', null, staff)).json.usedBy, null);
  const list = (await call('GET', '/api/sales?from=2026-12-05&to=2026-12-05', null, owner)).json.sales;
  assert.equal(list[0].slip.photo, undefined);                     // the photo is not in the sales list
  assert.equal(list[0].slip.hasPhoto, true);
  assert.equal((await call('GET', '/api/slips/q1', null, staff)).status, 403);
  assert.equal((await call('GET', '/api/slips/q1', null, owner)).json.photo, photo);
  // the same slip on another bill is flagged
  const s2 = sale('q2', { day: '2026-12-05', no: 2, code: '05122026-2', method: 'qr', slip: { qr: 'IB132TESTREF' } });
  await call('POST', '/api/sales', { sales: [s2], today: '2026-12-05' }, staff);
  const again = (await call('GET', '/api/sales?from=2026-12-05&to=2026-12-05', null, owner)).json.sales.find(x => x.id === 'q2');
  assert.equal(again.slip.dupOf, '05122026-1');
  // once the first bill is voided, its slip is free again
  await call('POST', '/api/sales', { sales: [{ ...s1, void: true, voidBy: 'ພອຍ', slip: { qr: 'IB132TESTREF' } }] }, owner);
  assert.equal((await call('GET', '/api/slips/check?qr=IB132TESTREF', null, staff)).json.usedBy, '05122026-2');
});

