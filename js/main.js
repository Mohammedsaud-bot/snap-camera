// Entry point: wire modules together, start screen, first-run guide, offline support.
import { S, set } from './state.js';
import { $ } from './ui.js';
import { start, resumeAudio, toggleTorch, flip } from './camera.js';
import { initSettings } from './settings.js';
import { initControls, Headset } from './controls.js';
import { initReview } from './review.js';

initSettings();
initControls();
initReview();
$('torch').addEventListener('click', toggleTorch);
$('flip').addEventListener('click', flip);

// ---------- start ----------
let opening = false;
async function open() {
  if (opening || $('gate').hidden) return;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { $('gerr').textContent = 'افتح التطبيق من كروم'; return; }
  opening = true; $('go').disabled = true; $('gerr').textContent = '';
  if (S.headset) Headset.on();
  try {
    await start(); $('gate').hidden = true; resumeAudio();
    if (!S.coached) coach.show();
  } catch (e) { $('gerr').textContent = 'ما قدرت أفتح الكاميرا. اسمح لكروم يستخدم الكاميرا والمايك من إعدادات الموقع.'; } finally { opening = false; $('go').disabled = false; }
}
$('go').addEventListener('click', open);
if (S.quick && navigator.permissions) navigator.permissions.query({ name: 'camera' }).then(p => { if (p.state === 'granted') open(); }).catch(() => { });

// ---------- first-run guide: the gestures nobody would find alone ----------
const STEPS = [
  ['👆', 'صورة وفيديو بزر واحد', 'اضغط ضغطة للصورة، واضغط مطوّل للفيديو مثل السناب.'],
  ['☝️⬆️', 'قرّب وأنت تصور', 'وأنت ضاغط على زر التصوير، اسحب إصبعك لفوق.'],
  ['👈👉', 'الفلاتر', 'اسحب يمين ويسار على الشاشة عشان تغيّر الفلتر.'],
  ['👆👆', 'قلب الكاميرا والتركيز', 'اضغط على أي مكان يركّز عليه، واضغط مرتين تنقلب الكاميرا.'],
  ['📤', 'أرسل للسناب', 'بعد التصوير اضغط الزر الأصفر، واختر سناب شات.'],
];
const coach = {
  i: 0,
  show() { this.i = 0; this.draw(); $('coach').hidden = false; $('cNext').focus(); },
  draw() {
    const [g, t, p] = STEPS[this.i];
    $('cGest').textContent = g; $('cTitle').textContent = t; $('cText').textContent = p;
    $('cDots').textContent = ''; STEPS.forEach((_, k) => { const d = document.createElement('i'); if (k === this.i) d.className = 'on'; $('cDots').append(d); });
    $('cNext').textContent = this.i === STEPS.length - 1 ? 'يلا نصور' : 'التالي';
  },
  close() { $('coach').hidden = true; set('coached', true); },
};
$('cNext').addEventListener('click', () => { if (coach.i < STEPS.length - 1) { coach.i++; coach.draw(); } else coach.close(); });
$('cSkip').addEventListener('click', () => coach.close());
addEventListener('coach', () => coach.show());

// Android back button: close what is open first
window.__back = () => {
  if (!$('review').hidden) { $('close').click(); return true; }
  const open = document.querySelector('.sheet.open'); if (open) { $('scrim').click(); return true; }
  if (!$('coach').hidden) { $('cSkip').click(); return true; }
  return false;
};

// the Android app serves files itself; the service worker is only for the website
try { if (window.SnapNative) SnapNative.ready(); } catch (e) { }
if ('serviceWorker' in navigator && !window.SnapNative) navigator.serviceWorker.register('sw.js').catch(() => { });
