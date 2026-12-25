// Review screen: preview, send to Snapchat (share sheet), save.
import { $, toast, mb } from './ui.js';

let files = [], urls = [];

export function done(fs) {
  files = fs; urls.forEach(u => URL.revokeObjectURL(u)); urls = fs.map(f => URL.createObjectURL(f));
  const f = fs[0], th = document.createElement(f.type.startsWith('video') ? 'video' : 'img');
  th.src = urls[0]; th.muted = true; th.alt = '';
  $('thumb').textContent = ''; $('thumb').append(th);
  if (fs.some(f => f.type.includes('webm'))) toast('الفيديو WebM، اختر H.264 من الإعدادات للسناب', 4000);
  openReview();
}

export function openReview() {
  if (!files.length) return;
  const m = $('rmedia'); m.textContent = '';
  const burst = files[0].name.startsWith('burst');
  files.forEach((f, i) => {
    const fig = document.createElement('figure'), isV = f.type.startsWith('video'), el = document.createElement(isV ? 'video' : 'img');
    el.src = urls[i];
    if (isV) { el.controls = true; el.playsInline = true; el.loop = true; el.autoplay = true; el.muted = i > 0; } else el.alt = 'اللقطة';
    const cap = document.createElement('figcaption'); cap.textContent = mb(f.size);
    const info = (w, h) => {
      const extra = files.length > 1 ? (burst ? ` · ${i + 1}/${files.length}` : (i ? ' · النسخة العرضية' : ' · نسخة السناب ← اسحب للعرضية')) : '';
      cap.textContent = '\u2066' + w + '×' + h + ' · ' + mb(f.size) + '\u2069' + extra;
    };
    if (isV) el.onloadedmetadata = () => info(el.videoWidth, el.videoHeight); else el.onload = () => info(el.naturalWidth, el.naturalHeight);
    fig.append(el, cap); m.append(fig);
  });
  $('review').hidden = false;
}
export const reviewOpen = () => !$('review').hidden;

function current() {
  const m = $('rmedia'), rtl = getComputedStyle(m).direction === 'rtl';
  const i = Math.round(m.scrollLeft / Math.max(1, m.clientWidth)) * (rtl ? -1 : 1);
  return files[Math.min(files.length - 1, Math.max(0, i))];
}

// ---- Android app: hand files to the native side in chunks (WebView has no Web Share / downloads) ----
const N = () => window.SnapNative;
const waiting = new Map();
window.__nativeDone = (id, state) => { const r = waiting.get(id); if (r) { waiting.delete(id); r(state); } };
const chunkB64 = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = rej; r.readAsDataURL(blob); });
async function toNative(f, action) {
  const id = N().begin(f.name, f.type || 'application/octet-stream');
  if (!id) throw new Error('begin');
  const CH = 3 * 1024 * 1024;
  for (let o = 0; o < f.size; o += CH) if (!N().append(id, await chunkB64(f.slice(o, o + CH)))) throw new Error('append');
  const p = new Promise(r => waiting.set(id, r));
  N().finish(id, action);
  return p;
}

export function initReview() {
  $('thumb').addEventListener('click', openReview);
  $('close').addEventListener('click', () => { $('review').hidden = true; $('rmedia').textContent = ''; });
  $('snapB').addEventListener('click', async () => {
    if (N()) {
      toast(N().hasSnapchat() ? 'يفتح السناب…' : 'السناب غير مثبت، اختر تطبيق', 2500);
      try { await toNative(current(), 'share'); } catch (e) { toast('ما قدرت أجهز الملف'); }
      return;
    }
    const fs = [current()]; let can = false;
    try { can = !!(navigator.canShare && navigator.canShare({ files: fs })); } catch (e) { }
    if (!can) { toast('المشاركة غير متاحة، احفظ وأرسل من السناب', 3000); return; }
    try { await navigator.share({ files: fs }); } catch (e) { if (e.name !== 'AbortError') toast('ما انفتحت المشاركة'); }
  });
  $('save').addEventListener('click', async () => {
    if (N()) {
      toast('جاري الحفظ…', 4000);
      let ok = true; for (const f of files) { try { ok = (await toNative(f, 'save')) === 'saved' && ok; } catch (e) { ok = false; } }
      toast(ok ? 'انحفظ في الاستوديو ✓ (Snap Camera)' : 'ما انحفظ، جرّب مرة ثانية', 3000);
      return;
    }
    files.forEach((f, i) => { const a = document.createElement('a'); a.href = urls[i]; a.download = f.name; document.body.append(a); a.click(); a.remove(); });
    toast('تم طلب تنزيل الملفات');
  });
}
