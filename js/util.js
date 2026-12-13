// Tiện ích chung: chọn phần tử, mã định danh, thông báo, hộp thoại, bảng bật lên
export const $ = id => document.getElementById(id);
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
export const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

let tt = 0;
export function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(tt);
  tt = setTimeout(() => t.classList.remove('on'), 1700);
}

export function fmtDate(ts) {
  const d = new Date(ts), p = n => String(n).padStart(2, '0');
  const today = new Date();
  const same = d.toDateString() === today.toDateString();
  return same ? `hôm nay ${p(d.getHours())}:${p(d.getMinutes())}` : `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
}

// Hộp thoại: bind(box) trả về hàm lấy giá trị khi bấm nút chính
export function modal({ title, body = '', ok = 'Xong', cancel = 'Hủy', danger = false, bind }) {
  return new Promise(res => {
    const m = $('modal');
    m.innerHTML = `<div class="mbox" role="dialog" aria-modal="true" aria-label="${esc(title)}"><h2>${esc(title)}</h2><div class="mbody">${body}</div><div class="mact">${cancel ? `<button class="btn" data-a="0">${esc(cancel)}</button>` : ''}<button class="btn ${danger ? 'danger' : 'pri'}" data-a="1">${esc(ok)}</button></div></div>`;
    m.hidden = false;
    const box = m.querySelector('.mbox');
    const getv = bind ? bind(box) : null;
    const close = v => { m.hidden = true; m.innerHTML = ''; m.onclick = null; document.removeEventListener('keydown', key); res(v); };
    const done = () => close(getv ? getv() : true);
    const key = e => {
      if (e.key === 'Escape') close(null);
      else if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); done(); }
    };
    m.onclick = e => {
      if (e.target === m) return close(null);
      const b = e.target.closest('[data-a]');
      if (b) b.dataset.a === '1' ? done() : close(null);
    };
    document.addEventListener('keydown', key);
    const f = box.querySelector('input[type=text]');
    if (f) setTimeout(() => { f.focus(); f.select(); }, 60);
  });
}

// Bảng bật lên gắn với một nút; key dùng để bấm lại nút thì đóng chứ không mở lại
let closer = null, openKey = null;
export const lastClosed = { key: null, t: 0 };
export function pop(anchor, html, bind, key = null) {
  closePop();
  const p = $('pop');
  // Mỗi lần mở là một khung con mới: bộ nghe sự kiện của lần mở trước không còn sót lại
  p.innerHTML = '';
  const box = document.createElement('div');
  box.innerHTML = html;
  p.appendChild(box);
  p.hidden = false;
  place(p, anchor);
  if (bind) bind(box);
  // Chỉ đóng khi chạm thật sự nằm ngoài khung (tính theo toạ độ, không theo phần tử đích)
  const out = e => {
    if (p.contains(e.target)) return;
    const r = p.getBoundingClientRect();
    if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) return;
    closePop();
  };
  setTimeout(() => document.addEventListener('pointerdown', out, true), 0);
  openKey = key;
  closer = () => {
    document.removeEventListener('pointerdown', out, true);
    p.hidden = true; p.innerHTML = '';
    lastClosed.key = openKey; lastClosed.t = performance.now();
    closer = null; openKey = null;
  };
  return p;
}
function place(p, anchor) {
  const r = anchor.getBoundingClientRect();
  const w = p.offsetWidth, h = p.offsetHeight;
  const x = clamp(r.left + r.width / 2 - w / 2, 8, innerWidth - w - 8);
  let y = r.bottom + 8;
  if (y + h > innerHeight - 8) y = Math.max(8, r.top - h - 8);
  p.style.left = x + 'px';
  p.style.top = y + 'px';
}
export function closePop() { if (closer) closer(); }
export const justClosed = key => key && lastClosed.key === key && performance.now() - lastClosed.t < 450;
