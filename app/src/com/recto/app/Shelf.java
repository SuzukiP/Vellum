package com.recto.app;

import android.content.*;
import android.database.Cursor;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.*;
import java.io.*;
import java.util.*;
import org.json.*;

/**
 * The documents on the phone. A key names one: "m12" is file 12 in the phone's own index, "bxyz~name.pdf" a copy kept inside the app.
 * Nothing here goes online.
 */
class Shelf {
    static final String[] EXT = { "pdf", "docx", "doc", "xlsx", "xls", "csv", "pptx", "ppt" };
    private static final Uri ALL = Uri.parse("content://media/external/file");

    static String mime(String n) {
        n = n.toLowerCase(Locale.ROOT); String o = "application/vnd.openxmlformats-officedocument.";
        return n.endsWith(".pdf") ? "application/pdf" : n.endsWith(".docx") ? o + "wordprocessingml.document" : n.endsWith(".xlsx") ? o + "spreadsheetml.sheet" : n.endsWith(".pptx") ? o + "presentationml.presentation"
            : n.endsWith(".doc") ? "application/msword" : n.endsWith(".xls") ? "application/vnd.ms-excel" : n.endsWith(".ppt") ? "application/vnd.ms-powerpoint" : n.endsWith(".csv") ? "text/csv" : n.endsWith(".txt") ? "text/plain"
            : n.endsWith(".json") ? "application/json" : n.endsWith(".png") ? "image/png" : "image/jpeg";
    }
    static boolean doc(String n) { for (String e : EXT) if (n.toLowerCase(Locale.ROOT).endsWith("." + e)) return true; return false; }
    private static File in(Context c, String d) { File f = new File(c.getFilesDir(), d); f.mkdirs(); return f; }
    static File box(Context c) { return in(c, "box"); }
    private static String id() { return Long.toString(System.currentTimeMillis(), 36) + Integer.toString(new Random().nextInt(1296), 36); }
    private static String plain(String n) { n = n.replaceAll("[\\\\/:*?\"<>|\\x00-\\x1f]", " ").trim(); while (n.startsWith(".")) n = n.substring(1); if (n.length() > 120) n = n.substring(0, 100) + n.substring(n.lastIndexOf('.') < n.length() - 8 ? n.length() : n.lastIndexOf('.')); return n.isEmpty() ? "file" : n; }

    /** May the app see every document on the phone? */
    static boolean allowed(Context c) {
        if (Build.VERSION.SDK_INT >= 30) try { return (Boolean) Environment.class.getMethod("isExternalStorageManager").invoke(null); } catch (Exception e) { return false; }
        return c.checkSelfPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE) == android.content.pm.PackageManager.PERMISSION_GRANTED;
    }

    static JSONArray list(Context c) {
        JSONArray out = new JSONArray(); StringBuilder w = new StringBuilder(); String[] a = new String[EXT.length];
        for (int i = 0; i < EXT.length; i++) { w.append(i > 0 ? " OR " : "").append("_display_name LIKE ?"); a[i] = "%." + EXT[i]; }
        try {
            Cursor q = c.getContentResolver().query(ALL, new String[] { "_id", "_display_name", "_size", "date_modified", "_data" }, w.toString(), a, "date_modified DESC");
            if (q != null) try { while (q.moveToNext() && out.length() < 4000) {
                String n = q.getString(1), p = q.getString(4); if (n == null || q.getLong(2) <= 0 || n.startsWith(".")) continue; String d = p == null ? "" : new File(p).getParent(); d = d == null ? "" : d.substring(d.lastIndexOf('/') + 1);
                out.put(one("m" + q.getLong(0), n, q.getLong(2), q.getLong(3) * 1000, d.equals("0") ? "" : d));
            } } finally { q.close(); }
        } catch (Exception e) { /* no permission yet: only the app's own copies */ }
        File[] l = box(c).listFiles(); if (l != null) for (File f : l) if (f.getName().indexOf('~') > 0) out.put(one("b" + f.getName(), name(f.getName()), f.length(), f.lastModified(), "Vellum"));
        return out;
    }
    private static String name(String s) { return s.substring(s.indexOf('~') + 1); }
    static JSONObject one(String k, String n, long size, long at, String dir) { try { return new JSONObject().put("key", k).put("name", n).put("size", size).put("at", at).put("dir", dir); } catch (JSONException e) { return new JSONObject(); } }

    private static File boxed(Context c, String k) { return new File(box(c), new File(k.substring(1)).getName()); }
    private static Uri media(String k) { return ContentUris.withAppendedId(ALL, Long.parseLong(k.substring(1))); }
    static InputStream open(Context c, String k) throws IOException { InputStream i = k.startsWith("b") ? new FileInputStream(boxed(c, k)) : c.getContentResolver().openInputStream(media(k)); if (i == null) throw new IOException("gone"); return i; }
    /** name, path */
    private static String[] about(Context c, String k) throws IOException {
        if (k.startsWith("b")) return new String[] { name(boxed(c, k).getName()), "" };
        Cursor q = c.getContentResolver().query(media(k), new String[] { "_display_name", "_data" }, null, null, null);
        if (q != null) try { if (q.moveToFirst()) return new String[] { q.getString(0), q.getString(1) == null ? "" : q.getString(1) }; } finally { q.close(); } throw new IOException("gone");
    }

    /** Keeps a copy of something opened from another app or the system's file picker. */
    static JSONObject keep(Context c, Uri u) throws IOException {
        String n = null; Cursor q = null; try { q = c.getContentResolver().query(u, new String[] { "_display_name" }, null, null, null); if (q != null && q.moveToFirst()) n = q.getString(0); } catch (Exception e) { /* some apps give no name */ } finally { if (q != null) q.close(); }
        String t = c.getContentResolver().getType(u); if (n == null) n = u.getLastPathSegment(); n = plain(String.valueOf(n)); n = n.substring(n.lastIndexOf('/') + 1);
        if (!doc(n) && !(t != null && t.startsWith("image/"))) { String e = t == null ? "" : t.equals("application/pdf") ? ".pdf" : t.endsWith("wordprocessingml.document") ? ".docx" : t.endsWith("spreadsheetml.sheet") ? ".xlsx" : t.endsWith("presentationml.presentation") ? ".pptx" : t.equals("application/msword") ? ".doc" : t.equals("text/csv") ? ".csv" : ""; n += e; }
        if (t != null && t.startsWith("image/") && n.indexOf('.') < 0) n += ".jpg";
        File f = new File(t != null && t.startsWith("image/") ? Files.dir(c) : box(c), id() + "~" + n); InputStream i = c.getContentResolver().openInputStream(u); if (i == null) throw new IOException("empty");
        try { MainActivity.copy(i, new FileOutputStream(f)); } catch (IOException e) { f.delete(); throw e; }
        boolean pic = f.getParentFile().equals(Files.dir(c)); JSONObject o = one((pic ? "p" : "b") + f.getName(), n, f.length(), f.lastModified(), "Vellum"); try { o.put("pic", pic); } catch (JSONException e) { /* fine */ } return o;
    }
    /** A copy to hand to another app. */
    static File lend(Context c, String k) throws IOException { String n = plain(about(c, k)[0]); File f = new File(Files.dir(c), n); MainActivity.copy(open(c, k), new FileOutputStream(f)); return f; }

    static String rename(Context c, String k, String to) {
        try {
            to = plain(to); if (k.startsWith("b")) { File f = boxed(c, k), t = new File(f.getParentFile(), f.getName().substring(0, f.getName().indexOf('~') + 1) + to); return f.renameTo(t) ? "" : "改不了名字"; }
            String p = about(c, k)[1]; if (allowed(c) && !p.isEmpty()) { File f = new File(p), t = new File(f.getParentFile(), to); if (t.exists()) return "已经有同名的文件"; if (!f.renameTo(t)) return "改不了名字"; scan(c, f, t); return ""; }
            ContentValues v = new ContentValues(); v.put("_display_name", to); return c.getContentResolver().update(media(k), v, null, null) > 0 ? "" : "改不了名字";
        } catch (Exception e) { return "改不了名字"; }
    }
    private static void scan(Context c, File... f) { String[] p = new String[f.length]; for (int i = 0; i < f.length; i++) p[i] = f[i].getPath(); MediaScannerConnection.scanFile(c, p, null, null); }

    /* ---- recycle bin: the file is copied here first, and only then taken away from where it was ---- */
    private static File bin(Context c) { return in(c, "bin"); }
    static String toss(Context c, String k) {
        File f = null, w = null;
        try {
            String[] a = about(c, k); f = new File(bin(c), id() + "~" + plain(a[0])); w = new File(f.getPath() + ".from"); Writer o = new OutputStreamWriter(new FileOutputStream(w), "UTF-8"); try { o.write(a[1]); } finally { o.close(); }
            MainActivity.copy(open(c, k), new FileOutputStream(f)); boolean gone;
            if (k.startsWith("b")) gone = boxed(c, k).delete(); else if (allowed(c) && !a[1].isEmpty()) { File p = new File(a[1]); if (p.length() != f.length()) throw new IOException("copy"); gone = p.delete(); scan(c, p); } else gone = c.getContentResolver().delete(media(k), null, null) > 0;
            if (gone) return ""; throw new IOException("kept");
        } catch (Exception e) { if (f != null) f.delete(); if (w != null) w.delete(); return "删不掉这份文件"; }
    }
    static JSONArray bins(Context c) { JSONArray o = new JSONArray(); File[] l = bin(c).listFiles(); if (l != null) for (File f : l) if (!f.getName().endsWith(".from")) o.put(one(f.getName(), name(f.getName()), f.length(), Math.max(f.lastModified(), 1), "")); return o; }
    static String back(Context c, String n) {
        File f = new File(bin(c), new File(n).getName()), w = new File(f.getPath() + ".from"); String p = "";
        try {
            if (w.exists()) { BufferedReader r = new BufferedReader(new InputStreamReader(new FileInputStream(w), "UTF-8")); try { String s = r.readLine(); if (s != null) p = s; } finally { r.close(); } }
            File t = null; if (!p.isEmpty() && allowed(c)) { t = new File(p); if (!t.getParentFile().isDirectory()) t = null; else { String s = t.getName(); int d = s.lastIndexOf('.'); for (int i = 1; t.exists(); i++) t = new File(t.getParentFile(), (d < 0 ? s : s.substring(0, d)) + " (" + i + ")" + (d < 0 ? "" : s.substring(d))); } }
            if (t == null) t = new File(box(c), id() + "~" + name(f.getName())); MainActivity.copy(new FileInputStream(f), new FileOutputStream(t)); if (t.length() != f.length()) throw new IOException("copy"); if (!p.isEmpty()) scan(c, t); f.delete(); w.delete(); return "";
        } catch (Exception e) { return "放不回去"; }
    }
    static void purge(Context c, String n) { File f = new File(bin(c), new File(n).getName()); f.delete(); new File(f.getPath() + ".from").delete(); }
    /** Thirty days in the bin, then gone. */
    static void tidy(Context c) { File[] l = bin(c).listFiles(); if (l != null) for (File f : l) if (System.currentTimeMillis() - f.lastModified() > 30L * 86400000L) f.delete(); }
}
