// Xuất trang / cả sổ ra PDF: vẽ mỗi trang (giấy, nền PDF/ảnh, nét, giấy note, ô chữ, bảng) thành ảnh rồi ghép thành PDF
import { PAGE_W, PAGE_H, MM, drawStroke } from './ink.js';
import { getDoc, fileURL } from './files.js';
import { ICONS, NOTE_HEAD } from './items.js';

const PDFLIB = 'https://cdnjs.cloudflare.com/ajax/libs/pdf-lib/1.17.1/pdf-lib.min.js';
const SCALE = 2;   // 2 điểm ảnh mỗi đơn vị trang ≈ 190 dpi

let libP = null;
function pdfLib() {
  if (window.PDFLib) return Promise.resolve(window.PDFLib);
  if (!libP) {
    libP = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = PDFLIB; s.async = true;
      s.onload = () => res(window.PDFLib);
      s.onerror = () => { libP = null; rej(new Error('Không tải được thư viện PDF')); };
      document.head.appendChild(s);
    });
  }
  return libP;
}

const loadImg = src => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = src; });
const iconImg = k => loadImg('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="96" height="96" stroke="#1f2430" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round">${ICONS[k] || ICONS.heart}</svg>`));

function drawPaper(g, p, W, H) {
  const gap = p.gap * MM;
  g.save();
  if (p.tpl === 'ruled') {
    g.strokeStyle = '#c6d4e9'; g.lineWidth = 1;
    for (let y = 24 * MM + gap - 0.5; y < H; y += gap) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
    if (p.mar > 0) { g.strokeStyle = '#f0a3aa'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(p.mar * MM - 0.75, 0); g.lineTo(p.mar * MM - 0.75, H); g.stroke(); }
  } else if (p.tpl === 'grid') {
    g.strokeStyle = '#dbe3ed'; g.lineWidth = 1;
    for (let x = gap - 0.5; x < W; x += gap) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); }
    for (let y = gap - 0.5; y < H; y += gap) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
  } else if (p.tpl === 'dots') {
    g.fillStyle = '#a7b1be';
    for (let y = gap / 2; y < H; y += gap) for (let x = gap / 2; x < W; x += gap) { g.beginPath(); g.arc(x, y, 1.2, 0, 7); g.fill(); }
  }
  g.restore();
}

function wrap(g, text, maxW) {
  const out = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const word of para.split(/(\s+)/)) {
      const t = line + word;
      if (g.measureText(t).width > maxW && line.trim()) { out.push(line.trimEnd()); line = word.trimStart(); }
      else line = t;
    }
    out.push(line);
  }
  return out;
}

async function drawItems(g, items) {
  for (const it of items || []) {
    if (it.type === 'note') {
      if (!it.open) {
        g.save(); g.fillStyle = it.c; g.shadowColor = 'rgba(0,0,0,.25)'; g.shadowBlur = 6; g.shadowOffsetY = 2;
        g.beginPath(); g.arc(it.x + 22, it.y + 22, 22, 0, 7); g.fill(); g.restore();
        try { g.drawImage(await iconImg(it.icon), it.x + 7, it.y + 7, 30, 30); } catch (_) { /* bỏ qua biểu tượng */ }
        continue;
      }
      g.save();
      g.fillStyle = it.c; g.shadowColor = 'rgba(0,0,0,.22)'; g.shadowBlur = 10; g.shadowOffsetY = 4;
      g.beginPath(); g.roundRect(it.x, it.y, it.w, it.h, 6); g.fill();
      g.shadowColor = 'transparent';
      g.fillStyle = 'rgba(0,0,0,.05)'; g.fillRect(it.x, it.y, it.w, NOTE_HEAD);
      g.beginPath(); g.rect(it.x, it.y + NOTE_HEAD, it.w, it.h - NOTE_HEAD); g.clip();
      g.translate(it.x, it.y + NOTE_HEAD);
      for (const s of it.strokes || []) if (s.t !== 'erase') drawStroke(g, s);
      g.restore();
    } else if (it.type === 'text' && it.text) {
      g.save();
      g.font = `${it.fs}px "Be Vietnam Pro", system-ui, sans-serif`; g.fillStyle = it.c; g.textBaseline = 'top';
      wrap(g, it.text, it.w - 12).forEach((ln, i) => g.fillText(ln, it.x + 6, it.y + 4 + it.fs * 0.2 + i * it.fs * 1.4));
      g.restore();
    } else if (it.type === 'table') {
      g.save(); g.strokeStyle = it.c; g.lineWidth = 1.5;
      const tw = it.cols.reduce((a, b) => a + b, 0), th = it.rows.reduce((a, b) => a + b, 0);
      let x = it.x; for (let i = 0; i <= it.cols.length; i++) { g.beginPath(); g.moveTo(x, it.y); g.lineTo(x, it.y + th); g.stroke(); x += it.cols[i] || 0; }
      let y = it.y; for (let i = 0; i <= it.rows.length; i++) { g.beginPath(); g.moveTo(it.x, y); g.lineTo(it.x + tw, y); g.stroke(); y += it.rows[i] || 0; }
      g.restore();
    }
  }
}

// Vẽ một trang thành canvas
export async function renderPageCanvas(d) {
  const W = d.w || PAGE_W, H = d.h || PAGE_H;
  const cv = document.createElement('canvas');
  cv.width = Math.round(W * SCALE); cv.height = Math.round(H * SCALE);
  const g = cv.getContext('2d');
  g.fillStyle = d.bg ? '#ffffff' : '#fffefb'; g.fillRect(0, 0, cv.width, cv.height);
  if (d.bg && d.bg.kind === 'pdf') {
    const page = await (await getDoc(d.bg.file)).getPage(d.bg.page);
    const base = page.getViewport({ scale: 1 });
    await page.render({ canvasContext: g, viewport: page.getViewport({ scale: cv.width / base.width }) }).promise;
  } else if (d.bg && d.bg.kind === 'img') {
    const u = await fileURL(d.bg.file);
    if (u) g.drawImage(await loadImg(u), 0, 0, cv.width, cv.height);
  }
  g.setTransform(SCALE, 0, 0, SCALE, 0, 0);
  if (!d.bg) drawPaper(g, d.paper, W, H);
  // Nét bút vẽ trên lớp riêng rồi trộn kiểu nhân màu, giống trên màn hình (highlight không che chữ)
  const ink = document.createElement('canvas');
  ink.width = cv.width; ink.height = cv.height;
  const ig = ink.getContext('2d');
  ig.setTransform(SCALE, 0, 0, SCALE, 0, 0);
  for (const s of d.strokes) drawStroke(ig, s);
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = 'multiply';
  g.drawImage(ink, 0, 0);
  g.globalCompositeOperation = 'source-over';
  ink.width = ink.height = 0;
  g.setTransform(SCALE, 0, 0, SCALE, 0, 0);
  await drawItems(g, d.items);
  return cv;
}

// Ghép các trang thành file PDF; onProgress(trang đã xong)
export async function exportPDF(pagesData, name, onProgress) {
  const { PDFDocument } = await pdfLib();
  try { await document.fonts.load('16px "Be Vietnam Pro"'); } catch (_) { /* dùng phông dự phòng */ }
  const doc = await PDFDocument.create();
  doc.setTitle(name); doc.setCreator('Sổ tay');
  let i = 0;
  for (const d of pagesData) {
    const cv = await renderPageCanvas(d);
    const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.9));
    const img = await doc.embedJpg(new Uint8Array(await blob.arrayBuffer()));
    const w = (d.w || PAGE_W) * 0.75, h = (d.h || PAGE_H) * 0.75;   // 96 dpi → điểm PDF
    doc.addPage([w, h]).drawImage(img, { x: 0, y: 0, width: w, height: h });
    cv.width = cv.height = 0;
    if (onProgress) onProgress(++i);
  }
  const bytes = await doc.save();
  return new File([bytes], `${name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'So tay'}.pdf`, { type: 'application/pdf' });
}

// Chia sẻ / lưu file (gọi khi người dùng vừa bấm)
export async function shareFile(file) {
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: file.name }); return true; }
    catch (e) { if (e.name === 'AbortError') return false; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = file.name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return true;
}
