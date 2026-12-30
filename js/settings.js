// Settings (built from one schema), filters, modes, PRO and MAX sheets, and paint().
import { S, set, setMany, onChange, PRESETS, presetNow, FILTERS, fstr } from './state.js';
import { $, toast, checked, pressed, el, openSheet, closeSheets, haptic } from './ui.js';
import { cam, start, applyPreview, badge } from './camera.js';
import { isRecording } from './record.js';
import { nativePhoto } from './capture.js';
import { done } from './review.js';
import { Headset } from './controls.js';

// ---------- schema ----------
const CODECS = [['H.264', ['video/mp4;codecs=avc1.640033,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a', 'video/mp4']], ['H.265', ['video/mp4;codecs=hvc1,mp4a.40.2']], ['WebM', ['video/webm;codecs=vp9,opus', 'video/webm']]];
const sup = t => window.MediaRecorder && MediaRecorder.isTypeSupported(t);
const codecOpts = CODECS.map(([n, ts]) => [ts.find(sup), n]).filter(o => o[0]);
if (!codecOpts.some(o => o[0] === S.codec)) S.codec = codecOpts[0] ? codecOpts[0][0] : '';

const SCHEMA = [
  { title: 'الجودة', items: [
    { type: 'presets' },
    { type: 'more', label: 'إعدادات متقدمة', items: [
      { k: 'res', type: 'seg', label: 'دقة الكاميرا المطلوبة', opts: [['720', '720p'], ['1080', '1080p'], ['2160', '4K']], restart: true },
      { k: 'fps', type: 'seg', label: 'الإطارات بالثانية', opts: [['24', '24'], ['30', '30'], ['60', '60']], restart: true },
      { k: 'br', type: 'seg', label: 'جودة الفيديو (Mbps)', opts: ['16', '20', '30', '33', '50', '80'].map(v => [v, v]) },
      { k: 'codec', type: 'seg', label: 'الترميز', opts: codecOpts },
    ] },
  ] },
  { title: 'الصورة', items: [
    { k: 'snap', label: 'مقاس السناب 1080×1920', desc: 'نفس مقاس السناب، من تصوير بدقة أعلى عشان يطلع أوضح' },
    { k: 'denoise', label: 'تقليل التشويش', desc: 'يخفف التشويش في الأجزاء الثابتة ويحافظ على الحركة' },
    { k: 'sharp', label: 'زيادة الحدة', desc: 'يبرز التفاصيل الدقيقة في الصور والفيديو' },
    { k: 'night', label: 'الوضع الليلي', desc: 'يدمج 8 لقطات في الظلام. ثبّت الجوال' },
    { k: 'autolevel', label: 'تعديل الميلان', desc: 'يعدّل الصورة إذا الجوال مايل' },
    { k: 'mirror', label: 'الأمامية مثل المراية', desc: 'السيلفي يطلع مثل ما تشوفه' },
  ] },
  { title: 'الفيديو', items: [
    { k: 'engine', label: 'محرك الفيديو الاحترافي', desc: 'تقليل تشويش وحدة وألوان على كرت الشاشة' },
    { k: 'dual', label: 'نسخة عرضية إضافية', desc: 'نسخة 16:9 من نفس اللقطة' },
  ] },
  { title: 'أدوات المصور (في الوضع الاحترافي)', items: [
    { k: 'hist', label: 'مخطط الإضاءة', desc: 'يبين لك إذا الصورة محروقة أو مظلمة' },
    { k: 'zebra', label: 'خطوط الحرق', desc: 'خطوط حمراء على الأماكن المحروقة' },
    { k: 'peak', label: 'إبراز التركيز', desc: 'يلوّن الأشياء الواضحة بالأخضر' },
  ] },
  { title: 'الأزرار', items: [
    { k: 'burst', label: 'تصوير متتابع', desc: 'الضغط المطوّل يصور صور متتالية بدل الفيديو' },
    { k: 'headset', label: 'التصوير من زر السماعة', desc: 'تشغيل = صورة · التالي ⏭ = فيديو' },
  ] },
  { title: 'عام', items: [
    { k: 'quick', label: 'فتح سريع', desc: 'تفتح الكاميرا مباشرة' },
    { type: 'action', label: 'عرض شرح الإيماءات', run: () => { closeSheets(); window.dispatchEvent(new Event('coach')); } },
  ] },
];

// ---------- build ----------
function switchRow(it) {
  const sw = el('button', { className: 'switch' }); sw.setAttribute('role', 'switch'); sw.dataset.k = it.k; sw.setAttribute('aria-label', it.label);
  sw.addEventListener('click', () => {
    if (isRecording()) return;
    set(it.k, !S[it.k]); haptic(8);
    if (it.k === 'headset') S.headset ? Headset.on() : Headset.off();
  });
  const lbl = el('div', { className: 'lbl', textContent: it.label }); if (it.desc) lbl.append(el('small', { textContent: it.desc }));
  return el('div', { className: 'row' }, lbl, sw);
}
function segField(it) {
  const g = el('div', { className: 'seg' }); g.setAttribute('role', 'radiogroup'); g.dataset.k = it.k;
  for (const [v, n] of it.opts) {
    const b = el('button', { textContent: n }); b.setAttribute('role', 'radio'); b.dataset.v = v;
    b.addEventListener('click', async () => {
      if (isRecording()) return; set(it.k, v);
      if (it.restart) { try { await start(); const f = Math.round(cam.track.getSettings().frameRate || 0); if (it.k === 'fps' && f && f < +S.fps) toast('جوالك أعطى ' + f + ' إطار بهالدقة', 3000); } catch (e) { toast('هالإعداد ما يدعمه جوالك'); } }
    });
    g.append(b);
  }
  return el('div', { className: 'field' }, el('label', { textContent: it.label }), g);
}
function presetsRow() {
  const g = el('div', { className: 'presets' }); g.setAttribute('role', 'radiogroup');
  for (const p of PRESETS) {
    const b = el('button', { className: 'preset' }, el('b', { textContent: p.name }), el('small', { textContent: p.sub }));
    b.setAttribute('role', 'radio'); b.dataset.p = p.id;
    b.addEventListener('click', async () => {
      if (isRecording()) return;
      const h = codecOpts.find(o => /avc|hvc/.test(o[0]));
      setMany({ ...p.set, ...((p.id === 'max' || p.id === 'clarity') && h ? { codec: h[0] } : {}) });
      try { await start(); } catch (e) { toast('تعذّر تشغيل الكاميرا بهالجودة'); return; }
      const fps = Math.round(cam.track.getSettings().frameRate || 0);
      toast(fps && fps < +S.fps ? `${p.name} · الكاميرا تدعم ${fps} إطار بالثانية بهالدقة` : 'الجودة: ' + p.name + ' · ' + p.sub, 3200);
      haptic(12);
    });
    g.append(b);
  }
  return el('div', { className: 'field' }, g);
}
function build(items, parent) {
  for (const it of items) {
    if (it.type === 'presets') parent.append(presetsRow());
    else if (it.type === 'seg') parent.append(segField(it));
    else if (it.type === 'more') { const d = el('details', { className: 'more' }, el('summary', { textContent: it.label })); build(it.items, d); parent.append(d); }
    else if (it.type === 'action') { const b = el('button', { className: 'btn btn-ghost btn-block', textContent: it.label }); b.style.margin = '12px 0'; b.addEventListener('click', it.run); parent.append(b); }
    else parent.append(switchRow(it));
  }
}
function buildSettings() {
  const body = $('setsBody'); body.textContent = '';
  for (const sec of SCHEMA) { const card = el('div', { className: 'card' }); build(sec.items, card); body.append(el('div', { className: 'section' }, el('h3', { textContent: sec.title }), card)); }
}

// ---------- filters ----------
function buildFilters() {
  const st = $('fstrip'); st.textContent = '';
  for (const [k, n, f] of FILTERS) {
    const i = el('i'); i.style.filter = f || 'none';
    const b = el('button', {}, i, n); b.setAttribute('role', 'radio'); b.dataset.f = k;
    b.addEventListener('click', () => setFilter(k)); st.append(b);
  }
}
function setFilter(k) {
  set('filter', k); haptic(6);
  const c = $('fname'); c.textContent = FILTERS.find(f => f[0] === k)[1]; c.classList.add('on');
  clearTimeout(setFilter.t); setFilter.t = setTimeout(() => c.classList.remove('on'), 900);
  const b = $('fstrip').querySelector('[aria-checked=true]'); if (b) b.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
}
export function stepFilter(d) { const i = FILTERS.findIndex(f => f[0] === S.filter); setFilter(FILTERS[(i + d + FILTERS.length) % FILTERS.length][0]); }

// ---------- PRO manual controls ----------
const applyC = c => cam.track.applyConstraints({ advanced: [c] }).catch(() => toast('جوالك رفض هالإعداد'));
function slider(label, key, fmt, make) {
  const r = cam.caps[key]; if (!r || r.max === undefined || r.max <= r.min) return null;
  const cur = cam.track.getSettings()[key], b = el('b', { textContent: fmt(cur ?? r.min) });
  const i = el('input', { type: 'range', min: r.min, max: r.max, step: r.step || (r.max - r.min) / 100, value: cur ?? r.min }); i.setAttribute('aria-label', label);
  i.addEventListener('input', () => { b.textContent = fmt(+i.value); applyC(make(+i.value)); });
  return el('div', { className: 'field' }, el('label', {}, el('span', { textContent: label }), b), i);
}
function choice(label, opts) {
  const g = el('div', { className: 'seg' });
  for (const [n, c] of opts) { const b = el('button', { textContent: n }); b.setAttribute('role', 'radio'); b.addEventListener('click', () => { g.querySelectorAll('button').forEach(x => checked(x, x === b)); applyC(c); }); g.append(b); }
  return el('div', { className: 'field' }, el('label', { textContent: label }), g);
}
function buildPro() {
  const body = $('proBody'); body.textContent = ''; const add = n => n && body.append(n), c = cam.caps;
  add(slider('تعويض الإضاءة (EV)', 'exposureCompensation', v => (v > 0 ? '+' : '') + (+v).toFixed(1), v => ({ exposureCompensation: v })));
  if ((c.exposureMode || []).includes('manual')) add(choice('قفل الإضاءة', [['تلقائي', { exposureMode: 'continuous' }], ['قفل', { exposureMode: 'manual' }]]));
  add(slider('ISO', 'iso', v => Math.round(v), v => ({ exposureMode: 'manual', iso: v })));
  add(slider('سرعة الغالق', 'exposureTime', v => '1/' + Math.max(1, Math.round(10000 / v)), v => ({ exposureMode: 'manual', exposureTime: v })));
  if ((c.whiteBalanceMode || []).includes('manual') && c.colorTemperature) {
    add(choice('توازن الأبيض', [['تلقائي', { whiteBalanceMode: 'continuous' }], ['شمس', { whiteBalanceMode: 'manual', colorTemperature: 5500 }], ['غيوم', { whiteBalanceMode: 'manual', colorTemperature: 6500 }], ['لمبة', { whiteBalanceMode: 'manual', colorTemperature: 3200 }]]));
    add(slider('حرارة اللون', 'colorTemperature', v => Math.round(v) + 'K', v => ({ whiteBalanceMode: 'manual', colorTemperature: v })));
  }
  const fm = c.focusMode || [];
  if (fm.length > 1) add(choice('التركيز', [...(fm.includes('continuous') ? [['تلقائي', { focusMode: 'continuous' }]] : []), ...(fm.includes('single-shot') ? [['مرة وحدة', { focusMode: 'single-shot' }]] : []), ...(fm.includes('manual') ? [['قفل', { focusMode: 'manual' }]] : [])]));
  add(slider('تركيز يدوي', 'focusDistance', v => (+v).toFixed(2) + ' m', v => ({ focusMode: 'manual', focusDistance: v })));
  for (const [k, n] of [['brightness', 'السطوع'], ['contrast', 'التباين'], ['saturation', 'التشبع'], ['sharpness', 'الحدة']]) add(slider(n, k, v => Math.round(v), v => ({ [k]: v })));
  if (!body.children.length) body.append(el('p', { className: 'lead', textContent: 'كروم ما يعطي تحكم يدوي في كاميرا جوالك. الفلاتر والليلي والمحرك شغالة.' }));
}

// ---------- paint: reflect state everywhere ----------
export function paint() {
  document.querySelectorAll('.switch[data-k]').forEach(s => checked(s, !!S[s.dataset.k]));
  document.querySelectorAll('.seg[data-k]').forEach(g => g.querySelectorAll('button').forEach(b => checked(b, b.dataset.v === S[g.dataset.k])));
  const p = presetNow(); document.querySelectorAll('.preset').forEach(b => checked(b, b.dataset.p === p));
  document.querySelectorAll('#fstrip button').forEach(b => checked(b, b.dataset.f === S.filter));
  document.querySelectorAll('.modes button').forEach(b => checked(b, b.dataset.ui === S.ui));
  document.body.classList.toggle('ui-pro', S.ui === 'pro');
  $('frame').classList.toggle('snap', S.snap);
  $('band').hidden = !(S.snap && S.dual);
  $('grid').hidden = !(S.ui === 'pro' && gridOn);
  $('level').hidden = !(S.autolevel || (S.ui === 'pro' && gridOn));
  $('tv').textContent = S.timer !== '0' ? S.timer : ''; pressed($('timerB'), S.timer !== '0');
  const tag = $('shutTag'); tag.hidden = !S.burst; tag.textContent = 'متتابع';
  $('hint').textContent = S.burst ? 'اضغط للصورة · اضغط مطوّل لتصوير متتابع' : 'اضغط للصورة · اضغط مطوّل للفيديو · اسحب لفوق للتقريب';
  applyPreview(); badge();
}
let gridOn = false;
onChange(paint);

export function initSettings() {
  buildSettings(); buildFilters();
  $('setB').addEventListener('click', () => openSheet('sets'));
  $('badge').addEventListener('click', () => openSheet('sets'));
  $('scrim').addEventListener('click', closeSheets);
  $('proB').addEventListener('click', () => { buildPro(); openSheet('pro'); });
  $('proReset').addEventListener('click', async () => { await start().catch(() => { }); closeSheets(); toast('رجع كل شي تلقائي'); });
  $('natB').addEventListener('click', () => openSheet('nat'));
  $('natP').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; closeSheets(); if (f) nativePhoto(f); });
  $('natV').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; closeSheets(); if (f) done([f]); });
  $('timerB').addEventListener('click', () => { const t = S.timer === '0' ? '3' : S.timer === '3' ? '10' : '0'; set('timer', t); toast(t === '0' ? 'المؤقت مطفي' : 'مؤقت ' + t + ' ثواني'); });
  $('gridB').addEventListener('click', () => { gridOn = !gridOn; pressed($('gridB'), gridOn); paint(); });
  document.querySelectorAll('.modes button').forEach(b => b.addEventListener('click', () => { if (isRecording()) return; set('ui', b.dataset.ui); toast(b.dataset.ui === 'pro' ? 'الوضع الاحترافي: أدوات المصور ظاهرة' : 'الوضع السريع'); }));
  paint();
}
