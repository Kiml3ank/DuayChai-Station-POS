/* DuayChai Station POS: app logic.
   Flow: log in → menu → customize → order → checkout (cash / card / LaoQR) → done.
   Shop data (menu, staff, prices) is in js/data.js. */
(function () {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const kip = (n) => '₭' + Math.round(n).toLocaleString('en-US');
  const store = {
    get(k, d) { try { const v = localStorage.getItem('dcs:' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('dcs:' + k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  };
  const toast = (msg) => { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 1900); };

  /* ---------------- State ---------------- */
  const state = {
    staff: store.get('staff', null),        // signed-in staff id
    orderNo: store.get('orderNo', SHOP.firstOrderNo),
    category: 'all', query: '',
    mode: 'dine', ref: '',                  // dine-in table number / takeaway customer name
    lines: [],                              // { key, id, opts:{temp,size,sweet,milk}, shots, note, qty }
    method: 'cash', cash: ''
  };
  const itemById = (id) => MENU.find(m => m.id === id);
  const staffById = (id) => STAFF.find(s => s.id === id);

  function show(screen) {
    $$('.screen').forEach(s => { s.hidden = s.id !== 'screen-' + screen; });
    window.scrollTo(0, 0);
  }

  /* ---------------- Pricing ---------------- */
  function choice(group, id) { return OPTIONS[group].choices.find(c => c.id === id) || OPTIONS[group].choices[0]; }
  function unitPrice(line) {
    const item = itemById(line.id);
    let p = item.price;
    item.opts.forEach(g => { p += choice(g, line.opts[g]).add; });
    return p + (line.shots || 0) * SHOT.price;
  }
  const lineTotal = (l) => unitPrice(l) * l.qty;
  const orderTotal = () => state.lines.reduce((s, l) => s + lineTotal(l), 0);
  const orderCount = () => state.lines.reduce((s, l) => s + l.qty, 0);
  const vatOf = (total) => Math.round(total * SHOP.vatRate / (1 + SHOP.vatRate));
  function defaults(item) {
    const o = {};
    item.opts.forEach(g => { o[g] = OPTIONS[g].choices[OPTIONS[g].defaultIndex || 0].id; });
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
  let pin = '', pickedStaff = state.staff || STAFF[0].id;
  function renderStaff() {
    const box = $('#staff-list'); box.innerHTML = '';
    STAFF.forEach(s => {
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
    m.textContent = err ? 'ລະຫັດ PIN ບໍ່ຖືກຕ້ອງ, ລອງໃໝ່' : 'PIN ທົດລອງ: ' + SHOP.demoPin;
    m.classList.toggle('err', !!err);
  }
  function pinKey(k) {
    if (k === 'clear') pin = '';
    else if (k === 'back') pin = pin.slice(0, -1);
    else if (pin.length < 4) pin += k;
    setPinMsg(); renderDots();
    if (pin.length === 4) setTimeout(checkPin, 120);            // checks automatically after the 4th digit
  }
  function checkPin() {
    if (pin === SHOP.demoPin) {
      state.staff = pickedStaff; store.set('staff', pickedStaff);
      pin = ''; renderDots(); openPos();
    } else {                                                    // wrong PIN: clear the dots, red message
      const dots = $('#pin-dots'); dots.classList.add('bad');
      setTimeout(() => { dots.classList.remove('bad'); pin = ''; renderDots(); }, 380);
      setPinMsg(true);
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

  /* ================= 2. MENU ================= */
  function openPos() {
    const s = staffById(state.staff) || STAFF[0];
    $('#avatar').textContent = s.name.charAt(0);
    show('pos'); renderCats(); renderCards(); renderOrder();
  }
  $('#logout').addEventListener('click', () => {
    state.staff = null; store.set('staff', null);
    closeOrderSheet(); renderStaff(); setPinMsg(); show('login');
  });

  function renderCats() {
    [$('#side-cats'), $('#chip-cats')].forEach((box, isChip) => {
      box.innerHTML = '';
      CATEGORIES.forEach(c => {
        const b = el('button'); b.type = 'button'; b.setAttribute('aria-pressed', c.id === state.category);
        if (!isChip) b.appendChild(el('i'));
        b.appendChild(el('span', '', c.name));
        b.addEventListener('click', () => { state.category = c.id; renderCats(); renderCards(); });
        box.appendChild(b);
      });
    });
  }
  $('#search').addEventListener('input', (e) => { state.query = e.target.value.trim().toLowerCase(); renderCards(); });

  const IMG_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 17-5-5-9 8"/></svg>';
  function renderCards() {
    const box = $('#cards'); box.innerHTML = '';
    const list = MENU.filter(m => (state.category === 'all' || m.cat === state.category) &&
      (!state.query || (m.name + ' ' + m.desc + ' ' + m.id).toLowerCase().includes(state.query)));
    $('#no-results').hidden = list.length > 0;
    list.forEach(item => {
      const card = el('div', 'dcard'); card.tabIndex = 0; card.setAttribute('role', 'button');
      card.setAttribute('aria-label', item.name + ' ' + kip(item.price));
      // photo drop zone: drop or browse a menu photo (saved on this device)
      // tapping the card opens the drink; only "browse files" (or dropping a file) changes the photo
      const drop = el('div', 'drop');
      drop.innerHTML = IMG_ICON + '<span>ວາງຮູບເມນູ</span><label class="browse">or <u>browse files</u><input type="file" accept="image/*"></label>';
      const img = store.get('img:' + item.id, null);
      if (img) { drop.style.backgroundImage = `url(${img})`; drop.classList.add('has-img'); drop.title = 'Right-click / long-press to change the photo'; }
      $('.browse', drop).addEventListener('click', (e) => e.stopPropagation());
      $('input', drop).addEventListener('change', (e) => { if (e.target.files[0]) saveImage(item, e.target.files[0]); });
      drop.addEventListener('contextmenu', (e) => { e.preventDefault(); $('input', drop).click(); });
      ['dragenter', 'dragover'].forEach(t => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); }));
      ['dragleave', 'drop'].forEach(t => drop.addEventListener(t, () => drop.classList.remove('over')));
      drop.addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f && f.type.startsWith('image/')) saveImage(item, f); });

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
  function saveImage(item, file) {                             // resize to max 480px so it fits in local storage
    const reader = new FileReader();
    reader.onload = () => {
      const im = new Image();
      im.onload = () => {
        const s = Math.min(1, 480 / Math.max(im.width, im.height));
        const c = document.createElement('canvas'); c.width = Math.round(im.width * s); c.height = Math.round(im.height * s);
        c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
        if (store.set('img:' + item.id, c.toDataURL('image/jpeg', 0.82))) { toast('ບັນທຶກຮູບແລ້ວ'); renderCards(); }
        else toast('ບັນທຶກຮູບບໍ່ໄດ້ (ພື້ນທີ່ເຕັມ)');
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
    $('#sheet-sub').textContent = item.desc + ' · ເລີ່ມ ' + kip(item.price);
    const body = $('#sheet-body'); body.innerHTML = '';
    item.opts.forEach(g => {
      const grp = el('div', 'ogroup'); grp.appendChild(el('p', '', OPTIONS[g].label));
      const chips = el('div', 'chips');
      OPTIONS[g].choices.forEach(c => {
        const b = el('button'); b.type = 'button'; b.dataset.group = g; b.dataset.id = c.id;
        b.append(c.name); if (c.add) b.appendChild(el('small', '', '+' + kip(c.add)));
        b.addEventListener('click', () => { draft.opts[g] = c.id; syncSheet(); });
        chips.appendChild(b);
      });
      grp.appendChild(chips); body.appendChild(grp);
    });
    if (item.shot) {
      const row = el('div', 'shots');
      const lbl = el('div'); lbl.append(el('p', '', SHOT.label)); lbl.appendChild(el('span', 'muted small', '+' + kip(SHOT.price) + ' ຕໍ່ຊັອດ'));
      lbl.firstChild.style.margin = '0';
      const st = el('div', 'stepper');
      const minus = el('button', '', '−'), num = el('span', '', '0'), plus = el('button', '', '+');
      minus.type = plus.type = 'button'; minus.setAttribute('aria-label', 'ຫຼຸດຊັອດ'); plus.setAttribute('aria-label', 'ເພີ່ມຊັອດ');
      num.id = 'shots';
      minus.addEventListener('click', () => { draft.shots = Math.max(0, draft.shots - 1); syncSheet(); });
      plus.addEventListener('click', () => { draft.shots = Math.min(SHOT.max, draft.shots + 1); syncSheet(); });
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
    const s = staffById(state.staff) || STAFF[0];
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
  function orderLabel() {
    const where = state.mode === 'dine' ? 'ກິນຢູ່ຮ້ານ' + (state.ref ? ' · ໂຕະ ' + state.ref : '') : 'ກັບບ້ານ' + (state.ref ? ' · ' + state.ref : '');
    return 'ອໍເດີ #' + state.orderNo + ' · ' + where;
  }
  function openCheckout() {
    const total = orderTotal();
    $('#co-sub').textContent = orderLabel();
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
    $('#qr').innerHTML = demoQR('DCS-' + state.orderNo + '-' + total);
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
    $('#change').textContent = enough ? kip(got - total) : '−' + kip(total - got);
    ch.parentElement.classList.toggle('short', !enough);
    if (state.method === 'cash') $('#confirm-pay').disabled = !enough;   // confirm unlocks once enough cash
  }
  function setMethod(m) {
    state.method = m;
    $$('.tabs button').forEach(b => b.setAttribute('aria-selected', b.dataset.method === m));
    $('#pay-cash').hidden = m !== 'cash'; $('#pay-card').hidden = m !== 'card'; $('#pay-qr').hidden = m !== 'qr';
    $('#confirm-pay').disabled = m === 'cash' ? (+state.cash || 0) < orderTotal() : false;
  }
  $$('.tabs button').forEach(b => b.addEventListener('click', () => setMethod(b.dataset.method)));
  $('#co-back').addEventListener('click', () => show('pos'));      // back keeps the order

  // A QR-looking pattern for the demo (deterministic from the order); not a real LaoQR payment code.
  function demoQR(seed) {
    const N = 25; let h = 2166136261;
    for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    const rnd = () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909)) >>> 0) / 4294967296;
    const finder = (x, y) => [[0, 0], [N - 7, 0], [0, N - 7]].some(([fx, fy]) => x >= fx - 1 && x <= fx + 7 && y >= fy - 1 && y <= fy + 7);
    let cells = '';
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (!finder(x, y) && rnd() > 0.52) cells += `M${x} ${y}h1v1h-1z`;
    const eye = (x, y) => `<rect x="${x}" y="${y}" width="7" height="7" fill="#111"/><rect x="${x + 1}" y="${y + 1}" width="5" height="5" fill="#fff"/><rect x="${x + 2}" y="${y + 2}" width="3" height="3" fill="#111"/>`;
    return `<svg viewBox="0 0 ${N} ${N}" shape-rendering="crispEdges"><path d="${cells}" fill="#111"/>${eye(0, 0)}${eye(N - 7, 0)}${eye(0, N - 7)}</svg>`;
  }

  /* ================= 7. DONE ================= */
  const METHOD_NAME = { cash: 'ເງິນສົດ', card: 'ບັດ', qr: 'LaoQR' };
  $('#confirm-pay').addEventListener('click', () => {
    const total = orderTotal(), got = +state.cash || 0;
    $('#done-title').textContent = 'ຊຳລະແລ້ວ ' + kip(total);
    $('#done-sub').textContent = 'ອໍເດີ #' + state.orderNo + ' · ' + METHOD_NAME[state.method] +
      (state.method === 'cash' ? ' · ເງິນທອນ ' + kip(got - total) : '');
    show('done'); $('#new-order').focus();
  });
  $('#new-order').addEventListener('click', () => {                // clears everything, next number, stays signed in
    state.orderNo += 1; store.set('orderNo', state.orderNo);
    state.lines = []; state.ref = ''; state.cash = '';
    $('#order-ref').value = '';
    openPos();
  });

  /* ---------------- Start ---------------- */
  renderStaff(); setPinMsg();
  if (state.staff && staffById(state.staff)) openPos(); else show('login');
})();
