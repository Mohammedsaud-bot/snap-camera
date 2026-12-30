// Photos: Snapchat crop, zoom, filter, level, denoise, sharpening, burst, timer.
import { S, fstr, SW, SH } from './state.js';
import { $, toast, haptic } from './ui.js';
import { vf, cam, crop916, mirrored } from './camera.js';
import { done } from './review.js';

let tilt = 0; // phone roll in degrees, from the accelerometer
export const setTilt = t => { tilt = t; };

const nextFrame = () => new Promise(r => vf.requestVideoFrameCallback ? vf.requestVideoFrameCallback(() => r()) : requestAnimationFrame(() => r()));
// Anchor the photo to the shutter frame. Average similar pixels only, so a
// moving edge doesn't leave two or three copies in the final picture.
export function mergeStillPixels(base, frame, count, threshold) {
  for (let i = 0; i < base.length; i += 4) {
    const r = frame[i] - base[i], g = frame[i + 1] - base[i + 1], b = frame[i + 2] - base[i + 2];
    if (Math.max(Math.abs(r), Math.abs(g), Math.abs(b)) >= threshold) continue;
    base[i] += r / count; base[i + 1] += g / count; base[i + 2] += b / count;
  }
}

async function stackFrames(n) {
  const sw = vf.videoWidth, sh = vf.videoHeight;
  const cv = render(vf, sw, sh, false, n > 1);
  if (n === 1) return cv;
  const x = cv.getContext('2d'), { width: w, height: h } = cv;
  const base = x.getImageData(0, 0, w, h);
  for (let i = 2; i <= n; i++) {
    await nextFrame();
    if (vf.videoWidth !== sw || vf.videoHeight !== sh) break;
    // Reuse the same crop, transform and filter for every frame.
    drawSource(x, vf, sw, sh, false);
    mergeStillPixels(base.data, x.getImageData(0, 0, w, h).data, i, n === 8 ? 30 : 14);
  }
  x.putImageData(base, 0, 0);
  return cv;
}

// draw a source into the final picture
export function render(src, sw, sh, native, readOften = false) {
  const ow = S.snap ? SW : sw, oh = S.snap ? SH : sh;
  const cv = document.createElement('canvas'); cv.width = ow; cv.height = oh;
  const x = cv.getContext('2d', { willReadFrequently: readOften }); x.filter = fstr(); x.imageSmoothingQuality = 'high';
  x.translate(ow / 2, oh / 2);
  const a = !native && S.autolevel && Math.abs(tilt) < 25 ? tilt * Math.PI / 180 : 0;
  if (a) { const r = ow / oh, A = Math.abs(a), k = Math.max(Math.cos(A) + Math.sin(A) / r, Math.cos(A) + Math.sin(A) * r); x.rotate(a); x.scale(k, k); }
  if (!native && mirrored()) x.scale(-1, 1);
  drawSource(x, src, sw, sh, native);
  return cv;
}

function drawSource(x, src, sw, sh, native) {
  const c = S.snap ? crop916(sw, sh) : { x: 0, y: 0, w: sw, h: sh };
  const ow = x.canvas.width, oh = x.canvas.height, dz = native ? 1 : cam.dz;
  const w = c.w / dz, h = c.h / dz;
  x.drawImage(src, c.x + (c.w - w) / 2, c.y + (c.h - h) / 2, w, h, -ow / 2, -oh / 2, ow, oh);
}

export function sharpen(cv, amt) { // unsharp mask
  try {
    const w = cv.width, h = cv.height, x = cv.getContext('2d', { willReadFrequently: true }); x.filter = 'none';
    const im = x.getImageData(0, 0, w, h), d = im.data, luma = new Uint8Array(w * h);
    for (let i = 0, j = 0; j < luma.length; i += 4, j++) {
      luma[j] = (54 * d[i] + 183 * d[i + 1] + 19 * d[i + 2]) >> 8;
    }
    for (let row = 1; row < h - 1; row++) for (let col = 1; col < w - 1; col++) {
      const j = row * w + col, i = j * 4;
      const delta = luma[j] - (luma[j - 1] + luma[j + 1] + luma[j - w] + luma[j + w]) / 4;
      const a = Math.abs(delta);
      if (a <= 1.5 || a >= 51) continue;
      const lift = Math.sign(delta) * Math.min(11, amt * (a - 1.5) * Math.min(1, (51 - a) / 38));
      d[i] += lift; d[i + 1] += lift; d[i + 2] += lift;
    }
    x.setTransform(1, 0, 0, 1, 0, 0); x.putImageData(im, 0, 0);
  } catch (e) { }
}

function washedOut(img) { // true if almost all white (takePhoto before exposure settles)
  try {
    const c = document.createElement('canvas'); c.width = 32; c.height = 32;
    const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0, 32, 32);
    const d = x.getImageData(0, 0, 32, 32).data; let s = 0;
    for (let i = 0; i < d.length; i += 4) s += (d[i] + d[i + 1] + d[i + 2]) / 3;
    return s / (d.length / 4) > 235;
  } catch (e) { return false; }
}

export const toJpeg = (cv, q = .98) => new Promise(r => cv.toBlob(r, 'image/jpeg', q));
const flashFx = () => { const f = $('flash'); f.style.opacity = .7; setTimeout(() => f.style.opacity = 0, 120); };

export async function photo() {
  flashFx(); haptic(10);
  const sw = vf.videoWidth, sh = vf.videoHeight, crop = crop916(sw, sh);
  let cv;
  if (S.night) toast('ثبّت الجوال…', 1500);
  // A landscape feed can be wide but still too small after a portrait crop.
  else if ((!S.snap || crop.w / cam.dz < SW || crop.h / cam.dz < SH) && 'ImageCapture' in window) {
    try {
      const ic = new ImageCapture(cam.track); let o = {};
      try { const pc = await ic.getPhotoCapabilities(); if (pc.imageWidth) o = { imageWidth: pc.imageWidth.max, imageHeight: pc.imageHeight.max }; } catch (e) { }
      const b = await createImageBitmap(await ic.takePhoto(o));
      try {
        const bigger = S.snap ? crop916(b.width, b.height).w > crop.w : b.width * b.height >= sw * sh;
        if (bigger && (b.width > b.height) === (sw > sh) && !washedOut(b)) cv = render(b, b.width, b.height);
      } finally { b.close(); }
    } catch (e) { }
  }
  if (!cv) cv = await stackFrames(S.night ? 8 : S.denoise ? 3 : 1);
  if (S.sharp) sharpen(cv, S.snap ? .95 : .65);
  done([new File([await toJpeg(cv)], 'snap-photo-' + Date.now() + '.jpg', { type: 'image/jpeg' })]);
}

export async function nativePhoto(f) {
  if (!S.snap && S.filter === 'none') { done([f]); return; }
  try {
    const b = await createImageBitmap(f), cv = render(b, b.width, b.height, true);
    b.close();
    if (S.sharp && S.snap) sharpen(cv, .75);
    done([new File([await toJpeg(cv)], 'max-photo-' + Date.now() + '.jpg', { type: 'image/jpeg' })]);
  } catch (e) { done([f]); }
}

// burst while holding
let burstT = 0, jobs = [];
export const bursting = () => !!burstT;
export function startBurst() {
  jobs = [];
  const shot = () => { if (jobs.length >= 40) { stopBurst(); return; } flashFx(); jobs.push(toJpeg(render(vf, vf.videoWidth, vf.videoHeight))); $('rect').textContent = jobs.length + ' صورة'; };
  $('rec').hidden = false; shot(); burstT = setInterval(shot, 170); return true;
}
export async function stopBurst() {
  clearInterval(burstT); burstT = 0; $('rec').hidden = true;
  const bs = await Promise.all(jobs); const t = Date.now();
  if (bs.length) done(bs.map((b, i) => new File([b], 'burst-' + t + '-' + (i + 1) + '.jpg', { type: 'image/jpeg' })));
}

// timer
function countdown(n, fn) {
  const c = $('count'); let k = n; c.textContent = k;
  const t = setInterval(() => { k--; haptic(15); if (k <= 0) { clearInterval(t); c.textContent = ''; fn(); } else c.textContent = k; }, 1000);
}
export function takePhoto() { const n = +S.timer; if (n) countdown(n, photo); else photo(); }
