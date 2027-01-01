package com.recto.app;

import android.app.Activity;
import android.content.*;
import android.net.Uri;
import android.Manifest;
import android.content.pm.PackageManager;
import android.view.*;
import android.os.*;
import android.provider.MediaStore;
import android.print.*;
import android.util.Base64;
import android.webkit.*;
import android.widget.Toast;
import java.io.*;
import java.util.*;
import org.json.*;

public class MainActivity extends Activity {
    private static final String HOST = "recto.local";
    private WebView web;
    private ValueCallback<Uri[]> chooser;
    private File shot;
    private PermissionRequest asked;
    private final ArrayList<JSONObject> docs = new ArrayList<JSONObject>();
    private final ArrayList<String> shared = new ArrayList<String>();

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        web = new WebView(this);
        setContentView(web);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setTextZoom(100);
        s.setBlockNetworkLoads(true); // the page itself never goes online; only Drive.java does
        s.setMediaPlaybackRequiresUserGesture(false);
        web.addJavascriptInterface(new Bridge(), "Native");
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) { return serve(r.getUrl()); }
            @Override public boolean shouldOverrideUrlLoading(WebView v, String u) { return !HOST.equals(Uri.parse(u).getHost()); }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) { return choose(cb, p); }
            /** The page may use the camera and nothing else, after the person allows it. */
            @Override public void onPermissionRequest(final PermissionRequest q) { runOnUiThread(new Runnable() { @Override public void run() {
                boolean cam = q.getResources().length == 1 && PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(q.getResources()[0]) && HOST.equals(q.getOrigin().getHost());
                if (!cam) { q.deny(); return; }
                if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) q.grant(q.getResources());
                else { asked = q; requestPermissions(new String[] { Manifest.permission.CAMERA }, 2); }
            } }); }
            @Override public void onPermissionRequestCanceled(PermissionRequest q) { if (q == asked) asked = null; }
        });
        Drive.kick(this); if (b == null) { tidy(); take(getIntent()); }
        web.loadUrl("https://" + HOST + "/index.html");
    }

    /** Copies made for sharing are only needed for a short while. */
    private void tidy() { File[] l = Files.dir(this).listFiles(); if (l != null) for (File f : l) if (System.currentTimeMillis() - f.lastModified() > 86400000L) f.delete(); Shelf.tidy(this); }
    @Override protected void onResume() { super.onResume(); js("window.ready&&window.onFiles&&window.onFiles()", null); }

    /** The page is served from inside the APK. Any other address gets an empty 404, so nothing goes online. */
    private WebResourceResponse serve(Uri u) {
        String scheme = u.getScheme();
        if (!"https".equals(scheme) && !"http".equals(scheme)) return null;
        try {
            if (HOST.equals(u.getHost()) && u.getPath() != null) {
                String p = u.getPath().substring(1);
                if (p.startsWith("shared/")) return ok("image/jpeg", new FileInputStream(new File(Files.dir(this), new File(p).getName())));
                if (p.startsWith("f/")) { String k = p.substring(2); return ok(Shelf.mime(k), k.startsWith("p") ? new FileInputStream(new File(Files.dir(this), new File(k.substring(1)).getName())) : Shelf.open(this, k)); }
                String m = p.endsWith(".html") ? "text/html" : p.endsWith(".js") || p.endsWith(".mjs") ? "application/javascript" : p.endsWith(".css") ? "text/css" : p.endsWith(".wasm") ? "application/wasm" : "application/octet-stream";
                return ok(m, getAssets().open("www/" + p));
            }
        } catch (Exception e) { /* falls through to 404 */ }
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", new HashMap<String, String>(), new ByteArrayInputStream(new byte[0]));
    }
    private WebResourceResponse ok(String mime, InputStream in) {
        HashMap<String, String> h = new HashMap<String, String>();
        h.put("Cache-Control", "no-store");
        return new WebResourceResponse(mime, mime.startsWith("text") || mime.endsWith("javascript") ? "utf-8" : null, 200, "OK", h, in);
    }

    private boolean choose(ValueCallback<Uri[]> cb, WebChromeClient.FileChooserParams p) {
        if (chooser != null) chooser.onReceiveValue(null);
        chooser = cb; shot = null;
        try {
            if (p.isCaptureEnabled()) {
                shot = new File(Files.dir(this), "shot-" + System.currentTimeMillis() + ".jpg");
                shot.createNewFile();
                Uri u = Files.uri(shot);
                Intent i = new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, u);
                i.setClipData(ClipData.newRawUri("", u));
                i.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                startActivityForResult(i, 1);
            } else {
                boolean many = p.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType(many ? "image/*" : "*/*");
                i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, many);
                startActivityForResult(i, 1);
            }
        } catch (Exception e) {
            chooser = null; cb.onReceiveValue(null);
            Toast.makeText(this, "打不开相机或相册", Toast.LENGTH_LONG).show();
        }
        return true;
    }

    @Override protected void onActivityResult(int q, int r, Intent d) {
        if (q == 3) { final ArrayList<Uri> u = new ArrayList<Uri>(); if (r == RESULT_OK && d != null) { if (d.getClipData() != null) for (int i = 0; i < d.getClipData().getItemCount(); i++) u.add(d.getClipData().getItemAt(i).getUri()); else if (d.getData() != null) u.add(d.getData()); }
            new Thread() { @Override public void run() { JSONArray a = new JSONArray(); int bad = 0; for (Uri x : u) try { a.put(Shelf.keep(MainActivity.this, x)); } catch (Exception e) { bad++; } js("window.onPicked(" + a + "," + bad + ")", null); } }.start(); return; }
        if (q != 1 || chooser == null) return;
        ArrayList<Uri> l = new ArrayList<Uri>();
        if (r == RESULT_OK) {
            if (shot != null) { if (shot.length() > 0) l.add(Files.uri(shot)); }
            else if (d != null && d.getClipData() != null) for (int i = 0; i < d.getClipData().getItemCount(); i++) l.add(d.getClipData().getItemAt(i).getUri());
            else if (d != null && d.getData() != null) l.add(d.getData());
        }
        chooser.onReceiveValue(l.isEmpty() ? null : l.toArray(new Uri[0]));
        chooser = null;
    }

    @Override public void onRequestPermissionsResult(int c, String[] p, int[] g) {
        if (c == 4) { js("window.onFiles&&window.onFiles()", null); return; } if (c != 2 || asked == null) return;
        PermissionRequest q = asked; asked = null;
        if (g.length > 0 && g[0] == PackageManager.PERMISSION_GRANTED) q.grant(q.getResources()); else q.deny();
    }

    @Override protected void onNewIntent(Intent i) { super.onNewIntent(i); take(i); }

    /** Photos and documents shared or opened from WhatsApp, Gmail or the gallery are copied in, then the page collects them. */
    private void take(final Intent i) {
        if (i == null || (i.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
        final ArrayList<Uri> l = new ArrayList<Uri>();
        if (Intent.ACTION_SEND.equals(i.getAction())) { Uri u = i.getParcelableExtra(Intent.EXTRA_STREAM); if (u != null) l.add(u); }
        else if (Intent.ACTION_SEND_MULTIPLE.equals(i.getAction())) { ArrayList<Uri> m = i.getParcelableArrayListExtra(Intent.EXTRA_STREAM); if (m != null) l.addAll(m); }
        else if (Intent.ACTION_VIEW.equals(i.getAction()) && i.getData() != null) l.add(i.getData());
        if (l.isEmpty()) return;
        new Thread() { @Override public void run() {
            int n = 0;
            for (Uri u : l) {
                if (!"content".equals(u.getScheme()) || "com.recto.app.files".equals(u.getAuthority())) continue;
                try {
                    String t = getContentResolver().getType(u); if (t == null || !t.startsWith("image/")) { JSONObject d = Shelf.keep(MainActivity.this, u); synchronized (docs) { docs.add(d); } continue; }
                    String name = "in-" + System.currentTimeMillis() + "-" + (n++) + ".jpg";
                    InputStream in = getContentResolver().openInputStream(u);
                    copy(in, new FileOutputStream(new File(Files.dir(MainActivity.this), name)));
                    synchronized (shared) { shared.add(name); }
                } catch (Exception e) { /* skip a photo that cannot be opened */ }
            }
            js("window.ready&&(window.onShared(),window.onDocs&&window.onDocs())", null);
        } }.start();
    }
    private void js(final String s, final ValueCallback<String> cb) { runOnUiThread(new Runnable() { @Override public void run() { web.evaluateJavascript(s, cb); } }); }
    static void copy(InputStream in, OutputStream o) throws IOException {
        try { byte[] b = new byte[65536]; int n; while ((n = in.read(b)) > 0) o.write(b, 0, n); } finally { in.close(); o.close(); }
    }

    @Override public void onBackPressed() {
        js("window.onBack?window.onBack():'no'", new ValueCallback<String>() { @Override public void onReceiveValue(String v) { if (v == null || !v.contains("yes")) moveTaskToBack(true); } });
    }

    public class Bridge {
        private File f; private String mime; private OutputStream o; private String err;
        private final ArrayList<Uri> made = new ArrayList<Uri>();
        private volatile boolean kept = true;
        @JavascriptInterface public void reset() { made.clear(); kept = true; }
        @JavascriptInterface public boolean saved() { return kept; }
        @JavascriptInterface public void open() {
            if (made.isEmpty()) return; final Uri u = made.get(0);
            runOnUiThread(new Runnable() { @Override public void run() {
                try { startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(u, mime).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)); }
                catch (ActivityNotFoundException e) { Toast.makeText(MainActivity.this, "手机里没有能打开这种文件的 app，请用分享", Toast.LENGTH_LONG).show(); }
            } });
        }
        @JavascriptInterface public void settings() { runOnUiThread(new Runnable() { @Override public void run() { try { startActivity(new Intent("android.settings.APPLICATION_DETAILS_SETTINGS", Uri.parse("package:" + getPackageName()))); } catch (Exception e) { Toast.makeText(MainActivity.this, "请在手机设置里找 Vellum", Toast.LENGTH_LONG).show(); } } }); }
        /** on | waiting | time of the last success | last problem */
        @JavascriptInterface public String drive() { SharedPreferences p = Drive.prefs(MainActivity.this); return (Drive.link(MainActivity.this).isEmpty() ? 0 : 1) + "|" + Drive.waiting(MainActivity.this).length + "|" + p.getLong("ok", 0) + "|" + p.getString("err", ""); }
        @JavascriptInterface public void driveOff() { Drive.off(MainActivity.this); }
        @JavascriptInterface public void driveRetry() { Drive.kick(MainActivity.this); }
        /** Tries the link and keeps it only when it works. */
        @JavascriptInterface public void driveOn(final String link) { new Thread() { @Override public void run() { final String e = Drive.send(link, "test", "test", null); if (e.isEmpty()) Drive.prefs(MainActivity.this).edit().putString("link", link).remove("err").apply(); runOnUiThread(new Runnable() { @Override public void run() { js("window.onDrive&&window.onDrive('" + e.replaceAll("[\\\\'\n\r<>]", " ") + "')", null); } }); } }.start(); }
        @JavascriptInterface public void awake(final boolean on) { runOnUiThread(new Runnable() { @Override public void run() { if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); } }); }
        @JavascriptInterface public void dark(final boolean on) { runOnUiThread(new Runnable() { @Override public void run() {
            int c = on ? 0xff2c2a25 : 0xffcdc8b3, f = on ? 0 : View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | 0x10; // 0x10: dark buttons on a light bar
            getWindow().setStatusBarColor(c); getWindow().setNavigationBarColor(on ? 0xff2c2a25 : c); getWindow().getDecorView().setSystemUiVisibility(f);
        } }); }
        @JavascriptInterface public String takeShared() {
            synchronized (shared) { StringBuilder b = new StringBuilder(); for (String s : shared) { if (b.length() > 0) b.append(','); b.append(s); } shared.clear(); return b.toString(); }
        }
        @JavascriptInterface public void begin(String name, String m) {
            err = null; mime = m; f = new File(Files.dir(MainActivity.this), new File(name).getName());
            try { o = new FileOutputStream(f); } catch (IOException e) { err = e.toString(); }
        }
        @JavascriptInterface public void chunk(String b64) { if (err == null) try { o.write(Base64.decode(b64, Base64.DEFAULT)); } catch (Exception e) { err = e.toString(); } }
        /** Ready to share, without leaving a copy in Download. */
        @JavascriptInterface public String keep() { try { if (o != null) o.close(); } catch (IOException e) { err = e.toString(); } if (err != null) return err; made.add(Files.uri(f)); Drive.add(MainActivity.this, f); return ""; }
        @JavascriptInterface public String finish() {
            try { if (o != null) o.close(); } catch (IOException e) { err = e.toString(); }
            if (err != null) return err;
            if (Build.VERSION.SDK_INT >= 29) try {
                ContentValues v = new ContentValues();
                v.put("_display_name", f.getName()); v.put("mime_type", mime); v.put("relative_path", "Download/Vellum");
                Uri u = getContentResolver().insert(Uri.parse("content://media/external/downloads"), v);
                copy(new FileInputStream(f), getContentResolver().openOutputStream(u));
            } catch (Exception e) { kept = false; }
            else kept = false;
            made.add(Files.uri(f)); Drive.add(MainActivity.this, f);
            return "";
        }
        /* ---- documents on the phone ---- */
        @JavascriptInterface public boolean canList() { return Shelf.allowed(MainActivity.this); }
        @JavascriptInterface public void askList() { runOnUiThread(new Runnable() { @Override public void run() {
            if (Build.VERSION.SDK_INT < 30) { requestPermissions(new String[] { Manifest.permission.READ_EXTERNAL_STORAGE, Manifest.permission.WRITE_EXTERNAL_STORAGE }, 4); return; }
            try { startActivity(new Intent("android.settings.MANAGE_APP_ALL_FILES_ACCESS_PERMISSION", Uri.parse("package:" + getPackageName()))); } catch (Exception e) { try { startActivity(new Intent("android.settings.MANAGE_ALL_FILES_ACCESS_PERMISSION")); } catch (Exception x) { settings(); } }
        } }); }
        @JavascriptInterface public void list() { new Thread() { @Override public void run() { js("window.onList(" + Shelf.list(MainActivity.this) + ")", null); } }.start(); }
        /** what: pdf | pic | both | word | any */
        @JavascriptInterface public void pick(final String what, final boolean many) { runOnUiThread(new Runnable() { @Override public void run() {
            String[] m = what.equals("pdf") ? new String[] { "application/pdf" } : what.equals("pic") ? new String[] { "image/*" } : what.equals("both") ? new String[] { "application/pdf", "image/*" } : what.equals("word") ? new String[] { Shelf.mime(".docx") } : new String[] { "application/pdf", Shelf.mime(".docx"), Shelf.mime(".xlsx"), Shelf.mime(".pptx"), Shelf.mime(".doc"), Shelf.mime(".xls"), Shelf.mime(".ppt"), "text/csv", "text/comma-separated-values" };
            try { startActivityForResult(new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType(m.length == 1 ? m[0] : "*/*").putExtra(Intent.EXTRA_MIME_TYPES, m).putExtra(Intent.EXTRA_ALLOW_MULTIPLE, many), 3); }
            catch (Exception e) { Toast.makeText(MainActivity.this, "打不开手机的文件", Toast.LENGTH_LONG).show(); }
        } }); }
        @JavascriptInterface public String takeDocs() { synchronized (docs) { String s = new JSONArray(docs).toString(); docs.clear(); return s; } }
        /** Gets a document ready for share(), open() or print(). */
        @JavascriptInterface public String lend(String key) { reset(); return lendMore(key); }
        @JavascriptInterface public String lendMore(String key) { try { File x = Shelf.lend(MainActivity.this, key); String m = Shelf.mime(x.getName()); mime = made.isEmpty() || m.equals(mime) ? m : "*/*"; f = x; made.add(Files.uri(x)); return ""; } catch (Exception e) { return "这份文件打不开，可能已经被移走"; } }
        @JavascriptInterface public String rename(String key, String to) { return Shelf.rename(MainActivity.this, key, to); }
        @JavascriptInterface public String toss(String key) { return Shelf.toss(MainActivity.this, key); }
        @JavascriptInterface public String bins() { return Shelf.bins(MainActivity.this).toString(); }
        @JavascriptInterface public String back(String name) { return Shelf.back(MainActivity.this, name); }
        @JavascriptInterface public void purge(String name) { Shelf.purge(MainActivity.this, name); }
        @JavascriptInterface public void copyText(final String t) { runOnUiThread(new Runnable() { @Override public void run() { ((ClipboardManager) getSystemService(CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newPlainText("", t)); } }); }
        @JavascriptInterface public void print() {
            final File x = f; if (x == null) return;
            runOnUiThread(new Runnable() { @Override public void run() { try { ((PrintManager) getSystemService(PRINT_SERVICE)).print(x.getName(), new PrintDocumentAdapter() {
                @Override public void onLayout(PrintAttributes a, PrintAttributes b, CancellationSignal c, LayoutResultCallback cb, Bundle e) { if (c.isCanceled()) cb.onLayoutCancelled(); else cb.onLayoutFinished(new PrintDocumentInfo.Builder(x.getName()).setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT).build(), !b.equals(a)); }
                @Override public void onWrite(PageRange[] p, final ParcelFileDescriptor d, CancellationSignal c, final WriteResultCallback cb) { new Thread() { @Override public void run() { try { copy(new FileInputStream(x), new FileOutputStream(d.getFileDescriptor())); cb.onWriteFinished(new PageRange[] { PageRange.ALL_PAGES }); } catch (IOException e) { cb.onWriteFailed(null); } } }.start(); }
            }, null); } catch (Exception e) { Toast.makeText(MainActivity.this, "手机没有打印服务", Toast.LENGTH_LONG).show(); } } });
        }
        @JavascriptInterface public void share() {
            final ArrayList<Uri> l = new ArrayList<Uri>(made);
            if (l.isEmpty()) return;
            runOnUiThread(new Runnable() { @Override public void run() {
                Intent i = new Intent(l.size() > 1 ? Intent.ACTION_SEND_MULTIPLE : Intent.ACTION_SEND).setType(mime).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                if (l.size() > 1) i.putParcelableArrayListExtra(Intent.EXTRA_STREAM, l); else i.putExtra(Intent.EXTRA_STREAM, l.get(0));
                ClipData c = ClipData.newRawUri("", l.get(0));
                for (int k = 1; k < l.size(); k++) c.addItem(new ClipData.Item(l.get(k)));
                i.setClipData(c);
                startActivity(Intent.createChooser(i, null));
            } });
        }
    }
}
