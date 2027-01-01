/* Worker: finds the sheet of paper, flattens it and cleans it up. Everything happens on the phone. */
importScripts('lib/opencv.js');
let C = null;
const ready = Promise.resolve(self.cv).then(async m => { C = m; if (!C.Mat) await new Promise(r => C.onRuntimeInitialized = r); C = self.cv && self.cv.Mat ? self.cv : m; postMessage({ ready: true }); });
/* Frees every matrix made inside fn, also when it fails. */
function pool(fn) { const l = []; const k = m => (l.push(m), m); try { return fn(k); } finally { for (const m of l) try { m.delete(); } catch (e) { } } }
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
/* top left, top right, bottom right, bottom left */
function order(p) { const c = [0, 1].map(i => p.reduce((s, q) => s + q[i], 0) / 4), s = [...p].sort((a, b) => Math.atan2(a[1] - c[1], a[0] - c[0]) - Math.atan2(b[1] - c[1], b[0] - c[0])); let k = 0; s.forEach((q, i) => { if (q[0] + q[1] < s[k][0] + s[k][1]) k = i; }); return [0, 1, 2, 3].map(i => s[(k + i) % 4]); }
const area = p => Math.abs(p.reduce((s, q, i) => { const n = p[(i + 1) % 4]; return s + q[0] * n[1] - n[0] * q[1]; }, 0)) / 2;
function angles(p) { return p.map((q, i) => { const a = p[(i + 3) % 4], b = p[(i + 1) % 4], u = [a[0] - q[0], a[1] - q[1]], v = [b[0] - q[0], b[1] - q[1]]; return Math.acos((u[0] * v[0] + u[1] * v[1]) / (Math.hypot(...u) * Math.hypot(...v) || 1)) * 180 / Math.PI; }); }
const img = (data, w, h) => { const m = new C.Mat(h, w, C.CV_8UC4); m.data.set(data); return m; };

/* data: RGBA of a small picture. Returns corners as fractions, with a score from 0 to 1, or null. */
function detect(data, w, h, hint) {
  return pool(k => {
    const src = k(img(data, w, h)), rgb = k(new C.Mat()), lab = k(new C.Mat()), ch = k(new C.MatVector()), A = w * h; C.cvtColor(src, rgb, C.COLOR_RGBA2RGB); C.GaussianBlur(rgb, rgb, new C.Size(5, 5), 0); C.cvtColor(rgb, lab, C.COLOR_RGB2Lab); C.split(lab, ch);
    const L = k(ch.get(0)), a = k(ch.get(1)), b = k(ch.get(2)), sheet = k(new C.Mat());
    /* Closing wipes out the printed text, so only the sheet itself has edges. */
    const n = Math.max(5, Math.round(Math.min(w, h) / 34) | 1), ker = k(C.getStructuringElement(C.MORPH_RECT, new C.Size(n, n))); C.morphologyEx(L, sheet, C.MORPH_CLOSE, ker);
    /* Strength of edges in brightness and in colour together */
    const G = k(C.Mat.zeros(h, w, C.CV_32F)), gx = k(new C.Mat()), gy = k(new C.Mat()), mg = k(new C.Mat());
    for (const [m, f] of [[sheet, 1], [a, 1.6], [b, 1.6]]) { C.Sobel(m, gx, C.CV_32F, 1, 0, 3); C.Sobel(m, gy, C.CV_32F, 0, 1, 3); C.magnitude(gx, gy, mg); C.addWeighted(G, 1, mg, f, 0, G); }
    const E = G.data32F, S = Float32Array.from(E.filter((_, i) => i % 7 === 0)).sort(), q = f => S[Math.floor(S.length * f)], strong = Math.max(15, q(.9)), cand = [];
    const take = (bin, how) => pool(z => {
      const cs = z(new C.MatVector()), hi = z(new C.Mat()); C.findContours(bin, cs, hi, C.RETR_LIST, C.CHAIN_APPROX_SIMPLE);
      for (let i = 0; i < cs.size(); i++) pool(y => {
        const c = y(cs.get(i)), r = C.boundingRect(c); if (r.width * r.height < A * .1) return; const hull = y(new C.Mat()), ap = y(new C.Mat()); C.convexHull(c, hull); const ha = C.contourArea(hull); if (ha < A * .1) return; const per = C.arcLength(hull, true);
        for (const e of [.015, .025, .04, .06, .09]) { C.approxPolyDP(hull, ap, e * per, true); if (ap.rows === 4) { const p = []; for (let j = 0; j < 4; j++) p.push([ap.data32S[j * 2], ap.data32S[j * 2 + 1]]); cand.push({ p: order(p), fill: ha / area(p), how }); break; } if (ap.rows < 4) break; }
      });
    });
    const bin = k(new C.Mat()), k3 = k(C.getStructuringElement(C.MORPH_RECT, new C.Size(3, 3))), k5 = k(C.getStructuringElement(C.MORPH_RECT, new C.Size(5, 5)));
    for (const [lo, hi] of [[20, 60], [40, 120], [10, 30]]) { C.Canny(sheet, bin, lo, hi, 3, true); C.dilate(bin, bin, k5); C.erode(bin, bin, k3); take(bin, 'edge'); }
    C.threshold(sheet, bin, 0, 255, C.THRESH_BINARY + C.THRESH_OTSU); C.morphologyEx(bin, bin, C.MORPH_OPEN, ker); take(bin, 'bright');
    /* Mask of strong combined edges, for white paper on a pale or coloured table */
    const g8 = k(new C.Mat()); G.convertTo(g8, C.CV_8U, 255 / Math.max(60, q(.985))); C.threshold(g8, bin, 0, 255, C.THRESH_BINARY + C.THRESH_OTSU); C.morphologyEx(bin, bin, C.MORPH_CLOSE, k5); take(bin, 'grad');
    /* How much of each side really lies on an edge? A side that runs along the picture border can't be checked. */
    const rate = (c, line) => {
      const p = c.p, ar = area(p) / A, an = angles(p); if (ar < .12 || ar > .995 || Math.min(...an) < 48 || Math.max(...an) > 132) return null; const s = p.map((o, i) => dist(o, p[(i + 1) % 4])); if (Math.min(...s) < Math.min(w, h) * .18) return null;
      const ratio = Math.min(s[0] / s[2], s[2] / s[0], s[1] / s[3], s[3] / s[1]); if (ratio < .45) return null;
      let sup = 0, worst = 1, rim = 0, past = 0, busy = 0; const deep = Math.max(9, Math.min(w, h) * .03); const f4 = [];
      for (let i = 0; i < 4; i++) { const u = p[i], v = p[(i + 1) % 4], N = Math.max(12, Math.round(s[i] / 5)); const nx = -(v[1] - u[1]) / s[i], ny = (v[0] - u[0]) / s[i]; let hit = 0, edge = 0, inb = 0;
        for (let t = 1; t < N; t++) { const x = u[0] + (v[0] - u[0]) * t / N, y = u[1] + (v[1] - u[1]) * t / N; if (x < 3 || y < 3 || x > w - 4 || y > h - 4) { edge++; continue; } let m = 0; for (let d = -3; d <= 3; d++) { const X = Math.round(x + nx * d), Y = Math.round(y + ny * d); if (X >= 0 && Y >= 0 && X < w && Y < h) m = Math.max(m, E[Y * w + X]); } if (m > strong) hit++; { const X = Math.round(x + nx * deep), Y = Math.round(y + ny * deep); if (X > 0 && Y > 0 && X < w && Y < h && E[Y * w + X] > strong) inb++; } }
        const seen = N - 1 - edge, f = seen > 3 ? hit / seen : .35, r = edge > N * .6; if (r) rim++; sup += f; worst = Math.min(worst, f); f4.push(r ? 1 : f); if (seen > 3 && inb < seen * .5) busy += inb / seen / 4;
        /* The edge of a sheet stops at its corners. Squares on a cloth, tiles and the edge of a shadow run on. */
        if (!r) for (const [o, dir] of [[u, -1], [v, 1]]) { const tx = -ny * -dir, ty = nx * -dir; let c = 0, on = 0; for (let e = 9; e <= 9 + Math.min(w, h) * .09; e += 3) { const x = o[0] + tx * e, y = o[1] + ty * e; let m = 0, z = 0; for (let d = -2; d <= 2; d++) { const X = Math.round(x + nx * d), Y = Math.round(y + ny * d); if (X > 2 && Y > 2 && X < w - 3 && Y < h - 3) { m = Math.max(m, E[Y * w + X]); z = 1; } } if (z) { c++; if (m > strong) on++; } } if (c > 3 && on / c > .7) past++; }
        if (line && !r && f < .65) return null; }
      if (rim > 2) return null; sup /= 4; return { sc: sup * .55 + worst * .2 + Math.sqrt(ar) * .17 + Math.min(1, c.fill) * .08 - rim * .06 + (rim === 2 && f4.every(f => f > .96) && !past ? .08 : 0) - Math.min(4, past) * .035 - Math.max(0, busy - .02) * 1.3, p, sup, worst, f4, ar, rim, past, busy };
    };
    if (hint) { const p = order(hint.map(o => [o[0] * w, o[1] * h])); for (const c of [p, snap(p, E, w, h, .05)]) cand.push({ p: order(c), fill: 1, how: 'hint' }); }
    const all = cand.map(c => rate(c)).filter(Boolean);
    /* Office paper is the likeliest sheet: a small push towards its shape. */
    for (const c of all) { let t = trueRatio(c.p.map(o => [o[0] / w, o[1] / h]), w, h); if (t > 1) t = 1 / t; c.sc += .05 * Math.max(0, 1 - Math.abs(t - A4) / .09); }
    /* Long straight edges crossed with each other: finds the sheet when a fold, a finger or a shadow breaks its outline. */
    { const M = Math.min(w, h), seg = [], hl = k(new C.Mat()); for (const [lo, hi] of [[20, 60], [8, 24]]) { C.Canny(sheet, bin, lo, hi, 3, true); C.HoughLinesP(bin, hl, 1, Math.PI / 180, 30, M * .1, M * .025); for (let i = 0; i < hl.data32S.length / 4; i++) { const o = hl.data32S.subarray(i * 4, i * 4 + 4); seg.push([o[0], o[1], o[2], o[3], Math.hypot(o[2] - o[0], o[3] - o[1])]); } }
      seg.sort((x, y) => y[4] - x[4]); const L = [];
      for (const g of seg.slice(0, 220)) { const an = Math.atan2(g[3] - g[1], g[2] - g[0]), nx = -Math.sin(an), ny = Math.cos(an), tol = M * .009; const o = L.find(l => Math.abs((g[0] - l.x) * l.nx + (g[1] - l.y) * l.ny) < tol && Math.abs((g[2] - l.x) * l.nx + (g[3] - l.y) * l.ny) < tol); if (o) o.n += g[4]; else L.push({ x: g[0], y: g[1], nx, ny, an, n: g[4] }); }
      const keep = L.sort((x, y) => y.n - x.n).slice(0, 16); for (const [x, y, an] of [[1, 1, 0], [1, h - 2, 0], [1, 1, Math.PI / 2], [w - 2, 1, Math.PI / 2]]) keep.push({ x, y, an, nx: -Math.sin(an), ny: Math.cos(an), n: 0 });
      const gapA = (x, y) => { const d = Math.abs(x - y) % Math.PI; return Math.min(d, Math.PI - d); }, X = (a, b) => { const D = a.nx * b.ny - a.ny * b.nx, c = a.nx * a.x + a.ny * a.y, d = b.nx * b.x + b.ny * b.y; return [(c * b.ny - d * a.ny) / D, (a.nx * d - b.nx * c) / D]; };
      const mid = w * .5, mih = h * .5, pr = []; for (let i = 0; i < keep.length; i++) for (let j = i + 1; j < keep.length; j++) { const a = keep[i], b = keep[j]; if (gapA(a.an, b.an) > .45) continue; const da = (mid - a.x) * a.nx + (mih - a.y) * a.ny, x = mid - da * a.nx, y = mih - da * a.ny; if (Math.abs((x - b.x) * b.nx + (y - b.y) * b.ny) < M * .2) continue; pr.push([a, b]); }
      for (let i = 0; i < pr.length; i++) for (let j = i + 1; j < pr.length; j++) { const [a, b] = pr[i], [c, d] = pr[j]; if (gapA(a.an, c.an) < .8 || gapA(b.an, d.an) < .8) continue; const p = [X(a, c), X(c, b), X(b, d), X(d, a)]; if (p.some(o => !(o[0] > -2 && o[1] > -2 && o[0] < w + 1 && o[1] < h + 1))) continue; const r = rate({ p: order(p), fill: 1 }, true); if (r) all.push(r); } }
    let best = null; for (const c of all) if (!best || c.sc > best.sc) best = c;
    /* A picture, a table or a shadow printed on the sheet can have cleaner edges than the sheet. Step out to a sheet around it, but only over paper: never from a sheet to the table top. */
    const S8 = sheet.data, off = Math.max(6, Math.min(w, h) * .022), darker = (q, i) => { const u = q[i], v = q[(i + 1) % 4], l = dist(u, v), nx = -(v[1] - u[1]) / l * off, ny = (v[0] - u[0]) / l * off, at = (x, y) => x >= 0 && y >= 0 && x < w && y < h ? S8[y * w + x] : -1; let c = 0, d = 0; for (let t = .08; t < .95; t += .04) { const x = u[0] + (v[0] - u[0]) * t, y = u[1] + (v[1] - u[1]) * t, I = at(Math.round(x + nx), Math.round(y + ny)), O = at(Math.round(x - nx), Math.round(y - ny)); if (I < 0 || O < 0) continue; c++; if (I - O >= 3) d++; } return !c || d / c > .22; }; // is the ground just outside this side darker than the inside?
    for (let n = 0; best && n < 4; n++) {
      const a = best, T = Math.min(w, h) * .02; let nx = null;
      for (const b of all) { if (b === a || b.ar < a.ar * 1.05 || b.sup < .62 || b.sc < Math.max(.6, a.sc - .23) || b.rim > Math.max(1, a.rim) || Math.min(...b.f4) < .42 || nx && nx.sc >= b.sc) continue;
        /* signed distance of a's corners inside b */
        const inside = (o, i) => { const u = b.p[i], v = b.p[(i + 1) % 4]; return ((v[0] - u[0]) * (o[1] - u[1]) - (v[1] - u[1]) * (o[0] - u[0])) / dist(u, v); }; let ok = true, free = [];
        for (let i = 0; i < 4 && ok; i++) { const d = [inside(a.p[i], i), inside(a.p[(i + 1) % 4], i)]; if (Math.min(...d) < -T || inside(a.p[(i + 2) % 4], i) < -T) ok = false; else if (Math.max(...d) > T * 1.3) free.push(i); }
        if (!ok || !free.length) continue; const drop = free.filter(i => darker(a.p, i)).length; if (free.length <= 2 ? b.rim <= a.rim && b.sc > a.sc - .06 || !drop : drop <= 1) nx = b; }
      if (!nx) break; best = nx;
    }
    if (!best || best.sup < .5) return null;
    return { q: snap(best.p, E, w, h).map(o => [o[0] / w, o[1] / h]), s: Math.min(1, best.sc) };
  });
}
/* Moves each side onto the strongest edge nearby and crosses the lines again, so corners are exact even when one is bent or hidden. */
function snap(p, E, w, h, reach = .018) {
  const lines = p.map((u, i) => {
    const v = p[(i + 1) % 4], len = dist(u, v), nx = -(v[1] - u[1]) / len, ny = (v[0] - u[0]) / len, R = Math.max(4, Math.min(w, h) * reach), pts = [];
    for (let t = .06; t < .95; t += .02) { const x = u[0] + (v[0] - u[0]) * t, y = u[1] + (v[1] - u[1]) * t; let bm = 0, bd = 0; for (let d = -R; d <= R; d += .5) { const X = x + nx * d, Y = y + ny * d, xi = X | 0, yi = Y | 0; if (xi < 1 || yi < 1 || xi >= w - 2 || yi >= h - 2) continue; const fx = X - xi, fy = Y - yi, o = yi * w + xi, m = (E[o] * (1 - fx) + E[o + 1] * fx) * (1 - fy) + (E[o + w] * (1 - fx) + E[o + w + 1] * fx) * fy, z = m * (1 - Math.abs(d) / R * .35); if (z > bm) { bm = z; bd = d; } } if (bm > 14) pts.push([x + nx * bd, y + ny * bd, bm]); }
    if (pts.length < 10) return [u, v]; let best = null; // the line most points agree on
    for (let i = 0; i < pts.length; i += 2) for (let j = i + 8; j < pts.length; j += 3) { const a = pts[i], b = pts[j], l = dist(a, b); if (l < 5) continue; let c = 0; for (const o of pts) if (Math.abs((b[0] - a[0]) * (a[1] - o[1]) - (a[0] - o[0]) * (b[1] - a[1])) / l < 1.1) c++; if (!best || c > best.c) best = { c, a, b, l }; }
    if (!best || best.c < pts.length * .35) return [u, v]; const { a, b, l } = best, I = pts.filter(o => Math.abs((b[0] - a[0]) * (a[1] - o[1]) - (a[0] - o[0]) * (b[1] - a[1])) / l < 1.3), mx = I.reduce((s, o) => s + o[0], 0) / I.length, my = I.reduce((s, o) => s + o[1], 0) / I.length; let sxx = 0, syy = 0, sxy = 0; for (const o of I) { sxx += (o[0] - mx) ** 2; syy += (o[1] - my) ** 2; sxy += (o[0] - mx) * (o[1] - my); } const an = .5 * Math.atan2(2 * sxy, sxx - syy); return [[mx, my], [mx + Math.cos(an), my + Math.sin(an)]];
  });
  const out = p.map((o, i) => { const [a, b] = lines[(i + 3) % 4], [c, d] = lines[i], D = (a[0] - b[0]) * (c[1] - d[1]) - (a[1] - b[1]) * (c[0] - d[0]); if (Math.abs(D) < 1e-6) return o; const m = a[0] * b[1] - a[1] * b[0], n = c[0] * d[1] - c[1] * d[0], x = (m * (c[0] - d[0]) - (a[0] - b[0]) * n) / D, y = (m * (c[1] - d[1]) - (a[1] - b[1]) * n) / D; return dist([x, y], o) < Math.min(w, h) * .06 ? [Math.min(w - 1, Math.max(0, x)), Math.min(h - 1, Math.max(0, y))] : o; });
  return area(out) > area(p) * .85 ? out : p;
}
/* True width to height of the sheet, worked out from the perspective (Zhang and He). */
function trueRatio(q, w, h) {
  const [m1, m2, m4, m3] = q.map(o => [o[0] * w - w / 2, o[1] * h - h / 2, 1]), X = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], D = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const flat = Math.max(dist(m1, m2), dist(m3, m4)) / Math.max(dist(m1, m3), dist(m2, m4)), k2 = D(X(m1, m4), m3) / D(X(m2, m4), m3), k3 = D(X(m1, m4), m2) / D(X(m3, m4), m2), n2 = m2.map((v, i) => k2 * v - m1[i]), n3 = m3.map((v, i) => k3 * v - m1[i]);
  if (Math.abs(n2[2]) < .04 || Math.abs(n3[2]) < .04) return flat; const f2 = -(n2[0] * n3[0] + n2[1] * n3[1]) / (n2[2] * n3[2]), L = Math.max(w, h); if (!(f2 > (L * .45) ** 2 && f2 < (L * 3) ** 2)) return flat;
  const r = Math.sqrt((n2[0] ** 2 / f2 + n2[1] ** 2 / f2 + n2[2] ** 2) / (n3[0] ** 2 / f2 + n3[1] ** 2 / f2 + n3[2] ** 2)); return r > flat / 1.6 && r < flat * 1.6 ? r : flat;
}

/* How soft are the letters, in pixels? Compares how far brightness changes with how steeply it does so. */
function softness(Y) {
  const w = Y.cols, h = Y.rows, D = Y.data32F, v = [], B = 24; for (let y = 2; y + B < h; y += B * 2) for (let x = 2; x + B < w; x += B * 2) { let lo = 9, hi = 0, g = 0; for (let j = y; j < y + B; j++) for (let i = x; i < x + B; i++) { const o = j * w + i, a = D[o]; if (a < lo) lo = a; if (a > hi) hi = a; const z = Math.hypot(D[o + 1] - D[o - 1], D[o + w] - D[o - w]) / 2; if (z > g) g = z; } if (hi - lo > .22) v.push((hi - lo) / (g * 2.507)); }
  if (v.length < 12) return 0; v.sort((a, b) => a - b); return v[Math.floor(v.length * .3)];
}
/* Brings back soft letters: undoes the blur (Richardson and Lucy), then lifts pale strokes to a readable black. Works on brightness, colour stays. */
const copy = (a, k) => { const o = k(new C.Mat()); a.copyTo(o); return o; }; // clone() of this library shares the memory, it does not copy
function crisp(rgb, k) {
  const w = rgb.cols, h = rgb.rows, g8 = k(new C.Mat()), Y = k(new C.Mat()); C.cvtColor(rgb, g8, C.COLOR_RGB2GRAY); g8.convertTo(Y, C.CV_32F, 1 / 255); const s = softness(Y), S = new C.Size(0, 0);
  let E = k(new C.Mat());
  if (s > 1.05) { const f = Math.min(1, 1.5 / s), y = k(new C.Mat()), b = k(new C.Mat()), q = k(new C.Mat()), sg = Math.min(2.6, s * f * .92); f < .95 ? C.resize(Y, y, new C.Size(Math.round(w * f), Math.round(h * f)), 0, 0, C.INTER_AREA) : Y.copyTo(y); const eps = k(new C.Mat(y.rows, y.cols, C.CV_32F, new C.Scalar(.02))); C.add(y, eps, y); const e = copy(y, k); for (let n = s > 1.5 ? 22 : 12; n > 0; n--) { C.GaussianBlur(e, b, S, sg); C.divide(y, b, q); C.GaussianBlur(q, q, S, sg); C.multiply(e, q, e); } if (f < .95) C.resize(e, E, new C.Size(w, h), 0, 0, C.INTER_CUBIC); else e.copyTo(E); }
  else { const b = k(new C.Mat()); C.GaussianBlur(Y, b, S, 1.6); C.addWeighted(Y, 1.55, b, -.55, 0, E); }
  /* The darkest stroke nearby tells how black the ink should be. */
  const z = 700 / Math.max(w, h), sm = k(new C.Mat()), ink = k(new C.Mat()), n = Math.max(3, Math.round(Math.max(w, h) / 420) | 1), ker = k(C.getStructuringElement(C.MORPH_RECT, new C.Size(n * 2 + 1, n * 2 + 1))); const calmY = k(new C.Mat()); C.GaussianBlur(Y, calmY, S, Math.max(1, s * .5)); C.erode(E, sm, ker); const near = k(new C.Mat()), page = k(new C.Mat()); C.erode(calmY, near, ker); C.resize(sm, sm, new C.Size(Math.max(8, Math.round(w * z)), Math.max(8, Math.round(h * z))), 0, 0, C.INTER_AREA); C.erode(sm, sm, k(C.getStructuringElement(C.MORPH_RECT, new C.Size(5, 5)))); C.GaussianBlur(sm, sm, S, 5); C.resize(sm, ink, new C.Size(w, h), 0, 0, C.INTER_LINEAR); C.GaussianBlur(near, page, S, Math.max(2, n * .6));
  const O = Y.data32F, D = E.data32F, I = ink.data32F, Z = page.data32F, P = rgb.data; for (let i = 0; i < D.length; i++) { const d = 1 - I[i]; const t = Math.max(0, Math.min(1, (1 - Z[i] - .06) / .08)); let v = O[i] * (1 - t) + D[i] * t; if (d > .14) { const want = Math.min(2, Math.max(1, .8 / d)), u = Math.min(1, (d - .14) / .14); const a = 1 - v; v = 1 - (a + Math.max(0, a - .1) * (want - 1) * .75 * u); } if (v < O[i] && O[i] > .9) v = O[i] - (O[i] - v) * Math.max(0, .96 - O[i]) / .06; /* no rings on the blank paper */ const r = Math.min(2.2, Math.max(0, 1 - v) / Math.max(.02, 1 - O[i])); if (r > 1.004 || r < .996) for (let j = i * 3; j < i * 3 + 3; j++) P[j] = Math.max(0, Math.min(255, 255 - (255 - P[j]) * r)); /* keeps the colour of the ink */ }
  return s;
}
/* Looks: original, white (whiten and remove shadow), vivid (white plus richer colour), grey, ink (black and white) */
/* 高清字: every stroke is cut out again with a clean edge. Nothing is invented: each edge lies where the photo is halfway between the ink and the light right beside it, so the holes in 0, 6 and 8 open up again wherever some light is left in them. */
let zoomed = 1; // how many times the photo's own pixels were enlarged
function redraw(big, k) {
  const soft = copy(big, k); crisp(soft, k); // the ordinary look, for print too small to be sure of
  const W = big.cols, HH = big.rows, S = new C.Size(0, 0), rect = n => k(C.getStructuringElement(C.MORPH_RECT, new C.Size(n, n))); let g8 = k(new C.Mat()), Y = k(new C.Mat()); C.cvtColor(big, g8, C.COLOR_RGB2GRAY); g8.convertTo(Y, C.CV_32F, 1 / 255);
  /* Measured small enough that the blur is under two pixels: quick, and it holds everything the photo knows. */
  const s0 = Math.min(12, Math.max(1, softness(Y) || 1.2)), f = Math.min(1, 1.7 / s0), w = Math.round(W * f), h = Math.round(HH * f), s = s0 * f; let m = big; if (f < 1) { m = k(new C.Mat()); const y = k(new C.Mat()); C.resize(big, m, new C.Size(w, h), 0, 0, C.INTER_AREA); C.resize(Y, y, new C.Size(w, h), 0, 0, C.INTER_AREA); Y = y; }
  let V = k(new C.Mat()); C.GaussianBlur(Y, V, S, Math.max(.6, s * .45));
  /* Undo a little of the blur, gently enough to leave no rings */
  { const eps = k(new C.Mat(h, w, C.CV_32F, new C.Scalar(.03))), y = k(new C.Mat()), b = k(new C.Mat()), q = k(new C.Mat()), sg = s * .9; C.add(V, eps, y); const e = copy(y, k); for (let n = 0; n < 14; n++) { C.GaussianBlur(e, b, S, sg); C.divide(y, b, q); C.GaussianBlur(q, q, S, sg); C.multiply(e, q, e); } C.subtract(e, eps, V); }
  /* Width of a stroke */
  const bin = k(new C.Mat()), dt = k(new C.Mat()); C.threshold(V, bin, .6, 255, C.THRESH_BINARY_INV); bin.convertTo(bin, C.CV_8U); C.distanceTransform(bin, dt, C.DIST_L2, 3); const T0 = dt.data32F, pk = []; for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x, v = T0[i]; if (v > 1 && v < w / 40 && v >= T0[i - 1] && v >= T0[i + 1] && v >= T0[i - w] && v >= T0[i + w]) pk.push(v); } pk.sort((a, b) => a - b); const sw = Math.max(2.5, 2 * (pk[pk.length >> 1] || 1.5));
  /* Darkest and lightest within reach of one stroke, and the ink of the word around */
  const n = Math.max(3, Math.round(sw * 1.6) | 1), ker = rect(n); let lo = k(new C.Mat()), hi = k(new C.Mat()), dark = k(new C.Mat()); C.erode(V, lo, ker); C.dilate(V, hi, ker); C.GaussianBlur(lo, lo, S, n * .3); C.GaussianBlur(hi, hi, S, n * .3); C.erode(V, dark, rect(Math.round(sw * 4) | 1)); C.GaussianBlur(dark, dark, S, sw * 1.5);
  /* Colour of the ink, from the middle of the strokes */
  let col = k(C.Mat.zeros(h, w, C.CV_32FC4)); { const D = col.data32F, v = V.data32F, K = dark.data32F, P = m.data; for (let i = 0; i < v.length; i++) if (K[i] < .8 && v[i] < K[i] + (1 - K[i]) * .3) { D[i * 4] = P[i * 3]; D[i * 4 + 1] = P[i * 3 + 1]; D[i * 4 + 2] = P[i * 3 + 2]; D[i * 4 + 3] = 1; } } C.GaussianBlur(col, col, S, sw * 1.5);
  if (f < 1) { const up = (a, how) => { const o = k(new C.Mat()); C.resize(a, o, new C.Size(W, HH), 0, 0, how); return o; }; V = up(V, C.INTER_CUBIC); C.GaussianBlur(V, V, S, 0.35 / f); lo = up(lo, C.INTER_LINEAR); hi = up(hi, C.INTER_LINEAR); dark = up(dark, C.INTER_LINEAR); col = up(col, C.INTER_LINEAR); }
  /* Everything is made before it is looked at: when the memory grows, earlier views of it go blank. */
  const A = k(new C.Mat(HH, W, C.CV_8U)), o = k(new C.Mat(HH, W, C.CV_8UC3)); { const v = V.data32F, L = lo.data32F, H = hi.data32F, K = dark.data32F, a = A.data;
  for (let i = 0; i < v.length; i++) { const depth = 1 - K[i]; if (depth < .16) { a[i] = 0; continue; } const x = i % W, dx = x && x < W - 1 ? v[i + 1] - v[i - 1] : 0, dy = i >= W && i < v.length - W ? v[i + W] - v[i - W] : 0, base = 1 - depth * .5, near = Math.max(0, Math.min(1, (H[i] - L[i] - 0.1) / .08)), t = base + (Math.min(base, (L[i] + H[i]) / 2) - base) * near * 0.9, e = Math.max(.003, Math.sqrt(dx * dx + dy * dy) / 2); a[i] = 255 * Math.max(0, Math.min(1, .5 + (t - v[i]) / (e * 1.6))) * Math.min(1, (depth - .16) / .1); } }
  /* Crumbs smaller than a full stop are grain, not print */
  const sure = k(C.Mat.zeros(HH, W, C.CV_8U)); { const b = k(new C.Mat()), lb = k(new C.Mat()), st = k(new C.Mat()), ce = k(new C.Mat()); C.threshold(A, b, 60, 255, C.THRESH_BINARY); const c = C.connectedComponentsWithStats(b, lb, st, ce, 8, C.CV_32S), z = st.data32S, min = (sw / f) ** 2 * .3, bad = new Uint8Array(c); for (let i = 1; i < c; i++) if (z[i * 5 + 4] < min) bad[i] = 1; /* a 5 and a 6 must never be guessed: letters under some 20 pixels, or badly smeared, are not redrawn */ const tall = new Uint8Array(c); for (let i = 1; i < c; i++) { const t = z[i * 5 + 3]; tall[i] = 255 * Math.max(0, Math.min(1, (t / zoomed - 18) / 6, (t / s0 - 14) / 8)); }
    /* full stops, commas and dots go with the letters they stand beside */
    const big = []; for (let i = 1; i < c; i++) if (tall[i] > 128 && z[i * 5 + 3] < HH / 4) big.push(i); for (let i = 1; i < c; i++) { if (tall[i] || bad[i]) continue; const [x, y, ww, t] = [0, 1, 2, 3].map(q => z[i * 5 + q]); for (const j of big) { const [X, Y, WW, H] = [0, 1, 2, 3].map(q => z[j * 5 + q]); if (t < H * .5 && ww < H * .7 && x < X + WW + H * .5 && x + ww > X - H * .5 && y < Y + H * 1.3 && y + t > Y - H * .3) { tall[i] = tall[j]; break; } } } const l = lb.data32S, a = A.data, u = sure.data; for (let i = 0; i < a.length; i++) if (l[i]) u[i] = tall[l[i]]; for (let i = 0; i < a.length; i++) if (bad[l[i]] || !l[i] && a[i] < 24) a[i] = 0; }
  { const d = rect(Math.max(5, Math.round(sw / f) | 1)); C.dilate(sure, sure, d); C.GaussianBlur(sure, sure, S, sw / f * .3); }
  const O = o.data, P = big.data, U = sure.data, B = soft.data, a = A.data, D = col.data32F; for (let i = 0; i < a.length; i++) { const t = a[i] / 255, z = D[i * 4 + 3], g = z > 1e-3 ? .82 / z : 0; const c = U[i] / 255; for (let j = 0; j < 3; j++) { const x = t ? 255 * (1 - t) + (g ? D[i * 4 + j] * g : P[i * 3 + j] * .82) * t : 255; O[i * 3 + j] = x * c + B[i * 3 + j] * (1 - c); } }
  return o;
}
/* The light on the blank paper, as a small RGB picture */
function light0(m, k) {
  const w = m.cols, h = m.rows;
    /* What would the blank paper look like here? Text closed away on a small copy, then smoothed. */
    const s = 300 / Math.max(w, h), sm = k(new C.Mat()), bg = k(new C.Mat()), ker = k(C.getStructuringElement(C.MORPH_ELLIPSE, new C.Size(13, 13))); C.resize(m, sm, new C.Size(Math.max(8, Math.round(w * s)), Math.max(8, Math.round(h * s))), 0, 0, C.INTER_AREA); C.cvtColor(sm, sm, C.COLOR_RGBA2RGB); C.morphologyEx(sm, bg, C.MORPH_CLOSE, ker); C.medianBlur(bg, bg, 15); C.GaussianBlur(bg, bg, new C.Size(0, 0), 4.3);
    /* Pictures and coloured blocks are not paper. They are found as whole areas, and the light there is carried over from the paper around them. */
    const P = bg.data, n = bg.cols * bg.rows, W = bg.cols, lum = new Uint8Array(n), hist = new Uint32Array(256); for (let i = 0; i < n; i++) hist[lum[i] = Math.max(P[i * 3], P[i * 3 + 1], P[i * 3 + 2])]++; let c = 0, top = 255; while (top > 0 && (c += hist[top]) < n * .12) top--;
    const tone = [0, 0, 0]; let tn = 0; for (let i = 0; i < n; i++) if (lum[i] >= top - 6) { for (let j = 0; j < 3; j++) tone[j] += P[i * 3 + j]; tn++; } for (let j = 0; j < 3; j++) tone[j] /= tn * top || 1;
    const no = k(C.Mat.zeros(bg.rows, W, C.CV_8U)), nd = no.data; for (let i = 0; i < n; i++) { const a = P[i * 3] / tone[0], b = P[i * 3 + 1] / tone[1], d = P[i * 3 + 2] / tone[2], hi = Math.max(a, b, d), lo = Math.min(a, b, d); if (hi < top * .4 || (hi - lo) / (hi || 1) > .2) nd[i] = 255; }
    const cs = k(new C.MatVector()), hy = k(new C.Mat()); C.morphologyEx(no, no, C.MORPH_CLOSE, ker); C.findContours(no, cs, hy, C.RETR_EXTERNAL, C.CHAIN_APPROX_SIMPLE); const fill = k(C.Mat.zeros(bg.rows, W, C.CV_8U)); let some = false;
    for (let i = 0; i < cs.size(); i++) pool(y => { const o = y(cs.get(i)); if (C.contourArea(o) < n * .004) return; const hl = y(new C.Mat()), v = y(new C.MatVector()); C.convexHull(o, hl); if (C.contourArea(hl) > n * .85) return; v.push_back(hl); C.drawContours(fill, v, 0, new C.Scalar(255), -1); some = true; });
    if (some) { const kd = k(C.getStructuringElement(C.MORPH_RECT, new C.Size(7, 7))); C.dilate(fill, fill, kd); const F = fill.data, a = k(new C.Mat(bg.rows, W, C.CV_32FC4)), A = a.data32F; for (let i = 0; i < n; i++) { const g = F[i] ? 0 : 1; for (let j = 0; j < 3; j++) A[i * 4 + j] = P[i * 3 + j] * g; A[i * 4 + 3] = g; }
      const near = k(new C.Mat()), far = k(new C.Mat()); { const c = k(new C.Mat()), z = new C.Size(a.cols, a.rows), g = k(new C.Mat()); C.resize(a, c, new C.Size(Math.ceil(a.cols / 6), Math.ceil(a.rows / 6)), 0, 0, C.INTER_AREA); C.GaussianBlur(c, g, new C.Size(0, 0), 16 / 6); C.resize(g, near, z, 0, 0, C.INTER_LINEAR); C.GaussianBlur(c, g, new C.Size(0, 0), 11); C.resize(g, far, z, 0, 0, C.INTER_LINEAR); } const Q = near.data32F, Z = far.data32F; for (let i = 0; i < n; i++) if (F[i]) { const q = Q[i * 4 + 3], z = Z[i * 4 + 3], t = Math.min(1, q / .12); for (let j = 0; j < 3; j++) { const u = q > .001 ? Q[i * 4 + j] / q : 0, v = z > .0001 ? Z[i * 4 + j] / z : top * tone[j]; P[i * 3 + j] = Math.min(255, u * t + v * (1 - t)); } } }
    C.GaussianBlur(bg, bg, new C.Size(0, 0), 3.6); return bg;
}
/* The slow parts run in a small module of our own on the phone's SIMD unit. Phones too old for it use the library instead. */
let F = null, FM = null;
const fast = fetch('fast.wasm').then(async x => { if (!x.ok) return; const i = (await WebAssembly.instantiate(await x.arrayBuffer())).instance.exports; i.reset(); FM = i.memory; F = i; }).catch(e => console.warn('no fast path', e));
const f32 = (p, n) => new Float32Array(FM.buffer, p, n), bytes = (p, n) => new Uint8Array(FM.buffer, p, n);
const need = n => { const p = F.take(n); if (!p) throw new Error('memory'); return p; };
/* Weights of a bell curve: [place, radius] */
function bell(sg) { const r = Math.min(31, Math.max(1, Math.ceil(sg * 2.8))), a = []; let t = 0; for (let i = 0; i <= r; i++) { a.push(Math.exp(-i * i / 2 / sg / sg)); t += i ? 2 * a[i] : a[i]; } const p = need(4 * (r + 1)); f32(p, r + 1).set(a.map(v => v / t)); return [p, r]; }
const small = (p, w, h, k) => { const m = k(new C.Mat(h, w, C.CV_32F)); m.data32F.set(f32(p, w * h)); return m; };
/* Sharpened brightness from Y into E; gives how soft the photo was */
function clear(Y, E, w, h, k) {
  const s = softness({ cols: w, rows: h, data32F: f32(Y, w * h) }), n = w * h;
  if (s > 1.05) {
    const f = Math.min(1, 1.5 / s), sg = Math.min(2.6, s * f * .92), [b, r] = bell(sg), loops = s > 1.5 ? 22 : 12;
    if (f < .95) { const a = k(new C.Mat(h, w, C.CV_32F)); a.data32F.set(f32(Y, n)); const c = k(new C.Mat()); C.resize(a, c, new C.Size(Math.round(w * f), Math.round(h * f)), 0, 0, C.INTER_AREA); const W = c.cols, H = c.rows, p = need(W * H * 4), q = need(W * H * 4); f32(p, W * H).set(c.data32F); if (!F.unblur(p, q, W, H, b, r, loops, .02)) throw new Error('memory'); c.data32F.set(f32(q, W * H)); C.resize(c, a, new C.Size(w, h), 0, 0, C.INTER_CUBIC); f32(E, n).set(a.data32F); }
    else if (!F.unblur(Y, E, w, h, b, r, loops, .02)) throw new Error('memory');
  } else { const [b, r] = bell(1.6); F.soft(Y, E, w, h, b, r); F.unsharp(Y, E, n, .55); }
  return s;
}
/* Small maps: how black the ink near here is, and whether there is print near here at all */
function maps(Y, E, w, h, s, k) {
  const f = Math.max(1, Math.round(Math.max(w, h) / 700)), W = Math.ceil(w / f), H = Math.ceil(h / f), o = need(W * H * 4), S = new C.Size(0, 0), rect = n => k(C.getStructuringElement(C.MORPH_RECT, new C.Size(n, n)));
  F.pool(E, w, h, f, o); const I = small(o, W, H, k); C.erode(I, I, rect(7)); C.GaussianBlur(I, I, S, 5);
  const t = F.mark(), c = need(w * h * 4), [b, r] = bell(Math.max(1, s * .5)); if (!F.soft(Y, c, w, h, b, r)) throw new Error('memory'); F.pool(c, w, h, f, o); F.back(t); const Z = small(o, W, H, k); C.erode(Z, Z, rect(3)); C.GaussianBlur(Z, Z, S, 1.2);
  const i = need(W * H * 4), z = need(W * H * 4); f32(i, W * H).set(I.data32F); f32(z, W * H).set(Z.data32F); return [i, z, W, H];
}
function toneOf(kind, light, contrast, sig) {
  const T = new Uint8Array(256), lo = kind === 'vivid' ? 46 : 34, hi = 243 - Math.min(22, sig * 3), cn = 1 + contrast / 100 * (contrast > 0 ? 1.1 : .6), br = light * .9; for (let i = 0; i < 256; i++) { const v = Math.pow(Math.min(1, Math.max(0, (i - lo) / (hi - lo))), 1.35) * 255; T[i] = Math.min(255, Math.max(0, (v - 128) * cn + 128 + br)); } return T;
}
const grain = (D, n) => { const H = new Uint32Array(64); let c = 0, t = 0, s = 0; for (let i = 1; i < n * 4 - 13; i += 404) if (D[i] > 190) { H[Math.min(63, Math.abs(D[i] - D[i + 12]))]++; t++; } while (c < 63 && (s += H[c]) < t / 2) c++; return c; };
/* 高清字, fast: the same steps as redraw() below */
function strokes(p, Y, w, h, k) {
  const n = w * h, S = new C.Size(0, 0), rect = z => k(C.getStructuringElement(C.MORPH_RECT, new C.Size(z, z))), V = need(n * 4), A = need(n), s0 = Math.min(12, Math.max(1, softness({ cols: w, rows: h, data32F: f32(Y, n) }) || 1.2)), f = Math.min(1, 1.7 / s0) > .9 ? 1 : 1.7 / s0, s = s0 * f, W = Math.round(w * f), H = Math.round(h * f), t0 = F.mark();
  let v; { const y = need(W * H * 4), e = need(W * H * 4); let big = null; if (f < 1) { big = k(new C.Mat(h, w, C.CV_32F)); big.data32F.set(f32(Y, n)); const c = k(new C.Mat()); C.resize(big, c, new C.Size(W, H), 0, 0, C.INTER_AREA); f32(y, W * H).set(c.data32F); } const [a, ra] = bell(Math.max(.6, s * .45)), [b, rb] = bell(s * .9); F.soft(f < 1 ? y : Y, e, W, H, a, ra); if (!F.unblur(e, y, W, H, b, rb, 14, .03)) throw new Error('memory');
    v = small(y, W, H, k); if (f < 1) { C.resize(v, big, new C.Size(w, h), 0, 0, C.INTER_CUBIC); const q = need(n * 4), [c, rc] = bell(.35 / f); f32(q, n).set(big.data32F); F.soft(q, V, w, h, c, rc); } else f32(V, n).set(v.data32F); }
  F.back(t0);
  let sw; { const b = k(new C.Mat()), dt = k(new C.Mat()); C.threshold(v, b, .6, 255, C.THRESH_BINARY_INV); b.convertTo(b, C.CV_8U); C.distanceTransform(b, dt, C.DIST_L2, 3); const T = dt.data32F, pk = []; for (let y = 1; y < H - 1; y++) for (let i = y * W + 1, e = i + W - 2; i < e; i++) { const z = T[i]; if (z > 1 && z < W / 40 && z >= T[i - 1] && z >= T[i + 1] && z >= T[i - W] && z >= T[i + W]) pk.push(z); } pk.sort((a, b) => a - b); sw = Math.max(2.5, 2 * (pk[pk.length >> 1] || 1.5)) / f; }
  const q = Math.max(1, Math.min(6, Math.floor(sw / 3))), qk = Math.max(q, Math.min(12, Math.round(sw / 2.2))), kw = Math.ceil(w / qk), kh = Math.ceil(h / qk), ck = sw / qk, mw = Math.ceil(w / q), mh = Math.ceil(h / q), mn = mw * mh, c = sw / q, map = m => { const o = need(mn * 4); f32(o, mn).set(m.data32F); return o; }, o = need(mn * 4), z = Math.max(3, Math.round(c * 1.6) | 1);
  F.pool(V, w, h, q, o); const lo = small(o, mw, mh, k), dk = need(kw * kh * 4); F.pool(V, w, h, qk, dk); const dark = small(dk, kw, kh, k); C.erode(dark, dark, rect(Math.max(3, Math.round(ck * 4 - 1) | 1))); C.GaussianBlur(dark, dark, S, ck * 1.5); C.erode(lo, lo, rect(Math.max(1, z - 2))); C.GaussianBlur(lo, lo, S, z * .3); F.poolmax(V, w, h, q, o); const hi = small(o, mw, mh, k); C.dilate(hi, hi, rect(Math.max(1, z - 2))); C.GaussianBlur(hi, hi, S, z * .3);
  const kn = kw * kh, K = need(kn * 4), cs = need(kn * 16); f32(K, kn).set(dark.data32F); F.cutout(V, map(lo), map(hi), K, mw, mh, kw, kh, w, h, A); F.tint(p, V, K, w, h, qk, cs); const col = k(new C.Mat(kh, kw, C.CV_32FC4)); col.data32F.set(f32(cs, kn * 4)); C.GaussianBlur(col, col, S, ck * 1.5); f32(cs, kn * 4).set(col.data32F);
  const sure = k(C.Mat.zeros(mh, mw, C.CV_32F)); { const g = k(new C.Mat(h, w, C.CV_8U)), b = k(new C.Mat()), lb = k(new C.Mat()), st = k(new C.Mat()), ce = k(new C.Mat()); g.data.set(bytes(A, n)); C.threshold(g, b, 60, 255, C.THRESH_BINARY); const N = C.connectedComponentsWithStats(b, lb, st, ce, 8, C.CV_32S), z = st.data32S, tall = trusted(z, N, h, s0), bad = new Uint8Array(N), min = sw * sw * .3; for (let i = 1; i < N; i++) if (z[i * 5 + 4] < min) bad[i] = 1;
    const l = lb.data32S, a = bytes(A, n), u = sure.data32F; for (let y = 0, i = 0; y < h; y++) { const r = (y / q | 0) * mw; for (let x = 0; x < w; x++, i++) { const j = l[i]; if (!j) { if (a[i] < 24) a[i] = 0; continue; } if (bad[j]) a[i] = 0; else if (tall[j]) { const m = r + (x / q | 0), t = tall[j] / 255; if (u[m] < t) u[m] = t; } } } }
  C.dilate(sure, sure, rect(Math.max(3, Math.round(c) | 1))); C.GaussianBlur(sure, sure, S, Math.max(.5, c * .3)); return { A, V, s: s0, U: map(sure), col: cs, W: mw, H: mh, kw, kh };
}
/* How far each letter may be redrawn, 0..255. A 5 and a 6 must never be guessed: letters under some 20 pixels, or badly smeared, are left as they are; full stops, commas and dots go with the letters they stand beside. */
function trusted(z, c, h, s0) {
  const tall = new Uint8Array(c); for (let i = 1; i < c; i++) { const t = z[i * 5 + 3]; tall[i] = 255 * Math.max(0, Math.min(1, (t / zoomed - 18) / 6, (t / s0 - 14) / 8)); }
  const big = []; for (let i = 1; i < c; i++) if (tall[i] > 128 && z[i * 5 + 3] < h / 4) big.push(i); for (let i = 1; i < c; i++) { if (tall[i]) continue; const x = z[i * 5], y = z[i * 5 + 1], ww = z[i * 5 + 2], t = z[i * 5 + 3]; for (const j of big) { const X = z[j * 5], Y = z[j * 5 + 1], WW = z[j * 5 + 2], H = z[j * 5 + 3]; if (t < H * .5 && ww < H * .7 && x < X + WW + H * .5 && x + ww > X - H * .5 && y < Y + H * 1.3 && y + t > Y - H * .3) { tall[i] = tall[j]; break; } } } return tall;
}
function lookFast(rgba, kind, light, contrast, k) {
  const w = rgba.cols, h = rgba.rows, n = w * h; F.reset(); const p = need(n * 4), Y = need(n * 4); let E = kind === 'hd' ? 0 : need(n * 4);
  { const bg = light0(rgba, k), b = need(bg.cols * bg.rows * 12); f32(b, bg.cols * bg.rows * 3).set(bg.data); bytes(p, n * 4).set(rgba.data); F.flat(p, w, h, b, bg.cols, bg.rows, Y); }
  let cut = null; if (kind === 'hd') cut = strokes(p, Y, w, h, k);
  let sig = kind === 'ink' ? grain(bytes(p, n * 4), n) : 0; const s = cut ? cut.s : clear(Y, E, w, h, k); if (cut) E = cut.V; const [i, z, W, H] = maps(Y, E, w, h, s, k); F.ink(p, Y, E, w, h, i, z, W, H, kind === 'vivid' ? 1 : kind === 'grey' ? 2 : 0); if (cut) F.merge(p, cut.A, cut.U, cut.W, cut.H, cut.col, cut.kw, cut.kh, w, h);
  if (kind === 'ink') {
    F.grey(p, n, Y); const q = Math.max(1, Math.round(Math.max(w, h) / 350)), a = k(new C.Mat(h, w, C.CV_32F)); a.data32F.set(f32(Y, n)); const c = k(new C.Mat()); C.resize(a, c, new C.Size(Math.ceil(w / q), Math.ceil(h / q)), 0, 0, C.INTER_AREA); C.GaussianBlur(c, c, new C.Size(0, 0), 350 / 90); const m = need(c.cols * c.rows * 4); f32(m, c.cols * c.rows).set(c.data32F); const [b, r] = bell(.8); F.soft(Y, E, w, h, b, r);
    F.stamp(p, w, h, E, m, c.cols, c.rows, (.86 - light * .0016 + contrast * .0014) * (1.04 - Math.min(.24, Math.max(0, sig - 1) * .06)));
  } else { sig = grain(bytes(p, n * 4), n); if (sig >= 4) { const g = Math.min(1.1, .5 + sig * .06), a = Math.exp(-.5 / g / g), b = Math.exp(-2 / g / g), t = 1 + 2 * a + 2 * b; F.calm(p, w, h, 1 / t, a / t, b / t); } const t = need(256); bytes(t, 256).set(toneOf(kind, light, contrast, sig)); F.tone(p, n, t); }
  return { cols: w, rows: h, data: bytes(p, n * 4) };
}
function look(rgba, kind, light, contrast, k) {
  if (F && kind !== 'plain') try { return lookFast(rgba, kind, light, contrast, k); } catch (e) { console.warn('slow path', e); }
  const w = rgba.cols, h = rgba.rows; let m = k(new C.Mat()); C.cvtColor(rgba, m, C.COLOR_RGBA2RGB);
  if (kind !== 'plain') {
    const bg = light0(rgba, k);
    const big = k(new C.Mat()), out = k(new C.Mat()); C.resize(bg, big, new C.Size(w, h), 0, 0, C.INTER_LINEAR); C.divide(m, big, out, 255); m = out;
  }
  if (kind === 'white' || kind === 'vivid' || kind === 'grey') {
    crisp(m, k);
    if (kind === 'vivid') { const hsv = k(new C.Mat()); C.cvtColor(m, hsv, C.COLOR_RGB2HSV); const D = hsv.data; for (let i = 1; i < D.length; i += 3) D[i] = D[i] < 22 ? D[i] * .6 : Math.min(255, D[i] * 1.45); C.cvtColor(hsv, m, C.COLOR_HSV2RGB); }
    if (kind === 'grey') { const g = k(new C.Mat()); C.cvtColor(m, g, C.COLOR_RGB2GRAY); C.cvtColor(g, m, C.COLOR_GRAY2RGB); }
  }
  if (kind === 'hd') m = redraw(m, k);
  let sig = 0; if (kind !== 'plain') { const D = m.data, H = new Uint32Array(64); let c = 0, t = 0; for (let i = 1; i < D.length - 9; i += 303) if (D[i] > 190) { H[Math.min(63, Math.abs(D[i] - D[i + 9]))]++; t++; } while (c < 63 && (sig += H[c]) < t / 2) c++; sig = c; } // grain of a dim photo
  const T = new Uint8Array(256), lo = kind === 'plain' ? 0 : kind === 'vivid' ? 46 : 34, hi = kind === 'plain' ? 255 : 243 - Math.min(22, sig * 3), gm = kind === 'plain' ? 1 : 1.35; if (kind !== 'plain' && kind !== 'ink' && sig >= 4) C.GaussianBlur(m, m, new C.Size(0, 0), Math.min(1.1, .5 + sig * .06));
  if (kind === 'ink') { crisp(m, k); const g = k(new C.Mat()), b = k(new C.Mat()), s2 = k(new C.Mat()); C.cvtColor(m, g, C.COLOR_RGB2GRAY); C.GaussianBlur(g, b, new C.Size(0, 0), Math.max(w, h) / 90); C.GaussianBlur(g, s2, new C.Size(3, 3), 0); const G = s2.data, B = b.data, cut = .86 - light * .0016 + contrast * .0014, soft = .05; const o = new Uint8Array(G.length); for (let i = 0; i < G.length; i++) { const t = Math.min(B[i], 250) * cut * (1.04 - Math.min(.24, Math.max(0, sig - 1) * .06)); const v = (G[i] - t * (1 - soft)) / (t * soft * 2); o[i] = G[i] < 70 ? 0 : v <= 0 ? 0 : v >= 1 ? 255 : v * 255; } g.data.set(o); C.cvtColor(g, m, C.COLOR_GRAY2RGB); }
  else { const cn = 1 + contrast / 100 * (contrast > 0 ? 1.1 : .6), br = light * .9; for (let i = 0; i < 256; i++) { let v = Math.min(1, Math.max(0, (i - lo) / (hi - lo))); v = Math.pow(v, gm) * 255; T[i] = Math.min(255, Math.max(0, (v - 128) * cn + 128 + br)); } const D = m.data; for (let i = 0; i < D.length; i++) D[i] = T[D[i]]; }
  const res = k(new C.Mat()); C.cvtColor(m, res, C.COLOR_RGB2RGBA); return res;
}
const canvas = (w, h) => new OffscreenCanvas(w, h);
/* The last photo stays unpacked for a while: finding the sheet, cleaning it and trying another look all start from it. */
let kept = null, keptT = 0, sized = [];
function letGo() { clearTimeout(keptT); if (kept) kept.b.close(); kept = null; sized = []; }
async function shot(blob, key) { if (key && kept && kept.key === key) return kept.b; const b = await createImageBitmap(blob, { imageOrientation: 'from-image' }); if (key) { letGo(); kept = { key, b }; } return b; }
async function pixels(blob, max, key) { const had = key && kept && kept.key === key && sized.find(o => o.max === max); if (had) return had; const b = await shot(blob, key), s = Math.min(1, max / Math.max(b.width, b.height)), w = Math.round(b.width * s), h = Math.round(b.height * s), cv = canvas(w, h), x = cv.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; x.drawImage(b, 0, 0, w, h); if (!key) b.close(); const o = { d: x.getImageData(0, 0, w, h).data, w, h, cv, max }; if (key) { sized = sized.filter(z => (z.max > 1300) !== (max > 1300)); sized.push(o); clearTimeout(keptT); keptT = setTimeout(letGo, 25000); } return o; }
const sheet = rgba => { const cv = canvas(rgba.cols, rgba.rows); cv.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(rgba.data), rgba.cols, rgba.rows), 0, 0); return cv; }, jpeg = (cv, q) => cv.convertToBlob({ type: 'image/jpeg', quality: q });
function mini(cv, max) { const s = max / Math.max(cv.width, cv.height), c = canvas(Math.round(cv.width * s), Math.round(cv.height * s)), x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(cv, 0, 0, c.width, c.height); return jpeg(c, .82); }
const A4 = 210 / 297;
/* page: { q, turn, look, light, contrast, size } */
async function render(blob, pg, max, thumb, key) {
  const s = await pixels(blob, Math.max(1200, max * 1.35), key); let job;
  pool(k => {
    const q = pg.q || [[0, 0], [1, 0], [1, 1], [0, 1]], img4 = () => k(img(s.d, s.w, s.h)), P = q.map(o => [o[0] * s.w, o[1] * s.h]); let r = trueRatio(q, s.w, s.h); const whole = q.every(o => o.every(v => v < .002 || v > .998)), r1 = Math.min(r, 1 / r); if (pg.size !== 'free' && !whole && r1 > .655 && r1 < .765) r = r > 1 ? 1 / A4 : A4; // office paper becomes exact A4; receipts, cards and whole photos keep their own shape
    const tw = Math.max(dist(P[0], P[1]), dist(P[3], P[2])), th = Math.max(dist(P[0], P[3]), dist(P[1], P[2])); let h = Math.max(th, tw / r), w = h * r; const f = Math.min(Math.max(1.25, pg.look === 'hd' ? Math.min(4, 2800 / Math.max(w, h)) : Math.min(2, 1500 / Math.max(w, h))), max / Math.max(w, h)); zoomed = f; w = Math.max(16, Math.round(w * f)); h = Math.max(16, Math.round(h * f));
    const m = whole ? 0 : Math.max(w, h) * .0045; /* a hair inside the sheet, so no dark line of the table is left along the side */ const a = k(C.matFromArray(4, 1, C.CV_32FC2, P.flat())), b = k(C.matFromArray(4, 1, C.CV_32FC2, [-m, -m, w + m, -m, w + m, h + m, -m, h + m])), M = k(C.getPerspectiveTransform(a, b)); let out = k(new C.Mat(h, w, C.CV_8UC4)); if (F) try { F.reset(); const i = k(C.getPerspectiveTransform(b, a)), mt = need(72), sp = need(s.w * s.h * 4), d = need(w * h * 4); new Float64Array(FM.buffer, mt, 9).set(i.data64F); bytes(sp, s.w * s.h * 4).set(s.d); F.warp(sp, s.w, s.h, d, w, h, mt); out.data.set(bytes(d, w * h * 4)); } catch (e) { console.warn('slow path', e); C.warpPerspective(img4(), out, M, new C.Size(w, h), C.INTER_CUBIC, C.BORDER_REPLICATE, new C.Scalar()); } else C.warpPerspective(img4(), out, M, new C.Size(w, h), C.INTER_CUBIC, C.BORDER_REPLICATE, new C.Scalar());
    const t = ((pg.turn || 0) % 360 + 360) % 360; if (t) { const o = k(new C.Mat()); C.rotate(out, o, t === 90 ? C.ROTATE_90_CLOCKWISE : t === 180 ? C.ROTATE_180 : C.ROTATE_90_COUNTERCLOCKWISE); out = o; }
    const z = look(out, pg.look || 'white', pg.light || 0, pg.contrast || 0, k); const cv = sheet(z); job = { w: z.cols, h: z.rows, blob: jpeg(cv, max > 1500 ? .9 : .8), thumb: thumb && mini(cv, thumb) };
  });
  return { w: job.w, h: job.h, blob: await job.blob, thumb: await job.thumb };
}
/* Is the photo sharp? Softness of the letters as they would be on a page 2000 pixels tall; null when there is nothing to judge by. */
async function gauge(blob, q) { const b = await createImageBitmap(blob, { imageOrientation: 'from-image' }), P = q || [[.1, .1], [.9, .1], [.9, .9], [.1, .9]], x0 = Math.min(...P.map(o => o[0])), x1 = Math.max(...P.map(o => o[0])), y0 = Math.min(...P.map(o => o[1])), y1 = Math.max(...P.map(o => o[1])), W = (x1 - x0) * b.width, H = (y1 - y0) * b.height, f = 2000 / Math.max(W, H), cw = Math.round(W * f * .7), ch = Math.round(H * f * .7), cv = canvas(cw, ch), x = cv.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; x.drawImage(b, x0 * b.width + W * .15, y0 * b.height + H * .15, W * .7, H * .7, 0, 0, cw, ch); const size = [b.width, b.height]; b.close(); const d = x.getImageData(0, 0, cw, ch).data; return pool(k => { const m = k(img(d, cw, ch)), g = k(new C.Mat()), Y = k(new C.Mat()); C.cvtColor(m, g, C.COLOR_RGBA2GRAY); g.convertTo(Y, C.CV_32F, 1 / 200); return { soft: softness(Y) || null, size }; }); }
/* When the outline is hidden by fingers or two receipts touch: start from the print and walk outwards to the paper's edge. */
function sheets(data, w, h) {
  return pool(k => {
    const src = k(img(data, w, h)), rgb = k(new C.Mat()), lab = k(new C.Mat()), ch = k(new C.MatVector()), S0 = new C.Size(0, 0); C.cvtColor(src, rgb, C.COLOR_RGBA2RGB); C.cvtColor(rgb, lab, C.COLOR_RGB2Lab); C.split(lab, ch); const L = k(ch.get(0)), a = k(ch.get(1)), b = k(ch.get(2)), M = Math.max(w, h);
    /* Print: small dark marks on something light and colourless */
    const n = Math.round(M / 70) | 1, ker = k(C.getStructuringElement(C.MORPH_RECT, new C.Size(n, n))), bh = k(new C.Mat()), paper = k(new C.Mat()), bin = k(new C.Mat()), one = k(C.getStructuringElement(C.MORPH_RECT, new C.Size(3, 3))); C.morphologyEx(L, bh, C.MORPH_BLACKHAT, ker); C.morphologyEx(L, paper, C.MORPH_CLOSE, ker);
    const A = a.data, B = b.data, P = paper.data, H = bh.data, srt = Uint8Array.from(P.filter((_, i) => i % 11 === 0)).sort(), bright = srt[Math.floor(srt.length * .97)], text = k(C.Mat.zeros(h, w, C.CV_8U)), T = text.data;
    for (let i = 0; i < T.length; i++) if (H[i] > 26 && P[i] > bright * .6 && Math.abs(A[i] - 128) < 16 && Math.abs(B[i] - 128) < 20) T[i] = 255;
    const lb = k(new C.Mat()), st = k(new C.Mat()), ce = k(new C.Mat()), nn = C.connectedComponentsWithStats(text, lb, st, ce), ST = st.data32S, okc = new Uint8Array(nn), CE = [null]; for (let i = 1; i < nn; i++) { const cw = ST[i * 5 + 2], c = ST[i * 5 + 3], ar = ST[i * 5 + 4]; CE.push([ce.data64F[i * 2], ce.data64F[i * 2 + 1], ar >= 4]); okc[i] = ar >= 4 && cw < M / 9 && c < M / 30 && Math.max(cw, c) > 2 ? 1 : 0; CE[i][2] = okc[i]; } const LB = lb.data32S; for (let i = 0; i < T.length; i++) T[i] = okc[LB[i]] ? 255 : 0;
    /* Print stands close together; scratches and glints do not */
    const den = k(new C.Mat()), R = Math.round(M / 32) | 1; C.boxFilter(text, den, C.CV_32F, new C.Size(R, R)); const blob = k(C.Mat.zeros(h, w, C.CV_8U)); for (let i = 0; i < T.length; i++) blob.data[i] = den.data32F[i] > 255 * .1 ? 255 : 0; const k2 = k(C.getStructuringElement(C.MORPH_RECT, new C.Size(R, R))); C.morphologyEx(blob, blob, C.MORPH_CLOSE, k2);
    const n2 = C.connectedComponentsWithStats(blob, lb, st, ce), gr = []; for (let i = 1; i < n2; i++) gr.push([st.data32S[i * 5 + 4], i]); gr.sort((x, y) => y[0] - x[0]); if (!gr.length || gr[0][0] < w * h * .012) return []; const mk = CE.filter(c => c && c[2]).map(c => [c[0], c[1], lb.data32S[Math.round(c[1]) * w + Math.round(c[0])]]), groups = gr.filter(g => g[0] > w * h * .012 && g[0] > gr[0][0] * .3).slice(0, 4).map(g => ({ id: g[1], pts: [], mk: mk.filter(c => c[2] === g[1]) })), of = new Map(groups.map(g => [g.id, g.pts])); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (T[i]) { const l = of.get(lb.data32S[i]); if (l) l.push([x, y]); } }
    /* Which way do the lines run? A letter's nearest neighbour is the next letter of its word; the sharpest profile refines that. */
    const turnOf = (Q, K) => {
      const hi = new Float32Array(180), far = M / 45; for (const p of K) { let b1 = null, d1 = far; for (const q of K) { if (q === p) continue; const d = Math.hypot(p[0] - q[0], p[1] - q[1]); if (d < d1) { d1 = d; b1 = q; } } if (b1) { const g = Math.round(Math.atan2(b1[1] - p[1], b1[0] - p[0]) * 180 / Math.PI); hi[((g % 180) + 180) % 180]++; } } let z = 0, zb = -1; for (let d = 0; d < 180; d++) { let q = 0; for (let e = -7; e <= 7; e++) q += hi[(d + e + 180) % 180] * (8 - Math.abs(e)); if (q > zb) { zb = q; z = d; } } if (z > 90) z -= 180;
      const some = Q.filter((_, i) => i % Math.ceil(Q.length / 5000) === 0); let th = z, bq = -1; for (let d = z - 7; d <= z + 7; d += .5) { const t = d * Math.PI / 180, c = Math.cos(t), s = Math.sin(t), h1 = new Map(); for (const p of some) { const v = Math.round((p[1] * c - p[0] * s) / 1.5); h1.set(v, (h1.get(v) || 0) + 1); } let q = 0; for (const v of h1.values()) q += v * v; if (q > bq) { bq = q; th = d; } } if (th > 45) th -= 90; if (th < -45) th += 90; return th * Math.PI / 180; };
    let th, cs, sn; const face = t => { th = t; cs = Math.cos(t); sn = Math.sin(t); }, uv = p => [p[0] * cs + p[1] * sn, -p[0] * sn + p[1] * cs], xy = (u, v) => [u * cs - v * sn, u * sn + v * cs];
    /* Slopes of a slightly smoothed picture, brightness and colour together */
    const G = [L, a, b].map(m => { const o = k(new C.Mat()); m.convertTo(o, C.CV_32F); C.GaussianBlur(o, o, S0, 1.3); return o.data32F; }), at = (F, x, y) => { const X = x | 0, Y = y | 0, fx = x - X, fy = y - Y, o = Y * w + X; return (F[o] * (1 - fx) + F[o + 1] * fx) * (1 - fy) + (F[o + w] * (1 - fx) + F[o + w + 1] * fx) * fy; }, inn = (x, y) => x > 1 && y > 1 && x < w - 3 && y < h - 3;
    const slope = (x, y, dx, dy) => inn(x - dx * 1.5, y - dy * 1.5) && inn(x + dx * 1.5, y + dy * 1.5) ? Math.abs(at(G[0], x + dx * 1.5, y + dy * 1.5) - at(G[0], x - dx * 1.5, y - dy * 1.5)) + 1.5 * Math.abs(at(G[1], x + dx * 1.5, y + dy * 1.5) - at(G[1], x - dx * 1.5, y - dy * 1.5)) + 1.5 * Math.abs(at(G[2], x + dx * 1.5, y + dy * 1.5) - at(G[2], x - dx * 1.5, y - dy * 1.5)) : 0;
    const hull = Q => { const s = Q.slice().sort((p, q) => p[0] - q[0] || p[1] - q[1]), X = (o, p, q) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]), half = l => { const r = []; for (const p of l) { while (r.length > 1 && X(r[r.length - 2], r[r.length - 1], p) <= 0) r.pop(); r.push(p); } r.pop(); return r; }; return [...half(s), ...half(s.reverse())]; };
    /* One sheet: from the hull of its print outwards on each side. wall = a seam it may not pass. */
    const grow = (Q, wall = {}) => {
      const hu = hull(Q.map(uv)), us = hu.map(p => p[0]), vs = hu.map(p => p[1]), U0 = Math.min(...us), U1 = Math.max(...us), V0 = Math.min(...vs), V1 = Math.max(...vs), W = U1 - U0, HH = V1 - V0, lines = [], got = [];
      const span = (ax, t) => { let lo = 1e9, hi = -1e9; for (let i = 0; i < hu.length; i++) { const p = hu[i], q = hu[(i + 1) % hu.length], a0 = p[ax], a1 = q[ax]; if (Math.min(a0, a1) > t || Math.max(a0, a1) < t) continue; const f = a1 === a0 ? 0 : (t - a0) / (a1 - a0), z = p[1 - ax] + (q[1 - ax] - p[1 - ax]) * f; lo = Math.min(lo, z); hi = Math.max(hi, z); } return [lo, hi]; };
      for (const [side, ax, dir] of [['top', 0, -1], ['right', 1, 1], ['bottom', 0, 1], ['left', 1, -1]]) { // ax: coordinate that runs along the side
        if (wall[side]) { lines.push(wall[side]); got.push(1); continue; } const t0 = ax ? V0 : U0, t1 = ax ? V1 : U1, far = (ax ? W : HH) * .9 + 20, hits = [], N = 60; let rim = 0, seen = 0;
        for (let i = 1; i < N; i++) { const t = t0 + (t1 - t0) * i / N, [lo, hi] = span(ax, t), z0 = (dir > 0 ? hi : lo) + dir * 5; seen++; const [dx, dy] = ax ? [cs * dir, sn * dir] : [-sn * dir, cs * dir]; let c = 0, out = false, prev = 0, up = false; for (let e = 0; e < far; e++) { const z = z0 + dir * e, [x, y] = ax ? xy(z, t) : xy(t, z); if (!inn(x - 2, y - 2) || !inn(x + 2, y + 2)) { out = true; break; } if (T[(y | 0) * w + (x | 0)] && e > 6) break; const m = slope(x, y, dx, dy); if (m < prev && up && prev > 7) { hits.push([t, z - dir, prev, c]); if (++c > 4) break; } up = m > prev; prev = m; } if (out && !c) rim++; }
        let best = null; const tol = Math.max(1.6, M * .0022); for (let i = 0; i < hits.length; i++) for (let j = i + 1; j < hits.length; j++) { const p = hits[i], q = hits[j], dt = q[0] - p[0]; if (dt < (t1 - t0) * .22) continue; const m = (q[1] - p[1]) / dt; if (Math.abs(m) > .36) continue; let sc = 0, cnt = 0, lt = -1, strong = 0; for (const o of hits) if (Math.abs(p[1] + m * (o[0] - p[0]) - o[1]) < tol && o[0] !== lt) { lt = o[0]; cnt++; strong += Math.min(30, o[2]); sc += [1, .75, .55, .4, .3][o[3]] * (.6 + Math.min(30, o[2]) / 75); } sc *= 1 - Math.abs(m) * 1.3; if (!best || sc > best.sc) best = { sc, m, p, cnt }; }
        const f = best ? best.cnt / seen : 0; if (rim > seen * .5 && f < .4) { lines.push('rim'); got.push(.6); } else if (f > .22) { const I = hits.filter(o => Math.abs(best.p[1] + best.m * (o[0] - best.p[0]) - o[1]) < tol), mt = I.reduce((s, o) => s + o[0], 0) / I.length, mz = I.reduce((s, o) => s + o[1], 0) / I.length; let a = 0, c = 0; for (const o of I) { a += (o[0] - mt) * (o[1] - mz); c += (o[0] - mt) ** 2; } lines.push([mt, mz, c ? a / c : 0]); got.push(Math.min(1, f * 1.25)); } else { lines.push(null); got.push(0); }
      }
      if (lines.some(l => !l)) { const miss = lines.filter(l => !l).length; if (miss > 1) return { q: null, got }; const i = lines.indexOf(null), pad = Math.min(W, HH) * .06, ax = i % 2; lines[i] = ax ? [V0, i === 1 ? U1 + pad : U0 - pad, 0] : [U0, i === 2 ? V1 + pad : V0 - pad, 0]; }
      /* every side as a line in the picture; a side out of view is the picture's own border */
      const seg = lines.map((l, i) => { if (l === 'rim') { const o = [[1, 1], [w - 2, 1], [w - 2, h - 2], [1, h - 2]], c = Math.abs(th) > Math.PI / 4 ? 1 : 0; return [o[(i + c) % 4], o[(i + c + 1) % 4]]; } const f = t => l[1] + l[2] * (t - l[0]); return i % 2 ? [xy(f(V0), V0), xy(f(V1), V1)] : [xy(U0, f(U0)), xy(U1, f(U1))]; });
      const cross = ([a, b], [c, d]) => { const D = (a[0] - b[0]) * (c[1] - d[1]) - (a[1] - b[1]) * (c[0] - d[0]), m = a[0] * b[1] - a[1] * b[0], n = c[0] * d[1] - c[1] * d[0]; return [(m * (c[0] - d[0]) - (a[0] - b[0]) * n) / D, (m * (c[1] - d[1]) - (a[1] - b[1]) * n) / D]; }, q = [cross(seg[3], seg[0]), cross(seg[0], seg[1]), cross(seg[1], seg[2]), cross(seg[2], seg[3])];
      if (q.some(o => !(o[0] > -w * .15 && o[0] < w * 1.15 && o[1] > -h * .15 && o[1] < h * 1.15))) return { q: null, got }; const c = q.map(o => [Math.min(w - 1, Math.max(0, o[0])), Math.min(h - 1, Math.max(0, o[1]))]), an = angles(c); if (Math.min(...an) < 55 || Math.max(...an) > 125) return { q: null, got }; return { q: c, got, th, s: got.reduce((s, v) => s + v, 0) / 4 * .6 + Math.min(...got) * .4 };
    };
    /* A seam between two sheets that touch: a straight line right through the print that no print crosses, square to the lines on both sides of it. */
    const out = [], put = o => { if (o.q) out.push(o); };
    for (const { pts, mk: K } of groups) {
      if (pts.length < 200) continue; const hu = hull(pts), cx = hu.reduce((s, p) => s + p[0], 0) / hu.length, cy = hu.reduce((s, p) => s + p[1], 0) / hu.length, area0 = Math.sqrt(pts.length), can = [];
      for (let d = -90; d < 90; d += 1) { const t = d * Math.PI / 180, dx = Math.cos(t), dy = Math.sin(t), pr = hu.map(p => (p[0] - cx) * -dy + (p[1] - cy) * dx), lo = Math.min(...pr), hi = Math.max(...pr); let top = null; for (let o = lo + (hi - lo) * .22; o < hi - (hi - lo) * .22; o += 1.5) {
        let a0 = -1e9, a1 = 1e9; for (let i = 0; i < hu.length; i++) { const p = hu[i], q = hu[(i + 1) % hu.length], ex = q[0] - p[0], ey = q[1] - p[1], ox = cx - dy * o - p[0], oy = cy + dx * o - p[1], den = ex * dy - ey * dx, num = ex * oy - ey * ox; if (Math.abs(den) < 1e-9) continue; const z = -num / den; if (den > 0) a1 = Math.min(a1, z); else a0 = Math.max(a0, z); } if (a1 - a0 < (hi - lo) * .3) continue;
        let e = 0, c = 0, z = 0; for (let i = 0; i <= 60; i++) { const s = a0 + (a1 - a0) * i / 60, x = cx - dy * o + dx * s, y = cy + dx * o + dy * s; if (!inn(x, y)) continue; c++; if (T[(y | 0) * w + (x | 0)]) z++; if (Math.max(slope(x + dy, y - dx, -dy, dx), slope(x - dy, y + dx, -dy, dx), slope(x, y, -dy, dx)) > 7) e++; } const f = e / c; if (z <= 2 && f > .5 && (!top || f > top.f)) top = { t, o, f, dx, dy, x: cx - dy * o, y: cy + dx * o, len: a1 - a0 }; } if (top) can.push(top); }
      can.sort((x, y) => y.f - x.f); let done = false;
      for (const m of can.slice(0, 6)) { const sd = p => (p[0] - m.x) * -m.dy + (p[1] - m.y) * m.dx, A = pts.filter(p => sd(p) < -2), B = pts.filter(p => sd(p) > 2); if (Math.min(A.length, B.length) < pts.length * .22) continue; const res = []; for (const [Q, z] of [[A, -1], [B, 1]]) { face(turnOf(Q, K.filter(p => sd(p) * z > 0))); const off = Math.abs(((m.t - th) * 180 / Math.PI % 180 + 180) % 180 - 90); if (off > 9) break; const u0 = Q.reduce((s, p) => s + uv(p)[0], 0) / Q.length, a = uv([m.x, m.y]), b = uv([m.x + m.dx * 100, m.y + m.dy * 100]), g = grow(Q, { [a[0] > u0 ? 'right' : 'left']: [a[1], a[0], (b[0] - a[0]) / (b[1] - a[1])] }); if (!g.q || g.s < .3) break; g.seam = m.f; res.push(g); } if (res.length === 2) { out.push(...res); done = true; break; } }
      if (!done) { face(turnOf(pts, K)); put(grow(pts)); }
    }
    return out.map(o => ({ q: o.q.map(p => [p[0] / w, p[1] / h]), s: o.s, got: o.got.map(v => +v.toFixed(2)), seam: o.seam, th: o.th }));
  });
}
/* How much of a lies inside b */
function inside(a, b) { const x = Math.min(...a.map(o => o[0])), X = Math.max(...a.map(o => o[0])), y = Math.min(...a.map(o => o[1])), Y = Math.max(...a.map(o => o[1])), on = (q, u, v) => q.every((o, i) => { const z = q[(i + 1) % 4]; return (z[0] - o[0]) * (v - o[1]) - (z[1] - o[1]) * (u - o[0]) >= 0; }); let n = 0, c = 0; for (let i = 0; i < 24; i++) for (let j = 0; j < 24; j++) { const u = x + (X - x) * (i + .5) / 24, v = y + (Y - y) * (j + .5) / 24; if (on(a, u, v)) { n++; if (on(b, u, v)) c++; } } return n ? c / n : 0; }
/* The sheets worth trusting, in reading order */
function chosen(data, w, h) {
  const L = sheets(data, w, h).filter(o => { const p = o.q.map(c => [c[0] * w, c[1] * h]), a = dist(p[0], p[1]) + dist(p[2], p[3]), b = dist(p[1], p[2]) + dist(p[3], p[0]); return o.s > .25 && Math.min(a, b) / Math.max(a, b) > .3 && area(p) > w * h * .03; }).sort((x, y) => y.s - x.s), out = [];
  for (const o of L) if (out.every(z => inside(o.q, z.q) < .12 && inside(z.q, o.q) < .12)) out.push({ q: o.q, s: .55 + .35 * o.s }); const mid = (o, i) => o.q.reduce((s, c) => s + c[i], 0) / 4; return out.sort((x, y) => Math.abs(mid(x, 1) - mid(y, 1)) > .2 ? mid(x, 1) - mid(y, 1) : mid(x, 0) - mid(y, 0));
}
/* Corners on a full photo: first on a small copy, then once more on a larger one for precision. */
async function find(blob, hint, key) {
  const r = await outline(blob, hint, key); if (r && r.s >= .8) return r; const s = await pixels(blob, 1100, key), L = chosen(s.d, s.w, s.h); if (!L.length) return r;
  if (r && r.s >= .66 && L.every(o => inside(o.q, r.q) > .9)) return r; if (L.length > 1) return { ...L[0], more: L.slice(1) }; return r && r.s >= Math.max(.66, L[0].s) ? r : L[0];
}
async function outline(blob, hint, key) { const s = await pixels(blob, 960, key), a = canvas(Math.round(s.w / 2), Math.round(s.h / 2)), x = a.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(s.cv, 0, 0, a.width, a.height); const small = detect(x.getImageData(0, 0, a.width, a.height).data, a.width, a.height, hint), big = detect(s.d, s.w, s.h, hint); return big && (!small || big.s >= small.s - .12) ? big : small; }
/* A new photo in one go: where the sheet is, a small picture to look at straight away, then the full page. */
async function wholePage(id, a) {
  let q = a.page.q, f = null; if (!q) { f = await find(a.blob, a.hint, a.key); q = f && f.s >= .55 ? f.q : a.hint || (f && f.s > .45 ? f.q : [[0, 0], [1, 0], [1, 1], [0, 1]]); const s = await render(a.blob, { ...a.page, q, look: a.page.look === 'hd' ? 'white' : a.page.look }, 560, 0, a.key).catch(() => null); postMessage({ id, mid: { f, q, quick: s && s.blob, w: s && s.w, h: s && s.h } }); }
  return render(a.blob, { ...a.page, q }, a.max, a.thumb, a.key);
}
onmessage = async e => {
  const { id, cmd, ...a } = e.data;
  try {
    await ready; await fast; let r;
    if (cmd === 'detect') r = detect(a.data, a.w, a.h); else if (cmd === 'find') r = await find(a.blob, a.hint, a.key); else if (cmd === 'sheets') r = chosen(a.data, a.w, a.h); else if (cmd === 'gauge') r = await gauge(a.blob, a.q); else if (cmd === 'render') r = await render(a.blob, a.page, a.max, a.thumb, a.key); else if (cmd === 'whole') r = await wholePage(id, a);
    postMessage({ id, r });
  } catch (x) { postMessage({ id, err: String(x && x.message || x) }); }
};
