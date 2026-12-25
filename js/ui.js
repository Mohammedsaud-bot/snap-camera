// Small UI helpers shared by every module.
export const $ = id => document.getElementById(id);

export function toast(text, ms = 2200) {
  const t = $('toast');
  clearTimeout(toast.t);
  if (!text) { t.classList.remove('show'); return; }
  t.textContent = text;
  t.classList.add('show');
  toast.t = setTimeout(() => t.classList.remove('show'), ms);
}

export const haptic = (ms = 15) => { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) { } };
export const pressed = (el, on) => el.setAttribute('aria-pressed', on ? 'true' : 'false');
export const checked = (el, on) => el.setAttribute('aria-checked', on ? 'true' : 'false');
export const mb = n => (n / 1048576).toFixed(1) + ' MB';
export const el = (tag, props = {}, ...kids) => { const e = document.createElement(tag); Object.assign(e, props); for (const k of kids) e.append(k); return e; };

// sheets share one scrim; opening one closes the others
const sheets = ['sets', 'pro', 'nat'];
export function openSheet(id) {
  for (const s of sheets) $(s).classList.toggle('open', s === id);
  $('scrim').classList.toggle('open', !!id);
}
export const closeSheets = () => openSheet(null);
