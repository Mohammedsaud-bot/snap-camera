// Camera engine: GPU video pipeline + pro overlays.
// Video: supersampled 4K -> 1080x1920 downscale, temporal noise reduction,
// sharpening and colour grading, all on the GPU, then recorded.
(function (g) {
  'use strict';

  // ---------- CSS filter string -> grade params ----------
  function gradeOf(css) {
    const p = { bri: 1, con: 1, sat: 1, sep: 0, hue: 0, gray: 0 };
    if (!css || css === 'none') return p;
    const re = /([a-z-]+)\(([-\d.]+)(deg|px)?\)/g; let m;
    while ((m = re.exec(css))) {
      const v = +m[2];
      if (m[1] === 'brightness') p.bri *= v;
      else if (m[1] === 'contrast') p.con *= v;
      else if (m[1] === 'saturate') p.sat *= v;
      else if (m[1] === 'sepia') p.sep = Math.max(p.sep, v);
      else if (m[1] === 'hue-rotate') p.hue += v;
      else if (m[1] === 'grayscale') p.gray = Math.max(p.gray, v);
    }
    return p;
  }

  const VS = 'attribute vec2 p;varying vec2 uv;void main(){uv=p*.5+.5;gl_Position=vec4(p,0.,1.);}';
  // Pass 1 stores unsharpened history. Sample the pixel centre at 1:1 or
  // when zoomed in. Extra taps there would blur fine lines on every frame.
  const FS1 = `precision highp float;varying vec2 uv;
uniform sampler2D vid,prev;uniform vec4 crop;uniform vec2 tap;uniform float mir,dn;
vec3 S(vec2 u){return texture2D(vid,u).rgb;}
void main(){
 vec2 q=vec2(uv.x,1.-uv.y);if(mir>.5)q.x=1.-q.x;
 vec2 u=crop.xy+q*crop.zw;
 vec3 c;
 if(tap.x+tap.y>0.){
   vec2 d=vec2(tap.x,-tap.y);
   c=(S(u+tap)+S(u-tap)+S(u+d)+S(u-d))*.25;
 }else c=S(u);
 if(dn>0.){
   vec3 pr=texture2D(prev,uv).rgb;
   vec3 diff=abs(c-pr);
   float motion=max(max(diff.r,diff.g),diff.b);
   c=mix(c,pr,dn*(1.-smoothstep(.012,.055,motion)));
 }
 gl_FragColor=vec4(c,1.);}`;
  // Pass 2: boost luminance detail at output resolution, then colour grade.
  // Ignore tiny noise and taper the boost on hard edges to avoid halos.
  const FS2 = `precision highp float;varying vec2 uv;uniform sampler2D t;uniform vec2 px;
uniform float sharp,bri,con,sat,sep,hue,gray;
const vec3 Y=vec3(.2126,.7152,.0722);
float lum(vec2 p){return dot(texture2D(t,p).rgb,Y);}
void main(){
 vec3 c=texture2D(t,uv).rgb;
 if(sharp>0.){
   vec2 dx=vec2(px.x,0.),dy=vec2(0.,px.y);
   float mean=(lum(uv+dx)+lum(uv-dx)+lum(uv+dy)+lum(uv-dy))*.25;
   float d=dot(c,Y)-mean;
   float detail=max(abs(d)-.006,0.)*(1.-smoothstep(.05,.20,abs(d)));
   c=clamp(c+sign(d)*min(.045,detail*sharp),0.,1.);
 }
 c=(c*bri-.5)*con+.5;
 float l=dot(c,vec3(.2126,.7152,.0722));c=mix(vec3(l),c,sat);
 float a=radians(hue),co=cos(a),si=sin(a);
 mat3 H=mat3(.213+co*.787-si*.213,.213-co*.213+si*.143,.213-co*.213-si*.787,
             .715-co*.715-si*.715,.715+co*.285+si*.140,.715-co*.715+si*.715,
             .072-co*.072+si*.928,.072-co*.072-si*.283,.072+co*.928+si*.072);
 c=H*c;
 vec3 se=vec3(dot(c,vec3(.393,.769,.189)),dot(c,vec3(.349,.686,.168)),dot(c,vec3(.272,.534,.131)));c=mix(c,se,sep);
 c=mix(c,vec3(dot(c,vec3(.2126,.7152,.0722))),gray);
 gl_FragColor=vec4(clamp(c,0.,1.),1.);}`;

  function sh(gl, type, src) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; }
  function prog(gl, fs) {
    const p = gl.createProgram(); gl.attachShader(p, sh(gl, gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl, gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name] = gl.getUniformLocation(p, a.name); }
    return { p, u };
  }
  function tex(gl, w, h) {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    if (w) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    return t;
  }

  // video: <video>, c: crop {x,y,w,h} in source px, out size, live() -> {dz, mirror, filter, sharp, denoise}
  function createVideoEngine(video, c, outW, outH, fps, live, { allowSoftware = false } = {}) {
    const cv = document.createElement('canvas'); cv.width = outW; cv.height = outH;
    const gl = cv.getContext('webgl', { alpha: false, antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: true, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: !allowSoftware });
    if (!gl) throw new Error('no webgl');
    // Some browsers accept the performance flag even on a CPU renderer.
    // At 1080p it can miss the entire recording. Use the canvas fallback.
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    if (!allowSoftware && info && /swiftshader|llvmpipe|softpipe|software rasterizer/i.test(gl.getParameter(info.UNMASKED_RENDERER_WEBGL))) {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      throw new Error('software WebGL');
    }
    const P1 = prog(gl, FS1), P2 = prog(gl, FS2);
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const vt = tex(gl);
    const T = [tex(gl, outW, outH), tex(gl, outW, outH)], F = T.map(t => { const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); return f; });
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    let cur = 0, frames = 0, on = true, vtrack = null, lastZoom;
    const sw = video.videoWidth, shh = video.videoHeight;

    function draw() {
      if (!on) return;
      const st = live();
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, vt);
      try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video); } catch (e) { }
      // pass 1 -> T[cur]
      gl.bindFramebuffer(gl.FRAMEBUFFER, F[cur]); gl.viewport(0, 0, outW, outH);
      gl.useProgram(P1.p);
      const w = c.w / st.dz, h = c.h / st.dz, x = c.x + (c.w - w) / 2, y = c.y + (c.h - h) / 2;
      gl.uniform4f(P1.u.crop, x / sw, y / shh, w / sw, h / shh);
      gl.uniform2f(P1.u.tap, Math.max(0, w / outW - 1) * .5 / sw, Math.max(0, h / outH - 1) * .5 / shh);
      gl.uniform1f(P1.u.mir, st.mirror ? 1 : 0);
      gl.uniform1f(P1.u.dn, st.denoise && st.dz === lastZoom ? .45 : 0);
      lastZoom = st.dz;
      gl.uniform1i(P1.u.vid, 0);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, T[1 - cur]); gl.uniform1i(P1.u.prev, 1);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      // pass 2 -> screen
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, outW, outH);
      gl.useProgram(P2.p);
      const gp = gradeOf(st.filter);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, T[cur]); gl.uniform1i(P2.u.t, 0);
      gl.uniform2f(P2.u.px, 1 / outW, 1 / outH);
      gl.uniform1f(P2.u.sharp, st.sharp ? .95 : 0);
      gl.uniform1f(P2.u.bri, gp.bri); gl.uniform1f(P2.u.con, gp.con); gl.uniform1f(P2.u.sat, gp.sat);
      gl.uniform1f(P2.u.sep, gp.sep); gl.uniform1f(P2.u.hue, gp.hue); gl.uniform1f(P2.u.gray, gp.gray);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      cur = 1 - cur; frames++;
      if (vtrack && vtrack.requestFrame) vtrack.requestFrame();
      if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(draw); else requestAnimationFrame(draw);
    }
    // push a frame to the recorder after every GPU draw (an off-screen WebGL canvas is not composited on its own)
    const stream = cv.captureStream(fps);
    vtrack = stream.getVideoTracks()[0];
    draw();
    return { stream, canvas: cv, frames: () => frames, stop() {
      on = false; vtrack.stop();
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    } };
  }

  // ---------- pro overlays: histogram, zebra (over-exposure), focus peaking ----------
  function createAnalyzer(video, overlay, hist, get) {
    const W = 180, H = 320, small = document.createElement('canvas'); small.width = W; small.height = H;
    const sx = small.getContext('2d', { willReadFrequently: true });
    const ox = overlay.getContext('2d'), hx = hist.getContext('2d');
    let t = 0, on = true;
    function tick() {
      if (!on) return;
      const o = get();
      if ((o.hist || o.zebra || o.peak) && video.videoWidth) {
        const c = o.crop(video.videoWidth, video.videoHeight);
        const ar = c.w / c.h, w = ar >= W / H ? W : Math.round(H * ar), h = ar >= W / H ? Math.round(W / ar) : H;
        if (small.width !== w || small.height !== h) { small.width = w; small.height = h; }
        if (overlay.width !== w || overlay.height !== h) { overlay.width = w; overlay.height = h; }
        sx.drawImage(video, c.x, c.y, c.w, c.h, 0, 0, w, h);
        const d = sx.getImageData(0, 0, w, h).data, n = w * h, L = new Uint8Array(n);
        for (let i = 0, j = 0; j < n; i += 4, j++) L[j] = (d[i] * 54 + d[i + 1] * 183 + d[i + 2] * 19) >> 8;
        // histogram
        hist.hidden = !o.hist;
        if (o.hist) {
          const b = new Uint32Array(64); for (let j = 0; j < n; j++) b[L[j] >> 2]++;
          let mx = 1; for (const v of b) mx = Math.max(mx, v);
          const hw = hist.width, hh = hist.height; hx.clearRect(0, 0, hw, hh);
          hx.fillStyle = 'rgba(0,0,0,.35)'; hx.fillRect(0, 0, hw, hh);
          hx.fillStyle = 'rgba(255,255,255,.85)';
          for (let k = 0; k < 64; k++) { const v = Math.sqrt(b[k] / mx) * (hh - 4); hx.fillRect(k * hw / 64, hh - v, hw / 64 + .5, v); }
          if (b[63] > n * .02) { hx.fillStyle = '#ff3b30'; hx.fillRect(hw - 4, 0, 4, hh); }
          if (b[0] > n * .02) { hx.fillStyle = '#4c9dff'; hx.fillRect(0, 0, 4, hh); }
        }
        // zebra + peaking
        const img = ox.createImageData(w, h), p = img.data;
        if (o.zebra) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          const j = y * w + x; if (L[j] > 247 && ((x + y + (t >> 1)) & 6) < 3) { const k = j * 4; p[k] = 255; p[k + 1] = 40; p[k + 2] = 40; p[k + 3] = 200; }
        }
        if (o.peak) {
          let sum = 0, cnt = 0; const G = new Uint16Array(n);
          for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
            const j = y * w + x;
            const gx = -L[j - w - 1] - 2 * L[j - 1] - L[j + w - 1] + L[j - w + 1] + 2 * L[j + 1] + L[j + w + 1];
            const gy = -L[j - w - 1] - 2 * L[j - w] - L[j - w + 1] + L[j + w - 1] + 2 * L[j + w] + L[j + w + 1];
            const m = Math.abs(gx) + Math.abs(gy); G[j] = m; sum += m; cnt++;
          }
          const th = Math.max(140, (sum / Math.max(1, cnt)) * 3.2);
          for (let j = 0; j < n; j++) if (G[j] > th) { const k = j * 4; p[k] = 60; p[k + 1] = 255; p[k + 2] = 90; p[k + 3] = 235; }
        }
        ox.putImageData(img, 0, 0);
        overlay.hidden = !(o.zebra || o.peak);
      } else { overlay.hidden = true; hist.hidden = true; }
      t++;
      setTimeout(tick, 120);
    }
    tick();
    return { stop() { on = false; } };
  }

  g.CamEngine = { createVideoEngine, createAnalyzer, gradeOf };
})(self);
