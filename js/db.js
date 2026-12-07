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

export const db = {
  ready: () => open(),
  all: s => run(s, 'readonly', st => st.getAll()),
  get: (s, id) => run(s, 'readonly', st => st.get(id)),
  put: (s, v) => run(s, 'readwrite', st => { st.put(v); }),
  putMany: (s, vs) => run(s, 'readwrite', st => { for (const v of vs) st.put(v); }),
  del: (s, id) => run(s, 'readwrite', st => { st.delete(id); }),
  delMany: (s, ids) => run(s, 'readwrite', st => { for (const i of ids) st.delete(i); }),
};
