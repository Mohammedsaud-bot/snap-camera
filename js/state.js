// App state: one source of truth, saved on the phone, with change listeners.
export const store = {
  get(k) { try { return localStorage.getItem('cam2.' + k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem('cam2.' + k, v); } catch (e) { } },
};

export const DEFAULTS = {
  // quality
  res: '2160', fps: '30', br: '30', codec: '',
  // picture
  snap: true, denoise: true, sharp: true, night: false, autolevel: false, mirror: true, filter: 'none',
  // video
  engine: true, dual: false,
  // pro tools
  hist: false, zebra: false, peak: false,
  // buttons & capture
  headset: false, burst: false, timer: '0',
  // app
  quick: true, ui: 'quick', coached: false,
};

export const S = { ...DEFAULTS };

if (store.get('ver') !== '4') {
  store.set('ver', '4');
  for (const [k, v] of Object.entries({ res: '2160', snap: '1', br: '30', denoise: '1', sharp: '1' })) store.set(k, v);
}
for (const k in S) {
  const v = store.get(k);
  if (v !== null) S[k] = typeof DEFAULTS[k] === 'boolean' ? v === '1' : v;
}

const subs = new Set();
export const onChange = f => subs.add(f);
const save = (k, v) => store.set(k, typeof v === 'boolean' ? (v ? '1' : '0') : v);
export function set(k, v) { S[k] = v; save(k, v); subs.forEach(f => f([k])); }
export function setMany(o) { for (const k in o) { S[k] = o[k]; save(k, o[k]); } subs.forEach(f => f(Object.keys(o))); }

// quality presets (what most people should pick instead of raw numbers)
export const PRESETS = [
  { id: 'normal', name: 'عادي', sub: '1080p · 16 Mbps', set: { res: '1080', fps: '30', br: '16' } },
  { id: 'high', name: 'عالي', sub: '4K · 30 Mbps', set: { res: '2160', fps: '30', br: '30' } },
  { id: 'max', name: 'أقصى', sub: '4K · 50 Mbps', set: { res: '2160', fps: '30', br: '50', denoise: true, sharp: true, engine: true } },
];
export const presetNow = () => (PRESETS.find(p => Object.entries(p.set).every(([k, v]) => S[k] === v)) || {}).id;

export const FILTERS = [
  ['none', 'عادي', ''], ['hdr', 'HDR+', 'contrast(1.12) saturate(1.25) brightness(1.04)'],
  ['vivid', 'حيوي', 'saturate(1.4) contrast(1.08)'], ['warm', 'دافئ', 'sepia(.22) saturate(1.25) hue-rotate(-8deg)'],
  ['cool', 'بارد', 'saturate(1.05) hue-rotate(14deg) brightness(1.03)'], ['cine', 'سينمائي', 'contrast(1.22) saturate(.82) brightness(.95)'],
  ['soft', 'ناعم', 'brightness(1.08) contrast(.9) saturate(.95)'], ['film', 'فيلم قديم', 'sepia(.55) contrast(1.1) brightness(.96)'],
  ['mono', 'أبيض وأسود', 'grayscale(1) contrast(1.18)'], ['noir', 'نوار', 'grayscale(1) contrast(1.6) brightness(.9)'],
  ['fade', 'باهت', 'contrast(.85) saturate(.7) brightness(1.1)'], ['pop', 'بوب', 'saturate(1.8) contrast(1.15) hue-rotate(-5deg)'],
];
export const fstr = () => { const f = FILTERS.find(f => f[0] === S.filter); return f && f[2] ? f[2] : 'none'; };

// Snapchat output size
export const SW = 1080, SH = 1920;
