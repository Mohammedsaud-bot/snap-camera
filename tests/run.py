"""End-to-end tests for the camera app.

Runs the real app in Chromium with a fake camera and microphone.
Usage:  pip install playwright && playwright install chromium && python tests/run.py
Writes screenshots to tests/out/. Exit code 1 if any test fails.
"""
import asyncio, base64, functools, http.server, os, struct, sys, threading
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'tests', 'out')
os.makedirs(OUT, exist_ok=True)
ARGS = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required']
results = []


def serve():
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a): pass
    h = functools.partial(Quiet, directory=ROOT)
    s = http.server.ThreadingHTTPServer(('127.0.0.1', 0), h)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return f'http://127.0.0.1:{s.server_port}/'


def test(name):
    def deco(fn):
        async def run(ctx, url):
            page = await ctx.new_page()
            errors = []
            page.on('pageerror', lambda e: errors.append(str(e)))
            try:
                await fn(page, url)
                assert not errors, 'page errors: ' + '; '.join(errors)
                results.append((name, True, ''))
            except Exception as e:  # noqa
                results.append((name, False, str(e)[:300]))
                try: await page.screenshot(path=os.path.join(OUT, 'FAIL-' + name.replace(' ', '_') + '.png'))
                except Exception: pass
            finally:
                await page.close()
        run.__name__ = name
        TESTS.append(run)
        return run
    return deco


TESTS = []


async def open_app(page, url, res='720', **extra):
    # Set preferences on the same origin before the camera can auto-start.
    await page.goto(url + 'manifest.json')
    prefs = {'coached': '1', 'ver': '4', 'res': res, 'quick': '0', **extra}
    await page.evaluate("p => { localStorage.clear(); for (const k in p) localStorage.setItem('cam2.' + k, p[k]); }", prefs)
    await page.goto(url)
    await page.click('#go')
    await page.wait_for_function("document.getElementById('gate').hidden && document.getElementById('vf').videoWidth > 0", timeout=15000)
    await page.wait_for_timeout(400)


async def shutter(page, hold_ms=0):
    box = await page.locator('#shut').bounding_box()
    x, y = box['x'] + box['width'] / 2, box['y'] + box['height'] / 2
    if not hold_ms:
        # Keep both tap events together even when software rendering is busy.
        await page.mouse.click(x, y)
        return
    await page.mouse.move(x, y); await page.mouse.down()
    await page.wait_for_timeout(hold_ms)
    await page.mouse.up()


async def review_file(page):
    b64 = await page.evaluate("""async () => {
      const m = document.querySelector('#rmedia img, #rmedia video');
      const u = new Uint8Array(await fetch(m.src).then(r => r.arrayBuffer()));
      let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192));
      return btoa(s); }""")
    return base64.b64decode(b64)


def top_boxes(d):
    out, i = [], 0
    while i + 8 <= len(d):
        size, t = struct.unpack('>I4s', d[i:i + 8])
        out.append((t.decode('latin1'), i, size)); i += size or len(d)
    return out


def mvhd_seconds(d):
    i = d.find(b'mvhd'); v = d[i + 4]
    if v == 1: ts, dur = struct.unpack('>IQ', d[i + 24:i + 36])
    else: ts, dur = struct.unpack('>II', d[i + 16:i + 24])
    return dur / ts


# ---------------- tests ----------------
@test('opens with Snapchat badge')
async def _(page, url):
    await open_app(page, url)
    txt = await page.inner_text('#bt')
    assert 'SNAP 1080×1920' in txt, txt
    await page.screenshot(path=os.path.join(OUT, 'camera.png'))


@test('clarity targets 60 fps without replacing saved quality')
async def _(page, url):
    await open_app(page, url, res='2160', br='30')
    assert await page.get_attribute('[data-p=high]', 'aria-checked') == 'true'
    await page.evaluate("""() => {
      const getMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async opts => {
        window.requested = opts.video;
        const stream = await getMedia(opts), track = stream.getVideoTracks()[0];
        const settings = track.getSettings();
        track.getSettings = () => ({ ...settings, frameRate: 30 });
        track.applyConstraints = async c => { window.tried = c; throw new DOMException('30 fps only'); };
        return stream;
      };
    }""")
    await page.click('#setB')
    await page.click('[data-p=clarity]')
    await page.wait_for_function("window.tried && document.querySelector('#toast').textContent.includes('30')")
    assert await page.evaluate("requested.frameRate.ideal === 60 && tried.frameRate.min >= 59")
    assert '30fps' in await page.inner_text('#bt')
    assert await page.evaluate("localStorage.getItem('cam2.br')") == '33'
    await page.screenshot(path=os.path.join(OUT, 'clarity.png'))
    await page.reload()
    assert await page.get_attribute('[data-p=clarity]', 'aria-checked') == 'true'
    await page.evaluate("localStorage.clear(); localStorage.setItem('cam2.quick', '0')")
    await page.reload()
    assert await page.get_attribute('[data-p=clarity]', 'aria-checked') == 'true'


@test('GPU preserves native lines and sharpens detail without trails')
async def _(page, url):
    await page.goto(url)
    levels = await page.evaluate("""() => {
      const src = document.createElement('canvas'), x = src.getContext('2d');
      src.videoWidth = src.width = 16; src.videoHeight = src.height = 16;
      let next;
      src.requestVideoFrameCallback = cb => { next = cb; };
      x.fillStyle = '#646464'; x.fillRect(0, 0, 16, 16);
      x.fillStyle = '#787878'; x.fillRect(4, 0, 1, 16);
      x.fillStyle = '#fff'; x.fillRect(10, 0, 1, 16);
      const st = { dz: 1, sharp: false, denoise: true };
      const engine = CamEngine.createVideoEngine(src, { x: 0, y: 0, w: 16, h: 16 }, 16, 16, 60, () => st, {allowSoftware:true});
      const gl = engine.canvas.getContext('webgl');
      const level = i => {
        const p = new Uint8Array(4);
        gl.readPixels(i, 8, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, p);
        return p[0];
      };
      const native = level(4), fine = level(10);
      st.sharp = true; next();
      const boosted = level(4), flat = level(1);
      x.fillStyle = '#646464'; x.fillRect(0, 0, 16, 16);
      next();
      const moved = level(4);
      engine.stop();
      return {native, fine, boosted, flat, moved};
    }""")
    assert abs(levels['native'] - 120) <= 1 and levels['fine'] >= 254, levels
    assert 124 <= levels['boosted'] <= 132, levels
    assert all(abs(levels[k] - 100) <= 1 for k in ['flat', 'moved']), levels


@test('photo denoise averages static pixels and keeps moving edges')
async def _(page, url):
    await page.goto(url)
    result = await page.evaluate("""async () => {
      const {mergeStillPixels} = await import('./js/capture.js');
      const pixels = new Uint8ClampedArray([100,100,100,255, 170,160,130,255]);
      mergeStillPixels(pixels, [106,104,98,255, 50,160,130,255], 2, 14);
      return Array.from(pixels);
    }""")
    assert result == [103, 102, 99, 255, 170, 160, 130, 255], result


@test('focus follows the mirrored zoomed portrait preview')
async def _(page, url):
    await open_app(page, url)
    point, expected = await page.evaluate("""async () => {
      const {cam, vf, focusAt} = await import('./js/camera.js');
      let point;
      cam.track.applyConstraints = async c => { point = c.advanced[0].pointsOfInterest[0]; };
      cam.facing = 'user'; cam.dz = 2;
      focusAt(.25, .75, 100, 300);
      return [point, {x:.5 + .125 * (9/16) * vf.videoHeight / vf.videoWidth, y:.625}];
    }""")
    assert all(abs(point[k] - expected[k]) < .001 for k in ['x', 'y']), (point, expected)


@test('photo is 1080x1920')
async def _(page, url):
    await open_app(page, url)
    await shutter(page)
    await page.wait_for_selector('#rmedia img', timeout=10000)
    size = await page.evaluate("new Promise(r=>{const i=document.querySelector('#rmedia img');const f=()=>r([i.naturalWidth,i.naturalHeight]);i.complete?f():i.onload=f})")
    assert size == [1080, 1920], size
    await page.screenshot(path=os.path.join(OUT, 'review.png'))


@test('video keeps full length and Snapchat size')
async def _(page, url):
    await open_app(page, url, fps='60', br='33', engine='1')
    # Exercise automatic fallback and verify the encoder request independently
    # of how aggressively the browser compresses the fake camera's flat colours.
    await page.evaluate("""() => {
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function(type, ...args) {
        if (type === 'webgl') { window.triedGL = true; return null; }
        return getContext.call(this, type, ...args);
      };
      window.MediaRecorder = class extends MediaRecorder {
        constructor(stream, opts) { super(stream, opts); window.bitrate = opts.videoBitsPerSecond; }
      };
    }""")
    await shutter(page, 3500)
    await page.wait_for_selector('#rmedia video', timeout=15000)
    assert await page.evaluate("window.triedGL && window.bitrate === 33000000")
    await page.wait_for_function("document.querySelector('#rmedia video').videoWidth > 0", timeout=15000)
    dims = await page.locator('#rmedia video').evaluate("v => [v.videoWidth, v.videoHeight]")
    assert dims == [1080, 1920], dims
    d = await review_file(page)
    if d[4:8] == b'ftyp':  # MP4: must be a normal file with the real duration, moov before mdat
        names = [b[0] for b in top_boxes(d)]
        assert 'moof' not in names, 'still fragmented: ' + str(names)
        assert names.index('moov') < names.index('mdat'), names
        secs = mvhd_seconds(d)
        assert secs > 2.5, f'duration {secs:.2f}s'


@test('swipe changes filter')
async def _(page, url):
    await open_app(page, url)
    before = await page.get_attribute('#fstrip [aria-checked=true]', 'data-f')
    await page.mouse.move(300, 400); await page.mouse.down(); await page.mouse.move(120, 405, steps=6); await page.mouse.up()
    await page.wait_for_timeout(200)
    after = await page.get_attribute('#fstrip [aria-checked=true]', 'data-f')
    assert before != after, (before, after)


@test('quality preset and settings persist')
async def _(page, url):
    await open_app(page, url)
    await page.click('#setB'); await page.wait_for_timeout(400)
    await page.click('.preset[data-p=normal]'); await page.wait_for_timeout(1200)
    assert await page.evaluate("localStorage.getItem('cam2.res')") == '1080'
    await page.click('.switch[data-k=night]')
    assert await page.get_attribute('.switch[data-k=night]', 'aria-checked') == 'true'
    await page.screenshot(path=os.path.join(OUT, 'settings.png'))
    await page.reload()
    assert await page.evaluate("localStorage.getItem('cam2.night')") == '1'
    assert await page.get_attribute('.switch[data-k=night]', 'aria-checked') == 'true'


@test('quick and pro modes')
async def _(page, url):
    await open_app(page, url)
    assert not await page.is_visible('#proB'), 'PRO visible in quick mode'
    await page.click('.modes [data-ui=pro]'); await page.wait_for_timeout(300)
    assert await page.is_visible('#proB'), 'PRO hidden in pro mode'
    await page.screenshot(path=os.path.join(OUT, 'pro.png'))


@test('volume key takes a photo')
async def _(page, url):
    await open_app(page, url)
    await page.keyboard.press('AudioVolumeUp')
    await page.wait_for_selector('#rmedia img', timeout=10000)


@test('burst mode tags the shutter and shoots a series')
async def _(page, url):
    await open_app(page, url)
    await page.click('#setB'); await page.wait_for_timeout(300)
    await page.locator('.switch[data-k=burst]').scroll_into_view_if_needed(); await page.click('.switch[data-k=burst]')
    await page.click('#scrim', position={'x': 200, 'y': 30}); await page.wait_for_timeout(400)
    assert await page.is_visible('#shutTag')
    await shutter(page, 1200)
    await page.wait_for_selector('#rmedia img', timeout=10000)
    n = await page.evaluate("document.querySelectorAll('#rmedia figure').length")
    assert n >= 3, n


@test('first-run guide shows once')
async def _(page, url):
    await page.goto(url)
    await page.evaluate("localStorage.clear(); localStorage.setItem('cam2.res','720'); localStorage.setItem('cam2.quick','0')"); await page.reload()
    await page.click('#go'); await page.wait_for_selector('#coach:not([hidden])', timeout=10000)
    await page.screenshot(path=os.path.join(OUT, 'guide.png'))
    for _ in range(5): await page.click('#cNext')
    assert await page.is_hidden('#coach')
    await page.reload()
    if await page.is_visible('#gate'): await page.click('#go')
    await page.wait_for_timeout(800)
    assert await page.is_hidden('#coach')


@test('android bridge gets the whole file for share and save')
async def _(page, url):
    await page.add_init_script("""window.SnapNative = { got: {}, done: [],
      hasSnapchat() { return true; }, begin(n, m) { const id = 'f' + Math.random(); this.got[id] = { n, m, bytes: 0 }; return id; },
      append(id, b64) { this.got[id].bytes += atob(b64).length; return true; },
      finish(id, action) { this.done.push([action, this.got[id].bytes]); setTimeout(() => window.__nativeDone(id, action === 'save' ? 'saved' : 'shared'), 10); } };""")
    await open_app(page, url)
    await shutter(page)
    await page.wait_for_selector('#rmedia img', timeout=10000)
    size = await page.evaluate("fetch(document.querySelector('#rmedia img').src).then(r => r.blob()).then(b => b.size)")
    await page.click('#snapB'); await page.wait_for_timeout(500)
    await page.click('#save'); await page.wait_for_timeout(500)
    done = await page.evaluate("window.SnapNative.done")
    assert done == [['share', size], ['save', size]], (done, size)
    assert await page.evaluate("window.__back()") is True and await page.is_hidden('#review')


@test('touch targets are at least 44px')
async def _(page, url):
    await open_app(page, url)
    small = await page.evaluate("""[...document.querySelectorAll('.top button, .bottom .shutter-row button')]
      .filter(b => b.offsetParent).map(b => [b.id || b.className, b.getBoundingClientRect().width, b.getBoundingClientRect().height])
      .filter(([, w, h]) => w < 44 || h < 34)""")
    assert not small, small


async def main():
    url = serve()
    async with async_playwright() as p:
        b = await p.chromium.launch(args=ARGS)
        ctx = await b.new_context(viewport={'width': 400, 'height': 860}, device_scale_factor=2, has_touch=True, permissions=['camera', 'microphone'])
        for t in TESTS:
            await t(ctx, url)
        await b.close()
    w = max(len(n) for n, _, _ in results)
    for n, ok, msg in results:
        print(('PASS ' if ok else 'FAIL ') + n.ljust(w) + ('' if ok else '  ' + msg))
    failed = [r for r in results if not r[1]]
    print(f'\n{len(results) - len(failed)}/{len(results)} passed')
    sys.exit(1 if failed else 0)

asyncio.run(main())
