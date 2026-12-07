// Vật thể trên trang: giấy note ghim (viết tay, thu gọn được), ô chữ gõ phím, bảng
import { $, esc, pop, closePop, toast, clamp, justClosed } from './util.js';
import { drawStroke } from './ink.js';

export const NOTE_HEAD = 26;
export const NOTE_COLORS = ['#fff0a0', '#ffd3e2', '#cff3dc', '#d3e8ff', '#ffdcbc', '#e4d9ff'];
export const ICONS = {
  heart: '<path d="M12 20.5S4 15.6 4 9.6A4.1 4.1 0 0 1 12 7.4a4.1 4.1 0 0 1 8 2.2c0 6-8 10.9-8 10.9z" fill="#ff8fb1"/>',
  star: '<path d="m12 3.2 2.6 5.5 6 .8-4.4 4.2 1.1 6L12 16.8l-5.3 2.9 1.1-6-4.4-4.2 6-.8z" fill="#ffd34d"/>',
  smile: '<circle cx="12" cy="12" r="8.6" fill="#ffe27a"/><circle cx="9" cy="10.3" r="1.1" fill="#1f2430" stroke="none"/><circle cx="15" cy="10.3" r="1.1" fill="#1f2430" stroke="none"/><circle cx="7.4" cy="13.4" r="1.3" fill="#ff9fb5" stroke="none"/><circle cx="16.6" cy="13.4" r="1.3" fill="#ff9fb5" stroke="none"/><path d="M9.3 14.4a3.4 3.4 0 0 0 5.4 0" fill="none"/>',
  cat: '<path d="M5 20v-8.5L4.2 4.5 9 8h6l4.8-3.5-.8 7V20z" fill="#ffc98a"/><circle cx="9.4" cy="13" r="1" fill="#1f2430" stroke="none"/><circle cx="14.6" cy="13" r="1" fill="#1f2430" stroke="none"/><path d="m11.2 15.3.8.6.8-.6" fill="none"/><circle cx="7.6" cy="15.6" r="1.1" fill="#ff9fb5" stroke="none"/><circle cx="16.4" cy="15.6" r="1.1" fill="#ff9fb5" stroke="none"/>',
  flower: '<g fill="#ffb3cf"><circle cx="12" cy="6.6" r="3.3"/><circle cx="17.2" cy="10.4" r="3.3"/><circle cx="15.2" cy="16.6" r="3.3"/><circle cx="8.8" cy="16.6" r="3.3"/><circle cx="6.8" cy="10.4" r="3.3"/></g><circle cx="12" cy="12" r="2.8" fill="#ffd34d"/>',
  pin: '<path d="M8.5 3.5h7l-1 5.5 3 3h-11l3-3z" fill="#ff7a7a"/><path d="M12 12v8.5" fill="none"/>',
};
const ICON_NAMES = Object.keys(ICONS);
const svgIcon = k => `<svg viewBox="0 0 24 24" stroke="#1f2430" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round">${ICONS[k] || ICONS.heart}</svg>`;
const I = {
  min: '<svg class="i" viewBox="0 0 24 24"><path d="M6 12h12"/></svg>',
  style: '<svg class="i" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 0 0 16z" fill="currentColor"/></svg>',
  del: '<svg class="i" viewBox="0 0 24 24"><path d="M5 7h14M10 11v6M14 11v6M7 7l1 13h8l1-13M9.5 7V4.5h5V7"/></svg>',
  grip: '<svg class="i" viewBox="0 0 24 24"><circle cx="9" cy="6" r="1.2"/><circle cx="15" cy="6" r="1.2"/><circle cx="9" cy="12" r="1.2"/><circle cx="15" cy="12" r="1.2"/><circle cx="9" cy="18" r="1.2"/><circle cx="15" cy="18" r="1.2"/></svg>',
};

let C = null;      // các hàm của trình viết: z, dpr, pageOf, markDirty, pushUndo
const nc = new WeakMap();   // giấy note → { cv, cx }

export function initItems(ctx) {
  C = ctx;
  const P = $('pages');
  // Chạm vào nút của vật thể: không để trình cuộn / bút xử lý
  P.addEventListener('touchstart', e => { if (e.target.closest('.ui')) e.stopPropagation(); }, { passive: true });
  P.addEventListener('pointerdown', e => {
    if (!e.target.closest('.ui')) return;
    e.stopPropagation();
    const pd = e.target.closest('[data-pd]');
    if (pd) { e.preventDefault(); doAct(pd.dataset.pd, pd); return; }
    const dr = e.target.closest('[data-drag]');
    if (dr) startDrag(e, dr);
  });
  P.addEventListener('click', e => {
    const b = e.target.closest('[data-a]');
    if (b) { doAct(b.dataset.a, b); return; }
    const t = e.target.closest('[data-tap]');   // bấm bằng bàn phím
    if (t && e.detail === 0) doAct(t.dataset.tap, t);
  });
}

function ctxOf(el) {
  const itEl = el.closest('.item'), pg = C.pageOf(itEl);
  return { itEl, pg, it: pg && pg.d.items.find(i => i.id === itEl.dataset.id) };
}

/* ---------------- vẽ vật thể ---------------- */
export function renderItems(pg) {
  if (!pg.d.items) pg.d.items = [];
  let L = pg.itemsEl;
  if (!L) { L = pg.itemsEl = document.createElement('div'); L.className = 'items'; pg.el.appendChild(L); }
  L.innerHTML = pg.d.items.map(html).join('');
  for (const it of pg.d.items) if (it.type === 'note' && it.open) setupNote(L, it);
}

function vars(it) {
  let s = `--x:${it.x};--y:${it.y};`;
  if (it.w) s += `--w:${it.w};`;
  if (it.h) s += `--h:${it.h};`;
  if (it.c) s += `--c:${it.c};`;
  if (it.fs) s += `--fs:${it.fs};`;
  return s;
}
const tpl = a => a.map(v => `calc(${v.toFixed(1)}px * var(--z))`).join(' ');

function html(it) {
  if (it.type === 'note') {
    if (!it.open) return `<div class="item note min ui" data-id="${it.id}" style="${vars(it)}"><button class="bub" data-drag="move" data-tap="open" aria-label="Mở giấy note (kéo để di chuyển)">${svgIcon(it.icon)}</button></div>`;
    return `<div class="item note" data-id="${it.id}" style="${vars(it)}">
<div class="nhead ui"><span class="grip" data-drag="move" aria-label="Kéo để di chuyển">${svgIcon(it.icon)}</span>
<button data-a="style" aria-label="Màu và biểu tượng">${I.style}</button><button data-a="min" aria-label="Thu gọn">${I.min}</button><button data-a="del" aria-label="Xóa giấy note">${I.del}</button></div>
<div class="nbody"></div><span class="res ui" data-drag="resize" aria-label="Kéo để đổi cỡ"></span></div>`;
  }
  if (it.type === 'text') {
    return `<div class="item text ui" data-id="${it.id}" style="${vars(it)}"><div class="tbar"><span class="grip" data-drag="move" aria-label="Kéo để di chuyển">${I.grip}</span>
<button data-pd="smaller" aria-label="Chữ nhỏ hơn">A−</button><button data-pd="bigger" aria-label="Chữ to hơn">A+</button><button data-pd="tdel" aria-label="Xóa ô chữ">${I.del}</button></div>
<div class="tx" data-a="edit">${esc(it.text) || '<span class="ph">Chạm để gõ chữ</span>'}</div></div>`;
  }
  if (it.type === 'table') {
    const n = it.rows.length * it.cols.length;
    return `<div class="item table" data-id="${it.id}" style="${vars(it)}"><div class="tgrid" style="grid-template-columns:${tpl(it.cols)};grid-template-rows:${tpl(it.rows)}">${'<i></i>'.repeat(n)}</div>
<span class="thandle ui" data-drag="move" data-tap="tmenu" aria-label="Bảng: chạm để sửa, kéo để di chuyển">${I.grip}</span><span class="res ui" data-drag="resize" aria-label="Kéo để đổi cỡ bảng"></span></div>`;
  }
  return '';
}

/* ---------------- giấy note ---------------- */
function setupNote(L, it) {
  const body = L.querySelector(`[data-id="${it.id}"] .nbody`);
  if (!body) return;
  const cv = document.createElement('canvas');
  body.appendChild(cv);
  nc.set(it, { cv, cx: cv.getContext('2d') });
  sizeNote(it); renderNote(it);
}
function sizeNote(it) {
  const o = nc.get(it); if (!o) return;
  const z = C.z(), r = Math.min(C.dpr(), 2.5);
  o.cv.width = Math.max(1, Math.round(it.w * z * r));
  o.cv.height = Math.max(1, Math.round((it.h - NOTE_HEAD) * z * r));
  o.cx.setTransform(z * r, 0, 0, z * r, 0, 0);
}
export function renderNote(it) {
  const o = nc.get(it); if (!o) return;
  o.cx.globalCompositeOperation = 'source-over';
  o.cx.clearRect(0, 0, it.w, it.h);
  for (const s of it.strokes) drawStroke(o.cx, s);
}
export function resizeNotes(pg) {
  for (const it of pg.d.items || []) if (it.type === 'note' && it.open) { sizeNote(it); renderNote(it); }
}
// Bề mặt để viết bên trong giấy note
export function noteSurface(pg, bodyEl) {
  const id = bodyEl.closest('.item').dataset.id;
  const it = pg.d.items.find(i => i.id === id);
  if (!it || !nc.get(it)) return null;
  if (!it.strokes) it.strokes = [];
  return { pg, el: bodyEl, owner: it, get cx() { const o = nc.get(it); return o && o.cx; }, render: () => renderNote(it) };
}

/* ---------------- tạo mới ---------------- */
export function addItem(pg, it) {
  C.pushUndo({ pg, owner: pg.d, key: 'items', before: pg.d.items.slice() });
  pg.d.items = pg.d.items.concat(it);
  renderItems(pg); C.markDirty(pg);
  if (it.type === 'text') editText(pg, it);
}

/* ---------------- thao tác ---------------- */
function remove(pg, it, msg) {
  C.pushUndo({ pg, owner: pg.d, key: 'items', before: pg.d.items.slice() });
  pg.d.items = pg.d.items.filter(i => i !== it);
  renderItems(pg); C.markDirty(pg);
  if (msg) toast(msg);
}

function doAct(a, el) {
  const { pg, it } = ctxOf(el);
  if (!it) return;
  if (a === 'open' || a === 'min') { it.open = a === 'open'; renderItems(pg); C.markDirty(pg); }
  else if (a === 'del') remove(pg, it, 'Đã xóa giấy note. Bấm Hoàn tác để lấy lại');
  else if (a === 'style') { if (!justClosed('nstyle')) noteStyle(el, pg, it); }
  else if (a === 'edit') editText(pg, it);
  else if (a === 'smaller' || a === 'bigger') {
    it.fs = clamp(it.fs + (a === 'bigger' ? 2 : -2), 10, 60);
    el.closest('.item').style.setProperty('--fs', it.fs);
    C.markDirty(pg);
  } else if (a === 'tdel') { it._gone = true; remove(pg, it, 'Đã xóa ô chữ'); }
  else if (a === 'tmenu') tableMenu(el, pg, it);
}

function noteStyle(anchor, pg, it) {
  pop(anchor, `<h4>Màu giấy</h4><div class="sws" data-nc>${NOTE_COLORS.map(c => `<button type="button" class="sw" data-c="${c}" style="--c:${c}" aria-label="Màu ${c}" aria-pressed="${c === it.c}"></button>`).join('')}</div>
<h4>Biểu tượng khi thu gọn</h4><div class="icons">${ICON_NAMES.map(k => `<button type="button" data-ic="${k}" aria-pressed="${k === it.icon}" aria-label="${k}">${svgIcon(k)}</button>`).join('')}</div>`, p => {
    p.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.c) it.c = b.dataset.c;
      if (b.dataset.ic) it.icon = b.dataset.ic;
      for (const x of p.querySelectorAll('[data-c]')) x.setAttribute('aria-pressed', x.dataset.c === it.c);
      for (const x of p.querySelectorAll('[data-ic]')) x.setAttribute('aria-pressed', x.dataset.ic === it.icon);
      const itEl = pg.itemsEl.querySelector(`[data-id="${it.id}"]`);
      if (itEl) { itEl.style.setProperty('--c', it.c); const g = itEl.querySelector('.grip'); if (g) g.innerHTML = svgIcon(it.icon); }
      C.markDirty(pg);
    });
  }, 'nstyle');
}

/* ---------------- ô chữ ---------------- */
function editText(pg, it) {
  const itEl = pg.itemsEl.querySelector(`[data-id="${it.id}"]`); if (!itEl) return;
  const tx = itEl.querySelector('.tx'); if (!tx || tx.tagName === 'TEXTAREA') return;
  itEl.classList.add('sel');
  const ta = document.createElement('textarea');
  ta.className = 'tx'; ta.value = it.text; ta.rows = 1;
  ta.setAttribute('aria-label', 'Nội dung ô chữ');
  tx.replaceWith(ta);
  const fit = () => { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; };
  ta.addEventListener('input', () => { it.text = ta.value; fit(); C.markDirty(pg); });
  ta.addEventListener('blur', () => {
    if (it._gone) return;
    if (!it.text.trim()) { pg.d.items = pg.d.items.filter(i => i !== it); C.markDirty(pg); }
    renderItems(pg);
  });
  fit();
  ta.focus();
}

/* ---------------- bảng ---------------- */
function tableMenu(anchor, pg, it) {
  const R = it.rows.length, K = it.cols.length;
  pop(anchor, `<div class="menu">
<button data-m="r+">Thêm hàng <small>${R} hàng</small></button>
<button data-m="r-" ${R < 2 ? 'disabled' : ''}>Bớt hàng</button>
<button data-m="c+">Thêm cột <small>${K} cột</small></button>
<button data-m="c-" ${K < 2 ? 'disabled' : ''}>Bớt cột</button><hr>
<button data-m="color">Màu đường kẻ</button><hr>
<button class="danger" data-m="del">Xóa bảng</button></div>`, p => {
    p.onclick = e => {
      const m = e.target.closest('[data-m]')?.dataset.m; if (!m) return;
      if (m === 'color') { closePop(); tableColor(anchor, pg, it); return; }
      if (m === 'del') { closePop(); remove(pg, it, 'Đã xóa bảng. Bấm Hoàn tác để lấy lại'); return; }
      if (m === 'r+') it.rows.push(it.rows[it.rows.length - 1]);
      if (m === 'r-' && it.rows.length > 1) it.rows.pop();
      if (m === 'c+') it.cols.push(it.cols[it.cols.length - 1]);
      if (m === 'c-' && it.cols.length > 1) it.cols.pop();
      closePop(); renderItems(pg); C.markDirty(pg);
    };
  }, 'tmenu');
}
function tableColor(anchor, pg, it) {
  const cs = ['#5b6270', '#1f2430', '#2451d6', '#0f8a5f', '#d6283f', '#7a3fe0', '#e0700f', '#a7b1be'];
  pop(anchor, `<h4>Màu đường kẻ</h4><div class="sws">${cs.map(c => `<button type="button" class="sw" data-c="${c}" style="--c:${c}" aria-label="Màu ${c}" aria-pressed="${c === it.c}"></button>`).join('')}</div>`, p => {
    p.onclick = e => { const b = e.target.closest('[data-c]'); if (!b) return; it.c = b.dataset.c; closePop(); renderItems(pg); C.markDirty(pg); };
  });
}

/* ---------------- kéo để di chuyển / đổi cỡ ---------------- */
function startDrag(e, h) {
  const { itEl, pg, it } = ctxOf(h); if (!it) return;
  const kind = h.dataset.drag, z = C.z(), sx = e.clientX, sy = e.clientY;
  const o = { x: it.x, y: it.y, w: it.w, h: it.h, cols: it.cols && it.cols.slice(), rows: it.rows && it.rows.slice() };
  let moved = false;
  try { h.setPointerCapture(e.pointerId); } catch (_) { /* không sao */ }
  const W = pg.W, H = pg.H;
  const mv = ev => {
    if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
    moved = true;
    const dx = (ev.clientX - sx) / z, dy = (ev.clientY - sy) / z;
    if (kind === 'move') {
      it.x = clamp(o.x + dx, -20, W - 30); it.y = clamp(o.y + dy, -20, H - 30);
      itEl.style.setProperty('--x', it.x); itEl.style.setProperty('--y', it.y);
    } else if (it.type === 'note') {
      it.w = clamp(o.w + dx, 120, W); it.h = clamp(o.h + dy, 90, H);
      itEl.style.setProperty('--w', it.w); itEl.style.setProperty('--h', it.h);
    } else if (it.type === 'table') {
      const tw = o.cols.reduce((a, b) => a + b, 0), th = o.rows.reduce((a, b) => a + b, 0);
      const fx = clamp((tw + dx) / tw, 0.3, 4), fy = clamp((th + dy) / th, 0.3, 4);
      it.cols = o.cols.map(c => c * fx); it.rows = o.rows.map(r => r * fy);
      const g = itEl.querySelector('.tgrid');
      g.style.gridTemplateColumns = tpl(it.cols); g.style.gridTemplateRows = tpl(it.rows);
    }
  };
  const up = () => {
    h.removeEventListener('pointermove', mv); h.removeEventListener('pointerup', up); h.removeEventListener('pointercancel', up);
    if (moved) {
      if (kind === 'resize' && it.type === 'note') { sizeNote(it); renderNote(it); }
      C.markDirty(pg);
    } else if (h.dataset.tap) doAct(h.dataset.tap, h);
  };
  h.addEventListener('pointermove', mv); h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
}

export const randomIcon = () => ICON_NAMES[Math.floor(Math.random() * ICON_NAMES.length)];
