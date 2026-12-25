/* DuayChai Station POS: app logic.
   Flow: log in → menu → customize → order → checkout (cash / card / LaoQR) → done (+ receipt).
   Manage screen: today's orders (reprint / void), sales report (owner), settings (owner).
   Starting shop data is in js/data.js; the owner's saved settings and all sales live on this device. */
(function () {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const kip = (n) => (n < 0 ? '−' : '') + '₭' + Math.round(Math.abs(n)).toLocaleString('en-US');
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  /* The public demo (GitHub Pages) saves nothing: settings and sales stay in memory and are gone when
     the page closes or reloads. Anything an older demo saved in this browser is removed. */
  const DEMO = /\.github\.io$/.test(location.hostname);
  const memory = new Map();
  const box = DEMO ? {
    getItem: (k) => memory.has(k) ? memory.get(k) : null,
    setItem: (k, v) => { memory.set(k, v); },
    removeItem: (k) => { memory.delete(k); }
  } : null;
  const disk = () => box || localStorage;         // looked up on each use: a blocked localStorage throws
  const store = {
    get(k, d) { try { const v = disk().getItem('dcs:' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { disk().setItem('dcs:' + k, JSON.stringify(v)); return true; } catch (e) { return false; } },
    del(k) { disk().removeItem('dcs:' + k); }
  };
  if (DEMO) {
    try { Object.keys(localStorage).filter(k => k.startsWith('dcs:')).forEach(k => localStorage.removeItem(k)); } catch (e) {}
    try { indexedDB.deleteDatabase('duaychai-pos'); } catch (e) {}
  }
  // drawn icons for controls (typed glyphs like − ✕ ⌫ fall back to another font)
  const ICON = {
    minus: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12h12"/></svg>',
    plus: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6v12M6 12h12"/></svg>',
    del: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5h10a1.5 1.5 0 0 1 1.5 1.5v11A1.5 1.5 0 0 1 19 19H9l-6-7z"/><path d="M12 9.5l5 5M17 9.5l-5 5"/></svg>'
  };
  const iconBtn = (cls, icon, label) => { const b = el('button', cls); b.type = 'button'; b.innerHTML = ICON[icon]; b.setAttribute('aria-label', label); return b; };
  const toast = (msg) => { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2200); };
  const pad2 = (n) => String(n).padStart(2, '0');
  const dayKey = (d = new Date()) => d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  const timeStr = (t) => { const d = new Date(t); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); };
  const dateStr = (t) => { const d = new Date(t); return pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1) + '/' + d.getFullYear(); };
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  // Fields that bring up the on-screen keyboard (not buttons, checkboxes, file pickers or date/month pickers).
  const NO_KEYBOARD = /^(button|submit|reset|checkbox|radio|file|range|color|date|month|time|datetime-local|week|image|hidden)$/;
  const isTypingField = (n) => !!n && (n.tagName === 'TEXTAREA' || n.isContentEditable || (n.tagName === 'INPUT' && !NO_KEYBOARD.test(n.type)));

  // iPad keeps the keyboard up when you tap anything that is not a text field. Close it the way a native app does:
  // tapping outside the field, or pressing return in a one-line field, takes the focus away.
  document.addEventListener('pointerdown', (e) => {
    const a = document.activeElement;
    if (!isTypingField(a) || a === e.target || a.contains(e.target)) return;
    const t = e.target.closest ? e.target.closest('input, textarea, select, label, [contenteditable]') : null;
    if (t && (isTypingField(t) || t.tagName === 'SELECT' || t.tagName === 'LABEL')) return;   // moving to another field: let it take focus
    a.blur();
  }, true);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing && e.target.tagName === 'INPUT' && isTypingField(e.target)) e.target.blur();
  });

  /* ---------------- Shop config (editable in Settings, saved on this device) ---------------- */
  const DEFAULT_PIN = '123456';
  const PIN_LEN = 6;                              // new PINs; older ones may still be 4 digits
  const DEFAULTS = { shop: SHOP, staff: STAFF, categories: CATEGORIES, options: OPTIONS, shot: SHOT, menu: MENU };
  function loadConfig() {
    const c = clone(DEFAULTS), saved = store.get('config', null);
    if (!saved) return c;
    Object.assign(c, saved);
    c.shop = Object.assign(clone(SHOP), saved.shop || {});
    (c.staff || []).forEach(s => { delete s.salt; delete s.check; });   // older versions cached everyone's PIN hash here
    return c;
  }
  let cfg = loadConfig();
  let shopQR = store.get('qr', null);            // data URL of the shop's LaoQR image

  /* ---------------- Sales database (IndexedDB on this device) ---------------- */
  const demoDb = () => {                           // same calls as below, in memory
    const sales = new Map(), expenses = new Map();
    const range = (m, a, b) => [...m.values()].filter(x => x.day >= a && x.day <= b).map(clone);
    return {
      put: async (s) => { sales.set(s.id, clone(s)); },
      byDay: async (day) => range(sales, day, day),
      range: async (a, b) => range(sales, a, b),
      all: async () => [...sales.values()].map(clone),
      del: async (id) => { sales.delete(id); },
      expPut: async (e) => { expenses.set(e.id, clone(e)); },
      expRange: async (a, b) => range(expenses, a, b),
      expDel: async (id) => { expenses.delete(id); }
    };
  };
  const db = DEMO ? demoDb() : (() => {
    let opening = null;
    const open = () => opening || (opening = new Promise((res, rej) => {
      const r = indexedDB.open('duaychai-pos', 2);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains('sales')) d.createObjectStore('sales', { keyPath: 'id' }).createIndex('day', 'day');
        if (!d.objectStoreNames.contains('expenses')) d.createObjectStore('expenses', { keyPath: 'id' }).createIndex('day', 'day');
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => { opening = null; rej(r.error); };
    }));
    const run = (mode, fn, store = 'sales') => open().then(d => new Promise((res, rej) => {
      const t = d.transaction(store, mode), req = fn(t.objectStore(store));
      t.oncomplete = () => res(req && req.result);
      t.onerror = t.onabort = () => rej(t.error);
    }));
    return {
      put: (sale) => run('readwrite', s => s.put(sale)),
      byDay: (day) => run('readonly', s => s.index('day').getAll(day)),
      range: (a, b) => run('readonly', s => s.index('day').getAll(IDBKeyRange.bound(a, b))),
      all: () => run('readonly', s => s.getAll()),
      del: (id) => run('readwrite', s => s.delete(id)),
      expPut: (e) => run('readwrite', s => s.put(e), 'expenses'),
      expRange: (a, b) => run('readonly', s => s.index('day').getAll(IDBKeyRange.bound(a, b)), 'expenses'),
      expDel: (id) => run('readwrite', s => s.delete(id), 'expenses')
    };
  })();
  // ask the browser to keep our data (an installed home-screen app is kept anyway)
  if (!DEMO && navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  /* ---------------- State ---------------- */
  const state = {
    staff: store.get('staff', null),        // signed-in staff id
    seq: store.get('seq', { day: '', n: 1 }),     // today's bill count: bills read 03122026-1, 03122026-2 …
    category: 'all', query: '',
    mode: 'dine', ref: '',                  // dine-in table number / takeaway customer name
    lines: [],                              // { key, id, opts:{temp,size,sweet,milk}, shots, note, qty }
    method: 'cash', cash: ''
  };
  const itemById = (id) => cfg.menu.find(m => m.id === id);
  // a drink's picture: the owner's own photo first, otherwise the default photo that ships with the app
  // (the owner chooses drawn artwork or stock photos for drinks without their own photo)
  const photoOf = (id) => store.get('img:' + id, null) ||
    (cfg.shop.menuLook === 'photo' && typeof MENU_PHOTOS !== 'undefined' && MENU_PHOTOS[id]) || null;
  const artOf = (item) => typeof drinkArt === 'function' ? drinkArt(item) : '';
  const staffById = (id) => cfg.staff.find(s => s.id === id);
  const me = () => staffById(state.staff);
  const isOwner = () => (me() || {}).role === 'owner';
  const METHOD_NAME = { cash: 'ເງິນສົດ', card: 'ບັດ', qr: 'LaoQR' };

  /* ---------------- Cloud server (server/server.js) ----------------
     When the app is opened from the server, the server is the database: staff, menu, settings and
     every sale live there. The iPad keeps a short queue so checkout still works when the internet
     drops: a sale is saved on the iPad first, then sent to the server (again later if offline). */
  const cloud = {
    on: store.get('server', false),           // this app is served by our server
    online: navigator.onLine,
    tokens: store.get('tokens', {}),          // staff id → login token (kept so the queue can sync after a staff switch)
    pending: 0, dirty: true
  };
  async function api(method, path, body, token) {
    if (token === undefined) token = cloud.tokens[state.staff] || Object.values(cloud.tokens)[0];
    const r = await fetch('api/' + path, {
      method, cache: 'no-store',
      headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}),
      body: body ? JSON.stringify(body) : undefined
    });
    let data = null; try { data = await r.json(); } catch (e) {}
    if (r.status === 401 && token) {                              // expired or PIN changed: forget that token
      for (const k in cloud.tokens) if (cloud.tokens[k] === token) delete cloud.tokens[k];
      store.set('tokens', cloud.tokens);
    }
    if (!r.ok) throw Object.assign(new Error((data && data.error) || r.statusText), { status: r.status, data });
    cloud.online = true;
    return data;
  }
  /* Offline log-in: after someone logs in online, this iPad keeps its own slow check of their PIN
     (PBKDF2, made here, never sent anywhere), so they can log in again without internet.
     Never for owners: the owner area needs internet anyway, and an owner check on an iPad could be attacked. */
  const offline = store.get('offline', {});      // staff id → { salt, check, tag }
  const hex = (buf) => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
  async function pinHash(pin, salt) {
    if (!(window.crypto && crypto.subtle)) throw new Error('needs https');   // plain http on a LAN: no offline PIN check
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
    return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 150000 }, key, 256));
  }
  async function rememberOffline(st, pin) {
    try {
      if (st.role === 'owner') { delete offline[st.id]; }
      else { const salt = hex(crypto.getRandomValues(new Uint8Array(16))); offline[st.id] = { salt, check: await pinHash(pin, salt), tag: st.pinTag }; }
      store.set('offline', offline);
    } catch (e) {}
  }
  function forgetStaleOffline() {                // PIN changed, became owner, or removed: drop that check
    let changed = false;
    for (const id of Object.keys(offline)) {
      const s = staffById(id);
      if (!s || s.role === 'owner' || (s.pinTag && s.pinTag !== offline[id].tag)) { delete offline[id]; changed = true; }
    }
    if (changed) store.set('offline', offline);
  }
  function adoptNextNo(n) {                                       // keep the day's count in step with other iPads
    if (!n || n.day !== dayKey()) return;
    todaySeq(); state.seq.n = Math.max(state.seq.n, n.no); store.set('seq', state.seq);
  }
  async function pullConfig() {
    const r = await api('GET', 'config?day=' + dayKey());
    cfg = Object.assign(clone(DEFAULTS), r.config);
    cfg.shop = Object.assign(clone(SHOP), r.config.shop || {});
    store.set('config', cfg);
    shopQR = r.qr || null;
    if (shopQR) store.set('qr', shopQR); else try { store.del('qr'); } catch (e) {}
    adoptNextNo(r.nextNo);
    forgetStaleOffline();
  }
  async function pullImages() {
    try {
      const r = await api('GET', 'images');
      Object.entries(r.images).forEach(([id, url]) => store.set('img:' + id, url));
      // photos removed on the server (back to the default) are forgotten on this iPad too
      cfg.menu.forEach(m => { if (!r.images[m.id] && store.get('img:' + m.id, null)) try { store.del('img:' + m.id); } catch (e) {} });
      if (!$('#screen-pos').hidden) renderCards();
    } catch (e) {}
  }
  let syncing = false;
  async function syncSales() {
    if (!cloud.on || syncing) return;
    syncing = true; cloud.dirty = false;
    try {
      const all = await db.all();
      const todo = all.filter(s => s.synced !== true);
      cloud.pending = todo.length;
      for (let i = 0; i < todo.length && Object.keys(cloud.tokens).length; i += 200) {
        const batch = todo.slice(i, i + 200);
        const r = await api('POST', 'sales', { sales: batch, today: dayKey() });
        const ok = new Set(r.ids);
        for (const s of batch) if (ok.has(s.id)) {
          s.synced = true;
          if (s.slip && s.slip.photo) { delete s.slip.photo; s.slip.hasPhoto = true; }   // the server keeps the slip photo
          await db.put(s); cloud.pending--;
        }
        adoptNextNo(r.nextNo);
      }
      // the server keeps the history; the iPad only keeps the last 45 days
      const old = Date.now() - 45 * 864e5;
      for (const s of all) if (s.synced === true && s.at < old) await db.del(s.id);
    } catch (e) { if (!e.status) cloud.online = false; }
    syncing = false; renderSync();
    if (!$('#screen-pos').hidden) renderOrder();
  }
  function renderSync() {
    const b = $('#sync-status');
    if (!cloud.on) { b.hidden = true; return; }
    b.hidden = false;
    const noLogin = cloud.pending && !Object.keys(cloud.tokens).length;
    b.textContent = noLogin ? '⚠ ຕ້ອງເຂົ້າລະບົບອອນລາຍ ເພື່ອສົ່ງ ' + cloud.pending + ' ບິນ'
      : cloud.pending ? (cloud.online ? '⟳ ກຳລັງສົ່ງ ' : '○ ອອບລາຍ · ລໍຖ້າສົ່ງ ') + cloud.pending + ' ບິນ'
      : cloud.online ? '● ເຊື່ອມຕໍ່ cloud ແລ້ວ' : '○ ອອບລາຍ · ຂາຍຕໍ່ໄດ້ ແລະ ຈະສົ່ງຂໍ້ມູນເມື່ອມີອິນເຕີເນັດ';
    b.className = 'sync' + (cloud.pending || !cloud.online ? ' warn-text' : '');
  }
  // read sales for a date range: from the server when online (+ anything still waiting on this iPad)
  async function loadSales(from, to) {
    const local = await db.range(from, to).catch(() => []);
    if (!cloud.on) return { sales: local, live: true };
    try {
      const r = await api('GET', 'sales?from=' + from + '&to=' + to);
      const waiting = local.filter(s => s.synced !== true);
      const ids = new Set(waiting.map(s => s.id));
      renderSync();
      return { sales: r.sales.filter(s => !ids.has(s.id)).concat(waiting), live: true };
    } catch (e) {
      if (!e.status) { cloud.online = false; renderSync(); }
      return { sales: local, live: false };
    }
  }
  const offlineNote = () => el('p', 'warn', 'ອອບລາຍ: ສະແດງສະເພາະບິນທີ່ຢູ່ໃນ iPad ເຄື່ອງນີ້. ເຊື່ອມຕໍ່ອິນເຕີເນັດເພື່ອເບິ່ງຂໍ້ມູນທັງໝົດຈາກ cloud.');

  function show(screen) {
    $$('.screen').forEach(s => { s.hidden = s.id !== 'screen-' + screen; });
    if (screen === 'login' || screen === 'pos') setTimeout(() => { if (typeof maybeReload === 'function') maybeReload(); }, 0);
    document.body.classList.toggle('on-pos', screen === 'pos');   // tablet: pin the selling screen, only its boxes scroll
    window.scrollTo(0, 0);
  }

  /* ---------------- Pricing ---------------- */
  function choice(group, id) { return cfg.options[group].choices.find(c => c.id === id) || cfg.options[group].choices[0]; }
  function unitPrice(line) {
    const item = itemById(line.id);
    let p = item.price;
    item.opts.forEach(g => { p += choice(g, line.opts[g]).add; });
    return p + (line.shots || 0) * cfg.shot.price;
  }
  const lineTotal = (l) => unitPrice(l) * l.qty;
  const orderTotal = () => state.lines.reduce((s, l) => s + lineTotal(l), 0);
  const orderCount = () => state.lines.reduce((s, l) => s + l.qty, 0);
  const vatOf = (total) => Math.round(total * cfg.shop.vatRate / (1 + cfg.shop.vatRate));
  function defaults(item) {
    const o = {};
    item.opts.forEach(g => { const G = cfg.options[g]; if (G && G.choices.length) o[g] = (G.choices[G.defaultIndex || 0] || G.choices[0]).id; });
    return o;
  }
  // "ເຢັນ · M · ນົມໂອ໊ດ": temperature and size always; other groups only when not the default choice
  function optSummary(line) {
    const item = itemById(line.id), parts = [];
    item.opts.forEach(g => {
      const G = cfg.options[g]; if (!G || !G.choices.length) return;
      const c = choice(g, line.opts[g]), def = G.choices[G.defaultIndex || 0] || G.choices[0];
      if (g === 'temp') parts.push(c.name);
      else if (g === 'size') parts.push(c.short || c.name.split(' · ')[0]);
      else if (c.id !== def.id) parts.push(g === 'sweet' ? 'ຫວານ ' + c.name : c.name);
    });
    if (line.shots) parts.push('+' + line.shots + ' ຊັອດ');
    if (line.note) parts.push('“' + line.note + '”');
    return parts.join(' · ');
  }
  // bill numbers: date + the day's count, e.g. 03122026-1 (old bills keep their #1001 style number)
  function todaySeq() { const t = dayKey(); if (state.seq.day !== t) { state.seq = { day: t, n: 1 }; store.set('seq', state.seq); } return state.seq.n; }
  const codeFor = (day, n) => day.slice(8, 10) + day.slice(5, 7) + day.slice(0, 4) + '-' + n;
  const nextCode = () => codeFor(dayKey(), todaySeq());
  const billNo = (sale) => sale.code || '#' + sale.no;
  const keyOf = (l) => [l.id, JSON.stringify(l.opts), l.shots || 0, l.note || ''].join('|');

  /* ================= 1. LOG IN ================= */
  let pin = '', pickedStaff = store.get('lastStaff', null) || state.staff || (cfg.staff[0] || {}).id;
  let fails = 0, lockedUntil = 0;
  const allDefaultPins = () => cfg.staff.length > 0 && cfg.staff.every(s => cloud.on ? s.isDefaultPin : s.pin === DEFAULT_PIN);
  function renderStaff() {
    const box = $('#staff-list'); box.innerHTML = '';
    if (!staffById(pickedStaff)) pickedStaff = (cfg.staff[0] || {}).id;
    cfg.staff.forEach(s => {
      const b = el('button'); b.type = 'button'; b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', s.id === pickedStaff);
      b.append(el('span', 'ini', s.name.charAt(0)), el('span', '', s.name));
      b.addEventListener('click', () => { pickedStaff = s.id; pin = ''; renderStaff(); renderDots(); setPinMsg(); });
      box.appendChild(b);
    });
  }
  const pinLen = () => { const s = staffById(pickedStaff) || {}; return cloud.on ? (s.pinLen || PIN_LEN) : ((s.pin || '').length || PIN_LEN); };
  function renderDots() {
    const box = $('#pin-dots'), n = pinLen();
    if (box.children.length !== n) box.innerHTML = '<i></i>'.repeat(n);
    $('#pin-hint').textContent = 'ເລືອກຊື່ ແລ້ວໃສ່ລະຫັດ PIN ' + n + ' ຕົວ';
    $$('#pin-dots i').forEach((d, i) => d.classList.toggle('on', i < pin.length));
  }
  function setPinMsg(err) {
    const m = $('#pin-msg');
    const wait = Math.ceil((lockedUntil - Date.now()) / 1000);
    if (wait > 0) { m.textContent = 'ໃສ່ຜິດຫຼາຍເທື່ອ, ລໍຖ້າ ' + wait + ' ວິນາທີ'; m.classList.add('err'); return; }
    m.textContent = typeof err === 'string' ? err : err ? 'ລະຫັດ PIN ບໍ່ຖືກຕ້ອງ, ລອງໃໝ່'
      : allDefaultPins() ? 'PIN ເລີ່ມຕົ້ນ ' + DEFAULT_PIN + ' · ປ່ຽນໄດ້ໃນ ຈັດການ → ຕັ້ງຄ່າ' : '';
    m.classList.toggle('err', !!err);
  }
  function pinKey(k) {
    if (Date.now() < lockedUntil) return;
    if (k === 'clear') pin = '';
    else if (k === 'back') pin = pin.slice(0, -1);
    else if (pin.length < pinLen()) pin += k;
    setPinMsg(); renderDots();
    if (pin.length === pinLen()) setTimeout(checkPin, 120);     // checks automatically after the last digit
  }
  function lockFor(sec) {
    lockedUntil = Date.now() + sec * 1000;
    const tick = setInterval(() => { setPinMsg(); if (Date.now() >= lockedUntil) clearInterval(tick); }, 1000);
  }
  let checking = false;
  async function checkPin() {
    if (checking) return;
    checking = true;
    const s = staffById(pickedStaff), entered = pin;
    let ok = false, msg = true, online = false;
    if (cloud.on) {
      try {                                                     // the server checks the PIN
        const device = Object.values(cloud.tokens)[0];          // a signed-in iPad skips the per-name lock
        const r = await api('POST', 'login', { staffId: pickedStaff, pin: entered, device }, null);
        cloud.tokens[r.staff.id] = r.token; store.set('tokens', cloud.tokens);
        ok = true; online = true;
        rememberOffline(r.staff, entered);
      } catch (e) {
        if (e.status === 429) { lockFor((e.data && e.data.wait) || 30); msg = ''; }
        else if (!e.status) {                                   // no internet: this iPad's own check, if this person logged in here before
          cloud.online = false;
          const o = s && s.role !== 'owner' && offline[s.id];
          let hash = null;
          try { if (o) hash = await pinHash(entered, o.salt); } catch (err) {}
          if (hash) ok = hash === o.check;
          else msg = s && s.role === 'owner' ? 'ເຈົ້າຂອງຮ້ານຕ້ອງເຂົ້າລະບົບແບບອອນລາຍ: ກວດອິນເຕີເນັດ ແລ້ວລອງໃໝ່'
            : 'ເຊື່ອມຕໍ່ເຊີບເວີບໍ່ໄດ້: ກວດອິນເຕີເນັດ ແລ້ວລອງໃໝ່';
        }
      }
    } else ok = !!s && entered === s.pin;
    checking = false;
    if (ok) {
      fails = 0;
      state.staff = s.id; store.set('staff', s.id); store.set('lastStaff', s.id);
      pin = ''; renderDots(); openPos();
      if (online) { pullConfig().then(() => { if (!$('#screen-pos').hidden) openPos(); }).catch(() => {}); pullImages(); cloud.dirty = true; syncSales(); }
      renderSync();
    } else {                                                    // wrong PIN: clear the dots, red message
      const dots = $('#pin-dots'); dots.classList.add('bad');
      setTimeout(() => { dots.classList.remove('bad'); pin = ''; renderDots(); }, 380);
      if (msg === true && !cloud.on && ++fails >= 5) { fails = 0; lockFor(30); }   // 5 wrong in a row: wait 30 seconds
      setPinMsg(msg);
    }
  }
  function buildPad(box, keys, onKey) {
    keys.forEach(([k, label, aria]) => {
      const b = el('button', '', label === '⌫' ? null : label); b.type = 'button'; if (aria) b.setAttribute('aria-label', aria);
      if (label === '⌫') b.innerHTML = ICON.del;
      b.addEventListener('click', () => onKey(k)); box.appendChild(b);
    });
  }
  const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => [d, d]);
  buildPad($('#pin-pad'), [...DIGITS, ['clear', 'ລ້າງ'], ['0', '0'], ['back', '⌫', 'ລຶບ']], pinKey);
  document.addEventListener('keydown', (e) => {                // keyboard works on the PIN screen too
    if ($('#screen-login').hidden) return;
    if (/^\d$/.test(e.key)) pinKey(e.key);
    else if (e.key === 'Backspace') pinKey('back');
  });
  function logout() {
    state.staff = null; store.set('staff', null);
    closeOrderSheet(); closeDish(); renderStaff(); setPinMsg(); show('login');
  }
  // Lock: ask for the PIN again. The order in progress is kept for after the PIN.
  function lock() {
    if (!$('#screen-login').hidden) return;
    if (!$('#sheet').hidden) closeSheet();
    hideTip();
    if (state.staff) pickedStaff = state.staff;
    pin = ''; renderDots();
    logout();
  }
  // Coming back from another app (or the iPad screen turned off) asks for the PIN after the owner's delay.
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    const after = cfg.shop.lockAfter == null ? 60 : +cfg.shop.lockAfter;
    if (hiddenAt && Date.now() - hiddenAt >= after * 1000) lock();
    hiddenAt = 0;
  });

  /* ================= 2. MENU ================= */
  function openPos() {
    const s = me();
    if (!s) { logout(); return; }
    $('#avatar').textContent = s.name.charAt(0);
    $('#manage').hidden = s.role !== 'owner';                     // the Manage page is for owners only
    show('pos'); renderCats(); renderCards(); renderOrder();
  }
  $('#logout').addEventListener('click', logout);

  // category icons: one line style, same stroke as the owner sidebar; new categories get the cup
  const CUP = '<path d="M5 9h12v4a5 5 0 0 1-5 5h-2a5 5 0 0 1-5-5z"/><path d="M17 10h1.5a2.5 2.5 0 0 1 0 5H17"/><path d="M4 21h15"/>';
  const CAT_ICONS = {
    all: '<rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/><rect x="13" y="13" width="7" height="7" rx="2"/>',
    espresso: CUP + '<path d="M9.5 2.5c-.8.8.8 1.7 0 2.5M12.5 2.5c-.8.8.8 1.7 0 2.5"/>',
    slowbar: '<path d="M4 3.5h16l-5.5 7h-5z"/><path d="M12 10.5v2.5"/><path d="M7.5 15h9l-1 6h-7z"/>',
    tea: '<path d="M4 11h13v2.5a6 6 0 0 1-6 6h-1a6 6 0 0 1-6-6z"/><path d="M17 12h1.5a2.5 2.5 0 0 1 0 5H17"/><path d="M10 3.5c3.2 0 4.5 2 4.5 4.5-3.2 0-4.5-2-4.5-4.5z"/>',
    special: '<path d="M11 3l1.9 5.1L18 10l-5.1 1.9L11 17l-1.9-5.1L4 10l5.1-1.9z"/><path d="M18.5 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/>'
  };
  const catIcon = (id) => '<svg viewBox="0 0 24 24" aria-hidden="true">' + (CAT_ICONS[id] || CUP) + '</svg>';
  function renderCats() {
    [$('#side-cats'), $('#chip-cats')].forEach((box, isChip) => {
      box.innerHTML = '';
      cfg.categories.forEach(c => {
        const b = el('button'); b.type = 'button'; b.setAttribute('aria-pressed', c.id === state.category);
        if (!isChip) { const ic = el('span', 'cat-ic'); ic.innerHTML = catIcon(c.id); b.appendChild(ic); }
        b.appendChild(el('span', '', c.name));
        b.addEventListener('click', () => { state.category = c.id; renderCats(); renderCards(); });
        box.appendChild(b);
      });
    });
  }
  $('#search').addEventListener('input', (e) => { state.query = e.target.value.trim().toLowerCase(); renderCards(); });

  const CAM_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-2.5h6L17 8h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>';
  function renderCards() {
    const box = $('#cards'); box.innerHTML = '';
    const list = cfg.menu.filter(m => !m.off && (state.category === 'all' || m.cat === state.category) &&
      (!state.query || (m.name + ' ' + m.desc + ' ' + m.id).toLowerCase().includes(state.query)));
    $('#no-results').hidden = list.length > 0; box.hidden = !list.length;
    list.forEach(item => {
      const card = el('div', 'dcard'); card.tabIndex = 0; card.setAttribute('role', 'button');
      card.setAttribute('aria-label', item.name + ' ' + kip(item.price));
      // photo drop zone: drop or browse a menu photo (saved on this device)
      // tapping the card opens the drink; only "browse files" (or dropping a file) changes the photo
      const drop = el('div', 'drop');
      // no photo yet: the drink's first letter; the owner sets photos in Manage → Menu
      const initial = (item.name.replace(/^[ເແໂໄໃ]/, '').charAt(0) || '?');
      drop.innerHTML = '<span class="ph" aria-hidden="true">' + esc(initial) + '</span>';
      const img = photoOf(item.id);
      if (img) { drop.style.backgroundImage = `url(${img})`; drop.classList.add('has-img'); }
      else { const art = artOf(item); if (art) { drop.innerHTML = art; drop.classList.add('has-art'); } }

      const body = el('div', 'dbody');
      body.append(el('b', '', item.name), el('span', 'desc', item.desc), el('span', 'price', kip(item.price)));
      card.append(drop, body);
      const n = state.lines.filter(l => l.id === item.id).reduce((s, l) => s + l.qty, 0);
      if (n) card.appendChild(el('span', 'badge', n));
      card.addEventListener('click', () => openSheet(item));
      card.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openSheet(item); } });
      box.appendChild(card);
    });
  }
  // resize a picked image and return it as a data URL
  function readImage(file, maxSide, type, cb) {
    const reader = new FileReader();
    reader.onload = () => {
      const im = new Image();
      im.onload = () => {
        const s = Math.min(1, maxSide / Math.max(im.width, im.height));
        const c = document.createElement('canvas'); c.width = Math.round(im.width * s); c.height = Math.round(im.height * s);
        const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
        g.drawImage(im, 0, 0, c.width, c.height);
        cb(c.toDataURL(type, 0.85));
      };
      im.src = reader.result;
    };
    reader.readAsDataURL(file);
  }
  /* ================= 3. CUSTOMIZE SHEET ================= */
  let draft = null, editingKey = null, lastFocus = null;
  function openSheet(item, line) {
    lastFocus = document.activeElement;
    editingKey = line ? line.key : null;
    draft = line ? { id: line.id, opts: { ...line.opts }, shots: line.shots || 0, note: line.note || '', qty: line.qty }
                 : { id: item.id, opts: defaults(item), shots: 0, note: '', qty: 1 };
    $('#sheet-title').textContent = item.name;
    $('#sheet-sub').textContent = (item.desc ? item.desc + ' · ' : '') + 'ເລີ່ມ ' + kip(item.price);
    const body = $('#sheet-body'); body.innerHTML = '';
    item.opts.forEach(g => {
      if (!cfg.options[g] || !cfg.options[g].choices.length) return;
      const grp = el('div', 'ogroup'); grp.appendChild(el('p', '', cfg.options[g].label));
      const chips = el('div', 'chips');
      cfg.options[g].choices.forEach(c => {
        const b = el('button'); b.type = 'button'; b.dataset.group = g; b.dataset.id = c.id;
        b.append(c.name); if (c.add) b.appendChild(el('small', '', '+' + kip(c.add)));
        b.addEventListener('click', () => { draft.opts[g] = c.id; syncSheet(); });
        chips.appendChild(b);
      });
      grp.appendChild(chips); body.appendChild(grp);
    });
    if (item.shot) {
      const row = el('div', 'shots');
      const lbl = el('div'); lbl.append(el('p', '', cfg.shot.label)); lbl.appendChild(el('span', 'muted small', '+' + kip(cfg.shot.price) + ' ຕໍ່ຊັອດ'));
      lbl.firstChild.style.margin = '0';
      const st = el('div', 'stepper');
      const minus = iconBtn('', 'minus', 'ຫຼຸດຊັອດ'), num = el('span', '', '0'), plus = iconBtn('', 'plus', 'ເພີ່ມຊັອດ');
      num.id = 'shots';
      minus.addEventListener('click', () => { draft.shots = Math.max(0, draft.shots - 1); syncSheet(); });
      plus.addEventListener('click', () => { draft.shots = Math.min(cfg.shot.max, draft.shots + 1); syncSheet(); });
      st.append(minus, num, plus); row.append(lbl, st); body.appendChild(row);
    }
    const ng = el('div', 'ogroup'); ng.appendChild(el('p', '', 'ໝາຍເຫດ'));
    const note = el('input', 'field'); note.placeholder = 'ເຊັ່ນ: ນ້ຳກ້ອນໜ້ອຍ'; note.value = draft.note; note.maxLength = 60;
    note.addEventListener('input', () => { draft.note = note.value.trim(); });
    ng.appendChild(note); body.appendChild(ng);
    syncSheet();
    $('#sheet').hidden = false; $('#sheet-scrim').hidden = false;
    $('#sheet-close').focus();
  }
  function syncSheet() {
    $$('#sheet-body .chips button').forEach(b => b.setAttribute('aria-pressed', draft.opts[b.dataset.group] === b.dataset.id));
    const s = $('#shots'); if (s) s.textContent = draft.shots;
    $('#qty').textContent = draft.qty;
    $('#sheet-add').textContent = (editingKey ? 'ອັບເດດ' : 'ເພີ່ມ') + ' · ' + kip(unitPrice(draft) * draft.qty);
  }
  function closeSheet() {
    $('#sheet').hidden = true; $('#sheet-scrim').hidden = true; draft = null;
    // Give focus back for keyboard users, but never to a text field: on iPad that pops the keyboard up again.
    if (lastFocus && !isTypingField(lastFocus)) lastFocus.focus();
  }
  $('#qty-minus').addEventListener('click', () => { draft.qty = Math.max(1, draft.qty - 1); syncSheet(); });
  $('#qty-plus').addEventListener('click', () => { draft.qty = Math.min(99, draft.qty + 1); syncSheet(); });
  $('#sheet-close').addEventListener('click', closeSheet);
  $('#sheet-scrim').addEventListener('click', closeSheet);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#sheet').hidden) closeSheet(); });
  $('#sheet-add').addEventListener('click', () => {
    const line = { id: draft.id, opts: draft.opts, shots: draft.shots, note: draft.note, qty: draft.qty };
    line.key = keyOf(line);
    if (editingKey) state.lines = state.lines.filter(l => l.key !== editingKey);
    const same = state.lines.find(l => l.key === line.key);       // same drink + same options: one line
    if (same) same.qty += line.qty; else state.lines.push(line);
    toast((editingKey ? 'ອັບເດດ ' : 'ເພີ່ມ ') + itemById(line.id).name);
    closeSheet(); renderOrder(); renderCards();
  });

  /* ================= 4. CURRENT ORDER ================= */
  $$('.segment button').forEach(b => b.addEventListener('click', () => {
    state.mode = b.dataset.mode; state.ref = '';
    $$('.segment button').forEach(x => x.setAttribute('aria-pressed', x === b));
    const ref = $('#order-ref'); ref.value = '';
    ref.placeholder = state.mode === 'dine' ? 'ເລກໂຕະ' : 'ຊື່ລູກຄ້າ';
    ref.setAttribute('aria-label', ref.placeholder);
    ref.inputMode = state.mode === 'dine' ? 'numeric' : 'text';
  }));
  $('#order-ref').inputMode = 'numeric';
  $('#order-ref').addEventListener('input', (e) => { state.ref = e.target.value.trim(); });
  $('#clear-order').addEventListener('click', () => {
    if (!state.lines.length) return;
    state.lines = []; renderOrder(); renderCards(); toast('ລ້າງອໍເດີແລ້ວ');
  });

  function renderOrder() {
    const s = me() || {};
    const count = orderCount(), total = orderTotal();
    $('#head-sub').textContent = 'ບິນ ' + nextCode() + ' · ພະນັກງານ ' + s.name;
    $('#order-sub').textContent = nextCode() + ' · ' + count + ' ລາຍການ';
    const box = $('#lines'); box.innerHTML = '';
    if (!state.lines.length) box.appendChild(el('p', 'empty-order', 'ຍັງບໍ່ມີລາຍການ: ກົດເຄື່ອງດື່ມເພື່ອເພີ່ມ'));
    state.lines.forEach(l => {
      const item = itemById(l.id);
      const row = el('div', 'line');
      const head = el('div', 'row'); head.append(el('b', '', item.name), el('span', '', kip(lineTotal(l))));
      const opts = el('div', 'opts', optSummary(l));
      const ctl = el('div', 'ctl');
      const minus = iconBtn('round', 'minus', 'ຫຼຸດ ' + item.name), qty = el('span', '', l.qty), plus = iconBtn('round', 'plus', 'ເພີ່ມ ' + item.name), rm = el('button', 'rm', 'ລຶບ');
      rm.type = 'button';
      minus.addEventListener('click', (e) => { e.stopPropagation(); if (l.qty > 1) l.qty--; else state.lines.splice(state.lines.indexOf(l), 1); renderOrder(); renderCards(); });
      plus.addEventListener('click', (e) => { e.stopPropagation(); l.qty = Math.min(99, l.qty + 1); renderOrder(); renderCards(); });
      rm.addEventListener('click', (e) => { e.stopPropagation(); state.lines.splice(state.lines.indexOf(l), 1); renderOrder(); renderCards(); });
      ctl.append(minus, qty, plus, rm);
      row.append(head, opts, ctl);
      row.addEventListener('click', () => openSheet(item, l));   // tap a line to edit it
      row.style.cursor = 'pointer';
      box.appendChild(row);
    });
    $('#sum-count').textContent = count + ' ລາຍການ';
    $('#sum-vat').textContent = kip(vatOf(total));
    $('#sum-total').textContent = kip(total);
    $('#charge').textContent = 'ເກັບເງິນ ' + kip(total);
    $('#charge').disabled = !count;
    $('#order-bar').hidden = !count;
    $('#bar-label').textContent = 'ເບິ່ງອໍເດີ · ' + count + ' ລາຍການ';
    $('#bar-total').textContent = kip(total);
    if (!count) closeOrderSheet();
  }
  // phone: the order opens as a bottom sheet from the bar
  function openOrderSheet() { $('#order-col').classList.add('open'); $('#order-scrim').hidden = false; }
  function closeOrderSheet() { $('#order-col').classList.remove('open'); $('#order-scrim').hidden = true; }
  $('#order-bar').addEventListener('click', openOrderSheet);
  $('#close-order').addEventListener('click', closeOrderSheet);
  $('#order-scrim').addEventListener('click', closeOrderSheet);

  /* ================= 5–6. CHECKOUT ================= */
  $('#charge').addEventListener('click', () => { closeOrderSheet(); openCheckout(); });
  const whereText = (mode, ref) => mode === 'dine' ? 'ກິນຢູ່ຮ້ານ' + (ref ? ' · ໂຕະ ' + ref : '') : 'ກັບບ້ານ' + (ref ? ' · ' + ref : '');
  function openCheckout() {
    const total = orderTotal();
    $('#co-sub').textContent = 'ບິນ ' + nextCode() + ' · ' + whereText(state.mode, state.ref);
    const box = $('#co-lines'); box.innerHTML = '';
    state.lines.forEach(l => {
      const r = el('div', 'co-line');
      const left = el('div'); left.append(l.qty + '× ' + itemById(l.id).name, el('small', '', optSummary(l)));
      r.append(left, el('span', '', kip(lineTotal(l)))); box.appendChild(r);
    });
    $('#co-count').textContent = orderCount() + ' ລາຍການ';
    $('#co-vat').textContent = kip(vatOf(total));
    $('#co-total').textContent = kip(total);
    $('#card-text').textContent = 'ໃສ່ຍອດ ' + kip(total) + ' ໃນເຄື່ອງຮູດບັດ. ກົດຢືນຢັນເມື່ອອະນຸມັດ.';
    $('#qr-amount').textContent = 'ສະແກນຈ່າຍ ' + kip(total);
    // the shop's own LaoQR (uploaded by the owner in Settings)
    $('#qr-img').hidden = !shopQR; if (shopQR) $('#qr-img').src = shopQR;
    $('#qr').hidden = !shopQR; $('#qr-missing').hidden = !!shopQR;
    // quick amounts: exact, next ₭10,000, next ₭100,000
    const q = $('#quick'); q.innerHTML = '';
    [...new Set([total, Math.ceil(total / 10000) * 10000, Math.ceil(total / 100000) * 100000, Math.ceil((total + 1) / 100000) * 100000])]
      .filter(v => v >= total).slice(0, 3).forEach((v, i) => {
        const b = el('button', '', (i === 0 ? 'ພໍດີ ' : '') + kip(v)); b.type = 'button';
        b.addEventListener('click', () => { state.cash = String(v); syncCash(); });
        q.appendChild(b);
      });
    state.cash = ''; resetSlip(); setMethod('cash'); syncCash();
    show('checkout');
  }
  buildPad($('#cash-pad'), [...DIGITS, ['000', '000'], ['0', '0'], ['back', '⌫', 'ລຶບ']], (k) => {
    if (k === 'back') state.cash = state.cash.slice(0, -1);
    else if (state.cash.length < 10) state.cash = (state.cash + k).replace(/^0+/, '');
    syncCash();
  });
  function syncCash() {
    const got = +state.cash || 0, total = orderTotal();
    $('#received').textContent = kip(got);
    const ch = $('#change'), enough = got >= total;
    ch.textContent = kip(Math.abs(got - total));
    $('#change-label').textContent = enough ? 'ເງິນທອນ' : 'ຍັງຂາດ';
    ch.parentElement.classList.toggle('short', !enough && got > 0);
    ch.parentElement.classList.toggle('ok', enough && got > 0);
    syncConfirm();                                                // confirm unlocks once enough cash
  }
  function setMethod(m) {
    state.method = m;
    $$('#screen-checkout .tabs button').forEach(b => b.setAttribute('aria-selected', b.dataset.method === m));
    $('#pay-cash').hidden = m !== 'cash'; $('#pay-card').hidden = m !== 'card'; $('#pay-qr').hidden = m !== 'qr';
    syncConfirm();
  }
  const slipNeeded = () => cfg.shop.slipRequired !== false;
  function syncConfirm() {
    const m = state.method, b = $('#confirm-pay');
    if (m === 'cash') b.disabled = (+state.cash || 0) < orderTotal();
    else if (m === 'qr' && slipNeeded()) b.disabled = !(slip && (slip.status === 'ok' || slip.status === 'override') && slip.paid >= orderTotal());
    else b.disabled = false;
  }

  /* ---- LaoQR slip check: photo of the customer's transfer slip; the QR on the slip is read from the photo
     and may be used on one bill only (BCEL One "One proof", Indochina Bank and other Lao bank slips). ---- */
  let slip = null, slipSeq = 0;                                   // { qr, photo, status: reading|ok|noqr|dup|override, usedBy }
  function resetSlip() { slip = null; slipSeq++; $('#slip-input').value = ''; $('#amt-input').value = ''; renderSlip(); }
  function renderSlip() {
    $('#slip-step').hidden = !slipNeeded();
    $('#slip-btn').hidden = !!slip; $('#slip-result').hidden = !slip;
    if (slip) {
      const st = $('#slip-status'), dt = $('#slip-detail'), box = $('#slip-result');
      $('#slip-thumb').src = slip.photo || '';
      box.className = 'slip-result ' + slip.status;
      st.textContent = { reading: 'ກຳລັງອ່ານ QR…', ok: '✓ ສະລິບໃໝ່, ບໍ່ຊ້ຳ', noqr: 'ບໍ່ພົບ QR ໃນຮູບ', dup: 'ສະລິບນີ້ໃຊ້ແລ້ວ', override: 'ບັນທຶກໂດຍບໍ່ມີ QR' }[slip.status];
      dt.textContent = slip.status === 'ok' ? slipLabel(slip.qr)
        : slip.status === 'noqr' ? 'ຖ່າຍໃໝ່ໃຫ້ເຫັນ QR ຊັດໆ ເຕັມກອບ'
        : slip.status === 'dup' ? 'ໃຊ້ໃນບິນ ' + slip.usedBy + ' ແລ້ວ: ຢ່າຮັບສະລິບນີ້'
        : slip.status === 'override' ? 'ເຈົ້າຂອງຮ້ານຈະເຫັນບິນນີ້ເພື່ອກວດ' : '';
      $('#slip-override').hidden = slip.status !== 'noqr';
    }
    renderSlipAmount();
    syncConfirm();
  }
  // The slip QR carries no amount, so the cashier confirms the amount on the slip before the sale can finish.
  // slip.amt: null (not answered) | 'yes' | 'no'; slip.paid: the amount on the slip.
  function renderSlipAmount() {
    const box = $('#slip-amt'), show = !!slip && (slip.status === 'ok' || slip.status === 'override');
    box.hidden = !show; if (!show) return;
    const total = orderTotal();
    $('#slip-amt-q').textContent = 'ຍອດໃນສະລິບ ' + kip(total) + ' ແມ່ນບໍ?';
    $('#amt-yes').setAttribute('aria-pressed', slip.amt === 'yes');
    $('#amt-no').setAttribute('aria-pressed', slip.amt === 'no');
    $('#amt-other').hidden = slip.amt !== 'no';
    const msg = $('#amt-msg'); msg.className = ''; msg.textContent = '';
    if (slip.amt === 'no' && slip.paid > 0) {
      if (slip.paid < total) { msg.className = 'bad'; msg.textContent = 'ຂາດ ' + kip(total - slip.paid) + ': ໃຫ້ລູກຄ້າໂອນເພີ່ມ ຫຼື ຊຳລະແບບອື່ນ'; }
      else if (slip.paid > total) { msg.className = 'over'; msg.textContent = 'ໂອນເກີນ ' + kip(slip.paid - total) + ': ເຈົ້າຂອງຮ້ານຈະເຫັນບິນນີ້'; }
      else msg.textContent = 'ຍອດກົງກັນ';
    }
  }
  $('#amt-yes').addEventListener('click', () => { if (!slip) return; slip.amt = 'yes'; slip.paid = orderTotal(); renderSlip(); });
  $('#amt-no').addEventListener('click', () => {
    if (!slip) return; slip.amt = 'no'; slip.paid = toInt($('#amt-input').value) || 0; renderSlip(); $('#amt-input').focus();
  });
  $('#amt-input').addEventListener('input', (e) => {
    if (!slip) return; const n = toInt(e.target.value);
    e.target.value = n ? n.toLocaleString('en-US') : ''; slip.paid = n; renderSlipAmount(); syncConfirm();
  });
  const shortRef = (qr) => qr.length > 34 ? qr.slice(0, 16) + '…' + qr.slice(-12) : qr;
  // What the slip QR says. BCEL One "One proof" uses EMV tag-length-value: tag 33 holds BCEL, the ticket
  // and the bill number. Indochina Bank's QR is the reference number itself (IB…).
  function parseTLV(t) { const o = {}; let i = 0; while (i + 4 <= t.length) { const id = t.substr(i, 2), n = +t.substr(i + 2, 2); if (isNaN(n)) break; o[id] = t.substr(i + 4, n); i += 4 + n; } return o; }
  function slipInfo(qr) {
    if (!qr) return null;
    try {
      const top = parseTLV(qr), inner = top['33'] ? parseTLV(top['33']) : null;
      if (inner && inner['00'] === 'BCEL') return { bank: 'BCEL One', ref: 'Ticket ' + (inner['03'] || '?') + (inner['04'] ? ' · ບິນ ' + inner['04'] : '') };
    } catch (e) {}
    if (/^IB[0-9A-Z]{10,}$/.test(qr)) return { bank: 'Indochina Bank', ref: qr };
    return { bank: '', ref: shortRef(qr) };
  }
  const slipLabel = (qr) => { const i = slipInfo(qr); return i ? (i.bank ? i.bank + ' · ' : '') + i.ref : ''; };
  $('#slip-retake').addEventListener('click', () => { resetSlip(); $('#slip-input').click(); });
  $('#slip-override').addEventListener('click', () => { if (slip) { slip.status = 'override'; renderSlip(); } });
  $('#slip-input').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) readSlip(f); });
  function loadImage(file) {
    return new Promise((res, rej) => { const url = URL.createObjectURL(file), im = new Image(); im.onload = () => { URL.revokeObjectURL(url); res(im); }; im.onerror = rej; im.src = url; });
  }
  // try the whole photo first, then larger crops (a slip QR can be small, e.g. BCEL's "One proof" box)
  function findQR(im) {
    if (typeof jsQR !== 'function') return null;
    const c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true });
    const tryArea = (sx, sy, sw, sh, max) => {
      const k = Math.min(1, max / Math.max(sw, sh)) || 1, w = Math.round(sw * k), h = Math.round(sh * k);
      c.width = w; c.height = h; g.drawImage(im, sx, sy, sw, sh, 0, 0, w, h);
      const r = jsQR(g.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'attemptBoth' });
      return r && r.data ? r.data.trim() : null;
    };
    const W = im.naturalWidth, H = im.naturalHeight;
    let found = tryArea(0, 0, W, H, 1400) || tryArea(0, 0, W, H, 2200);
    const half = [[0, 0], [W / 2, 0], [0, H / 2], [W / 2, H / 2], [W / 4, H / 4]];
    for (const [x, y] of half) { if (found) break; found = tryArea(x, y, W / 2, H / 2, 1400); }
    for (let i = 0; i < 9 && !found; i++) { const x = (i % 3) * W / 4, y = Math.floor(i / 3) * H / 4; found = tryArea(x, y, W / 2, H / 2, 1000); }
    return found;
  }
  async function readSlip(file) {
    const my = ++slipSeq;
    slip = { status: 'reading', qr: null, photo: null }; renderSlip();
    let im; try { im = await loadImage(file); } catch (e) { slip = null; renderSlip(); toast('ເປີດຮູບບໍ່ໄດ້'); return; }
    const c = document.createElement('canvas'), k = Math.min(1, 900 / Math.max(im.naturalWidth, im.naturalHeight));
    c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
    c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
    const photo = c.toDataURL('image/jpeg', 0.72);
    await new Promise(r => setTimeout(r, 30));                    // let "reading" show before the work
    const qr = findQR(im);
    if (my !== slipSeq) return;
    slip = { photo, qr, status: qr ? 'ok' : 'noqr', amt: null, paid: 0 }; $('#amt-input').value = '';
    if (qr) {
      const usedBy = await slipUsedBy(qr);
      if (my !== slipSeq) return;
      if (usedBy) { slip.status = 'dup'; slip.usedBy = usedBy; }
    }
    renderSlip();
  }
  // has this slip QR been used on another bill? (this iPad first, then the server)
  async function slipUsedBy(qr) {
    try {
      const local = (await db.all()).find(x => !x.void && x.slip && x.slip.qr === qr);
      if (local) return billNo(local);
    } catch (e) {}
    if (cloud.on) { try { return (await api('GET', 'slips/check?qr=' + encodeURIComponent(qr))).usedBy; } catch (e) {} }
    return null;
  }
  $$('#screen-checkout .tabs button').forEach(b => b.addEventListener('click', () => setMethod(b.dataset.method)));
  $('#co-back').addEventListener('click', () => show('pos'));      // back keeps the order

  /* ================= 7. DONE: save the sale ================= */
  let lastSale = null;
  $('#confirm-pay').addEventListener('click', async () => {
    const btn = $('#confirm-pay');
    if (btn.disabled || !state.lines.length) return;
    btn.disabled = true;                                           // no double charge on a double tap
    const s = me(), total = orderTotal(), now = Date.now();
    const got = state.method === 'cash' ? (+state.cash || 0) : state.method === 'qr' && slip && slip.paid > 0 ? slip.paid : total;
    const sale = {
      id: dayKey(new Date(now)) + '-' + todaySeq() + '-' + now,
      no: todaySeq(), code: nextCode(), at: now, day: dayKey(new Date(now)),
      staff: s.id, staffName: s.name, mode: state.mode, ref: state.ref,
      lines: state.lines.map(l => ({ id: l.id, name: itemById(l.id).name, opts: optSummary(l), qty: l.qty, unit: unitPrice(l), total: lineTotal(l) })),
      count: orderCount(), total, vat: vatOf(total), vatRate: cfg.shop.vatRate,
      method: state.method, received: got, change: got - total, void: false, synced: false
    };
    if (state.method === 'qr' && slip && slip.photo) {
      sale.slip = { qr: slip.qr || null, photo: slip.photo, paid: got, review: slip.status !== 'ok' || got !== total };
      if (got > total) sale.slip.over = got - total;
    }
    let saved = true;
    try { await db.put(sale); } catch (e) { saved = false; console.error(e); }
    lastSale = sale;
    state.seq.n += 1; store.set('seq', state.seq);                 // the number is used up once paid
    state.lines = []; state.ref = ''; state.cash = ''; $('#order-ref').value = '';
    $('#done-title').textContent = 'ຊຳລະແລ້ວ ' + kip(total);
    $('#done-sub').textContent = 'ບິນ ' + billNo(sale) + ' · ' + METHOD_NAME[sale.method] +
      (sale.method === 'cash' ? ' · ເງິນທອນ ' + kip(sale.change) : '');
    $('#done-receipt').innerHTML = receiptHTML(sale);
    show('done'); $('#new-order').focus();
    if (!saved) toast('⚠ ບັນທຶກຍອດຂາຍບໍ່ສຳເລັດ, ກະລຸນາຈົດໄວ້');
    if (cfg.shop.autoPrint) printReceipt(sale);
    cloud.dirty = true; syncSales();                               // send it to the cloud now
  });
  $('#print-receipt').addEventListener('click', () => { if (lastSale) printReceipt(lastSale); });
  $('#new-order').addEventListener('click', openPos);              // stays signed in, next number

  /* ================= PRINTING (AirPrint / browser print) ================= */
  function printHTML(html) {
    const area = $('#print-area');
    area.innerHTML = html;
    area.style.setProperty('--paper', (cfg.shop.paper || 80) + 'mm');
    // wait for the logo so it is on the paper
    const imgs = $$('img', area).filter(i => !i.complete);
    Promise.all(imgs.map(i => new Promise(r => { i.onload = i.onerror = r; }))).then(() => setTimeout(() => window.print(), 60));
  }
  function receiptHTML(sale, copy) {
    const sh = cfg.shop;
    const row = (a, b, cls) => `<div class="rc-r${cls ? ' ' + cls : ''}"><span>${a}</span><span>${b}</span></div>`;
    const items = sale.lines.map(l => `<div class="rc-item">
        <div class="rc-r"><span><b class="rc-q">${l.qty}×</b> ${esc(l.name)}</span><span>${kip(l.total)}</span></div>
        ${l.opts || l.qty > 1 ? `<div class="rc-o">${[l.opts ? esc(l.opts) : '', l.qty > 1 ? '@ ' + kip(l.unit || l.total / l.qty) : ''].filter(Boolean).join(' · ')}</div>` : ''}
      </div>`).join('');
    const where = sale.mode === 'dine' ? 'ກິນຢູ່ຮ້ານ' + (sale.ref ? ' · ໂຕະ ' + esc(sale.ref) : '') : 'ກັບບ້ານ' + (sale.ref ? ' · ' + esc(sale.ref) : '');
    return `<div class="rc">
      <div class="rc-head">
        <img class="rc-logo" src="assets/logo.png" alt="${esc(sh.name)}">
        ${sh.address ? `<div class="rc-sub">${esc(sh.address)}</div>` : ''}
        ${sh.phone ? `<div class="rc-sub">ໂທ ${esc(sh.phone)}</div>` : ''}
      </div>
      <div class="rc-title">ໃບບິນຮັບເງິນ</div>
      ${copy || sale.void ? `<div class="rc-tags">${copy ? '<span class="rc-tag">ສຳເນົາ · COPY</span>' : ''}${sale.void ? '<span class="rc-tag">ຍົກເລີກ · VOID</span>' : ''}</div>` : ''}
      <div class="rc-meta">
        ${row('ເລກບິນ', billNo(sale))}
        ${row('ວັນທີ', dateStr(sale.at) + ' · ' + timeStr(sale.at))}
        ${row('ພະນັກງານ', esc(sale.staffName))}
        ${row('ປະເພດ', where)}
      </div>
      <div class="rc-items">${items}</div>
      <div class="rc-total">${row('ລວມທັງໝົດ', kip(sale.total))}</div>
      <div class="rc-pay">
        ${row('ຊຳລະດ້ວຍ ' + METHOD_NAME[sale.method], kip(sale.received))}
        ${sale.method === 'cash' ? row('ເງິນທອນ', kip(sale.change)) : ''}
      </div>
      <div class="rc-foot">${esc(sh.footer || '')}</div>
    </div>`;
  }
  const printReceipt = (sale, copy) => printHTML(receiptHTML(sale, copy));

  /* ================= MANAGE SCREEN ================= */
  let adminTab = 'report', menuView = 'menu', sd = null, sdQR = null, dirty = false, leaveArmed = false;
  $('#manage').addEventListener('click', openAdmin);
  // owner area: a home grid of tiles, one page at a time. Menu, Staff and Settings share one unsaved draft and save bar.
  const PAGES = {
    home:     { title: 'ຈັດການຮ້ານ', sub: '' },
    report:   { title: 'ພາບລວມ', sub: 'ຍອດຂາຍ, ລາຍຈ່າຍ ແລະ ກຳໄລ' },
    orders:   { title: 'ອໍເດີ', sub: 'ບິນທັງໝົດຂອງມື້ທີ່ເລືອກ: ພິມຄືນ ຫຼື ຍົກເລີກ' },
    menu:     { title: 'ເມນູ ແລະ ລາຄາ', sub: 'ກົດເມນູເພື່ອແກ້ໄຂ. ລາຄາເປັນກີບ ລວມ VAT ແລ້ວ', panel: 'settings', sections: ['cats', 'menu', 'prices'] },
    staff:    { title: 'ພະນັກງານ', sub: 'ຊື່, PIN ແລະ ສິດ', panel: 'settings', sections: ['staff'] },
    expenses: { title: 'ລາຍຈ່າຍ', sub: 'ບັນທຶກຕົ້ນທຶນ ເພື່ອຄິດໄລ່ກຳໄລ' },
    settings: { title: 'ຕັ້ງຄ່າ', sub: 'ຂໍ້ມູນຮ້ານ, ໃບບິນ, LaoQR ແລະ ສຳຮອງຂໍ້ມູນ', panel: 'settings', sections: ['shop', 'receipt', 'qr', 'security', 'backup'] }
  };
  function openAdmin() {
    if (!isOwner()) { toast('ສະເພາະເຈົ້າຂອງຮ້ານ'); return; }
    closeOrderSheet();
    $('#orders-day').value = dayKey(); $('#orders-day').max = dayKey();
    sd = null; dirty = false; leaveArmed = false; syncSaveBar();
    setTab('home');
    show('admin');
  }
  function setTab(t) {
    adminTab = t; menuView = 'menu'; menuQuery = '';
    const page = PAGES[t], panel = page.panel || t;
    ['home', 'orders', 'report', 'settings', 'expenses'].forEach(x => { $('#tab-' + x).hidden = x !== panel; });
    $('#admin-head').hidden = t === 'home';
    $('#admin-title').textContent = page.title;
    $('#admin-sub').textContent = page.sub;
    window.scrollTo(0, 0);
    if (t === 'home') renderHome();
    if (t === 'orders') renderOrders();
    if (t === 'report') { if (!$('#rep-from').value) setRange('today'); else renderReport(); }
    if (t === 'expenses') { if (!$('#exp-month').value) $('#exp-month').value = dayKey().slice(0, 7); renderExpenses(); }
    if (panel === 'settings') { if (!sd) { sd = clone(cfg); sdQR = shopQR; } renderSettings(); }
  }
  $$('#home-grid .tile').forEach(b => b.addEventListener('click', () => setTab(b.dataset.tab)));
  // leaving a page with unsaved menu/staff/settings changes: the first tap warns, the second drops the draft
  function leaveSection(go) {
    if (dirty && !leaveArmed) { leaveArmed = true; toast('ຍັງບໍ່ໄດ້ບັນທຶກການຕັ້ງຄ່າ: ກົດອີກຄັ້ງເພື່ອອອກໂດຍບໍ່ບັນທຶກ'); return; }
    sd = null; dirty = false; leaveArmed = false; syncSaveBar(); go();
  }
  $('#admin-home').addEventListener('click', () => leaveSection(() => setTab('home')));
  $('#admin-back').addEventListener('click', () => leaveSection(openPos));

  /* ---- Home: today's numbers and tile badges ---- */
  const LAO_DAYS = ['ວັນອາທິດ', 'ວັນຈັນ', 'ວັນອັງຄານ', 'ວັນພຸດ', 'ວັນພະຫັດ', 'ວັນສຸກ', 'ວັນເສົາ'];
  const LAO_MONTHS = ['ມັງກອນ', 'ກຸມພາ', 'ມີນາ', 'ເມສາ', 'ພຶດສະພາ', 'ມິຖຸນາ', 'ກໍລະກົດ', 'ສິງຫາ', 'ກັນຍາ', 'ຕຸລາ', 'ພະຈິກ', 'ທັນວາ'];
  let homeSeq = 0;
  async function renderHome() {
    const now = new Date(), today = dayKey(), seq = ++homeSeq;
    $('#home-date').textContent = LAO_DAYS[now.getDay()] + ' ' + now.getDate() + ' ' + LAO_MONTHS[now.getMonth()] + ' ' + now.getFullYear();
    const strip = (k, v) => { $('#home-strip [data-strip="' + k + '"]').textContent = v; };
    const badge = (k, text, label) => { const b = $('#home-grid [data-badge="' + k + '"]'); b.textContent = text; if (label) b.setAttribute('aria-label', label); else b.removeAttribute('aria-label'); };
    const sumExp = (a, b) => loadExpenses(a, b).then(l => l.reduce((t, e) => t + e.amount, 0)).catch(() => null);
    ['total', 'bills', 'profit'].forEach(k => strip(k, '—')); badge('orders', ''); badge('expenses', '');   // no stale numbers while loading
    const [sales, dayExp, monthExp] = await Promise.all([
      // offline, this iPad only has its own bills: a partial "today" total would mislead, so show "—"
      loadSales(today, today).then(r => r.live ? summarize(r.sales) : null).catch(() => null),
      sumExp(today, today), sumExp(today.slice(0, 8) + '01', today)
    ]);
    if (seq !== homeSeq) return;                                    // opened again meanwhile
    strip('total', sales ? kip(sales.total) : '—');
    strip('bills', sales ? String(sales.sales.length) : '—');
    strip('profit', sales && dayExp != null ? kip(sales.total - sales.vat - dayExp) : '—');
    if (sales) badge('orders', sales.sales.length + ' ບິນມື້ນີ້', 'ມື້ນີ້ ' + sales.sales.length + ' ບິນ'); else badge('orders', '');
    if (monthExp != null) badge('expenses', kip(monthExp) + ' ເດືອນນີ້', 'ລາຍຈ່າຍເດືອນນີ້ ' + kip(monthExp)); else badge('expenses', '');
  }

  /* ---- Orders: list one day, reprint, void (owner) ---- */
  $('#orders-day').addEventListener('change', renderOrders);
  async function renderOrders() {
    const box = $('#orders-list'); box.innerHTML = '';
    const day = $('#orders-day').value || dayKey();
    const res = await loadSales(day, day);
    const sales = res.sales;
    if (!res.live) box.appendChild(offlineNote());
    sales.sort((a, b) => b.at - a.at);
    const live = sales.filter(s => !s.void);
    $('#orders-count').textContent = live.length + ' ບິນ · ' + kip(live.reduce((t, s) => t + s.total, 0)) + (sales.length > live.length ? ' · ຍົກເລີກ ' + (sales.length - live.length) : '');
    if (!sales.length) { box.appendChild(el('p', 'empty muted', 'ຍັງບໍ່ມີອໍເດີໃນມື້ນີ້')); return; }
    const waiting = new Set(); if (cloud.on) sales.forEach(s => { if (s.synced === false) waiting.add(s.id); });
    sales.forEach(sale => {
      const d = el('details', 'sale' + (sale.void ? ' void' : ''));
      const sm = el('summary');
      const tags = el('span', 'tags');
      if (waiting.has(sale.id)) tags.appendChild(el('span', 'tag wait', 'ລໍຖ້າສົ່ງ'));
      tags.appendChild(el('span', 'tag', sale.void ? 'ຍົກເລີກ' : METHOD_NAME[sale.method]));
      if (sale.method === 'qr' && !sale.void) {
        const sl = sale.slip, flag = !sl ? ['warn', 'ບໍ່ມີສະລິບ'] : sl.dupOf ? ['bad', 'ສະລິບຊ້ຳ'] : sl.over ? ['warn', 'ໂອນເກີນ ' + kip(sl.over)] : sl.review || !sl.qr ? ['warn', 'ກວດສະລິບ'] : ['good', '✓ ສະລິບ'];
        tags.appendChild(el('span', 'tag slip-tag ' + flag[0], flag[1]));
      }
      sm.append(el('b', '', billNo(sale)), el('span', 'muted', timeStr(sale.at)), el('span', 'grow', sale.staffName + ' · ' + whereText(sale.mode, sale.ref)),
        tags, el('b', 'num', kip(sale.total)));
      d.appendChild(sm);
      const body = el('div', 'sale-body');
      sale.lines.forEach(l => {
        const r = el('div', 'co-line'), left = el('div');
        left.append(l.qty + '× ' + l.name, el('small', '', l.opts));
        r.append(left, el('span', '', kip(l.total))); body.appendChild(r);
      });
      if (sale.method === 'cash') body.appendChild(el('p', 'muted small', 'ຮັບ ' + kip(sale.received) + ' · ທອນ ' + kip(sale.change)));
      if (sale.method === 'qr') body.appendChild(slipBlock(sale));
      if (sale.void) body.appendChild(el('p', 'small err-text', 'ຍົກເລີກໂດຍ ' + (sale.voidBy || '') + ' ' + (sale.voidAt ? timeStr(sale.voidAt) : '')));
      const act = el('div', 'sale-actions');
      const rp = el('button', 'pill-btn plain', 'ພິມໃບບິນຄືນ'); rp.type = 'button';
      rp.addEventListener('click', () => printReceipt(sale, true));
      act.appendChild(rp);
      if (isOwner() && !sale.void) {
        const vd = el('button', 'pill-btn danger', 'ຍົກເລີກບິນ'); vd.type = 'button';
        vd.addEventListener('click', async () => {
          if (!vd.dataset.armed) { vd.dataset.armed = '1'; vd.textContent = 'ກົດອີກຄັ້ງເພື່ອຢືນຢັນການຍົກເລີກ'; return; }
          sale.void = true; sale.voidBy = me().name; sale.voidAt = Date.now(); sale.synced = false;
          try { await db.put(sale); toast('ຍົກເລີກບິນ ' + billNo(sale) + ' ແລ້ວ'); } catch (e) { toast('ບັນທຶກບໍ່ສຳເລັດ'); }
          cloud.dirty = true; await syncSales();
          renderOrders();
        });
        act.appendChild(vd);
      }
      body.appendChild(act);
      d.appendChild(body); box.appendChild(d);
    });
  }

  // LaoQR bills in the orders list: the slip's reference and photo (tap the photo to enlarge)
  function slipBlock(sale) {
    const w = el('div', 'slip-view'), sl = sale.slip;
    if (!sl) { w.appendChild(el('p', 'muted small', 'ບໍ່ມີຮູບສະລິບ (ບິນກ່ອນມີລະບົບກວດສະລິບ)')); return w; }
    const info = el('div', 'slip-info');
    info.append(el('b', '', sl.dupOf ? 'ສະລິບນີ້ໃຊ້ໃນບິນ ' + sl.dupOf + ' ແລ້ວ' : sl.qr ? 'ເລກອ້າງອີງສະລິບ' : 'ບໍ່ພົບ QR: ກວດຮູບເອງ'));
    if (sl.qr) info.appendChild(el('code', 'slip-qr', slipLabel(sl.qr)));
    const show = (src) => {
      const im = el('img', 'slip-photo'); im.src = src; im.alt = 'ຮູບສະລິບ'; im.tabIndex = 0;
      const flip = () => im.classList.toggle('big');
      im.addEventListener('click', flip); im.addEventListener('keydown', (e) => { if (e.key === 'Enter') flip(); });
      w.prepend(im);
    };
    if (sl.photo) show(sl.photo);
    else if (sl.hasPhoto && cloud.on && isOwner()) {
      const b = el('button', 'pill-btn plain', 'ເບິ່ງຮູບສະລິບ'); b.type = 'button';
      b.addEventListener('click', async () => {
        b.disabled = true;
        try { show((await api('GET', 'slips/' + encodeURIComponent(sale.id))).photo); b.remove(); }
        catch (e) { b.disabled = false; toast(!e.status ? 'ຕ້ອງອອນລາຍເພື່ອເບິ່ງຮູບ' : 'ບໍ່ພົບຮູບ'); }
      });
      info.appendChild(b);
    }
    w.appendChild(info); return w;
  }

  /* ---- Owner dashboard: headline sales, change vs previous period, charts; print + CSV ---- */
  let rep = null, repSeq = 0;
  const DAY_MS = 864e5;
  const parseDay = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (k, n) => { const d = parseDay(k); d.setDate(d.getDate() + n); return dayKey(d); };
  const shortDate = (k) => { const d = parseDay(k); return d.getDate() + '/' + (d.getMonth() + 1); };
  const compact = (n) => n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'K' : String(Math.round(n));
  // chart colours: validated set (blue, orange, aqua); text never wears them
  const SERIES = { cash: '#257de0', card: '#f47230', qr: '#00b894' };
  const MAIN = '#257de0';
  const ARROW_UP = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 10V2.5M2.5 6 6 2.5 9.5 6"/></svg>';
  const ARROW_DOWN = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 2v7.5M2.5 6 6 9.5 9.5 6"/></svg>';

  function setRange(r) {
    const now = new Date(), from = new Date(now);
    if (r === 'week') from.setDate(now.getDate() - 6);
    if (r === 'month') from.setDate(1);
    $('#rep-from').value = dayKey(from); $('#rep-to').value = dayKey(now);
    $$('#rep-quick button').forEach(b => b.setAttribute('aria-pressed', b.dataset.range === r));
    renderReport();
  }
  $$('#rep-quick button').forEach(b => b.addEventListener('click', () => setRange(b.dataset.range)));
  ['#rep-from', '#rep-to'].forEach(s => $(s).addEventListener('change', () => { $$('#rep-quick button').forEach(b => b.setAttribute('aria-pressed', false)); renderReport(); }));

  function summarize(all) {
    const sales = all.filter(s => !s.void);
    const sum = (arr, f) => arr.reduce((t, x) => t + f(x), 0);
    const group = (arr, key) => { const m = {}; arr.forEach(s => { const k = key(s); (m[k] = m[k] || { n: 0, total: 0 }); m[k].n++; m[k].total += s.total; }); return m; };
    const items = {};
    sales.forEach(s => s.lines.forEach(l => { const it = items[l.name] = items[l.name] || { qty: 0, total: 0 }; it.qty += l.qty; it.total += l.total; }));
    return {
      all, sales,
      total: sum(sales, s => s.total), vat: sum(sales, s => s.vat), cups: sum(sales, s => s.count),
      voids: all.length - sales.length, voidTotal: sum(all.filter(s => s.void), s => s.total),
      byMethod: group(sales, s => s.method), byStaff: group(sales, s => s.staffName), byDay: group(sales, s => s.day),
      items: Object.entries(items).sort((x, y) => y[1].total - x[1].total)
    };
  }

  async function renderReport() {
    let a = $('#rep-from').value || dayKey(), b = $('#rep-to').value || dayKey();
    if (a > b) [a, b] = [b, a];
    const seq = ++repSeq, box = $('#report-body');
    box.classList.add('loading');                                   // keep the frame while loading
    const days = Math.round((parseDay(b) - parseDay(a)) / DAY_MS) + 1;
    const pa = addDays(a, -days), pb = addDays(a, -1);              // the same number of days just before
    const safeExp = (x, y) => loadExpenses(x, y).then(l => l.reduce((t, e) => t + e.amount, 0)).catch(() => null);
    const [cur, prev, exp, prevExp] = await Promise.all([loadSales(a, b), loadSales(pa, pb), safeExp(a, b), safeExp(pa, pb)]);
    if (seq !== repSeq) return;                                     // a newer range was picked meanwhile
    cur.sales.sort((x, y) => x.at - y.at);
    // a range that includes today is compared up to the same time of day, not against a full day
    const sameTime = b >= dayKey(), cutoff = Date.now() - days * DAY_MS;
    const prevSales = sameTime ? prev.sales.filter(s => s.at <= cutoff) : prev.sales;
    rep = Object.assign(summarize(cur.sales), { a, b, days, live: cur.live, sameTime, prev: summarize(prevSales), exp, prevExp });
    box.classList.remove('loading');
    drawReport();
  }

  function delta(now, before, upIsBad) {                            // "▲ 12%" vs the previous period
    const d = el('span', 'delta');
    if (before == null || before <= 0) { d.classList.add('flat'); d.textContent = before === 0 && now ? 'ບໍ່ມີຂໍ້ມູນໄລຍະກ່ອນ' : '—'; return d; }
    const pct = Math.round((now - before) / before * 100);
    const dir = pct > 0 ? 'up' : pct < 0 ? 'down' : 'flat';
    d.classList.add(dir === 'flat' ? 'flat' : (dir === 'up') !== !!upIsBad ? 'good' : 'bad');
    if (dir !== 'flat') d.insertAdjacentHTML('beforeend', dir === 'up' ? ARROW_UP : ARROW_DOWN);
    d.appendChild(document.createTextNode((pct > 0 ? '+' : '') + pct + '%'));
    d.setAttribute('aria-label', (pct > 0 ? 'ເພີ່ມຂຶ້ນ ' : pct < 0 ? 'ຫຼຸດລົງ ' : 'ເທົ່າເດີມ ') + Math.abs(pct) + '%');
    return d;
  }

  function drawReport() {
    if (!rep) return;
    const box = $('#report-body'); box.innerHTML = '';
    if (!rep.live) box.appendChild(offlineNote());
    const vsText = (rep.days === 1 ? 'ທຽບກັບມື້ກ່ອນ' : 'ທຽບກັບ ' + rep.days + ' ມື້ກ່ອນໜ້າ') + (rep.sameTime ? ' ຮອດເວລາດຽວກັນ' : '');
    const p = rep.prev, n = rep.sales.length, pn = p.sales.length;

    // headline + three stat tiles
    const top = el('div', 'dash-top');
    const hero = el('div', 'hero');
    hero.append(el('span', 'hero-label', 'ຍອດຂາຍ · ' + rangeText(rep.a, rep.b)), el('b', 'hero-value', kip(rep.total)));
    const hl = el('div', 'hero-delta');
    if (p.total) hl.append(delta(rep.total, p.total), el('span', '', vsText + ' (' + kip(p.total) + ')'));
    else hl.append(el('span', '', 'ຍັງບໍ່ມີຍອດຂາຍໃນໄລຍະກ່ອນໜ້າ ໃຫ້ທຽບ'));
    hero.appendChild(hl); top.appendChild(hero);
    const stats = el('div', 'stats');
    const net = rep.total - rep.vat, profit = rep.exp == null ? null : net - rep.exp;
    const prevProfit = rep.prevExp == null ? null : (p.total - p.vat) - rep.prevExp;
    [['ຈຳນວນບິນ', n.toLocaleString('en-US') + ' ບິນ · ' + rep.cups + ' ແກ້ວ', n, pn],
     ['ສະເລ່ຍຕໍ່ບິນ', kip(n ? rep.total / n : 0), n ? rep.total / n : 0, pn ? p.total / pn : 0],
     ['ລາຍຈ່າຍ', rep.exp == null ? '—' : kip(rep.exp), rep.exp, rep.prevExp, true, 'expenses'],
     ['ກຳໄລ', profit == null ? '—' : kip(profit), profit, prevProfit, false, 'profit']]
      .forEach(([label, value, now, before, upIsBad, kind]) => {
        const t = el('div', 'stat' + (kind ? ' ' + kind : '') + (kind === 'profit' && profit < 0 ? ' loss' : ''));
        t.append(el('span', 'stat-label', label), el('b', 'stat-value', value), delta(now || 0, before, upIsBad));
        if (kind === 'expenses' && !rep.exp) {
          const go = button('+ ບັນທຶກລາຍຈ່າຍ', 'text-btn link', () => setTab('expenses')); t.appendChild(go);
        }
        stats.appendChild(t);
      });
    top.appendChild(stats); box.appendChild(top);

    if (!rep.all.length) {
      box.appendChild(el('p', 'empty muted', 'ບໍ່ມີຍອດຂາຍໃນຊ່ວງນີ້'));
      return;
    }

    const grid = el('div', 'dash-grid');
    // sales over time
    const trend = chartCard(rep.days === 1 ? 'ຍອດຂາຍຕາມຊົ່ວໂມງ' : rep.days > 45 ? 'ຍອດຂາຍລາຍເດືອນ' : 'ຍອດຂາຍລາຍວັນ',
      rep.days === 1 ? 'ເບິ່ງວ່າຊ່ວງໃດຂາຍດີທີ່ສຸດ' : 'ແຕ່ລະແທ່ງ = ຍອດຂາຍ 1 ' + (rep.days > 45 ? 'ເດືອນ' : 'ມື້'), 'wide');
    const plot = el('div', 'plot'); trend.appendChild(plot); grid.appendChild(trend);
    if (rep.exp != null) {                                          // how profit is worked out, step by step
      const pc = chartCard('ກຳໄລ', 'ຍອດຂາຍ ຫັກ VAT ແລະ ລາຍຈ່າຍ', 'wide profit-card');
      const steps = el('div', 'pl');
      [['ຍອດຂາຍ (ລວມ VAT)', rep.total, ''], ['VAT ' + Math.round(cfg.shop.vatRate * 100) + '% (ຈ່າຍລັດ)', -rep.vat, 'minus'],
       ['ລາຍຮັບສຸດທິ', net, 'sub'], ['ລາຍຈ່າຍ', -rep.exp, 'minus'], ['ກຳໄລ', profit, 'result' + (profit < 0 ? ' loss' : '')]]
        .forEach(([k, v, cls]) => { const r = el('div', 'pl-row ' + cls); r.append(el('span', '', k), el('b', '', kip(v))); steps.appendChild(r); });
      pc.appendChild(steps);
      if (!rep.exp) pc.appendChild(el('p', 'set-note', 'ຍັງບໍ່ມີລາຍຈ່າຍໃນຊ່ວງນີ້: ກຳໄລຈະຖືກຕ້ອງເມື່ອບັນທຶກຕົ້ນທຶນໃນໜ້າ ລາຍຈ່າຍ.'));
      grid.appendChild(pc);
    }
    // left column: payment mix + staff; right column: best sellers
    const col = el('div', 'dash-col'); grid.appendChild(col);
    const pay = chartCard('ວິທີຊຳລະ', 'ສ່ວນແບ່ງຂອງຍອດຂາຍ'); pay.appendChild(paymentMix()); col.appendChild(pay);
    // top drinks
    const top8 = rep.items.slice(0, 8), rest = rep.items.slice(8);
    const drinks = top8.map(([k, v]) => ({ name: k, value: v.total, sub: v.qty + ' ແກ້ວ' }));
    if (rest.length) drinks.push({ name: 'ອື່ນໆ (' + rest.length + ')', value: rest.reduce((t, [, v]) => t + v.total, 0), sub: rest.reduce((t, [, v]) => t + v.qty, 0) + ' ແກ້ວ', other: true });
    const dk = chartCard('ເມນູຂາຍດີ', 'ຮຽງຕາມຍອດຂາຍ'); dk.appendChild(rankBars(drinks)); grid.appendChild(dk);
    // staff
    const staffRows = Object.entries(rep.byStaff).sort((x, y) => y[1].total - x[1].total).map(([k, v]) => ({ name: k, value: v.total, sub: v.n + ' ບິນ' }));
    const sf = chartCard('ພະນັກງານ', 'ຍອດຂາຍຂອງແຕ່ລະຄົນ'); sf.appendChild(rankBars(staffRows)); col.appendChild(sf);
    box.appendChild(grid);

    // quiet footnote + table view
    box.appendChild(el('p', 'dash-foot', 'VAT ໃນຍອດຂາຍ ' + kip(rep.vat) + ' · ບິນທີ່ຍົກເລີກ ' + rep.voids + (rep.voids ? ' (' + kip(rep.voidTotal) + ')' : '') + ' · ຍອດຂາຍບໍ່ລວມບິນທີ່ຍົກເລີກ'));
    box.appendChild(tableView());
    columnChart(plot, trendPoints());                               // needs the card in the page to measure it
  }

  function chartCard(title, note, cls) {
    const c = el('section', 'card dash-card' + (cls ? ' ' + cls : ''));
    const h = el('header', 'dash-head'); h.append(el('h3', '', title)); if (note) h.appendChild(el('p', '', note));
    c.appendChild(h); return c;
  }

  function trendPoints() {
    if (rep.days === 1) {                                           // by hour, opening hours at least 7:00–21:00
      const byHour = {}; rep.sales.forEach(s => { const h = new Date(s.at).getHours(); byHour[h] = (byHour[h] || 0) + s.total; });
      const hs = Object.keys(byHour).map(Number);
      const from = Math.min(7, ...hs), to = Math.max(21, ...hs), pts = [];
      for (let h = from; h <= to; h++) pts.push({ label: pad2(h), tip: pad2(h) + ':00–' + pad2(h) + ':59', value: byHour[h] || 0 });
      return pts;
    }
    if (rep.days > 45) {                                            // long ranges: by month
      const m = {}; rep.sales.forEach(s => { const k = s.day.slice(0, 7); m[k] = (m[k] || 0) + s.total; });
      const pts = []; let k = rep.a.slice(0, 7);
      while (k <= rep.b.slice(0, 7)) {
        const [y, mo] = k.split('-').map(Number);
        pts.push({ label: mo + '/' + String(y).slice(2), tip: mo + '/' + y, value: m[k] || 0 });
        k = mo === 12 ? (y + 1) + '-01' : y + '-' + pad2(mo + 1);
      }
      return pts;
    }
    const pts = [];
    for (let k = rep.a; k <= rep.b; k = addDays(k, 1)) pts.push({ label: shortDate(k), tip: k.split('-').reverse().join('/'), value: (rep.byDay[k] || { total: 0 }).total });
    return pts;
  }

  // vertical columns: one series, 4px rounded tops, hairline grid, value label on the best bar only, tooltip on hover/focus
  function columnChart(host, pts) {
    const W = Math.max(280, host.clientWidth), H = 230, L = 44, R = 8, T = 22, B = 26;
    const max = Math.max(...pts.map(p => p.value), 0);
    const step = niceStep(max / 4), top = Math.max(step * 4, step);
    const pw = W - L - R, ph = H - T - B, band = pw / pts.length, bw = Math.min(24, band * 0.62);
    const y = (v) => T + ph - (v / top) * ph;
    const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H); svg.setAttribute('width', W); svg.setAttribute('height', H);
    svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'ກຣາຟຍອດຂາຍ: ສູງສຸດ ' + kip(max));
    const mk = (tag, attrs, text) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (text != null) e.textContent = text; svg.appendChild(e); return e; };
    for (let v = 0; v <= top + 1; v += step) {
      mk('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: v === 0 ? 'axis' : 'grid' });
      mk('text', { x: L - 8, y: y(v) + 4, class: 'tick', 'text-anchor': 'end' }, compact(v));
    }
    const every = Math.ceil(pts.length / Math.max(1, Math.floor(pw / 38)));   // thin out x labels so they never collide
    const best = pts.reduce((bi, p, i) => p.value > pts[bi].value ? i : bi, 0);
    pts.forEach((p, i) => {
      const cx = L + band * i + band / 2;
      if (i % every === 0) mk('text', { x: cx, y: H - 8, class: 'tick', 'text-anchor': 'middle' }, p.label);
      if (p.value > 0) {
        const x0 = cx - bw / 2, y0 = y(p.value), h = T + ph - y0, r = Math.min(4, h, bw / 2);
        mk('path', { class: 'bar', fill: MAIN, d: `M${x0},${T + ph}V${y0 + r}Q${x0},${y0} ${x0 + r},${y0}H${x0 + bw - r}Q${x0 + bw},${y0} ${x0 + bw},${y0 + r}V${T + ph}Z` });
        if (i === best && max > 0) mk('text', { x: cx, y: y0 - 7, class: 'cap', 'text-anchor': 'middle' }, compact(p.value));
      }
      const hit = mk('rect', { x: L + band * i, y: T, width: band, height: ph, class: 'hit', tabindex: 0, 'aria-label': p.tip + ': ' + kip(p.value) });
      const show = () => showTip(hit, kip(p.value), p.tip);
      hit.addEventListener('pointerenter', show); hit.addEventListener('focus', show);
      hit.addEventListener('pointerleave', hideTip); hit.addEventListener('blur', hideTip);
    });
    host.innerHTML = ''; host.appendChild(svg);
  }
  function niceStep(raw) {
    if (raw <= 0) return 10000;
    const p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
  }

  // one whole split into cash / card / LaoQR, share printed inside when it fits
  function paymentMix() {
    const wrap = el('div', 'mix');
    const parts = ['cash', 'card', 'qr'].map(m => ({ m, v: (rep.byMethod[m] || { total: 0 }).total, n: (rep.byMethod[m] || { n: 0 }).n }));
    const total = parts.reduce((t, p) => t + p.v, 0) || 1;
    parts.forEach(p => { p.raw = p.v / total * 100; p.share = Math.floor(p.raw); });
    let left = parts.some(p => p.v) ? 100 - parts.reduce((t, p) => t + p.share, 0) : 0;
    [...parts].sort((x, y) => (y.raw - y.share) - (x.raw - x.share)).forEach(p => { if (left > 0 && p.v) { p.share++; left--; } });
    const bar = el('div', 'mix-bar'); bar.setAttribute('role', 'img');
    bar.setAttribute('aria-label', parts.map(p => METHOD_NAME[p.m] + ' ' + p.share + '%').join(', '));
    parts.forEach(p => {
      if (!p.v) return;
      const share = p.share;
      const seg = el('span', 'mix-seg' + (p.m === 'cash' ? ' on-dark' : '')); seg.style.flexGrow = p.v; seg.style.background = SERIES[p.m];
      seg.tabIndex = 0; seg.setAttribute('aria-label', METHOD_NAME[p.m] + ' ' + kip(p.v) + ' (' + share + '%)');
      const show = () => showTip(seg, kip(p.v), METHOD_NAME[p.m] + ' · ' + share + '% · ' + p.n + ' ບິນ');
      seg.addEventListener('pointerenter', show); seg.addEventListener('focus', show);
      seg.addEventListener('pointerleave', hideTip); seg.addEventListener('blur', hideTip);
      bar.appendChild(seg);
      requestAnimationFrame(() => { if (seg.clientWidth >= 46) seg.textContent = share + '%'; });   // only when it fits
    });
    wrap.appendChild(bar);
    const legend = el('div', 'mix-legend');
    parts.forEach(p => {
      const row = el('div', 'mix-row');
      const key = el('span', 'key'); key.style.background = SERIES[p.m];
      row.append(key, el('span', 'mix-name', METHOD_NAME[p.m]), el('span', 'mix-n', p.n + ' ບິນ'), el('b', 'mix-v', kip(p.v)));
      legend.appendChild(row);
    });
    wrap.appendChild(legend);
    return wrap;
  }

  // ranked horizontal bars, value at the tip
  function rankBars(rows) {
    const list = el('div', 'rank');
    if (!rows.length) { list.appendChild(el('p', 'muted small', 'ບໍ່ມີຂໍ້ມູນ')); return list; }
    const max = Math.max(...rows.map(r => r.value)) || 1;
    rows.forEach(r => {
      const row = el('div', 'rank-row' + (r.other ? ' other' : ''));
      row.tabIndex = 0; row.setAttribute('aria-label', r.name + ' ' + kip(r.value) + ', ' + r.sub);
      const name = el('span', 'rank-name'); name.append(el('span', '', r.name), el('small', '', r.sub));
      const track = el('span', 'rank-track'), fill = el('span', 'rank-fill');
      fill.style.width = Math.max(1.5, r.value / max * 100) + '%'; track.appendChild(fill);
      row.append(name, track, el('b', 'rank-v', kip(r.value)));
      list.appendChild(row);
    });
    return list;
  }

  // the numbers behind the charts, for anyone who prefers a table
  function tableView() {
    const d = el('details', 'card table-view'); d.appendChild(el('summary', '', 'ເບິ່ງເປັນຕາຕະລາງ'));
    const table = (title, head, rows) => {
      const c = el('div', 'tv-block'); c.appendChild(el('h4', '', title));
      const t = el('table', 'rep-table'), tr = el('tr');
      head.forEach(h => tr.appendChild(el('th', '', h))); t.appendChild(tr);
      rows.forEach(r => { const row = el('tr'); r.forEach(v => row.appendChild(el('td', '', v))); t.appendChild(row); });
      c.appendChild(t); return c;
    };
    const g = el('div', 'tv-grid');
    g.appendChild(table('ຕາມວິທີຊຳລະ', ['ວິທີ', 'ບິນ', 'ຍອດ'], ['cash', 'card', 'qr'].map(m => [METHOD_NAME[m], (rep.byMethod[m] || { n: 0 }).n, kip((rep.byMethod[m] || { total: 0 }).total)])));
    g.appendChild(table('ຕາມພະນັກງານ', ['ພະນັກງານ', 'ບິນ', 'ຍອດ'], Object.entries(rep.byStaff).map(([k, v]) => [k, v.n, kip(v.total)])));
    g.appendChild(table(rep.days === 1 ? 'ຕາມຊົ່ວໂມງ' : 'ຕາມໄລຍະ', ['ເວລາ', 'ຍອດ'], trendPoints().filter(p => p.value).map(p => [p.tip, kip(p.value)])));
    g.appendChild(table('ເມນູທັງໝົດ', ['ເມນູ', 'ແກ້ວ', 'ຍອດ'], rep.items.map(([k, v]) => [k, v.qty, kip(v.total)])));
    d.appendChild(g); return d;
  }

  // one shared tooltip: value first, label second
  function showTip(target, value, label) {
    const t = $('#chart-tip'); t.innerHTML = '';
    t.append(el('b', '', value), el('span', '', label));
    t.hidden = false;
    const r = target.getBoundingClientRect(), w = t.offsetWidth;
    t.style.left = Math.min(window.innerWidth - w - 8, Math.max(8, r.left + r.width / 2 - w / 2)) + 'px';
    t.style.top = Math.max(8, r.top - t.offsetHeight - 8) + 'px';
  }
  function hideTip() { $('#chart-tip').hidden = true; }
  let resizeT = 0;
  window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => { if (rep && !$('#tab-report').hidden && !$('#screen-admin').hidden) drawReport(); }, 150); });
  window.addEventListener('scroll', hideTip, { passive: true });

  const rangeText = (a, b) => a === b ? a.split('-').reverse().join('/') : a.split('-').reverse().join('/') + ' – ' + b.split('-').reverse().join('/');
  $('#rep-print').addEventListener('click', () => {
    if (!rep) return;
    const r = (x, y) => `<div class="rc-r"><span>${esc(x)}</span><span>${esc(y)}</span></div>`;
    printHTML(`<div class="rc">
      <div class="rc-c"><b class="rc-shop">${esc(cfg.shop.name)}</b><div>ລາຍງານຍອດຂາຍ · ${rangeText(rep.a, rep.b)}</div><div>ພິມ ${dateStr(Date.now())} ${timeStr(Date.now())} · ${esc(me().name)}</div></div>
      <hr>${r('ຍອດຂາຍ', kip(rep.total))}${r('ຈຳນວນບິນ', rep.sales.length)}${r('ຈຳນວນແກ້ວ', rep.cups)}${r('VAT', kip(rep.vat))}${r('ຍົກເລີກ', rep.voids + ' · ' + kip(rep.voidTotal))}
      ${rep.exp != null ? '<hr>' + r('ລາຍຈ່າຍ', kip(rep.exp)) + r('ກຳໄລ', kip(rep.total - rep.vat - rep.exp)) : ''}
      <hr>${['cash', 'card', 'qr'].map(m => r(METHOD_NAME[m] + ' (' + (rep.byMethod[m] || { n: 0 }).n + ')', kip((rep.byMethod[m] || { total: 0 }).total))).join('')}
      <hr>${Object.entries(rep.byStaff).map(([k, v]) => r(k + ' (' + v.n + ')', kip(v.total))).join('')}
      <hr>${rep.items.map(([k, v]) => r(v.qty + '× ' + k, kip(v.total))).join('')}
    </div>`);
  });
  // Excel file with the slip photo in each LaoQR bill's row (a CSV can't hold pictures)
  async function slipJpeg(sale) {
    const sl = sale.slip; if (!sl) return null;
    let src = sl.photo || null;
    if (!src && sl.hasPhoto && cloud.on && isOwner()) { try { src = (await api('GET', 'slips/' + encodeURIComponent(sale.id))).photo; } catch (e) {} }
    if (!src) return null;
    const im = await new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
    if (!im) return null;
    const k = Math.min(1, 480 / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas');
    c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
    c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.75));
    return blob ? { jpeg: new Uint8Array(await blob.arrayBuffer()), w: c.width, h: c.height } : null;
  }
  async function salesXlsx(list) {
    const head = ['ວັນທີ', 'ເວລາ', 'ເລກບິນ', 'ພະນັກງານ', 'ປະເພດ', 'ໂຕະ / ຊື່', 'ຊຳລະດ້ວຍ', 'ລາຍການ', 'ຕົວເລືອກ', 'ຈຳນວນ', 'ລາຄາ/ໜ່ວຍ', 'ລວມລາຍການ',
      'ລວມບິນ', 'VAT', 'ຍົກເລີກ', 'ເງິນທີ່ໄດ້ຮັບ', 'ເລກອ້າງອີງສະລິບ', 'ກວດສະລິບ', 'ຮູບສະລິບ'];
    const PHOTO_COL = head.length - 1, BOX_W = 90, BOX_H = 130, rows = [head], images = [];
    for (const s of list) {
      const sl = s.slip, flag = s.method !== 'qr' ? '' : !sl ? 'ບໍ່ມີສະລິບ' : sl.dupOf ? 'ສະລິບຊ້ຳ (' + sl.dupOf + ')'
        : sl.over ? 'ໂອນເກີນ ' + kip(sl.over) : sl.review || !sl.qr ? 'ກວດສະລິບ' : 'ສະລິບໃໝ່';
      const pic = s.method === 'qr' ? await slipJpeg(s) : null;
      s.lines.forEach((l, i) => {
        const row = [s.day, timeStr(s.at), billNo(s), s.staffName, s.mode === 'dine' ? 'ກິນຢູ່ຮ້ານ' : 'ກັບບ້ານ', s.ref || '', METHOD_NAME[s.method],
          l.name, l.opts || '', l.qty, l.unit || null, l.total];
        row.push(...(i === 0 ? [s.total, s.vat, s.void ? 'ຍົກເລີກ' : '', s.received != null ? s.received : s.total, sl && sl.qr ? slipLabel(sl.qr) : '', flag]
          : ['', '', '', '', '', '']));
        if (i === 0 && pic) {
          const k = Math.min(BOX_W / pic.w, BOX_H / pic.h);
          images.push({ row: rows.length, col: PHOTO_COL, jpeg: pic.jpeg, w: pic.w * k, h: pic.h * k });
          row.height = 104;                                           // points: room for the photo
        }
        rows.push(row);
      });
    }
    const widths = [11, 7, 13, 10, 10, 10, 9, 20, 18, 7, 11, 11, 11, 9, 9, 12, 30, 14, 14];
    return makeXlsx({ sheet: 'Sales', cols: widths.map(width => ({ width })), rows, images });
  }
  $('#rep-csv').addEventListener('click', async () => {
    if (!rep) return;
    const b = $('#rep-csv'); if (b.disabled) return; b.disabled = true; toast('ກຳລັງສ້າງໄຟລ໌ Excel…');
    try {
      download('duaychai-sales_' + rep.a + '_' + rep.b + '.xlsx', await salesXlsx(rep.all),
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    } catch (e) { console.error(e); toast('ສ້າງໄຟລ໌ Excel ບໍ່ສຳເລັດ'); }
    finally { b.disabled = false; }
  });
  async function download(name, text, type) {
    const blob = new Blob([text], { type });
    if (isIOS && navigator.canShare) {                            // iPad: open the share sheet (Save to Files, Mail, LINE…)
      const file = new File([blob], name, { type });
      if (navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; }
      }
    }
    const a = el('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  }

  /* ---- Expenses (owner): record costs so the dashboard can show profit ---- */
  const EXP_CATS = [['ingredients', 'ວັດຖຸດິບ'], ['packaging', 'ແກ້ວ ແລະ ບັນຈຸພັນ'], ['salary', 'ເງິນເດືອນ'], ['rent', 'ຄ່າເຊົ່າ'], ['utilities', 'ຄ່ານ້ຳ-ໄຟ-ເນັດ'], ['other', 'ອື່ນໆ']];
  const catName = (id) => (EXP_CATS.find(c => c[0] === id) || [id, id])[1];
  const monthRange = (m) => { const [y, mo] = m.split('-').map(Number); return [m + '-01', m + '-' + pad2(new Date(y, mo, 0).getDate())]; };
  async function loadExpenses(from, to) {
    const list = cloud.on ? (await api('GET', 'expenses?from=' + from + '&to=' + to)).expenses : await db.expRange(from, to);
    return list.sort((x, y) => y.day.localeCompare(x.day) || y.created - x.created);
  }
  const saveExpense = (e) => cloud.on ? api('POST', 'expenses', e) : db.expPut(e);
  const deleteExpense = (id) => cloud.on ? api('DELETE', 'expenses/' + encodeURIComponent(id)) : db.expDel(id);
  const expError = (e) => toast(!e.status && cloud.on ? 'ບໍ່ມີອິນເຕີເນັດ: ລາຍຈ່າຍຕ້ອງບັນທຶກແບບອອນລາຍ' : 'ບັນທຶກບໍ່ສຳເລັດ' + (e.message ? ': ' + e.message : ''));
  let expDraft = { day: dayKey(), category: 'ingredients', note: '', amount: 0 };

  $('#exp-month').addEventListener('change', renderExpenses);
  async function renderExpenses() {
    const box = $('#expenses-body');
    const month = $('#exp-month').value || dayKey().slice(0, 7), [from, to] = monthRange(month);
    let list;
    box.classList.add('loading');
    try { list = await loadExpenses(from, to); }
    catch (e) { box.classList.remove('loading'); box.innerHTML = ''; box.appendChild(el('p', 'warn', !e.status ? 'ບໍ່ມີອິນເຕີເນັດ: ເຊື່ອມຕໍ່ເພື່ອເບິ່ງລາຍຈ່າຍ' : 'ອ່ານລາຍຈ່າຍບໍ່ໄດ້')); return; }
    box.classList.remove('loading'); box.innerHTML = '';
    const total = list.reduce((t, e) => t + e.amount, 0);

    const layout = el('div', 'exp-layout');
    // add form
    const form = el('section', 'card exp-form');
    form.appendChild(el('h3', 'set-title', 'ເພີ່ມລາຍຈ່າຍ'));
    const cats = el('div', 'opt-chips'); cats.setAttribute('role', 'radiogroup'); cats.setAttribute('aria-label', 'ປະເພດລາຍຈ່າຍ');
    EXP_CATS.forEach(([id, name]) => {
      const b = el('button', 'opt-chip', name); b.type = 'button'; b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', expDraft.category === id); b.setAttribute('aria-pressed', expDraft.category === id);
      b.addEventListener('click', () => { expDraft.category = id; [...cats.children].forEach(x => { x.setAttribute('aria-checked', x === b); x.setAttribute('aria-pressed', x === b); }); });
      cats.appendChild(b);
    });
    const lbl = (t, c) => { const w = el('label', 'set-field'); w.append(el('span', 'set-label', t), c); return w; };
    const day = el('input', 'field'); day.type = 'date'; day.value = expDraft.day; day.max = dayKey();
    day.addEventListener('change', () => { expDraft.day = day.value; });
    const note = el('input', 'field'); note.placeholder = 'ເຊັ່ນ: ນົມສົດ 10 ລິດ'; note.maxLength = 120; note.value = expDraft.note;
    note.addEventListener('input', () => { expDraft.note = note.value; });
    const amtWrap = el('span', 'money'); amtWrap.appendChild(el('span', 'money-sym', '₭'));
    const amt = el('input', 'field num-in'); amt.inputMode = 'numeric'; amt.placeholder = '0'; amt.setAttribute('aria-label', 'ຈຳນວນເງິນ');
    const showAmt = () => { amt.value = expDraft.amount ? commas(expDraft.amount) : ''; };
    showAmt(); amt.addEventListener('blur', showAmt);
    amt.addEventListener('input', () => { expDraft.amount = toInt(amt.value); });
    amtWrap.appendChild(amt);
    const add = el('button', 'primary', 'ບັນທຶກລາຍຈ່າຍ'); add.type = 'button';
    add.addEventListener('click', async () => {
      if (!(expDraft.amount > 0)) { toast('ກະລຸນາໃສ່ຈຳນວນເງິນ'); amt.focus(); return; }
      if (!expDraft.day) { toast('ກະລຸນາເລືອກວັນທີ'); return; }
      add.disabled = true; add.textContent = 'ກຳລັງບັນທຶກ…';
      try {
        await saveExpense({ id: 'x' + Date.now() + Math.random().toString(36).slice(2, 6), day: expDraft.day, category: expDraft.category, note: expDraft.note.trim(), amount: expDraft.amount, byName: me().name, created: Date.now() });
        toast('ບັນທຶກ ' + kip(expDraft.amount) + ' ແລ້ວ');
        expDraft = { day: expDraft.day, category: expDraft.category, note: '', amount: 0 };
        if (expDraft.day.slice(0, 7) !== month) $('#exp-month').value = expDraft.day.slice(0, 7);
        renderExpenses();
      } catch (e) { expError(e); add.disabled = false; add.textContent = 'ບັນທຶກລາຍຈ່າຍ'; }
    });
    const two = el('div', 'set-grid'); two.append(lbl('ວັນທີ', day), lbl('ຈຳນວນເງິນ', amtWrap));
    form.append(lbl('ປະເພດ', cats), two, lbl('ລາຍລະອຽດ', note), add);
    layout.appendChild(form);

    // month summary by category
    const sum = el('section', 'card exp-sum');
    sum.append(el('span', 'stat-label', 'ລາຍຈ່າຍທັງໝົດ · ' + month.split('-').reverse().join('/')), el('b', 'stat-value', kip(total)));
    const byCat = {}; list.forEach(e => { byCat[e.category] = (byCat[e.category] || 0) + e.amount; });
    sum.appendChild(rankBars(Object.entries(byCat).sort((x, y) => y[1] - x[1]).map(([k, v]) => ({ name: catName(k), value: v, sub: Math.round(v / (total || 1) * 100) + '%' }))));
    layout.appendChild(sum);
    box.appendChild(layout);

    // list
    const listCard = el('section', 'card exp-list');
    listCard.appendChild(el('h3', 'set-title', 'ລາຍການ (' + list.length + ')'));
    if (!list.length) listCard.appendChild(el('p', 'muted small', 'ຍັງບໍ່ມີລາຍຈ່າຍໃນເດືອນນີ້. ເພີ່ມລາຍການທຳອິດຢູ່ຂ້າງເທິງ.'));
    list.forEach(e => {
      const row = el('div', 'exp-row');
      const main = el('div', 'exp-main'); main.append(el('span', 'exp-note', e.note || catName(e.category)), el('small', '', shortDate(e.day) + ' · ' + catName(e.category) + (e.byName ? ' · ' + e.byName : '')));
      const del = iconButton('ລຶບລາຍຈ່າຍ ' + kip(e.amount), async () => {
        if (!del.dataset.armed) { del.dataset.armed = '1'; del.classList.add('armed'); del.title = 'ກົດອີກຄັ້ງເພື່ອລຶບ'; toast('ກົດອີກຄັ້ງເພື່ອລຶບ ' + kip(e.amount)); return; }
        try { await deleteExpense(e.id); toast('ລຶບແລ້ວ'); renderExpenses(); } catch (err) { expError(err); }
      });
      row.append(main, el('b', 'exp-amt', kip(e.amount)), del);
      listCard.appendChild(row);
    });
    box.appendChild(listCard);
  }

  /* ---- Settings (owner): shop, receipt, LaoQR, staff, menu, option prices, backup ---- */
  const touch = () => { if (dish) { dish.changed = true; dish.warned = false; return; } dirty = true; leaveArmed = false; syncSaveBar(); };
  function syncSaveBar() { $('#save-bar').classList.toggle('show', dirty); $('#tab-settings').classList.toggle('unsaved', dirty); }
  const ICON_TRASH = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 7h15M10 11v6M14 11v6M6.5 7l.9 12.1a1 1 0 0 0 1 .9h7.2a1 1 0 0 0 1-.9L17.5 7M9.5 7V4.5h5V7"/></svg>';
  const toInt = (v) => Math.max(0, Math.round(+String(v).replace(/[^\d]/g, '') || 0));

  // small form building blocks, all styled to match the order screens
  function input(value, onInput, o = {}) {
    const i = el('input', 'field' + (o.cls ? ' ' + o.cls : ''));
    i.type = o.type || 'text'; i.value = value == null ? '' : value;
    if (o.inputMode) i.inputMode = o.inputMode;
    if (o.maxLength) i.maxLength = o.maxLength;
    if (o.placeholder) i.placeholder = o.placeholder;
    if (o.label) i.setAttribute('aria-label', o.label);
    if (o.autocomplete) i.autocomplete = o.autocomplete;
    i.addEventListener('input', () => { onInput(i.value); touch(); });
    return i;
  }
  const commas = (n) => (+n || 0).toLocaleString('en-US');
  function money(value, onInput, label) {                 // "₭ 30,000": commas are put back when you leave the box
    const w = el('span', 'money');
    w.appendChild(el('span', 'money-sym', '₭'));
    const i = input(commas(value), v => onInput(toInt(v)), { inputMode: 'numeric', label, cls: 'num-in' });
    i.addEventListener('blur', () => { i.value = commas(toInt(i.value)); });
    w.appendChild(i);
    return w;
  }
  function field(label, value, onInput, o = {}) {
    const w = el('label', 'set-field' + (o.wide ? ' wide' : ''));
    w.appendChild(el('span', 'set-label', label));
    w.appendChild(o.money ? money(value, onInput, label) : input(value, onInput, o));
    return w;
  }
  function select(label, value, choices, onChange) {
    const s = el('select', 'field'); s.setAttribute('aria-label', label);
    choices.forEach(([v, t]) => { const o = el('option', '', t); o.value = v; o.selected = String(v) === String(value); s.appendChild(o); });
    s.addEventListener('change', () => { onChange(s.value); touch(); });
    return s;
  }
  function toggle(label, value, onChange, o = {}) {        // on/off switch
    const w = el('label', 'switch');
    const c = el('input'); c.type = 'checkbox'; c.setAttribute('role', 'switch'); c.checked = !!value;
    c.addEventListener('change', () => { onChange(c.checked); touch(); });
    w.append(c, el('span', 'track'), el('span', o.hideLabel ? 'sr-only' : 'switch-label', label));
    return w;
  }
  function segmented(label, value, choices, onChange) {   // same look as dine-in / takeaway
    const g = el('div', 'segment seg-sm'); g.setAttribute('role', 'radiogroup'); g.setAttribute('aria-label', label);
    choices.forEach(([v, t]) => {
      const b = el('button', '', t); b.type = 'button'; b.setAttribute('aria-pressed', String(v) === String(value));
      b.addEventListener('click', () => { onChange(v); touch(); [...g.children].forEach(x => x.setAttribute('aria-pressed', x === b)); });
      g.appendChild(b);
    });
    return g;
  }
  const button = (text, cls, fn) => { const b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', fn); return b; };
  const iconButton = (label, fn) => { const b = button('', 'icon-act', fn); b.innerHTML = ICON_TRASH; b.setAttribute('aria-label', label); b.title = label; return b; };
  function section(id, title, note) {
    const s = el('section', 'set-sec'); s.id = 'set-' + id; s.setAttribute('aria-labelledby', 'set-h-' + id);
    const h = el('header', 'set-head'); const t = el('h3', 'set-title', title); t.id = 'set-h-' + id;
    h.appendChild(t); if (note) h.appendChild(el('p', 'set-note', note));
    s.appendChild(h); return s;
  }
  function line(label, hint, control) {                    // label on the left, control on the right
    const r = el('div', 'set-line'), t = el('div', 'set-line-text');
    t.appendChild(el('span', 'set-line-label', label));
    if (hint) t.appendChild(el('span', 'set-note', hint));
    r.append(t, control); return r;
  }

  function renderSettings() {
    const keepY = window.scrollY;
    const box = $('#settings-body'); box.innerHTML = '';
    const defaultPin = (s) => cloud.on ? s.isDefaultPin && !s.pin : s.pin === DEFAULT_PIN;

    const lines = (...rows) => { const l = el('div', 'set-lines'); l.append(...rows); return l; };

    /* Shop */
    const shop = section('shop', 'ຂໍ້ມູນຮ້ານ', 'ຊື່, ເບີໂທ ແລະ ທີ່ຢູ່ ພິມຢູ່ຫົວໃບບິນ.');
    const g1 = el('div', 'set-grid');
    g1.append(
      field('ຊື່ຮ້ານ', sd.shop.name, v => { sd.shop.name = v; }),
      field('ເບີໂທ', sd.shop.phone, v => { sd.shop.phone = v; }, { inputMode: 'tel', placeholder: '020 xxxx xxxx' }),
      field('ທີ່ຢູ່', sd.shop.address, v => { sd.shop.address = v; }, { wide: true, placeholder: 'ບ້ານ, ເມືອງ, ແຂວງ' }));
    shop.append(g1, lines(
      line('ຮູບເມນູ', 'ເມນູທີ່ບໍ່ມີຮູບຂອງຮ້ານເອງ ໃຊ້ໄອຄອນ ຫຼື ຮູບຖ່າຍຕົວຢ່າງ', segmented('ຮູບເມນູ', sd.shop.menuLook || 'art', [['art', 'ໄອຄອນ'], ['photo', 'ຮູບຖ່າຍ']], v => { sd.shop.menuLook = v; }))));
    box.appendChild(shop);

    /* Receipt */
    const rc = section('receipt', 'ໃບບິນ ແລະ ການພິມ');
    const g2 = el('div', 'set-grid');
    g2.append(field('ຂໍ້ຄວາມທ້າຍໃບບິນ', sd.shop.footer, v => { sd.shop.footer = v; }, { wide: true }));
    rc.append(g2, lines(
      line('ຂະໜາດເຈ້ຍ', 'ຕາມເຄື່ອງພິມໃບບິນຂອງຮ້ານ', segmented('ຂະໜາດເຈ້ຍ', sd.shop.paper, [[58, '58 mm'], [80, '80 mm'], [210, 'A4']], v => { sd.shop.paper = +v; })),
      line('ພິມອັດຕະໂນມັດ', 'ພິມໃບບິນທັນທີຫຼັງຢືນຢັນການຊຳລະ', toggle('ພິມອັດຕະໂນມັດ', sd.shop.autoPrint, v => { sd.shop.autoPrint = v; }, { hideLabel: true })),
      line('ທົດລອງພິມ', 'ພິມໃບບິນຕົວຢ່າງດ້ວຍຂໍ້ມູນໃນໜ້ານີ້', button('ພິມໃບບິນທົດລອງ', 'pill-btn plain', () => {
        const keep = cfg; cfg = sd;
        printReceipt({ no: todaySeq(), code: nextCode(), at: Date.now(), mode: 'dine', ref: '5', staffName: me().name, lines: [{ name: 'ລາເຕ້', opts: 'ເຢັນ', qty: 1, total: 35000 }], total: 35000, vat: vatOf(35000), method: 'cash', received: 50000, change: 15000 });
        cfg = keep;
      }))));
    box.appendChild(rc);

    /* LaoQR */
    const qr = section('qr', 'LaoQR ຂອງຮ້ານ', 'ບັນທຶກຮູບ QR ຮັບເງິນຂອງຮ້ານຈາກແອັບທະນາຄານ (BCEL One, LDB, JDB…) ແລ້ວອັບໂຫຼດ. ລູກຄ້າສະແກນ ແລະ ໃສ່ຍອດເງິນເອງ.');
    const qrRow = el('div', 'qr-row');
    const tile = el('div', 'qr-tile' + (sdQR ? '' : ' empty'));
    if (sdQR) { const im = el('img'); im.src = sdQR; im.alt = 'LaoQR ຂອງຮ້ານ'; tile.appendChild(im); } else tile.appendChild(el('span', '', 'ຍັງບໍ່ມີ QR'));
    const acts = el('div', 'qr-acts');
    const up = el('label', 'pill-btn plain'); up.append(sdQR ? 'ປ່ຽນຮູບ QR' : 'ອັບໂຫຼດຮູບ QR');
    const fi = el('input'); fi.type = 'file'; fi.accept = 'image/*'; fi.hidden = true;
    fi.addEventListener('change', () => { if (fi.files[0]) readImage(fi.files[0], 700, 'image/png', (u) => { sdQR = u; touch(); renderSettings(); }); });
    up.appendChild(fi); acts.appendChild(up);
    if (sdQR) acts.appendChild(button('ລຶບ QR', 'text-btn quiet-danger', () => { sdQR = null; touch(); renderSettings(); }));
    qrRow.append(tile, acts); qr.append(qrRow, lines(
      line('ກວດສະລິບ LaoQR', 'ຕ້ອງຖ່າຍຮູບສະລິບຂອງລູກຄ້າກ່ອນຢືນຢັນ; ສະລິບດຽວໃຊ້ໄດ້ບິນດຽວ', toggle('ກວດສະລິບ LaoQR', sd.shop.slipRequired !== false, v => { sd.shop.slipRequired = v; }, { hideLabel: true }))));
    box.appendChild(qr);

    /* Security */
    const sec = section('security', 'ຄວາມປອດໄພ');
    sec.appendChild(lines(
      line('ລັອກໜ້າຈໍ', 'ຖາມ PIN ອີກເມື່ອອອກໄປແອັບອື່ນ ຫຼື ປິດໜ້າຈໍ iPad', segmented('ລັອກໜ້າຈໍ', sd.shop.lockAfter == null ? 60 : sd.shop.lockAfter, [[0, 'ທັນທີ'], [60, '1 ນາທີ'], [300, '5 ນາທີ']], v => { sd.shop.lockAfter = +v; }))));
    box.appendChild(sec);

    /* Staff */
    const st = section('staff', 'ພະນັກງານ ແລະ PIN', 'ເຈົ້າຂອງຮ້ານ: ເບິ່ງລາຍງານ, ຍົກເລີກບິນ, ປ່ຽນການຕັ້ງຄ່າ. ພະນັກງານ: ຂາຍ ແລະ ພິມໃບບິນ.');
    const defaults = sd.staff.filter(defaultPin).length;
    if (defaults) st.appendChild(el('p', 'warn', defaults + ' ຄົນຍັງໃຊ້ PIN ເລີ່ມຕົ້ນ ' + DEFAULT_PIN + ': ຕັ້ງ PIN ໃໝ່ໃຫ້ແຕ່ລະຄົນ.'));
    const table = el('div', 'staff-table');
    const head = el('div', 'staff-row head'); ['', 'ຊື່', cloud.on ? 'PIN ໃໝ່' : 'PIN', 'ສິດ', ''].forEach(t => head.appendChild(el('span', '', t)));
    table.appendChild(head);
    sd.staff.forEach((s, i) => {
      const row = el('div', 'staff-row');
      const pinBox = el('div', 'pin-cell');
      pinBox.appendChild(input(s.pin, v => { s.pin = v.replace(/\D/g, ''); }, {
        inputMode: 'numeric', maxLength: PIN_LEN, type: 'tel', label: 'PIN ' + (s.name || ''), cls: 'num-in pin-in', autocomplete: 'off',
        placeholder: cloud.on && !s._new ? '••••••' : PIN_LEN + ' ຕົວ' }));
      if (defaultPin(s)) pinBox.appendChild(el('span', 'badge-warn', 'PIN ເລີ່ມຕົ້ນ'));
      const self = s.id === state.staff;
      row.append(
        el('span', 'ini', (s.name || '?').charAt(0)),
        input(s.name, v => { s.name = v.trim(); }, { label: 'ຊື່ພະນັກງານ', placeholder: 'ຊື່' }),
        pinBox,
        segmented('ສິດ', s.role, [['staff', 'ພະນັກງານ'], ['owner', 'ເຈົ້າຂອງຮ້ານ']], v => { s.role = v; }),
        self ? el('span', 'me-tag', 'ທ່ານ') : iconButton('ລຶບ ' + (s.name || 'ພະນັກງານ'), () => { sd.staff.splice(i, 1); touch(); renderSettings(); }));
      table.appendChild(row);
    });
    st.appendChild(table);
    st.appendChild(button('+ ເພີ່ມພະນັກງານ', 'add-btn', () => { sd.staff.push({ id: 's' + Date.now(), name: '', pin: '', role: 'staff', _new: true }); touch(); renderSettings(); }));
    if (cloud.on) st.appendChild(el('p', 'set-note', 'ປ່ອຍຊ່ອງ PIN ວ່າງ = ໃຊ້ PIN ເດີມ. ຄົນທີ່ຖືກປ່ຽນ PIN ຈະຖືກອອກຈາກລະບົບ.'));
    box.appendChild(st);

    /* Categories: rename, add, delete when empty */
    const cs = section('cats', 'ໝວດເມນູ', 'ຊື່ໝວດທີ່ສະແດງຢູ່ແຖບຊ້າຍຂອງໜ້າຂາຍ. ລຶບໄດ້ເມື່ອບໍ່ມີເມນູໃນໝວດ.');
    const cg = el('div', 'cat-edit');
    sd.categories.forEach((c, i) => {
      const row = el('div', 'cat-row');
      const ic = el('span', 'cat-ic'); ic.innerHTML = catIcon(c.id);
      const used = sd.menu.filter(m => m.cat === c.id).length;
      row.append(ic,
        input(c.name, v => { c.name = v.trim(); }, { label: 'ຊື່ໝວດ', placeholder: 'ຊື່ໝວດ' }),
        el('span', 'muted small', c.id === 'all' ? 'ສະແດງທຸກເມນູ' : used + ' ລາຍການ'),
        c.id === 'all' || used ? el('span') : iconButton('ລຶບໝວດ ' + c.name, () => { sd.categories.splice(i, 1); touch(); renderSettings(); }));
      cg.appendChild(row);
    });
    cs.append(cg, button('+ ເພີ່ມໝວດ', 'add-btn', () => {
      const id = 'k' + Date.now(); sd.categories.push({ id, name: '' }); touch(); renderSettings();
      const ins = $$('#set-cats .cat-row input.field'); if (ins.length) ins[ins.length - 1].focus();
    }));
    box.appendChild(cs);

    /* Menu: a plain list; a drink opens in its own editor (openDish) */
    box.appendChild(menuList());

    /* Options: groups (temperature, size, milk, toppings…), their choices and extra prices */
    const BUILT_IN = ['temp', 'size', 'sweet', 'milk'];
    const op = section('prices', 'ຕົວເລືອກ ແລະ ລາຄາເພີ່ມ', 'ເພີ່ມ, ປ່ຽນຊື່ ຫຼື ລຶບຕົວເລືອກໄດ້. ລາຄາແມ່ນບວກເພີ່ມຈາກລາຄາເມນູ (0 = ບໍ່ບວກ). ★ = ເລືອກໄວ້ກ່ອນ.');
    Object.entries(sd.options).forEach(([gid, G]) => {
      const grp = el('div', 'opt-group');
      const head = el('div', 'opt-group-head');
      head.appendChild(input(G.label, v => { G.label = v.trim(); }, { label: 'ຊື່ກຸ່ມຕົວເລືອກ', placeholder: 'ຊື່ກຸ່ມ ເຊັ່ນ ທັອບປິ້ງ', cls: 'group-in' }));
      if (!BUILT_IN.includes(gid)) head.appendChild(button('ລຶບກຸ່ມນີ້', 'text-btn quiet-danger', () => {
        delete sd.options[gid]; sd.menu.forEach(m => { m.opts = m.opts.filter(x => x !== gid); }); touch(); renderSettings();
      }));
      grp.appendChild(head);
      G.choices.forEach((c, i) => {
        const row = el('div', 'opt-row');
        const isDef = (G.defaultIndex || 0) === i;
        const star = button('', 'def-btn', () => { G.defaultIndex = i; touch(); renderSettings(); });
        star.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/></svg>';
        star.setAttribute('aria-pressed', isDef); star.setAttribute('aria-label', 'ເລືອກໄວ້ກ່ອນ: ' + c.name); star.title = 'ເລືອກໄວ້ກ່ອນ';
        row.append(star,
          input(c.name, v => { c.name = v.trim(); if (gid === 'size') c.short = c.name.split(' · ')[0]; }, { label: 'ຊື່ຕົວເລືອກ', placeholder: 'ຊື່ຕົວເລືອກ' }),
          money(c.add, v => { c.add = v; }, 'ລາຄາເພີ່ມ ' + c.name),
          G.choices.length > 1 ? iconButton('ລຶບ ' + (c.name || 'ຕົວເລືອກ'), () => {
            G.choices.splice(i, 1);
            if ((G.defaultIndex || 0) >= G.choices.length || (G.defaultIndex || 0) === i) G.defaultIndex = 0;
            else if ((G.defaultIndex || 0) > i) G.defaultIndex--;
            touch(); renderSettings();
          }) : el('span'));
        grp.appendChild(row);
      });
      grp.appendChild(button('+ ເພີ່ມຕົວເລືອກ', 'add-btn', () => {
        const id = 'c' + Date.now(); G.choices.push({ id, name: '', add: 0 }); touch(); renderSettings();
        const rows = $$('#set-prices .opt-group')[Object.keys(sd.options).indexOf(gid)]; if (rows) { const ins = $$('.opt-row input.field', rows); if (ins.length) ins[ins.length - 2].focus(); }
      }));
      op.appendChild(grp);
    });
    const sg = el('div', 'opt-group');
    const sh = el('div', 'opt-group-head'); sh.appendChild(el('h4', '', sd.shot.label + ' (ຕໍ່ຊັອດ)')); sg.appendChild(sh);
    const sr = el('div', 'opt-row shot-row'); sr.append(el('span'), el('span', 'muted small', 'ສູງສຸດ ' + sd.shot.max + ' ຊັອດ'), money(sd.shot.price, v => { sd.shot.price = v; }, 'ລາຄາຕໍ່ຊັອດ'), el('span'));
    sg.appendChild(sr); op.appendChild(sg);
    op.appendChild(button('+ ເພີ່ມກຸ່ມຕົວເລືອກໃໝ່ (ເຊັ່ນ ທັອບປິ້ງ)', 'add-btn', () => {
      const gid = 'g' + Date.now();
      sd.options[gid] = { label: '', defaultIndex: 0, choices: [{ id: 'none', name: 'ບໍ່ໃສ່', add: 0 }, { id: 'c' + Date.now(), name: '', add: 0 }] };
      touch(); renderSettings();
      const groups = $$('#set-prices .opt-group'); const g = groups[Object.keys(sd.options).indexOf(gid)]; if (g) $('.group-in', g).focus();
    }));
    box.appendChild(op);

    /* Backup */
    const bk = section('backup', 'ສຳຮອງຂໍ້ມູນ', cloud.on
      ? 'ຂໍ້ມູນທັງໝົດຢູ່ໃນ cloud ແລະ ສຳຮອງອັດຕະໂນມັດທຸກມື້.'
      : 'ຂໍ້ມູນທັງໝົດຢູ່ໃນ iPad ເຄື່ອງນີ້ເທົ່ານັ້ນ: ສຳຮອງທຸກອາທິດ.');
    const bl = el('div', 'set-lines');
    bl.appendChild(line('ດາວໂຫຼດໄຟລ໌ສຳຮອງ', 'ເມນູ, ພະນັກງານ, ການຕັ້ງຄ່າ ແລະ ຍອດຂາຍທັງໝົດ ເປັນໄຟລ໌ດຽວ', button('ດາວໂຫຼດ', 'pill-btn plain', exportBackup)));
    if (!cloud.on) {
      const rl = el('label', 'pill-btn plain'); rl.append('ເລືອກໄຟລ໌');
      const ri = el('input'); ri.type = 'file'; ri.accept = '.json,application/json'; ri.hidden = true;
      ri.addEventListener('change', () => { if (ri.files[0]) importBackup(ri.files[0]); });
      rl.appendChild(ri);
      bl.appendChild(line('ກູ້ຄືນຈາກໄຟລ໌ສຳຮອງ', 'ໃຊ້ເມື່ອຍ້າຍໄປ iPad ເຄື່ອງໃໝ່', rl));
    }
    bk.appendChild(bl); box.appendChild(bk);

    const keep = adminTab === 'menu' ? [menuView] : (PAGES[adminTab] || {}).sections || [];
    $$('#settings-body > .set-sec').forEach(sec => { if (!keep.includes(sec.id.slice(4))) sec.remove(); });
    if (adminTab === 'menu') box.prepend(menuTabs());
    syncSaveBar();
    window.scrollTo(0, keepY);
  }

  /* ---- Menu page: Drinks / Categories / Options ---- */
  let menuQuery = '';
  function menuTabs() {
    const g = el('div', 'segment menu-tabs'); g.setAttribute('role', 'group'); g.setAttribute('aria-label', 'ເມນູ ແລະ ລາຄາ');
    [['menu', 'ເຄື່ອງດື່ມ'], ['cats', 'ໝວດ'], ['prices', 'ຕົວເລືອກ']].forEach(([v, t]) => {
      const b = button(t, '', () => {
        if (v === menuView) return;
        // unsaved category/option changes: same two-tap warning as leaving the page
        leaveSection(() => { menuView = v; sd = clone(cfg); sdQR = shopQR; renderSettings(); });
      });
      b.setAttribute('aria-pressed', v === menuView); g.appendChild(b);
    });
    return g;
  }
  const catsOf = (c) => c.categories.filter(x => x.id !== 'all');
  function dishPicture(box, m, photo) {                        // own photo, else the default picture, else the first letter
    box.style.backgroundImage = ''; $$('.art-ic, .ph', box).forEach(n => n.remove());
    const url = photo || (photo === null ? null : photoOf(m.id));
    if (url) { box.style.backgroundImage = 'url(' + url + ')'; return; }
    const art = artOf(m);
    if (art) box.insertAdjacentHTML('afterbegin', art);
    else box.prepend(el('span', 'ph', (m.name || '?').replace(/^[ເແໂໄໃ]/, '').charAt(0)));
  }
  function menuList() {
    const s = section('menu', 'ເຄື່ອງດື່ມ', 'ປິດສະວິດ ເພື່ອເຊື່ອງເມນູທີ່ໝົດຊົ່ວຄາວ. ບັນທຶກໃຫ້ທັນທີ.');
    const bar = el('div', 'dish-bar');
    const find = el('label', 'search'); find.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';
    const q = el('input'); q.type = 'search'; q.id = 'dish-search'; q.placeholder = 'ຄົ້ນຫາເມນູ'; q.setAttribute('aria-label', 'ຄົ້ນຫາເມນູ'); q.value = menuQuery;
    find.appendChild(q);
    bar.append(find, button('+ ເພີ່ມເມນູ', 'pill-btn plain', () => openDish(null)));
    const list = el('div', 'dish-list');
    const draw = () => {
      list.innerHTML = '';
      const k = menuQuery.trim().toLowerCase();
      catsOf(sd).forEach(cat => {
        const items = sd.menu.filter(m => m.cat === cat.id && (!k || (m.name + ' ' + (m.desc || '') + ' ' + m.id).toLowerCase().includes(k)));
        if (!items.length) return;
        const h = el('div', 'menu-group-head'); h.append(el('h4', '', cat.name), el('span', 'muted small', items.length + ' ລາຍການ'));
        list.appendChild(h);
        items.forEach(m => list.appendChild(dishRow(m)));
      });
      if (!list.children.length) list.appendChild(el('p', 'empty muted', 'ບໍ່ພົບເມນູ'));
    };
    q.addEventListener('input', () => { menuQuery = q.value; draw(); });
    draw(); s.append(bar, list); return s;
  }
  function dishRow(m) {
    const row = el('div', 'dish-row' + (m.off ? ' off' : '')); row.dataset.id = m.id;
    const open = button('', 'dish-open', () => openDish(m)); open.setAttribute('aria-label', 'ແກ້ໄຂ ' + m.name + ' ' + kip(m.price));
    const pic = el('span', 'dish-pic'); dishPicture(pic, m);
    const text = el('span', 'dish-text'); text.append(el('b', '', m.name), el('small', '', m.off ? 'ປິດຂາຍຢູ່' : m.desc || ''));
    open.append(pic, text, el('span', 'dish-price num', kip(m.price)));
    open.insertAdjacentHTML('beforeend', '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 6l6 6-6 6"/></svg>');
    const sw = el('label', 'switch'), c = el('input'); c.type = 'checkbox'; c.setAttribute('role', 'switch'); c.checked = !m.off;
    sw.append(c, el('span', 'track'), el('span', 'sr-only', 'ມີຂາຍ ' + m.name));
    c.addEventListener('change', async () => {
      c.disabled = true;
      const next = clone(cfg), x = next.menu.find(y => y.id === m.id), on = c.checked;
      if (x) x.off = !on;
      if (await saveConfig(next, shopQR)) { toast('✓ ບັນທຶກແລ້ວ: ' + m.name + (on ? ' ມີຂາຍ' : ' ປິດຂາຍ')); afterMenuSave(); }
      else { c.checked = !on; c.disabled = false; }
    });
    row.append(open, sw); return row;
  }
  function afterMenuSave() { sd = clone(cfg); sdQR = shopQR; if (adminTab === 'menu' && !$('#screen-admin').hidden) renderSettings(); }

  /* ---- One drink: edited on a copy; nothing changes until Save ---- */
  let dish = null;                                                // { m, isNew, photo: undefined | data URL | null (default picture), changed, busy }
  function openDish(m) {
    dish = { m: m ? clone(m) : { id: 'm' + Date.now(), cat: (catsOf(cfg)[0] || {}).id, name: '', desc: '', price: 0, opts: ['temp', 'sweet'].filter(g => cfg.options[g]) }, isNew: !m, photo: undefined, changed: false, busy: false };
    const d = dish, x = d.m, body = $('#dish-body'); body.innerHTML = '';
    $('#dish-title').textContent = m ? m.name : 'ເມນູໃໝ່';
    const row = el('div', 'dish-photo'), pic = el('label', 'photo-btn'), acts = el('div', 'dish-photo-acts');
    const file = el('input'); file.type = 'file'; file.accept = 'image/*'; file.id = 'dish-file'; file.setAttribute('aria-label', 'ເລືອກຮູບ');
    const cam = el('span', 'cam'); cam.innerHTML = CAM_ICON; pic.append(file, cam);
    const pick = el('label', 'text-btn', 'ເລືອກຮູບ'); pick.htmlFor = 'dish-file';
    const reset = button('ໃຊ້ຮູບເລີ່ມຕົ້ນ', 'text-btn quiet-danger', () => { d.photo = null; touch(); drawPic(); });
    const drawPic = () => { dishPicture(pic, x, d.photo === null ? defaultPhoto(x.id) : d.photo); reset.hidden = d.photo === null || !(d.photo || store.get('img:' + x.id, null)); };
    const use = (f) => readImage(f, 480, 'image/jpeg', url => { if (dish !== d) return; d.photo = url; touch(); drawPic(); });
    file.addEventListener('change', () => { if (file.files[0]) use(file.files[0]); });
    pic.addEventListener('dragover', e => e.preventDefault());
    pic.addEventListener('drop', e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f && f.type.startsWith('image/')) use(f); });
    drawPic(); acts.append(pick, reset); row.append(pic, acts);
    const grid = el('div', 'set-grid'), catBox = el('label', 'set-field');
    catBox.append(el('span', 'set-label', 'ໝວດ'), select('ໝວດ', x.cat, catsOf(cfg).map(c => [c.id, c.name]), v => { x.cat = v; }));
    grid.append(
      field('ຊື່ເມນູ', x.name, v => { x.name = v.trim(); }, { wide: true, cls: 'name-in' }),
      field('ລາຄາ', x.price, v => { x.price = v; }, { money: true }), catBox,
      field('ລາຍລະອຽດ', x.desc, v => { x.desc = v; }, { wide: true, placeholder: 'ລາຍລະອຽດສັ້ນໆ' }));
    const og = el('div', 'set-field'), chips = el('div', 'opt-chips'), ids = Object.keys(cfg.options);
    const chip = (label, on, flip) => {
      const b = button(label, 'opt-chip', () => { const v = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', v); flip(v); touch(); });
      b.setAttribute('aria-pressed', !!on); chips.appendChild(b);
    };
    ids.forEach(k => chip(cfg.options[k].label, x.opts.includes(k), v => { x.opts = ids.filter(o => o === k ? v : x.opts.includes(o)); }));
    chip('ເພີ່ມຊັອດ', x.shot, v => { x.shot = v; });
    og.append(el('span', 'set-label', 'ຕົວເລືອກທີ່ຖາມຕອນຂາຍ'), chips);
    body.append(row, grid, og,
      line('ມີຂາຍ', 'ປິດເພື່ອເຊື່ອງຈາກໜ້າຂາຍ', toggle('ມີຂາຍ', !x.off, v => { x.off = !v; }, { hideLabel: true })));
    if (m) {
      const del = button('ລຶບເມນູນີ້', 'text-btn quiet-danger dish-del', async () => {
        if (!del.dataset.armed) { del.dataset.armed = '1'; del.textContent = 'ກົດອີກຄັ້ງເພື່ອລຶບ ' + m.name; return; }
        const next = clone(cfg); next.menu = next.menu.filter(y => y.id !== x.id);
        await commitDish(d, next, '✓ ລຶບແລ້ວ: ' + m.name);
      });
      body.appendChild(del);
    }
    $('#dish').hidden = false; $('#dish-scrim').hidden = false; body.scrollTop = 0; $('#dish-close').focus();
  }
  const defaultPhoto = (id) => (cfg.shop.menuLook === 'photo' && typeof MENU_PHOTOS !== 'undefined' && MENU_PHOTOS[id]) || null;
  function closeDish() { dish = null; $('#dish').hidden = true; $('#dish-scrim').hidden = true; }
  function leaveDish() {                                          // ✕, outside tap, Escape: warn once if something changed
    if (!dish || dish.busy) return;
    if (dish.changed && !dish.warned) { dish.warned = true; toast('ຍັງບໍ່ໄດ້ບັນທຶກ: ກົດອີກຄັ້ງເພື່ອປິດໂດຍບໍ່ບັນທຶກ'); return; }
    closeDish();
  }
  async function commitDish(d, next, msg) {
    if (d.busy) return; d.busy = true;
    const foot = $$('#dish button'); foot.forEach(b => { b.disabled = true; }); $('#dish-save').textContent = 'ກຳລັງບັນທຶກ…';
    let ok = await saveConfig(next, shopQR), photoOk = true;
    if (ok && d.photo !== undefined) photoOk = await savePhoto(d.m.id, d.photo);
    foot.forEach(b => { b.disabled = false; }); $('#dish-save').textContent = 'ບັນທຶກ'; d.busy = false;
    if (!ok) return;
    toast(photoOk ? msg : 'ບັນທຶກເມນູແລ້ວ, ແຕ່ບັນທຶກຮູບບໍ່ສຳເລັດ');
    if (dish === d) closeDish();
    afterMenuSave();
  }
  async function savePhoto(id, url) {
    try {
      const path = 'images/' + encodeURIComponent(id);
      if (cloud.on) await api(url ? 'PUT' : 'DELETE', path, url ? { data: url } : undefined);
      if (url) return store.set('img:' + id, url);
      store.del('img:' + id); return true;
    } catch (e) { return false; }
  }
  $('#dish-save').addEventListener('click', () => {
    if (!dish) return;
    const d = dish, next = clone(cfg), i = next.menu.findIndex(y => y.id === d.m.id);
    if (i < 0) next.menu.push(clone(d.m)); else next.menu[i] = clone(d.m);
    if (!d.m.name) { toast('ກະລຸນາໃສ່ຊື່ເມນູ'); return; }
    commitDish(d, next, '✓ ບັນທຶກແລ້ວ: ' + d.m.name + ' ' + kip(d.m.price));
  });
  $('#dish-cancel').addEventListener('click', () => { if (dish && !dish.busy) closeDish(); });
  $('#dish-close').addEventListener('click', leaveDish);
  $('#dish-scrim').addEventListener('click', leaveDish);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && dish) leaveDish(); });

  $('#settings-discard').addEventListener('click', () => {
    sd = clone(cfg); sdQR = shopQR; dirty = false; leaveArmed = false;
    renderSettings(); toast('ຍົກເລີກການປ່ຽນແປງແລ້ວ');
  });

  // Saves a whole config (server first when online). Returns true when it is saved; otherwise says why.
  async function saveConfig(c, qr) {
    const err = validate(c);
    if (err) { toast(err); return false; }
    if (cloud.on) {                                               // cloud: the server saves it for every iPad
      const { staff, ...rest } = c;
      try {
        await api('PUT', 'config', {
          config: Object.assign(rest, { staff: staff.map(s => ({ id: s.id, name: s.name, role: s.role, pin: s.pin || '' })) }),
          qr
        });
        await pullConfig();
      } catch (e) {
        toast(!e.status ? 'ບໍ່ມີອິນເຕີເນັດ: ຕ້ອງອອນລາຍເພື່ອບັນທຶກການຕັ້ງຄ່າ' : e.status === 401 || e.status === 403 ? 'ກະລຸນາອອກ ແລ້ວເຂົ້າລະບົບເຈົ້າຂອງຮ້ານໃໝ່ (ອອນລາຍ)' : 'ບັນທຶກບໍ່ສຳເລັດ: ' + e.message);
        return false;
      }
    } else {
      if (!store.set('config', c)) { toast('ບັນທຶກບໍ່ສຳເລັດ (ພື້ນທີ່ເຕັມ)'); return false; }
      cfg = clone(c);
      shopQR = qr; if (shopQR) store.set('qr', shopQR); else try { store.del('qr'); } catch (e) {}
    }
    state.lines = state.lines.filter(l => itemById(l.id) && !itemById(l.id).off);   // drop lines for removed drinks
    return true;
  }
  $('#settings-save').addEventListener('click', async () => {
    const btn = $('#settings-save');
    btn.disabled = true; btn.textContent = 'ກຳລັງບັນທຶກ…';
    const ok = await saveConfig(sd, sdQR);
    btn.disabled = false; btn.textContent = 'ບັນທຶກການຕັ້ງຄ່າ';
    if (!ok) return;
    sd = clone(cfg); sdQR = shopQR;
    dirty = false; leaveArmed = false; syncSaveBar();
    toast('✓ ບັນທຶກແລ້ວ');
    if (!isOwner()) { openPos(); return; }
    renderSettings(); renderStaff();
  });
  function validate(c) {
    if (!c.shop.name.trim()) return 'ກະລຸນາໃສ່ຊື່ຮ້ານ';
    for (const s of c.staff) {
      if (!s.name) return 'ພະນັກງານທຸກຄົນຕ້ອງມີຊື່';
      if (cloud.on && !s._new && !s.pin) continue;              // cloud: empty = keep the current PIN
      const kept = !cloud.on && !s._new && (staffById(s.id) || {}).pin === s.pin;   // an older 4-digit PIN left as it is
      if (!(new RegExp('^\\d{' + PIN_LEN + '}$').test(s.pin || '') || (kept && /^\d{4}$/.test(s.pin)))) return 'PIN ຂອງ ' + s.name + ' ຕ້ອງເປັນຕົວເລກ ' + PIN_LEN + ' ຕົວ';
    }
    if (!c.staff.some(s => s.role === 'owner')) return 'ຕ້ອງມີເຈົ້າຂອງຮ້ານຢ່າງໜ້ອຍ 1 ຄົນ';
    if (c.categories.some(k => !k.name)) return 'ໝວດທຸກໝວດຕ້ອງມີຊື່';
    for (const G of Object.values(c.options)) {
      if (!G.label) return 'ກຸ່ມຕົວເລືອກທຸກກຸ່ມຕ້ອງມີຊື່';
      if (!G.choices.length || G.choices.some(x => !x.name)) return 'ຕົວເລືອກໃນ ' + G.label + ' ຕ້ອງມີຊື່';
    }
    for (const m of c.menu) {
      if (!m.name) return 'ເມນູທຸກລາຍການຕ້ອງມີຊື່';
      if (!(m.price > 0)) return 'ກະລຸນາໃສ່ລາຄາ ' + m.name;
    }
    return '';
  }

  async function exportBackup() {
    if (cloud.on) {
      try { const data = await api('GET', 'backup'); download('duaychai-backup_' + dayKey() + '.json', JSON.stringify(data), 'application/json'); }
      catch (e) { toast(!e.status ? 'ຕ້ອງອອນລາຍເພື່ອດາວໂຫຼດ' : 'ດາວໂຫຼດບໍ່ສຳເລັດ: ' + e.message); }
      return;
    }
    let sales = [];
    try { sales = await db.all(); } catch (e) { toast('ອ່ານຍອດຂາຍບໍ່ໄດ້'); return; }
    const expenses = await db.expRange('0000-01-01', '9999-12-31').catch(() => []);
    const data = { app: 'duaychai-pos', version: 1, at: new Date().toISOString(), config: cfg, qr: shopQR, sales, expenses };
    download('duaychai-backup_' + dayKey() + '.json', JSON.stringify(data), 'application/json');
  }
  function importBackup(file) {
    const r = new FileReader();
    r.onload = async () => {
      let data;
      try { data = JSON.parse(r.result); } catch (e) { toast('ໄຟລ໌ບໍ່ຖືກຕ້ອງ'); return; }
      if (!data || data.app !== 'duaychai-pos' || !data.config) { toast('ບໍ່ແມ່ນໄຟລ໌ສຳຮອງຂອງແອັບນີ້'); return; }
      try { for (const s of data.sales || []) await db.put(s); for (const x of data.expenses || []) await db.expPut(x); } catch (e) { toast('ກູ້ຄືນຍອດຂາຍບໍ່ສຳເລັດ'); return; }
      cfg = Object.assign(clone(DEFAULTS), data.config); store.set('config', cfg);
      shopQR = data.qr || null; if (shopQR) store.set('qr', shopQR);
      const today = (data.sales || []).filter(x => x.day === dayKey() && x.code).reduce((m, x) => Math.max(m, x.no + 1), 1);
      todaySeq(); state.seq.n = Math.max(state.seq.n, today); store.set('seq', state.seq);
      sd = clone(cfg); sdQR = shopQR; dirty = false;
      toast('ກູ້ຄືນແລ້ວ: ' + (data.sales || []).length + ' ບິນ');
      if (!me() || !isOwner()) { logout(); return; }
      renderSettings(); renderStaff();
    };
    r.readAsText(file);
  }

  /* ---------------- Updates ----------------
     An iPad home-screen app never reloads by itself, so it keeps running an old copy. Check the server for
     a newer version now and then, and reload at a safe moment: PIN screen, or no order in progress. */
  const verOf = (sel, attr) => { const e = $(sel); return e ? (e.getAttribute(attr).split('v=')[1] || '') : ''; };
  const myVersion = verOf('script[src*="js/app.js"]', 'src') + '/' + verOf('link[href*="css/app.css"]', 'href');
  let updateReady = false;
  async function checkUpdate() {
    if (updateReady || location.protocol === 'file:') return maybeReload();
    try {
      const html = await fetch('index.html?check=' + Date.now(), { cache: 'no-store' }).then(r => r.ok ? r.text() : '');
      const js = (html.match(/js\/app\.js\?v=(\d+)/) || [])[1], css = (html.match(/css\/app\.css\?v=(\d+)/) || [])[1];
      if (js && css && js + '/' + css !== myVersion) updateReady = true;
    } catch (e) {}
    maybeReload();
  }
  function maybeReload() {
    if (!updateReady) return;
    const sheetOpen = !$('#sheet').hidden;
    const safe = !$('#screen-login').hidden || (!$('#screen-pos').hidden && !state.lines.length && !sheetOpen);
    if (safe) { toast('ກຳລັງອັບເດດແອັບ…'); setTimeout(() => location.reload(), 600); }
  }
  setInterval(checkUpdate, 120000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkUpdate(); });

  /* ---------------- Start ---------------- */
  if (DEMO) $('#app-ver').textContent += ' · DEMO';
  renderStaff(); setPinMsg();
  $('#install-tip').hidden = !(isIOS && !standalone);
  // every time the app opens: PIN first (the last person is already picked)
  if (state.staff) { pickedStaff = state.staff; state.staff = null; store.set('staff', null); renderStaff(); }
  show('login');
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
  connectCloud();

  // Is this app served by our server? Then use it as the database.
  async function connectCloud() {
    try {
      const r = await fetch('api/health', { cache: 'no-store' });
      const j = await r.json();
      if (j.app === 'duaychai-pos') { cloud.on = true; cloud.online = true; store.set('server', true); }
    } catch (e) { cloud.online = false; }
    if (!cloud.on) return;
    if (cloud.online) {
      try {
        if (Object.keys(cloud.tokens).length) { await pullConfig(); pullImages(); }
        else {                                                    // first start on this iPad: names for the log-in screen
          const r = await api('GET', 'staff', null, null);
          cfg.staff = r.staff;
        }
      } catch (e) {}
    }
    if (state.staff && !staffById(state.staff)) logout();
    if (!$('#screen-login').hidden) { renderStaff(); renderDots(); setPinMsg(); }
    else if (!$('#screen-pos').hidden) openPos();
    renderSync(); syncSales();
    setInterval(async () => {                                     // every 20 s: send waiting bills, check the connection
      if (cloud.dirty || cloud.pending) return syncSales();
      try { await fetch('api/health', { cache: 'no-store' }); cloud.online = true; } catch (e) { cloud.online = false; }
      renderSync();
    }, 20000);
    window.addEventListener('online', () => { cloud.dirty = true; syncSales(); });
    window.addEventListener('offline', () => { cloud.online = false; renderSync(); });
  }
})();
