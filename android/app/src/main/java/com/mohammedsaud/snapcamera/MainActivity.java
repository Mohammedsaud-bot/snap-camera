package com.mohammedsaud.snapcamera;

import android.Manifest;
import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import androidx.core.content.FileProvider;
import androidx.webkit.WebViewAssetLoader;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

/**
 * Native shell for the camera web app.
 * - Serves the bundled app from https://appassets.androidplatform.net/app/ (secure origin, works offline).
 * - Grants camera/mic to the page, opens the phone camera for MAX, and turns volume / headset keys into the shutter.
 * - Shares straight into Snapchat and saves to the gallery through a small JS bridge (WebView has no Web Share).
 */
public class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String START = "https://" + HOST + "/app/index.html";
    private static final String ONLINE = "https://mohammedsaud-bot.github.io/snap-camera/";
    private static final String SNAPCHAT = "com.snapchat.android";
    private static final int REQ_PERM = 1, REQ_FILE = 2;

    private WebView web;
    private PermissionRequest pendingWebPerm;
    private ValueCallback<Uri[]> fileCallback;
    private Uri captureUri;
    private final Map<String, OutputStream> outs = new HashMap<>();
    private final Map<String, File> files = new HashMap<>();
    private final Map<String, String> mimes = new HashMap<>();
    private final StringBuilder diag = new StringBuilder();
    private final android.os.Handler ui = new android.os.Handler(android.os.Looper.getMainLooper());
    private volatile boolean pageReady = false;
    private int attempt = 0; // 0 = bundled app, 1 = online app

    private void log(String m) { synchronized (diag) { diag.append(m).append('\n'); if (diag.length() > 6000) diag.delete(0, diag.length() - 6000); } android.util.Log.i("SnapCam", m); }

    // serve bundled files with the right MIME types (module scripts refuse anything but JavaScript)
    private WebResourceResponse asset(String path) {
        if (path.isEmpty() || path.endsWith("/")) path += "index.html";
        String ext = path.substring(path.lastIndexOf('.') + 1).toLowerCase();
        String mime;
        switch (ext) {
            case "html": mime = "text/html"; break;
            case "js": mime = "text/javascript"; break;
            case "css": mime = "text/css"; break;
            case "json": mime = "application/json"; break;
            case "png": mime = "image/png"; break;
            case "svg": mime = "image/svg+xml"; break;
            case "md": mime = "text/plain"; break;
            default: mime = "application/octet-stream";
        }
        try {
            WebResourceResponse r = new WebResourceResponse(mime, "utf-8", getAssets().open(path));
            Map<String, String> h = new HashMap<>(); h.put("Cache-Control", "no-cache"); h.put("Access-Control-Allow-Origin", "*");
            r.setResponseHeaders(h);
            return r;
        } catch (Exception e) {
            log("missing asset: " + path);
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", null, null);
        }
    }

    // if the page has not said it is ready, try the other copy, then show what went wrong
    private void watchdog() {
        final int a = attempt;
        ui.postDelayed(() -> {
            if (pageReady || a != attempt) return;
            if (attempt == 0) { log("not ready -> reloading"); attempt = 1; web.loadUrl(START); watchdog(); }
            else showDiag();
        }, 15000);
    }

    private void showDiag() {
        String t; synchronized (diag) { t = diag.toString(); }
        new android.app.AlertDialog.Builder(this).setTitle("التطبيق ما اشتغل — صوّر هالرسالة")
                .setMessage("WebView: " + webViewVersion() + "\nAndroid " + Build.VERSION.RELEASE + " · " + Build.MANUFACTURER + " " + Build.MODEL + "\n\n" + t)
                .setPositiveButton("إعادة المحاولة", (d, w) -> { attempt = 0; pageReady = false; web.loadUrl(START); watchdog(); })
                .setNegativeButton("إغلاق", null).show();
    }

    private String webViewVersion() {
        try { return WebView.getCurrentWebViewPackage().versionName; } catch (Exception e) { return "?"; }
    }

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        immersive();

        final WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .addPathHandler("/app/", this::asset)
                .build();

        web = new WebView(this);
        web.setBackgroundColor(0xFF000000);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setUserAgentString(s.getUserAgentString() + " SnapCamApp/1");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                return loader.shouldInterceptRequest(req.getUrl());
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest req, android.webkit.WebResourceError err) {
                log("load error " + err.getErrorCode() + " " + err.getDescription() + " " + req.getUrl());
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest req, WebResourceResponse res) {
                log("http " + res.getStatusCode() + " " + req.getUrl());
            }

            @Override
            public void onPageFinished(WebView view, String url) { log("page finished " + url); }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) { log("page started " + url); }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (HOST.equals(u.getHost())) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) { }
                return true;
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(android.webkit.ConsoleMessage m) {
                if (m.messageLevel() == android.webkit.ConsoleMessage.MessageLevel.ERROR || m.messageLevel() == android.webkit.ConsoleMessage.MessageLevel.WARNING)
                    log("js " + m.messageLevel() + ": " + m.message() + " @" + m.sourceId() + ":" + m.lineNumber());
                return true;
            }

            @Override
            public void onPermissionRequest(final PermissionRequest r) {
                runOnUiThread(() -> {
                    if (hasMediaPermission()) r.grant(r.getResources());
                    else { pendingWebPerm = r; askMediaPermission(); }
                });
            }

            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = cb;
                captureUri = null;
                boolean video = false;
                for (String a : p.getAcceptTypes()) if (a != null && a.contains("video")) video = true;
                try {
                    if (p.isCaptureEnabled()) {
                        File dir = new File(getCacheDir(), "shared");
                        dir.mkdirs();
                        File f = new File(dir, "max-" + System.currentTimeMillis() + (video ? ".mp4" : ".jpg"));
                        captureUri = FileProvider.getUriForFile(MainActivity.this, getPackageName() + ".files", f);
                        Intent i = new Intent(video ? MediaStore.ACTION_VIDEO_CAPTURE : MediaStore.ACTION_IMAGE_CAPTURE);
                        i.putExtra(MediaStore.EXTRA_OUTPUT, captureUri);
                        i.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        startActivityForResult(i, REQ_FILE);
                    } else {
                        startActivityForResult(p.createIntent(), REQ_FILE);
                    }
                } catch (Exception e) {
                    fileCallback.onReceiveValue(null);
                    fileCallback = null;
                    return false;
                }
                return true;
            }
        });

        web.addJavascriptInterface(new Bridge(), "SnapNative");
        if (!hasMediaPermission()) askMediaPermission();
        log("start " + webViewVersion());
        web.loadUrl(START);
        watchdog();
    }

    // ---------- permissions ----------
    private boolean hasMediaPermission() {
        return checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
                && checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
    }

    private void askMediaPermission() {
        requestPermissions(new String[]{Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO}, REQ_PERM);
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] res) {
        super.onRequestPermissionsResult(code, perms, res);
        if (code != REQ_PERM || pendingWebPerm == null) return;
        if (hasMediaPermission()) pendingWebPerm.grant(pendingWebPerm.getResources());
        else pendingWebPerm.deny();
        pendingWebPerm = null;
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (code != REQ_FILE || fileCallback == null) return;
        Uri[] out = null;
        if (result == RESULT_OK) {
            if (captureUri != null) out = new Uri[]{captureUri};
            else out = WebChromeClient.FileChooserParams.parseResult(result, data);
        }
        fileCallback.onReceiveValue(out);
        fileCallback = null;
        captureUri = null;
    }

    // ---------- hardware buttons -> shutter ----------
    @Override
    public boolean dispatchKeyEvent(KeyEvent e) {
        String key = null;
        switch (e.getKeyCode()) {
            case KeyEvent.KEYCODE_VOLUME_UP: key = "AudioVolumeUp"; break;
            case KeyEvent.KEYCODE_VOLUME_DOWN: key = "AudioVolumeDown"; break;
            case KeyEvent.KEYCODE_HEADSETHOOK: key = "HeadsetHook"; break;
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE: key = "MediaPlayPause"; break;
            case KeyEvent.KEYCODE_CAMERA: key = "Camera"; break;
        }
        if (key == null) return super.dispatchKeyEvent(e);
        if (e.getAction() == KeyEvent.ACTION_DOWN && e.getRepeatCount() == 0) sendKey("keydown", key);
        else if (e.getAction() == KeyEvent.ACTION_UP) sendKey("keyup", key);
        return true; // keep the volume as it is
    }

    private void sendKey(String type, String key) {
        web.evaluateJavascript("window.dispatchEvent(new KeyboardEvent('" + type + "',{key:'" + key + "',bubbles:true,cancelable:true}))", null);
    }

    @Override
    public void onBackPressed() {
        web.evaluateJavascript("window.__back?String(window.__back()):'false'", v -> {
            if (v == null || !v.contains("true")) MainActivity.super.onBackPressed();
        });
    }

    @Override
    public void onWindowFocusChanged(boolean focus) {
        super.onWindowFocusChanged(focus);
        if (focus) immersive();
    }

    @SuppressWarnings("deprecation")
    private void immersive() {
        // status bar only: hiding the navigation bar makes Android cover the app with a "Viewing full screen" notice
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
    }

    @Override
    protected void onPause() { super.onPause(); web.onPause(); }

    @Override
    protected void onResume() { super.onResume(); web.onResume(); }

    // ---------- JS bridge: files in chunks, then share or save ----------
    private void notifyJs(String id, String state) {
        runOnUiThread(() -> web.evaluateJavascript("window.__nativeDone&&window.__nativeDone('" + id + "','" + state + "')", null));
    }

    private class Bridge {
        @JavascriptInterface
        public void log(String m) { MainActivity.this.log("page: " + m); }

        @JavascriptInterface
        public void ready() { pageReady = true; log("page ready (" + (attempt == 0 ? "bundled" : "online") + ")"); }

        @JavascriptInterface
        public void diagnostics() { runOnUiThread(MainActivity.this::showDiag); }

        @JavascriptInterface
        public boolean hasSnapchat() {
            return getPackageManager().getLaunchIntentForPackage(SNAPCHAT) != null;
        }

        @JavascriptInterface
        public String begin(String name, String mime) {
            try {
                File dir = new File(getCacheDir(), "shared");
                dir.mkdirs();
                for (File old : dir.listFiles()) if (System.currentTimeMillis() - old.lastModified() > 3600_000L) old.delete();
                String safe = name.replaceAll("[^A-Za-z0-9._-]", "_");
                File f = new File(dir, safe);
                String id = UUID.randomUUID().toString();
                outs.put(id, new FileOutputStream(f));
                files.put(id, f);
                mimes.put(id, mime);
                return id;
            } catch (Exception e) { return ""; }
        }

        @JavascriptInterface
        public boolean append(String id, String b64) {
            try { outs.get(id).write(Base64.decode(b64, Base64.DEFAULT)); return true; }
            catch (Exception e) { return false; }
        }

        @JavascriptInterface
        public void finish(final String id, final String action) {
            try { OutputStream o = outs.remove(id); if (o != null) o.close(); } catch (Exception ignored) { }
            final File f = files.remove(id);
            final String mime = mimes.remove(id);
            if (f == null) { notifyJs(id, "error"); return; }
            if ("save".equals(action)) {
                new Thread(() -> notifyJs(id, saveToGallery(f, mime) ? "saved" : "error")).start();
            } else {
                runOnUiThread(() -> { share(f, mime); notifyJs(id, "shared"); });
            }
        }
    }

    private void share(File f, String mime) {
        Uri u = FileProvider.getUriForFile(this, getPackageName() + ".files", f);
        Intent send = new Intent(Intent.ACTION_SEND);
        send.setType(mime);
        send.putExtra(Intent.EXTRA_STREAM, u);
        send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        if (getPackageManager().getLaunchIntentForPackage(SNAPCHAT) != null) {
            Intent snap = new Intent(send).setPackage(SNAPCHAT);
            try { startActivity(snap); return; } catch (Exception ignored) { }
        }
        startActivity(Intent.createChooser(send, "أرسل"));
    }

    private boolean saveToGallery(File f, String mime) {
        boolean video = mime != null && mime.startsWith("video");
        ContentValues v = new ContentValues();
        v.put(MediaStore.MediaColumns.DISPLAY_NAME, f.getName());
        v.put(MediaStore.MediaColumns.MIME_TYPE, mime);
        v.put(MediaStore.MediaColumns.RELATIVE_PATH, (video ? Environment.DIRECTORY_MOVIES : Environment.DIRECTORY_PICTURES) + "/Snap Camera");
        v.put(MediaStore.MediaColumns.IS_PENDING, 1);
        ContentResolver cr = getContentResolver();
        Uri col = video ? MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                : MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
        Uri item = cr.insert(col, v);
        if (item == null) return false;
        try (InputStream in = new FileInputStream(f); OutputStream out = cr.openOutputStream(item)) {
            byte[] buf = new byte[1 << 16];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        } catch (Exception e) {
            cr.delete(item, null, null);
            return false;
        }
        v.clear();
        v.put(MediaStore.MediaColumns.IS_PENDING, 0);
        cr.update(item, v, null, null);
        return true;
    }
}
