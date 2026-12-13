// Túi bút: các bút hay dùng, tự thêm, sửa, xóa; hai loại tẩy
import { $, uid, pop, closePop, toast, justClosed, esc } from './util.js';
import { db } from './db.js';

export const BOLD = ['#1f2430', '#5b6270', '#2451d6', '#0b84c6', '#0f8a5f', '#5a9a1e', '#7a3fe0', '#c2389a', '#d6283f', '#e0700f', '#b4561a', '#c9a100'];
export const PASTEL = ['#ffe45c', '#fff1a1', '#ffc485', '#ffaed0', '#f7c3c3', '#d6bfff', '#c4ccfa', '#a3d2ff', '#b2eeec', '#93edb0', '#cfe8a9', '#e3d6c4'];
const TYPES = [['pen', 'Bút'], ['hl', 'Highlight'], ['line', 'Nét thẳng']];
const RANGE = { pen: [0.8, 8, 0.2], line: [0.8, 8, 0.2], hl: [6, 36, 1] };
const ER = { eraseS: [6, 14, 28], erase: [8, 20, 40] };
const ICON = {
  pen: '<path d="M16 4.5 19.5 8 9 18.5l-4.5 1 1-4.5z"/><path d="m14 6.5 3.5 3.5"/>',
  hl: '<path d="m9.5 14.5-3 3H4l2.5-3.5"/><path d="m8.5 12.5 3 3L19 8l-3-3z"/>',
  line: '<path d="M5 19 19 5"/><circle cx="5" cy="19" r="1.5"/><circle cx="19" cy="5" r="1.5"/>',
  eraseS: '<path d="m7.5 20-4-4L14 5.5l6 6L11.5 20z"/><path d="M11.5 20H20"/><path d="m9.5 10 6 6"/>',
  erase: '<path d="m7.5 20-4-4L14 5.5l6 6L11.5 20z"/><path d="M11.5 20H20"/><circle cx="8.5" cy="15.5" r="1.3" fill="currentColor"/>',
  text: '<path d="M4.5 7V5h10v2M9.5 5v13M7.5 18h4"/><path d="M17.5 9v11M15.8 9h3.4M15.8 20h3.4"/>',
  hand: '<path d="M6 3.5v15.2l4-3.9 2.6 5.7 2.6-1.2-2.6-5.6h5.6z"/>',
  lasso: '<path d="M12 4.5c4.4 0 8 2.1 8 4.8s-3.6 4.8-8 4.8-8-2.1-8-4.8 3.6-4.8 8-4.8z" stroke-dasharray="2.6 2.4"/><path d="M7.5 13.3c-1.2 1.6-.6 3.6 1.2 4.2 1.4.5 1.6 2 .8 3"/>',
};
const DEF = () => ({
  id: 'pouch',
  pens: [
    { id: uid(), t: 'pen', c: '#1f2430', w: 2.2 },
    { id: uid(), t: 'pen', c: '#2451d6', w: 2.2 },
    { id: uid(), t: 'pen', c: '#d6283f', w: 2.2 },
    { id: uid(), t: 'hl', c: '#ffe45c', w: 16 },
    { id: uid(), t: 'hl', c: '#ffaed0', w: 16 },
    { id: uid(), t: 'line', c: '#1f2430', w: 2 },
  ],
  sel: null, er: { eraseS: 1, erase: 1 }, tipShown: false,
});

let st = null;
const save = () => db.put('settings', st).catch(() => {});

export const pouch = {
  async init() {
    let s = null;
    try { s = await db.get('settings', 'pouch'); } catch (e) { /* dùng mặc định */ }
    st = s && s.pens && s.pens.length ? s : DEF();
    if (!st.sel) st.sel = st.pens[0].id;
    $('pens').addEventListener('click', onPens);
    $('erasers').addEventListener('click', onErasers);
    render();
  },
  onSel: null,   // gọi khi đổi công cụ
  // Màu highlight đầu tiên trong túi bút (dùng khi tô sáng chữ đã chọn)
  hlColor() { const p = st.pens.find(x => x.t === 'hl'); return p ? p.c : '#ffe45c'; },
  current() {
    if (st.sel === 'hand') return { t: 'hand', c: '#000', w: 1 };
    if (st.sel === 'lasso') return { t: 'lasso', c: '#2451d6', w: 1 };
    if (st.sel === 'text') return { t: 'textsel', c: '#2451d6', w: 1 };
    if (st.sel === 'eraseS' || st.sel === 'erase') return { t: st.sel, c: '#000', w: ER[st.sel][st.er[st.sel]] };
    const p = st.pens.find(x => x.id === st.sel) || st.pens[0];
    return { t: p.t, c: p.c, w: p.w };
  },
  tip() {
    if (st.tipShown) return;
    st.tipShown = true; save();
    setTimeout(() => toast('Chạm lần nữa vào bút đang chọn để đổi màu, cỡ, loại bút'), 600);
  },
};

function penBtn(p) {
  const h = p.t === 'hl' ? Math.max(5, Math.min(9, p.w / 3)) : Math.max(2, Math.min(6, p.w * 0.9));
  const label = `${TYPES.find(t => t[0] === p.t)[1]} màu ${p.c}`;
  return `<button class="t pen ${p.t === 'hl' ? 'hlp' : ''}" data-pen="${p.id}" aria-pressed="${st.sel === p.id}" aria-label="${esc(label)}" title="${esc(label)}" style="--pc:${p.c}">
<svg viewBox="0 0 24 24">${ICON[p.t]}</svg><span class="u" style="height:${h.toFixed(1)}px"></span></button>`;
}

function render() {
  $('pens').innerHTML = st.pens.map(penBtn).join('') +
    (st.pens.length < 10 ? '<button class="t" data-add aria-label="Thêm bút" title="Thêm bút vào túi"><svg class="i" viewBox="0 0 24 24"><path d="M12 6v12M6 12h12"/></svg></button>' : '');
  $('erasers').innerHTML = [['hand', 'Con trỏ: chỉ cuộn, không viết'], ['eraseS', 'Tẩy cả nét'], ['erase', 'Tẩy từng phần'], ['lasso', 'Khoanh vùng chọn nét'], ['text', 'Chọn chữ trên PDF']].map(([k, n]) =>
    `<button class="t pen" data-er="${k}" aria-pressed="${st.sel === k}" aria-label="${n}" title="${n}"><svg viewBox="0 0 24 24">${ICON[k]}</svg></button>`).join('');
}

function onPens(e) {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.add !== undefined) {
    const p = { id: uid(), t: 'pen', c: BOLD[(st.pens.length + 3) % BOLD.length], w: 2.2 };
    st.pens.push(p); st.sel = p.id; save(); render();
    editPen($('pens').querySelector(`[data-pen="${p.id}"]`), p.id);
    return;
  }
  const id = b.dataset.pen;
  if (st.sel === id) { if (!justClosed('pen:' + id)) editPen(b, id); return; }
  st.sel = id; save(); render(); pouch.tip();
  if (pouch.onSel) pouch.onSel();
}

function onErasers(e) {
  const b = e.target.closest('button'); if (!b) return;
  const k = b.dataset.er;
  if (st.sel === k) {
    if (k === 'lasso') toast('Khoanh quanh các nét để chọn; chạm chỗ trống để dán');
    else if (k === 'text') toast('Quét bút hoặc ngón tay qua chữ trên trang PDF để chọn; cuộn bằng 2 ngón');
    else if (k === 'hand') toast('Bút và ngón tay chỉ để cuộn, không viết');
    else if (!justClosed('er')) editEraser(b);
    return;
  }
  st.sel = k; save(); render();
  if (k === 'lasso') toast('Khoanh quanh các nét để chọn');
  if (k === 'text') toast('Quét bút hoặc ngón tay qua chữ trên trang PDF để chọn; cuộn bằng 2 ngón');
  if (k === 'hand') toast('Con trỏ: bút và ngón tay chỉ để cuộn');
  if (pouch.onSel) pouch.onSel();
}

function editPen(anchor, id) {
  const p = st.pens.find(x => x.id === id); if (!p) return;
  // Phần thân (màu, độ dày) được vẽ lại riêng; nút loại bút không bị thay, nên bảng không bị đóng
  const body = () => {
    const [lo, hi, step] = RANGE[p.t];
    return `<h4>${p.t === 'hl' ? 'Màu pastel' : 'Màu nổi bật'}</h4><div class="sws" data-cs>${(p.t === 'hl' ? PASTEL : BOLD).map(c => `<button type="button" class="sw" data-c="${c}" style="--c:${c}" aria-label="Màu ${c}" aria-pressed="${c === p.c}"></button>`).join('')}</div>
<h4>${p.t === 'hl' ? 'Màu nổi bật' : 'Màu pastel'}</h4><div class="sws" data-cs>${(p.t === 'hl' ? BOLD : PASTEL).map(c => `<button type="button" class="sw" data-c="${c}" style="--c:${c}" aria-label="Màu ${c}" aria-pressed="${c === p.c}"></button>`).join('')}</div>
<h4>Độ dày nét</h4><div class="slrow"><input type="range" data-w min="${lo}" max="${hi}" step="${step}" value="${p.w}" aria-label="Độ dày nét"><output data-wv></output></div>
<svg class="prev" data-prev viewBox="0 0 260 44" preserveAspectRatio="none"></svg>`;
  };
  const html = () => `<h4>Loại bút</h4><div class="seg" data-ty>${TYPES.map(([k, n]) => `<button type="button" data-k="${k}" aria-pressed="${p.t === k}">${n}</button>`).join('')}</div>
<div data-body>${body()}</div>
<div class="prow">${st.pens.length > 1 ? '<button class="btn" data-del>Bỏ bút này</button>' : ''}<button class="btn pri" data-ok>Xong</button></div>`;
  const bind = el => {
    const sync = () => {
      el.querySelector('[data-wv]').textContent = (p.t === 'hl' ? p.w.toFixed(0) : p.w.toFixed(1)).replace('.', ',');
      const op = p.t === 'hl' ? 'opacity:.45' : '';
      el.querySelector('[data-prev]').innerHTML = p.t === 'line'
        ? `<line x1="16" y1="30" x2="244" y2="14" stroke="${p.c}" stroke-width="${p.w}" stroke-linecap="round"/>`
        : `<path d="M16 28c30-22 52 8 80-6s50-14 76 2 50 2 72-8" fill="none" stroke="${p.c}" stroke-width="${p.w}" stroke-linecap="round" style="${op}"/>`;
      const btn = $('pens').querySelector(`[data-pen="${p.id}"]`);
      if (btn) btn.outerHTML = penBtn(p);
    };
    el.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.k) {
        const was = p.t; p.t = b.dataset.k;
        if (was === 'hl' && p.t !== 'hl') { p.w = 2.2; if (PASTEL.includes(p.c)) p.c = BOLD[0]; }
        if (was !== 'hl' && p.t === 'hl') { p.w = 16; if (BOLD.includes(p.c)) p.c = PASTEL[0]; }
        for (const x of el.querySelectorAll('[data-ty] button')) x.setAttribute('aria-pressed', x.dataset.k === p.t);
        el.querySelector('[data-body]').innerHTML = body(); save(); sync(); return;
      }
      if (b.dataset.c) {
        p.c = b.dataset.c;
        for (const x of el.querySelectorAll('.sw')) x.setAttribute('aria-pressed', x.dataset.c === p.c);
        save(); sync(); return;
      }
      if (b.dataset.del !== undefined) {
        st.pens = st.pens.filter(x => x !== p); st.sel = st.pens[0].id; save(); closePop(); render(); return;
      }
      if (b.dataset.ok !== undefined) closePop();
    });
    el.addEventListener('input', e => { if (e.target.dataset.w !== undefined) { p.w = +e.target.value; save(); sync(); } });
    sync();
  };
  pop(anchor, html(), bind, 'pen:' + id);
}

function editEraser(anchor) {
  const k = st.sel;
  pop(anchor, `<h4>Loại tẩy</h4><div class="seg" data-ek>
<button type="button" data-k="eraseS" aria-pressed="${k === 'eraseS'}">Tẩy cả nét</button>
<button type="button" data-k="erase" aria-pressed="${k === 'erase'}">Tẩy từng phần</button></div>
<h4>Cỡ tẩy</h4><div class="seg" data-es>${ER[k].map((v, i) => `<button type="button" data-i="${i}" aria-pressed="${st.er[k] === i}">${['Nhỏ', 'Vừa', 'Lớn'][i]}</button>`).join('')}</div>`, el => {
    el.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.k) { st.sel = b.dataset.k; save(); render(); closePop(); editEraser($('erasers').querySelector(`[data-er="${st.sel}"]`)); }
      else if (b.dataset.i) { st.er[st.sel] = +b.dataset.i; save(); closePop(); }
    });
  }, 'er');
}
