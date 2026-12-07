// Vẽ và kiểm tra va chạm nét bút. Toạ độ tính theo đơn vị trang: A4 = 794 × 1123 (96 dpi)
export const PAGE_W = 794, PAGE_H = 1123, MM = 3.7795;

// Cùng một thuật toán làm mượt (đường cong qua trung điểm) cho nét đang viết và nét đã lưu
export function drawStroke(c, s) {
  const p = s.p;
  c.save();
  c.lineCap = 'round'; c.lineJoin = 'round';
  c.lineWidth = s.w;
  c.strokeStyle = c.fillStyle = s.c;
  if (s.t === 'hl') { c.globalAlpha = 0.45; c.globalCompositeOperation = 'multiply'; }
  if (s.t === 'erase') { c.globalCompositeOperation = 'destination-out'; c.strokeStyle = c.fillStyle = '#000'; }
  c.beginPath();
  if (p.length === 2) {
    c.arc(p[0], p[1], s.w / 2, 0, 7);
    c.fill();
  } else {
    c.moveTo(p[0], p[1]);
    for (let i = 2; i < p.length; i += 2) {
      const ax = p[i - 2], ay = p[i - 1];
      c.quadraticCurveTo(ax, ay, (ax + p[i]) / 2, (ay + p[i + 1]) / 2);
    }
    c.lineTo(p[p.length - 2], p[p.length - 1]);
    c.stroke();
  }
  c.restore();
}

function bbox(s) {
  if (s.b) return s.b;
  let a = 1e9, b = 1e9, c = -1e9, d = -1e9;
  for (let i = 0; i < s.p.length; i += 2) {
    const x = s.p[i], y = s.p[i + 1];
    if (x < a) a = x; if (y < b) b = y; if (x > c) c = x; if (y > d) d = y;
  }
  Object.defineProperty(s, 'b', { value: [a, b, c, d], enumerable: false, configurable: true });
  return s.b;
}

// Điểm (x,y) với bán kính r có chạm vào nét s không
export function hits(s, x, y, r) {
  const m = r + s.w / 2, b = bbox(s);
  if (x < b[0] - m || x > b[2] + m || y < b[1] - m || y > b[3] + m) return false;
  const p = s.p, mm = m * m;
  if (p.length === 2) return (p[0] - x) ** 2 + (p[1] - y) ** 2 <= mm;
  for (let i = 2; i < p.length; i += 2) {
    const ax = p[i - 2], ay = p[i - 1], dx = p[i] - ax, dy = p[i + 1] - ay, L = dx * dx + dy * dy;
    let t = L ? ((x - ax) * dx + (y - ay) * dy) / L : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    if ((ax + t * dx - x) ** 2 + (ay + t * dy - y) ** 2 <= mm) return true;
  }
  return false;
}

export function roundPts(p) {
  for (let i = 0; i < p.length; i++) p[i] = Math.round(p[i] * 10) / 10;
  return p;
}
