// Khởi động app: thư viện ↔ trình viết
import { $, toast } from './util.js';
import { db } from './db.js';
import { initLibrary, refresh } from './library.js';
import { openNotebook, loadPrefs } from './editor.js';
import { pouch } from './pouch.js';

async function start() {
  try {
    await db.ready();
  } catch (e) {
    console.error(e);
    toast('Trình duyệt này không cho lưu dữ liệu; ghi chú sẽ mất khi đóng trang');
  }
  await loadPrefs();
  await pouch.init();
  await initLibrary(nb => {
    $('library').hidden = true;
    openNotebook(nb, async () => { $('library').hidden = false; await refresh(); });
  });
  // Xin trình duyệt giữ dữ liệu lâu dài, không tự xóa khi thiếu bộ nhớ
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(() => { /* chạy trong khung xem thử thì bỏ qua */ });
  }
}
start();
