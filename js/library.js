// Thư viện: thư mục và sổ
import { $, uid, esc, toast, modal, pop, closePop, fmtDate, justClosed } from './util.js';
import { db, tomb } from './db.js';
import { DEFAULT_PAPER, paperHTML, bindPaper, paperStyle } from './paper.js';
import { importFiles, pickFiles } from './files.js';

export const COVERS = ['#2451d6', '#0b84c6', '#0f8a5f', '#5a9a1e', '#c9a100', '#e0700f', '#d6283f', '#e0447c', '#7a3fe0', '#5b6270', '#1f2430', '#8a5a3c'];
const MORE = '<svg class="i" viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/></svg>';
const FOLDER = '<svg viewBox="0 0 120 96" aria-hidden="true"><path d="M4 16a8 8 0 0 1 8-8h30l10 10h56a8 8 0 0 1 8 8v58a8 8 0 0 1-8 8H12a8 8 0 0 1-8-8z" fill="var(--c)"/><path d="M4 30h112v54a8 8 0 0 1-8 8H12a8 8 0 0 1-8-8z" fill="var(--c)"/><path d="M4 30h112v54a8 8 0 0 1-8 8H12a8 8 0 0 1-8-8z" fill="#fff" opacity=".16"/></svg>';

let folders = [], nbs = [], cur = null, openCb = null;

export async function initLibrary(onOpen) {
  openCb = onOpen;
  $('newNb').onclick = newNotebook;
  $('newFolder').onclick = newFolder;
  $('importBtn').onclick = importNotebook;
  $('crumbs').onclick = e => { if (e.target.closest('[data-root]')) { cur = null; render(); } };
  $('grid').onclick = onGrid;
  await refresh();
}

export async function refresh() {
  [folders, nbs] = await Promise.all([db.all('folders'), db.all('notebooks')]);
  if (cur && !folders.some(f => f.id === cur)) cur = null;
  render();
}

function render() {
  const f = folders.find(x => x.id === cur);
  $('crumbs').innerHTML = f ? `<button data-root>Sổ tay</button><span class="sep">›</span><span>${esc(f.name)}</span>` : 'Sổ tay';
  $('newFolder').hidden = !!f;
  const fs = f ? [] : folders.slice().sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  const ns = nbs.filter(n => (n.folderId || null) === cur).sort((a, b) => b.updated - a.updated);
  $('grid').innerHTML =
    fs.map(x => {
      const n = nbs.filter(b => b.folderId === x.id).length;
      return `<div class="card"><button class="open" data-folder="${x.id}" aria-label="Mở thư mục ${esc(x.name)}"><div class="fold" style="--c:${x.color}">${FOLDER}</div></button>
<div class="meta"><div><b>${esc(x.name)}</b><small>${n} sổ</small></div><button class="t" data-more="f:${x.id}" aria-label="Tùy chọn thư mục">${MORE}</button></div></div>`;
    }).join('') +
    ns.map(n => `<div class="card"><button class="open" data-nb="${n.id}" aria-label="Mở sổ ${esc(n.name)}"><div class="cover" style="--c:${n.color}"><div class="lbl">${esc(n.name)}</div></div></button>
<div class="meta"><div><b>${esc(n.name)}</b><small>${n.pages.length} trang · ${fmtDate(n.updated)}</small></div><button class="t" data-more="n:${n.id}" aria-label="Tùy chọn sổ">${MORE}</button></div></div>`).join('');
  $('empty').hidden = fs.length + ns.length > 0;
}

function onGrid(e) {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.folder) { cur = b.dataset.folder; render(); }
  else if (b.dataset.nb) openCb(nbs.find(n => n.id === b.dataset.nb));
  else if (b.dataset.more) {
    if (justClosed(b.dataset.more)) return;
    const [k, id] = b.dataset.more.split(':');
    k === 'f' ? folderMenu(b, folders.find(x => x.id === id)) : nbMenu(b, nbs.find(x => x.id === id));
  }
}

const swatches = (sel) => `<div class="sws" data-cov>${COVERS.map(c => `<button type="button" class="sw" data-c="${c}" style="--c:${c}" aria-label="Màu ${c}" aria-pressed="${c === sel}"></button>`).join('')}</div>`;
function bindSwatches(root, onPick) {
  root.querySelector('[data-cov]').addEventListener('click', e => {
    const b = e.target.closest('[data-c]'); if (!b) return;
    for (const x of root.querySelectorAll('[data-cov] .sw')) x.setAttribute('aria-pressed', x === b);
    onPick(b.dataset.c);
  });
}

async function newNotebook() {
  const st = { color: COVERS[nbs.length % COVERS.length], paper: { ...DEFAULT_PAPER } };
  const v = await modal({
    title: 'Sổ mới', ok: 'Tạo sổ',
    body: `<label class="field"><span>Tên sổ</span><input type="text" id="fName" value="Sổ ghi chép ${nbs.length + 1}" maxlength="80"></label>
<div class="field"><span>Màu bìa</span>${swatches(st.color)}</div>
<div class="field" id="fPaper">${paperHTML(st.paper)}<div class="page" id="fPrev" style="width:100%;height:120px;margin-top:10px;border-radius:8px"></div></div>`,
    bind: box => {
      bindSwatches(box, c => st.color = c);
      const prev = box.querySelector('#fPrev');
      bindPaper(box.querySelector('#fPaper'), st.paper, p => paperStyle(prev, p, 1));
      paperStyle(prev, st.paper, 1);
      return () => box.querySelector('#fName').value.trim();
    },
  });
  if (v === null) return;
  const now = Date.now();
  const page = { id: uid(), u: now, paper: { ...st.paper }, strokes: [], items: [] };
  const nb = { id: uid(), name: v || 'Sổ không tên', color: st.color, folderId: cur, paper: { ...st.paper }, pages: [page.id], created: now, updated: now };
  page.nb = nb.id;
  await db.put('pages', page);
  await db.put('notebooks', nb);
  nbs.push(nb);
  render();
  openCb(nb);
}

// Mở PDF / ảnh thành một sổ mới: mỗi trang PDF, mỗi ảnh là một trang để ghi chú lên
async function importNotebook() {
  const files = await pickFiles();
  if (!files.length) return;
  const now = Date.now();
  const nb = { id: uid(), name: files[0].name.replace(/\.[^.]+$/, '') || 'Tài liệu', color: COVERS[nbs.length % COVERS.length],
    folderId: cur, paper: { ...DEFAULT_PAPER }, pages: [], files: [], created: now, updated: now };
  toast('Đang mở file…');
  try {
    const { pages, fileIds } = await importFiles(files, nb.id, n => toast(`Đang mở file… ${n} trang`));
    if (!pages.length) { toast('Chỉ mở được file PDF hoặc ảnh'); return; }
    nb.pages = pages.map(p => p.id); nb.files = fileIds;
    await db.putMany('pages', pages);
    await db.put('notebooks', nb);
    nbs.push(nb); render();
    toast(`Đã mở ${pages.length} trang`);
    openCb(nb);
  } catch (err) {
    console.error(err);
    toast('Không mở được file. Lần đầu mở PDF cần có mạng');
  }
}

async function newFolder() {
  let color = COVERS[folders.length % COVERS.length];
  const v = await modal({
    title: 'Thư mục mới', ok: 'Tạo thư mục',
    body: `<label class="field"><span>Tên thư mục</span><input type="text" id="fName" value="" placeholder="Ví dụ: Luận văn" maxlength="60"></label><div class="field"><span>Màu</span>${swatches(color)}</div>`,
    bind: box => { bindSwatches(box, c => color = c); return () => box.querySelector('#fName').value.trim(); },
  });
  if (v === null) return;
  const f = { id: uid(), name: v || 'Thư mục mới', color, created: Date.now(), updated: Date.now() };
  await db.put('folders', f);
  folders.push(f);
  render();
}

async function rename(kind, obj, title) {
  const v = await modal({
    title, ok: 'Lưu',
    body: `<label class="field"><span>Tên</span><input type="text" id="fName" value="${esc(obj.name)}" maxlength="80"></label>`,
    bind: box => () => box.querySelector('#fName').value.trim(),
  });
  if (!v) return;
  obj.name = v; obj.updated = Date.now();
  await db.put(kind, obj);
  render();
}

function nbMenu(anchor, nb) {
  const others = folders.filter(f => f.id !== nb.folderId);
  pop(anchor, `<div class="menu">
<button data-m="rename">Đổi tên</button>
<button data-m="color">Đổi màu bìa</button>
${others.length || nb.folderId ? '<hr>' : ''}
${nb.folderId ? '<button data-m="out">Đưa ra ngoài thư mục</button>' : ''}
${others.map(f => `<button data-m="mv:${f.id}">Chuyển vào “${esc(f.name)}”</button>`).join('')}
<hr><button class="danger" data-m="del">Xóa sổ</button></div>`, p => {
    p.onclick = async e => {
      const m = e.target.closest('[data-m]')?.dataset.m; if (!m) return;
      closePop();
      if (m === 'rename') rename('notebooks', nb, 'Đổi tên sổ');
      else if (m === 'color') pickColor(nb);
      else if (m === 'out' || m.startsWith('mv:')) {
        nb.folderId = m === 'out' ? null : m.slice(3); nb.updated = Date.now();
        await db.put('notebooks', nb); render(); toast('Đã chuyển sổ');
      } else if (m === 'del') {
        const ok = await modal({ title: `Xóa sổ “${nb.name}”?`, body: `<p>Sổ có ${nb.pages.length} trang. Xóa rồi thì không lấy lại được.</p>`, ok: 'Xóa sổ', danger: true });
        if (!ok) return;
        await tomb([nb.id, ...nb.pages, ...(nb.files || [])]);
        await db.delMany('pages', nb.pages);
        if (nb.files && nb.files.length) await db.delMany('files', nb.files);
        await db.del('notebooks', nb.id);
        nbs = nbs.filter(x => x !== nb); render(); toast('Đã xóa sổ');
      }
    };
  }, 'n:' + nb.id);
}

async function pickColor(nb) {
  let c = nb.color;
  const ok = await modal({ title: 'Màu bìa', ok: 'Lưu', body: swatches(c), bind: box => { bindSwatches(box, x => c = x); return () => true; } });
  if (!ok) return;
  nb.color = c; nb.updated = Date.now(); await db.put('notebooks', nb); render();
}

function folderMenu(anchor, f) {
  pop(anchor, `<div class="menu"><button data-m="rename">Đổi tên</button><hr><button class="danger" data-m="del">Xóa thư mục</button></div>`, p => {
    p.onclick = async e => {
      const m = e.target.closest('[data-m]')?.dataset.m; if (!m) return;
      closePop();
      if (m === 'rename') rename('folders', f, 'Đổi tên thư mục');
      else {
        const inside = nbs.filter(n => n.folderId === f.id);
        const ok = await modal({ title: `Xóa thư mục “${f.name}”?`, body: `<p>${inside.length ? `${inside.length} sổ bên trong sẽ được đưa ra ngoài, không bị xóa.` : 'Thư mục đang trống.'}</p>`, ok: 'Xóa thư mục', danger: true });
        if (!ok) return;
        const now = Date.now();
        for (const n of inside) { n.folderId = null; n.updated = now; }
        if (inside.length) await db.putMany('notebooks', inside);
        await tomb([f.id]);
        await db.del('folders', f.id);
        folders = folders.filter(x => x !== f); render();
      }
    };
  }, 'f:' + f.id);
}
