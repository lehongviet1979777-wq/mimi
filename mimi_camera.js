// MiMi V1.2 Web (04/12/2026, anh Việt chọn A): chụp ảnh bằng camera NGAY TRONG MiMi, cùng một mã cho
// máy tính Windows, Mac, iPhone, iPad, Android. Mở camera của trình duyệt (getUserMedia), hiện màn xem
// trực tiếp phủ lên MiMi với nút to: Chụp, Đổi camera, Huỷ; chụp xong xem lại: Dùng ảnh này / Chụp lại.
// Trả ảnh JPEG cho MiMi (MiMi khoá ảnh rồi mới cất). Không gửi gì ra mạng, không lưu gì ở đây.
(function () {
  'use strict';

  function hasCamera() {
    return !!(window.isSecureContext && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  }

  // Lỗi của trình duyệt → một chữ MiMi hiểu: denied, nocamera, busy, unsupported, failed.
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

  var BTN = 'font:700 22px/1.2 -apple-system,"Segoe UI",Roboto,sans-serif;min-height:64px;min-width:150px;' +
    'padding:12px 22px;border-radius:16px;border:3px solid #fff;cursor:pointer;margin:6px;';
  var MAIN = BTN + 'background:#fff;color:#081E4B;';
  var SIDE = BTN + 'background:rgba(8,30,75,.85);color:#fff;';

  // Một lần chụp. labels: {take, retake, use, cancel, flip, starting}. Trả Promise:
  // {ok:true, jpeg:Uint8Array, width, height} | {ok:false, reason:'cancel'|'denied'|'nocamera'|'busy'|'unsupported'|'failed'}.
  function takePhoto(labelsJson) {
    var L = {};
    try { L = JSON.parse(labelsJson) || {}; } catch (e) { /* chữ mặc định */ }
    function t(k, d) { return L[k] || d; }
    if (!hasCamera()) return Promise.resolve({ ok: false, reason: 'unsupported' });

    return new Promise(function (resolve) {
      var stream = null, facing = 'environment', cams = 0, done = false, shot = null;
      var prevOverflow = document.body.style.overflow;

      var root = el('div', 'position:fixed;inset:0;z-index:2147483647;background:#000;display:flex;' +
        'flex-direction:column;align-items:stretch;justify-content:stretch;touch-action:none;');
      root.setAttribute('role', 'dialog');
      root.setAttribute('aria-modal', 'true');
      root.id = 'mimi-camera';
      var stage = el('div', 'flex:1;position:relative;min-height:0;display:flex;align-items:center;justify-content:center;');
      var video = el('video', 'max-width:100%;max-height:100%;width:100%;height:100%;object-fit:contain;background:#000;');
      video.setAttribute('playsinline', '');
      video.setAttribute('autoplay', '');
      video.muted = true;
      var still = el('img', 'display:none;max-width:100%;max-height:100%;width:100%;height:100%;object-fit:contain;');
      still.alt = '';
      var msg = el('div', 'position:absolute;left:0;right:0;top:40%;text-align:center;color:#fff;' +
        'font:600 22px/1.4 -apple-system,"Segoe UI",Roboto,sans-serif;padding:0 20px;', t('starting', 'Đang mở camera…'));
      stage.appendChild(video);
      stage.appendChild(still);
      stage.appendChild(msg);
      var bar = el('div', 'display:flex;flex-wrap:wrap;justify-content:center;align-items:center;padding:12px 8px ' +
        'calc(12px + env(safe-area-inset-bottom));background:#040F2C;');
      var bTake = el('button', MAIN, t('take', 'Chụp'));
      var bFlip = el('button', SIDE + 'display:none;', t('flip', 'Đổi camera'));
      var bCancel = el('button', SIDE, t('cancel', 'Huỷ'));
      var bUse = el('button', MAIN + 'display:none;', t('use', 'Dùng ảnh này'));
      var bRetake = el('button', SIDE + 'display:none;', t('retake', 'Chụp lại'));
      [bTake, bUse, bRetake, bFlip, bCancel].forEach(function (b) { b.type = 'button'; bar.appendChild(b); });
      bTake.id = 'mimi-camera-take';
      bUse.id = 'mimi-camera-use';
      bRetake.id = 'mimi-camera-retake';
      bFlip.id = 'mimi-camera-flip';
      bCancel.id = 'mimi-camera-cancel';
      bTake.disabled = true;
      root.appendChild(stage);
      root.appendChild(bar);

      function stop() {
        if (stream) stream.getTracks().forEach(function (tr) { try { tr.stop(); } catch (e) { /* đã dừng */ } });
        stream = null;
        video.srcObject = null;
      }

      function finish(result) {
        if (done) return;
        done = true;
        stop();
        document.removeEventListener('keydown', onKey, true);
        if (still.src) URL.revokeObjectURL(still.src);
        if (root.parentNode) root.parentNode.removeChild(root);
        document.body.style.overflow = prevOverflow;
        resolve(result);
      }

      function onKey(e) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish({ ok: false, reason: 'cancel' }); return; }
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          if (shot) bUse.click(); else if (!bTake.disabled) bTake.click();
        }
      }

      function showLive() {
        shot = null;
        if (still.src) URL.revokeObjectURL(still.src);
        still.removeAttribute('src');
        still.style.display = 'none';
        video.style.display = '';
        bTake.style.display = '';
        bFlip.style.display = cams > 1 ? '' : 'none';
        bUse.style.display = 'none';
        bRetake.style.display = 'none';
      }

      function start() {
        stop();
        bTake.disabled = true;
        msg.style.display = '';
        var want = { video: { facingMode: { ideal: facing }, width: { ideal: 2560 }, height: { ideal: 1440 } }, audio: false };
        return navigator.mediaDevices.getUserMedia(want).then(function (s) {
          if (done) { s.getTracks().forEach(function (tr) { tr.stop(); }); return; }
          stream = s;
          var tr = s.getVideoTracks()[0];
          var st = tr && tr.getSettings ? tr.getSettings() : {};
          // Camera trước / webcam máy tính: xem như soi gương; ảnh lưu vẫn đúng chiều thật.
          video.style.transform = st.facingMode === 'environment' ? '' : 'scaleX(-1)';
          video.srcObject = s;
          var p = video.play();
          if (p && p.catch) p.catch(function () { /* autoplay bị chặn: vẫn hiện khung khi có hình */ });
          return navigator.mediaDevices.enumerateDevices ? navigator.mediaDevices.enumerateDevices() : [];
        }).then(function (list) {
          if (done || !list) return;
          cams = list.filter(function (d) { return d.kind === 'videoinput'; }).length;
          showLive();
        }).catch(function (e) {
          finish({ ok: false, reason: reason(e) });
        });
      }

      video.addEventListener('playing', function () { msg.style.display = 'none'; bTake.disabled = false; });
      video.addEventListener('loadeddata', function () { msg.style.display = 'none'; bTake.disabled = false; });

      bCancel.onclick = function () { finish({ ok: false, reason: 'cancel' }); };
      bFlip.onclick = function () { facing = facing === 'environment' ? 'user' : 'environment'; start(); };
      bRetake.onclick = function () { showLive(); };
      bTake.onclick = function () {
        var w = video.videoWidth, h = video.videoHeight;
        if (!w || !h) return;
        var c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        c.getContext('2d').drawImage(video, 0, 0, w, h);
        c.toBlob(function (blob) {
          if (!blob || done) return;
          shot = { blob: blob, width: w, height: h };
          still.src = URL.createObjectURL(blob);
          still.style.display = '';
          video.style.display = 'none';
          bTake.style.display = 'none';
          bFlip.style.display = 'none';
          bUse.style.display = '';
          bRetake.style.display = '';
        }, 'image/jpeg', 0.92);
      };
      bUse.onclick = function () {
        var s = shot;
        if (!s) return;
        bUse.disabled = true;
        s.blob.arrayBuffer().then(function (buf) {
          finish({ ok: true, jpeg: new Uint8Array(buf), width: s.width, height: s.height });
        }, function () { finish({ ok: false, reason: 'failed' }); });
      };

      document.addEventListener('keydown', onKey, true);
      document.body.style.overflow = 'hidden';
      document.body.appendChild(root);
      start();
    });
  }

  window.mimiCamera = { hasCamera: hasCamera, takePhoto: takePhoto };
})();
