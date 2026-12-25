// Turns the fragmented MP4 that Chrome's MediaRecorder writes into a normal
// MP4 (one moov with full sample tables and the real duration, moov first).
// Apps such as Snapchat read the duration from moov; in a fragmented file it
// is 0, so they cut the video short.
(function (g) {
  'use strict';
  const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'mvex', 'moof', 'traf', 'edts', 'dinf']);
  const td = new TextDecoder();

  function boxes(u8, start, end) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), out = [];
    let o = start;
    while (o + 8 <= end) {
      let size = dv.getUint32(o), hdr = 8;
      const type = td.decode(u8.subarray(o + 4, o + 8));
      if (size === 1) { size = Number(dv.getBigUint64(o + 8)); hdr = 16; }
      else if (size === 0) size = end - o;
      if (size < hdr || o + size > end) break;
      out.push({ type, start: o, end: o + size, body: o + hdr });
      o += size;
    }
    return out;
  }
  const kids = (u8, b) => boxes(u8, b.body, b.end);
  const find = (u8, b, t) => kids(u8, b).find(k => k.type === t);

  // ---------- writer helpers ----------
  function u32(n) { return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]; }
  function u64(n) { const hi = Math.floor(n / 4294967296), lo = n >>> 0; return u32(hi).concat(u32(lo)); }
  function str(s) { return [...s].map(c => c.charCodeAt(0)); }
  function cat(parts) {
    let len = 0; for (const p of parts) len += p.length;
    const o = new Uint8Array(len); let i = 0;
    for (const p of parts) { o.set(p, i); i += p.length; }
    return o;
  }
  function box(type, ...parts) {
    const body = cat(parts.map(p => p instanceof Uint8Array ? p : Uint8Array.from(p)));
    return cat([Uint8Array.from(u32(body.length + 8).concat(str(type))), body]);
  }
  const full = (type, v, f, ...parts) => box(type, [v, (f >> 16) & 255, (f >> 8) & 255, f & 255], ...parts);

  function remux(input) {
    const u8 = new Uint8Array(input instanceof ArrayBuffer ? input : input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength));
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const top = boxes(u8, 0, u8.length);
    const moov = top.find(b => b.type === 'moov');
    if (!moov || !top.some(b => b.type === 'moof')) return null; // already normal

    // defaults from trex
    const trex = {};
    const mvex = find(u8, moov, 'mvex');
    if (mvex) for (const t of kids(u8, mvex)) if (t.type === 'trex') {
      const p = t.body + 4;
      trex[dv.getUint32(p)] = { dur: dv.getUint32(p + 8), size: dv.getUint32(p + 12), flags: dv.getUint32(p + 16) };
    }

    // collect samples per track
    const tracks = {};
    for (const mf of top) {
      if (mf.type !== 'moof') continue;
      for (const tf of kids(u8, mf)) {
        if (tf.type !== 'traf') continue;
        const tfhd = find(u8, tf, 'tfhd');
        let p = tfhd.body;
        const fl = dv.getUint32(p) & 0xffffff; p += 4;
        const id = dv.getUint32(p); p += 4;
        const d = trex[id] || { dur: 0, size: 0, flags: 0 };
        let base = mf.start;
        if (fl & 0x1) { base = Number(dv.getBigUint64(p)); p += 8; }
        if (fl & 0x2) p += 4;
        let dDur = d.dur, dSize = d.size, dFlags = d.flags;
        if (fl & 0x8) { dDur = dv.getUint32(p); p += 4; }
        if (fl & 0x10) { dSize = dv.getUint32(p); p += 4; }
        if (fl & 0x20) { dFlags = dv.getUint32(p); p += 4; }
        const T = tracks[id] || (tracks[id] = { s: [] });
        let cursor = null;
        for (const tr of kids(u8, tf)) {
          if (tr.type !== 'trun') continue;
          let q = tr.body;
          const ver = u8[q], f = dv.getUint32(q) & 0xffffff; q += 4;
          const n = dv.getUint32(q); q += 4;
          let off = cursor === null ? base : cursor;
          if (f & 0x1) { off = base + dv.getInt32(q); q += 4; }
          let first = null;
          if (f & 0x4) { first = dv.getUint32(q); q += 4; }
          for (let i = 0; i < n; i++) {
            let dur = dDur, size = dSize, flags = (i === 0 && first !== null) ? first : dFlags, cto = 0;
            if (f & 0x100) { dur = dv.getUint32(q); q += 4; }
            if (f & 0x200) { size = dv.getUint32(q); q += 4; }
            if (f & 0x400) { flags = dv.getUint32(q); q += 4; }
            if (f & 0x800) { cto = ver ? dv.getInt32(q) : dv.getUint32(q); q += 4; }
            T.s.push({ off, size, dur, sync: !(flags & 0x10000), cto });
            off += size;
          }
          cursor = off;
        }
      }
    }

    // rebuild moov
    const ftyp = box('ftyp', str('isom'), u32(512), str('isomiso2avc1mp41'));
    const mvhdB = find(u8, moov, 'mvhd');
    const mvTS = u8[mvhdB.body] ? dv.getUint32(mvhdB.body + 20) : dv.getUint32(mvhdB.body + 12);
    let movieDur = 0;
    const trakInfo = [];
    for (const tk of kids(u8, moov)) {
      if (tk.type !== 'trak') continue;
      const tkhd = find(u8, tk, 'tkhd');
      const id = u8[tkhd.body] ? dv.getUint32(tkhd.body + 20) : dv.getUint32(tkhd.body + 12);
      const T = tracks[id];
      if (!T || !T.s.length) continue;
      const mdia = find(u8, tk, 'mdia'), mdhd = find(u8, mdia, 'mdhd');
      const ts = u8[mdhd.body] ? dv.getUint32(mdhd.body + 20) : dv.getUint32(mdhd.body + 12);
      const mediaDur = T.s.reduce((a, s) => a + s.dur, 0);
      const tDur = Math.round(mediaDur * mvTS / ts);
      movieDur = Math.max(movieDur, tDur);
      trakInfo.push({ tk, tkhd, mdia, mdhd, T, mediaDur, tDur });
    }
    if (!trakInfo.length) return null;

    // patch helper: copy a box and overwrite its duration field
    function withDur(b, durOffV0, durOffV1, dur) {
      const c = u8.slice(b.start, b.end), v = c[b.body - b.start];
      const cdv = new DataView(c.buffer, c.byteOffset, c.byteLength);
      if (v === 1) cdv.setBigUint64(b.body - b.start + durOffV1, BigInt(dur));
      else cdv.setUint32(b.body - b.start + durOffV0, dur >>> 0);
      return c;
    }

    function stbl(info, chunkOffsets) {
      const s = info.T.s, stbl0 = find(u8, find(u8, info.mdia, 'minf'), 'stbl');
      const stsd = u8.slice(find(u8, stbl0, 'stsd').start, find(u8, stbl0, 'stsd').end);
      const stts = []; for (const x of s) { const l = stts[stts.length - 1]; if (l && l[1] === x.dur) l[0]++; else stts.push([1, x.dur]); }
      const parts = [stsd, full('stts', 0, 0, u32(stts.length), ...stts.map(([n, d]) => u32(n).concat(u32(d))))];
      if (s.some(x => x.cto)) {
        const ct = []; for (const x of s) { const l = ct[ct.length - 1]; if (l && l[1] === x.cto) l[0]++; else ct.push([1, x.cto]); }
        parts.push(full('ctts', 1, 0, u32(ct.length), ...ct.map(([n, o]) => u32(n).concat(u32(o >>> 0)))));
      }
      if (s.some(x => !x.sync)) { const ks = []; s.forEach((x, i) => { if (x.sync) ks.push(i + 1); }); parts.push(full('stss', 0, 0, u32(ks.length), ...ks.map(u32))); }
      parts.push(full('stsc', 0, 0, u32(1), u32(1), u32(1), u32(1)));
      parts.push(full('stsz', 0, 0, u32(0), u32(s.length), ...s.map(x => u32(x.size))));
      parts.push(full('co64', 0, 0, u32(chunkOffsets.length), ...chunkOffsets.map(u64)));
      return box('stbl', ...parts);
    }

    function buildMoov(offsetsPerTrack) {
      const traks = trakInfo.map((info, ti) => {
        const minf = find(u8, info.mdia, 'minf');
        const minfKids = kids(u8, minf).filter(k => k.type !== 'stbl').map(k => u8.slice(k.start, k.end));
        const newMinf = box('minf', ...minfKids, stbl(info, offsetsPerTrack[ti]));
        const mdiaKids = kids(u8, info.mdia).map(k => k.type === 'mdhd' ? withDur(k, 16, 24, info.mediaDur) : k.type === 'minf' ? newMinf : u8.slice(k.start, k.end));
        const tkKids = kids(u8, info.tk).filter(k => k.type !== 'edts').map(k => k.type === 'tkhd' ? withDur(k, 20, 28, info.tDur) : k.type === 'mdia' ? box('mdia', ...mdiaKids) : u8.slice(k.start, k.end));
        return box('trak', ...tkKids);
      });
      const rest = kids(u8, moov).filter(k => !['mvhd', 'trak', 'mvex'].includes(k.type)).map(k => u8.slice(k.start, k.end));
      return box('moov', withDur(mvhdB, 16, 24, movieDur), ...traks, ...rest);
    }

    // sample data laid out track after track
    let dataLen = 0; for (const i of trakInfo) for (const x of i.T.s) dataLen += x.size;
    const big = dataLen + 16 > 0xffffffff;
    const mdatHdr = big ? 16 : 8;
    // moov size does not depend on offset values (co64 is fixed width)
    const dummy = buildMoov(trakInfo.map(i => i.T.s.map(() => 0)));
    let pos = ftyp.length + dummy.length + mdatHdr;
    const offs = trakInfo.map(i => i.T.s.map(x => { const o = pos; pos += x.size; return o; }));
    const moovOut = buildMoov(offs);
    const out = new Uint8Array(pos);
    let w = 0;
    out.set(ftyp, w); w += ftyp.length;
    out.set(moovOut, w); w += moovOut.length;
    const odv = new DataView(out.buffer);
    if (big) { odv.setUint32(w, 1); out.set(str('mdat'), w + 4); odv.setBigUint64(w + 8, BigInt(dataLen + 16)); }
    else { odv.setUint32(w, dataLen + 8); out.set(str('mdat'), w + 4); }
    w += mdatHdr;
    for (const i of trakInfo) for (const x of i.T.s) { out.set(u8.subarray(x.off, x.off + x.size), w); w += x.size; }
    return out;
  }

  g.remuxMp4 = remux;
  if (typeof module !== 'undefined') module.exports = remux;
})(typeof self !== 'undefined' ? self : globalThis);
