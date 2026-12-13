// Trình viết: các trang A4 cuộn dọc, viết bằng bút, cuộn và phóng to bằng ngón tay, tự động lưu
import { $, uid, esc, toast, modal, pop, closePop, clamp, justClosed } from './util.js';
import { db, tomb } from './db.js';
import { exportPDF, shareFile } from './export.js';
import { PAGE_W, PAGE_H, drawStroke, hits, roundPts } from './ink.js';
import { recognize } from './shapes.js';
import { pouch } from './pouch.js';
import { paperHTML, bindPaper, paperStyle } from './paper.js';
import { initItems, renderItems, resizeNotes, noteSurface, addItem, NOTE_COLORS, NOTE_HEAD, randomIcon } from './items.js';
import { getDoc, closeDocs, fileURL, importFiles, pickFiles } from './files.js';
import { loadWords, hitWord, rangeText, lineRects, question } from './textsel.js';
import { ai } from './ai.js';

const scroller = $('scroller'), pagesEl = $('pages'), vp = $('viewport'), live = $('live'), pred = $('pred');
const lx = live.getContext('2d', { desynchronized: true });
const px = pred.getContext('2d', { desynchronized: true });
const MAXPX = 8e6, ZMIN = 0.35, ZMAX = 3, GAP = 20;
const canPred = typeof PointerEvent !== 'undefined' && 'getPredictedEvents' in PointerEvent.prototype;

export const prefs = { id: 'prefs', fingerDraw: false, predict: true, view: false };
let nb = null, pages = [], byEl = new Map(), z = 1, fit = true, dpr = 1, exitCb = null;
let undoS = [], redoS = [], dirty = new Set(), saveT = 0;
let act = null, pb = null, penActive = false, penUp = -1e9;

/* ---------------- mở / đóng sổ ---------------- */
export async function openNotebook(n, onExit) {
  nb = n; exitCb = onExit;
  undoS = []; redoS = []; updUndo();
  $('nbTitle').textContent = nb.name;
  setState('Đã lưu');
  $('editor').classList.toggle('viewmode', !!prefs.view);
  const data = await Promise.all(nb.pages.map(id => db.get('pages', id)));
  pagesEl.innerHTML = ''; pages = []; byEl.clear();
  data.forEach((d, i) => {
    if (!d) d = { id: nb.pages[i], nb: nb.id, paper: { ...nb.paper }, strokes: [], items: [] };
    pages.push(makePage(d));
  });
  for (const pg of pages) pagesEl.appendChild(pg.el);
  $('editor').hidden = false;
  sizeOverlay();
  fit = true;
  applyZoom(fitZoom());
  for (const pg of pages) renderItems(pg);
  scroller.scrollTop = 0; scroller.scrollLeft = 0;
  updPageInfo();
  pouch.tip();
}

async function exit() {
  closePop(); clearSel(); hidePaste();
  await flush();
  for (const pg of pages) { io.unobserve(pg.el); release(pg); }
  pagesEl.innerHTML = ''; pages = []; byEl.clear();
  closeDocs();
  $('editor').hidden = true;
  if (exitCb) exitCb();
}

function makePage(d) {
  const el = document.createElement('div');
  el.className = 'page';
  if (!d.items) d.items = [];
  const pg = { d, el, cv: null, cx: null, bg: null, rz: 0, k: 1, W: d.w || PAGE_W, H: d.h || PAGE_H };
  if (d.bg) el.classList.add('hasbg');
  if (d.bg && d.bg.kind === 'img') {
    const im = document.createElement('img');
    im.className = 'bg'; im.alt = ''; im.decoding = 'async'; im.draggable = false;
    el.appendChild(im);
    fileURL(d.bg.file).then(u => { if (u) im.src = u; });
  }
  byEl.set(el, pg);
  io.observe(el);
  return pg;
}

/* ---------------- canvas của từng trang (chỉ giữ trang gần màn hình) ---------------- */
const io = new IntersectionObserver(ents => {
  for (const e of ents) {
    const pg = byEl.get(e.target); if (!pg) continue;
    if (e.isIntersecting) ensureCanvas(pg);
    else if (!act || act.surf.pg !== pg) release(pg);
  }
}, { root: scroller, rootMargin: '120% 0px' });

function ensureCanvas(pg) {
  if (!pg.cv) {
    if (pg.d.bg && pg.d.bg.kind === 'pdf') {
      pg.bg = document.createElement('canvas');
      pg.bg.className = 'bg';
      pg.el.prepend(pg.bg);
    }
    pg.cv = document.createElement('canvas');
    pg.cv.className = 'ink';
    pg.el.insertBefore(pg.cv, pg.itemsEl || null);
    pg.cx = pg.cv.getContext('2d');
  }
  if (pg.rz !== z) { sizeCanvas(pg); renderPage(pg); renderBg(pg); }
}
function sizeCanvas(pg) {
  const w = pg.W * z, h = pg.H * z;
  const r = Math.min(dpr, Math.sqrt(MAXPX / (w * h)));
  pg.cv.width = Math.round(w * r); pg.cv.height = Math.round(h * r);
  pg.k = pg.cv.width / pg.W;
  pg.cx.setTransform(pg.k, 0, 0, pg.k, 0, 0);
  pg.rz = z;
}
function renderPage(pg) {
  if (!pg.cx) return;
  pg.cx.globalCompositeOperation = 'source-over';
  pg.cx.clearRect(0, 0, pg.W, pg.H);
  for (const s of pg.d.strokes) drawStroke(pg.cx, s);
}
// Vẽ trang PDF làm nền, đúng độ nét của mức phóng hiện tại
let pdfWarned = false;
async function renderBg(pg) {
  const bg = pg.d.bg;
  if (!bg || bg.kind !== 'pdf' || !pg.bg) return;
  const tok = pg.bgTok = (pg.bgTok || 0) + 1;
  try {
    const page = await (await getDoc(bg.file)).getPage(bg.page);
    if (tok !== pg.bgTok || !pg.bg || !pg.cv) return;
    const cv = pg.bg;
    if (cv.width !== pg.cv.width) { cv.width = pg.cv.width; cv.height = pg.cv.height; }
    const base = page.getViewport({ scale: 1 });
    if (pg.bgTask) pg.bgTask.cancel();
    pg.bgTask = page.render({ canvasContext: cv.getContext('2d'), viewport: page.getViewport({ scale: cv.width / base.width }) });
    await pg.bgTask.promise;
  } catch (err) {
    if (err && err.name === 'RenderingCancelledException') return;
    console.error(err);
    if (!pdfWarned) { pdfWarned = true; toast('Chưa hiển thị được PDF: lần đầu mở PDF cần có mạng'); }
  }
}
function release(pg) {
  if (!pg.cv) return;
  if (pg.bgTask) { pg.bgTask.cancel(); pg.bgTask = null; }
  pg.bgTok = (pg.bgTok || 0) + 1;
  for (const c of [pg.cv, pg.bg]) if (c) { c.width = c.height = 0; c.remove(); }
  pg.cv = pg.cx = pg.bg = null; pg.rz = 0;
}
const rq = new Map(); let rqId = 0;
function queueRender(surf) {
  rq.set(surf.owner, surf);
  if (!rqId) rqId = requestAnimationFrame(() => { rqId = 0; for (const s of rq.values()) s.render(); rq.clear(); });
}

/* ---------------- thu phóng ---------------- */
function fitZoom() { return clamp((scroller.clientWidth - 2 * GAP) / PAGE_W, ZMIN, 1.6); }
function applyZoom(nz) {
  z = nz;
  pagesEl.style.setProperty('--z', z);
  pagesEl.style.gap = (GAP * z).toFixed(1) + 'px';
  pagesEl.style.padding = `${(GAP * z).toFixed(1)}px ${(GAP * z).toFixed(1)}px 120px`;
  for (const pg of pages) {
    pg.el.style.width = pg.W * z + 'px';
    pg.el.style.height = pg.H * z + 'px';
    paperStyle(pg.el, pg.d.paper, z);
  }
}
// Giữ nguyên điểm nội dung dưới tâm cử chỉ khi đổi độ phóng
function zoomAt(nz, cx, cy, base) {
  applyZoom(nz);
  scroller.scrollLeft = (base.sx + base.cx) * (nz / base.z) - cx;
  scroller.scrollTop = (base.sy + base.cy) * (nz / base.z) - cy;
}
let settleT = 0;
function settle() {
  clearTimeout(settleT);
  settleT = setTimeout(() => {
    for (const pg of pages) {
      if (pg.cv && pg.rz !== z) { sizeCanvas(pg); renderPage(pg); renderBg(pg); }
      resizeNotes(pg);
    }
  }, 120);
}
function zoomTo(nz) {
  const w = scroller.clientWidth, h = scroller.clientHeight;
  zoomAt(nz, w / 2, h / 2, { z, sx: scroller.scrollLeft, sy: scroller.scrollTop, cx: w / 2, cy: h / 2 });
  settle();
}

function sizeOverlay() {
  dpr = window.devicePixelRatio || 1;
  const w = vp.clientWidth, h = vp.clientHeight;
  for (const c of [live, pred]) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
}
new ResizeObserver(() => {
  if ($('editor').hidden) return;
  const old = dpr;
  sizeOverlay();
  if (fit) applyZoom(fitZoom());
  if (fit || old !== dpr) { for (const pg of pages) pg.rz = pg.rz && -1; settle(); }
}).observe(vp);

/* ---------------- viết ---------------- */
function clearCtx(c) { c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, c.canvas.width, c.canvas.height); c.restore(); }
function setup(c, s) {
  c.lineCap = 'round'; c.lineJoin = 'round'; c.lineWidth = s.w;
  c.globalCompositeOperation = s.t === 'erase' ? 'destination-out' : 'source-over';
  c.strokeStyle = c.fillStyle = s.t === 'erase' ? '#000' : s.c;
}
function dot(c, x, y, w) { c.beginPath(); c.arc(x, y, w / 2, 0, 7); c.fill(); }
// Bề mặt để viết: chính trang, hoặc một giấy note trên trang
function pageSurface(pg) {
  return { pg, el: pg.el, owner: pg.d, get cx() { return pg.cx; }, render: () => renderPage(pg) };
}
// Đặt hệ toạ độ của lớp vẽ tạm trùng với toạ độ bề mặt đang viết
function overlayTo(surf) {
  const pr = surf.el.getBoundingClientRect(), vr = vp.getBoundingClientRect();
  const k = dpr * z;
  for (const c of [lx, px]) c.setTransform(k, 0, 0, k, (pr.left - vr.left) * dpr, (pr.top - vr.top) * dpr);
  return pr;
}
function clearPred() { if (pb) { px.clearRect(pb[0], pb[1], pb[2] - pb[0], pb[3] - pb[1]); pb = null; } }
function markPred(x, y, r) {
  if (!pb) pb = [x - r, y - r, x + r, y + r];
  else { pb[0] = Math.min(pb[0], x - r); pb[1] = Math.min(pb[1], y - r); pb[2] = Math.max(pb[2], x + r); pb[3] = Math.max(pb[3], y + r); }
}
function cursor(x, y, r) {
  clearPred();
  px.save(); px.globalCompositeOperation = 'source-over';
  px.beginPath(); px.arc(x, y, r, 0, 7); px.lineWidth = 1.2 / z; px.strokeStyle = '#7d8596'; px.stroke();
  px.restore();
  markPred(x, y, r + 3 / z);
}

scroller.addEventListener('pointerdown', e => {
  if (prefs.view || e.button > 0 || act) return;
  // Kéo vùng đã chọn (bằng bút hay ngón tay đều được)
  if (sel && e.target.closest('.lsel')) { startMove(e); return; }
  if (e.pointerType === 'touch' && (!fingerWrites() || gest.pts.size > 1)) return;
  if (pouch.current().t === 'hand') { startHand(e); return; }
  const el = e.target.closest('.page'); if (!el) return;
  const pg = byEl.get(el); if (!pg) return;
  if (document.activeElement && document.activeElement.tagName === 'TEXTAREA') document.activeElement.blur();
  closePop(); stopMomentum(); clearSel(); hidePaste();
  if (e.pointerType === 'pen') { penActive = true; palmFromPen(); }
  ensureCanvas(pg);
  const tool = pouch.current();
  if (tool.t === 'lasso') { startLasso(e, pg); return; }
  if (tool.t === 'textsel') { startText(e, pg); return; }
  const body = e.target.closest('.nbody');
  if (body && !body.isConnected) return;
  const surf = body ? noteSurface(pg, body) : pageSurface(pg);
  if (!surf || !surf.cx) return;
  const pr = overlayTo(surf);
  const x = (e.clientX - pr.left) / z, y = (e.clientY - pr.top) / z;
  act = { id: e.pointerId, type: e.pointerType, surf, pr, s: { t: tool.t, c: tool.c, w: tool.w, p: [x, y] },
    last: [x, y], mid: [x, y], ax: e.clientX, ay: e.clientY, snap: null, holdT: 0, before: surf.owner.strokes.slice(), changed: false };
  try { scroller.setPointerCapture(e.pointerId); } catch (_) { /* không sao */ }
  live.classList.toggle('hl', tool.t === 'hl');
  const s = act.s, cx = surf.cx;
  if (s.t === 'eraseS') { cursor(x, y, s.w); eraseAt(x, y); return; }
  if (s.t === 'erase') { setup(cx, s); dot(cx, x, y, s.w); act.changed = true; cursor(x, y, s.w / 2); return; }
  setup(lx, s); setup(px, s);
  if (s.t !== 'line') dot(lx, x, y, s.w);
  armHold();
});

scroller.addEventListener('pointermove', e => {
  if (!act || e.pointerId !== act.id) return;
  if (act.mode === 'move') { moveSel(e); return; }
  if (act.mode === 'text') { moveText(e); return; }
  if (act.mode === 'hand') { moveHand(e); return; }
  const list = (e.getCoalescedEvents && e.getCoalescedEvents()) || [];
  const pr = act.pr;
  for (const ev of (list.length ? list : [e])) addPt((ev.clientX - pr.left) / z, (ev.clientY - pr.top) / z);
  const s = act.s, cx = (e.clientX - pr.left) / z, cy = (e.clientY - pr.top) / z;
  if (Math.hypot(e.clientX - act.ax, e.clientY - act.ay) > 4) { act.ax = e.clientX; act.ay = e.clientY; if (!act.snap) armHold(); }
  if (s.t === 'lasso') { drawLasso(s.p); return; }
  if (s.t === 'eraseS') { cursor(cx, cy, s.w); return; }
  if (s.t === 'erase') { cursor(cx, cy, s.w / 2); return; }
  if (s.t === 'line' || act.snap === 'line') { clearCtx(lx); lineSeg(lx, s.p); return; }
  if (act.snap || s.t === 'hl') return;
  // Đuôi nét: nối trung điểm cuối tới đầu bút, cộng các điểm dự đoán
  clearPred();
  px.beginPath(); px.moveTo(act.mid[0], act.mid[1]); px.lineTo(act.last[0], act.last[1]);
  markPred(act.mid[0], act.mid[1], s.w); markPred(act.last[0], act.last[1], s.w);
  if (prefs.predict && canPred) {
    for (const p of e.getPredictedEvents()) {
      const qx = (p.clientX - pr.left) / z, qy = (p.clientY - pr.top) / z;
      px.lineTo(qx, qy); markPred(qx, qy, s.w);
    }
  }
  px.stroke();
});

function lineSeg(c, p) { if (p.length < 4) return; c.beginPath(); c.moveTo(p[0], p[1]); c.lineTo(p[2], p[3]); c.stroke(); }

function addPt(x, y) {
  const a = act, s = a.s;
  if (s.t === 'lasso') { if ((x - a.last[0]) ** 2 + (y - a.last[1]) ** 2 > (1.5 / z) ** 2) { s.p.push(x, y); a.last = [x, y]; } return; }
  if (s.t === 'eraseS') { eraseAt(x, y); return; }
  if ((x - a.last[0]) ** 2 + (y - a.last[1]) ** 2 < (0.35 / z) ** 2) return;
  if (s.t === 'line' || a.snap === 'line') { s.p = [s.p[0], s.p[1], x, y]; a.last = [x, y]; return; }
  if (a.snap) return;
  s.p.push(x, y);
  const [ax, ay] = a.last, mx = (ax + x) / 2, my = (ay + y) / 2, c = s.t === 'erase' ? a.surf.cx : lx;
  c.beginPath(); c.moveTo(a.mid[0], a.mid[1]); c.quadraticCurveTo(ax, ay, mx, my); c.stroke();
  a.mid = [mx, my]; a.last = [x, y];
}

function armHold() {
  if (!act) return;
  clearTimeout(act.holdT);
  if (act.s.t === 'pen' || act.s.t === 'hl') act.holdT = setTimeout(trySnap, 480);
}
function trySnap() {
  if (!act || act.snap) return;
  const sh = recognize(act.s.p); if (!sh) return;
  act.snap = sh.kind; act.s.p = sh.p;
  if (sh.kind === 'line') act.last = [sh.p[2], sh.p[3]];
  clearCtx(lx); clearCtx(px); pb = null;
  drawStroke(lx, { ...act.s, t: 'pen' });
}

function eraseAt(x, y) {
  const a = act, st = a.surf.owner.strokes, r = a.s.w;
  let hit = false;
  for (let k = st.length - 1; k >= 0; k--) {
    if (st[k].t !== 'erase' && hits(st[k], x, y, r)) { st.splice(k, 1); hit = true; }
  }
  if (hit) { a.changed = true; queueRender(a.surf); }
}

function end(e) {
  if (!act || e.pointerId !== act.id) return;
  const a = act; act = null;
  clearTimeout(a.holdT);
  if (a.type === 'pen') { penActive = false; penUp = performance.now(); }
  clearPred(); clearCtx(lx); clearCtx(px); pb = null;
  if (a.mode === 'move') { endMove(a); return; }
  if (a.mode === 'text') { endText(a); return; }
  if (a.mode === 'hand') { if (performance.now() - a.lt < 80) startMomentum(a.vx, a.vy); return; }
  const { surf, s } = a, pg = surf.pg, cx = surf.cx;
  if (s.t === 'lasso') { lx.setLineDash([]); endLasso(surf, s.p); return; }
  if (cx) cx.globalCompositeOperation = 'source-over';
  const entry = { pg, owner: surf.owner, key: 'strokes', before: a.before };
  if (s.t === 'eraseS') { if (a.changed) { pushUndo(entry); markDirty(pg); } return; }
  if (s.t === 'line' && s.p.length < 4) return;
  roundPts(s.p);
  surf.owner.strokes.push(s);
  pushUndo(entry);
  if (s.t === 'erase') surf.render(); else if (cx) drawStroke(cx, s);
  markDirty(pg);
}
scroller.addEventListener('pointerup', end);
scroller.addEventListener('pointercancel', end);

// Ngón tay có viết/chọn không: chế độ Chọn chữ thì luôn có, Con trỏ thì không bao giờ
function fingerWrites() { const t = pouch.current().t; return t === 'textsel' || (prefs.fingerDraw && t !== 'hand'); }

// Con trỏ: bút (hoặc chuột) kéo để cuộn trang, không viết
function startHand(e) {
  closePop(); stopMomentum(); hidePaste();
  if (e.pointerType === 'pen') { penActive = true; palmFromPen(); }
  act = { id: e.pointerId, type: e.pointerType, mode: 'hand', lx: e.clientX, ly: e.clientY, lt: performance.now(), vx: 0, vy: 0 };
  try { scroller.setPointerCapture(e.pointerId); } catch (_) { /* không sao */ }
}
function moveHand(e) {
  const a = act, now = performance.now();
  const dx = e.clientX - a.lx, dy = e.clientY - a.ly, dt = Math.max(1, now - a.lt);
  scroller.scrollLeft -= dx; scroller.scrollTop -= dy;
  a.vx = 0.7 * (dx / dt) + 0.3 * a.vx; a.vy = 0.7 * (dy / dt) + 0.3 * a.vy;
  a.lx = e.clientX; a.ly = e.clientY; a.lt = now;
}

function cancelStroke() {
  if (!act) return;
  const a = act; act = null;
  clearTimeout(a.holdT);
  clearCtx(lx); clearCtx(px); pb = null; lx.setLineDash([]);
  if (a.mode === 'text') { clearSel(); return; }
  if (a.mode === 'hand') return;
  if (a.mode === 'move') { a.surf.render(); if (selEl) { selEl.style.transform = ''; selEl.classList.remove('moving'); } return; }
  if (a.s.t === 'erase' || a.s.t === 'eraseS') { a.surf.owner.strokes = a.before; a.surf.render(); }
}

/* ---------------- khoanh vùng: chọn, di chuyển, xóa, sao chép, dán nét ---------------- */
let sel = null, selEl = null, clip = null, pasteEl = null;

function startLasso(e, pg) {
  const surf = pageSurface(pg), pr = overlayTo(surf);
  const x = (e.clientX - pr.left) / z, y = (e.clientY - pr.top) / z;
  act = { id: e.pointerId, type: e.pointerType, surf, pr, s: { t: 'lasso', p: [x, y] }, last: [x, y], mid: [x, y], ax: e.clientX, ay: e.clientY, snap: 'lasso', holdT: 0 };
  try { scroller.setPointerCapture(e.pointerId); } catch (_) { /* không sao */ }
  live.classList.remove('hl');
}
function drawLasso(p) {
  clearCtx(lx);
  lx.save();
  lx.globalCompositeOperation = 'source-over'; lx.globalAlpha = 1;
  lx.setLineDash([6 / z, 5 / z]); lx.lineWidth = 1.6 / z; lx.strokeStyle = '#2451d6'; lx.fillStyle = 'rgba(36,81,214,.06)';
  lx.beginPath(); lx.moveTo(p[0], p[1]);
  for (let i = 2; i < p.length; i += 2) lx.lineTo(p[i], p[i + 1]);
  lx.closePath(); lx.fill(); lx.stroke();
  lx.restore();
}
function inPoly(x, y, P) {
  let c = false;
  for (let i = 0, n = P.length / 2, j = n - 1; i < n; j = i++) {
    const xi = P[2 * i], yi = P[2 * i + 1], xj = P[2 * j], yj = P[2 * j + 1];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
  }
  return c;
}
// Nét được chọn khi phần lớn (≥ 60%) nằm trong vùng khoanh
function insideFrac(s, P) {
  const p = s.p; let n = 0, k = 0;
  for (let i = 0; i < p.length; i += 2) {
    n++; if (inPoly(p[i], p[i + 1], P)) k++;
    if (i >= 2) { n++; if (inPoly((p[i] + p[i - 2]) / 2, (p[i + 1] + p[i - 1]) / 2, P)) k++; }
  }
  return n ? k / n : 0;
}
function bboxOf(list) {
  const b = [1e9, 1e9, -1e9, -1e9];
  for (const s of list) {
    const r = s.w / 2;
    for (let i = 0; i < s.p.length; i += 2) {
      b[0] = Math.min(b[0], s.p[i] - r); b[1] = Math.min(b[1], s.p[i + 1] - r);
      b[2] = Math.max(b[2], s.p[i] + r); b[3] = Math.max(b[3], s.p[i + 1] + r);
    }
  }
  return b;
}
function endLasso(surf, P) {
  const b = bboxOf([{ p: P, w: 0 }]);
  if (b[2] - b[0] < 8 / z && b[3] - b[1] < 8 / z) {   // chạm nhẹ: hiện nút dán
    if (clip) showPaste(surf, P[0], P[1]);
    return;
  }
  const set = new Set(surf.owner.strokes.filter(s => insideFrac(s, P) >= 0.6));
  if (![...set].some(s => s.t !== 'erase')) { toast('Không có nét nào trong vùng khoanh'); return; }
  sel = { surf, set };
  showSel();
}
function selList() { return sel.surf.owner.strokes.filter(s => sel.set.has(s)); }
function showSel() {
  if (selEl) selEl.remove();
  const b = bboxOf(selList().filter(s => s.t !== 'erase'));
  const n = selList().filter(s => s.t !== 'erase').length;
  selEl = document.createElement('div');
  selEl.className = 'lsel' + (b[1] * z < 64 ? ' below' : '');
  selEl.style.cssText = `--x:${b[0]};--y:${b[1]};--w:${b[2] - b[0]};--h:${b[3] - b[1]}`;
  selEl.innerHTML = `<div class="lbar ui"><span>${n} nét</span><button data-l="copy">Sao chép</button><button data-l="dup">Nhân bản</button><button data-l="del" class="danger">Xóa</button></div>`;
  selEl.querySelector('.lbar').onclick = ev => {
    const k = ev.target.closest('[data-l]')?.dataset.l; if (!k) return;
    if (k === 'copy') copySel();
    else if (k === 'dup') { const c = makeClip(); const cx = (c.b[0] + c.b[2]) / 2 + 24, cy = (c.b[1] + c.b[3]) / 2 + 24; pasteAt(sel.surf, cx, cy, c); }
    else delSel();
  };
  sel.surf.el.appendChild(selEl);
}
function clearSel() { sel = null; if (selEl) { selEl.remove(); selEl = null; } clearText(); }
function makeClip() {
  const list = selList();
  return { strokes: JSON.parse(JSON.stringify(list)), b: bboxOf(list.filter(s => s.t !== 'erase')) };
}
function copySel() {
  if (!sel) return;
  clip = makeClip();
  toast(`Đã sao chép ${clip.strokes.filter(s => s.t !== 'erase').length} nét. Chạm chỗ trống bằng công cụ khoanh để dán`);
}
function delSel() {
  if (!sel) return;
  const { surf, set } = sel, o = surf.owner;
  pushUndo({ pg: surf.pg, owner: o, key: 'strokes', before: o.strokes });
  o.strokes = o.strokes.filter(s => !set.has(s));
  surf.render(); markDirty(surf.pg); clearSel(); toast('Đã xóa nét đã chọn');
}
const shift = (s, dx, dy) => ({ ...s, p: roundPts(s.p.map((v, i) => v + (i % 2 ? dy : dx))) });
function pasteAt(surf, cx, cy, c = clip) {
  if (!c) return;
  const dx = cx - (c.b[0] + c.b[2]) / 2, dy = cy - (c.b[1] + c.b[3]) / 2;
  const add = c.strokes.map(s => shift(s, dx, dy)), o = surf.owner;
  pushUndo({ pg: surf.pg, owner: o, key: 'strokes', before: o.strokes });
  o.strokes = o.strokes.concat(add);
  surf.render(); markDirty(surf.pg);
  sel = { surf, set: new Set(add) }; showSel();
}
function showPaste(surf, x, y) {
  hidePaste();
  pasteEl = document.createElement('div');
  pasteEl.className = 'lpaste ui';
  pasteEl.style.cssText = `--x:${x};--y:${y}`;
  pasteEl.innerHTML = '<button>Dán</button>';
  pasteEl.onclick = () => { hidePaste(); pasteAt(surf, x, y); };
  surf.el.appendChild(pasteEl);
}
function hidePaste() { if (pasteEl) { pasteEl.remove(); pasteEl = null; } }

// Di chuyển: nét đã chọn tạm vẽ trên lớp phủ, trang vẽ lại không có chúng
function startMove(e) {
  const surf = sel.surf;
  if (!surf.cx) return;
  closePop(); stopMomentum(); hidePaste();
  if (e.pointerType === 'pen') { penActive = true; palmFromPen(); }
  const pr = overlayTo(surf), full = surf.owner.strokes;
  act = { id: e.pointerId, type: e.pointerType, mode: 'move', surf, pr, x0: e.clientX, y0: e.clientY, dx: 0, dy: 0, full };
  try { scroller.setPointerCapture(e.pointerId); } catch (_) { /* không sao */ }
  live.classList.remove('hl');
  surf.owner.strokes = full.filter(s => !sel.set.has(s)); surf.render(); surf.owner.strokes = full;
  selEl.classList.add('moving');
  drawMoving(act);
}
function drawMoving(a) {
  clearCtx(lx);
  lx.save(); lx.translate(a.dx, a.dy);
  for (const s of a.full) if (sel.set.has(s)) drawStroke(lx, s);
  lx.restore();
}
function moveSel(e) {
  const a = act;
  a.dx = (e.clientX - a.x0) / z; a.dy = (e.clientY - a.y0) / z;
  selEl.style.transform = `translate(${a.dx * z}px,${a.dy * z}px)`;
  drawMoving(a);
}
function endMove(a) {
  const { surf } = a, o = surf.owner;
  selEl.style.transform = ''; selEl.classList.remove('moving');
  if (Math.abs(a.dx) < 0.5 && Math.abs(a.dy) < 0.5) { surf.render(); return; }
  const moved = new Set();
  o.strokes = a.full.map(s => { if (!sel.set.has(s)) return s; const n = shift(s, a.dx, a.dy); moved.add(n); return n; });
  pushUndo({ pg: surf.pg, owner: o, key: 'strokes', before: a.full });
  surf.render(); markDirty(surf.pg);
  sel.set = moved; showSel();
}
pouch.onSel = () => {
  clearSel(); hidePaste();
  // Chọn công cụ chọn chữ: đọc sẵn chữ của các trang PDF đang hiện để quét bút không phải chờ
  if (pouch.current().t === 'textsel') for (const pg of pages) if (pg.cv && pg.d.bg && pg.d.bg.kind === 'pdf') loadWords(pg);
};

/* ---------------- chọn chữ trên trang PDF ---------------- */
let tsel = null, tselEl = null;

function startText(e, pg) {
  if (!pg.d.bg || pg.d.bg.kind !== 'pdf') { toast('Chỉ chọn được chữ trên trang PDF'); return; }
  const pr = pg.el.getBoundingClientRect();
  const t = act = { id: e.pointerId, type: e.pointerType, mode: 'text', surf: pageSurface(pg), pg, pr, words: null, pts: [], s0: -1, a: -1, b: -1, ended: false };
  try { scroller.setPointerCapture(e.pointerId); } catch (_) { /* không sao */ }
  t.pts.push([(e.clientX - pr.left) / z, (e.clientY - pr.top) / z]);
  loadWords(pg).then(w => {
    t.words = w;
    if (!w.length) { toast('Trang PDF này là ảnh chụp, không có lớp chữ để chọn'); return; }
    for (const [x, y] of t.pts) textAt(t, x, y);
    if (t.ended) endText(t); else drawText(t, false);
  });
}
function textAt(t, x, y) {
  const i = hitWord(t.words, x, y, 6);
  if (i < 0) return;
  if (t.s0 < 0) t.s0 = i;
  t.a = Math.min(t.s0, i); t.b = Math.max(t.s0, i);
}
let tq = 0;
function moveText(e) {
  const t = act, x = (e.clientX - t.pr.left) / z, y = (e.clientY - t.pr.top) / z;
  if (!t.words) { t.pts.push([x, y]); return; }
  textAt(t, x, y);
  if (!tq) tq = requestAnimationFrame(() => { tq = 0; if (act === t) drawText(t, false); });
}
function endText(t) {
  if (!t.words) { t.ended = true; return; }
  if (!t.words.length) return;
  if (t.a < 0) { clearText(); return; }
  tsel = { pg: t.pg, words: t.words, a: t.a, b: t.b, text: rangeText(t.words, t.a, t.b) };
  drawText(t, true);
}
function drawText(t, withBar) {
  if (t.a < 0) return;
  if (!tselEl || tselEl.parentNode !== t.pg.el) { if (tselEl) tselEl.remove(); tselEl = document.createElement('div'); tselEl.className = 'tsel'; t.pg.el.appendChild(tselEl); }
  const rs = lineRects(t.words, t.a, t.b);
  let html = rs.map(r => `<div class="tr" style="--x:${r.x0 - 1};--y:${r.y0};--w:${r.x1 - r.x0 + 2};--h:${r.y1 - r.y0}"></div>`).join('');
  if (withBar) {
    const f = rs[0], l = rs[rs.length - 1];
    const below = f.y0 * z < 70;
    const bx = clamp((Math.min(...rs.map(r => r.x0)) + Math.max(...rs.map(r => r.x1))) / 2, 170 / z, t.pg.W - 170 / z);
    const by = below ? l.y1 : f.y0;
    const n = tsel.text.split(/\s+/).length;
    html += `<div class="tbar2 ui ${below ? 'below' : ''}" style="--x:${bx};--y:${by}">
<button data-t="copy">Sao chép</button><button data-t="hl">Tô sáng</button><button data-t="ai" class="pri">Hỏi AI</button>
<button data-t="gg">Google</button><button data-t="tr">Dịch</button><button data-t="pm">PubMed</button><span>${n} từ</span></div>`;
  }
  tselEl.innerHTML = html;
  const bar = tselEl.querySelector('.tbar2');
  if (bar) {
    // Không để thanh nút tràn ra ngoài mép màn hình
    const vr = scroller.getBoundingClientRect(), br = bar.getBoundingClientRect();
    const dx = br.left < vr.left + 6 ? vr.left + 6 - br.left : br.right > vr.right - 6 ? vr.right - 6 - br.right : 0;
    if (dx) bar.style.marginLeft = dx + 'px';
  }
  if (bar) bar.onclick = ev => { const k = ev.target.closest('[data-t]')?.dataset.t; if (k) textAction(k); };
}
function clearText() { tsel = null; if (tselEl) { tselEl.remove(); tselEl = null; } }

const openURL = u => window.open(u, '_blank', 'noopener');
async function textAction(k) {
  if (!tsel) return;
  const { pg, words, a, b, text } = tsel, q = encodeURIComponent;
  if (k === 'copy') {
    try { await navigator.clipboard.writeText(text); }
    catch (_) {
      const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } catch (__) { /* bỏ qua */ } ta.remove();
    }
    toast('Đã sao chép chữ'); clearSel();
  } else if (k === 'hl') {
    const c = pouch.hlColor();
    const add = lineRects(words, a, b).map(r => {
      const w = (r.y1 - r.y0) * 0.95, yc = (r.y0 + r.y1) / 2;
      const x0 = r.x0 + w * 0.4, x1 = Math.max(x0, r.x1 - w * 0.4);
      return { t: 'hl', c, w: Math.round(w * 10) / 10, p: roundPts([x0, yc, x1, yc]) };
    });
    pushUndo({ pg, owner: pg.d, key: 'strokes', before: pg.d.strokes });
    pg.d.strokes = pg.d.strokes.concat(add);
    renderPage(pg); markDirty(pg); clearSel();
  } else if (k === 'ai') {
    const ctx = rangeText(words, Math.max(0, a - 40), Math.min(words.length - 1, b + 40));
    ai.ask(text, ctx);
  } else if (k === 'gg') openURL('https://www.google.com/search?q=' + q(question(text)));
  else if (k === 'tr') openURL(`https://translate.google.com/?sl=auto&tl=vi&op=translate&text=${q(text.slice(0, 4000))}`);
  else if (k === 'pm') openURL('https://pubmed.ncbi.nlm.nih.gov/?term=' + q(text.slice(0, 300)));
}

/* ---------------- ngón tay: cuộn, phóng to, chạm 2 ngón hoàn tác ---------------- */
const gest = { pts: new Map(), palm: new Set(), mode: null, max: 0, t0: 0, moved: false, panning: false, s0: null };
const PAN_SLOP = 10;   // ngón tay phải trượt quá 10 px mới bắt đầu cuộn: lòng bàn tay đặt xuống không làm trôi giấy

// Bút chạm giấy: mọi ngón đang chạm đều là lòng bàn tay; nếu chúng vừa làm trôi giấy thì kéo giấy về chỗ cũ
function palmFromPen() {
  if (!gest.pts.size) return;
  for (const id of gest.pts.keys()) gest.palm.add(id);
  gest.pts.clear();
  // Tay vẫn đặt trên màn hình lúc bút chạm giấy: đó là lòng bàn tay, trả trang về độ phóng và vị trí lúc tay vừa đặt xuống
  if (gest.s0) {
    if (gest.s0.z !== z) { applyZoom(gest.s0.z); settle(); }
    scroller.scrollLeft = gest.s0.x; scroller.scrollTop = gest.s0.y;
  }
  if (gest.mode === 'pinch') settle();
  gest.mode = null; gest.max = 0; gest.panning = false; gest.pinching = false; gest.s0 = null;
}

scroller.addEventListener('touchstart', e => {
  e.preventDefault();
  if (e.target.closest && e.target.closest('.lsel')) return;   // ngón tay đang kéo vùng đã chọn
  const now = performance.now();
  for (const t of e.changedTouches) {
    if (t.touchType === 'stylus') continue;
    // Chạm khi đang viết hoặc ngay sau khi nhấc bút: coi là lòng bàn tay
    if (penActive || now - penUp < 800) { gest.palm.add(t.identifier); continue; }
    gest.pts.set(t.identifier, { x: t.clientX, y: t.clientY, sx: t.clientX, sy: t.clientY });
  }
  const n = gest.pts.size; if (!n) return;
  if (!gest.max) { gest.t0 = now; gest.moved = false; gest.s0 = { x: scroller.scrollLeft, y: scroller.scrollTop, z }; }
  stopMomentum();
  gest.max = Math.max(gest.max, n);
  if (n >= 2) { if (act && act.type === 'touch') cancelStroke(); if (gest.mode !== 'pinch') gest.pinching = false; startPinch(); }
  else if (!fingerWrites()) startPan(now);
}, { passive: false });

function two() { const [a, b] = [...gest.pts.values()]; return [a, b]; }
function startPan(now) {
  const p = gest.pts.values().next().value;
  Object.assign(gest, { mode: 'pan', lx: p.x, ly: p.y, lt: now, vx: 0, vy: 0, panning: gest.panning && gest.moved });
}
function startPinch() {
  const [a, b] = two(), r = scroller.getBoundingClientRect();
  gest.mode = 'pinch';
  gest.d0 = Math.max(10, Math.hypot(a.x - b.x, a.y - b.y));
  gest.base = { z, sx: scroller.scrollLeft, sy: scroller.scrollTop, cx: (a.x + b.x) / 2 - r.left, cy: (a.y + b.y) / 2 - r.top };
}

scroller.addEventListener('touchmove', e => {
  e.preventDefault();
  let any = false;
  for (const t of e.changedTouches) {
    const p = gest.pts.get(t.identifier); if (!p) continue;
    p.x = t.clientX; p.y = t.clientY; any = true;
    if (Math.hypot(p.x - p.sx, p.y - p.sy) > 10) gest.moved = true;
  }
  if (!any) return;
  if (gest.mode === 'pan' && gest.pts.size === 1) {
    const p = gest.pts.values().next().value, now = performance.now();
    if (!gest.panning) {
      if (Math.hypot(p.x - p.sx, p.y - p.sy) < PAN_SLOP) return;
      gest.panning = true; gest.lx = p.x; gest.ly = p.y; gest.lt = now;
      return;
    }
    const dx = p.x - gest.lx, dy = p.y - gest.ly, dt = Math.max(1, now - gest.lt);
    scroller.scrollLeft -= dx; scroller.scrollTop -= dy;
    gest.vx = 0.7 * (dx / dt) + 0.3 * gest.vx; gest.vy = 0.7 * (dy / dt) + 0.3 * gest.vy;
    gest.lx = p.x; gest.ly = p.y; gest.lt = now;
  } else if (gest.mode === 'pinch' && gest.pts.size >= 2) {
    const [a, b] = two(), r = scroller.getBoundingClientRect();
    const d = Math.hypot(a.x - b.x, a.y - b.y), cx = (a.x + b.x) / 2 - r.left, cy = (a.y + b.y) / 2 - r.top;
    if (!gest.pinching) {
      // Lòng bàn tay xê dịch nhẹ không được tính là chụm: cần đổi khoảng cách >12% hoặc dời tâm >28 px,
      // và gần gấp đôi ngưỡng đó trong 3 giây sau khi vừa viết
      const recent = performance.now() - penUp < 3000;
      if (Math.abs(Math.log(d / gest.d0)) < (recent ? 0.22 : 0.12) && Math.hypot(cx - gest.base.cx, cy - gest.base.cy) < (recent ? 48 : 28)) return;
      gest.pinching = true;
      startPinch();   // lấy mốc mới để không bị giật
      return;
    }
    fit = false;
    zoomAt(clamp(gest.base.z * d / gest.d0, ZMIN, ZMAX), cx, cy, gest.base);
  }
}, { passive: false });

function touchEnd(e) {
  for (const t of e.changedTouches) { gest.pts.delete(t.identifier); gest.palm.delete(t.identifier); }
  const n = gest.pts.size, now = performance.now();
  if (n === 0 && gest.max) {
    if (!gest.moved && e.type === 'touchend' && now - gest.t0 < 320 && gest.max === 2 && !prefs.view) undo();
    if (gest.mode === 'pan' && gest.panning && now - gest.lt < 80) startMomentum(gest.vx, gest.vy);
    if (gest.mode === 'pinch') settle();
    gest.mode = null; gest.max = 0; gest.panning = false; gest.pinching = false; gest.s0 = null;
  } else if (n === 1 && gest.mode === 'pinch') {
    settle();
    if (!fingerWrites()) startPan(now); else gest.mode = null;
  } else if (n >= 2) startPinch();
}
scroller.addEventListener('touchend', touchEnd);
scroller.addEventListener('touchcancel', touchEnd);

let mom = 0;
function startMomentum(vx, vy) {
  if (Math.hypot(vx, vy) < 0.15) return;
  let last = performance.now();
  const step = now => {
    const dt = now - last; last = now;
    scroller.scrollLeft -= vx * dt; scroller.scrollTop -= vy * dt;
    const f = Math.pow(0.95, dt / 16); vx *= f; vy *= f;
    mom = Math.hypot(vx, vy) > 0.02 ? requestAnimationFrame(step) : 0;
  };
  mom = requestAnimationFrame(step);
}
function stopMomentum() { if (mom) cancelAnimationFrame(mom); mom = 0; }

// Máy tính: Ctrl + lăn chuột (hoặc chụm trên touchpad) để phóng to
scroller.addEventListener('wheel', e => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  const r = scroller.getBoundingClientRect(), cx = e.clientX - r.left, cy = e.clientY - r.top;
  fit = false;
  zoomAt(clamp(z * Math.exp(-e.deltaY * 0.01), ZMIN, ZMAX), cx, cy, { z, sx: scroller.scrollLeft, sy: scroller.scrollTop, cx, cy });
  settle();
}, { passive: false });
document.addEventListener('gesturestart', e => e.preventDefault());

/* ---------------- hoàn tác ---------------- */
// Mỗi bước hoàn tác: { pg, owner (trang hoặc giấy note), key ('strokes' | 'items'), before }
function pushUndo(entry) {
  undoS.push(entry);
  if (undoS.length > 300) undoS.shift();
  redoS.length = 0; updUndo();
}
function swap(from, to, msg) {
  const u = from.pop(); if (!u) return;
  clearSel(); hidePaste();
  to.push({ ...u, before: u.owner[u.key] });
  u.owner[u.key] = u.before;
  if (u.owner === u.pg.d && u.key === 'strokes') renderPage(u.pg); else renderItems(u.pg);
  markDirty(u.pg); updUndo(); toast(msg);
}
function undo() { swap(undoS, redoS, 'Hoàn tác'); }
function redo() { swap(redoS, undoS, 'Làm lại'); }
function updUndo() { $('undo').disabled = !undoS.length; $('redo').disabled = !redoS.length; }

/* ---------------- tự động lưu ---------------- */
function setState(t) { $('saveState').textContent = t; }
function markDirty(pg) { dirty.add(pg); setState('Đang lưu…'); clearTimeout(saveT); saveT = setTimeout(flush, 700); }
async function flush() {
  clearTimeout(saveT);
  if (!dirty.size || !nb) return;
  const list = [...dirty]; dirty.clear();
  const now = Date.now();
  for (const p of list) p.d.u = now;
  try {
    await db.putMany('pages', list.map(p => p.d));
    nb.updated = Date.now();
    await db.put('notebooks', nb);
    setState('Đã lưu');
  } catch (err) {
    console.error(err);
    for (const p of list) dirty.add(p);
    setState('Chưa lưu được!');
  }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
window.addEventListener('pagehide', flush);

/* ---------------- trang ---------------- */
function curIndex() {
  const mid = scroller.scrollTop + scroller.clientHeight / 2;
  let i = 0;
  for (let k = 0; k < pages.length; k++) if (pages[k].el.offsetTop <= mid) i = k;
  return i;
}
let piq = 0;
function updPageInfo() { $('pgInfo').textContent = $('vPg').textContent = `${curIndex() + 1} / ${pages.length}`; }
// Chế độ xem: ẩn thanh bút cho rộng chỗ đọc (hợp với điện thoại); bút không viết, ngón tay cuộn và phóng to
function setView(on) {
  prefs.view = on; savePrefs();
  closePop(); clearSel(); hidePaste();
  $('editor').classList.toggle('viewmode', on);
  toast(on ? 'Chế độ xem: bấm biểu tượng bút ở góc trên để viết tiếp' : 'Đã hiện thanh bút');
}
scroller.addEventListener('scroll', () => { if (!piq) piq = requestAnimationFrame(() => { piq = 0; updPageInfo(); }); });

// Chèn các trang (đã có dữ liệu) vào sau trang đang xem
async function insertPages(list) {
  const i = curIndex(), src = pages[i];
  let ref = src ? src.el.nextSibling : null;
  const made = list.map(d => makePage(d));
  pages.splice(i + 1, 0, ...made);
  nb.pages.splice(i + 1, 0, ...list.map(d => d.id));
  for (const pg of made) { pagesEl.insertBefore(pg.el, ref); renderItems(pg); }
  applyZoom(z);
  await db.putMany('pages', list);
  nb.updated = Date.now(); await db.put('notebooks', nb);
  scroller.scrollTo({ top: made[0].el.offsetTop - GAP * z, behavior: 'smooth' });
  updPageInfo();
  return i + 2;
}
async function addPage() {
  const src = pages[curIndex()];
  const paper = src && !src.d.bg ? src.d.paper : nb.paper;
  const n = await insertPages([{ id: uid(), nb: nb.id, u: Date.now(), paper: { ...paper }, strokes: [], items: [] }]);
  toast(`Đã thêm trang ${n}`);
}
async function insertFiles() {
  const files = await pickFiles();
  if (!files.length) return;
  toast('Đang mở file…');
  try {
    const { pages: list, fileIds } = await importFiles(files, nb.id, n => toast(`Đang mở file… ${n} trang`));
    if (!list.length) { toast('Chỉ mở được file PDF hoặc ảnh'); return; }
    nb.files = (nb.files || []).concat(fileIds);
    const n = await insertPages(list);
    toast(`Đã chèn ${list.length} trang từ trang ${n}`);
  } catch (err) {
    console.error(err);
    toast('Không mở được file. Lần đầu mở PDF cần có mạng');
  }
}

/* ---------------- vật thể: giấy note, ô chữ, bảng ---------------- */
// Vị trí giữa màn hình, tính theo toạ độ trang đang xem
function spot(w, h) {
  const pg = pages[curIndex()];
  const pr = pg.el.getBoundingClientRect(), sr = scroller.getBoundingClientRect();
  const x = (sr.left + sr.width / 2 - pr.left) / z - w / 2, y = (sr.top + sr.height / 2 - pr.top) / z - h / 2;
  return { pg, x: clamp(x, 8, Math.max(8, pg.W - w - 8)), y: clamp(y, 8, Math.max(8, pg.H - h - 8)) };
}
function addNote() {
  const { pg, x, y } = spot(240, 220);
  addItem(pg, { id: uid(), type: 'note', x, y, w: 240, h: 220, c: NOTE_COLORS[0], icon: randomIcon(), open: true, strokes: [] });
  toast('Viết vào giấy note; bấm – để thu gọn');
}
function addText() {
  const tool = pouch.current();
  const c = tool.t === 'pen' || tool.t === 'line' ? tool.c : '#1f2430';
  const { pg, x, y } = spot(360, 40);
  addItem(pg, { id: uid(), type: 'text', x, y, w: 360, fs: 18, c, text: '' });
}
async function addTable() {
  const v = await modal({
    title: 'Chèn bảng', ok: 'Chèn bảng',
    body: `<div class="steps"><label class="field"><span>Số hàng</span><input type="number" id="tR" min="1" max="20" value="3" inputmode="numeric"></label>
<label class="field"><span>Số cột</span><input type="number" id="tC" min="1" max="10" value="3" inputmode="numeric"></label></div>`,
    bind: b => () => [clamp(+b.querySelector('#tR').value || 3, 1, 20), clamp(+b.querySelector('#tC').value || 3, 1, 10)],
  });
  if (!v) return;
  const [R, K] = v, cw = Math.min(140, Math.floor((PAGE_W - 120) / K)), rh = 44;
  const { pg, x, y } = spot(cw * K, rh * R);
  addItem(pg, { id: uid(), type: 'table', x, y, c: '#5b6270', cols: Array(K).fill(cw), rows: Array(R).fill(rh) });
  toast('Viết thẳng vào ô. Chạm nút ⠿ để thêm hàng, cột');
}

initItems({
  z: () => z, dpr: () => dpr, pageOf: el => byEl.get(el.closest('.page')),
  markDirty, pushUndo,
});

async function deletePage() {
  if (pages.length < 2) { toast('Sổ cần ít nhất 1 trang'); return; }
  const i = curIndex(), pg = pages[i];
  const ok = await modal({ title: `Xóa trang ${i + 1}?`, body: '<p>Xóa rồi thì không lấy lại được.</p>', ok: 'Xóa trang', danger: true });
  if (!ok) return;
  clearSel(); hidePaste();
  io.unobserve(pg.el); release(pg); pg.el.remove(); byEl.delete(pg.el);
  pages.splice(i, 1); nb.pages.splice(i, 1);
  undoS = undoS.filter(u => u.pg !== pg); redoS = redoS.filter(u => u.pg !== pg); updUndo();
  dirty.delete(pg);
  await tomb([pg.d.id]);
  await db.del('pages', pg.d.id);
  nb.updated = Date.now(); await db.put('notebooks', nb);
  updPageInfo(); toast('Đã xóa trang');
}

/* ---------------- thanh công cụ ---------------- */
$('back').onclick = exit;
$('vBack').onclick = exit;
$('vEdit').onclick = () => setView(false);
$('undo').onclick = undo;
$('redo').onclick = redo;
$('addPage').onclick = e => {
  if (justClosed('add')) return;
  pop(e.currentTarget, `<div class="menu"><button data-m="blank">Trang giấy trắng</button><button data-m="file">Chèn PDF hoặc ảnh…</button></div>`, el => {
    el.onclick = ev => {
      const m = ev.target.closest('[data-m]')?.dataset.m; if (!m) return;
      closePop();
      if (m === 'blank') addPage(); else insertFiles();
    };
  }, 'add');
};
$('noteBtn').onclick = addNote;
$('textBtn').onclick = addText;
$('tableBtn').onclick = addTable;

$('paperBtn').onclick = e => {
  if (justClosed('paper')) return;
  const pg = pages[curIndex()]; if (!pg) return;
  const p = { ...pg.d.paper };
  pop(e.currentTarget, `<div style="width:min(330px,calc(100vw - 48px))">${paperHTML(p)}
<div class="prow"><button class="btn" data-all>Áp dụng cho cả sổ</button><button class="btn pri" data-ok>Xong</button></div></div>`, el => {
    bindPaper(el, p, () => { pg.d.paper = { ...p }; nb.paper = { ...p }; paperStyle(pg.el, p, z); markDirty(pg); });
    el.querySelector('[data-ok]').onclick = closePop;
    el.querySelector('[data-all]').onclick = () => {
      for (const q of pages) { q.d.paper = { ...p }; paperStyle(q.el, p, z); markDirty(q); }
      nb.paper = { ...p }; closePop(); toast('Đã áp dụng cho mọi trang');
    };
  }, 'paper');
};

$('moreBtn').onclick = e => {
  if (justClosed('more')) return;
  const on = v => v ? 'Bật' : 'Tắt';
  pop(e.currentTarget, `<div class="menu">
<button data-m="view">Chế độ xem <small>ẩn thanh bút</small></button>
<button data-m="ai">Hỏi AI <small>cửa sổ nổi</small></button><hr>
<button data-m="fit">Vừa khít chiều ngang</button>
<button data-m="zin">Phóng to <small>${Math.round(z * 100)}%</small></button>
<button data-m="zout">Thu nhỏ</button><hr>
<button data-m="finger">Ngón tay cũng viết được <small>${on(prefs.fingerDraw)}</small></button>
<button data-m="pred" ${canPred ? '' : 'disabled'}>Dự đoán nét (bù độ trễ) <small>${canPred ? on(prefs.predict) : 'Không hỗ trợ'}</small></button><hr>
<button data-m="xpage">Xuất trang này ra PDF</button>
<button data-m="xall">Xuất cả sổ ra PDF <small>${pages.length} trang</small></button><hr>
<button data-m="rename">Đổi tên sổ</button>
<button class="danger" data-m="delpage">Xóa trang này</button></div>`, el => {
    el.onclick = ev => {
      const m = ev.target.closest('[data-m]')?.dataset.m; if (!m) return;
      closePop();
      if (m === 'view') setView(true);
      else if (m === 'ai') ai.open();
      else if (m === 'fit') { fit = true; zoomTo(fitZoom()); }
      else if (m === 'zin') { fit = false; zoomTo(clamp(z * 1.25, ZMIN, ZMAX)); }
      else if (m === 'zout') { fit = false; zoomTo(clamp(z / 1.25, ZMIN, ZMAX)); }
      else if (m === 'finger') { prefs.fingerDraw = !prefs.fingerDraw; savePrefs(); toast(prefs.fingerDraw ? 'Ngón tay viết được; cuộn bằng 2 ngón' : 'Chỉ bút mới viết; ngón tay để cuộn'); }
      else if (m === 'pred') { prefs.predict = !prefs.predict; savePrefs(); }
      else if (m === 'rename') renameNb();
      else if (m === 'delpage') deletePage();
      else if (m === 'xpage') doExport([pages[curIndex()]], `${nb.name} - trang ${curIndex() + 1}`);
      else if (m === 'xall') doExport(pages, nb.name);
    };
  }, 'more');
};

let exporting = false;
async function doExport(list, name) {
  if (exporting || !list.length) return;
  exporting = true;
  await flush();
  toast('Đang tạo PDF…');
  try {
    const file = await exportPDF(list.map(p => p.d), name, i => toast(`Đang tạo PDF… ${i} / ${list.length} trang`));
    // Chia sẻ cần một lần bấm mới của người dùng
    const ok = await modal({ title: 'PDF đã sẵn sàng', ok: 'Chia sẻ / Lưu', body: `<p><b>${esc(file.name)}</b><br>${list.length} trang · ${(file.size / 1048576).toFixed(1)} MB</p><p>Chọn <b>Lưu vào Tệp</b> để giữ trên máy, hoặc gửi qua ứng dụng khác.</p>` });
    if (ok) await shareFile(file);
  } catch (err) {
    console.error(err);
    toast('Không tạo được PDF. Lần đầu cần có mạng');
  } finally { exporting = false; }
}

async function renameNb() {
  const v = await modal({ title: 'Đổi tên sổ', ok: 'Lưu', body: `<label class="field"><span>Tên</span><input type="text" id="fName" value="${esc(nb.name)}" maxlength="80"></label>`, bind: b => () => b.querySelector('#fName').value.trim() });
  if (!v) return;
  nb.name = v; $('nbTitle').textContent = v;
  nb.updated = Date.now(); await db.put('notebooks', nb);
}

function savePrefs() { db.put('settings', prefs).catch(() => {}); }
export async function loadPrefs() {
  try { const p = await db.get('settings', 'prefs'); if (p) Object.assign(prefs, p); } catch (_) { /* mặc định */ }
}

document.addEventListener('keydown', e => {
  if ($('editor').hidden || !$('modal').hidden || e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
  else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
  else if (mod && e.key.toLowerCase() === 'c' && sel) { e.preventDefault(); copySel(); }
  else if (mod && e.key.toLowerCase() === 'v' && clip) {
    e.preventDefault();
    const { pg, x, y } = spot(0, 0); clearSel(); hidePaste();
    pasteAt(pageSurface(pg), x, y);
  }
  else if ((e.key === 'Delete' || e.key === 'Backspace') && sel) { e.preventDefault(); delSel(); }
  else if (e.key === 'Escape' && sel) clearSel();
});
