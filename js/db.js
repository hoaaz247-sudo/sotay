// Lưu trữ cục bộ bằng IndexedDB: thư mục, sổ, trang, cài đặt
// v2: thêm kho 'files' chứa file PDF và ảnh gốc
const NAME = 'sotay', VER = 2, STORES = ['folders', 'notebooks', 'pages', 'settings', 'files'];
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    let r;
    try { r = indexedDB.open(NAME, VER); } catch (e) { rej(e); return; }
    r.onupgradeneeded = () => {
      const d = r.result;
      for (const s of STORES) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, { keyPath: 'id' });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}

function run(store, mode, fn) {
  return open().then(d => new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const req = fn(t.objectStore(store));
    t.oncomplete = () => res(req instanceof IDBRequest ? req.result : undefined);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  }));
}

// raw: ghi thẳng, không báo thay đổi (dùng khi đồng bộ ghi dữ liệu từ Drive về)
export const raw = {
  ready: () => open(),
  all: s => run(s, 'readonly', st => st.getAll()),
  get: (s, id) => run(s, 'readonly', st => st.get(id)),
  put: (s, v) => run(s, 'readwrite', st => { st.put(v); }),
  putMany: (s, vs) => run(s, 'readwrite', st => { for (const v of vs) st.put(v); }),
  del: (s, id) => run(s, 'readwrite', st => { st.delete(id); }),
  delMany: (s, ids) => run(s, 'readwrite', st => { for (const i of ids) st.delete(i); }),
};

// Báo cho phần đồng bộ biết dữ liệu vừa đổi
const changed = (s) => { if (s !== 'settings') document.dispatchEvent(new Event('sotay-change')); };
const wrap = fn => (s, ...a) => fn(s, ...a).then(r => { changed(s); return r; });
export const db = {
  ...raw,
  put: wrap(raw.put), putMany: wrap(raw.putMany), del: wrap(raw.del), delMany: wrap(raw.delMany),
};

// Ghi dấu mục đã xóa để máy khác cũng xóa theo khi đồng bộ
let tq = Promise.resolve();
export function tomb(ids) {
  ids = ids.filter(Boolean);
  if (!ids.length) return tq;
  tq = tq.then(async () => {
    const t = (await raw.get('settings', 'tomb')) || { id: 'tomb', m: {} };
    const now = Date.now();
    for (const i of ids) t.m[i] = now;
    await raw.put('settings', t);
  }).catch(e => console.error(e));
  return tq;
}
