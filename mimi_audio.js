// MiMi V1.2 Web (04/12/2026, lệnh anh Việt 08:55 — bản web đủ như Windows, phần (b) ghi âm + nghe):
// ghi âm bằng micro của trình duyệt NGAY TRONG MiMi, một mã cho máy tính Windows, Mac, iPhone, iPad, Android.
// Ghi ra tệp WAV (16 bit, 1 kênh, ~22–24 kHz) — cùng loại tệp với bản ghi âm của MiMi Windows, máy nào
// cũng phát được. Không gửi gì ra mạng, không lưu gì ở đây: MiMi khoá bản ghi rồi mới cất.
(function () {
  'use strict';

  var AC = window.AudioContext || window.webkitAudioContext;

  function canRecord() {
    return !!(window.isSecureContext && navigator.mediaDevices && navigator.mediaDevices.getUserMedia && AC);
  }

  // Lỗi của trình duyệt → một chữ MiMi hiểu: denied, nomic, busy, unsupported, failed.
  function reason(e) {
    var n = e && e.name;
    if (n === 'NotAllowedError' || n === 'SecurityError' || n === 'PermissionDeniedError') return 'denied';
    if (n === 'NotFoundError' || n === 'OverconstrainedError' || n === 'DevicesNotFoundError') return 'nomic';
    if (n === 'NotReadableError' || n === 'TrackStartError' || n === 'AbortError') return 'busy';
    return 'failed';
  }

  // ------------------------------------------------------------------ ghi âm
  var rec = null; // {ctx, stream, src, proc, mute, chunks, samples, peak, factor, rate, acc, accN}

  function release(r) {
    if (!r) return;
    try { if (r.proc) { r.proc.onaudioprocess = null; r.proc.disconnect(); } } catch (e) { /* đã ngắt */ }
    try { if (r.src) r.src.disconnect(); } catch (e) { /* đã ngắt */ }
    try { if (r.mute) r.mute.disconnect(); } catch (e) { /* đã ngắt */ }
    if (r.stream) r.stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) { /* đã dừng */ } });
    try { if (r.ctx && r.ctx.state !== 'closed') r.ctx.close(); } catch (e) { /* đã đóng */ }
  }

  // Bắt đầu ghi. Phải gọi NGAY trong lúc anh bấm nút (iPhone/iPad chỉ cho bật tiếng khi có cú bấm).
  // Promise: {ok:true} | {ok:false, reason}.
  function start() {
    if (!canRecord()) return Promise.resolve({ ok: false, reason: 'unsupported' });
    release(rec);
    var r = { chunks: [], samples: 0, peak: 0, acc: 0, accN: 0, cancelled: false };
    rec = r;
    try {
      r.ctx = new AC();
      if (r.ctx.resume) r.ctx.resume();
    } catch (e) {
      rec = null;
      return Promise.resolve({ ok: false, reason: 'failed' });
    }
    // 44,1 kHz → 22,05 kHz; 48 kHz → 24 kHz: đủ rõ tiếng nói và nhạc, tệp nhỏ bằng nửa.
    r.factor = Math.max(1, Math.floor(r.ctx.sampleRate / 22050));
    r.rate = Math.round(r.ctx.sampleRate / r.factor);
    return navigator.mediaDevices.getUserMedia({ audio: true, video: false }).then(function (stream) {
      if (r.cancelled || rec !== r) {
        stream.getTracks().forEach(function (t) { t.stop(); });
        return { ok: false, reason: 'cancel' };
      }
      r.stream = stream;
      r.src = r.ctx.createMediaStreamSource(stream);
      r.proc = r.ctx.createScriptProcessor(4096, 1, 1);
      r.mute = r.ctx.createGain();
      r.mute.gain.value = 0; // không phát tiếng micro ra loa (tránh hú)
      r.proc.onaudioprocess = function (ev) { take(r, ev.inputBuffer.getChannelData(0)); };
      r.src.connect(r.proc);
      r.proc.connect(r.mute);
      r.mute.connect(r.ctx.destination);
      if (r.ctx.state === 'suspended' && r.ctx.resume) r.ctx.resume();
      return { ok: true };
    }).catch(function (e) {
      release(r);
      if (rec === r) rec = null;
      return { ok: false, reason: reason(e) };
    });
  }

  // Gom [factor] mẫu thành một (trung bình), đổi ra số 16 bit, nhớ mức to nhất.
  function take(r, data) {
    var f = r.factor, out = new Int16Array(Math.ceil((data.length + r.accN) / f)), n = 0;
    for (var i = 0; i < data.length; i++) {
      r.acc += data[i];
      if (++r.accN === f) {
        var s = r.acc / f;
        if (s > 1) s = 1; else if (s < -1) s = -1;
        var v = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
        var a = v < 0 ? -v : v;
        if (a > r.peak) r.peak = a;
        out[n++] = v;
        r.acc = 0;
        r.accN = 0;
      }
    }
    if (n) {
      r.chunks.push(n === out.length ? out : out.subarray(0, n));
      r.samples += n;
    }
  }

  function wav(r) {
    var bytes = r.samples * 2, buf = new ArrayBuffer(44 + bytes), d = new DataView(buf);
    function txt(o, s) { for (var i = 0; i < s.length; i++) d.setUint8(o + i, s.charCodeAt(i)); }
    txt(0, 'RIFF'); d.setUint32(4, 36 + bytes, true); txt(8, 'WAVE');
    txt(12, 'fmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true);
    d.setUint32(24, r.rate, true); d.setUint32(28, r.rate * 2, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true);
    txt(36, 'data'); d.setUint32(40, bytes, true);
    var o = 44;
    r.chunks.forEach(function (c) {
      new Int16Array(buf, o, c.length).set(c);
      o += c.length * 2;
    });
    return new Uint8Array(buf);
  }

  // Dừng, trả tệp WAV. Promise: {ok:true, wav:Uint8Array, peak:0..32767, seconds} | {ok:false, reason}.
  function stop() {
    var r = rec;
    rec = null;
    if (!r) return Promise.resolve({ ok: false, reason: 'failed' });
    release(r);
    if (!r.samples) return Promise.resolve({ ok: false, reason: 'empty' });
    var out = wav(r);
    r.chunks = [];
    return Promise.resolve({ ok: true, wav: out, peak: r.peak, seconds: r.samples / r.rate });
  }

  // Bỏ bản đang ghi.
  function cancel() {
    var r = rec;
    rec = null;
    if (r) {
      r.cancelled = true;
      r.chunks = [];
      release(r);
    }
  }

  // ------------------------------------------------------------------ nghe
  // Một máy phát dùng chung. iPhone/iPad chỉ cho phát khi có cú bấm: [prime] gọi ngay lúc bấm "Nghe"
  // (trước khi MiMi mở khoá tệp), máy phát được "mở khoá" để phát được sau đó.
  var player = null, url = null;
  var SILENT = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAIlYAAESsAAACABAAZGF0YQAAAAA=';

  function el() {
    if (!player) {
      player = document.createElement('audio');
      player.setAttribute('playsinline', '');
      player.preload = 'auto';
      player.id = 'mimi-audio-player';
    }
    return player;
  }

  function prime() {
    var p = el();
    if (url || !p.paused) return;
    try {
      p.src = SILENT;
      var q = p.play();
      if (q && q.catch) q.catch(function () { /* không sao: phát thật sẽ thử lại */ });
    } catch (e) { /* không sao */ }
  }

  function dropUrl() {
    if (url) { URL.revokeObjectURL(url); url = null; }
  }

  // Phát [bytes] (Uint8Array) loại [mime]. Promise: true = đang phát; false = trình duyệt không phát được.
  function play(bytes, mime) {
    var p = el();
    try { p.pause(); } catch (e) { /* đang dừng */ }
    dropUrl();
    url = URL.createObjectURL(new Blob([bytes], { type: mime || 'audio/wav' }));
    p.src = url;
    p.currentTime = 0;
    var q;
    try { q = p.play(); } catch (e) { stopPlaying(); return Promise.resolve(false); }
    if (!q || !q.then) return Promise.resolve(true);
    return q.then(function () { return true; }, function () { stopPlaying(); return false; });
  }

  function isPlaying() {
    return !!(player && url && !player.paused && !player.ended);
  }

  function stopPlaying() {
    if (player) {
      try { player.pause(); } catch (e) { /* đang dừng */ }
      player.removeAttribute('src');
      try { player.load(); } catch (e) { /* không sao */ }
    }
    dropUrl();
  }

  window.mimiAudio = {
    canRecord: canRecord, start: start, stop: stop, cancel: cancel,
    prime: prime, play: play, isPlaying: isPlaying, stopPlaying: stopPlaying,
  };
})();
