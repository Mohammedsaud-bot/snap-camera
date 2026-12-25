// Video: GPU engine (or canvas fallback), MediaRecorder, MP4 repair.
import { S, fstr, SW, SH } from './state.js';
import { $, toast, haptic } from './ui.js';
import { vf, cam, crop916, crop169, mirrored } from './camera.js';
import { done } from './review.js';

let recs = [], engines = [], drawing = false, t0 = 0, timer = 0;
export const rec = { locked: false };
export const isRecording = () => recs.length > 0;

function cropStream(c, ow, oh) {
  ow = ow || c.w; oh = oh || c.h;
  const cv = document.createElement('canvas'); cv.width = ow; cv.height = oh;
  const x = cv.getContext('2d', { alpha: false, desynchronized: true }); x.imageSmoothingQuality = 'high';
  if (mirrored()) { x.translate(ow, 0); x.scale(-1, 1); }
  const draw = () => {
    if (!drawing) return;
    const w = c.w / cam.dz, h = c.h / cam.dz; x.filter = fstr();
    x.drawImage(vf, c.x + (c.w - w) / 2, c.y + (c.h - h) / 2, w, h, 0, 0, ow, oh);
    vf.requestVideoFrameCallback ? vf.requestVideoFrameCallback(draw) : requestAnimationFrame(draw);
  };
  drawing = true; draw();
  const cs = cv.captureStream(+S.fps); cam.stream.getAudioTracks().forEach(a => cs.addTrack(a)); return cs;
}

function recorder(ms, tag, list) {
  const opt = { videoBitsPerSecond: +S.br * 1e6, audioBitsPerSecond: 192000 }; if (S.codec) opt.mimeType = S.codec;
  const r = new MediaRecorder(ms, opt), ch = [];
  r.ondataavailable = e => { if (e.data.size) ch.push(e.data); };
  r.done = new Promise(res => r.onstop = async () => {
    const t = (r.mimeType || S.codec || 'video/webm').split(';')[0], mp4 = t.includes('mp4');
    let blob = new Blob(ch, { type: t });
    // Chrome writes fragmented MP4 with duration 0; Snapchat then cuts it. Rewrite it as a normal MP4.
    if (mp4 && window.remuxMp4) { try { const o = remuxMp4(await blob.arrayBuffer()); if (o) blob = new Blob([o], { type: 'video/mp4' }); } catch (e) { console.warn('remux', e); } }
    list.push(new File([blob], tag + '-' + Date.now() + '.' + (mp4 ? 'mp4' : 'webm'), { type: mp4 ? 'video/mp4' : t }));
    res();
  });
  return r;
}

export function startRec() {
  const out = [], vw = vf.videoWidth, vh = vf.videoHeight; recs = [];
  try {
    let main = null;
    if (S.snap && S.engine && window.CamEngine) {
      try {
        const e = CamEngine.createVideoEngine(vf, crop916(vw, vh), SW, SH, +S.fps, () => ({ dz: cam.dz, mirror: mirrored(), filter: fstr(), sharp: S.sharp, denoise: S.denoise }));
        engines.push(e); cam.stream.getAudioTracks().forEach(a => e.stream.addTrack(a)); main = e.stream;
      } catch (err) { console.warn('engine', err); }
    }
    if (!main) {
      const needCanvas = S.snap || mirrored() || !cam.caps.zoom || S.filter !== 'none';
      main = needCanvas ? (S.snap ? cropStream(crop916(vw, vh), SW, SH) : cropStream({ x: 0, y: 0, w: vw, h: vh })) : cam.stream;
    }
    recs.push(recorder(main, S.snap ? 'snap' : 'video', out));
    if (S.dual) recs.push(recorder(cropStream(crop169(vw, vh)), 'wide', out));
    recs.forEach(r => r.start(1000));
  } catch (e) {
    recs = []; drawing = false; engines.forEach(x => x.stop()); engines = [];
    toast('التسجيل بهالإعدادات غير مدعوم، غيّر الترميز أو الدقة', 3500); return false;
  }
  recs.out = out; t0 = Date.now(); haptic(30);
  $('shut').classList.add('live'); $('rec').hidden = false; $('hint').hidden = true;
  timer = setInterval(() => {
    const s = Math.floor((Date.now() - t0) / 1000);
    $('rect').textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
    $('prog').style.strokeDashoffset = 251 - 251 * ((Date.now() - t0) % 60000) / 60000;
  }, 200);
  return true;
}

export async function stopRec() {
  if (!recs.length) return;
  clearInterval(timer); haptic(20);
  $('shut').classList.remove('live'); $('rec').hidden = true; $('hint').hidden = false; $('lock').hidden = true; rec.locked = false;
  $('prog').style.strokeDashoffset = 251;
  const rs = recs, out = rs.out; recs = [];
  rs.forEach(r => r.stop()); await Promise.all(rs.map(r => r.done)); drawing = false;
  const fps = engines.length ? engines[0].frames() / Math.max(.5, (Date.now() - t0) / 1000) : 99;
  engines.forEach(e => e.stop()); engines = [];
  if (fps < 14) setTimeout(() => toast('جوالك ما لحق على المحرك (' + Math.round(fps) + ' إطار). اختر جودة «عادي»', 4500), 600);
  out.sort((a, b) => a.name.startsWith('wide') - b.name.startsWith('wide'));
  done(out);
}
