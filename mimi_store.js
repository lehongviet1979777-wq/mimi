// MiMi V1.2 Web (02/12/2026): chỗ cất trên máy đang dùng = IndexedDB "mimi", bảng "kv".
// Chỉ cất chữ. Ghi chú, ảnh đều đã khoá (AES-256-GCM bằng WebCrypto) trong MiMi trước khi vào đây.
// Không gửi gì ra mạng.
(function () {
  'use strict';
  var DB = 'mimi', STORE = 'kv', dbp = null, cur = null;

  // Bỏ kết nối [d] (nếu vẫn là kết nối đang dùng): lần sau mở kết nối mới.
  function forget(d) {
    if (!d || d !== cur) return;
    try { d.close(); } catch (e) { /* đã đóng */ }
    cur = null;
    dbp = null;
  }

  function db() {
    if (!dbp) {
      var p = new Promise(function (resolve, reject) {
        var r = indexedDB.open(DB, 1);
        r.onupgradeneeded = function () { r.result.createObjectStore(STORE); };
        r.onsuccess = function () {
          var d = r.result;
          cur = d;
          // KT-20261202-78: Safari (iPhone/iPad) cắt kết nối khi trang nằm nền lâu; trình duyệt đóng
          // kết nối (onclose) hoặc trang khác cần nâng cấp kho (onversionchange) → quên kết nối này.
          d.onclose = function () { forget(d); };
          d.onversionchange = function () { forget(d); };
          resolve(d);
        };
        r.onerror = function () { reject(r.error); };
      });
      dbp = p;
      // Mở lỗi: lần sau thử mở lại (lỗi vẫn trả về cho người đang chờ).
      p.catch(function () { if (dbp === p) dbp = null; });
    }
    return dbp;
  }

  // Một lần làm việc; lỗi trả về kèm kết nối đã dùng: {e: lỗi, d: kết nối hoặc null}.
  function attempt(mode, work) {
    return db().then(function (d) {
      return new Promise(function (resolve, reject) {
        var t, out;
        function fail(e) { reject({ e: e || new Error('abort'), d: d }); }
        try {
          t = d.transaction(STORE, mode);
          var req = work(t.objectStore(STORE));
          if (req) req.onsuccess = function () { out = req.result; };
        } catch (e) {
          fail(e);
          return;
        }
        t.oncomplete = function () { resolve(out); };
        t.onerror = function () { fail(t.error); };
        t.onabort = function () { fail(t.error); };
      });
    }, function (e) {
      throw { e: e, d: null };
    });
  }

  // Lỗi do mất kết nối (không phải do dữ liệu): đáng mở lại kết nối và thử thêm một lần.
  // Safari: "InvalidStateError: ... The database connection is closing", "UnknownError: Connection to
  // Indexed Database server lost. Refresh the page to try again"; giao dịch bị huỷ mà không có lỗi.
  function lost(e) {
    var n = e && e.name;
    return n === 'InvalidStateError' || n === 'UnknownError' || n === 'TransactionInactiveError' ||
      n === 'AbortError' || (e instanceof Error && e.message === 'abort');
  }

  // Mỗi việc (đọc/ghi/xoá một khoá) làm lại được mà không sai: giao dịch hỏng thì không ghi gì.
  function tx(mode, work) {
    return attempt(mode, work).catch(function (f) {
      if (!lost(f.e)) throw f.e;
      forget(f.d);
      return attempt(mode, work).catch(function (g) {
        if (lost(g.e)) forget(g.d);
        throw g.e;
      });
    });
  }

  window.mimiStore = {
    get: function (k) {
      return tx('readonly', function (s) { return s.get(k); })
        .then(function (v) { return v === undefined ? null : v; });
    },
    put: function (k, v) {
      return tx('readwrite', function (s) { return s.put(v, k); }).then(function () { return true; });
    },
    del: function (k) {
      return tx('readwrite', function (s) { return s.delete(k); }).then(function () { return true; });
    },
    // Bản web 03/12/2026: giữ khoá [name] (Web Locks) tới khi đóng trang. true = trang này giữ được; false = một thẻ
    // MiMi khác đang giữ (hai thẻ cùng ghi Kho tri thức AI sẽ đè nhau). Trình duyệt không có Web Locks: true.
    holdLock: function (name) {
      if (!navigator.locks || !navigator.locks.request) return Promise.resolve(true);
      return new Promise(function (resolve) {
        navigator.locks.request(name, { ifAvailable: true }, function (lock) {
          if (!lock) { resolve(false); return null; }
          resolve(true);
          return new Promise(function () { /* giữ tới khi đóng trang */ });
        }).catch(function () { resolve(true); });
      });
    },
    // Bản web 03/12/2026 (ổ ảo của Kho tri thức AI): nhiều khoá ghi/xoá trong MỘT giao dịch. json = {p:{khoá:giá trị}, d:[khoá]}.
    batch: function (json) {
      var o = JSON.parse(json);
      return tx('readwrite', function (s) {
        Object.keys(o.p || {}).forEach(function (k) { s.put(o.p[k], k); });
        (o.d || []).forEach(function (k) { s.delete(k); });
        return null;
      }).then(function () { return true; });
    },
    // Bản web 04/12/2026 (Kho lưu trữ như Windows): nội dung tệp (ảnh, video, âm thanh) ĐÃ KHOÁ, cất dạng byte
    // từng khúc ≤ 1 MB (không base64, không giữ cả tệp trong bộ nhớ).
    putBytes: function (k, u8) {
      return tx('readwrite', function (s) { return s.put(u8, k); }).then(function () { return true; });
    },
    getBytes: function (k) {
      return tx('readonly', function (s) { return s.get(k); }).then(function (v) {
        if (v === undefined || v === null) return null;
        if (v instanceof Uint8Array) return v;
        if (v instanceof ArrayBuffer) return new Uint8Array(v);
        return null;
      });
    },
    // Đã dùng / tối đa (byte) của trang này, theo trình duyệt. "usage,quota" hoặc "" khi không biết.
    estimate: function () {
      if (!navigator.storage || !navigator.storage.estimate) return Promise.resolve('');
      return navigator.storage.estimate().then(function (e) {
        return (e && typeof e.usage === 'number' && typeof e.quota === 'number') ? (e.usage + ',' + e.quota) : '';
      }, function () { return ''; });
    },
    // Tải về một tệp ghép từ nhiều khúc byte (bản sao lưu toàn bộ, tệp xuất ra). parts: mảng Uint8Array.
    downloadParts: function (name, parts, mime) {
      try {
        var blob = new Blob(parts, { type: mime || 'application/octet-stream' });
        var a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = name;
        document.body.appendChild(a);
        a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 120000);
        return true;
      } catch (e) {
        return false;
      }
    },
    // Bản web 04/12/2026: nhập bản sao lưu xong thì nạp lại trang (ổ đĩa ảo trong bộ nhớ đang là bản cũ).
    reload: function () {
      try { window.location.reload(); return true; } catch (e) { return false; }
    },
    // Mở ảnh/âm thanh/video/PDF (đã mở khoá trong MiMi) bằng trình xem của máy, trong thẻ mới.
    openParts: function (parts, mime) {
      try {
        var url = URL.createObjectURL(new Blob(parts, { type: mime || 'application/octet-stream' }));
        var w = window.open(url, '_blank');
        setTimeout(function () { URL.revokeObjectURL(url); }, 600000);
        return !!w;
      } catch (e) {
        return false;
      }
    },
    keys: function (prefix) {
      return tx('readonly', function (s) {
        return s.getAllKeys(IDBKeyRange.bound(prefix, prefix + '￿'));
      }).then(function (a) { return (a || []).join('\n'); });
    },
    persist: function () {
      if (navigator.storage && navigator.storage.persist) {
        return navigator.storage.persist().catch(function () { return false; });
      }
      return Promise.resolve(false);
    },
    // KT-20261202-78: trình duyệt có hứa giữ dữ liệu lâu dài không (không hỏi người dùng), MiMi có đang mở
    // từ Màn hình chính không, có phải iPhone/iPad (Safari) không. Trả về chữ 3 ký tự: "p"/"-", "s"/"-", "i"/"-".
    storageState: function () {
      var standalone = false;
      try {
        standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
          navigator.standalone === true;
      } catch (e) { standalone = false; }
      var ios = typeof navigator.standalone === 'boolean';
      var p = (navigator.storage && navigator.storage.persisted)
        ? navigator.storage.persisted().catch(function () { return false; })
        : Promise.resolve(false);
      return p.then(function (ok) {
        return (ok === true ? 'p' : '-') + (standalone ? 's' : '-') + (ios ? 'i' : '-');
      });
    },
    // PBKDF2-HMAC-SHA256 bằng WebCrypto của trình duyệt (đúng chuẩn, nhanh, mọi trình duyệt). Vào/ra base64.
    pbkdf2: function (secretB64, saltB64, iterations, length) {
      function dec(b) { var s = atob(b), u = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; }
      var secret = dec(secretB64);
      return crypto.subtle.importKey('raw', secret, 'PBKDF2', false, ['deriveBits']).then(function (key) {
        secret.fill(0);
        return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: dec(saltB64), iterations: iterations }, key, length * 8);
      }).then(function (bits) {
        var u = new Uint8Array(bits), s = '';
        for (var i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
        return btoa(s);
      });
    },
    // AES-256-GCM bằng WebCrypto (thẻ 128 bit nối sau bản mã, giống cipherlib). enc=true: khoá; false: mở.
    aesGcm: function (enc, key, iv, data, aad) {
      return crypto.subtle.importKey('raw', key, 'AES-GCM', false, [enc ? 'encrypt' : 'decrypt']).then(function (k) {
        var alg = { name: 'AES-GCM', iv: iv, additionalData: aad, tagLength: 128 };
        return enc ? crypto.subtle.encrypt(alg, k, data) : crypto.subtle.decrypt(alg, k, data);
      }).then(function (b) { return new Uint8Array(b); });
    },
    // Bản web 03/12/2026: bảng Chia sẻ của máy (iPhone/iPad: Zalo, Tin nhắn, Mail...). Phải gọi ngay trong lúc
    // anh chạm nút (Safari đòi). canShare: máy có bảng Chia sẻ không. share → 'ok' | 'cancel' | 'no'.
    canShare: function () {
      return !!(navigator.share);
    },
    share: function (title, text, file, mime, name) {
      if (!navigator.share) return Promise.resolve('no');
      var data = { title: title, text: text };
      try {
        if (file && typeof File === 'function') {
          var f = new File([file], name, { type: mime });
          if (navigator.canShare && navigator.canShare({ files: [f] })) data.files = [f];
        }
      } catch (e) { /* không chia sẻ được tệp: chỉ chia sẻ chữ */ }
      try {
        return navigator.share(data).then(function () { return 'ok'; }, function (e) {
          return (e && e.name === 'AbortError') ? 'cancel' : 'no';
        });
      } catch (e) {
        return Promise.resolve('no');
      }
    },
    // Bản web 04/12/2026 ("Gửi / Chia sẻ" một tệp của Kho lưu trữ): bảng Chia sẻ của máy với ĐÚNG tệp đó.
    // Gọi ngay trong cú bấm. Trả 'ok' | 'cancel' | 'nofile' (máy không chia sẻ được loại tệp này) | 'no'.
    shareFile: function (file, mime, name) {
      if (!navigator.share || typeof File !== 'function') return Promise.resolve('no');
      var f;
      try {
        f = new File([file], name, { type: mime || 'application/octet-stream' });
        if (!navigator.canShare || !navigator.canShare({ files: [f] })) return Promise.resolve('nofile');
      } catch (e) {
        return Promise.resolve('nofile');
      }
      try {
        return navigator.share({ files: [f], title: name }).then(function () { return 'ok'; }, function (e) {
          return (e && e.name === 'AbortError') ? 'cancel' : 'no';
        });
      } catch (e) {
        return Promise.resolve('no');
      }
    },
    downloadText: function (name, text) {
      try {
        var blob = new Blob([text], { type: 'application/json' });
        var a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = name;
        document.body.appendChild(a);
        a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 60000);
        return true;
      } catch (e) {
        return false;
      }
    }
  };
})();
