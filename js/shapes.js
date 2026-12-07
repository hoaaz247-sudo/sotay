// Giữ bút yên để làm thẳng nét hoặc làm tròn vòng khoanh
export function recognize(raw) {
  // Bỏ cụm điểm rung ở cuối nét lúc giữ bút yên (trong bán kính 6 đơn vị quanh điểm cuối)
  let end = raw.length - 2;
  const ex = raw[end], ey = raw[end + 1];
  while (end > 2 && Math.hypot(raw[end - 2] - ex, raw[end - 1] - ey) < 6) end -= 2;
  const p = raw.slice(0, end).concat([ex, ey]);
  const n = p.length / 2;
  if (n < 6) return null;
  const x0 = p[0], y0 = p[1], x1 = p[p.length - 2], y1 = p[p.length - 1];
  let L = 0, minx = 1e9, miny = 1e9, maxx = -1e9, maxy = -1e9;
  for (let i = 0; i < p.length; i += 2) {
    const x = p[i], y = p[i + 1];
    if (i) L += Math.hypot(x - p[i - 2], y - p[i - 1]);
    if (x < minx) minx = x; if (y < miny) miny = y; if (x > maxx) maxx = x; if (y > maxy) maxy = y;
  }
  const chord = Math.hypot(x1 - x0, y1 - y0);

  // Đường thẳng: đi gần như thẳng từ đầu tới cuối
  if (chord > 15 && L < chord * 1.2) {
    const dx = (x1 - x0) / chord, dy = (y1 - y0) / chord;
    let dev = 0;
    for (let i = 2; i < p.length - 2; i += 2) dev = Math.max(dev, Math.abs((p[i] - x0) * dy - (p[i + 1] - y0) * dx));
    if (dev < Math.max(4, chord * 0.06)) return { kind: 'line', p: [x0, y0, x1, y1] };
  }

  // Vòng khoanh: điểm cuối quay về gần điểm đầu, hình dạng gần elip
  const bw = maxx - minx, bh = maxy - miny, big = Math.max(bw, bh);
  if (bw > 12 && bh > 8 && chord < big * 0.35 && L > big * 2) {
    const cx = (minx + maxx) / 2, cy = (miny + maxy) / 2;
    let a = bw / 2, b = bh / 2, err = 0;
    for (let i = 0; i < p.length; i += 2) err += Math.abs(Math.hypot((p[i] - cx) / a, (p[i + 1] - cy) / b) - 1);
    if (err / n < 0.2) {
      if (Math.abs(a - b) / Math.max(a, b) < 0.12) a = b = (a + b) / 2;
      const t0 = Math.atan2((y0 - cy) / b, (x0 - cx) / a), q = [], N = 72;
      for (let k = 0; k <= N; k++) {
        const t = t0 + (k / N) * Math.PI * 2;
        q.push(cx + a * Math.cos(t), cy + b * Math.sin(t));
      }
      return { kind: 'ellipse', p: q };
    }
  }
  return null;
}
