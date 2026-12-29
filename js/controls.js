// Interaction: shutter (tap/hold/slide), viewfinder gestures, hardware & headset buttons, level.
import { S } from './state.js';
import { $, toast, haptic } from './ui.js';
import { cam, setZoom, focusAt, flip } from './camera.js';
import { takePhoto, startBurst, stopBurst, bursting, setTilt } from './capture.js';
import { startRec, stopRec, isRecording, rec } from './record.js';
import { reviewOpen } from './review.js';
import { stepFilter } from './settings.js';

const HOLD_MS = 320;
const ready = () => !!cam.track && !reviewOpen() && $('coach').hidden;

// one capture controller used by the screen shutter, keys and headset
const capture = {
  timer: 0, holding: false,
  press() {
    if (isRecording() && !this.holding) { stopRec(); return false; }
    this.holding = false;
    this.timer = setTimeout(() => {
      this.timer = 0;
      this.holding = S.burst ? startBurst() : startRec();
      if (this.holding && !S.burst) $('lock').hidden = false;
    }, HOLD_MS);
    return true;
  },
  release() {
    if (this.timer) { clearTimeout(this.timer); this.timer = 0; takePhoto(); return; }
    if (bursting()) { this.holding = false; stopBurst(); return; }
    if (this.holding) { this.holding = false; if (!rec.locked) stopRec(); }
  },
  cancel() {
    if (this.timer) { clearTimeout(this.timer); this.timer = 0; }
    if (bursting()) { this.holding = false; stopBurst(); return; }
    if (this.holding && !rec.locked) { this.holding = false; stopRec(); }
  },
};

export function initControls() {
  const shut = $('shut');
  // shutter: tap = photo, hold = video (or burst), slide up while holding = zoom
  let y0 = 0, z0 = 1;
  shut.addEventListener('contextmenu', e => e.preventDefault());
  shut.addEventListener('pointerdown', e => {
    if (!ready()) return; e.preventDefault();
    if (!capture.press()) return;
    try { shut.setPointerCapture(e.pointerId); } catch (_) { }
    y0 = e.clientY; z0 = cam.zoom;
  });
  shut.addEventListener('pointermove', e => {
    if (!capture.holding) return;
    const dy = y0 - e.clientY;
    if (dy > 8) setZoom(z0 * Math.pow(2, (dy - 8) / 110)); else if (dy < -8) setZoom(z0);
  });
  shut.addEventListener('pointerup', () => capture.release());
  shut.addEventListener('pointercancel', () => capture.cancel());
  $('lock').addEventListener('pointerdown', e => { e.preventDefault(); rec.locked = true; capture.holding = false; $('lock').hidden = true; toast('التسجيل مستمر، اضغط الزر للإيقاف'); });

  // viewfinder: pinch = zoom, swipe sideways = filter, tap = focus, double tap = flip
  const frame = $('frame'), pts = new Map();
  let pinch0 = 0, zoom0 = 1, moved = false, start = null, lastTap = 0;
  frame.addEventListener('pointerdown', e => {
    pts.set(e.pointerId, e);
    if (pts.size === 1) { moved = false; start = { x: e.clientX, y: e.clientY }; } else start = null;
    if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch0 = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); zoom0 = cam.zoom; moved = true; }
  });
  frame.addEventListener('pointermove', e => {
    if (!pts.has(e.pointerId)) return; pts.set(e.pointerId, e);
    if (pts.size === 2 && pinch0) { const [a, b] = [...pts.values()]; setZoom(zoom0 * Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) / pinch0); }
  });
  frame.addEventListener('pointerup', e => {
    const single = pts.size === 1 && !moved;
    pts.delete(e.pointerId); if (pts.size < 2) pinch0 = 0;
    if (!single || !start) return;
    const dx = e.clientX - start.x, dy = e.clientY - start.y;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) { stepFilter(dx < 0 ? 1 : -1); return; }
    const now = Date.now();
    if (now - lastTap < 300) { lastTap = 0; flip(); return; }
    lastTap = now;
    const r = frame.getBoundingClientRect();
    focusAt((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, e.clientX - r.left, e.clientY - r.top);
  });
  frame.addEventListener('pointercancel', e => { pts.delete(e.pointerId); pinch0 = 0; });

  // volume keys, Bluetooth remotes and headset keys that arrive as key events
  const KEYS = ['AudioVolumeUp', 'AudioVolumeDown', 'VolumeUp', 'VolumeDown', 'MediaPlayPause', 'MediaPlay', 'MediaPause', 'HeadsetHook', 'Camera'];
  const CODES = [24, 25, 174, 175, 183, 182, 79, 85, 126, 127, 179];
  const isKey = e => KEYS.includes(e.key) || (CODES.includes(e.keyCode) && e.key !== 'Escape') ||
    ((e.key === 'Enter' || e.key === ' ') && !document.activeElement.closest('button,input,summary,.sheet'));
  let down = false, told = false;
  addEventListener('keydown', e => {
    if (!isKey(e) || !ready()) return; e.preventDefault();
    if (!told) { told = true; toast('الزر شغّال ✓', 1500); }
    if (down) return; down = true; capture.press();
  }, true);
  addEventListener('keyup', e => { if (!isKey(e)) return; e.preventDefault(); if (!down) return; down = false; capture.release(); }, true);

  // level from the accelerometer
  let tilt = 0;
  addEventListener('devicemotion', e => {
    const g = e.accelerationIncludingGravity; if (!g || g.x == null) return;
    tilt = tilt * .8 + Math.atan2(-g.x, g.y) * 180 / Math.PI * .2; setTilt(tilt);
    const l = $('level'); if (l.hidden) return;
    l.firstElementChild.style.transform = 'rotate(' + (-tilt) + 'deg)'; l.classList.toggle('ok', Math.abs(tilt) < 1.5);
  });

  document.addEventListener('visibilitychange', () => { if (document.hidden && isRecording()) stopRec(); });
}

// headset button via Media Session: a silent track keeps the page the active media app
export const Headset = {
  a: null,
  wav() {
    const n = 8000 * 12, b = new ArrayBuffer(44 + n), v = new DataView(b), w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + n, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); w(36, 'data'); v.setUint32(40, n, true);
    new Uint8Array(b, 44).fill(128); return URL.createObjectURL(new Blob([b], { type: 'audio/wav' }));
  },
  on() {
    if (!('mediaSession' in navigator)) { toast('متصفحك ما يدعم زر السماعة'); return; }
    if (!this.a) { this.a = new Audio(this.wav()); this.a.loop = true; this.a.volume = .01; }
    this.a.play().then(() => {
      try { navigator.mediaSession.metadata = new MediaMetadata({ title: 'كاميرا 4K', artist: 'زر السماعة = تصوير' }); } catch (e) { }
      const keep = () => this.a.play().catch(() => { });
      const shot = () => { keep(); if (!ready()) return; if (isRecording()) stopRec(); else takePhoto(); };
      const vid = () => { keep(); if (!ready()) return; if (isRecording()) stopRec(); else startRec(); };
      for (const k of ['play', 'pause', 'stop']) try { navigator.mediaSession.setActionHandler(k, shot); } catch (e) { }
      for (const k of ['nexttrack', 'previoustrack']) try { navigator.mediaSession.setActionHandler(k, vid); } catch (e) { }
      navigator.mediaSession.playbackState = 'playing'; toast('زر السماعة جاهز 🎧', 1800); haptic(20);
    }).catch(() => toast('اضغط مرة ثانية عشان أشغّل زر السماعة'));
  },
  off() {
    if (this.a) this.a.pause();
    try { for (const k of ['play', 'pause', 'stop', 'nexttrack', 'previoustrack']) navigator.mediaSession.setActionHandler(k, null); } catch (e) { }
  },
};
