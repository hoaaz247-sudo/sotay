// Khởi động app: thư viện ↔ trình viết, đồng bộ Drive
import { $, toast, modal, pop, closePop, justClosed, esc } from './util.js';
import { db } from './db.js';
import { initLibrary, refresh } from './library.js';
import { openNotebook, loadPrefs } from './editor.js';
import { pouch } from './pouch.js';
import { sync, initSync, autoSync } from './sync.js';

const hhmm = t => new Date(t).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });

function bindSyncBtn() {
  const btn = $('syncBtn'), txt = $('syncTxt');
  sync.on((s, cfg) => {
    btn.dataset.s = s;
    txt.textContent = {
      off: 'Kết nối Google Drive', idle: 'Google Drive', busy: 'Đang đồng bộ…',
      done: `Đã đồng bộ ${cfg.lastSync ? hhmm(cfg.lastSync) : ''}`.trim(), error: 'Lỗi đồng bộ', login: 'Đăng nhập lại Drive',
    }[s] || 'Google Drive';
  });
  btn.onclick = async e => {
    if (!sync.ready()) { toast('Chưa gắn mã ứng dụng Google (Client ID)'); return; }
    const s = sync.state;
    if (s === 'off') {
      const ok = await modal({ title: 'Kết nối Google Drive', ok: 'Đăng nhập Google',
        body: '<p>Sổ tay sẽ lưu bản sao vào thư mục <b>Sổ tay</b> trên Drive của bạn và tự đồng bộ giữa iPad, điện thoại, máy tính.</p><p>App chỉ thấy các file do chính nó tạo, không đọc được file khác trên Drive.</p>' });
      if (ok) sync.login();
      return;
    }
    if (s === 'login') { sync.login(); return; }
    if (justClosed('sync')) return;
    const c = sync.cfg;
    pop(e.currentTarget, `<div class="menu">
<div class="mnote">${c.email ? esc(c.email) : 'Đã kết nối'}${c.lastSync ? `<br><small>Lần cuối: ${hhmm(c.lastSync)}</small>` : ''}</div>
<button data-m="now" ${s === 'busy' ? 'disabled' : ''}>Đồng bộ ngay</button><hr>
<button class="danger" data-m="off">Ngắt kết nối</button></div>`, el => {
      el.onclick = async ev => {
        const m = ev.target.closest('[data-m]')?.dataset.m; if (!m) return;
        closePop();
        if (m === 'now') sync.now();
        else {
          const ok = await modal({ title: 'Ngắt kết nối Drive?', ok: 'Ngắt kết nối', danger: true,
            body: '<p>Ghi chú vẫn còn nguyên trên máy này và trên Drive; chỉ là không tự đồng bộ nữa.</p>' });
          if (ok) { await sync.disconnect(); toast('Đã ngắt kết nối Drive'); }
        }
      };
    }, 'sync');
  };
}

async function start() {
  try {
    await db.ready();
  } catch (e) {
    console.error(e);
    toast('Trình duyệt này không cho lưu dữ liệu; ghi chú sẽ mất khi đóng trang');
  }
  await loadPrefs();
  await pouch.init();
  const ret = await initSync();
  bindSyncBtn();
  sync.onChange = () => { if (!$('library').hidden) refresh(); };
  await initLibrary(nb => {
    $('library').hidden = true;
    sync.setOpen(nb.id);
    openNotebook(nb, async () => {
      sync.setOpen(null);
      $('library').hidden = false;
      await refresh();
      autoSync();
    });
  });
  if (ret === 'ok') toast('Đã kết nối Google Drive');
  autoSync();   // đăng nhập ngầm hỏng thì không thử lại trong 10 phút, chờ bạn bấm nút
  // Xin trình duyệt giữ dữ liệu lâu dài, không tự xóa khi thiếu bộ nhớ
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(() => { /* chạy trong khung xem thử thì bỏ qua */ });
  }
}
start();
