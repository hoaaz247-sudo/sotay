// File PDF và ảnh: lưu file gốc trên máy, mỗi trang PDF / mỗi ảnh thành một trang để ghi chú lên
import { db } from './db.js';
import { uid } from './util.js';
import { PAGE_W } from './ink.js';

const CDN = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/';
let libP = null;

// Tải thư viện đọc PDF (pdf.js) khi cần lần đầu
export function pdfLib() {
  if (!libP) {
    libP = (async () => {
      const lib = await import(CDN + 'pdf.min.mjs');
      try {
        const src = URL.createObjectURL(new Blob([`import "${CDN}pdf.worker.min.mjs";`], { type: 'text/javascript' }));
        lib.GlobalWorkerOptions.workerPort = new Worker(src, { type: 'module' });
      } catch (_) {
        lib.GlobalWorkerOptions.workerSrc = CDN + 'pdf.worker.min.mjs';
      }
      return lib;
    })();
    libP.catch(() => { libP = null; });
  }
  return libP;
}

const docs = new Map();
export function getDoc(fileId) {
  if (!docs.has(fileId)) {
    const p = (async () => {
      const f = await db.get('files', fileId);
      if (!f) throw new Error('Không tìm thấy file');
      const lib = await pdfLib();
      const data = new Uint8Array(await f.blob.arrayBuffer());
      return lib.getDocument({ data, cMapUrl: CDN + 'cmaps/', cMapPacked: true, standardFontDataUrl: CDN + 'standard_fonts/', isEvalSupported: false }).promise;
    })();
    p.catch(() => docs.delete(fileId));
    docs.set(fileId, p);
  }
  return docs.get(fileId);
}
export function closeDocs() {
  for (const p of docs.values()) p.then(d => d.destroy()).catch(() => {});
  docs.clear();
}

const urls = new Map();
export async function fileURL(id) {
  if (urls.has(id)) return urls.get(id);
  const f = await db.get('files', id);
  if (!f) return null;
  const u = URL.createObjectURL(f.blob);
  urls.set(id, u);
  return u;
}

function imgSize(blob) {
  return new Promise((res, rej) => {
    const u = URL.createObjectURL(blob), im = new Image();
    im.onload = () => { res([im.naturalWidth, im.naturalHeight]); URL.revokeObjectURL(u); };
    im.onerror = () => { rej(new Error('Không đọc được ảnh')); URL.revokeObjectURL(u); };
    im.src = u;
  });
}

function mk(nb, w, h, bg) {
  return { id: uid(), nb, u: Date.now(), w: PAGE_W, h: Math.round(PAGE_W * h / w), paper: { tpl: 'plain', gap: 8, mar: 20 }, bg, strokes: [], items: [] };
}

export const isImportable = f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name) || f.type.startsWith('image/');

// Nhập danh sách file thành các trang; onProgress(số trang đã nhập)
export async function importFiles(files, nbId, onProgress) {
  const pages = [], fileIds = [];
  for (const file of files) {
    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    if (!isPdf && !file.type.startsWith('image/')) continue;
    const blob = new Blob([await file.arrayBuffer()], { type: file.type || (isPdf ? 'application/pdf' : 'image/jpeg') });
    const id = uid();
    await db.put('files', { id, name: file.name, type: isPdf ? 'pdf' : 'img', blob });
    fileIds.push(id);
    if (isPdf) {
      const doc = await getDoc(id);
      for (let i = 1; i <= doc.numPages; i++) {
        const v = (await doc.getPage(i)).getViewport({ scale: 1 });
        pages.push(mk(nbId, v.width, v.height, { kind: 'pdf', file: id, page: i }));
        if (onProgress) onProgress(pages.length);
      }
    } else {
      const [w, h] = await imgSize(blob);
      pages.push(mk(nbId, w, h, { kind: 'img', file: id }));
      if (onProgress) onProgress(pages.length);
    }
  }
  return { pages, fileIds };
}

// Mở hộp chọn file (phải gọi trong lúc người dùng vừa bấm)
export function pickFiles() {
  return new Promise(res => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'application/pdf,image/*'; inp.multiple = true;
    inp.style.display = 'none';
    inp.onchange = () => { res([...inp.files]); inp.remove(); };
    document.body.appendChild(inp);
    inp.click();
  });
}
