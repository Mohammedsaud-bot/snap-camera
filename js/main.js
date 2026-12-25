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
async function open() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { $('gerr').textContent = 'افتح التطبيق من كروم'; return; }
  if (S.headset) Headset.on();
  try {
    await start(); $('gate').hidden = true; resumeAudio();
    if (!S.coached) coach.show();
  } catch (e) { $('gerr').textContent = 'ما قدرت أفتح الكاميرا. اسمح لكروم يستخدم الكاميرا والمايك من إعدادات الموقع.'; }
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

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });
