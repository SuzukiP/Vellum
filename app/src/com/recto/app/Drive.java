package com.recto.app;

import android.app.job.*;
import android.content.*;
import android.util.Base64;
import android.util.Base64OutputStream;
import java.io.*;
import java.net.*;
import java.util.*;

/**
 * Sends a copy of each finished PDF to the owner's own Google Drive, through a small script that runs in their own Google account.
 * Off until a link is entered. It talks to script.google.com and nothing else. PDFs wait in a private folder until the phone is online.
 */
public class Drive extends JobService {
    private static final Object LOCK = new Object();
    private volatile boolean stopped;

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("drive", MODE_PRIVATE); }
    static String link(Context c) { return prefs(c).getString("link", ""); }
    static boolean good(String s) { return s.matches("https://script\\.google\\.com/(a/macros/[\\w.-]+|macros)/s/[\\w-]{20,}/exec"); }
    private static File dir(Context c) { File d = new File(c.getFilesDir(), "drive"); d.mkdirs(); return d; }
    static File[] waiting(Context c) {
        File[] l = dir(c).listFiles(new FilenameFilter() { @Override public boolean accept(File d, String n) { return n.endsWith(".pdf"); } });
        if (l == null) l = new File[0]; Arrays.sort(l); return l;
    }

    /** Puts a copy in the queue. The first name part keeps the order and lets the script see a repeat. */
    static void add(Context c, File f) {
        if (link(c).isEmpty() || !f.getName().toLowerCase().endsWith(".pdf")) return;
        if (f.length() > 35000000L) { prefs(c).edit().putString("err", "有一份超过 35 MB，太大不能自动传，请用分享").apply(); return; }
        String id = System.currentTimeMillis() + "-" + Integer.toHexString(new Random().nextInt()); File t = new File(dir(c), id + ".tmp");
        try {
            Writer w = new OutputStreamWriter(new FileOutputStream(new File(dir(c), id + ".name")), "UTF-8"); try { w.write(f.getName()); } finally { w.close(); }
            MainActivity.copy(new FileInputStream(f), new FileOutputStream(t)); if (!t.renameTo(new File(dir(c), id + ".pdf"))) throw new IOException("rename");
            kick(c);
        } catch (IOException e) { t.delete(); prefs(c).edit().putString("err", "手机空间不够，没有排进去").apply(); }
    }
    /** Runs as soon as there is a connection, also when the app is closed. */
    static void kick(Context c) {
        if (link(c).isEmpty() || waiting(c).length == 0) return;
        JobScheduler s = (JobScheduler) c.getSystemService(JOB_SCHEDULER_SERVICE);
        s.schedule(new JobInfo.Builder(7, new ComponentName(c, Drive.class)).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setBackoffCriteria(30000, JobInfo.BACKOFF_POLICY_EXPONENTIAL).build());
    }
    static void off(Context c) {
        ((JobScheduler) c.getSystemService(JOB_SCHEDULER_SERVICE)).cancel(7); prefs(c).edit().clear().apply();
        File[] l = dir(c).listFiles(); if (l != null) for (File f : l) f.delete();
    }

    @Override public boolean onStartJob(final JobParameters p) {
        stopped = false;
        new Thread() { @Override public void run() { boolean again = false; synchronized (LOCK) { for (File f : waiting(Drive.this)) { if (stopped) return; if (!one(f)) again = true; } } if (!stopped) jobFinished(p, again || waiting(Drive.this).length > 0); } }.start();
        return true;
    }
    @Override public boolean onStopJob(JobParameters p) { stopped = true; return true; }

    private boolean one(File f) {
        String id = f.getName().replace(".pdf", ""); File n = new File(f.getParentFile(), id + ".name"); String name = "Vellum.pdf";
        try { BufferedReader r = new BufferedReader(new InputStreamReader(new FileInputStream(n), "UTF-8")); try { String s = r.readLine(); if (s != null) name = s; } finally { r.close(); } } catch (IOException e) { /* keeps the plain name */ }
        String e = send(link(this), id, name, f);
        if (e.isEmpty()) { f.delete(); n.delete(); prefs(this).edit().remove("err").putLong("ok", System.currentTimeMillis()).apply(); return true; }
        prefs(this).edit().putString("err", e).apply(); return false;
    }

    /** One request: id, name, then the file as text. Returns "" or what went wrong, in words. f null only checks the link. */
    static String send(String link, String id, String name, File f) {
        if (!good(link)) return "链接不对";
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(link).openConnection(); c.setConnectTimeout(20000); c.setReadTimeout(120000); c.setRequestMethod("POST"); c.setDoOutput(true); c.setInstanceFollowRedirects(false); c.setChunkedStreamingMode(65536); c.setRequestProperty("Content-Type", "text/plain;charset=utf-8");
            OutputStream o = c.getOutputStream(); o.write((id + "\n" + name.replace('\n', ' ') + "\n").getBytes("UTF-8"));
            if (f != null) { Base64OutputStream b = new Base64OutputStream(o, Base64.NO_WRAP | Base64.NO_CLOSE); InputStream i = new FileInputStream(f); try { byte[] a = new byte[49152]; int k; while ((k = i.read(a)) > 0) b.write(a, 0, k); } finally { i.close(); } b.close(); }
            o.close(); int code = c.getResponseCode();
            /* Google answers with the address of the reply; only its own is followed. */
            if (code == 302 || code == 303) { URL u = new URL(c.getHeaderField("Location")); c.disconnect(); if (!"https".equals(u.getProtocol()) || !u.getHost().equals("script.googleusercontent.com")) return "链接的权限没有开给「任何人」"; c = (HttpURLConnection) u.openConnection(); c.setInstanceFollowRedirects(false); c.setConnectTimeout(20000); c.setReadTimeout(60000); code = c.getResponseCode(); }
            if (code == 401 || code == 403) return "链接的权限没有开给「任何人」"; if (code == 404) return "找不到这个链接，请重新复制"; if (code != 200) return "Google 没有收下（" + code + "），会再试";
            ByteArrayOutputStream r = new ByteArrayOutputStream(); InputStream i = c.getInputStream(); byte[] a = new byte[4096]; int k; while ((k = i.read(a)) > 0 && r.size() < 65536) r.write(a, 0, k); String s = r.toString("UTF-8").trim();
            if (s.equals("VELLUM OK")) return ""; if (s.startsWith("VELLUM ")) return s.substring(7, Math.min(s.length(), 120)); return "链接的权限没有开给「任何人」";
        } catch (UnknownHostException e) { return "没有网络，连上后会自动传"; } catch (SocketTimeoutException e) { return "网络太慢，会再试"; } catch (Exception e) { return "没有连上，会再试"; } finally { if (c != null) c.disconnect(); }
    }
}
