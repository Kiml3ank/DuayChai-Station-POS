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
  const store = {
    get(k, d) { try { const v = localStorage.getItem('dcs:' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('dcs:' + k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  };
  const toast = (msg) => { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2200); };
  const pad2 = (n) => String(n).padStart(2, '0');
  const dayKey = (d = new Date()) => d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  const timeStr = (t) => { const d = new Date(t); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); };
  const dateStr = (t) => { const d = new Date(t); return pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1) + '/' + d.getFullYear(); };
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;

  /* ---------------- Shop config (editable in Settings, saved on this device) ---------------- */
  const DEFAULT_PIN = '1234';
  const DEFAULTS = { shop: SHOP, staff: STAFF, categories: CATEGORIES, options: OPTIONS, shot: SHOT, menu: MENU };
  function loadConfig() {
    const c = clone(DEFAULTS), saved = store.get('config', null);
    if (!saved) return c;
    Object.assign(c, saved);
    c.shop = Object.assign(clone(SHOP), saved.shop || {});
    return c;
  }
  let cfg = loadConfig();
  let shopQR = store.get('qr', null);            // data URL of the shop's LaoQR image

  /* ---------------- Sales database (IndexedDB on this device) ---------------- */
  const db = (() => {
    let opening = null;
    const open = () => opening || (opening = new Promise((res, rej) => {
      const r = indexedDB.open('duaychai-pos', 1);
      r.onupgradeneeded = () => { const s = r.result.createObjectStore('sales', { keyPath: 'id' }); s.createIndex('day', 'day'); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => { opening = null; rej(r.error); };
    }));
    const run = (mode, fn) => open().then(d => new Promise((res, rej) => {
      const t = d.transaction('sales', mode), req = fn(t.objectStore('sales'));
      t.oncomplete = () => res(req && req.result);
      t.onerror = t.onabort = () => rej(t.error);
    }));
    return {
      put: (sale) => run('readwrite', s => s.put(sale)),
      byDay: (day) => run('readonly', s => s.index('day').getAll(day)),
      range: (a, b) => run('readonly', s => s.index('day').getAll(IDBKeyRange.bound(a, b))),
      all: () => run('readonly', s => s.getAll()),
      del: (id) => run('readwrite', s => s.delete(id))
    };
  })();
  // ask the browser to keep our data (an installed home-screen app is kept anyway)
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  /* ---------------- State ---------------- */
  const state = {
    staff: store.get('staff', null),        // signed-in staff id
    orderNo: store.get('orderNo', cfg.shop.firstOrderNo),
    category: 'all', query: '',
    mode: 'dine', ref: '',                  // dine-in table number / takeaway customer name
    lines: [],                              // { key, id, opts:{temp,size,sweet,milk}, shots, note, qty }
    method: 'cash', cash: ''
  };
  const itemById = (id) => cfg.menu.find(m => m.id === id);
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
  async function sha256(text) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
  }
  function adoptNextNo(n) {                                       // order numbers come from the server
    if (!n) return;
    if (n.setAt > store.get('nextNoSetAt', 0)) { state.orderNo = n.no; store.set('nextNoSetAt', n.setAt); }
    else state.orderNo = Math.max(state.orderNo, n.no);
    store.set('orderNo', state.orderNo);
  }
  async function pullConfig() {
    const r = await api('GET', 'config');
    cfg = Object.assign(clone(DEFAULTS), r.config);
    cfg.shop = Object.assign(clone(SHOP), r.config.shop || {});
    store.set('config', cfg);
    shopQR = r.qr || null;
    if (shopQR) store.set('qr', shopQR); else try { localStorage.removeItem('dcs:qr'); } catch (e) {}
    adoptNextNo(r.nextNo);
  }
  async function pullImages() {
    try {
      const r = await api('GET', 'images');
      Object.entries(r.images).forEach(([id, url]) => store.set('img:' + id, url));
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
        const r = await api('POST', 'sales', { sales: batch });
        const ok = new Set(r.ids);
        for (const s of batch) if (ok.has(s.id)) { s.synced = true; await db.put(s); cloud.pending--; }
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
    item.opts.forEach(g => { const G = cfg.options[g]; o[g] = G.choices[G.defaultIndex || 0].id; });
    return o;
  }
  // "ເຢັນ · M · ນົມໂອ໊ດ": only what differs from a plain drink is shown (sweetness when not 50%, milk when not fresh)
  function optSummary(line) {
    const item = itemById(line.id), parts = [];
    if (item.opts.includes('temp')) parts.push(choice('temp', line.opts.temp).name);
    if (item.opts.includes('size')) parts.push(choice('size', line.opts.size).short);
    if (item.opts.includes('sweet') && line.opts.sweet !== '50') parts.push('ຫວານ ' + choice('sweet', line.opts.sweet).name);
    if (item.opts.includes('milk') && line.opts.milk !== 'fresh') parts.push(choice('milk', line.opts.milk).name);
    if (line.shots) parts.push('+' + line.shots + ' ຊັອດ');
    if (line.note) parts.push('“' + line.note + '”');
    return parts.join(' · ');
  }
  const keyOf = (l) => [l.id, JSON.stringify(l.opts), l.shots || 0, l.note || ''].join('|');

  /* ================= 1. LOG IN ================= */
  let pin = '', pickedStaff = state.staff || (cfg.staff[0] || {}).id;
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
  function renderDots() { $$('#pin-dots i').forEach((d, i) => d.classList.toggle('on', i < pin.length)); }
  function setPinMsg(err) {
    const m = $('#pin-msg');
    const wait = Math.ceil((lockedUntil - Date.now()) / 1000);
    if (wait > 0) { m.textContent = 'ໃສ່ຜິດຫຼາຍເທື່ອ, ລໍຖ້າ ' + wait + ' ວິນາທີ'; m.classList.add('err'); return; }
    m.textContent = typeof err === 'string' ? err : err ? 'ລະຫັດ PIN ບໍ່ຖືກຕ້ອງ, ລອງໃໝ່'
      : allDefaultPins() ? 'ຕັ້ງຄ່າເລີ່ມຕົ້ນ: PIN ' + DEFAULT_PIN + ' · ເຈົ້າຂອງຮ້ານ ກະລຸນາປ່ຽນ PIN ໃນ ຈັດການ → ຕັ້ງຄ່າ' : '';
    m.classList.toggle('err', !!err);
  }
  function pinKey(k) {
    if (Date.now() < lockedUntil) return;
    if (k === 'clear') pin = '';
    else if (k === 'back') pin = pin.slice(0, -1);
    else if (pin.length < 4) pin += k;
    setPinMsg(); renderDots();
    if (pin.length === 4) setTimeout(checkPin, 120);            // checks automatically after the 4th digit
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
        const r = await api('POST', 'login', { staffId: pickedStaff, pin: entered }, null);
        cloud.tokens[r.staff.id] = r.token; store.set('tokens', cloud.tokens);
        ok = true; online = true;
      } catch (e) {
        if (e.status === 429) { lockFor((e.data && e.data.wait) || 30); msg = ''; }
        else if (!e.status) {                                   // no internet: check on the iPad with the last synced PINs
          cloud.online = false;
          if (s && s.check) ok = (await sha256(s.salt + ':' + entered)) === s.check;
          else msg = 'ບໍ່ມີອິນເຕີເນັດ: ການເຂົ້າລະບົບຄັ້ງທຳອິດຕ້ອງອອນລາຍ';
        }
      }
    } else ok = !!s && entered === s.pin;
    checking = false;
    if (ok) {
      fails = 0;
      state.staff = s.id; store.set('staff', s.id);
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
      const b = el('button', '', label); b.type = 'button'; if (aria) b.setAttribute('aria-label', aria);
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
    closeOrderSheet(); renderStaff(); setPinMsg(); show('login');
  }

  /* ================= 2. MENU ================= */
  function openPos() {
    const s = me();
    if (!s) { logout(); return; }
    $('#avatar').textContent = s.name.charAt(0);
    show('pos'); renderCats(); renderCards(); renderOrder();
  }
  $('#logout').addEventListener('click', logout);

  function renderCats() {
    [$('#side-cats'), $('#chip-cats')].forEach((box, isChip) => {
      box.innerHTML = '';
      cfg.categories.forEach(c => {
        const b = el('button'); b.type = 'button'; b.setAttribute('aria-pressed', c.id === state.category);
        if (!isChip) b.appendChild(el('i'));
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
    $('#no-results').hidden = list.length > 0;
    list.forEach(item => {
      const card = el('div', 'dcard'); card.tabIndex = 0; card.setAttribute('role', 'button');
      card.setAttribute('aria-label', item.name + ' ' + kip(item.price));
      // photo drop zone: drop or browse a menu photo (saved on this device)
      // tapping the card opens the drink; only "browse files" (or dropping a file) changes the photo
      const drop = el('div', 'drop');
      // no photo yet: the drink's first letter; the owner adds a photo with the camera button (or by dropping a file)
      const initial = (item.name.replace(/^[ເແໂໄໃ]/, '').charAt(0) || '?');
      drop.innerHTML = '<span class="ph" aria-hidden="true">' + esc(initial) + '</span>';
      const img = store.get('img:' + item.id, null);
      if (img) { drop.style.backgroundImage = `url(${img})`; drop.classList.add('has-img'); }
      if (isOwner()) {
        const cam = el('label', 'browse'); cam.title = img ? 'ປ່ຽນຮູບ' : 'ເພີ່ມຮູບ';
        cam.innerHTML = CAM_ICON + '<input type="file" accept="image/*">';
        cam.setAttribute('aria-label', (img ? 'ປ່ຽນຮູບ ' : 'ເພີ່ມຮູບ ') + item.name);
        cam.addEventListener('click', (e) => e.stopPropagation());
        $('input', cam).addEventListener('change', (e) => { if (e.target.files[0]) saveImage(item, e.target.files[0]); });
        drop.appendChild(cam);
        ['dragenter', 'dragover'].forEach(t => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); }));
        ['dragleave', 'drop'].forEach(t => drop.addEventListener(t, () => drop.classList.remove('over')));
        drop.addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f && f.type.startsWith('image/')) saveImage(item, f); });
      }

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
  function saveImage(item, file) {                             // max 480px so it fits in local storage
    readImage(file, 480, 'image/jpeg', (url) => {
      if (store.set('img:' + item.id, url)) { toast('ບັນທຶກຮູບແລ້ວ'); renderCards(); }
      if (cloud.on) api('PUT', 'images/' + encodeURIComponent(item.id), { data: url }).catch(() => toast('ສົ່ງຮູບຂຶ້ນ cloud ບໍ່ສຳເລັດ'));
      else toast('ບັນທຶກຮູບບໍ່ໄດ້ (ພື້ນທີ່ເຕັມ)');
    });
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
      const minus = el('button', '', '−'), num = el('span', '', '0'), plus = el('button', '', '+');
      minus.type = plus.type = 'button'; minus.setAttribute('aria-label', 'ຫຼຸດຊັອດ'); plus.setAttribute('aria-label', 'ເພີ່ມຊັອດ');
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
  function closeSheet() { $('#sheet').hidden = true; $('#sheet-scrim').hidden = true; draft = null; if (lastFocus) lastFocus.focus(); }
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
    $('#head-sub').textContent = 'ອໍເດີ #' + state.orderNo + ' · ພະນັກງານ ' + s.name;
    $('#order-sub').textContent = '#' + state.orderNo + ' · ' + count + ' ລາຍການ';
    const box = $('#lines'); box.innerHTML = '';
    if (!state.lines.length) box.appendChild(el('p', 'empty-order', 'ຍັງບໍ່ມີລາຍການ: ກົດເຄື່ອງດື່ມເພື່ອເພີ່ມ'));
    state.lines.forEach(l => {
      const item = itemById(l.id);
      const row = el('div', 'line');
      const head = el('div', 'row'); head.append(el('b', '', item.name), el('span', '', kip(lineTotal(l))));
      const opts = el('div', 'opts', optSummary(l));
      const ctl = el('div', 'ctl');
      const minus = el('button', 'round', '−'), qty = el('span', '', l.qty), plus = el('button', 'round', '+'), rm = el('button', 'rm', 'ລຶບ');
      [minus, plus, rm].forEach(b => { b.type = 'button'; });
      minus.setAttribute('aria-label', 'ຫຼຸດ'); plus.setAttribute('aria-label', 'ເພີ່ມ');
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
    $('#co-sub').textContent = 'ອໍເດີ #' + state.orderNo + ' · ' + whereText(state.mode, state.ref);
    const box = $('#co-lines'); box.innerHTML = '';
    state.lines.forEach(l => {
      const r = el('div', 'co-line');
      const left = el('div'); left.append(l.qty + '× ' + itemById(l.id).name, el('small', '', optSummary(l)));
      r.append(left, el('span', '', kip(lineTotal(l)))); box.appendChild(r);
    });
    $('#co-vat').textContent = kip(vatOf(total));
    $('#co-total').textContent = kip(total);
    $('#card-text').textContent = 'ສົ່ງຍອດ ' + kip(total) + ' ໄປເຄື່ອງຮູດບັດແລ້ວ. ກົດຢືນຢັນເມື່ອອະນຸມັດ.';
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
    state.cash = ''; setMethod('cash'); syncCash();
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
    ch.textContent = kip(got - total);
    ch.parentElement.classList.toggle('short', !enough);
    if (state.method === 'cash') $('#confirm-pay').disabled = !enough;   // confirm unlocks once enough cash
  }
  function setMethod(m) {
    state.method = m;
    $$('#screen-checkout .tabs button').forEach(b => b.setAttribute('aria-selected', b.dataset.method === m));
    $('#pay-cash').hidden = m !== 'cash'; $('#pay-card').hidden = m !== 'card'; $('#pay-qr').hidden = m !== 'qr';
    $('#confirm-pay').disabled = m === 'cash' ? (+state.cash || 0) < orderTotal() : false;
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
    const got = state.method === 'cash' ? (+state.cash || 0) : total;
    const sale = {
      id: dayKey(new Date(now)) + '-' + state.orderNo + '-' + now,
      no: state.orderNo, at: now, day: dayKey(new Date(now)),
      staff: s.id, staffName: s.name, mode: state.mode, ref: state.ref,
      lines: state.lines.map(l => ({ id: l.id, name: itemById(l.id).name, opts: optSummary(l), qty: l.qty, unit: unitPrice(l), total: lineTotal(l) })),
      count: orderCount(), total, vat: vatOf(total), vatRate: cfg.shop.vatRate,
      method: state.method, received: got, change: got - total, void: false, synced: false
    };
    let saved = true;
    try { await db.put(sale); } catch (e) { saved = false; console.error(e); }
    lastSale = sale;
    state.orderNo += 1; store.set('orderNo', state.orderNo);       // the number is used up once paid
    state.lines = []; state.ref = ''; state.cash = ''; $('#order-ref').value = '';
    $('#done-title').textContent = 'ຊຳລະແລ້ວ ' + kip(total);
    $('#done-sub').textContent = 'ອໍເດີ #' + sale.no + ' · ' + METHOD_NAME[sale.method] +
      (sale.method === 'cash' ? ' · ເງິນທອນ ' + kip(sale.change) : '');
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
    setTimeout(() => window.print(), 60);
  }
  function receiptHTML(sale, copy) {
    const sh = cfg.shop, vr = Math.round((sale.vatRate != null ? sale.vatRate : sh.vatRate) * 100);
    const r = (a, b, cls) => `<div class="rc-r${cls ? ' ' + cls : ''}"><span>${a}</span><span>${b}</span></div>`;
    return `<div class="rc">
      <div class="rc-c"><b class="rc-shop">${esc(sh.name)}</b>${sh.address ? `<div>${esc(sh.address)}</div>` : ''}${sh.phone ? `<div>ໂທ ${esc(sh.phone)}</div>` : ''}</div>
      <hr>
      ${r('ບິນ #' + sale.no, dateStr(sale.at) + ' ' + timeStr(sale.at))}
      ${r(esc(whereText(sale.mode, sale.ref)), esc(sale.staffName))}
      ${copy ? '<div class="rc-c"><b>** ສຳເນົາ / COPY **</b></div>' : ''}
      ${sale.void ? '<div class="rc-c"><b>** ຍົກເລີກແລ້ວ / VOID **</b></div>' : ''}
      <hr>
      ${sale.lines.map(l => r(l.qty + '× ' + esc(l.name), kip(l.total)) + (l.opts ? `<div class="rc-o">${esc(l.opts)}</div>` : '')).join('')}
      <hr>
      ${r('ລວມທັງໝົດ', kip(sale.total), 'rc-t')}
      ${r('ລວມ VAT ' + vr + '% ແລ້ວ', kip(sale.vat))}
      ${r(METHOD_NAME[sale.method], kip(sale.received))}
      ${sale.method === 'cash' ? r('ເງິນທອນ', kip(sale.change)) : ''}
      <hr>
      <div class="rc-c">${esc(sh.footer || '')}</div>
    </div>`;
  }
  const printReceipt = (sale, copy) => printHTML(receiptHTML(sale, copy));

  /* ================= MANAGE SCREEN ================= */
  let adminTab = 'orders', sd = null, sdQR = null, dirty = false, leaveArmed = false;
  $('#manage').addEventListener('click', openAdmin);
  function openAdmin() {
    closeOrderSheet();
    const owner = isOwner();
    $$('.owner-only').forEach(b => { b.hidden = !owner; });
    $('.admin-tabs').hidden = !owner;
    $('#admin-sub').textContent = (me() || {}).name + (owner ? ' · ເຈົ້າຂອງຮ້ານ' : ' · ພະນັກງານ');
    $('#orders-day').value = dayKey();
    $('#orders-day').disabled = !owner;                              // staff see today's orders only
    $('#orders-day').max = dayKey();
    sd = null; dirty = false; leaveArmed = false;
    setTab(owner && adminTab !== 'orders' ? adminTab : 'orders');
    show('admin');
  }
  function setTab(t) {
    adminTab = t;
    $$('.admin-tabs button').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === t));
    ['orders', 'report', 'settings'].forEach(x => { $('#tab-' + x).hidden = x !== t; });
    if (t === 'orders') renderOrders();
    if (t === 'report') { if (!$('#rep-from').value) setRange('today'); else renderReport(); }
    if (t === 'settings') { if (!sd) { sd = clone(cfg); sdQR = shopQR; } renderSettings(); }
  }
  $$('.admin-tabs button').forEach(b => b.addEventListener('click', () => setTab(b.dataset.tab)));
  $('#admin-back').addEventListener('click', () => {
    if (dirty && !leaveArmed) { leaveArmed = true; toast('ຍັງບໍ່ໄດ້ບັນທຶກການຕັ້ງຄ່າ: ກົດອີກຄັ້ງເພື່ອອອກໂດຍບໍ່ບັນທຶກ'); return; }
    sd = null; dirty = false; openPos();
  });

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
      sm.append(el('b', '', '#' + sale.no), el('span', 'muted', timeStr(sale.at)), el('span', 'grow', sale.staffName + ' · ' + whereText(sale.mode, sale.ref)),
        tags, el('b', 'num', kip(sale.total)));
      d.appendChild(sm);
      const body = el('div', 'sale-body');
      sale.lines.forEach(l => {
        const r = el('div', 'co-line'), left = el('div');
        left.append(l.qty + '× ' + l.name, el('small', '', l.opts));
        r.append(left, el('span', '', kip(l.total))); body.appendChild(r);
      });
      if (sale.method === 'cash') body.appendChild(el('p', 'muted small', 'ຮັບ ' + kip(sale.received) + ' · ທອນ ' + kip(sale.change)));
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
          try { await db.put(sale); toast('ຍົກເລີກບິນ #' + sale.no + ' ແລ້ວ'); } catch (e) { toast('ບັນທຶກບໍ່ສຳເລັດ'); }
          cloud.dirty = true; await syncSales();
          renderOrders();
        });
        act.appendChild(vd);
      }
      body.appendChild(act);
      d.appendChild(body); box.appendChild(d);
    });
  }

  /* ---- Report: totals, by payment, by staff, best sellers; print + CSV ---- */
  let rep = null;
  function setRange(r) {
    const now = new Date(), from = new Date(now);
    if (r === 'week') from.setDate(now.getDate() - 6);
    if (r === 'month') from.setDate(1);
    $('#rep-from').value = dayKey(from); $('#rep-to').value = dayKey(now);
    renderReport();
  }
  $$('#rep-quick button').forEach(b => b.addEventListener('click', () => setRange(b.dataset.range)));
  ['#rep-from', '#rep-to'].forEach(s => $(s).addEventListener('change', renderReport));
  async function renderReport() {
    let a = $('#rep-from').value || dayKey(), b = $('#rep-to').value || dayKey();
    if (a > b) [a, b] = [b, a];
    const box = $('#report-body'); box.innerHTML = '';
    const res = await loadSales(a, b), all = res.sales;
    if (!res.live) box.appendChild(offlineNote());
    all.sort((x, y) => x.at - y.at);
    const sales = all.filter(s => !s.void);
    const sum = (arr, f) => arr.reduce((t, x) => t + f(x), 0);
    const group = (arr, key) => { const m = {}; arr.forEach(s => { const k = key(s); (m[k] = m[k] || { n: 0, total: 0 }); m[k].n++; m[k].total += s.total; }); return m; };
    const items = {};
    sales.forEach(s => s.lines.forEach(l => { const it = items[l.name] = items[l.name] || { qty: 0, total: 0 }; it.qty += l.qty; it.total += l.total; }));
    rep = {
      a, b, all, sales,
      total: sum(sales, s => s.total), vat: sum(sales, s => s.vat), cups: sum(sales, s => s.count),
      voids: all.length - sales.length, voidTotal: sum(all.filter(s => s.void), s => s.total),
      byMethod: group(sales, s => s.method), byStaff: group(sales, s => s.staffName), byDay: group(sales, s => s.day),
      items: Object.entries(items).sort((x, y) => y[1].qty - x[1].qty)
    };
    const tiles = el('div', 'tiles');
    [['ຍອດຂາຍ', kip(rep.total)], ['ຈຳນວນບິນ', sales.length], ['ຈຳນວນແກ້ວ', rep.cups],
     ['ສະເລ່ຍຕໍ່ບິນ', kip(sales.length ? rep.total / sales.length : 0)], ['VAT ໃນຍອດຂາຍ', kip(rep.vat)],
     ['ບິນທີ່ຍົກເລີກ', rep.voids, rep.voids ? kip(rep.voidTotal) : '']]
      .forEach(([k, v, sub]) => { const t = el('div', 'tile'); t.append(el('span', 'muted small', k), el('b', 'num', v)); if (sub) t.appendChild(el('span', 'muted small', sub)); tiles.appendChild(t); });
    box.appendChild(tiles);
    if (!sales.length) { box.appendChild(el('p', 'empty muted', 'ບໍ່ມີຍອດຂາຍໃນຊ່ວງນີ້')); return; }
    const table = (title, head, rows) => {
      const c = el('div', 'card rep-card'); c.appendChild(el('h3', 'rep-h', title));
      const t = el('table', 'rep-table'), tr = el('tr');
      head.forEach(h => tr.appendChild(el('th', '', h))); t.appendChild(tr);
      rows.forEach(r => { const row = el('tr'); r.forEach(v => row.appendChild(el('td', '', v))); t.appendChild(row); });
      c.appendChild(t); return c;
    };
    const grid = el('div', 'rep-grid');
    grid.appendChild(table('ຕາມວິທີຊຳລະ', ['ວິທີ', 'ບິນ', 'ຍອດ'], ['cash', 'card', 'qr'].map(m => [METHOD_NAME[m], (rep.byMethod[m] || { n: 0 }).n, kip((rep.byMethod[m] || { total: 0 }).total)])));
    grid.appendChild(table('ຕາມພະນັກງານ', ['ພະນັກງານ', 'ບິນ', 'ຍອດ'], Object.entries(rep.byStaff).map(([k, v]) => [k, v.n, kip(v.total)])));
    if (a !== b) grid.appendChild(table('ຕາມວັນ', ['ວັນທີ', 'ບິນ', 'ຍອດ'], Object.entries(rep.byDay).map(([k, v]) => [k.split('-').reverse().join('/'), v.n, kip(v.total)])));
    grid.appendChild(table('ເມນູຂາຍດີ', ['ເມນູ', 'ແກ້ວ', 'ຍອດ'], rep.items.map(([k, v]) => [k, v.qty, kip(v.total)])));
    box.appendChild(grid);
  }
  const rangeText = (a, b) => a === b ? a.split('-').reverse().join('/') : a.split('-').reverse().join('/') + ' – ' + b.split('-').reverse().join('/');
  $('#rep-print').addEventListener('click', () => {
    if (!rep) return;
    const r = (x, y) => `<div class="rc-r"><span>${esc(x)}</span><span>${esc(y)}</span></div>`;
    printHTML(`<div class="rc">
      <div class="rc-c"><b class="rc-shop">${esc(cfg.shop.name)}</b><div>ລາຍງານຍອດຂາຍ · ${rangeText(rep.a, rep.b)}</div><div>ພິມ ${dateStr(Date.now())} ${timeStr(Date.now())} · ${esc(me().name)}</div></div>
      <hr>${r('ຍອດຂາຍ', kip(rep.total))}${r('ຈຳນວນບິນ', rep.sales.length)}${r('ຈຳນວນແກ້ວ', rep.cups)}${r('VAT', kip(rep.vat))}${r('ຍົກເລີກ', rep.voids + ' · ' + kip(rep.voidTotal))}
      <hr>${['cash', 'card', 'qr'].map(m => r(METHOD_NAME[m] + ' (' + (rep.byMethod[m] || { n: 0 }).n + ')', kip((rep.byMethod[m] || { total: 0 }).total))).join('')}
      <hr>${Object.entries(rep.byStaff).map(([k, v]) => r(k + ' (' + v.n + ')', kip(v.total))).join('')}
      <hr>${rep.items.map(([k, v]) => r(v.qty + '× ' + k, kip(v.total))).join('')}
    </div>`);
  });
  const csvCell = (v) => { const s = String(v == null ? '' : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  function salesCSV(list) {
    const rows = [['date', 'time', 'order_no', 'staff', 'type', 'table_or_name', 'payment', 'item', 'options', 'qty', 'unit_price', 'line_total', 'order_total', 'vat', 'voided']];
    list.forEach(s => s.lines.forEach(l => rows.push([s.day, timeStr(s.at), s.no, s.staffName, s.mode === 'dine' ? 'dine-in' : 'takeaway', s.ref, METHOD_NAME[s.method],
      l.name, l.opts, l.qty, l.unit, l.total, s.total, s.vat, s.void ? 'yes' : ''])));
    return '﻿' + rows.map(r => r.map(csvCell).join(',')).join('\r\n');   // BOM so Excel shows Lao text
  }
  $('#rep-csv').addEventListener('click', () => { if (rep) download('duaychai-sales_' + rep.a + '_' + rep.b + '.csv', salesCSV(rep.all), 'text/csv'); });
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

  /* ---- Settings (owner): shop, receipt, LaoQR, staff, menu, option prices, backup ---- */
  const touch = () => { dirty = true; leaveArmed = false; };
  function field(label, value, onInput, opts = {}) {
    const w = el('label', 'set-field' + (opts.wide ? ' wide' : ''));
    w.appendChild(el('span', 'muted small', label));
    const i = el('input', 'field');
    i.type = opts.type || 'text'; i.value = value == null ? '' : value;
    if (opts.inputMode) i.inputMode = opts.inputMode;
    if (opts.maxLength) i.maxLength = opts.maxLength;
    if (opts.placeholder) i.placeholder = opts.placeholder;
    i.addEventListener('input', () => { onInput(i.value); touch(); });
    w.appendChild(i); return w;
  }
  function select(label, value, choices, onChange) {
    const w = el('label', 'set-field'); w.appendChild(el('span', 'muted small', label));
    const s = el('select', 'field');
    choices.forEach(([v, t]) => { const o = el('option', '', t); o.value = v; o.selected = String(v) === String(value); s.appendChild(o); });
    s.addEventListener('change', () => { onChange(s.value); touch(); });
    w.appendChild(s); return w;
  }
  function check(label, value, onChange) {
    const w = el('label', 'set-check'); const c = el('input'); c.type = 'checkbox'; c.checked = !!value;
    c.addEventListener('change', () => { onChange(c.checked); touch(); });
    w.append(c, el('span', '', label)); return w;
  }
  const button = (text, cls, fn) => { const b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', fn); return b; };
  const section = (title, note) => { const s = el('section', 'card set-sec'); s.appendChild(el('h3', 'rep-h', title)); if (note) s.appendChild(el('p', 'muted small', note)); return s; };
  const toInt = (v) => Math.max(0, Math.round(+String(v).replace(/[^\d]/g, '') || 0));

  function renderSettings() {
    const box = $('#settings-body'); box.innerHTML = '';
    if (sd.staff.some(s => cloud.on ? s.isDefaultPin && !s.pin : s.pin === DEFAULT_PIN)) box.appendChild(el('p', 'warn', 'ມີພະນັກງານທີ່ຍັງໃຊ້ PIN ເລີ່ມຕົ້ນ ' + DEFAULT_PIN + ': ກະລຸນາປ່ຽນໃຫ້ແຕ່ລະຄົນມີ PIN ຂອງຕົນເອງ.'));

    // Shop + receipt
    const shop = section('ຮ້ານ ແລະ ໃບບິນ');
    const g1 = el('div', 'set-grid');
    g1.append(
      field('ຊື່ຮ້ານ', sd.shop.name, v => { sd.shop.name = v; }),
      field('ເບີໂທ', sd.shop.phone, v => { sd.shop.phone = v; }, { inputMode: 'tel' }),
      field('ທີ່ຢູ່ (ພິມໃນໃບບິນ)', sd.shop.address, v => { sd.shop.address = v; }, { wide: true }),
      field('ຂໍ້ຄວາມທ້າຍໃບບິນ', sd.shop.footer, v => { sd.shop.footer = v; }, { wide: true }),
      select('ຂະໜາດເຈ້ຍ', sd.shop.paper, [[58, '58 mm'], [80, '80 mm'], [210, 'A4']], v => { sd.shop.paper = +v; }),
      field('ເລກອໍເດີຕໍ່ໄປ', state.orderNo, v => { sd._nextNo = toInt(v); }, { inputMode: 'numeric' }));
    shop.append(g1, check('ພິມໃບບິນອັດຕະໂນມັດຫຼັງຊຳລະເງິນ', sd.shop.autoPrint, v => { sd.shop.autoPrint = v; }));
    shop.appendChild(button('ພິມໃບບິນທົດລອງ', 'pill-btn plain', () => {
      const keep = cfg; cfg = sd;
      printReceipt({ no: state.orderNo, at: Date.now(), mode: 'dine', ref: '5', staffName: me().name, lines: [{ name: 'ລາເຕ້', opts: 'ເຢັນ · M', qty: 1, total: 40000 }], total: 40000, vat: vatOf(40000), method: 'cash', received: 50000, change: 10000 });
      cfg = keep;
    }));
    box.appendChild(shop);

    // LaoQR
    const qr = section('LaoQR ຂອງຮ້ານ', 'ຖ່າຍຮູບ ຫຼື ບັນທຶກ QR ຮັບເງິນຂອງຮ້ານຈາກແອັບທະນາຄານ (BCEL One, LDB, JDB…) ແລ້ວອັບໂຫຼດບ່ອນນີ້. ລູກຄ້າຈະສະແກນ ແລະ ໃສ່ຍອດເງິນເອງ.');
    const qrRow = el('div', 'qr-row');
    if (sdQR) { const im = el('img', 'qr-prev'); im.src = sdQR; im.alt = 'LaoQR'; qrRow.appendChild(im); }
    const up = el('label', 'pill-btn plain'); up.append(sdQR ? 'ປ່ຽນຮູບ QR' : 'ອັບໂຫຼດຮູບ QR');
    const fi = el('input'); fi.type = 'file'; fi.accept = 'image/*'; fi.hidden = true;
    fi.addEventListener('change', () => { if (fi.files[0]) readImage(fi.files[0], 700, 'image/png', (u) => { sdQR = u; touch(); renderSettings(); }); });
    up.appendChild(fi); qrRow.appendChild(up);
    if (sdQR) qrRow.appendChild(button('ລຶບ', 'pill-btn danger', () => { sdQR = null; touch(); renderSettings(); }));
    qr.appendChild(qrRow); box.appendChild(qr);

    // Staff
    const st = section('ພະນັກງານ ແລະ PIN', 'ເຈົ້າຂອງຮ້ານ ເບິ່ງລາຍງານ, ຍົກເລີກບິນ ແລະ ປ່ຽນການຕັ້ງຄ່າໄດ້. ພະນັກງານ ຂາຍ ແລະ ພິມໃບບິນໄດ້ເທົ່ານັ້ນ.');
    sd.staff.forEach((s, i) => {
      const row = el('div', 'set-row');
      row.append(
        field('ຊື່', s.name, v => { s.name = v.trim(); }),
        field(cloud.on && !s._new ? 'PIN ໃໝ່ (ວ່າງ = ບໍ່ປ່ຽນ)' : 'PIN 4 ຕົວ', s.pin, v => { s.pin = v.replace(/\D/g, ''); },
          { inputMode: 'numeric', maxLength: 4, type: 'tel', placeholder: cloud.on && !s._new ? '••••' : '' }),
        select('ສິດ', s.role, [['staff', 'ພະນັກງານ'], ['owner', 'ເຈົ້າຂອງຮ້ານ']], v => { s.role = v; }),
        button('ລຶບ', 'pill-btn danger', () => {
          if (s.id === state.staff) { toast('ລຶບຕົວເອງບໍ່ໄດ້'); return; }
          sd.staff.splice(i, 1); touch(); renderSettings();
        }));
      st.appendChild(row);
    });
    st.appendChild(button('+ ເພີ່ມພະນັກງານ', 'pill-btn plain', () => { sd.staff.push({ id: 's' + Date.now(), name: '', pin: '', role: 'staff', _new: true }); touch(); renderSettings(); }));
    box.appendChild(st);

    // Menu
    const mn = section('ເມນູ ແລະ ລາຄາ', 'ລາຄາເປັນກີບ ລວມ VAT ແລ້ວ. ປິດ "ມີຂາຍ" ເພື່ອເຊື່ອງເມນູທີ່ໝົດຊົ່ວຄາວ.');
    const OPT_NAMES = { temp: 'ອຸນຫະພູມ', size: 'ຂະໜາດ', sweet: 'ຄວາມຫວານ', milk: 'ນົມ' };
    sd.menu.forEach((m, i) => {
      const row = el('div', 'menu-row' + (m.off ? ' off' : ''));
      const g = el('div', 'set-grid');
      g.append(
        field('ຊື່ເມນູ', m.name, v => { m.name = v.trim(); }),
        field('ລາຄາ (₭)', m.price, v => { m.price = toInt(v); }, { inputMode: 'numeric' }),
        select('ໝວດ', m.cat, sd.categories.filter(c => c.id !== 'all').map(c => [c.id, c.name]), v => { m.cat = v; }),
        field('ລາຍລະອຽດ', m.desc, v => { m.desc = v; }));
      const opts = el('div', 'set-checks');
      opts.appendChild(check('ມີຂາຍ', !m.off, v => { m.off = !v; row.classList.toggle('off', !v); }));
      Object.keys(OPT_NAMES).forEach(k => opts.appendChild(check(OPT_NAMES[k], m.opts.includes(k), v => {
        m.opts = Object.keys(OPT_NAMES).filter(x => x === k ? v : m.opts.includes(x));
      })));
      opts.appendChild(check('ເພີ່ມຊັອດ', m.shot, v => { m.shot = v; }));
      opts.appendChild(button('ລຶບເມນູ', 'pill-btn danger', () => { sd.menu.splice(i, 1); touch(); renderSettings(); }));
      row.append(g, opts); mn.appendChild(row);
    });
    mn.appendChild(button('+ ເພີ່ມເມນູ', 'pill-btn plain', () => {
      sd.menu.push({ id: 'm' + Date.now(), cat: (sd.categories.find(c => c.id !== 'all') || {}).id, name: '', desc: '', price: 0, opts: ['temp', 'size', 'sweet'] });
      touch(); renderSettings();
    }));
    box.appendChild(mn);

    // Option prices
    const op = section('ລາຄາຕົວເລືອກເພີ່ມ', 'ລາຄາທີ່ບວກເພີ່ມຈາກລາຄາເມນູ (₭).');
    const og = el('div', 'set-grid');
    Object.values(sd.options).forEach(G => G.choices.forEach(c => og.appendChild(field(G.label + ' · ' + c.name, c.add, v => { c.add = toInt(v); }, { inputMode: 'numeric' }))));
    og.appendChild(field(sd.shot.label + ' (ຕໍ່ຊັອດ)', sd.shot.price, v => { sd.shot.price = toInt(v); }, { inputMode: 'numeric' }));
    op.appendChild(og); box.appendChild(op);

    // Backup
    const bk = cloud.on
      ? section('ສຳຮອງຂໍ້ມູນ', 'ຂໍ້ມູນທັງໝົດເກັບໄວ້ໃນ cloud (ເຊີບເວີຂອງຮ້ານ) ແລະ ສຳຮອງອັດຕະໂນມັດທຸກມື້. ດາວໂຫຼດສຳເນົາໄວ້ເອງໄດ້ທຸກເວລາ.')
      : section('ສຳຮອງຂໍ້ມູນ', 'ຂໍ້ມູນທັງໝົດເກັບໄວ້ໃນ iPad ເຄື່ອງນີ້ເທົ່ານັ້ນ. ສຳຮອງທຸກອາທິດ (Save to Files / iCloud Drive / ສົ່ງ Email).');
    const br = el('div', 'qr-row');
    br.appendChild(button('ດາວໂຫຼດໄຟລ໌ສຳຮອງ', 'pill-btn plain', exportBackup));
    const rl = el('label', 'pill-btn plain'); rl.append('ກູ້ຄືນຈາກໄຟລ໌ສຳຮອງ');
    const ri = el('input'); ri.type = 'file'; ri.accept = '.json,application/json'; ri.hidden = true;
    ri.addEventListener('change', () => { if (ri.files[0]) importBackup(ri.files[0]); });
    rl.appendChild(ri); if (!cloud.on) br.appendChild(rl);
    bk.appendChild(br); box.appendChild(bk);
  }

  $('#settings-save').addEventListener('click', async () => {
    const err = validate(sd);
    if (err) { toast(err); return; }
    const btn = $('#settings-save');
    if (cloud.on) {                                               // cloud: the server saves it for every iPad
      const { staff, _nextNo, ...rest } = sd;
      btn.disabled = true;
      try {
        await api('PUT', 'config', {
          config: Object.assign(rest, { staff: staff.map(s => ({ id: s.id, name: s.name, role: s.role, pin: s.pin || '' })) }),
          qr: sdQR, nextNo: _nextNo || undefined
        });
        await pullConfig();
      } catch (e) {
        btn.disabled = false;
        toast(!e.status ? 'ບໍ່ມີອິນເຕີເນັດ: ຕ້ອງອອນລາຍເພື່ອບັນທຶກການຕັ້ງຄ່າ' : e.status === 401 || e.status === 403 ? 'ກະລຸນາອອກ ແລ້ວເຂົ້າລະບົບເຈົ້າຂອງຮ້ານໃໝ່ (ອອນລາຍ)' : 'ບັນທຶກບໍ່ສຳເລັດ: ' + e.message);
        return;
      }
      btn.disabled = false;
      sd = clone(cfg); sdQR = shopQR;
    } else {
      if (sd._nextNo) { state.orderNo = sd._nextNo; store.set('orderNo', state.orderNo); }
      delete sd._nextNo;
      cfg = sd; sd = clone(cfg);
      if (!store.set('config', cfg)) { toast('ບັນທຶກບໍ່ສຳເລັດ (ພື້ນທີ່ເຕັມ)'); return; }
      shopQR = sdQR; if (shopQR) store.set('qr', shopQR); else try { localStorage.removeItem('dcs:qr'); } catch (e) {}
    }
    state.lines = state.lines.filter(l => itemById(l.id) && !itemById(l.id).off);   // drop lines for removed drinks
    dirty = false; leaveArmed = false;
    toast('ບັນທຶກການຕັ້ງຄ່າແລ້ວ');
    if (!isOwner()) { openPos(); return; }
    renderSettings(); renderStaff();
  });
  function validate(c) {
    if (!c.shop.name.trim()) return 'ກະລຸນາໃສ່ຊື່ຮ້ານ';
    for (const s of c.staff) {
      if (!s.name) return 'ພະນັກງານທຸກຄົນຕ້ອງມີຊື່';
      if (cloud.on && !s._new && !s.pin) continue;              // cloud: empty = keep the current PIN
      if (!/^\d{4}$/.test(s.pin || '')) return 'PIN ຂອງ ' + s.name + ' ຕ້ອງເປັນຕົວເລກ 4 ຕົວ';
    }
    if (!c.staff.some(s => s.role === 'owner')) return 'ຕ້ອງມີເຈົ້າຂອງຮ້ານຢ່າງໜ້ອຍ 1 ຄົນ';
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
    const data = { app: 'duaychai-pos', version: 1, at: new Date().toISOString(), config: cfg, qr: shopQR, orderNo: state.orderNo, sales };
    download('duaychai-backup_' + dayKey() + '.json', JSON.stringify(data), 'application/json');
  }
  function importBackup(file) {
    const r = new FileReader();
    r.onload = async () => {
      let data;
      try { data = JSON.parse(r.result); } catch (e) { toast('ໄຟລ໌ບໍ່ຖືກຕ້ອງ'); return; }
      if (!data || data.app !== 'duaychai-pos' || !data.config) { toast('ບໍ່ແມ່ນໄຟລ໌ສຳຮອງຂອງແອັບນີ້'); return; }
      try { for (const s of data.sales || []) await db.put(s); } catch (e) { toast('ກູ້ຄືນຍອດຂາຍບໍ່ສຳເລັດ'); return; }
      cfg = Object.assign(clone(DEFAULTS), data.config); store.set('config', cfg);
      shopQR = data.qr || null; if (shopQR) store.set('qr', shopQR);
      if (data.orderNo > state.orderNo) { state.orderNo = data.orderNo; store.set('orderNo', state.orderNo); }
      sd = clone(cfg); sdQR = shopQR; dirty = false;
      toast('ກູ້ຄືນແລ້ວ: ' + (data.sales || []).length + ' ບິນ');
      if (!me() || !isOwner()) { logout(); return; }
      renderSettings(); renderStaff();
    };
    r.readAsText(file);
  }

  /* ---------------- Start ---------------- */
  renderStaff(); setPinMsg();
  $('#install-tip').hidden = !(isIOS && !standalone);
  if (state.staff && staffById(state.staff)) openPos(); else show('login');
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
    if (!$('#screen-login').hidden) { renderStaff(); setPinMsg(); }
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
