// Chữ trên trang PDF: lấy vị trí từng từ (toạ độ trang), tìm từ dưới đầu bút, ghép đoạn chữ đã chọn
import { pdfLib, getDoc } from './files.js';

const mc = document.createElement('canvas').getContext('2d');

// Trả về mảng từ: { s, x0, y0, x1, y1, ln (số dòng) } theo thứ tự đọc
export function loadWords(pg) {
  if (pg.words) return Promise.resolve(pg.words);
  if (pg.wordsP) return pg.wordsP;
  const bg = pg.d.bg;
  if (!bg || bg.kind !== 'pdf') { pg.words = []; return Promise.resolve(pg.words); }
  pg.wordsP = (async () => {
    const lib = await pdfLib();
    const page = await (await getDoc(bg.file)).getPage(bg.page);
    const base = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: pg.W / base.width });
    const tc = await page.getTextContent();
    const out = [];
    let ln = 0, lastY = null, lastX = -1e9;
    for (const it of tc.items) {
      if (!it.str || !it.str.trim()) continue;
      const t = lib.Util.transform(vp.transform, it.transform);
      const h = Math.hypot(t[2], t[3]) || 8;
      const x = t[4], y = t[5];
      const w = (it.width || 0) * vp.scale || it.str.length * h * 0.5;
      if (lastY === null || Math.abs(y - lastY) > h * 0.5 || x < lastX - h) ln++;
      lastY = y; lastX = x + w;
      // Đo độ rộng từng đoạn bằng phông gần giống rồi co giãn cho khớp đúng bề rộng PDF báo
      mc.font = `${h}px ${/serif|times|roman/i.test(it.fontName + (tc.styles[it.fontName]?.fontFamily || '')) && !/sans/i.test(tc.styles[it.fontName]?.fontFamily || '') ? 'serif' : 'sans-serif'}`;
      const k = w / (mc.measureText(it.str).width || 1);
      const re = /\S+/g; let m;
      while ((m = re.exec(it.str))) {
        const a = mc.measureText(it.str.slice(0, m.index)).width * k, b = mc.measureText(it.str.slice(0, m.index + m[0].length)).width * k;
        out.push({ s: m[0], x0: x + a, x1: x + b, y0: y - h * 0.95, y1: y + h * 0.25, ln });
      }
    }
    pg.words = out;
    return out;
  })().catch(err => { console.error(err); pg.wordsP = null; return []; });
  return pg.wordsP;
}

// Từ nằm dưới điểm (x, y); nếu không trúng thì lấy từ gần nhất trong bán kính tol
export function hitWord(words, x, y, tol) {
  let best = -1, bd = tol * tol;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const dx = x < w.x0 ? w.x0 - x : x > w.x1 ? x - w.x1 : 0;
    const dy = y < w.y0 ? w.y0 - y : y > w.y1 ? y - w.y1 : 0;
    if (!dx && !dy) return i;
    const d = dx * dx + dy * dy;
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

// Ghép chữ từ a đến b: xuống dòng thì nối bằng dấu cách, bỏ gạch nối cuối dòng
export function rangeText(words, a, b) {
  let s = '';
  for (let i = a; i <= b; i++) {
    const w = words[i];
    if (i > a) {
      const p = words[i - 1];
      if (w.ln !== p.ln) { if (s.endsWith('-') && /[a-zà-ỹ]$/i.test(s.slice(0, -1))) s = s.slice(0, -1); else s += ' '; }
      else if (w.x0 - p.x1 > (p.y1 - p.y0) * 0.12) s += ' ';
    }
    s += w.s;
  }
  return s.trim();
}

// Các khung chữ nhật (mỗi dòng một khung) để tô vùng chọn
export function lineRects(words, a, b) {
  const rs = [];
  for (let i = a; i <= b; i++) {
    const w = words[i], r = rs[rs.length - 1];
    if (r && r.ln === w.ln) { r.x0 = Math.min(r.x0, w.x0); r.x1 = Math.max(r.x1, w.x1); r.y0 = Math.min(r.y0, w.y0); r.y1 = Math.max(r.y1, w.y1); }
    else rs.push({ ln: w.ln, x0: w.x0, x1: w.x1, y0: w.y0, y1: w.y1 });
  }
  return rs;
}

// Câu hỏi ngắn gọn từ đoạn chọn: cụm từ ngắn thì hỏi "là gì", đoạn dài thì xin giải thích
export function question(text) {
  const n = text.split(/\s+/).length;
  return n <= 4 ? `${text} là gì` : `Giải thích: ${text.length > 400 ? text.slice(0, 400) + '…' : text}`;
}
