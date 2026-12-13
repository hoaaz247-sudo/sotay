// Cửa sổ AI nổi: hỏi về đoạn chữ đã chọn ngay trong app, kéo di chuyển, thu nhỏ thành bong bóng, mở lại khi cần.
// Mặc định dùng Gemini (Google, có gói miễn phí); dán khóa ChatGPT hoặc Claude cũng được.
// Khóa API chỉ lưu trên máy này (kho 'settings', không đồng bộ lên Drive).
import { esc, toast, clamp } from './util.js';
import { raw } from './db.js';
import { question } from './textsel.js';

const PROV = {
  gemini: { name: 'Gemini', who: 'Google', model: 'gemini-flash-latest', keyURL: 'https://aistudio.google.com/apikey' },
  openai: { name: 'ChatGPT', who: 'OpenAI', model: 'gpt-4o-mini', keyURL: 'https://platform.openai.com/api-keys' },
  claude: { name: 'Claude', who: 'Anthropic', model: 'claude-haiku-5-5', keyURL: 'https://console.anthropic.com/settings/keys' },
};
const SYS = 'Bạn là trợ lý tra cứu cho một bác sĩ phẫu thuật thần kinh đang đọc tài liệu chuyên môn trong app ghi chú. ' +
  'Trả lời bằng tiếng Việt, ngắn gọn, chính xác; câu đầu tiên trả lời thẳng vào câu hỏi. Giữ thuật ngữ tiếng Anh gốc trong ngoặc khi cần. ' +
  'Dùng gạch đầu dòng khi có nhiều ý. Nếu không chắc chắn hoặc thông tin có thể đã cũ thì nói rõ. Không bịa số liệu hay tài liệu tham khảo.';
const SPARK = '<svg class="i" viewBox="0 0 24 24"><path d="M12 3.5c.6 3.9 2.6 5.9 6.5 6.5-3.9.6-5.9 2.6-6.5 6.5-.6-3.9-2.6-5.9-6.5-6.5 3.9-.6 5.9-2.6 6.5-6.5z"/><path d="M18.5 15.5c.3 1.7 1.1 2.5 2.8 2.8-1.7.3-2.5 1.1-2.8 2.8-.3-1.7-1.1-2.5-2.8-2.8 1.7-.3 2.5-1.1 2.8-2.8z"/></svg>';

let cfg = { id: 'ai', prov: 'gemini', keys: {}, model: {} };
let msgs = [], busy = false, ctrl = null, lastSel = '', pending = null, view = 'chat';
let win = null, bub = null, loaded = null;

const key = () => cfg.keys[cfg.prov] || '';
const modelOf = p => (cfg.model[p] || '').trim() || PROV[p].model;
function load() {
  if (!loaded) loaded = raw.get('settings', 'ai').then(c => { if (c) cfg = { ...cfg, ...c }; }).catch(() => {});
  return loaded;
}
const save = () => raw.put('settings', cfg).catch(() => {});

/* ---------------- giao diện ---------------- */
function build() {
  if (win) return;
  win = document.createElement('div');
  win.id = 'aiwin'; win.hidden = true;
  win.innerHTML = `<div class="aihead" data-drag>${SPARK}<b>Hỏi AI</b><small data-prov></small>
<button class="t" data-a="set" aria-label="Cài đặt AI" title="Cài đặt AI"><svg class="i" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7"/></svg></button>
<button class="t" data-a="min" aria-label="Thu nhỏ" title="Thu nhỏ"><svg class="i" viewBox="0 0 24 24"><path d="M6 12h12"/></svg></button>
<button class="t" data-a="close" aria-label="Đóng" title="Đóng và xóa cuộc hỏi"><svg class="i" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
<div class="aibody" data-body></div>
<div class="aichips" data-chips>
<button data-q="Dịch đoạn đã chọn sang tiếng Việt">Dịch</button><button data-q="Giải thích kỹ hơn, kèm ý nghĩa lâm sàng">Kỹ hơn</button><button data-q="Tóm tắt thành 3 ý chính">Tóm tắt</button>
<button data-o="gg">Google ↗</button><button data-o="gpt">ChatGPT ↗</button></div>
<form class="aiin" data-form><textarea rows="1" placeholder="Hỏi tiếp…" data-in></textarea>
<button class="t" type="submit" aria-label="Gửi" title="Gửi"><svg class="i" viewBox="0 0 24 24"><path d="M5 12h13M13 6l6 6-6 6"/></svg></button></form>`;
  bub = document.createElement('button');
  bub.id = 'aibub'; bub.hidden = true; bub.setAttribute('aria-label', 'Mở lại cửa sổ AI'); bub.innerHTML = SPARK;
  document.body.append(win, bub);

  win.querySelector('.aihead').addEventListener('click', e => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'min') minimize();
    else if (a === 'close') close();
    else if (a === 'set') { view = view === 'set' ? 'chat' : 'set'; render(); }
  });
  win.querySelector('[data-chips]').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.q) { if (!msgs.length) { toast('Chọn chữ trên PDF rồi bấm Hỏi AI trước'); return; } follow(b.dataset.q); }
    else if (b.dataset.o) {
      const q = encodeURIComponent(lastSel ? question(lastSel) : (msgs.find(m => m.r === 'u')?.show || ''));
      window.open(b.dataset.o === 'gg' ? 'https://www.google.com/search?q=' + q : 'https://chatgpt.com/?q=' + q, '_blank', 'noopener');
    }
  });
  const inp = win.querySelector('[data-in]');
  inp.addEventListener('input', () => { inp.style.height = 'auto'; inp.style.height = Math.min(120, inp.scrollHeight) + 'px'; });
  inp.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); } });
  win.querySelector('[data-form]').addEventListener('submit', e => { e.preventDefault(); submit(); });

  draggable(win.querySelector('.aihead'), win, 'sotay.aipos', null);
  draggable(bub, bub, 'sotay.aibub', restore);
  addEventListener('resize', () => { place(win, 'sotay.aipos'); place(bub, 'sotay.aibub'); });
}

// Kéo để di chuyển; chạm không kéo thì gọi onTap
function draggable(handle, el, store, onTap) {
  handle.addEventListener('pointerdown', e => {
    if (e.button > 0 || e.target.closest('[data-a]')) return;
    e.preventDefault();
    const r = el.getBoundingClientRect(), ox = e.clientX - r.left, oy = e.clientY - r.top, sx = e.clientX, sy = e.clientY;
    let moved = false;
    try { handle.setPointerCapture(e.pointerId); } catch (_) { /* không sao */ }
    const mv = ev => {
      if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
      moved = true;
      setPos(el, ev.clientX - ox, ev.clientY - oy);
    };
    const up = () => {
      handle.removeEventListener('pointermove', mv); handle.removeEventListener('pointerup', up); handle.removeEventListener('pointercancel', up);
      if (moved) localStorage.setItem(store, JSON.stringify({ x: parseFloat(el.style.left), y: parseFloat(el.style.top) }));
      else if (onTap) onTap();
    };
    handle.addEventListener('pointermove', mv); handle.addEventListener('pointerup', up); handle.addEventListener('pointercancel', up);
  });
}
function setPos(el, x, y) {
  const w = el.offsetWidth, h = el.offsetHeight;
  el.style.left = clamp(x, 4, Math.max(4, innerWidth - w - 4)) + 'px';
  el.style.top = clamp(y, 4, Math.max(4, innerHeight - Math.min(h, 60) - 4)) + 'px';
  el.style.right = el.style.bottom = 'auto';
}
function place(el, store) {
  if (!el || el.hidden) return;
  let p = null;
  try { p = JSON.parse(localStorage.getItem(store) || 'null'); } catch (_) { /* mặc định */ }
  if (p) setPos(el, p.x, p.y);
  else setPos(el, innerWidth - el.offsetWidth - 12, innerHeight - el.offsetHeight - 12);
}

function show() { build(); bub.hidden = true; bub.classList.remove('new'); win.hidden = false; place(win, 'sotay.aipos'); }
function minimize() { win.hidden = true; bub.hidden = false; place(bub, 'sotay.aibub'); }
function restore() { show(); render(); }
function close() {
  if (ctrl) ctrl.abort();
  msgs = []; busy = false; lastSel = ''; pending = null; view = 'chat';
  win.hidden = true; bub.hidden = true;
}

/* ---------------- nội dung ---------------- */
function md(s) {
  const inline = t => t.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>').replace(/`([^`]+)`/g, '<code>$1</code>');
  let html = '', list = null, m;
  for (const ln of esc(s).split('\n')) {
    if ((m = ln.match(/^\s*[-*•]\s+(.*)/)) || (m = ln.match(/^\s*\d+[.)]\s+(.*)/))) {
      const k = /^\s*\d/.test(ln) ? 'ol' : 'ul';
      if (list !== k) { if (list) html += `</${list}>`; html += `<${k}>`; list = k; }
      html += `<li>${inline(m[1])}</li>`; continue;
    }
    if (list) { html += `</${list}>`; list = null; }
    if ((m = ln.match(/^#{1,4}\s+(.*)/))) html += `<h5>${inline(m[1])}</h5>`;
    else if (ln.trim()) html += `<p>${inline(ln)}</p>`;
  }
  if (list) html += `</${list}>`;
  return html;
}
function msgHTML(m) {
  if (m.r === 'u') return `<div class="aiu">${esc(m.show || m.t)}</div>`;
  if (m.err) return `<div class="aierr">${esc(m.err)}${m.keyErr ? ' <button data-set>Cài đặt AI</button>' : ''}</div>`;
  return `<div class="aia">${m.t ? md(m.t) : '<span class="aidots"><i></i><i></i><i></i></span>'}</div>`;
}
function render() {
  if (!win) return;
  win.querySelector('[data-prov]').textContent = key() ? PROV[cfg.prov].name : '';
  const body = win.querySelector('[data-body]');
  const chat = view === 'chat';
  win.querySelector('[data-chips]').hidden = !chat;
  win.querySelector('[data-form]').hidden = !chat;
  if (!chat) { body.innerHTML = settingsHTML(); bindSettings(body); return; }
  body.innerHTML = msgs.length ? msgs.map(msgHTML).join('')
    : '<p class="aihint">Quét chọn chữ trên trang PDF rồi bấm <b>Hỏi AI</b>, hoặc gõ câu hỏi bên dưới.</p>';
  body.querySelectorAll('[data-set]').forEach(b => b.onclick = () => { view = 'set'; render(); });
  body.scrollTop = body.scrollHeight;
}
function renderLast() {
  const body = win.querySelector('[data-body]'), last = body.lastElementChild, m = msgs[msgs.length - 1];
  if (!last || !m) return render();
  const stick = body.scrollHeight - body.scrollTop - body.clientHeight < 40;
  last.outerHTML = msgHTML(m);
  if (stick) body.scrollTop = body.scrollHeight;
}

function settingsHTML() {
  const p = cfg.prov, P = PROV[p];
  return `<div class="aiset">
<div class="field"><span>Dùng AI của</span><div class="seg" data-prov-seg>${Object.entries(PROV).map(([k, v]) => `<button type="button" data-p="${k}" aria-pressed="${k === p}">${v.name}</button>`).join('')}</div></div>
${p === 'gemini' ? `<ol class="aisteps"><li>Mở <a href="${P.keyURL}" target="_blank" rel="noopener">aistudio.google.com/apikey</a>, đăng nhập Google.</li>
<li>Bấm <b>Create API key</b> (Tạo khóa API), chọn dự án nếu được hỏi. Miễn phí, không cần thẻ.</li><li>Sao chép khóa (bắt đầu bằng <b>AIza…</b>) và dán vào ô dưới.</li></ol>`
    : `<p class="aihint">Lấy khóa ở <a href="${P.keyURL}" target="_blank" rel="noopener">trang ${P.who}</a>. Dùng API của ${P.who} tính tiền riêng theo lượng dùng.</p>`}
<label class="field"><span>Khóa API ${P.name}</span><input type="password" data-key value="${esc(cfg.keys[p] || '')}" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Dán khóa vào đây"></label>
<label class="field"><span>Mẫu AI <small>(để trống: ${P.model})</small></span><input type="text" data-model value="${esc(cfg.model[p] || '')}" autocapitalize="off" spellcheck="false"></label>
<p class="aihint">Khóa chỉ lưu trên máy này, không đồng bộ lên Drive. Chữ bạn hỏi sẽ được gửi tới ${P.who}: tránh hỏi trên hồ sơ có thông tin bệnh nhân.</p>
<div class="prow">${cfg.keys[p] ? '<button class="btn" data-del>Xóa khóa</button>' : ''}<button class="btn pri" data-save>Lưu</button></div></div>`;
}
function bindSettings(body) {
  body.querySelector('[data-prov-seg]').onclick = e => {
    const b = e.target.closest('[data-p]'); if (!b) return;
    cfg.prov = b.dataset.p; save(); render();
  };
  body.querySelector('[data-save]').onclick = () => {
    const k = body.querySelector('[data-key]').value.trim(), m = body.querySelector('[data-model]').value.trim();
    if (!k) { toast('Chưa dán khóa API'); return; }
    cfg.keys[cfg.prov] = k; cfg.model[cfg.prov] = m; save();
    view = 'chat'; render(); toast('Đã lưu khóa');
    if (pending) { const p = pending; pending = null; start(p.text, p.ctx); }
  };
  const del = body.querySelector('[data-del]');
  if (del) del.onclick = () => { delete cfg.keys[cfg.prov]; save(); render(); toast('Đã xóa khóa'); };
}

/* ---------------- hỏi ---------------- */
export const ai = {
  async ask(text, ctx) {
    await load(); show();
    if (!key()) { pending = { text, ctx }; view = 'set'; render(); return; }
    start(text, ctx);
  },
  async open() { await load(); show(); if (!key()) view = 'set'; render(); },
};

function start(text, ctx) {
  if (ctrl) ctrl.abort();
  lastSel = text; view = 'chat';
  const short = text.split(/\s+/).length <= 4;
  const show = short ? `“${text}” là gì?` : `Giải thích: “${text.length > 220 ? text.slice(0, 220) + '…' : text}”`;
  const t = `Tôi đang đọc tài liệu và chọn đoạn chữ sau:\n"""${text}"""\n` +
    (ctx && ctx !== text ? `Ngữ cảnh xung quanh trong tài liệu:\n"""${ctx}"""\n` : '') +
    (short ? `Cho biết "${text}" là gì và mang nghĩa gì trong ngữ cảnh này.` : 'Giải thích đoạn được chọn; nếu là tiếng nước ngoài thì dịch sang tiếng Việt trước rồi giải thích.');
  msgs = [{ r: 'u', t, show }];
  run();
}
function follow(t, show) {
  if (busy) return;
  msgs.push({ r: 'u', t, show: show || t });
  run();
}
function submit() {
  const inp = win.querySelector('[data-in]'), t = inp.value.trim();
  if (!t || busy) return;
  if (!key()) { view = 'set'; render(); return; }
  inp.value = ''; inp.style.height = 'auto';
  follow(t);
}

async function run() {
  busy = true;
  const m = { r: 'a', t: '' };
  const hist = msgs.filter(x => !x.err && !(x.r === 'a' && !x.t));
  msgs.push(m); render();
  ctrl = new AbortController();
  const sig = ctrl.signal;
  try {
    await call(hist, chunk => { m.t += chunk; if (win && !win.hidden) renderLast(); }, sig);
    if (!m.t) m.t = '(AI không trả lời được câu này)';
  } catch (e) {
    if (e.name === 'AbortError') return;
    console.error(e);
    m.err = e.message || 'Không hỏi được AI'; m.keyErr = !!e.keyErr;
  } finally {
    if (!sig.aborted) {
      busy = false; ctrl = null;
      if (win && !win.hidden) render(); else if (bub) bub.classList.add('new');
    }
  }
}

class AIErr extends Error { constructor(msg, keyErr) { super(msg); this.keyErr = keyErr; } }
async function fail(r) {
  let t = '';
  try { t = await r.text(); } catch (_) { /* bỏ qua */ }
  if (r.status === 429) return new AIErr('Đã hết lượt hỏi miễn phí trong lúc này. Đợi ít phút rồi hỏi lại.');
  if (r.status === 401 || r.status === 403 || /API.?key/i.test(t)) return new AIErr('Khóa API không đúng hoặc chưa được bật.', true);
  if (r.status === 404) return new AIErr(`Không tìm thấy mẫu AI “${modelOf(cfg.prov)}”. Vào Cài đặt AI, để trống ô Mẫu AI hoặc nhập tên khác.`, true);
  return new AIErr(`Lỗi ${r.status}: ${t.slice(0, 160)}`);
}

function call(hist, onChunk, signal) {
  if (!navigator.onLine) throw new AIErr('Không có mạng.');
  return { gemini: gemini, openai: openai, claude: claude }[cfg.prov](hist, onChunk, signal);
}

// Gemini: trả lời dần từng đoạn (stream) cho nhanh thấy chữ
async function gemini(hist, onChunk, signal, retried) {
  const model = modelOf('gemini');
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key() },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYS }] },
      contents: hist.map(m => ({ role: m.r === 'u' ? 'user' : 'model', parts: [{ text: m.t }] })),
    }),
  });
  if (r.status === 404 && !retried && !cfg.model.gemini) {      // tên mẫu mặc định không còn: tự tìm mẫu "flash" mới nhất
    const m = await pickGemini(signal);
    if (m) { cfg.model.gemini = m; save(); return gemini(hist, onChunk, signal, true); }
  }
  if (!r.ok) throw await fail(r);
  const rd = r.body.getReader(), dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await rd.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const evs = buf.split(/\r?\n\r?\n/);
    buf = evs.pop();
    for (const ev of evs) emitSSE(ev, onChunk);
  }
  if (buf.trim()) emitSSE(buf, onChunk);
}
function emitSSE(ev, onChunk) {
  for (const line of ev.split(/\r?\n/)) {
    if (!line.startsWith('data:')) continue;
    try {
      const j = JSON.parse(line.slice(5));
      const parts = j.candidates?.[0]?.content?.parts || [];
      const t = parts.filter(p => !p.thought).map(p => p.text || '').join('');
      if (t) onChunk(t);
    } catch (_) { /* dòng không phải JSON */ }
  }
}
async function pickGemini(signal) {
  try {
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { signal, headers: { 'x-goog-api-key': key() } });
    if (!r.ok) return null;
    const list = ((await r.json()).models || [])
      .filter(m => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map(m => m.name.replace(/^models\//, ''));
    const good = list.filter(n => /flash/.test(n) && !/(lite|image|tts|live|audio|embed|exp|preview|thinking)/.test(n)).sort().reverse();
    return good[0] || list.find(n => /flash/.test(n)) || null;
  } catch (_) { return null; }
}

async function openai(hist, onChunk, signal) {
  const r = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key() },
    body: JSON.stringify({ model: modelOf('openai'), messages: [{ role: 'system', content: SYS }, ...hist.map(m => ({ role: m.r === 'u' ? 'user' : 'assistant', content: m.t }))] }),
  });
  if (!r.ok) throw await fail(r);
  onChunk((await r.json()).choices?.[0]?.message?.content || '');
}

async function claude(hist, onChunk, signal) {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', 'x-api-key': key(), 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
    body: JSON.stringify({ model: modelOf('claude'), max_tokens: 1500, system: SYS, messages: hist.map(m => ({ role: m.r === 'u' ? 'user' : 'assistant', content: m.t })) }),
  });
  if (!r.ok) throw await fail(r);
  onChunk(((await r.json()).content || []).map(c => c.text || '').join(''));
}
