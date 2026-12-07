// Mẫu giấy: kẻ dòng có lề, kẻ ô, chấm, trơn; khoảng cách dòng và lề tính bằng mm
import { MM } from './ink.js';

export const TPL = [['ruled', 'Kẻ dòng'], ['grid', 'Kẻ ô'], ['dots', 'Chấm'], ['plain', 'Trơn']];
export const DEFAULT_PAPER = { tpl: 'ruled', gap: 8, mar: 20 };

export function paperStyle(el, p, z) {
  el.classList.remove('ruled', 'grid', 'dots');
  if (p.tpl !== 'plain') el.classList.add(p.tpl);
  el.style.setProperty('--g', (p.gap * MM * z).toFixed(2) + 'px');
  el.style.setProperty('--m', p.tpl === 'ruled' && p.mar > 0 ? (p.mar * MM * z).toFixed(2) + 'px' : '-10px');
  el.style.setProperty('--top', (24 * MM * z).toFixed(2) + 'px');
  el.style.setProperty('--dot', Math.max(0.7, 1.1 * z).toFixed(2) + 'px');
}

export function paperHTML(p) {
  return `<h4>Mẫu giấy</h4>
<div class="seg" data-tpl>${TPL.map(([k, n]) => `<button type="button" data-k="${k}" aria-pressed="${p.tpl === k}">${n}</button>`).join('')}</div>
<div data-gapw><h4>Khoảng cách dòng</h4><div class="slrow"><input type="range" data-gap min="5" max="14" step="0.5" value="${p.gap}" aria-label="Khoảng cách dòng"><output data-gapv></output></div></div>
<div data-marw><h4>Lề trái</h4><div class="slrow"><input type="range" data-mar min="0" max="40" step="1" value="${p.mar}" aria-label="Lề trái"><output data-marv></output></div></div>`;
}

export function bindPaper(root, p, onChange) {
  const q = s => root.querySelector(s);
  const sync = () => {
    q('[data-gapv]').textContent = String(p.gap).replace('.', ',') + ' mm';
    q('[data-marv]').textContent = p.mar + ' mm';
    q('[data-gapw]').style.display = p.tpl === 'plain' ? 'none' : '';
    q('[data-marw]').style.display = p.tpl === 'ruled' ? '' : 'none';
    for (const b of root.querySelectorAll('[data-tpl] button')) b.setAttribute('aria-pressed', b.dataset.k === p.tpl);
  };
  const fire = () => { sync(); if (onChange) onChange(p); };
  q('[data-tpl]').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { p.tpl = b.dataset.k; fire(); } });
  q('[data-gap]').addEventListener('input', e => { p.gap = +e.target.value; fire(); });
  q('[data-mar]').addEventListener('input', e => { p.mar = +e.target.value; fire(); });
  sync();
}
