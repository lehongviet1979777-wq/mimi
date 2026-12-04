// MiMi V1.2 Web (04/12/2026, phần (c) video; anh Việt chọn A: nút "Quay bằng camera" ngay trong MiMi).
// Một mã cho máy tính Windows, Mac, iPhone, iPad, Android:
//  - record(): mở camera + micro của trình duyệt, màn phủ lên MiMi với nút to: Bắt đầu quay, Dừng quay,
//    Đổi camera, Huỷ; quay xong xem lại ngay: Dùng video này / Quay lại. Video nằm trong trình duyệt (Blob),
//    MiMi đọc từng khúc bằng read() rồi khoá và cất; drop() bỏ bản trong trình duyệt.
//  - Xem video đã lưu: openPlayer() → append() từng khúc đã mở khoá → show() mở màn xem có nút Đóng.
// Ưu tiên MP4 (H.264 + AAC): iPhone, iPad, Android, Windows, Mac đều phát được. Trình duyệt không ghi được
// MP4 thì ghi WebM. Không gửi gì ra mạng.
(function () {
  'use strict';

  var MAX_SECONDS = 30 * 60; // quay tối đa 30 phút một lần (≈ 600 MB ở 2,5 Mb/s)
  var TYPES = [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4;codecs=avc1,mp4a',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];

  function hasCamera() {
    return !!(window.isSecureContext && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  }

  function pickType() {
    if (!window.MediaRecorder) return null;
    if (!MediaRecorder.isTypeSupported) return '';
    for (var i = 0; i < TYPES.length; i++) {
      try { if (MediaRecorder.isTypeSupported(TYPES[i])) return TYPES[i]; } catch (e) { /* thử loại sau */ }
    }
    return '';
  }

  function canRecord() {
    return hasCamera() && pickType() !== null;
  }

  function extOf(mime) {
    return /webm/i.test(mime || '') ? 'webm' : 'mp4';
  }

  function reason(e) {
    var n = e && e.name;
    if (n === 'NotAllowedError' || n === 'SecurityError' || n === 'PermissionDeniedError') return 'denied';
    if (n === 'NotFoundError' || n === 'OverconstrainedError' || n === 'DevicesNotFoundError') return 'nocamera';
    if (n === 'NotReadableError' || n === 'TrackStartError' || n === 'AbortError') return 'busy';
    return 'failed';
  }

  function el(tag, css, text) {
    var d = document.createElement(tag);
    if (css) d.style.cssText = css;
    if (text != null) d.textContent = text;
    return d;
  }

  function labels(json) {
    var L = {};
    try { L = JSON.parse(json) || {}; } catch (e) { /* chữ mặc định */ }
    return function (k, d) { return L[k] || d; };
  }

  var FONT = '-apple-system,"Segoe UI",Roboto,sans-serif';
  var BTN = 'font:700 22px/1.2 ' + FONT + ';min-height:64px;min-width:150px;' +
    'padding:12px 22px;border-radius:16px;border:3px solid #fff;cursor:pointer;margin:6px;';
  var MAIN = BTN + 'background:#fff;color:#081E4B;';
  var REC = BTN + 'background:#C62828;color:#fff;';
  var SIDE = BTN + 'background:rgba(8,30,75,.85);color:#fff;';

  function overlay(id) {
    var root = el('div', 'position:fixed;inset:0;z-index:2147483647;background:#000;display:flex;' +
      'flex-direction:column;align-items:stretch;justify-content:stretch;');
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.id = id;
    var stage = el('div', 'flex:1;position:relative;min-height:0;display:flex;align-items:center;justify-content:center;');
    var bar = el('div', 'display:flex;flex-wrap:wrap;justify-content:center;align-items:center;padding:12px 8px ' +
      'calc(12px + env(safe-area-inset-bottom));background:#040F2C;');
    root.appendChild(stage);
    root.appendChild(bar);
    return { root: root, stage: stage, bar: bar };
  }

  function two(n) { return (n < 10 ? '0' : '') + n; }
  function clock(s) { s = Math.floor(s); return two(Math.floor(s / 60)) + ':' + two(s % 60); }

  // ------------------------------------------------------------------ quay
  var clips = {}, nextId = 1;

  // Một lần quay. labelsJson: {start, stop, use, again, cancel, flip, starting, recording}.
  // Promise: {ok:true, id, size, mime, ext, seconds} | {ok:false, reason:'cancel'|'denied'|'nocamera'|'busy'|'unsupported'|'failed'}.
  function record(labelsJson) {
    var t = labels(labelsJson);
    var type = pickType();
    if (!hasCamera() || type === null) return Promise.resolve({ ok: false, reason: 'unsupported' });

    return new Promise(function (resolve) {
      var stream = null, facing = 'user', cams = 0, done = false;
      var rec = null, chunks = [], began = 0, timer = null, clip = null, reviewUrl = null, recMime = type;
      var prevOverflow = document.body.style.overflow;
      var o = overlay('mimi-video');

      var live = el('video', 'max-width:100%;max-height:100%;width:100%;height:100%;object-fit:contain;background:#000;');
      live.setAttribute('playsinline', '');
      live.setAttribute('autoplay', '');
      live.muted = true; // không phát tiếng micro ra loa khi đang quay (tránh hú)
      var review = el('video', 'display:none;max-width:100%;max-height:100%;width:100%;height:100%;object-fit:contain;background:#000;');
      review.setAttribute('playsinline', '');
      review.controls = true;
      review.id = 'mimi-video-review';
      var msg = el('div', 'position:absolute;left:0;right:0;top:40%;text-align:center;color:#fff;' +
        'font:600 22px/1.4 ' + FONT + ';padding:0 20px;', t('starting', 'Đang mở camera…'));
      var badge = el('div', 'display:none;position:absolute;left:12px;top:calc(12px + env(safe-area-inset-top));' +
        'background:#C62828;color:#fff;border-radius:12px;padding:6px 14px;font:700 22px/1.3 ' + FONT + ';');
      badge.id = 'mimi-video-clock';
      o.stage.appendChild(live);
      o.stage.appendChild(review);
      o.stage.appendChild(msg);
      o.stage.appendChild(badge);

      var bStart = el('button', REC, '● ' + t('start', 'Bắt đầu quay'));
      var bStop = el('button', REC + 'display:none;', '■ ' + t('stop', 'Dừng quay'));
      var bUse = el('button', MAIN + 'display:none;', t('use', 'Dùng video này'));
      var bAgain = el('button', SIDE + 'display:none;', t('again', 'Quay lại'));
      var bFlip = el('button', SIDE + 'display:none;', t('flip', 'Đổi camera'));
      var bCancel = el('button', SIDE, t('cancel', 'Huỷ'));
      bStart.id = 'mimi-video-start';
      bStop.id = 'mimi-video-stop';
      bUse.id = 'mimi-video-use';
      bAgain.id = 'mimi-video-again';
      bFlip.id = 'mimi-video-flip';
      bCancel.id = 'mimi-video-cancel';
      [bStart, bStop, bUse, bAgain, bFlip, bCancel].forEach(function (b) { b.type = 'button'; o.bar.appendChild(b); });
      bStart.disabled = true;

      function stopStream() {
        if (stream) stream.getTracks().forEach(function (tr) { try { tr.stop(); } catch (e) { /* đã dừng */ } });
        stream = null;
        live.srcObject = null;
      }

      function dropReview() {
        try { review.pause(); } catch (e) { /* đang dừng */ }
        review.removeAttribute('src');
        try { review.load(); } catch (e) { /* không sao */ }
        if (reviewUrl) { URL.revokeObjectURL(reviewUrl); reviewUrl = null; }
      }

      function finish(result) {
        if (done) return;
        done = true;
        if (timer) clearInterval(timer);
        if (rec && rec.state !== 'inactive') { rec.ondataavailable = null; rec.onstop = null; try { rec.stop(); } catch (e) { /* đã dừng */ } }
        rec = null;
        chunks = [];
        stopStream();
        dropReview();
        document.removeEventListener('keydown', onKey, true);
        if (o.root.parentNode) o.root.parentNode.removeChild(o.root);
        document.body.style.overflow = prevOverflow;
        resolve(result);
      }

      function onKey(e) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish({ ok: false, reason: 'cancel' }); }
      }

      function show(state) {
        // state: live | recording | review
        live.style.display = state === 'review' ? 'none' : '';
        review.style.display = state === 'review' ? '' : 'none';
        bStart.style.display = state === 'live' ? '' : 'none';
        bFlip.style.display = state === 'live' && cams > 1 ? '' : 'none';
        bStop.style.display = state === 'recording' ? '' : 'none';
        badge.style.display = state === 'recording' ? '' : 'none';
        bUse.style.display = state === 'review' ? '' : 'none';
        bAgain.style.display = state === 'review' ? '' : 'none';
        bCancel.style.display = state === 'recording' ? 'none' : '';
      }

      function open(withAudio) {
        var want = {
          video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: withAudio,
        };
        return navigator.mediaDevices.getUserMedia(want).catch(function (e) {
          // Máy không có micro: vẫn quay được hình (không tiếng).
          if (withAudio && e && (e.name === 'NotFoundError' || e.name === 'DevicesNotFoundError')) return open(false);
          throw e;
        });
      }

      function start() {
        stopStream();
        bStart.disabled = true;
        msg.style.display = '';
        return open(true).then(function (s) {
          if (done) { s.getTracks().forEach(function (tr) { tr.stop(); }); return; }
          stream = s;
          var tr = s.getVideoTracks()[0];
          var st = tr && tr.getSettings ? tr.getSettings() : {};
          live.style.transform = st.facingMode === 'environment' ? '' : 'scaleX(-1)';
          live.srcObject = s;
          var p = live.play();
          if (p && p.catch) p.catch(function () { /* hiện khung khi có hình */ });
          return navigator.mediaDevices.enumerateDevices ? navigator.mediaDevices.enumerateDevices() : [];
        }).then(function (list) {
          if (done || !list) return;
          cams = list.filter(function (d) { return d.kind === 'videoinput'; }).length;
          show('live');
        }).catch(function (e) {
          finish({ ok: false, reason: reason(e) });
        });
      }

      function ready() { msg.style.display = 'none'; if (!rec) bStart.disabled = false; }
      live.addEventListener('playing', ready);
      live.addEventListener('loadeddata', ready);

      bCancel.onclick = function () { finish({ ok: false, reason: 'cancel' }); };
      bFlip.onclick = function () { facing = facing === 'environment' ? 'user' : 'environment'; start(); };

      bStart.onclick = function () {
        if (!stream || rec) return;
        var opts = { videoBitsPerSecond: 2500000, audioBitsPerSecond: 128000 };
        if (type) opts.mimeType = type;
        try {
          rec = new MediaRecorder(stream, opts);
        } catch (e) {
          try { rec = new MediaRecorder(stream); } catch (e2) { finish({ ok: false, reason: 'unsupported' }); return; }
        }
        chunks = [];
        recMime = rec.mimeType || type || 'video/mp4';
        rec.ondataavailable = function (ev) { if (ev.data && ev.data.size) chunks.push(ev.data); };
        rec.onstop = function () {
          if (done) return;
          if (timer) { clearInterval(timer); timer = null; }
          var seconds = (Date.now() - began) / 1000;
          var mime = (rec && rec.mimeType) || recMime;
          var blob = new Blob(chunks, { type: mime.split(';')[0] });
          chunks = [];
          rec = null;
          if (!blob.size) { show('live'); bStart.disabled = false; return; }
          clip = { blob: blob, mime: blob.type || 'video/mp4', seconds: seconds };
          stopStream(); // tắt camera trong lúc xem lại
          dropReview();
          reviewUrl = URL.createObjectURL(blob);
          review.src = reviewUrl;
          show('review');
        };
        rec.onerror = function () { finish({ ok: false, reason: 'failed' }); };
        began = Date.now();
        badge.textContent = '● ' + t('recording', 'Đang quay') + ' 00:00';
        timer = setInterval(function () {
          var s = (Date.now() - began) / 1000;
          badge.textContent = '● ' + t('recording', 'Đang quay') + ' ' + clock(s);
          if (s >= MAX_SECONDS && rec && rec.state === 'recording') rec.stop();
        }, 500);
        try {
          rec.start(1000);
        } catch (e) {
          finish({ ok: false, reason: 'failed' });
          return;
        }
        show('recording');
      };

      bStop.onclick = function () {
        if (rec && rec.state === 'recording') { bStop.disabled = true; rec.stop(); }
      };

      bAgain.onclick = function () {
        clip = null;
        dropReview();
        bStop.disabled = false;
        start();
      };

      bUse.onclick = function () {
        var c = clip;
        if (!c) return;
        var id = 'v' + (nextId++);
        clips[id] = c.blob;
        finish({ ok: true, id: id, size: c.blob.size, mime: c.mime, ext: extOf(c.mime), seconds: c.seconds });
      };

      document.addEventListener('keydown', onKey, true);
      document.body.style.overflow = 'hidden';
      document.body.appendChild(o.root);
      start();
    });
  }

  // Đọc khúc [start, end) của video vừa quay. Promise<Uint8Array>.
  function read(id, start, end) {
    var b = clips[id];
    if (!b) return Promise.reject(new Error('missing'));
    return b.slice(start, end).arrayBuffer().then(function (buf) { return new Uint8Array(buf); });
  }

  function drop(id) { delete clips[id]; }

  // ------------------------------------------------------------------ xem
  var players = {};

  function openPlayer() {
    var id = 'p' + (nextId++);
    players[id] = [];
    return id;
  }

  function append(id, bytes) {
    var parts = players[id];
    if (parts) parts.push(bytes.slice ? bytes.slice() : bytes);
  }

  function closePlayer(id) { delete players[id]; }

  // Mở màn xem. labelsJson: {close, cannot}. Promise khi anh bấm Đóng: {ok:true} | {ok:false, reason:'format'}.
  function show(id, mime, labelsJson) {
    var t = labels(labelsJson);
    var parts = players[id];
    delete players[id];
    if (!parts) return Promise.resolve({ ok: false, reason: 'failed' });
    var blob = new Blob(parts, { type: mime || 'video/mp4' });
    parts = null;
    return new Promise(function (resolve) {
      var url = URL.createObjectURL(blob), failed = false, done = false;
      var prevOverflow = document.body.style.overflow;
      var o = overlay('mimi-video-player');
      var v = el('video', 'max-width:100%;max-height:100%;width:100%;height:100%;object-fit:contain;background:#000;');
      v.setAttribute('playsinline', '');
      v.controls = true;
      v.preload = 'auto';
      v.id = 'mimi-video-watch';
      var msg = el('div', 'display:none;position:absolute;left:0;right:0;top:40%;text-align:center;color:#fff;' +
        'font:600 22px/1.4 ' + FONT + ';padding:0 20px;', t('cannot', 'Trình duyệt này chưa phát được video này.'));
      msg.id = 'mimi-video-cannot';
      o.stage.appendChild(v);
      o.stage.appendChild(msg);
      var bClose = el('button', MAIN, t('close', 'Đóng'));
      bClose.type = 'button';
      bClose.id = 'mimi-video-close';
      o.bar.appendChild(bClose);

      function finish() {
        if (done) return;
        done = true;
        try { v.pause(); } catch (e) { /* đang dừng */ }
        v.removeAttribute('src');
        try { v.load(); } catch (e) { /* không sao */ }
        URL.revokeObjectURL(url);
        document.removeEventListener('keydown', onKey, true);
        if (o.root.parentNode) o.root.parentNode.removeChild(o.root);
        document.body.style.overflow = prevOverflow;
        resolve(failed ? { ok: false, reason: 'format' } : { ok: true });
      }
      function onKey(e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(); } }

      v.addEventListener('error', function () { failed = true; v.style.display = 'none'; msg.style.display = ''; });
      bClose.onclick = finish;
      document.addEventListener('keydown', onKey, true);
      document.body.style.overflow = 'hidden';
      document.body.appendChild(o.root);
      v.src = url;
      var p = v.play();
      if (p && p.catch) p.catch(function () { /* iPhone: anh bấm nút phát của khung video */ });
    });
  }

  window.mimiVideo = {
    canRecord: canRecord, record: record, read: read, drop: drop,
    openPlayer: openPlayer, append: append, closePlayer: closePlayer, show: show,
  };
})();
