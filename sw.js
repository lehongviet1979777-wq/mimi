// MiMi V1.2 Web: bản lưu tạm để mở được khi mất mạng.
// Luôn lấy bản mới từ mạng trước; mất mạng mới dùng bản đã lưu. Không lưu dữ liệu của người dùng
// (dữ liệu nằm trong IndexedDB, đã khoá), chỉ lưu các tệp của chương trình MiMi.
var CACHE = 'mimi-app-v1';
self.addEventListener('install', function (e) { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(
    fetch(req).then(function (res) {
      if (res && res.ok) {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put(req, copy); });
      }
      return res;
    }).catch(function () {
      return caches.match(req).then(function (hit) { return hit || Response.error(); });
    })
  );
});
