// Vellum's own number cruncher: the slow parts of cleaning a page, compiled for the phone's SIMD unit. No library, no imports.
#include <wasm_simd128.h>
typedef unsigned char u8; typedef __UINTPTR_TYPE__ uptr;
extern u8 __heap_base; static uptr top;
#define X __attribute__((visibility("default")))
X void reset(void) { top = ((uptr)&__heap_base + 63) & ~63u; }
X void *take(uptr n) { uptr p = top; top = (top + n + 256 + 63) & ~63u; uptr need = (top + 65535) >> 16, have = __builtin_wasm_memory_size(0); if (need > have && __builtin_wasm_memory_grow(0, need - have) == (uptr)-1) return 0; return (void *)p; }
X uptr mark(void) { return top; }
X void back(uptr p) { top = p; }
static inline float mn(float a, float b) { return a < b ? a : b; } static inline float mx(float a, float b) { return a > b ? a : b; }
static inline v128_t L(const float *p) { return wasm_v128_load(p); } static inline void S(float *p, v128_t v) { wasm_v128_store(p, v); }
#define ADD wasm_f32x4_add
#define MUL wasm_f32x4_mul
#define SPL wasm_f32x4_splat
/* e^x is not available: the weights come from the page */
/* symmetric blur, k[0..r]; tmp holds one picture; edges repeat */
X void blur(const float *s, float *d, float *t, int w, int h, const float *k, int r) {
  for (int y = 0; y < h; y++) { const float *a = s + (long)y * w; float *o = t + (long)y * w; int x = 0;
    for (; x < r && x < w; x++) { float v = a[x] * k[0]; for (int i = 1; i <= r; i++) v += k[i] * (a[x - i < 0 ? 0 : x - i] + a[x + i >= w ? w - 1 : x + i]); o[x] = v; }
    for (; x + 4 + r <= w; x += 4) { v128_t v = MUL(L(a + x), SPL(k[0])); for (int i = 1; i <= r; i++) v = ADD(v, MUL(SPL(k[i]), ADD(L(a + x - i), L(a + x + i)))); S(o + x, v); }
    for (; x < w; x++) { float v = a[x] * k[0]; for (int i = 1; i <= r; i++) v += k[i] * (a[x - i < 0 ? 0 : x - i] + a[x + i >= w ? w - 1 : x + i]); o[x] = v; } }
  for (int y = 0; y < h; y++) { float *o = d + (long)y * w; const float *c = t + (long)y * w; const float *up[32], *dn[32]; for (int i = 1; i <= r; i++) { up[i] = t + (long)(y - i < 0 ? 0 : y - i) * w; dn[i] = t + (long)(y + i >= h ? h - 1 : y + i) * w; }
    int x = 0; for (; x + 4 <= w; x += 4) { v128_t v = MUL(L(c + x), SPL(k[0])); for (int i = 1; i <= r; i++) v = ADD(v, MUL(SPL(k[i]), ADD(L(up[i] + x), L(dn[i] + x)))); S(o + x, v); }
    for (; x < w; x++) { float v = c[x] * k[0]; for (int i = 1; i <= r; i++) v += k[i] * (up[i][x] + dn[i][x]); o[x] = v; } }
}
/* Undoes a blur (Richardson-Lucy), in strips that fit the processor's cache. y in, e out. */
X int unblur(const float *y, float *e, int w, int h, const float *k, int r, int n, float eps) {
  const int H = 192, pad = 4 * r; uptr m = top; long z = (long)w * (H + 2 * pad) * 4; float *Y = take(z), *E = take(z), *B = take(z), *Q = take(z), *T = take(z); if (!T) { top = m; return 0; }
  for (int y0 = 0; y0 < h; y0 += H) { int a = y0 - pad < 0 ? 0 : y0 - pad, b = y0 + H + pad > h ? h : y0 + H + pad, hh = b - a; long c = (long)w * hh; const float *s = y + (long)a * w;
    for (long i = 0; i < c; i++) E[i] = Y[i] = s[i] + eps;
    for (int j = 0; j < n; j++) { blur(E, B, T, w, hh, k, r); long i = 0; for (; i + 4 <= c; i += 4) S(Q + i, wasm_f32x4_div(L(Y + i), L(B + i))); for (; i < c; i++) Q[i] = Y[i] / B[i]; blur(Q, Q, T, w, hh, k, r); for (i = 0; i + 4 <= c; i += 4) S(E + i, MUL(L(E + i), L(Q + i))); for (; i < c; i++) E[i] *= Q[i]; }
    int y1 = y0 + H > h ? h : y0 + H; const float *f = E + (long)(y0 - a) * w; float *o = e + (long)y0 * w; c = (long)w * (y1 - y0); for (long i = 0; i < c; i++) o[i] = f[i] - eps; }
  top = m; return 1;
}
/* one row of a small map, stretched to full width */
static void row(const float *m, int mw, int mh, int ch, int c, int y, int w, int h, float *o) {
  float fy = (y + .5f) * mh / h - .5f; if (fy < 0) fy = 0; int y0 = (int)fy; if (y0 > mh - 2) y0 = mh > 1 ? mh - 2 : 0; float ty = mn(1, fy - y0); const float *a = m + (long)y0 * mw * ch + c, *b = mh > 1 ? a + mw * ch : a; float st = (float)mw / w, fx = .5f * st - .5f;
  for (int x = 0; x < w; x++, fx += st) { float g = fx < 0 ? 0 : fx; int i = (int)g; if (i > mw - 2) i = mw - 2; float t = mn(1, g - i), p = a[i * ch] * (1 - t) + a[(i + 1) * ch] * t, q = b[i * ch] * (1 - t) + b[(i + 1) * ch] * t; o[x] = p * (1 - ty) + q * ty; }
}
/* Divides out the light of the paper, and gives the brightness (0..1) */
X void flat(u8 *p, int w, int h, const float *bg, int bw, int bh, float *Y) {
  uptr m = top; float *G[3]; for (int c = 0; c < 3; c++) G[c] = take(w * 4L);
  for (int y = 0; y < h; y++) { if (!(y & 3)) for (int c = 0; c < 3; c++) { row(bg, bw, bh, 3, c, y + 2 < h ? y + 2 : y, w, h, G[c]); for (int x = 0; x < w; x++) G[c][x] = 255.f / mx(1, G[c][x]); }
    u8 *o = p + (long)y * w * 4; float *z = Y + (long)y * w; const float *a = G[0], *b = G[1], *d = G[2];
    for (int x = 0; x < w; x++) { float r = mn(255, o[x * 4] * a[x]), g = mn(255, o[x * 4 + 1] * b[x]), l = mn(255, o[x * 4 + 2] * d[x]); o[x * 4] = (int)(r + .5f); o[x * 4 + 1] = (int)(g + .5f); o[x * 4 + 2] = (int)(l + .5f); z[x] = (.299f * r + .587f * g + .114f * l) * (1 / 255.f); } }
  top = m;
}
X void grey(const u8 *p, long n, float *Y) { for (long i = 0; i < n; i++) Y[i] = (.299f * p[i * 4] + .587f * p[i * 4 + 1] + .114f * p[i * 4 + 2]) * (1 / 255.f); }
/* E = Y + a (Y - blurred) */
X void unsharp(const float *Y, float *E, long n, float a) { for (long i = 0; i < n; i++) E[i] = Y[i] + a * (Y[i] - E[i]); }
/* darkest value in each cell of f x f */
X void pool(const float *s, int w, int h, int f, float *o) { int ow = (w + f - 1) / f, oh = (h + f - 1) / f; for (int i = 0; i < ow * oh; i++) o[i] = 9; for (int y = 0; y < h; y++) { const float *a = s + (long)y * w; float *b = o + (long)(y / f) * ow; for (int x = 0; x < w; x++) { int j = x / f; if (a[x] < b[j]) b[j] = a[x]; } } }
/* Puts the sharpened brightness back into the colours. kind 0 plain, 1 vivid, 2 grey */
X void ink(u8 *p, const float *Y, const float *E, int w, int h, const float *I, const float *Z, int mw, int mh, int kind) {
  uptr m = top; float *A = take(w * 4L), *B = take(w * 4L), *R = take(w * 4L);
  for (int y = 0; y < h; y++) { if (!(y & 1)) { row(I, mw, mh, 1, 0, y, w, h, A); row(Z, mw, mh, 1, 0, y, w, h, B); } const float *O = Y + (long)y * w, *D = E + (long)y * w; u8 *o = p + (long)y * w * 4;
    for (int x = 0; x < w; x++) { float d = 1 - A[x], t = mx(0, mn(1, (1 - B[x] - .06f) * 12.5f)), v = O[x] * (1 - t) + D[x] * t, want = mn(2, mx(1, .8f / mx(.01f, d))), u = mx(0, mn(1, (d - .14f) / .14f)), a = 1 - v; v = 1 - (a + mx(0, a - .1f) * (want - 1) * .75f * u);
      float calm = O[x] - (O[x] - v) * mx(0, .96f - O[x]) / .06f; v = (v < O[x]) & (O[x] > .9f) ? calm : v; R[x] = mn(2.2f, mx(0, 1 - v) / mx(.02f, 1 - O[x])); }
    if (kind == 1) for (int x = 0; x < w; x++) { float r = mx(0, mn(255, 255 - (255 - o[x * 4]) * R[x])), g = mx(0, mn(255, 255 - (255 - o[x * 4 + 1]) * R[x])), b = mx(0, mn(255, 255 - (255 - o[x * 4 + 2]) * R[x])), hi = mx(r, mx(g, b)), lo = mn(r, mn(g, b)), s = (hi - lo) / mx(1, hi), q = s < 22 / 255.f ? .6f : mn(1.45f, 1 / mx(.01f, s)); o[x * 4] = (int)(hi - (hi - r) * q + .5f); o[x * 4 + 1] = (int)(hi - (hi - g) * q + .5f); o[x * 4 + 2] = (int)(hi - (hi - b) * q + .5f); }
    else { v128_t F = SPL(255), Hf = SPL(.5f); int x = 0; for (; x < w; x++) { v128_t px = wasm_f32x4_convert_i32x4(wasm_u32x4_extend_low_u16x8(wasm_u16x8_extend_low_u8x16(wasm_v128_load32_zero(o + x * 4)))); px = ADD(wasm_f32x4_sub(F, MUL(wasm_f32x4_sub(F, px), SPL(R[x]))), Hf); v128_t n = wasm_i32x4_trunc_sat_f32x4(px); n = wasm_i16x8_narrow_i32x4(n, n); n = wasm_u8x16_narrow_i16x8(n, n); wasm_v128_store32_lane(o + x * 4, n, 0); }
      if (kind == 2) for (x = 0; x < w; x++) o[x * 4] = o[x * 4 + 1] = o[x * 4 + 2] = (int)(.299f * o[x * 4] + .587f * o[x * 4 + 1] + .114f * o[x * 4 + 2] + .5f); } }
  top = m;
}
/* a light blur of the colours, against grain; k0 + 2 k1 + 2 k2 = 1 */
X void calm(u8 *p, int w, int h, float k0, float k1, float k2) {
  uptr m = top; long s = w * 4L; u8 *r[5]; for (int i = 0; i < 5; i++) r[i] = take(s); int a = k0 * 256 + .5f, b = k1 * 256 + .5f, c = (256 - a - 2 * b) / 2; a = 256 - 2 * b - 2 * c;
  #define LINE(d, y) { const u8 *q = p + (long)((y) < 0 ? 0 : (y) >= h ? h - 1 : (y)) * s; u8 *o = d; for (long i = 0; i < s; i++) { if (i >= 8 && i < s - 8) break; o[i] = q[i]; } for (long i = 8; i < s - 8; i++) o[i] = (q[i] * a + (q[i - 4] + q[i + 4]) * b + (q[i - 8] + q[i + 8]) * c + 128) >> 8; for (long i = s - 8; i < s; i++) o[i] = q[i]; }
  for (int i = 0; i < 5; i++) LINE(r[i], i - 2);
  for (int y = 0; y < h; y++) { u8 *o = p + (long)y * s, *r0 = r[0], *r1 = r[1], *r2 = r[2], *r3 = r[3], *r4 = r[4]; if (y + 3 < h + 2) { } for (long i = 0; i < s; i++) o[i] = (r2[i] * a + (r1[i] + r3[i]) * b + (r0[i] + r4[i]) * c + 128) >> 8; r[0] = r1; r[1] = r2; r[2] = r3; r[3] = r4; r[4] = r0; LINE(r[4], y + 3); }
  top = m;
}
X void tone(u8 *p, long n, const u8 *T) { for (long i = 0; i < n; i++) { p[i * 4] = T[p[i * 4]]; p[i * 4 + 1] = T[p[i * 4 + 1]]; p[i * 4 + 2] = T[p[i * 4 + 2]]; p[i * 4 + 3] = 255; } }
/* Black and white: against the paper nearby. g, t: brightness and work space */
X void stamp(u8 *p, int w, int h, const float *g, const float *bg, int mw, int mh, float cut) {
  uptr m = top; float *B = take(w * 4L); for (int y = 0; y < h; y++) { if (!(y & 1)) row(bg, mw, mh, 1, 0, y, w, h, B); const float *G = g + (long)y * w; u8 *o = p + (long)y * w * 4; for (int x = 0; x < w; x++) { float v = G[x] * 255, t = mn(B[x] * 255, 250) * cut, z = (v - t * .95f) / (t * .1f); z = v < 70 ? 0 : mx(0, mn(1, z)); int c = (int)(z * 255); o[x * 4] = o[x * 4 + 1] = o[x * 4 + 2] = c; o[x * 4 + 3] = 255; } } top = m;
}
/* blur of a whole picture in strips */
X int soft(const float *s, float *d, int w, int h, const float *k, int r) {
  const int H = 128; uptr m = top; long z = (long)w * (H + 2 * r) * 4; float *A = take(z), *T = take(z); if (!T) { top = m; return 0; }
  for (int y0 = 0; y0 < h; y0 += H) { int a = y0 - r < 0 ? 0 : y0 - r, b = y0 + H + r > h ? h : y0 + H + r, y1 = y0 + H > h ? h : y0 + H; blur(s + (long)a * w, A, T, w, b - a, k, r); __builtin_memcpy(d + (long)y0 * w, A + (long)(y0 - a) * w, (long)(y1 - y0) * w * 4); }
  top = m; return 1;
}
X void poolmax(const float *s, int w, int h, int f, float *o) { int ow = (w + f - 1) / f, oh = (h + f - 1) / f; for (int i = 0; i < ow * oh; i++) o[i] = -9; for (int y = 0; y < h; y++) { const float *a = s + (long)y * w; float *b = o + (long)(y / f) * ow; for (int x = 0; x < w; x++) { int j = x / f; if (a[x] > b[j]) b[j] = a[x]; } } }
/* colour in the middle of the strokes, summed per cell: r g b count */
X void tint(const u8 *p, const float *V, const float *K, int w, int h, int f, float *o) { int ow = (w + f - 1) / f, oh = (h + f - 1) / f; for (int i = 0; i < ow * oh * 4; i++) o[i] = 0; for (int y = 0; y < h; y++) { const float *v = V + (long)y * w, *k = K + (long)(y / f) * ow; const u8 *q = p + (long)y * w * 4; float *b = o + (long)(y / f) * ow * 4; for (int x = 0; x < w; x++) { int j = x / f; if (k[j] < .8f && v[x] < k[j] + (1 - k[j]) * .3f) { b[j * 4] += q[x * 4]; b[j * 4 + 1] += q[x * 4 + 1]; b[j * 4 + 2] += q[x * 4 + 2]; b[j * 4 + 3] += 1; } } } }
/* Cuts every stroke out with a clean edge */
X void cutout(const float *V, const float *lo, const float *hi, const float *dk, int mw, int mh, int kw, int kh, int w, int h, u8 *A) {
  uptr m = top; float *a = take(w * 4L), *b = take(w * 4L), *c = take(w * 4L);
  for (int y = 0; y < h; y++) { row(lo, mw, mh, 1, 0, y, w, h, a); row(hi, mw, mh, 1, 0, y, w, h, b); row(dk, kw, kh, 1, 0, y, w, h, c); const float *v = V + (long)y * w, *u = y ? v - w : v, *d = y < h - 1 ? v + w : v; u8 *o = A + (long)y * w; o[0] = o[w - 1] = 0;
    for (int x = 1; x < w - 1; x++) { float dep = 1 - c[x], base = 1 - dep * .5f, near = mx(0, mn(1, (b[x] - a[x] - .1f) * 12.5f)), t = base + (mn(base, (a[x] + b[x]) * .5f) - base) * near * .9f, dx = v[x + 1] - v[x - 1], dy = d[x] - u[x], e = mx(.003f, __builtin_sqrtf(dx * dx + dy * dy) * .5f), z = mx(0, mn(1, .5f + (t - v[x]) / (e * 1.6f))) * mx(0, mn(1, (dep - .16f) * 10)); o[x] = (int)(z * 255); } }
  top = m;
}
/* The redrawn strokes over the ordinary look, as far as they are sure */
X void merge(u8 *p, const u8 *A, const float *U, int mw, int mh, const float *col, int kw, int kh, int w, int h) {
  uptr m = top; float *q = take(w * 4L), *c[4]; for (int i = 0; i < 4; i++) c[i] = take(w * 4L);
  for (int y = 0; y < h; y++) { row(U, mw, mh, 1, 0, y, w, h, q); if (!(y & 1)) for (int i = 0; i < 4; i++) row(col, kw, kh, 4, i, y, w, h, c[i]); u8 *o = p + (long)y * w * 4; const u8 *a = A + (long)y * w;
    for (int x = 0; x < w; x++) { float s = mx(0, mn(1, q[x])), t = a[x] * (1 / 255.f), z = c[3][x], g = z > 1e-4f ? .82f / z : 0; s = z > 1e-4f || a[x] == 0 ? s : 0; float r1 = 255 * (1 - t) + c[0][x] * g * t, g1 = 255 * (1 - t) + c[1][x] * g * t, b1 = 255 * (1 - t) + c[2][x] * g * t; o[x * 4] = (int)(r1 * s + o[x * 4] * (1 - s) + .5f); o[x * 4 + 1] = (int)(g1 * s + o[x * 4 + 1] * (1 - s) + .5f); o[x * 4 + 2] = (int)(b1 * s + o[x * 4 + 2] * (1 - s) + .5f); } }
  top = m;
}
/* Flattens the sheet: M takes a place on the page to a place in the photo. Smooth (Catmull-Rom) sampling, all colours at once. */
X void warp(const u8 *s, int sw, int sh, u8 *d, int w, int h, const double *M) {
  for (int y = 0; y < h; y++) { u8 *o = d + (long)y * w * 4; double A = M[1] * y + M[2], B = M[4] * y + M[5], Q = M[7] * y + M[8];
    for (int x = 0; x < w; x++, o += 4) { float iz = (float)(1 / (M[6] * x + Q)), fx = (float)(M[0] * x + A) * iz, fy = (float)(M[3] * x + B) * iz; fx = mx(0, mn(sw - 1.001f, fx)); fy = mx(0, mn(sh - 1.001f, fy)); int X0 = (int)fx, Y0 = (int)fy; float t = fx - X0, u = fy - Y0;
      float a0 = ((-.5f * t + 1) * t - .5f) * t, a1 = (1.5f * t - 2.5f) * t * t + 1, a2 = ((-1.5f * t + 2) * t + .5f) * t, a3 = (.5f * t - .5f) * t * t, b[4] = { ((-.5f * u + 1) * u - .5f) * u, (1.5f * u - 2.5f) * u * u + 1, ((-1.5f * u + 2) * u + .5f) * u, (.5f * u - .5f) * u * u };
      v128_t acc = SPL(.5f), A0 = SPL(a0), A1 = SPL(a1), A2 = SPL(a2), A3 = SPL(a3); int in = X0 > 0 && X0 < sw - 3;
      for (int j = 0; j < 4; j++) { int yy = Y0 + j - 1; yy = yy < 0 ? 0 : yy >= sh ? sh - 1 : yy; const u8 *r = s + (long)yy * sw * 4; v128_t px; if (in) px = wasm_v128_load(r + (X0 - 1) * 4); else { u8 e[16]; for (int i = 0; i < 4; i++) { int xx = X0 + i - 1; xx = xx < 0 ? 0 : xx >= sw ? sw - 1 : xx; for (int c = 0; c < 4; c++) e[i * 4 + c] = r[xx * 4 + c]; } px = wasm_v128_load(e); }
        v128_t l = wasm_u16x8_extend_low_u8x16(px), g = wasm_u16x8_extend_high_u8x16(px), v = ADD(ADD(MUL(wasm_f32x4_convert_i32x4(wasm_u32x4_extend_low_u16x8(l)), A0), MUL(wasm_f32x4_convert_i32x4(wasm_u32x4_extend_high_u16x8(l)), A1)), ADD(MUL(wasm_f32x4_convert_i32x4(wasm_u32x4_extend_low_u16x8(g)), A2), MUL(wasm_f32x4_convert_i32x4(wasm_u32x4_extend_high_u16x8(g)), A3))); acc = ADD(acc, MUL(v, SPL(b[j]))); }
      v128_t n = wasm_i32x4_trunc_sat_f32x4(acc); n = wasm_i16x8_narrow_i32x4(n, n); n = wasm_u8x16_narrow_i16x8(n, n); wasm_v128_store32_lane(o, n, 0); } }
}
