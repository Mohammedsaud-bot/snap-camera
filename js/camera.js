// Camera: the live stream, its capabilities, zoom, focus, torch and crops.
import { S, fstr, SW, SH } from './state.js';
import { $, toast, checked, pressed } from './ui.js';
import { paint } from './settings.js';
import { isRecording } from './record.js';

export const vf = $('vf');
export const cam = { stream: null, track: null, caps: {}, facing: 'environment', zoom: 1, dz: 1, torch: false };
const LONG = { 2160: 3840, 1080: 1920, 720: 1280 };

const even = n => Math.round(n / 2) * 2;
export function crop916(sw, sh) { if (sw / sh > 9 / 16) { const w = even(sh * 9 / 16); return { x: (sw - w) / 2, y: 0, w, h: sh }; } const h = even(sw * 16 / 9); return { x: 0, y: (sh - h) / 2, w: sw, h }; }
export function crop169(sw, sh) { if (sw / sh < 16 / 9) { const h = even(sw * 9 / 16); return { x: 0, y: (sh - h) / 2, w: sw, h }; } const w = even(sh * 16 / 9); return { x: (sw - w) / 2, y: 0, w, h: sh }; }
export const mirrored = () => cam.facing === 'user' && S.mirror;

export async function start() {
  if (isRecording()) return;
  if (cam.stream) cam.stream.getTracks().forEach(t => t.stop());
  const h = +S.res;
  const v = { width: { ideal: LONG[h] }, height: { ideal: h }, frameRate: { ideal: +S.fps }, facingMode: cam.facing };
  try { cam.stream = await navigator.mediaDevices.getUserMedia({ video: v, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); }
  catch (e) { cam.stream = await navigator.mediaDevices.getUserMedia({ video: v }); }
  cam.track = cam.stream.getVideoTracks()[0];
  // Some phones prefer 4K30 over 1080p60 when both constraints are ideals.
  // Try for smooth motion on the same lens, keeping at least Full HD. If the
  // track rejects the constraint it keeps its original working settings.
  const initial = cam.track.getSettings();
  if (S.snap && S.fps === '60' && h >= 1080 && initial.frameRate < 59) {
    const portrait = initial.height > initial.width;
    const long = { min: 1920, ideal: LONG[h] }, short = { min: 1080, ideal: h };
    try {
      await cam.track.applyConstraints({
        width: portrait ? short : long, height: portrait ? long : short,
        frameRate: { min: 59, ideal: 60 },
      });
    } catch (e) { /* No Full HD 60 fps mode on this camera. */ }
  }
  vf.srcObject = cam.stream;
  await new Promise(r => vf.readyState >= 1 ? r() : (vf.onloadedmetadata = r));
  const st = cam.track.getSettings();
  cam.facing = st.facingMode || cam.facing;
  cam.caps = cam.track.getCapabilities ? cam.track.getCapabilities() : {};
  cam.zoom = st.zoom || 1; cam.dz = 1;
  $('torch').hidden = !cam.caps.torch; cam.torch = false; pressed($('torch'), false);
  buildZoomRow(); meter(); paint();
  if (!window.__an && window.CamEngine) window.__an = CamEngine.createAnalyzer(vf, $('ov2'), $('hist'), () => ({ hist: S.hist && S.ui === 'pro', zebra: S.zebra && S.ui === 'pro', peak: S.peak && S.ui === 'pro', crop: (w, h) => S.snap ? crop916(w, h) : { x: 0, y: 0, w, h } }));
}

export function applyPreview() {
  vf.style.transform = 'scale(' + cam.dz + ')' + (mirrored() ? ' scaleX(-1)' : '');
  vf.style.filter = fstr();
}

export function badge() {
  const vw = vf.videoWidth, vh = vf.videoHeight;
  if (!vw) { $('bt').textContent = '—'; return; }
  const rate = cam.track?.getSettings().frameRate;
  const fps = rate ? Math.round(rate) + 'fps' : '—fps';
  const big = Math.max(vw, vh), src = big >= 3000 ? '4K' : big >= 2400 ? '2K' : Math.min(vw, vh) + 'p';
  $('bt').textContent = S.snap ? `SNAP ${SW}×${SH} · ${fps} · ${src}` : `${vw}×${vh} · ${fps}`;
}
vf.addEventListener('resize', badge);

// ---- zoom: hardware when the camera offers it, otherwise digital ----
export const zMin = () => cam.caps.zoom ? cam.caps.zoom.min : 1;
export const zMax = () => cam.caps.zoom ? Math.min(cam.caps.zoom.max, 10) : 5;
export function setZoom(z) {
  cam.zoom = Math.min(zMax(), Math.max(zMin(), z));
  if (cam.caps.zoom) { cam.dz = 1; cam.track.applyConstraints({ advanced: [{ zoom: cam.zoom }] }).catch(() => { }); }
  else { cam.dz = cam.zoom; applyPreview(); }
  markZoom();
  const c = $('zchip'); c.textContent = cam.zoom.toFixed(1) + '×'; c.classList.add('on');
  clearTimeout(setZoom.t); setZoom.t = setTimeout(() => c.classList.remove('on'), 900);
}
function buildZoomRow() {
  const r = $('zrow'); r.textContent = '';
  const mx = zMax(), opts = [zMin(), 2, 3, 5, 10].filter((v, i, a) => v <= mx && a.indexOf(v) === i && (i === 0 || v > zMin()));
  for (const v of opts) {
    const b = document.createElement('button');
    b.setAttribute('role', 'radio'); b.className = 'glass'; b.dataset.z = v; b.textContent = (Math.round(v * 10) / 10) + '×';
    b.addEventListener('pointerdown', e => { e.preventDefault(); setZoom(v); });
    r.append(b);
  }
  markZoom();
}
const markZoom = () => $('zrow').querySelectorAll('button').forEach(b => checked(b, Math.abs(+b.dataset.z - cam.zoom) < .05));

// ---- focus & exposure at a point ----
export function focusAt(x, y, px, py) {
  const f = $('focus'); f.style.left = px + 'px'; f.style.top = py + 'px';
  f.classList.remove('on'); void f.offsetWidth; f.classList.add('on'); setTimeout(() => f.classList.remove('on'), 900);
  if (!cam.track) return;
  // Map a tap through object-fit, the selfie mirror and digital zoom to the sensor.
  const frame = $('frame'), w = vf.videoWidth, h = vf.videoHeight;
  if (!(w && h)) return;
  const fit = (S.snap ? Math.max : Math.min)(frame.clientWidth / w, frame.clientHeight / h) * cam.dz;
  x = .5 + (x - .5) * frame.clientWidth / (w * fit) * (mirrored() ? -1 : 1);
  y = .5 + (y - .5) * frame.clientHeight / (h * fit);
  if (x < 0 || x > 1 || y < 0 || y > 1) return;
  const c = cam.caps, adv = { pointsOfInterest: [{ x, y }] };
  if (c.focusMode && c.focusMode.includes('single-shot')) adv.focusMode = 'single-shot';
  if (c.exposureMode && c.exposureMode.includes('single-shot')) adv.exposureMode = 'single-shot';
  cam.track.applyConstraints({ advanced: [adv] }).then(() => setTimeout(() => {
    if (c.focusMode && c.focusMode.includes('continuous')) cam.track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => { });
  }, 4000)).catch(() => { });
}

export function flip() { if (isRecording()) return; cam.facing = cam.facing === 'user' ? 'environment' : 'user'; start().catch(() => toast('ما قدرت أقلب الكاميرا')); }
export function toggleTorch() { cam.torch = !cam.torch; pressed($('torch'), cam.torch); cam.track.applyConstraints({ advanced: [{ torch: cam.torch }] }).catch(() => { }); }

// ---- mic level ----
let actx = null, an = null;
function meter() {
  const a = cam.stream.getAudioTracks()[0];
  $('meter').hidden = !a; if (!a) return;
  try {
    actx = actx || new AudioContext(); an = actx.createAnalyser(); an.fftSize = 512;
    actx.createMediaStreamSource(new MediaStream([a])).connect(an);
    const d = new Uint8Array(512), A = an;
    const tick = () => { if (A !== an) return; A.getByteTimeDomainData(d); let p = 0; for (const x of d) p = Math.max(p, Math.abs(x - 128)); $('lvl').style.width = Math.min(100, p / 128 * 150) + '%'; requestAnimationFrame(tick); };
    tick();
  } catch (e) { $('meter').hidden = true; }
}
export const resumeAudio = () => { if (actx) actx.resume(); };
