/* جمعية — app logic. 100% offline: IndexedDB (localStorage fallback) + service worker. */
(() => {
'use strict';

/* ============================================================
   State & persistence
   ============================================================ */
const DB_NAME = 'gameya-db', STORE = 'kv', KEY = 'state';

const pad2 = (n) => String(n).padStart(2, '0');
const isoDate = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const parseISO = (s) => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d); };
const todayISO = () => isoDate(new Date());

function defaultState() {
  const now = new Date();
  return {
    v: 1,
    settings: { name: 'جمعيتنا', start: isoDate(new Date(now.getFullYear(), now.getMonth(), 1)), months: 10, amount: 1000, currency: 'ج.م', digits: 'latn' },
    members: [],          // { id, name, phone, notes, shares }  — array order = payout order
    payments: {},         // "memberId:monthIdx" -> { status:'paid'|'partial'|'unpaid', paid, date, note }
    meta: { lastBackup: null, celebrated: {} }
  };
}

let state = defaultState();
const ui = { view: 'home', month: 0, filter: 'all', q: '', bump: null };

const idb = {
  open() {
    return new Promise((res, rej) => {
      if (!('indexedDB' in window)) return rej(new Error('no idb'));
      const r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  },
  async get() {
    const db = await this.open();
    return new Promise((res, rej) => {
      const q = db.transaction(STORE).objectStore(STORE).get(KEY);
      q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error);
    });
  },
  async set(val) {
    const db = await this.open();
    return new Promise((res, rej) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(val, KEY);
      tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error);
    });
  }
};

async function loadState() {
  let saved;
  try { saved = await idb.get(); } catch (e) { /* fall back */ }
  if (!saved) { try { saved = JSON.parse(localStorage.getItem('gameya-state') || 'null'); } catch (e) {} }
  if (saved && saved.settings) state = normalize(saved);
}

function normalize(s) {
  const d = defaultState();
  return {
    v: 1,
    settings: Object.assign(d.settings, s.settings || {}),
    members: (Array.isArray(s.members) ? s.members : []).map((m) => ({
      id: String(m.id || uid()), name: String(m.name || '').slice(0, 60), phone: String(m.phone || '').slice(0, 20),
      notes: String(m.notes || '').slice(0, 300), shares: Math.max(1, Math.min(10, parseInt(m.shares, 10) || 1))
    })),
    payments: s.payments && typeof s.payments === 'object' ? s.payments : {},
    meta: Object.assign(d.meta, s.meta || {})
  };
}

let saveTimer = null, lastSaved = null;
function save() {
  setStatus('saving');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try { await idb.set(JSON.parse(JSON.stringify(state))); }
    catch (e) { try { localStorage.setItem('gameya-state', JSON.stringify(state)); } catch (e2) { setStatus('error'); return; } }
    lastSaved = new Date();
    setStatus('saved');
  }, 150);
}

/* ============================================================
   Helpers
   ============================================================ */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const uid = () => (crypto.randomUUID ? crypto.randomUUID().slice(0, 12) : Math.random().toString(36).slice(2, 14));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (n, a, b) => Math.min(b, Math.max(a, n));

let nf, mf, df;
function buildFormatters() {
  const nu = state.settings.digits === 'arab' ? 'arab' : 'latn';
  nf = new Intl.NumberFormat(`ar-EG-u-nu-${nu}`, { maximumFractionDigits: 2 });
  mf = new Intl.DateTimeFormat(`ar-EG-u-nu-${nu}-ca-gregory`, { month: 'long', year: 'numeric' });
  df = new Intl.DateTimeFormat(`ar-EG-u-nu-${nu}-ca-gregory`, { day: 'numeric', month: 'long', year: 'numeric' });
}
const fmt = (n) => nf.format(n);
const num = (n) => `<span class="num">${fmt(n)}</span>`;
const money = (n) => `<span class="num">${fmt(n)}</span> <small>${esc(state.settings.currency || '')}</small>`;
const moneyText = (n) => `${fmt(n)} ${state.settings.currency || ''}`.trim();
const fmtDate = (d) => df.format(typeof d === 'string' ? parseISO(d) : d);

const S = () => state.settings;
const daysIn = (y, m) => new Date(y, m + 1, 0).getDate();
function monthDate(i) {                       // due date for month index i (clamped to month length)
  const s = parseISO(S().start); const y = s.getFullYear(), m = s.getMonth() + i;
  const t = new Date(y, m, 1);
  return new Date(t.getFullYear(), t.getMonth(), Math.min(s.getDate(), daysIn(t.getFullYear(), t.getMonth())));
}
const monthLabel = (i) => mf.format(monthDate(i));
function endFor(start, months) {
  const s = parseISO(start);
  const t = new Date(s.getFullYear(), s.getMonth() + months, 1);
  const end = new Date(t.getFullYear(), t.getMonth(), Math.min(s.getDate(), daysIn(t.getFullYear(), t.getMonth())));
  end.setDate(end.getDate() - 1);
  return end;
}
function monthsFor(start, endISO) {
  const s = parseISO(start), e = parseISO(endISO);
  return (e.getFullYear() - s.getFullYear()) * 12 + (e.getMonth() - s.getMonth()) + (e.getDate() >= s.getDate() ? 1 : 0);
}
const endDate = () => endFor(S().start, S().months);
function currentMonthIdx() {                  // -1 before start, months after end
  const s = parseISO(S().start), n = new Date();
  return (n.getFullYear() - s.getFullYear()) * 12 + (n.getMonth() - s.getMonth());
}

const totalShares = () => state.members.reduce((a, m) => a + m.shares, 0);
const monthlyPool = () => totalShares() * S().amount;
const totalValue = () => monthlyPool() * S().months;
const dueOf = (m) => S().amount * m.shares;
const key = (mid, i) => `${mid}:${i}`;
function recOf(m, i) {
  const r = state.payments[key(m.id, i)];
  const status = r ? r.status : 'unpaid';
  let paid = 0;
  if (status === 'paid') paid = r.paid != null ? r.paid : dueOf(m);
  if (status === 'partial') paid = r.paid || 0;
  return { status, paid, date: r && r.date, note: r && r.note };
}
function receiverSeq() {                      // one slot per share, in payout order
  const seq = [];
  state.members.forEach((m) => { for (let k = 0; k < m.shares; k++) seq.push(m); });
  return seq;
}
const receiverOf = (i) => receiverSeq()[i] || null;

function monthStats(i) {
  let paid = 0, partial = 0, unpaid = 0, collected = 0;
  state.members.forEach((m) => {
    const r = recOf(m, i);
    collected += r.paid;
    if (r.status === 'paid') paid++; else if (r.status === 'partial') partial++; else unpaid++;
  });
  const expected = monthlyPool();
  return { paid, partial, unpaid, collected, expected, remaining: Math.max(0, expected - collected), complete: state.members.length > 0 && paid === state.members.length };
}

/* ============================================================
   Status chip, toasts, sheets, confirm
   ============================================================ */
function setStatus(kind) {
  const chip = $('#statusChip'), txt = $('#statusText');
  const offline = !navigator.onLine;
  chip.classList.toggle('offline', offline);
  const t = lastSaved ? ` · ${pad2(lastSaved.getHours())}:${pad2(lastSaved.getMinutes())}` : '';
  if (kind === 'saving') { chip.classList.remove('saving'); void chip.offsetWidth; chip.classList.add('saving'); txt.textContent = 'جارٍ الحفظ…'; return; }
  if (kind === 'error') { txt.textContent = 'تعذّر الحفظ — خُذ نسخة احتياطية'; return; }
  txt.textContent = (offline ? 'بدون إنترنت · ' : '') + 'محفوظ على جهازك' + t;
}

function toast(msg, ms = 2600) {
  const el = document.createElement('div');
  el.className = 'toast'; el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 260); }, ms);
}

let openedSheet = null, lastFocus = null;
function openSheet(el) {
  if (openedSheet) closeSheet();
  lastFocus = document.activeElement;
  openedSheet = el; el.classList.add('open'); $('#scrim').classList.add('open');
  document.body.style.overflow = 'hidden';
  setTimeout(() => { const f = $('input:not([type=hidden]), textarea, button.btn:not(.ghost)', el); f && f.focus({ preventScroll: true }); }, 120);
}
function closeSheet() {
  if (!openedSheet) return;
  openedSheet.classList.remove('open'); $('#scrim').classList.remove('open');
  document.body.style.overflow = ''; openedSheet = null;
  if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
}
$('#scrim').addEventListener('click', closeSheet);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });
$$('[data-close]').forEach((b) => b.addEventListener('click', closeSheet));

let confirmCb = null;
function confirmBox(title, msg, okLabel = 'تأكيد') {
  return new Promise((res) => {
    $('#confirmTitle').textContent = title; $('#confirmMsg').textContent = msg; $('#confirmOk').textContent = okLabel;
    confirmCb = res; openSheet($('#confirmSheet'));
  });
}
$('#confirmOk').addEventListener('click', () => { const cb = confirmCb; confirmCb = null; closeSheet(); cb && cb(true); });
$('#scrim').addEventListener('click', () => { if (confirmCb) { confirmCb(false); confirmCb = null; } });
$$('#confirmSheet [data-close]').forEach((b) => b.addEventListener('click', () => { if (confirmCb) { confirmCb(false); confirmCb = null; } }));

/* ============================================================
   Celebration
   ============================================================ */
function celebrate(label) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { toast(`اكتمل تحصيل ${label} — مبروك!`, 3500); return; }
  const box = document.createElement('div'); box.className = 'confetti';
  const colors = ['#ffd271', '#e0a526', '#46bcc4', '#0f5c63', '#ff8277', '#ffffff'];
  for (let i = 0; i < 70; i++) {
    const p = document.createElement('i');
    p.style.left = Math.random() * 100 + '%';
    p.style.background = colors[i % colors.length];
    p.style.setProperty('--x', (Math.random() * 200 - 100) + 'px');
    p.style.setProperty('--r', (Math.random() * 900 - 450) + 'deg');
    p.style.setProperty('--d', (1.8 + Math.random() * 1.6) + 's');
    p.style.setProperty('--delay', (Math.random() * 0.5) + 's');
    box.appendChild(p);
  }
  const banner = document.createElement('div'); banner.className = 'celebrate-banner';
  banner.innerHTML = `<div>اكتمل تحصيل ${esc(label)}<br><small style="font-family:Cairo;font-weight:600">إيد في إيد — مبروك!</small></div>`;
  document.body.append(box, banner);
  setTimeout(() => { box.remove(); banner.remove(); }, 4200);
}
function checkCelebrate(i) {
  const st = monthStats(i), c = state.meta.celebrated;
  if (st.complete && !c[i]) { c[i] = true; celebrate(monthLabel(i)); }
  else if (!st.complete && c[i]) delete c[i];
}

/* ============================================================
   Rendering
   ============================================================ */
function render() {
  buildFormatters();
  clampMonth();
  renderHome(); renderPayments(); renderMembers(); renderSettingsInfo();
}
function clampMonth() { ui.month = clamp(ui.month, 0, Math.max(0, S().months - 1)); }

/* ---------- Home ---------- */
function renderHome() {
  const st = S(), n = st.months, cur = ui.month, stats = monthStats(cur);
  $('#heroName').textContent = st.name || 'جمعية';
  $('#heroSub').textContent = `من ${fmtDate(st.start)} إلى ${fmtDate(endDate())}`;
  $('#heroChips').innerHTML = `
    <span class="chip gold">الشهر ${fmt(cur + 1)} من ${fmt(n)}</span>
    <span class="chip">${fmt(state.members.length)} عضو</span>
    <span class="chip">القبض الشهري ${esc(moneyText(monthlyPool()))}</span>`;

  buildRing();

  // timeline progress
  const s0 = parseISO(st.start), e0 = endDate(), now = new Date();
  const prog = clamp((now - s0) / (e0 - s0 + 864e5), 0, 1);
  const curIdx = currentMonthIdx();
  const phase = curIdx < 0 ? 'لم تبدأ بعد' : curIdx >= n ? 'انتهت المدة' : `الشهر ${fmt(curIdx + 1)} من ${fmt(n)}`;

  $('#kpis').innerHTML = `
    <div class="card kpi accent"><div class="label">إجمالي الجمعية</div><div class="value">${money(totalValue())}</div><div class="sub">${fmt(n)} شهر × ${esc(moneyText(monthlyPool()))}</div></div>
    <div class="card kpi"><div class="label">المحصّل — ${esc(monthLabel(cur))}</div><div class="value">${money(stats.collected)}</div><div class="sub">المتبقي ${esc(moneyText(stats.remaining))}</div></div>
    <div class="card kpi"><div class="label">دفعوا / لم يدفعوا</div><div class="value"><span style="color:var(--paid)">${num(stats.paid)}</span> <small>/</small> <span style="color:var(--unpaid)">${num(stats.unpaid + stats.partial)}</span></div><div class="sub">${stats.partial ? `منهم ${fmt(stats.partial)} دفع جزئياً` : `من ${fmt(state.members.length)} عضو`}</div></div>
    <div class="card kpi"><div class="label">تقدّم المدة</div><div class="value">${num(Math.round(prog * 100))}<small>%</small></div><div class="progress" style="margin:6px 0 4px"><i style="width:${prog * 100}%"></i></div><div class="sub">${phase}</div></div>`;

  const pct = stats.expected ? stats.collected / stats.expected * 100 : 0;
  const rcv = receiverOf(cur);
  $('#monthCard').innerHTML = `
    <div class="month-line"><h3>${esc(monthLabel(cur))}</h3><span class="muted small">استحقاق ${esc(fmtDate(monthDate(cur)))}</span></div>
    <div class="progress paid"><i style="width:${pct}%"></i></div>
    <div class="month-line" style="margin-top:8px"><span>تم تحصيل <b>${num(Math.round(pct))}%</b></span><span class="muted">${esc(moneyText(stats.collected))} من ${esc(moneyText(stats.expected))}</span></div>
    ${state.members.length ? `
    <div class="receiver"><div class="avatar">${rcv ? esc(initial(rcv.name)) : '؟'}</div>
      <div><div class="small">يقبض هذا الشهر</div><b>${rcv ? esc(rcv.name) : 'لم يُحدَّد بعد'}</b></div></div>
    <div class="btn-row" style="margin-top:14px"><button class="btn" data-go="payments"><svg><use href="#i-pay"/></svg>تسجيل الدفعات</button></div>` : `
    <div class="empty" style="margin-top:14px"><b>ابدأ بإضافة الأعضاء</b>أضف المشاركين ثم سجّل دفعاتهم شهراً بشهر.
      <div class="btn-row" style="justify-content:center"><button class="btn" data-go="members"><svg><use href="#i-plus"/></svg>إضافة أعضاء</button><button class="btn ghost" id="demoBtn">تجربة ببيانات تجريبية</button></div></div>`}`;

  const seq = receiverSeq();
  $('#schedule').innerHTML = Array.from({ length: n }, (_, i) => {
    const r = seq[i], c = monthStats(i);
    return `<button class="sched-row ${i === cur ? 'cur' : ''} ${c.complete ? 'done' : ''}" data-month="${i}">
      <span class="n">${fmt(i + 1)}</span>
      <span><b>${r ? esc(r.name) : '—'}</b><br><span class="small muted">${esc(monthLabel(i))}</span></span>
      ${c.complete ? '<span class="pill gold">اكتمل</span>' : c.collected ? `<span class="pill partial">${fmt(Math.round(c.collected / (c.expected || 1) * 100))}%</span>` : ''}</button>`;
  }).join('');
}
const initial = (name) => Array.from(String(name).trim())[0] || '؟';

/* ---------- 3D ring ---------- */
function buildRing() {
  const n = S().months, ring = $('#ring');
  const r = clamp(n * 8.6, 92, 150);
  const scale = Math.min(1, (2 * Math.PI * r) / (n * 54));
  const cur = ui.month;
  ring.innerHTML = Array.from({ length: n }, (_, i) => {
    const done = monthStats(i).complete;
    return `<div class="coin ${done ? 'paid' : ''} ${i === cur ? 'now' : ''}" style="--a:${(360 / n) * i}deg;--r:${r}px;--cs:${scale}"><span>${fmt(i + 1)}</span></div>`;
  }).join('');
}
(function tilt() {
  const stage = $('#stage'), scene = $('#scene');
  let tx = 62, tz = 0, cx = 62, cz = 0, raf = 0;
  const loop = () => {
    cx += (tx - cx) * 0.12; cz += (tz - cz) * 0.12;
    scene.style.setProperty('--rx', cx.toFixed(2) + 'deg'); scene.style.setProperty('--rz', cz.toFixed(2) + 'deg');
    raf = (Math.abs(tx - cx) + Math.abs(tz - cz) > 0.05) ? requestAnimationFrame(loop) : 0;
  };
  const kick = () => { if (!raf) raf = requestAnimationFrame(loop); };
  stage.addEventListener('pointermove', (e) => {
    const b = stage.getBoundingClientRect();
    const px = (e.clientX - b.left) / b.width - 0.5, py = (e.clientY - b.top) / b.height - 0.5;
    tx = 62 - py * 22; tz = px * 26; kick();
  });
  stage.addEventListener('pointerleave', () => { tx = 62; tz = 0; kick(); });
})();

/* ---------- Payments ---------- */
function renderPayments() {
  const n = S().months, i = ui.month, stats = monthStats(i), rcv = receiverOf(i);
  $('#monthTitle').textContent = monthLabel(i);
  $('#monthSub').textContent = `الشهر ${fmt(i + 1)} من ${fmt(n)} · استحقاق ${fmtDate(monthDate(i))}`;
  $('#monthNext').disabled = i >= n - 1; $('#monthPrev').disabled = i <= 0;
  $('#monthNext').style.opacity = i >= n - 1 ? .4 : 1; $('#monthPrev').style.opacity = i <= 0 ? .4 : 1;

  $('#monthStrip').innerHTML = Array.from({ length: n }, (_, k) =>
    `<button data-month="${k}" class="${monthStats(k).complete ? 'done' : ''} ${k === i ? 'sel' : ''}" aria-label="${esc(monthLabel(k))}" ${k === i ? 'aria-current="true"' : ''}>${fmt(k + 1)}</button>`).join('');
  const sel = $('#monthStrip .sel'); if (sel) sel.scrollIntoView({ inline: 'center', block: 'nearest' });

  const pct = stats.expected ? stats.collected / stats.expected * 100 : 0;
  $('#paySummary').innerHTML = `
    <div class="month-line"><span>المحصّل <b>${money(stats.collected)}</b></span><span class="muted">المتبقي <b style="color:var(--unpaid)">${esc(moneyText(stats.remaining))}</b></span></div>
    <div class="progress paid"><i style="width:${pct}%"></i></div>
    <div class="month-line" style="margin:8px 0 0"><span class="small muted">دفع ${fmt(stats.paid)} · جزئي ${fmt(stats.partial)} · لم يدفع ${fmt(stats.unpaid)}</span>
      ${rcv ? `<span class="pill gold">يقبض: ${esc(rcv.name)}</span>` : ''}</div>`;

  // filter counts
  const counts = { all: state.members.length, paid: stats.paid, unpaid: stats.unpaid + stats.partial };
  $$('#filterSeg button').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.f === ui.filter));
    b.querySelector('.count').textContent = fmt(counts[b.dataset.f]);
  });

  const q = ui.q.trim().toLowerCase();
  const rows = state.members.filter((m) => {
    if (q && !m.name.toLowerCase().includes(q)) return false;
    const s = recOf(m, i).status;
    if (ui.filter === 'paid') return s === 'paid';
    if (ui.filter === 'unpaid') return s !== 'paid';
    return true;
  });

  if (!state.members.length) {
    $('#payList').innerHTML = `<div class="empty"><b>لا يوجد أعضاء بعد</b>أضف الأعضاء أولاً لتبدأ متابعة الدفعات.<br><button class="btn" data-go="members"><svg><use href="#i-plus"/></svg>إضافة أعضاء</button></div>`;
    return;
  }
  if (!rows.length) { $('#payList').innerHTML = `<div class="empty"><b>لا توجد نتائج</b>غيّر التصفية أو كلمة البحث.</div>`; return; }

  $('#payList').innerHTML = rows.map((m, idx) => {
    const r = recOf(m, i), due = dueOf(m), isRcv = rcv && rcv.id === m.id;
    const label = r.status === 'paid' ? 'دفع' : r.status === 'partial' ? 'جزئي' : 'لم يدفع';
    const meta = r.status === 'paid' ? `دُفع ${r.date ? fmtDate(r.date) : ''}` : r.status === 'partial' ? `دفع ${moneyText(r.paid)} من ${moneyText(due)}` : `المستحق ${moneyText(due)}`;
    const bump = ui.bump === m.id ? 'bump' : '';
    return `<div class="row ${r.status === 'paid' ? 'is-paid' : ''}" style="animation-delay:${Math.min(idx, 10) * 25}ms">
      <div class="avatar">${esc(initial(m.name))}</div>
      <div class="info"><div class="name">${esc(m.name)}${m.shares > 1 ? `<span class="pill gold">${fmt(m.shares)} حصص</span>` : ''}${isRcv ? '<span class="pill gold">يقبض هذا الشهر</span>' : ''}</div>
        <div class="meta"><span>${esc(meta)}</span>${r.note ? `<span>· ${esc(r.note)}</span>` : ''}</div></div>
      <div class="actions">
        <button class="pay-btn ${r.status} ${bump}" data-toggle="${m.id}" aria-label="${esc(m.name)}: ${label} — اضغط للتبديل">
          <svg><use href="${r.status === 'paid' ? '#i-check' : r.status === 'partial' ? '#i-half' : '#i-plus'}"/></svg>${label}</button>
        <button class="icon-btn" data-detail="${m.id}" aria-label="تفاصيل دفعة ${esc(m.name)}"><svg><use href="#i-edit"/></svg></button>
      </div></div>`;
  }).join('');
  ui.bump = null;
}

function togglePay(mid) {
  const m = state.members.find((x) => x.id === mid); if (!m) return;
  const i = ui.month, r = recOf(m, i), k = key(mid, i), prev = state.payments[k];
  if (r.status === 'paid') {
    if (prev && prev.note) state.payments[k] = { status: 'unpaid', paid: 0, date: null, note: prev.note }; else delete state.payments[k];
  } else {
    state.payments[k] = { status: 'paid', paid: dueOf(m), date: todayISO(), note: prev ? prev.note : '' };
  }
  ui.bump = mid; save(); render(); checkCelebrate(i); renderHome();
}

/* payment details sheet */
let payCtx = null;
function openPaySheet(mid) {
  const m = state.members.find((x) => x.id === mid); if (!m) return;
  const i = ui.month, r = recOf(m, i), due = dueOf(m);
  payCtx = { mid, i, status: r.status };
  $('#paySheetTitle').textContent = m.name;
  $('#paySheetSub').textContent = `${monthLabel(i)} · المستحق ${moneyText(due)}`;
  $('#pDue').textContent = `المستحق: ${moneyText(due)}`;
  $('#pAmount').value = r.status === 'unpaid' ? '' : r.paid;
  $('#pDate').value = r.date || todayISO();
  $('#pNote').value = r.note || '';
  setPayStatus(r.status, false);
  openSheet($('#paySheet'));
}
function setPayStatus(s, adjust = true) {
  payCtx.status = s;
  $$('#payStatusSeg button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.s === s)));
  const m = state.members.find((x) => x.id === payCtx.mid), due = dueOf(m), amt = $('#pAmount');
  if (adjust) {
    if (s === 'paid') amt.value = due; else if (s === 'unpaid') amt.value = ''; else if (!amt.value || +amt.value >= due) { amt.value = ''; amt.focus(); }
  }
  amt.disabled = s === 'unpaid';
}
$('#payStatusSeg').addEventListener('click', (e) => { const b = e.target.closest('button[data-s]'); if (b && payCtx) setPayStatus(b.dataset.s); });
$('#payForm').addEventListener('submit', (e) => {
  e.preventDefault();
  if (!payCtx) return;
  const m = state.members.find((x) => x.id === payCtx.mid), due = dueOf(m), k = key(m.id, payCtx.i);
  let status = payCtx.status, amount = parseFloat($('#pAmount').value);
  const date = $('#pDate').value || todayISO(), note = $('#pNote').value.trim();
  if (status !== 'unpaid') {
    if (status === 'paid' && !(amount > 0)) amount = due;
    if (!(amount > 0)) { $('#pAmount').classList.add('invalid'); toast('اكتب المبلغ المدفوع'); return; }
    if (amount >= due) { status = 'paid'; }
  }
  $('#pAmount').classList.remove('invalid');
  if (status === 'unpaid') { if (note) state.payments[k] = { status: 'unpaid', paid: 0, date: null, note }; else delete state.payments[k]; }
  else state.payments[k] = { status, paid: amount, date, note };
  const i = payCtx.i; payCtx = null; ui.bump = m.id;
  closeSheet(); save(); render(); checkCelebrate(i); renderHome();
  toast('تم حفظ الدفعة');
});

/* ---------- Members ---------- */
function renderMembers() {
  const list = state.members, first = {};
  let slot = 0; list.forEach((m) => { first[m.id] = slot; slot += m.shares; });
  $('#memberHint').textContent = list.length ? `${fmt(list.length)} عضو · ${fmt(totalShares())} حصة · رتّبهم حسب دور القبض` : 'رتّب الأعضاء حسب دور القبض.';
  if (!list.length) {
    $('#memberList').innerHTML = `<div class="empty"><b>لم تضف أعضاء بعد</b>أضف أول مشارك في الجمعية.<br><button class="btn" id="emptyAdd"><svg><use href="#i-plus"/></svg>إضافة عضو</button></div>`;
    return;
  }
  $('#memberList').innerHTML = list.map((m, idx) => {
    const turn = first[m.id] < S().months ? monthLabel(first[m.id]) : 'خارج مدة الجمعية';
    return `<div class="member" data-id="${m.id}">
      <div class="order">
        <button data-up="${m.id}" ${idx === 0 ? 'disabled' : ''} aria-label="تقديم ${esc(m.name)}"><svg><use href="#i-up"/></svg></button>
        <button data-down="${m.id}" ${idx === list.length - 1 ? 'disabled' : ''} aria-label="تأخير ${esc(m.name)}"><svg><use href="#i-down"/></svg></button>
      </div>
      <div class="avatar">${esc(initial(m.name))}</div>
      <div class="info"><b>${esc(m.name)}${m.shares > 1 ? ` <span class="pill gold">${fmt(m.shares)} حصص</span>` : ''}</b>
        <span>يقبض في ${esc(turn)}${m.phone ? ` · <span class="num">${esc(m.phone)}</span>` : ''}</span></div>
      <div class="mactions">
        <button class="icon-btn" data-edit="${m.id}" aria-label="تعديل ${esc(m.name)}"><svg><use href="#i-edit"/></svg></button>
        <button class="icon-btn" data-del="${m.id}" aria-label="حذف ${esc(m.name)}"><svg><use href="#i-trash"/></svg></button>
      </div></div>`;
  }).join('');
}

let editingId = null;
function openMemberSheet(id) {
  editingId = id || null;
  const m = id ? state.members.find((x) => x.id === id) : null;
  $('#memberSheetTitle').textContent = m ? 'تعديل عضو' : 'إضافة عضو';
  $('#mName').value = m ? m.name : ''; $('#mPhone').value = m ? m.phone : '';
  $('#mShares').value = m ? m.shares : 1; $('#mNotes').value = m ? m.notes : '';
  $('#mName').classList.remove('invalid');
  openSheet($('#memberSheet'));
}
$('#memberForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = $('#mName').value.trim();
  if (!name) { $('#mName').classList.add('invalid'); $('#mName').focus(); toast('اكتب اسم العضو'); return; }
  const data = { name, phone: $('#mPhone').value.trim(), notes: $('#mNotes').value.trim(), shares: clamp(parseInt($('#mShares').value, 10) || 1, 1, 10) };
  if (editingId) Object.assign(state.members.find((x) => x.id === editingId), data);
  else state.members.push(Object.assign({ id: uid() }, data));
  const wasEdit = !!editingId; editingId = null;
  closeSheet(); save(); render(); toast(wasEdit ? 'تم تحديث العضو' : 'تمت إضافة العضو');
});
function moveMember(id, dir) {
  const i = state.members.findIndex((m) => m.id === id), j = i + dir;
  if (j < 0 || j >= state.members.length) return;
  [state.members[i], state.members[j]] = [state.members[j], state.members[i]];
  save(); render();
}
async function deleteMember(id) {
  const m = state.members.find((x) => x.id === id); if (!m) return;
  const ok = await confirmBox('حذف عضو', `سيُحذف «${m.name}» وكل دفعاته المسجلة. لا يمكن التراجع.`, 'حذف');
  if (!ok) return;
  state.members = state.members.filter((x) => x.id !== id);
  Object.keys(state.payments).forEach((k) => { if (k.startsWith(id + ':')) delete state.payments[k]; });
  save(); render(); toast('تم حذف العضو');
}
async function shuffleMembers() {
  if (state.members.length < 2) { toast('أضف عضوين على الأقل'); return; }
  const ok = await confirmBox('قرعة عشوائية', 'سيُعاد ترتيب دور القبض عشوائياً. هل تريد المتابعة؟', 'ابدأ القرعة');
  if (!ok) return;
  const a = state.members;
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  save(); render(); toast('تمت القرعة — راجع الترتيب الجديد');
}

/* ---------- Settings ---------- */
function renderSettingsInfo() {
  const lb = state.meta.lastBackup;
  $('#lastBackup').innerHTML = lb ? `آخر نسخة احتياطية: <b>${esc(fmtDate(lb.slice(0, 10)))}</b>` : '<b style="color:var(--unpaid)">لم تُؤخذ نسخة احتياطية بعد.</b>';
}
function fillSetupForm() {
  const s = S();
  $('#sName').value = s.name; $('#sStart').value = s.start; $('#sMonths').value = s.months;
  $('#sEnd').value = isoDate(endDate()); $('#sAmount').value = s.amount; $('#sCurrency').value = s.currency; $('#sDigits').value = s.digits;
  updatePreview();
}
function updatePreview() {
  const months = parseInt($('#sMonths').value, 10) || 0, amount = parseFloat($('#sAmount').value) || 0;
  const shares = totalShares(), pool = shares * amount, cur = $('#sCurrency').value || '';
  const warn = shares && months && shares !== months ? `<p class="small" style="color:var(--partial);margin-top:6px">تنبيه: عدد الحصص (${fmt(shares)}) لا يساوي عدد الأشهر (${fmt(months)}).</p>` : '';
  $('#poolPreview').innerHTML = `<div class="month-line" style="margin:0"><span class="muted">القبض الشهري (${fmt(shares)} حصة)</span><b>${fmt(pool)} ${esc(cur)}</b></div>
    <div class="month-line" style="margin:4px 0 0"><span class="muted">إجمالي الجمعية</span><b>${fmt(pool * months)} ${esc(cur)}</b></div>${warn}`;
}
$('#sMonths').addEventListener('input', () => {
  const m = parseInt($('#sMonths').value, 10), st = $('#sStart').value;
  if (m > 0 && st) $('#sEnd').value = isoDate(endFor(st, m));
  updatePreview();
});
$('#sStart').addEventListener('input', () => {
  const m = parseInt($('#sMonths').value, 10), st = $('#sStart').value;
  if (m > 0 && st) $('#sEnd').value = isoDate(endFor(st, m));
});
$('#sEnd').addEventListener('change', () => {
  const st = $('#sStart').value, en = $('#sEnd').value;
  if (!st || !en) return;
  const m = monthsFor(st, en);
  if (m >= 1) { $('#sMonths').value = m; $('#sEnd').value = isoDate(endFor(st, m)); } else toast('تاريخ النهاية يجب أن يكون بعد البداية');
  updatePreview();
});
['sAmount', 'sCurrency'].forEach((id) => $('#' + id).addEventListener('input', updatePreview));
$('#setupForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = $('#sName').value.trim(), start = $('#sStart').value;
  const months = parseInt($('#sMonths').value, 10), amount = parseFloat($('#sAmount').value);
  const bad = [];
  if (!name) bad.push('sName'); if (!start) bad.push('sStart');
  if (!(months >= 1 && months <= 60)) bad.push('sMonths'); if (!(amount >= 0)) bad.push('sAmount');
  ['sName', 'sStart', 'sMonths', 'sAmount'].forEach((id) => $('#' + id).classList.toggle('invalid', bad.includes(id)));
  if (bad.length) { $('#' + bad[0]).focus(); toast('راجع الحقول المظللة'); return; }
  Object.assign(state.settings, { name, start, months, amount, currency: $('#sCurrency').value.trim(), digits: $('#sDigits').value });
  clampMonth(); ui.month = clamp(currentMonthIdx(), 0, months - 1);
  save(); render(); fillSetupForm(); toast('تم حفظ إعداد الجمعية');
});

/* ---------- Backup / restore ---------- */
function download(name, mime, content) {
  const blob = new Blob([content], { type: mime }), url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
}
$('#exportJson').addEventListener('click', () => {
  state.meta.lastBackup = new Date().toISOString(); save(); renderSettingsInfo();
  download(`gameya-backup-${todayISO()}.json`, 'application/json', JSON.stringify({ app: 'gameya', exportedAt: state.meta.lastBackup, data: state }, null, 2));
  toast('تم حفظ النسخة الاحتياطية');
});
$('#exportCsv').addEventListener('click', () => {
  const q = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
  const head = ['العضو', 'الحصص', 'الشهر', 'تاريخ الاستحقاق', 'المستحق', 'المدفوع', 'الحالة', 'تاريخ الدفع', 'ملاحظة'];
  const lines = [head.map(q).join(',')];
  state.members.forEach((m) => {
    for (let i = 0; i < S().months; i++) {
      const r = recOf(m, i);
      lines.push([m.name, m.shares, monthLabel(i), isoDate(monthDate(i)), dueOf(m), r.paid, r.status === 'paid' ? 'دفع' : r.status === 'partial' ? 'جزئي' : 'لم يدفع', r.date || '', r.note || ''].map(q).join(','));
    }
  });
  download(`gameya-payments-${todayISO()}.csv`, 'text/csv;charset=utf-8', '﻿' + lines.join('\r\n'));
  toast('تم تصدير جدول الدفعات');
});
$('#importBtn').addEventListener('click', () => $('#importFile').click());
$('#importFile').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const obj = JSON.parse(await f.text()), data = obj && obj.data ? obj.data : obj;
    if (!data || !data.settings || !Array.isArray(data.members)) throw new Error('bad');
    const ok = await confirmBox('استرجاع نسخة', `سيتم استبدال البيانات الحالية بنسخة فيها ${data.members.length} عضو. هل تريد المتابعة؟`, 'استرجاع');
    if (!ok) return;
    state = normalize(data); ui.month = clamp(currentMonthIdx(), 0, state.settings.months - 1);
    save(); render(); fillSetupForm(); toast('تم استرجاع النسخة بنجاح');
  } catch (err) { toast('الملف غير صالح — اختر نسخة JSON من التطبيق'); }
});
$('#wipeBtn').addEventListener('click', async () => {
  const ok = await confirmBox('حذف كل البيانات', 'سيُمسح كل شيء من هذا الجهاز: الإعداد والأعضاء والدفعات. خُذ نسخة احتياطية أولاً إن لزم.', 'احذف كل شيء');
  if (!ok) return;
  state = defaultState(); ui.month = 0; save(); render(); fillSetupForm(); toast('تم مسح البيانات');
});

function loadDemo() {
  const names = ['أحمد حسن', 'منى سعيد', 'محمود علي', 'سارة إبراهيم', 'يوسف كمال', 'هبة مصطفى', 'عمرو فتحي', 'نهى عادل'];
  state.settings.name = 'جمعية العيلة'; state.settings.months = 8; state.settings.amount = 1000;
  state.members = names.map((n) => ({ id: uid(), name: n, phone: '', notes: '', shares: 1 }));
  state.payments = {}; state.meta.celebrated = {};
  const cur = clamp(currentMonthIdx(), 0, 7);
  for (let i = 0; i <= cur; i++) state.members.forEach((m, k) => {
    if (i < cur || k < 5) state.payments[key(m.id, i)] = { status: 'paid', paid: 1000, date: isoDate(monthDate(i)), note: '' };
  });
  state.payments[key(state.members[5].id, cur)] = { status: 'partial', paid: 400, date: todayISO(), note: 'الباقي أول الشهر القادم' };
  for (let i = 0; i < cur; i++) state.meta.celebrated[i] = true;
  ui.month = cur; save(); render(); fillSetupForm(); toast('تم تحميل بيانات تجريبية');
}

/* ============================================================
   Navigation, theme, events
   ============================================================ */
function go(view) {
  if (!['home', 'payments', 'members', 'settings'].includes(view)) view = 'home';
  ui.view = view;
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + view));
  $$('#nav button').forEach((b) => { if (b.dataset.view === view) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  if (location.hash !== '#' + view) history.replaceState(null, '', '#' + view);
  window.scrollTo({ top: 0 });
  if (view === 'payments') renderPayments();
}
$('#nav').addEventListener('click', (e) => { const b = e.target.closest('button[data-view]'); if (b) go(b.dataset.view); });
window.addEventListener('hashchange', () => go(location.hash.slice(1)));

document.addEventListener('click', (e) => {
  const t = e.target;
  let el;
  if ((el = t.closest('[data-go]'))) return go(el.dataset.go);
  if (t.closest('#demoBtn')) return loadDemo();
  if (t.closest('#emptyAdd') || t.closest('#addMemberBtn')) return openMemberSheet();
  if ((el = t.closest('[data-toggle]'))) return togglePay(el.dataset.toggle);
  if ((el = t.closest('[data-detail]'))) return openPaySheet(el.dataset.detail);
  if ((el = t.closest('[data-edit]'))) return openMemberSheet(el.dataset.edit);
  if ((el = t.closest('[data-del]'))) return deleteMember(el.dataset.del);
  if ((el = t.closest('[data-up]'))) return moveMember(el.dataset.up, -1);
  if ((el = t.closest('[data-down]'))) return moveMember(el.dataset.down, 1);
  if ((el = t.closest('.sched-row'))) { ui.month = +el.dataset.month; render(); return go('payments'); }
  if ((el = t.closest('#monthStrip button'))) { ui.month = +el.dataset.month; return render(); }
});
$('#shuffleBtn').addEventListener('click', shuffleMembers);
$('#monthNext').addEventListener('click', () => { ui.month++; render(); });   // RTL: time flows right → left, so "next" sits on the left
$('#monthPrev').addEventListener('click', () => { ui.month--; render(); });
$('#search').addEventListener('input', (e) => { ui.q = e.target.value; renderPayments(); });
$('#filterSeg').addEventListener('click', (e) => { const b = e.target.closest('button[data-f]'); if (b) { ui.filter = b.dataset.f; renderPayments(); } });

/* theme */
function applyTheme(t) {
  document.documentElement.setAttribute('data-theme', t);
  $('#metaTheme').setAttribute('content', t === 'dark' ? '#071a1e' : '#0f5c63');
}
$('#themeBtn').addEventListener('click', () => {
  const t = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  applyTheme(t); try { localStorage.setItem('gameya-theme', t); } catch (e) {}
  const b = $('#themeBtn'); b.classList.remove('spin'); void b.offsetWidth; b.classList.add('spin');
});

/* online / offline */
window.addEventListener('online', () => { setStatus('saved'); toast('عاد الاتصال — بياناتك ما زالت محفوظة على جهازك'); });
window.addEventListener('offline', () => { setStatus('saved'); toast('أنت بدون إنترنت — التطبيق يعمل بشكل طبيعي'); });

/* install prompt */
let deferredInstall = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault(); deferredInstall = e;
  if ($('#installBtn')) return;
  const btn = Object.assign(document.createElement('button'), { id: 'installBtn', className: 'btn gold', type: 'button', textContent: 'تثبيت التطبيق' });
  btn.style.marginTop = '14px';
  btn.addEventListener('click', async () => { deferredInstall.prompt(); await deferredInstall.userChoice; deferredInstall = null; btn.remove(); });
  $('#about').appendChild(btn);
});

/* ============================================================
   Boot
   ============================================================ */
(async function boot() {
  await loadState();
  buildFormatters();
  applyTheme(document.documentElement.getAttribute('data-theme'));
  ui.month = clamp(currentMonthIdx(), 0, Math.max(0, S().months - 1));
  render(); fillSetupForm(); setStatus('saved');
  go(location.hash.slice(1) || 'home');
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  window.__gameya = { get state() { return state; } };  // handy for debugging
})();

})();
