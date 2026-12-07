// Đồng bộ Google Drive: mọi dữ liệu nằm trong thư mục "Sổ tay" trên Drive của bạn
// - index.json: danh sách thư mục, sổ, mục đã xóa
// - p-<id>.json: từng trang (nét, giấy note…)
// - f-<id>: file PDF / ảnh gốc
// Gộp theo kiểu "sửa sau cùng thắng"; mục đã xóa ở máy nào thì máy khác cũng xóa.
import { raw } from './db.js';
import { CLIENT_ID } from './config.js';

const API = 'https://www.googleapis.com/drive/v3/';
const UP = 'https://www.googleapis.com/upload/drive/v3/files';
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const TOK = 'sotay.tok';

let cfg = { id: 'sync', connected: false, rootId: null, lastSync: 0, email: '' };
let state = 'off';          // off | idle | busy | done | error | login
let running = null, again = false, autoT = 0, openNb = null;
const subs = new Set();

export const sync = {
  get state() { return state; },
  get cfg() { return cfg; },
  ready: () => !!CLIENT_ID,
  on(fn) { subs.add(fn); fn(state, cfg); return () => subs.delete(fn); },
  setOpen(id) { openNb = id; },
  login: () => login(false),
  now: () => syncNow(),
  disconnect,
  onChange: null,          // gọi khi đồng bộ đã đổi dữ liệu trên máy (để vẽ lại thư viện)
};
function emit(s) { if (s) state = s; for (const f of subs) f(state, cfg); }
const saveCfg = () => raw.put('settings', cfg).catch(() => {});

/* ---------------- đăng nhập ---------------- */
const redirectURI = () => location.origin + location.pathname.replace(/index\.html$/, '');
function token() {
  try { const t = JSON.parse(localStorage.getItem(TOK) || 'null'); return t && t.exp > Date.now() + 60000 ? t.t : null; }
  catch (_) { return null; }
}
function login(silent) {
  if (!CLIENT_ID) return false;
  const st = Math.random().toString(36).slice(2);
  sessionStorage.setItem('sotay.state', st);
  if (silent) sessionStorage.setItem('sotay.silent', String(Date.now()));
  const q = new URLSearchParams({
    client_id: CLIENT_ID, redirect_uri: redirectURI(), response_type: 'token', scope: SCOPE,
    include_granted_scopes: 'true', state: st,
  });
  if (silent) q.set('prompt', 'none');
  if (cfg.email) q.set('login_hint', cfg.email);
  location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + q);
  return true;
}

// Đọc kết quả Google trả về trên địa chỉ (#access_token=…)
function readReturn() {
  if (!location.hash.includes('state=')) return null;
  const h = new URLSearchParams(location.hash.slice(1));
  history.replaceState(null, '', location.pathname + location.search);
  if (h.get('state') !== sessionStorage.getItem('sotay.state')) return null;
  sessionStorage.removeItem('sotay.state');
  if (h.get('access_token')) {
    localStorage.setItem(TOK, JSON.stringify({ t: h.get('access_token'), exp: Date.now() + (+h.get('expires_in') || 3600) * 1000 }));
    return 'ok';
  }
  return 'err';
}

// Thử đăng nhập ngầm (không cần bấm) — tối đa 1 lần mỗi 10 phút
function trySilent() {
  if (!CLIENT_ID || !cfg.connected || token() || !navigator.onLine) return false;
  const last = +sessionStorage.getItem('sotay.silent') || 0;
  if (Date.now() - last < 600000) return false;
  return login(true);
}

async function disconnect() {
  const t = token();
  localStorage.removeItem(TOK);
  if (t) fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(t), { method: 'POST' }).catch(() => {});
  cfg = { id: 'sync', connected: false, rootId: null, lastSync: 0, email: '' };
  await saveCfg();
  emit('off');
}

/* ---------------- gọi Drive ---------------- */
class AuthErr extends Error {}
async function api(url, opt = {}) {
  const t = token();
  if (!t) throw new AuthErr('Cần đăng nhập');
  const r = await fetch(url.startsWith('http') ? url : API + url, { ...opt, headers: { Authorization: 'Bearer ' + t, ...(opt.headers || {}) } });
  if (r.status === 401) { localStorage.removeItem(TOK); throw new AuthErr('Hết phiên đăng nhập'); }
  if (!r.ok) throw new Error(`Drive ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r;
}
const qs = o => new URLSearchParams(o).toString();

async function ensureRoot() {
  if (cfg.rootId) {
    try {
      const f = await (await api(`files/${cfg.rootId}?fields=id,trashed`)).json();
      if (!f.trashed) return cfg.rootId;
    } catch (e) { if (e instanceof AuthErr) throw e; }
  }
  const q = "appProperties has { key='sotay' and value='root' } and trashed=false";
  const l = await (await api('files?' + qs({ q, fields: 'files(id)', spaces: 'drive' }))).json();
  if (l.files && l.files.length) cfg.rootId = l.files[0].id;
  else {
    const f = await (await api('files?fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Sổ tay', mimeType: 'application/vnd.google-apps.folder', appProperties: { sotay: 'root' } }) })).json();
    cfg.rootId = f.id;
  }
  await saveCfg();
  return cfg.rootId;
}

async function listAll(root) {
  const out = [];
  let pageToken = '';
  do {
    const p = { q: `'${root}' in parents and trashed=false`, fields: 'nextPageToken,files(id,name,appProperties)', pageSize: '1000', spaces: 'drive' };
    if (pageToken) p.pageToken = pageToken;
    const r = await (await api('files?' + qs(p))).json();
    out.push(...(r.files || []));
    pageToken = r.nextPageToken || '';
  } while (pageToken);
  return out;
}

// Tạo mới (không có fileId) hoặc ghi đè file trên Drive
async function upload(meta, body, type, fileId) {
  const size = body.size ?? body.length;
  if (size > 4 * 1048576) {          // file lớn: tải lên từng đợt
    const r = await api(`${UP}${fileId ? '/' + fileId : ''}?uploadType=resumable&fields=id`, {
      method: fileId ? 'PATCH' : 'POST',
      headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': type },
      body: JSON.stringify(meta),
    });
    const loc = r.headers.get('Location');
    if (loc) {
      const r2 = await fetch(loc, { method: 'PUT', headers: { 'Content-Type': type }, body });
      if (!r2.ok) throw new Error('Drive ' + r2.status);
      return (await r2.json()).id;
    }
  }
  const b = 'sotay' + Math.random().toString(36).slice(2);
  const blob = new Blob([`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: ${type}\r\n\r\n`, body, `\r\n--${b}--`]);
  const r = await api(`${UP}${fileId ? '/' + fileId : ''}?uploadType=multipart&fields=id`, {
    method: fileId ? 'PATCH' : 'POST', headers: { 'Content-Type': `multipart/related; boundary=${b}` }, body: blob,
  });
  return (await r.json()).id;
}
const download = id => api(`files/${id}?alt=media`);
const trash = id => api(`files/${id}?fields=id`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) });

/* ---------------- gộp dữ liệu ---------------- */
const ts = x => x.updated || x.created || 0;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Sổ thắng giữ thứ tự trang của nó; trang chỉ có ở bản thua (thêm trên máy khác) được chèn vào, không mất
function unionNb(win, lose, T) {
  const n = { ...win, pages: win.pages.filter(id => !T[id]) };
  if (win.files || lose.files) n.files = (win.files || []).filter(id => !T[id]);
  const has = new Set(n.pages);
  let prev = null;
  for (const id of lose.pages || []) {
    if (has.has(id)) { prev = id; continue; }
    if (T[id]) continue;
    const at = prev ? n.pages.indexOf(prev) + 1 : 0;
    n.pages.splice(at, 0, id); has.add(id); prev = id;
  }
  for (const id of lose.files || []) if (!T[id] && !n.files.includes(id)) n.files.push(id);
  return n;
}

function mergeList(loc, rem, T, isNb) {
  const m = new Map();
  for (const x of rem) if (!T[x.id]) m.set(x.id, x);
  for (const x of loc) {
    if (isNb && x.id === openNb) { m.set(x.id, x); continue; }   // sổ đang mở: giữ bản trên máy
    if (T[x.id]) continue;
    const r = m.get(x.id);
    if (!r) m.set(x.id, x);
    else if (!isNb) m.set(x.id, ts(x) >= ts(r) ? x : r);
    else m.set(x.id, ts(x) >= ts(r) ? unionNb(x, r, T) : unionNb(r, x, T));
  }
  return [...m.values()];
}

/* ---------------- đồng bộ ---------------- */
function syncNow() {
  if (running) { again = true; return running; }
  running = (async () => {
    let changed = false;
    try {
      do { again = false; changed = (await runSync()) || changed; } while (again);
      cfg.lastSync = Date.now(); await saveCfg();
      emit('done');
    } catch (e) {
      console.error(e);
      if (e instanceof AuthErr) emit('login');
      else emit('error');
    } finally {
      running = null;
      if (changed && sync.onChange) sync.onChange();
    }
  })();
  return running;
}

async function runSync() {
  if (!token()) throw new AuthErr('Cần đăng nhập');
  emit('busy');
  const root = await ensureRoot();
  const remote = await listAll(root);
  const R = { page: new Map(), file: new Map(), index: null };
  for (const f of remote) {
    const a = f.appProperties || {};
    if (a.sotay === 'index') R.index = f;
    else if (a.sotay === 'page' && a.id) R.page.set(a.id, f);
    else if (a.sotay === 'file' && a.id) R.file.set(a.id, f);
  }

  // 1. danh sách thư mục, sổ, mục đã xóa
  const ri = R.index ? await (await download(R.index.id)).json() : { folders: [], notebooks: [], tomb: {} };
  const [lf, ln, lt] = await Promise.all([raw.all('folders'), raw.all('notebooks'), raw.get('settings', 'tomb')]);
  const T = { ...(ri.tomb || {}) };
  for (const [k, v] of Object.entries((lt && lt.m) || {})) T[k] = Math.max(T[k] || 0, v);
  if (openNb) delete T[openNb];
  const folders = mergeList(lf, ri.folders || [], T, false);
  const nbs = mergeList(ln, ri.notebooks || [], T, true);
  let changed = false;

  // ghi lại trên máy những gì khác đi (bỏ qua mục vừa bị sửa trong lúc đang đồng bộ)
  const lfm = new Map(lf.map(x => [x.id, x])), lnm = new Map(ln.map(x => [x.id, x]));
  for (const f of folders) if (!same(f, lfm.get(f.id))) {
    const cur = await raw.get('folders', f.id);
    if (!cur || ts(cur) === ts(lfm.get(f.id) || {})) { await raw.put('folders', f); changed = true; }
  }
  for (const n of nbs) if (n.id !== openNb && !same(n, lnm.get(n.id))) {
    const cur = await raw.get('notebooks', n.id);
    if (!cur || ts(cur) === ts(lnm.get(n.id) || {})) { await raw.put('notebooks', n); changed = true; }
  }
  const delF = lf.filter(x => T[x.id]).map(x => x.id), delN = ln.filter(x => T[x.id] && x.id !== openNb).map(x => x.id);
  if (delF.length) { await raw.delMany('folders', delF); changed = true; }
  if (delN.length) { await raw.delMany('notebooks', delN); changed = true; }
  // thư mục bị xóa ở máy khác: sổ bên trong ra ngoài
  for (const n of nbs) if (n.folderId && !folders.some(f => f.id === n.folderId) && n.id !== openNb) {
    n.folderId = null; await raw.put('notebooks', n); changed = true;
  }

  // 2. trang
  const keepNb = new Set(nbs.map(n => n.id));
  const lp = await raw.all('pages');
  const lpm = new Map(lp.map(p => [p.id, p]));
  const delP = [];
  for (const p of lp) {
    if (T[p.id]) { if (p.nb !== openNb) delP.push(p.id); continue; }
    const r = R.page.get(p.id), ru = r ? +(r.appProperties.u || 0) : -1, lu = p.u || 0;
    if (!r || lu > ru) {
      await upload({ name: `p-${p.id}.json`, ...(r ? {} : { parents: [root] }), appProperties: { sotay: 'page', id: p.id, nb: p.nb || '', u: String(lu) } },
        JSON.stringify(p), 'application/json', r && r.id);
    } else if (ru > lu && p.nb !== openNb) {
      await raw.put('pages', await (await download(r.id)).json()); changed = true;
    }
  }
  for (const [id, r] of R.page) {
    if (lpm.has(id) || T[id]) continue;
    const nbId = r.appProperties.nb;
    if (nbId === openNb || (nbId && !keepNb.has(nbId))) continue;
    await raw.put('pages', await (await download(r.id)).json()); changed = true;
  }
  if (delP.length) { await raw.delMany('pages', delP); changed = true; }

  // 3. file PDF / ảnh (không đổi sau khi nhập nên chỉ cần tải lên / về một lần)
  const lfiles = await fileIds();
  const delFiles = [];
  for (const id of lfiles) {
    if (T[id]) { delFiles.push(id); continue; }
    if (!R.file.has(id)) {
      const f = await raw.get('files', id);
      if (f) await upload({ name: `f-${id}-${f.name || ''}`.slice(0, 200), parents: [root], appProperties: { sotay: 'file', id, kind: f.type || '' } }, f.blob, f.blob.type || 'application/octet-stream');
    }
  }
  const need = new Set(nbs.flatMap(n => n.files || []));
  for (const [id, r] of R.file) {
    if (T[id] || lfiles.has(id) || !need.has(id)) continue;
    const blob = await (await download(r.id)).blob();
    await raw.put('files', { id, name: r.name.replace(/^f-[^-]+-/, ''), type: r.appProperties.kind || (blob.type === 'application/pdf' ? 'pdf' : 'img'), blob });
    changed = true;
  }
  if (delFiles.length) { await raw.delMany('files', delFiles); changed = true; }

  // 4. dọn trên Drive những mục đã xóa
  for (const [id, r] of [...R.page, ...R.file]) if (T[id]) await trash(r.id).catch(() => {});

  // 5. ghi danh sách mới lên Drive và lưu dấu xóa trên máy
  const idx = { v: 1, folders, notebooks: nbs, tomb: T };
  if (!R.index) await upload({ name: 'index.json', parents: [root], appProperties: { sotay: 'index' } }, JSON.stringify(idx), 'application/json');
  else if (!same(idx, { v: 1, folders: ri.folders, notebooks: ri.notebooks, tomb: ri.tomb })) await upload({}, JSON.stringify(idx), 'application/json', R.index.id);
  await raw.put('settings', { id: 'tomb', m: T });
  return changed;
}

// Lấy id file trên máy mà không phải đọc cả nội dung file
function fileIds() {
  return raw.ready().then(d => new Promise((res, rej) => {
    const r = d.transaction('files').objectStore('files').getAllKeys();
    r.onsuccess = () => res(new Set(r.result)); r.onerror = () => rej(r.error);
  }));
}

/* ---------------- tự động ---------------- */
// Gọi khi thư viện hiện ra: lúc này đăng nhập lại ngầm (tải lại trang) không làm phiền việc viết
export function autoSync() {
  if (!cfg.connected) return;
  if (!token()) { if (trySilent()) return; emit('login'); return; }
  syncNow();
}

document.addEventListener('sotay-change', () => {
  if (!cfg.connected || !token()) return;
  clearTimeout(autoT);
  autoT = setTimeout(syncNow, 20000);
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && autoT && cfg.connected && token()) { clearTimeout(autoT); autoT = 0; syncNow(); }
});
window.addEventListener('online', () => { if (cfg.connected && token()) syncNow(); });

// Khởi động: đọc cài đặt, nhận kết quả đăng nhập nếu vừa quay lại từ Google
export async function initSync() {
  try { const c = await raw.get('settings', 'sync'); if (c) cfg = { ...cfg, ...c }; } catch (_) { /* mặc định */ }
  const ret = readReturn();
  if (ret === 'ok') {
    cfg.connected = true;
    try {
      const a = await (await api('about?fields=user(emailAddress)')).json();
      cfg.email = a.user?.emailAddress || cfg.email;
    } catch (_) { /* không bắt buộc */ }
    await saveCfg();
    sessionStorage.removeItem('sotay.silent');
  }
  emit(!CLIENT_ID || !cfg.connected ? 'off' : token() ? 'idle' : 'login');
  return ret;
}
