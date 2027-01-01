const $ = i => document.getElementById(i), N = window.Native || null, esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7), clamp = (v, a, b) => Math.min(b, Math.max(a, v)), wait = ms => new Promise(r => setTimeout(r, ms));
const LOOKS = [['white', '美白'], ['hd', '高清字'], ['vivid', '鲜明'], ['ink', '黑白'], ['grey', '灰度'], ['plain', '原图']], FULL = [[0, 0], [1, 0], [1, 1], [0, 1]], BIG = 2500;
let db, docs = [], pages = {}, doc = null, last = 'white', size = 'a4';

/* ---- storage ---- */
const req = r => new Promise((a, b) => { r.onsuccess = () => a(r.result); r.onerror = () => b(r.error); });
const put = (s, k, v) => { const t = db.transaction(s, 'readwrite'); t.objectStore(s).put(v, k); return new Promise((a, b) => { t.oncomplete = a; t.onerror = t.onabort = () => b(t.error); }); };
const get = (s, k) => req(db.transaction(s).objectStore(s).get(k)), drop = (s, k) => req(db.transaction(s, 'readwrite').objectStore(s).delete(k)), all = s => req(db.transaction(s).objectStore(s).getAll()), keys = s => req(db.transaction(s).objectStore(s).getAllKeys());
const saveDoc = d => put('docs', d.id, d), savePage = p => { const { url, busy, wait: _, ed, ...o } = p; return put('pages', p.id, o); };

/* ---- the engine runs in its own thread ---- */
/* One engine watches the camera, another cleans pages, so shooting never waits for cleaning. */
const calls = {}; let seq = 0, warm = false;
function engine(live) { const w = new Worker('engine.js'); w.onmessage = e => { if (e.data.ready) { if (live) warm = true; return; } const c = calls[e.data.id]; if (!c) return; if (e.data.mid) { c.mid && c.mid(e.data.mid); return; } delete calls[e.data.id]; c.w.n--; e.data.err ? c[1](new Error(e.data.err)) : c[0](e.data.r); }; w.onerror = e => { console.error(e.message); toast('图像引擎没有启动，请重开 app。'); }; return w; }
const load = w => w.n || 0, LANES = (navigator.hardwareConcurrency || 1) >= 4 && (navigator.deviceMemory || 8) >= 4 ? 2 : 1; // away from the camera, its engine helps with the pages
const eye = engine(true), hand = engine(false);
const call = (cmd, { mid, ...a }) => new Promise((x, y) => {
  calls[++seq] = [x, y]; let w = hand; if (cmd === 'detect' || cmd === 'gauge' || cmd === 'sheets') w = eye; else if (LANES > 1 && scr !== 'cam') { const e = load(eye), h = load(hand); if (e < h || (e === h && a.key && eye.key === a.key && hand.key !== a.key)) w = eye; } // the engine that still has this photo open goes first
  if (a.key) w.key = a.key; w.n = load(w) + 1; const id = seq; calls[id].w = w; calls[id].mid = mid; w.postMessage({ id, cmd, ...a });
});

/* ---- motion: a finger moves things directly, a spring finishes the move with the speed the finger had ---- */
const calm = matchMedia('(prefers-reduced-motion: reduce)'), OUT = 'cubic-bezier(0.23, 1, 0.32, 1)', INOUT = 'cubic-bezier(0.77, 0, 0.175, 1)';
/* Critically damped by default. set(x) draws; returns stop(), so a new touch can catch it mid-way. v is in px per ms. */
function spring(from, to, v, set, done, time = .38, bounce = 0, eps = Math.abs(from - to) > 2 ? .4 : .002) {
  if (calm.matches) { set(to); done && done(); return () => { }; } const w = 2 * Math.PI / time, z = 1 - bounce; let x = from - to, sp = v * 1000, t = performance.now(), go = true;
  const tick = n => { if (!go) return; let dt = Math.min(.034, (n - t) / 1000); t = n; for (let k = 0; k < 4; k++) { const h = dt / 4; sp += (-w * w * x - 2 * z * w * sp) * h; x += sp * h; } if (Math.abs(x) < eps && Math.abs(sp) < eps * 30) { go = false; set(to); done && done(); return; } set(to + x); requestAnimationFrame(tick); }; requestAnimationFrame(tick); return () => { go = false; };
}
/* Speed of the last move only; a finger that rested before lifting has none. */
const pace = () => { let p = 0, t = 0, v = 0; return { on(x) { const n = performance.now(); if (t && x !== p) v = (x - p) / Math.max(n - t, 8); p = x; t = n; }, off() { return performance.now() - t < 50 ? v : 0; } }; };
const soft = (x, room = 260) => Math.sign(x) * room * (1 - 1 / (Math.abs(x) / room * .55 + 1)); // rising resistance past an edge
/* Carries a picture from one place to another, so it is clear where a page came from. */
async function fly(src, a, b, ms, ease = OUT) { if (calm.matches || !a || !b || !a.width || !b.width) return; const g = new Image(); g.src = src; g.alt = ''; g.className = 'fly'; g.style.cssText = `width:${b.width}px;height:${b.height}px`; await g.decode().catch(() => { }); document.body.append(g); await g.animate([{ transform: `translate(${a.left}px,${a.top}px) scale(${a.width / b.width},${a.height / b.height})` }, { transform: `translate(${b.left}px,${b.top}px)` }], { duration: ms, easing: ease, fill: 'both' }).finished; g.remove(); }

/* Rises from the bottom and leaves through the bottom, also when pushed down with a finger. */
let tt; function toast(m, act, fn) { const t = $('toast'); ($('xp').open ? $('xp') : $('tk').open ? $('tk') : document.body).append(t); t.innerHTML = `<span>${esc(m)}</span>`; if (act) { const b = document.createElement('button'); b.textContent = act; b.onclick = () => { hush(); fn(); }; t.append(b); } t.style.transform = ''; void t.offsetWidth; t.classList.add('on'); toastAt = Date.now(); clearTimeout(tt); tt = setTimeout(hush, act ? 5500 : 3200); }
function hush() { clearTimeout(tt); $('toast').classList.remove('on'); $('toast').style.transform = ''; }
{ let y0 = null, sp; const t = $('toast'); t.addEventListener('pointerdown', e => { if (y0 != null || e.target.tagName === 'BUTTON') return; y0 = e.clientY; sp = pace(); t.setPointerCapture(e.pointerId); t.classList.add('held'); }); t.addEventListener('pointermove', e => { if (y0 == null) return; const d = e.clientY - y0; sp.on(d); t.style.transform = `translateY(${d > 0 ? d : soft(d, 60)}px)`; }); const up = e => { if (y0 == null) return; const d = e.clientY - y0, v = sp.off(); y0 = null; t.classList.remove('held'); t.style.transform = ''; if (e.type !== 'pointercancel' && v > -.11 && (d > 28 || v > .3)) hush(); }; t.addEventListener('pointerup', up); t.addEventListener('pointercancel', up); }
let scr = 'home', toastAt = 0; function go(s) { if (Date.now() - toastAt > 400) hush(); document.body.dataset.scr = s; if (scr === 'cam' && s !== 'cam') stopCam(); scr = s; if (s !== 'home' && sel && !packing) sel = null; for (const x of ['home', 'doc', 'cam', 'ed', 'drv', 'files', 'tbox', 'view', 'mk', 'org', 'many', 'bin']) $(x).hidden = x !== s; $('nav').hidden = !['home', 'files', 'tbox'].includes(s); for (const b of $('nav').children) { const on = b.dataset.n === s; b.classList.toggle('on', on); on ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'); } if (N && N.awake) N.awake(s === 'cam'); if (N && N.dark) N.dark(s === 'cam' || s === 'ed' || s === 'mk'); }

/* ---- pages: photo in, clean page out ---- */
/* Pages waiting to be cleaned: one at a time while shooting, two otherwise, and never the same page twice at once. */
const jobs = [], busyIds = new Set(); let idlers = [];
function queue(fn, id = uid()) { jobs.push([fn, id]); pump(); }
function pump() {
  while (busyIds.size < (scr === 'cam' ? 1 : LANES)) { let i = jobs.findIndex(j => E && j[1] === E.id && !busyIds.has(j[1])); if (i < 0) i = jobs.findIndex(j => !busyIds.has(j[1])); if (i < 0) break; const [fn, id] = jobs.splice(i, 1)[0]; busyIds.add(id); (async () => { try { await fn(); } catch (e) { console.error(e); } busyIds.delete(id); pump(); })(); }
  if (!jobs.length && !busyIds.size) { for (const f of idlers) f(); idlers = []; }
}
const idle = () => new Promise(r => { idlers.push(r); pump(); });
function setUrl(p, b) { if (p.url) URL.revokeObjectURL(p.url); p.url = b ? URL.createObjectURL(b) : null; }
async function thumb(b) { const m = await createImageBitmap(b), s = 640 / Math.max(m.width, m.height), c = document.createElement('canvas'); c.width = Math.round(m.width * s); c.height = Math.round(m.height * s); const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(m, 0, 0, c.width, c.height); m.close(); return new Promise(r => c.toBlob(r, 'image/jpeg', .8)); }
async function build(p) { try { await make(p); } catch (e) { console.warn('page', e); if (!pages[p.id]) return; p.bad = true; p.done = false; await savePage(p); paint(p); } }
const keyOf = p => p.take || p.id;
async function make(p) {
  const t0 = performance.now(), raw = await get('raw', p.id); if (!raw || !pages[p.id]) return;
  const v = p.ver = (p.ver || 0) + 1, max = p.look === 'hd' ? 2800 : BIG; let more = null;
  const mid = m => { if (v !== p.ver || !pages[p.id]) return; const f = m.f; p.found = !!f && f.s >= .55; p.q = m.q; p.check = !p.found || f.s < .66; if (m.quick) { p.w = m.w; p.h = m.h; p.seen = Math.round(performance.now() - t0); setUrl(p, m.quick); paint(p); }
    if (f && f.more && !p.single) more = (async () => { const d = docs.find(x => x.id === p.doc), at = d ? d.pages.indexOf(p.id) : -1; if (at < 0) return; for (const [i, o] of f.more.entries()) await addPhoto(raw, d, at + 1 + i, { q: o.q, found: true, check: o.s < .66, look: p.look, light: p.light, contrast: p.contrast, size: p.size, px: p.px, dim: p.dim }); toast(`这张照片里有 ${f.more.length + 1} 张，已分成 ${f.more.length + 1} 页。`); if (doc === d && scr === 'doc' && !drag) grid(); })(); };
  const r = await call('whole', { mid, key: keyOf(p), hint: p.hint, thumb: 640, blob: raw, page: { q: p.q, turn: p.turn, look: p.look, light: p.light, contrast: p.contrast, size: p.size }, max }); if (more) await more; if (v !== p.ver || !pages[p.id]) return;
  const t = r.thumb || await thumb(r.blob); p.ms = Math.round(performance.now() - t0); await put('out', p.id, r.blob); await put('thumb', p.id, t); p.w = r.w; p.h = r.h; p.done = true; p.bad = false; setUrl(p, t); await savePage(p); paint(p); if (E === p && scr === 'ed' && tool !== 'crop' && !p.wait) { const u = URL.createObjectURL(r.blob), i = new Image(); i.src = u; await i.decode().catch(() => { }); if (E === p && scr === 'ed' && tool !== 'crop' && v === p.ver && !p.wait) { if (outUrl) URL.revokeObjectURL(outUrl); outUrl = u; $('eImg').src = u; } else URL.revokeObjectURL(u); }
}
const flag = (e, p) => { const t = p.bad ? '这张照片打不开' : p.dim ? '有点糊，建议重拍' : p.check ? '请核对纸边' : ''; let b = e.querySelector('.fl'); if (!t) return b && b.remove(); if (!b) { b = document.createElement('b'); b.className = 'fl'; e.append(b); } b.textContent = t; };
function paint(p) { if (scr === 'home' && p.url) { const d = docs.find(d => d.pages[0] === p.id), c = d && $('docs').querySelector(`[data-id="${d.id}"] .sh`); if (c) c.innerHTML = `<img src="${p.url}" alt="">`; } p.busy = !!p.wait; const e = document.querySelector(`.pg[data-id="${p.id}"]`); if (e) { e.classList.toggle('busy', p.busy); e.querySelector('.sh').innerHTML = p.url ? `<img src="${p.url}" alt="">` : ''; flag(e, p); } const c = document.querySelector(`#cPics img[data-id="${p.id}"]`); if (c && p.url) c.src = p.url; }
async function addPhoto(blob, d, at, more) {
  if (!blob || !blob.size) throw new Error('empty photo');
  const p = { id: uid(), doc: d.id, q: null, turn: 0, look: last, light: 0, contrast: 0, size, busy: true, ...more }; await put('raw', p.id, blob); pages[p.id] = p; await savePage(p); at == null ? d.pages.push(p.id) : d.pages.splice(at, 0, p.id); await saveDoc(d); queue(() => build(p), p.id); return p;
}
const stamp = () => { const d = new Date(), z = n => String(n).padStart(2, '0'); return `扫描 ${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}.${z(d.getMinutes())}`; };
async function newDoc() { const d = { id: uid(), name: stamp(), at: Date.now(), pages: [] }; docs.push(d); await saveDoc(d); return d; }
/* Deleted scans stay in the recycle bin for 30 days. */
let tossed = [];
async function tossDocs(L) { for (const d of L) { d.gone = Date.now(); tossed.push(d); await saveDoc(d); } }
async function untoss(L) { tossed = tossed.filter(d => !L.includes(d)); for (const d of L) { delete d.gone; docs.push(d); await saveDoc(d); } if (scr === 'home') home(); }
async function killDoc(d) { tossed = tossed.filter(x => x !== d); await drop('docs', d.id); for (const p of d.pages) await killPage(p); }
async function killPage(id) { delete pages[id]; for (const s of ['pages', 'raw', 'out', 'thumb']) await drop(s, id); }

/* ---- home ---- */
function when(t) { const d = new Date(t), n = new Date(), k = Math.round((new Date(n.getFullYear(), n.getMonth(), n.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5); return k <= 0 ? '今天' : k === 1 ? '昨天' : k < 7 ? `${k} 天前` : `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`; }
function home() {
  go('home'); doc = null; const l = [...docs].sort((a, b) => b.at - a.at);
  $('docs').innerHTML = l.length ? l.map(d => { const n = d.pages.length, p = pages[d.pages[0]]; return `<button class="d" data-id="${d.id}"><span class="stk s${Math.min(3, n)}"><span class="sh">${p && p.url ? `<img src="${p.url}" alt="">` : ''}</span></span><b>${esc(d.name)}</b><small>${n} 页，${when(d.at)}</small></button>`; }).join('') : '<div class="empty"><i></i><p>把纸放平，按「扫描」。<br>翻一页，它就自动拍一页。</p></div>';
  if (sel) for (const k of [...sel]) if (!docs.some(d => d.id === k)) sel.delete(k); if (sel && !sel.size && !packing) sel = null; paintSel(); if (N) setTimeout(paintDrv);
}
/* ---- choosing documents: hold one, tap more, then share or delete them together ---- */
let sel = null, holdT = 0, heldAt = null, justHeld = false, packing = false;
function paintSel() { const n = sel ? sel.size : 0; $('home').classList.toggle('sel', !!sel); $('hBar').hidden = !sel; $('hAct').hidden = !sel; $('hNo').textContent = `已选 ${n} 份`; $('hAll').textContent = n === docs.length ? '全不选' : '全选'; $('hShare').disabled = $('hDel').disabled = !n; for (const e of $('docs').querySelectorAll('.d')) { const on = !!sel && sel.has(e.dataset.id); e.classList.toggle('on', on); if (sel) e.setAttribute('aria-pressed', on); else e.removeAttribute('aria-pressed'); } }
function choose(on) { if (packing) return; sel = on; paintSel(); }
const dropHold = () => { clearTimeout(holdT); heldAt = null; };
$('docs').addEventListener('pointerdown', e => { justHeld = false; dropHold(); const b = e.target.closest('.d'); if (!b || !e.isPrimary || e.button || sel) return; heldAt = [e.clientX, e.clientY]; holdT = setTimeout(() => { heldAt = null; justHeld = true; choose(new Set([b.dataset.id])); if (navigator.vibrate) navigator.vibrate(12); }, 420); });
$('docs').addEventListener('pointermove', e => { if (heldAt && Math.hypot(e.clientX - heldAt[0], e.clientY - heldAt[1]) > 10) dropHold(); });
for (const k of ['pointerup', 'pointercancel']) addEventListener(k, dropHold);
$('docs').addEventListener('scroll', dropHold, { passive: true }); $('docs').addEventListener('contextmenu', e => e.preventDefault());
$('hX').onclick = () => { if (packing) packing = 'stop'; else choose(null); };
$('hAll').onclick = () => choose(new Set(sel.size === docs.length ? [] : docs.map(d => d.id)));
$('hDel').onclick = async () => {
  if (packing || !sel.size) return; const L = docs.filter(d => sel.has(d.id)); docs = docs.filter(d => !sel.has(d.id)); sel = null; home(); await tossDocs(L);
  toast(L.length > 1 ? `${L.length} 份已放进回收站` : '已放进回收站', '撤销', () => untoss(L));
};
$('hShare').onclick = async () => {
  if (packing || saving || !sel.size) return; packing = true; const L = docs.filter(d => sel.has(d.id)).sort((a, b) => b.at - a.at), used = new Set(), stop = () => packing === 'stop', say = t => $('hNo').textContent = t; $('hShare').disabled = $('hDel').disabled = $('hAll').disabled = true; let ok = false; if (N) N.reset();
  try {
    for (const [i, d] of L.entries()) { const n = L.length > 1 ? `第 ${i + 1} 份，共 ${L.length} 份` : '正在做成 PDF…'; say(n); const G = await collect(d, (f, t) => say(t && L.length < 2 ? t : n), stop); if (!G) return; const base = safeName(d.name); let name = base; for (let k = 2; used.has(name.toLowerCase()); k++) name = `${base} (${k})`; used.add(name.toLowerCase()); const f = pdf(G); if (N) { await send(f, name + '.pdf'); const e = N.keep(); if (e) throw new Error(e); } else (window.sentFiles = window.sentFiles || []).push([name + '.pdf', f]); if (stop()) return; }
    ok = true; if (N) N.share();
  } catch (e) { console.error(e); toast('PDF 做不出来，请检查手机空间再试。'); } finally { packing = false; $('hAll').disabled = false; if (ok) sel = null; paintSel(); }
};
$('docs').onclick = e => { const b = e.target.closest('.d'); if (justHeld) { justHeld = false; return; } if (b && sel) { if (packing) return; sel.has(b.dataset.id) ? sel.delete(b.dataset.id) : sel.add(b.dataset.id); return sel.size ? paintSel() : choose(null); } if (b) openDoc(docs.find(d => d.id === b.dataset.id)); };
$('hScan').onclick = () => openCam(null); let into = null, swapIn = null; $('hImp').onclick = () => { into = null; $('fGal').click(); }; $('dImp').onclick = () => { into = doc; $('fGal').click(); };
async function bring(files) { if (!files.length) return; const d = into || await newDoc(); for (const f of files) { try { await addPhoto(new Blob([await f.arrayBuffer()], { type: f.type || 'image/jpeg' }), d); } catch (e) { console.error(e); toast('有照片存不进来，请检查手机空间。'); } } openDoc(d); }
for (const k of ['fGal', 'fCam']) $(k).onchange = e => { const f = [...e.target.files]; e.target.value = ''; const p = k === 'fCam' && f.length ? swapIn : null; swapIn = null; if (p) return replaceRaw(p, f[0], {}).then(() => openDoc(into)).catch(e => { console.error(e); toast('这张没存好，请检查手机空间。'); }); bring(f); };
async function replaceRaw(p, b, more) { if (!b || !b.size) throw new Error('empty photo'); Object.assign(p, { take: uid(), q: null, hint: null, dim: false, check: false, bad: false, px: null, single: true, busy: true, done: false, turn: 0 }, more); await put('raw', p.id, b); await savePage(p); queue(() => build(p), p.id); }

/* ---- document: pages in order, hold and drag to move ---- */
function openDoc(d) { doc = d; go('doc'); $('dName').value = d.name; grid(); }
function grid() { $('dHint').textContent = doc.pages.length > 1 ? '按住一页拖动，可以换次序。点一页来编辑。' : '点一页来编辑。'; $('dPdf').disabled = !doc.pages.length; $('grid').innerHTML = doc.pages.map((id, i) => { const p = pages[id]; return `<button class="pg ${p.bad || p.done && !p.busy ? '' : 'busy'}" data-id="${id}" aria-label="第 ${i + 1} 页"><div class="sh">${p.url ? `<img src="${p.url}" alt="">` : ''}</div><span>${i + 1}</span></button>`; }).join(''); for (const e of $('grid').children) flag(e, pages[e.dataset.id]); }
$('dBack').onclick = home; $('dMore').onclick = () => openCam(doc);
$('dName').oninput = () => { const v = $('dName').value.trim(); if (doc && v) { doc.name = v; saveDoc(doc); } }; $('dName').onchange = async () => { if (!doc) return; doc.name = $('dName').value.trim() || stamp(); $('dName').value = doc.name; await saveDoc(doc); };
$('dDel').onclick = async () => { const d = doc; docs = docs.filter(x => x !== d); home(); await tossDocs([d]); toast('已放进回收站', '撤销', () => untoss([d])); };
let drag = null, held = 0, moved = false;
$('grid').addEventListener('pointerdown', e => { const t = e.target.closest('.pg'); if (!t || e.button || drag) return; moved = false; const x = e.clientX, y = e.clientY; clearTimeout(held); held = setTimeout(() => lift(t, x, y), 400); drag = { x, y, t, on: false, id: e.pointerId }; });
function lift(t, x, y) { if (!drag) return; const r = t.querySelector('.sh').getBoundingClientRect(), g = document.createElement('div'); g.id = 'ghost'; g.style.cssText = `width:${r.width}px;height:${r.height}px;transform:translate(${r.left}px,${r.top}px)`; g.innerHTML = `<div>${t.querySelector('.sh').innerHTML}</div>`; document.body.append(g); void g.offsetWidth; g.classList.add('up'); t.classList.add('hole'); drag = { ...drag, t, g, on: true, dx: x - r.left, dy: y - r.top, x, y }; moved = true; if (navigator.vibrate) navigator.vibrate(12); requestAnimationFrame(crawl); }
function crawl() { if (!drag || !drag.on) return; const G = $('grid'), r = G.getBoundingClientRect(), d = drag.y < r.top + 70 ? -9 : drag.y > r.bottom - 150 ? 9 : 0; if (d) { G.scrollTop += d; place(); } requestAnimationFrame(crawl); }
function place() {
  drag.g.style.transform = `translate(${drag.x - drag.dx}px,${drag.y - drag.dy}px)`; const L = [...$('grid').children], o = L.find(q => { if (q === drag.t || q.mv) return false; const r = q.getBoundingClientRect(); return drag.x > r.left && drag.x < r.right && drag.y > r.top && drag.y < r.bottom; }); if (!o) return;
  const was = L.map(q => [q, q.getBoundingClientRect()]); L.indexOf(o) > L.indexOf(drag.t) ? o.after(drag.t) : o.before(drag.t); for (const [q, a] of was) { const b = q.getBoundingClientRect(); if (q !== drag.t && !calm.matches && (a.left !== b.left || a.top !== b.top)) { q.mv = true; q.animate([{ transform: `translate(${a.left - b.left}px,${a.top - b.top}px)` }, { transform: 'none' }], { duration: 220, easing: INOUT }).finished.finally(() => q.mv = false); } }
}
addEventListener('pointermove', e => { if (!drag || e.pointerId !== drag.id) return; if (!drag.on) { if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 9) { clearTimeout(held); drag = null; moved = true; } return; } drag.x = e.clientX; drag.y = e.clientY; place(); });
$('grid').addEventListener('touchmove', e => { if (drag && drag.on) e.preventDefault(); }, { passive: false }); $('grid').addEventListener('contextmenu', e => e.preventDefault());
async function let_go(e) { if (e && drag && e.pointerId !== drag.id) return; if (e && e.type === 'pointercancel' && drag && drag.on) for (const id of doc.pages) { const k = $('grid').querySelector(`[data-id="${id}"]`); if (k) $('grid').append(k); } clearTimeout(held); const d = drag; drag = null; if (!d || !d.on) return; const a = [d.x - d.dx, d.y - d.dy], q = d.t.querySelector('.sh').getBoundingClientRect(); d.g.classList.remove('up'); spring(1, 0, 0, k => d.g.style.transform = `translate(${q.left + (a[0] - q.left) * k}px,${q.top + (a[1] - q.top) * k}px)`, () => { d.g.remove(); d.t.classList.remove('hole'); }, .3); doc.pages = [...$('grid').children].map(q => q.dataset.id); [...$('grid').children].forEach((q, i) => { q.querySelector('span').textContent = i + 1; q.setAttribute('aria-label', `第 ${i + 1} 页`); }); await saveDoc(doc); }
addEventListener('pointerup', let_go); addEventListener('pointercancel', e => { if (drag && drag.on) let_go(e); else { clearTimeout(held); drag = null; } });
$('grid').onclick = e => { if (moved) { moved = false; return; } const t = e.target.closest('.pg'); if (!t) return; const p = pages[t.dataset.id]; if (p.bad) return toast('这张照片打不开。', '删除', async () => { doc.pages = doc.pages.filter(i => i !== p.id); await saveDoc(doc); await killPage(p.id); if (scr === 'doc') grid(); }); p.done ? edit(p) : toast('这页还在处理，等一下。'); };

/* ---- camera: finds the sheet live, shoots by itself, then waits for the next page ---- */
let stream = null, cap = null, live = false, auto = true, shots = [], swap = null, taking = false, quad = null, steady = 0, fresh = true, lostN = 0, mark = null, target = null, turn = 0, moved2 = false, prev = null, before = null;
const small = document.createElement('canvas'), sx = small.getContext('2d', { willReadFrequently: true });
const say = t => { if ($('cSay').textContent !== t) $('cSay').textContent = t; };
async function openCam(d, replace, keep) {
  stopCam(); const mine = ++turn;   target = d; swap = replace || null; shots = []; $('cPics').innerHTML = ''; $('cN').textContent = ''; $('cErr').hidden = true; quad = null; steady = 0; fresh = true; if (!keep) mark = null; moved2 = true; prev = null; lostN = 0; many = null; manyN = 0; go('cam'); $('ovP').setAttribute('class', ''); say(warm ? '把纸放进画面' : '正在准备…'); $('cDone').textContent = '完成';
  try {
    const best = 'ImageCapture' in window, got = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: best ? 1920 : 3840 }, height: { ideal: best ? 1080 : 2160 } } }); if (scr !== 'cam' || mine !== turn || document.hidden) { got.getTracks().forEach(t => t.stop()); return; } stream = got;
    const t = stream.getVideoTracks()[0]; $('vid').srcObject = stream; await $('vid').play(); cap = best ? new ImageCapture(t) : null; shotSize = null; if (cap && cap.getPhotoCapabilities) cap.getPhotoCapabilities().then(o => { const W = o.imageWidth, H = o.imageHeight; if (!W || !H || !W.max || !H.max) return; const f = Math.min(1, 4640 / Math.max(W.max, H.max)); shotSize = { imageWidth: Math.round(W.max * f), imageHeight: Math.round(H.max * f) }; }).catch(() => { }); const c = t.getCapabilities ? t.getCapabilities() : {}; $('cTor').style.visibility = c.torch ? '' : 'hidden'; $('cTor').setAttribute('aria-pressed', false);
    if (c.focusMode && c.focusMode.includes('continuous')) t.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => { }); live = true; look(mine);
  } catch (e) { console.warn(e); if (mine !== turn) return; stopCam(); $('cErr').hidden = false; const no = e.name === 'NotAllowedError'; $('cFile').textContent = no ? '打开手机设置' : '用手机相机拍'; $('cFile').dataset.no = no ? 1 : ''; $('cErr').querySelector('p').textContent = no ? '还没有相机权限。请在手机设置里允许 Vellum 使用相机，再试一次。' : '相机打不开，可能正被别的 app 使用。'; }
}
function stopCam() { live = false; turn++; if (stream) stream.getTracks().forEach(t => t.stop()); stream = cap = null; $('vid').srcObject = null; }
/* A tiny flattened print of the sheet: tells the same page from a new one */
function print(px, w, h, q) { const a = [], n = 30, m = 42; for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) { const u = (i + .5) / n, v = (j + .5) / m; let s = 0; for (const [e, f] of [[-.3, -.3], [.3, -.3], [-.3, .3], [.3, .3]]) { const U = u + e / n, V = v + f / m, x = (q[0][0] * (1 - U) + q[1][0] * U) * (1 - V) + (q[3][0] * (1 - U) + q[2][0] * U) * V, y = (q[0][1] * (1 - U) + q[1][1] * U) * (1 - V) + (q[3][1] * (1 - U) + q[2][1] * U) * V, o = (clamp(y * h | 0, 0, h - 1) * w + clamp(x * w | 0, 0, w - 1)) * 4; s += px[o] + px[o + 1] + px[o + 2]; } a.push(s); } const r = a.map((v, k) => { const i = k % n, j = (k / n) | 0; let s = 0, c = 0; for (let y = Math.max(0, j - 3); y <= Math.min(m - 1, j + 3); y++) for (let x = Math.max(0, i - 3); x <= Math.min(n - 1, i + 3); x++) { s += a[y * n + x]; c++; } return v / (s / c + 1) - 1; }); const g = Math.sqrt(r.reduce((s, v) => s + v * v, 0)) || 1; return { v: r.map(x => x / g), g }; }
const alike = (a, b) => { let best = -1; const n = 30, m = 42; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { let s = 0; for (let j = 1; j < m - 1; j++) for (let i = 1; i < n - 1; i++) s += a.v[j * n + i] * b.v[(j + dy) * n + i + dx]; best = Math.max(best, s); } return best; };
/* A sharper print, one point per millimetre of an A4 page, from a larger picture. Two forms filled in differently, or two invoices in a row, differ only here. */
const FW = 210, FH = 297, fc = document.createElement('canvas'), fx = fc.getContext('2d', { willReadFrequently: true });
function fine(src, W, H, q) {
  const s = Math.min(1, 960 / Math.max(W, H)), w = Math.round(W * s), h = Math.round(H * s); if (fc.width !== w || fc.height !== h) { fc.width = w; fc.height = h; } fx.drawImage(src, 0, 0, w, h); const px = fx.getImageData(0, 0, w, h).data, L = new Uint8Array(w * h); for (let i = 0; i < L.length; i++) L[i] = (px[i * 4] + px[i * 4 + 1] * 2 + px[i * 4 + 2]) >> 2;
  const [a, b, c, d] = q.map(o => [o[0] * w, o[1] * h]), sx = a[0] - b[0] + c[0] - d[0], sy = a[1] - b[1] + c[1] - d[1], x1 = b[0] - c[0], x2 = d[0] - c[0], y1 = b[1] - c[1], y2 = d[1] - c[1], D = x1 * y2 - x2 * y1, g = (sx * y2 - x2 * sy) / D, k = (x1 * sy - sx * y1) / D; // unit square to the sheet
  const A = b[0] - a[0] + g * b[0], B = d[0] - a[0] + k * d[0], C1 = b[1] - a[1] + g * b[1], C2 = d[1] - a[1] + k * d[1], out = new Float32Array(FW * FH);
  for (let j = 0; j < FH; j++) for (let i = 0; i < FW; i++) { let t = 0; for (let e = 0; e < 4; e++) { const u = (i + .25 + (e & 1) * .5) / FW, v = (j + .25 + (e >> 1) * .5) / FH, z = g * u + k * v + 1, X = clamp((A * u + B * v + a[0]) / z - .5, 0, w - 1.01), Y = clamp((C1 * u + C2 * v + a[1]) / z - .5, 0, h - 1.01), xi = X | 0, yi = Y | 0, m = X - xi, n = Y - yi, o = yi * w + xi; t += (L[o] * (1 - m) + L[o + 1] * m) * (1 - n) + (L[o + w] * (1 - m) + L[o + w + 1] * m) * n; } out[j * FW + i] = t / 4; } return tidy(out);
}
/* Softens a little and divides by the paper around each point, so light and shadow drop out: 0 is paper, below 0 is ink. */
function tidy(p) {
  const t = new Float32Array(p.length), I = new Float64Array((FW + 1) * (FH + 1)); for (let y = 0; y < FH; y++) for (let x = 0; x < FW; x++) { const o = y * FW + x; t[o] = .24 * (p[x ? o - 1 : o] + p[x < FW - 1 ? o + 1 : o]) + .52 * p[o]; }
  for (let y = 0; y < FH; y++) for (let x = 0; x < FW; x++) { const o = y * FW + x; p[o] = .24 * (t[y ? o - FW : o] + t[y < FH - 1 ? o + FW : o]) + .52 * t[o]; } for (let y = 0; y < FH; y++) { let r = 0; for (let x = 0; x < FW; x++) { r += p[y * FW + x]; I[(y + 1) * (FW + 1) + x + 1] = I[y * (FW + 1) + x + 1] + r; } }
  for (let y = 0; y < FH; y++) for (let x = 0; x < FW; x++) { const x0 = Math.max(0, x - 15), x1 = Math.min(FW, x + 16), y0 = Math.max(0, y - 15), y1 = Math.min(FH, y + 16); t[y * FW + x] = p[y * FW + x] / ((I[y1 * (FW + 1) + x1] - I[y0 * (FW + 1) + x1] - I[y1 * (FW + 1) + x0] + I[y0 * (FW + 1) + x0]) / ((x1 - x0) * (y1 - y0)) + 8) - 1; } return t;
}
/* Compares two sharp prints block by block; each block may shift by 3 mm. n: blocks with something on them, c: how much of that is different, in parts per thousand */
function compare(a, b) {
  const S = 15, R = 3, D = new Float32Array(S * S); let n = 0, c = 0;
  const flat = (p, x, y) => { let s = 0, q = 0; for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) { const v = p[(y + j) * FW + x + i]; s += v; q += v * v; } return q / (S * S) - (s / (S * S)) ** 2 < .0004; };
  for (let y = 8; y + S + R <= FH - 5; y += S) for (let x = 8; x + S + R <= FW - 5; x += S) {
    if (flat(a, x, y) && flat(b, x, y)) continue; n++; let best = 1e9, bo = 0;
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) { let s = 0; for (let j = 0; j < S && s < best; j++) { let o = (y + j) * FW + x, r = o + dy * FW + dx; for (let i = 0; i < S; i++, o++, r++) { const d = a[o] - b[r]; s += d * d; } } if (s < best) { best = s; bo = dy * FW + dx; } }
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) { const o = (y + j) * FW + x + i; D[j * S + i] = Math.abs(a[o] - b[o + bo]); }
    for (let j = 2; j < S - 2; j++) for (let i = 2; i < S - 2; i++) { let s = 0; for (let v = -2; v <= 2; v++) for (let u = -2; u <= 2; u++) s += D[(j + v) * S + i + u]; if (s > 2) c++; }
  } return { n, c: c / Math.max(1, n * 121) * 1000 };
}
const area4 = q => Math.abs(q.reduce((s, a, i) => { const b = q[(i + 1) % 4]; return s + a[0] * b[1] - b[0] * a[1]; }, 0)) / 2;
const still = (r, far) => r.n < 4 || r.c < (far ? 7 : 1.2);
let handT = 0, doubt = 0;
/* Skin-coloured area that comes in over the edge of the sheet, measured against the colour of the paper itself */
function hand4(px, w, h, q) {
  const n = 30, m = 42, V = [[], [], []]; for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) { const u = (i + .5) / n, v = (j + .5) / m, x = (q[0][0] * (1 - u) + q[1][0] * u) * (1 - v) + (q[3][0] * (1 - u) + q[2][0] * u) * v, y = (q[0][1] * (1 - u) + q[1][1] * u) * (1 - v) + (q[3][1] * (1 - u) + q[2][1] * u) * v, o = (clamp(y * h | 0, 0, h - 1) * w + clamp(x * w | 0, 0, w - 1)) * 4; for (let k = 0; k < 3; k++) V[k].push(px[o + k]); }
  const top = V.map(a => [...a].sort((x, y) => x - y)[a.length * .8 | 0] || 1), on = V[0].map((_, k) => { const [r, g, b] = V.map((a, c) => a[k] / top[c]); return r > b * 1.25 && r > g * 1.08 && r < .97 && r > .15; });
  const go = [], seen = new Uint8Array(n * m); let c = 0; for (let k = 0; k < n * m; k++) { const i = k % n, j = k / n | 0; if ((!i || !j || i === n - 1 || j === m - 1) && on[k]) { go.push(k); seen[k] = 1; } } while (go.length) { const k = go.pop(), i = k % n; c++; for (const o of [i && k - 1, i < n - 1 && k + 1, k - n, k + n]) if (o >= 0 && o < n * m && o !== false && !seen[o] && on[o]) { seen[o] = 1; go.push(o); } }
  return c > n * m * .012 && c < n * m * .55;
}
async function look(mine) {
  const v = $('vid'); let lastT = 0;
  while (live && mine === turn) {
    await wait(Math.max(16, 110 - (performance.now() - lastT))); lastT = performance.now(); if (!live || mine !== turn) break; if (!v.videoWidth || taking || ending) continue; if (!warm) { say('正在准备…'); continue; }
    const s = 480 / Math.max(v.videoWidth, v.videoHeight), w = Math.round(v.videoWidth * s), h = Math.round(v.videoHeight * s); if (small.width !== w || small.height !== h) { small.width = w; small.height = h; $('ov').setAttribute('viewBox', `0 0 ${v.videoWidth} ${v.videoHeight}`); } sx.drawImage(v, 0, 0, w, h);
    const d = sx.getImageData(0, 0, w, h).data; let r = null; try { r = await call('detect', { data: d, w, h }); } catch (e) { console.warn(e); } if (!live || taking || mine !== turn) continue;
    const good = r && r.s > .66; if (!good) {
      lostN++; steady = 0;
      /* No clear outline: held by fingers, or several receipts side by side. Look for print instead, on a larger picture. */
      if (lostN > 3 && performance.now() - manyT > 500) { const z = Math.min(1, 1000 / Math.max(v.videoWidth, v.videoHeight)), W = Math.round(v.videoWidth * z), H = Math.round(v.videoHeight * z); wideC.width = W; wideC.height = H; const g = wideC.getContext('2d', { willReadFrequently: true }); g.drawImage(v, 0, 0, W, H); let L = []; try { L = await call('sheets', { data: g.getImageData(0, 0, W, H).data, w: W, h: H }); } catch (e) { console.warn(e); } manyT = performance.now(); if (!live || taking || mine !== turn) continue;
        const held = many && L.length === many.length && L.every((o, i) => o.q.every((c, k) => Math.hypot(c[0] - many[i].q[k][0], c[1] - many[i].q[k][1]) < .03)); many = L.length ? L : null; if (!many) { manyN = 0; } else { manyN = held ? manyN + 1 : 0; const sig = print(d, w, h, L[0].q); sig.many = true; sig.fs = L.map(o => fine(v, v.videoWidth, v.videoHeight, o.q)); sig.f = sig.fs[0]; const lock = !!mark && anySame(mark.fs || (mark.f ? [mark.f] : []), sig.fs); mark4(L.map(o => o.q), v, lock ? 'on lock' : 'on'); say(lock ? '拍好了，换下一页' : !auto ? '按快门拍' : L.length > 1 ? `找到 ${L.length} 张，拿稳…` : '找到了，拿稳…'); if (auto && !lock) { ring((manyN + 1) / 2); if (manyN >= 1) { manyN = 0; quad = null; await shoot(sig); } } else ring(0); } }
      if (lostN > 2 && !many) { quad = null; fresh = true; $('ovP').setAttribute('class', ''); say('把纸放进画面'); ring(0); } continue; } many = null; manyN = 0;
    lostN = 0; const jump = quad ? Math.max(...r.q.map((o, i) => Math.hypot(o[0] - quad[i][0], o[1] - quad[i][1]))) : 1; steady = jump < .014 ? steady + 1 : 0; if (jump > .09) fresh = true; const e = jump > .06 ? 1 : .5; quad = quad ? r.q.map((o, i) => [quad[i][0] + (o[0] - quad[i][0]) * e, quad[i][1] + (o[1] - quad[i][1]) * e]) : r.q;
    mark4([quad], v, $('ovP').getAttribute('class') || ''); const now = print(d, w, h, r.q);
    /* Something moved over the sheet, or the sheet itself changed: only then can this be a new page. */
    const calmNow = prev && (alike(now, prev) > .52 || now.g < .5 && prev.g < .5); prev = now; if (!calmNow) { moved2 = true; steady = 0; } if (fresh) moved2 = true; const lock = mark && !moved2;
    $('ovP').setAttribute('class', lock ? 'on lock' : 'on'); if (!auto) { say(lock ? '拍好了，换下一页' : '按快门拍'); ring(0); continue; }
    if (lock) { say('拍好了，换下一页'); ring(0); /* same page, phone moved: keep the sharp print up to date */ if (steady > 3) { steady = 0; if (mark.f && mark.at && Math.abs(area4(r.q) / mark.at - 1) > .06) { mark.f = fine(v, v.videoWidth, v.videoHeight, r.q); mark.at = area4(r.q); } } continue; }
    /* Two corners on the same border of the picture: part of the sheet is outside. */
    const out = r.q.some((o, i) => { const n = r.q[(i + 1) % 4]; return [0, 1].some(k => Math.max(o[k], n[k]) < .008 || Math.min(o[k], n[k]) > .992); }); if (out) { say('纸没有全部进画面，拿远一点'); ring(0); steady = 0; continue; }
    /* A hand on the paper: wait for it to go, but not for ever, because a printed picture can look like skin too. */
    if (hand4(d, w, h, r.q)) { handT = handT || performance.now(); if (performance.now() - handT < 1800) { say('手移开就拍'); ring(0); steady = Math.min(steady, 1); continue; } } else handT = 0;
    const need = 3; say(steady ? '拿稳…' : '找到了'); ring(steady / need); if (steady < need) continue;
    now.f = fine(v, v.videoWidth, v.videoHeight, r.q); now.at = area4(r.q); if (mark && mark.f) { let c = compare(mark.f, now.f); const far = Math.abs(now.at / mark.at - 1) > .15; if (!still(c, far) && mark.f2) { const e = compare(mark.f2, now.f); if (e.c < c.c) c = e; } if (c.n >= 4 && !still(c, far) && c.c < 15 && ++doubt < 3) continue; doubt = 0; if (c.n < 4 ? !fresh : still(c, far)) { moved2 = fresh = false; steady = 0; continue; } } await shoot(now);
  }
}
/* Draws the found sheets: outline of the first, outlines of the others, and a tick in every corner */
function mark4(L, v, cls) { const P = L.map(q => q.map(o => [o[0] * v.videoWidth, o[1] * v.videoHeight])), s = p => p.map(o => o.map(Math.round).join()).join(' '); $('ovP').setAttribute('points', s(P[0])); $('ovP').setAttribute('class', cls); $('ovM').innerHTML = P.slice(1).map(p => `<polygon points="${s(p)}"/>`).join(''); $('ovC').setAttribute('d', P.map(p => p.map((o, i) => { const a = p[(i + 3) % 4], b = p[(i + 1) % 4], t = z => o.map((c, k) => Math.round(c + (z[k] - c) * .09)).join(' '); return `M${t(a)}L${o.map(Math.round).join(' ')}L${t(b)}`; }).join('')).join('')); }
/* For sheets found by their print: the corners are read a little differently each time, so blocks are matched by pattern and may shift more. Gives the share that does not match. */
function unlike(a, b) {
  const S = 15, R = 5, N = S * S; let n = 0, c = 0; const dev = (p, x, y) => { let s = 0, q = 0; for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) { const v = p[(y + j) * FW + x + i]; s += v; q += v * v; } return [s / N, Math.sqrt(Math.max(0, q / N - (s / N) ** 2))]; };
  for (let y = 8; y + S + R <= FH - 5; y += S) for (let x = 8; x + S + R <= FW - 5; x += S) { const [m, d] = dev(a, x, y), [, d2] = dev(b, x, y), ka = d > .035, kb = d2 > .035; if (!ka && !kb) continue; n++; if (ka !== kb && Math.max(d, d2) > .06) { c++; continue; }
    let best = -1; for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) { let s = 0, t = 0, q = 0; for (let j = 0; j < S; j++) { let o = (y + j) * FW + x, r = o + dy * FW + dx; for (let i = 0; i < S; i++, o++, r++) { const v = b[r]; s += a[o] * v; t += v; q += v * v; } } const z = (s / N - m * t / N) / (d * Math.sqrt(Math.max(1e-9, q / N - (t / N) ** 2)) + 1e-9); if (z > best) best = z; } if (best < .6) c++; } return n > 3 ? c / n : 1;
}
const anySame = (A, B) => A.some(a => B.some(b => unlike(a, b) < .42)); // one sheet that matches is enough
let many = null, manyN = 0, manyT = 0; const wideC = document.createElement('canvas');
const ring = f => $('ring').style.strokeDashoffset = 239 * (1 - clamp(f, 0, 1));
async function frame() { const v = $('vid'), c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight; c.getContext('2d').drawImage(v, 0, 0); return new Promise(r => c.toBlob(r, 'image/jpeg', .93)); }
async function sound(b, sig) { try { const m = await createImageBitmap(b, { imageOrientation: 'from-image' }), s = (sig.many ? 1000 : 480) / Math.max(m.width, m.height), c = document.createElement('canvas'); c.width = Math.round(m.width * s); c.height = Math.round(m.height * s); const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(m, 0, 0, c.width, c.height); const r0 = await call(sig.many ? 'sheets' : 'detect', { data: x.getImageData(0, 0, c.width, c.height).data, w: c.width, h: c.height }), r = sig.many ? r0[0] : r0; if (!r || !sig.many && r.s < .6) { m.close(); return false; } if (sig.many) { const g = r0.map(o => fine(m, m.width, m.height, o.q)); m.close(); return anySame(sig.fs, g); } const f = fine(m, m.width, m.height, r.q); m.close(); const k = compare(sig.f, f); sig.f2 = f; return k.n < 4 || k.c < 25; } catch (e) { console.warn(e); return true; } }
let shotSize = null, wide = false;
/* The largest photo the camera gives. Falls back to its own choice, then to a frame of the video. */
async function snapOne() {
  let b = null; for (const o of cap && cap.takePhoto ? shotSize ? [shotSize, undefined] : [undefined] : []) { try { b = await Promise.race([cap.takePhoto(o), wait(5000).then(() => null)]); if (b && b.size) break; b = null; } catch (e) { console.warn(e); if (o) shotSize = null; else cap = null; } if (!live) break; }
  const v = $('vid'), t = stream && stream.getVideoTracks()[0]; let W = 0, H = 0; if (b) { const m = await createImageBitmap(b, { imageOrientation: 'from-image' }).catch(() => null); if (m) { W = m.width; H = m.height; m.close(); } else b = null; }
  if ((!b || Math.max(W, H) < Math.max(v.videoWidth, v.videoHeight)) && v.videoWidth) { b = await frame(); W = v.videoWidth; H = v.videoHeight; }
  if (Math.max(W, H) < 2600 && !wide && t) { wide = true; t.applyConstraints({ width: { ideal: 3840 }, height: { ideal: 2160 } }).catch(() => { }); } // small photos: ask for a sharper video for the next one
  return { b, W, H };
}
/* Corners seen in the video, moved to the photo: both are cut from the middle of the same picture. */
const onPhoto = (q, W, H) => { const v = $('vid'), a = v.videoWidth / v.videoHeight, b = W / H; if (!q || (a > 1) !== (b > 1)) return null; const fx = a < b ? a / b : 1, fy = a > b ? b / a : 1; return q.map(o => [clamp(.5 + (o[0] - .5) * fx, 0, 1), clamp(.5 + (o[1] - .5) * fy, 0, 1)]); };
const SOFT = 1.75;
let shooting = Promise.resolve(), ending = false;
function shoot(sig) { if (taking || !live || ending) return; return shooting = shot(sig); }
async function shot(sig) {
  taking = true; $('cShot').classList.add('shot'); const f = $('flash');
  try {
    const v = $('vid'), safe = sig && sig.f && cap ? frame() : null, at0 = quad;
    let top = null; for (let n = 0; n < 3 && live && !(n && ending); n++) { if (n) { say('有点糊，拿稳，再拍一次'); await wait(350); } const o = await snapOne(); if (!o.b) break; o.hint = onPhoto(quad, o.W, o.H); const g = await call('gauge', { blob: o.b, q: o.hint }).catch(() => null); o.soft = g && g.soft || 0; if (!top || o.soft < top.soft) top = o; if (o.soft < SOFT) break; }
    if (!top) return;
    /* The photo comes later than the picture on the screen. If the page was already moving by then, keep the frame that was still. */
    if (safe && !await sound(top.b, sig)) { const b = await safe, g = await call('gauge', { blob: b, q: at0 }).catch(() => null); top = { b, W: v.videoWidth, H: v.videoHeight, hint: sig.many ? null : at0, soft: g && g.soft || 0 }; }
    const b = top.b, more = { hint: top.hint, dim: top.soft >= SOFT, px: [top.W, top.H] };
    f.animate([{ opacity: .55 }, { opacity: 0 }], { duration: 220, easing: 'ease-out' }); const box = $('ovP').getAttribute('class') ? $('ovP').getBoundingClientRect() : $('vid').getBoundingClientRect(); if (navigator.vibrate) navigator.vibrate(30);
    if (!sig && quad) { sx.drawImage($('vid'), 0, 0, small.width, small.height); sig = print(sx.getImageData(0, 0, small.width, small.height).data, small.width, small.height, quad); } if (sig && !sig.f && quad) sig.f = fine($('vid'), $('vid').videoWidth, $('vid').videoHeight, quad); mark = sig || null; fresh = moved2 = false; ring(0); steady = 0;
    if (swap) { const p = swap; await replaceRaw(p, b, more); swap = null; stopCam(); openDoc(target); return; }
    if (!target) target = await newDoc(); const p = await addPhoto(b, target, null, more); if (more.dim) toast('这张还是有点糊，建议重拍。'); shots.push(p.id); const i = new Image(); i.dataset.id = p.id; i.alt = ''; const u = URL.createObjectURL(await thumb(b)); i.src = u; $('cPics').append(i); if (!calm.matches && scr === 'cam') { await i.decode().catch(() => { }); const k = i.getBoundingClientRect(); i.animate([{ transform: `translate(${box.left + box.width / 2 - k.left - k.width / 2}px,${box.top + box.height / 2 - k.top - k.height / 2}px) scale(${box.width / k.width})` }, { transform: 'none' }], { duration: 340, easing: INOUT }); } while ($('cPics').children.length > 3) $('cPics').firstChild.remove(); $('cN').textContent = shots.length; $('cDone').textContent = `完成（${shots.length}）`;
  } catch (e) { console.error(e); toast('这张没存好，请检查手机空间。'); } finally { taking = false; $('cShot').classList.remove('shot'); }
}
$('cShot').onclick = () => shoot(); $('cAuto').onclick = () => { auto = !auto; $('cAuto').setAttribute('aria-pressed', auto); $('cAuto').textContent = auto ? '自动拍' : '手动拍'; ring(0); };
$('cTor').onclick = async () => { const t = stream && stream.getVideoTracks()[0]; if (!t) return; const on = $('cTor').getAttribute('aria-pressed') !== 'true'; try { await t.applyConstraints({ advanced: [{ torch: on }] }); $('cTor').setAttribute('aria-pressed', on); } catch (e) { toast('这台手机开不到手电筒。'); } };
async function endCam() { if (ending) return; ending = true; if (taking) { say('存好这张…'); await Promise.race([shooting, wait(12000)]); } ending = false; if (scr !== 'cam') return; stopCam(); target ? openDoc(target) : home(); } $('cX').onclick = $('cDone').onclick = $('cStack').onclick = endCam; $('cTry').onclick = () => openCam(target, swap); $('cFile').onclick = () => { if ($('cFile').dataset.no) { if (N && N.settings) N.settings(); return; } into = target; swapIn = swap; stopCam(); $('fCam').click(); };
document.addEventListener('visibilitychange', () => { if (scr !== 'cam') return; if (document.hidden) stopCam(); else { const s = shots, n = $('cPics').innerHTML; openCam(target, swap, true).then(() => { shots = s; $('cPics').innerHTML = n; if (s.length) { $('cN').textContent = s.length; $('cDone').textContent = `完成（${s.length}）`; } }); } });

/* ---- editor ---- */
let E = null, tool = null, rawUrl = null, outUrl = null, rawBmp = null, Q = null;
async function edit(p) { const t = document.querySelector(`.pg[data-id="${p.id}"] img`), a = t && t.getBoundingClientRect(); E = p; go('ed'); tool = null; await showPage(); await $('eImg').decode().catch(() => { }); const b = $('eImg').getBoundingClientRect(); if (!t || E !== p) return; $('fit').style.visibility = 'hidden'; await fly(outUrl, a, b, 300); $('fit').style.visibility = ''; }
function shut() { const a = $('eImg').getBoundingClientRect(), id = E.id, u = E.url; openDoc(doc); const t = document.querySelector(`.pg[data-id="${id}"]`), m = t && t.querySelector('img'); if (!m) return; t.scrollIntoView({ block: 'nearest' }); m.style.visibility = 'hidden'; m.decode().catch(() => { }).then(() => fly(u, a, m.getBoundingClientRect(), 240)).finally(() => m.style.visibility = ''); }
async function showPage() { $('spin').hidden = !E.wait; unzoom(); $('eNo').textContent = `第 ${doc.pages.indexOf(E.id) + 1} 页，共 ${doc.pages.length} 页${E.px ? ' · ' + (E.px[0] * E.px[1] / 1e6).toFixed(E.px[0] * E.px[1] < 1e7 ? 1 : 0) + ' MP' : ''}${E.ms ? ' · ' + (E.ms / 1000).toFixed(1) + ' 秒' : ''}`; setTool(null); const b = await get('out', E.id); if (outUrl) URL.revokeObjectURL(outUrl); outUrl = URL.createObjectURL(b); $('eImg').src = outUrl; if (rawBmp) { rawBmp.close(); rawBmp = null; } slide(0); const i = doc.pages.indexOf(E.id), who = E; for (const [k, n] of [['nPrev', -1], ['nNext', 1]]) { const q = pages[doc.pages[i + n]], o = $(k); if (o.u) URL.revokeObjectURL(o.u); o.u = null; o.removeAttribute('src'); if (!q || !q.done) continue; const z = await get('out', q.id); if (who !== E) return; if (z) o.src = o.u = URL.createObjectURL(z); } }
async function setTool(t) {
  tool = t; $('pCrop').hidden = t !== 'crop'; $('pLook').hidden = t !== 'look'; $('eQ').toggleAttribute('hidden', t !== 'crop'); for (const b of $('tools').children) b.classList.toggle('on', b.dataset.t === t);
  if (t !== 'look') unzoom(); if (t === 'crop') { const who = E; Q = E.q.map(o => [...o]); const raw = await get('raw', E.id); if (E !== who || tool !== 'crop') return; if (rawUrl) URL.revokeObjectURL(rawUrl); rawUrl = URL.createObjectURL(raw); $('eImg').src = rawUrl; await $('eImg').decode().catch(() => { }); rawBmp = rawBmp || await createImageBitmap(raw, { imageOrientation: 'from-image' }); if (E !== who || tool !== 'crop') return; segs(); drawQ(); }
  if (t === 'look') { $('sL').value = E.light; $('sC').value = E.contrast; $('looks').innerHTML = LOOKS.map(([k, n]) => `<button data-k="${k}" class="${k === E.look ? 'on' : ''}"><em></em>${n}</button>`).join(''); const p = E, raw = await get('raw', p.id); for (const [k] of LOOKS) { if (E !== p || tool !== 'look') return; const r = await call('render', { key: keyOf(p), blob: raw, page: { ...p, url: null, look: k, light: 0, contrast: 0 }, max: k === 'hd' ? 1000 : 260 }).catch(() => null), b = $('looks').querySelector(`[data-k="${k}"] em`); if (r && b) { const i = new Image(); i.alt = ''; i.src = URL.createObjectURL(r.blob); b.replaceWith(i); } } }
}
const segs = () => { [...$('size').children].forEach((b, i) => { const on = b.dataset.s === E.size; b.classList.toggle('on', on); if (on) $('size').dataset.i = i; }); };
/* Applies the change: a quick small version first, the full one after. */
async function redo(quick = true) {
  const p = E, mine = p.ed = (p.ed || 0) + 1; p.busy = true; p.wait = 1; $('spin').hidden = false;
  try { await savePage({ ...p, done: false }); const raw = await get('raw', p.id), page = { q: p.q, turn: p.turn, look: p.look, light: p.light, contrast: p.contrast, size: p.size }; if (quick) { const r = await call('render', { key: keyOf(p), blob: raw, page, max: 1600 }); if (mine === p.ed && E === p && tool !== 'crop') { if (outUrl) URL.revokeObjectURL(outUrl); outUrl = URL.createObjectURL(r.blob); $('eImg').src = outUrl; } } if (mine !== p.ed) return; await wait(250); } catch (e) { console.warn(e); }
  if (mine !== p.ed) return; if (E === p) $('spin').hidden = true; queue(() => { p.wait = 0; return build(p); }, p.id);
}
$('tools').onclick = async e => {
  const t = e.target.closest('button'); if (!t) return; const k = t.dataset.t; if (tool === 'crop' && k !== 'crop') await keepCrop();
  if (k === 'turn') { E.turn = (E.turn + 90) % 360; setTool(null); return redo(); }
  if (k === 'again') { const p = E, d = doc; return openCam(d, p); }
  if (k === 'del') { const p = E, i = doc.pages.indexOf(p.id), d = doc; d.pages.splice(i, 1); await saveDoc(d); openDoc(d); let undo = false; toast('这页已删除', '撤销', async () => { undo = true; d.pages.splice(i, 0, p.id); await saveDoc(d); if (doc === d && scr === 'doc') grid(); }); await wait(5700); if (!undo) await killPage(p.id); return; }
  if (tool === k) { if (k === 'crop') await keepCrop(); else setTool(null); } else setTool(k);
};
async function keepCrop() { const ch = JSON.stringify(Q) !== JSON.stringify(E.q) || E.sizeWas; E.q = Q; E.check = false; delete E.sizeWas; setTool(null); if (ch) await redo(); else { await showPage(); } }
$('eOk').onclick = async () => { if (tool === 'crop') return keepCrop(); if (tool) return setTool(null); shut(); }; $('eBack').onclick = async () => { if (tool === 'crop') return showPage(); if (tool) return setTool(null); shut(); };
$('looks').onclick = e => { const b = e.target.closest('button'); if (!b) return; E.look = last = b.dataset.k; put('kv', 'last', last); for (const x of $('looks').children) x.classList.toggle('on', x === b); redo(); };
let sl; for (const [k, f] of [['sL', 'light'], ['sC', 'contrast']]) $(k).oninput = () => { E[f] = +$(k).value; clearTimeout(sl); sl = setTimeout(() => redo(), 140); };
$('lAll').onclick = async () => {
  const L = doc.pages.map(i => pages[i]).filter(p => p !== E && !p.bad), old = L.map(p => ({ look: p.look, light: p.light, contrast: p.contrast })), all = async f => { for (const [i, p] of L.entries()) { if (!pages[p.id]) continue; Object.assign(p, f(i)); p.busy = true; await savePage({ ...p, done: false }); queue(() => build(p), p.id); } }, now = { look: E.look, light: E.light, contrast: E.contrast };
  await all(() => now); L.length ? toast(`其他 ${L.length} 页也会用同样的美化。`, '撤销', () => all(i => old[i])) : toast('这份文件只有一页。');
};
$('size').onclick = e => { const s = e.target.dataset.s; if (!s || s === E.size) return; E.size = size = s; E.sizeWas = true; put('kv', 'size', s); segs(); };
$('qFull').onclick = () => { Q = FULL.map(o => [...o]); drawQ(); }; $('qAuto').onclick = async () => { const p = E; $('spin').hidden = false; const f = await call('find', { key: keyOf(p), blob: await get('raw', p.id), hint: p.hint }).catch(() => null); if (E !== p) return; $('spin').hidden = true; if (f) { Q = f.q.map(o => [...o]); drawQ(); } else toast('找不到纸边，请拖四个角。'); };
/* Corner and side handles, with a magnifier while dragging */
function drawQ() { const b = $('eImg').getBoundingClientRect(), P = Q.map(o => [o[0] * b.width, o[1] * b.height]); $('eQ').setAttribute('viewBox', `0 0 ${b.width} ${b.height}`); $('eP').setAttribute('points', P.map(o => o.join()).join(' ')); $('eH').innerHTML = P.map((o, i) => { const n = P[(i + 1) % 4], m = [(o[0] + n[0]) / 2, (o[1] + n[1]) / 2], a = Math.atan2(n[1] - o[1], n[0] - o[0]) * 180 / Math.PI; return `<rect class="m" x="${m[0] - 15}" y="${m[1] - 4}" width="30" height="8" rx="4" transform="rotate(${a} ${m})"/><circle class="hit" data-m="${i}" cx="${m[0]}" cy="${m[1]}" r="26"/>`; }).join('') + P.map((o, i) => `<circle cx="${o[0]}" cy="${o[1]}" r="11"/><circle class="hit" data-c="${i}" cx="${o[0]}" cy="${o[1]}" r="30"/>`).join(''); }
let grab = null; const convex = q => { let s = 0; for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4], z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]); if (Math.abs(z) < .002 || s && Math.sign(z) !== s) return false; s = Math.sign(z); } return true; };
$('eQ').addEventListener('pointerdown', e => { const c = e.target.dataset.c, m = e.target.dataset.m; if (c == null && m == null) return; e.preventDefault(); $('eQ').setPointerCapture(e.pointerId); grab = { l: c != null ? [+c] : [+m, (+m + 1) % 4], x: e.clientX, y: e.clientY, q: Q.map(o => [...o]) }; lens(); });
$('eQ').addEventListener('pointermove', e => { if (!grab) return; const b = $('eImg').getBoundingClientRect(), dx = (e.clientX - grab.x) / b.width, dy = (e.clientY - grab.y) / b.height, n = Q.map(o => [...o]); for (const i of grab.l) n[i] = [clamp(grab.q[i][0] + dx, 0, 1), clamp(grab.q[i][1] + dy, 0, 1)]; if (convex(n)) { Q = n; drawQ(); lens(); } });
for (const k of ['pointerup', 'pointercancel']) $('eQ').addEventListener(k, () => { grab = null; $('lens').hidden = true; });
function lens() { if (grab.l.length > 1 || !rawBmp) return; const [x, y] = Q[grab.l[0]], c = $('lens'), g = c.getContext('2d'), s = Math.max(rawBmp.width, rawBmp.height) / 9; c.hidden = false; c.classList.toggle('r', x < .5 && y < .45); g.fillStyle = '#2c2a25'; g.fillRect(0, 0, 260, 260); g.drawImage(rawBmp, x * rawBmp.width - s / 2, y * rawBmp.height - s / 2, s, s, 0, 0, 260, 260); g.strokeStyle = '#dad4bb'; g.lineWidth = 3; const i = grab.l[0]; for (const j of [(i + 1) % 4, (i + 3) % 4]) { g.beginPath(); g.moveTo(130, 130); g.lineTo(130 + (Q[j][0] - x) * rawBmp.width / s * 260, 130 + (Q[j][1] - y) * rawBmp.height / s * 260); g.stroke(); } }
addEventListener('resize', () => { if (tool === 'crop') drawQ(); });
/* Pages lie side by side: the finger moves all three, and a flick or half the way turns the page. */
let gap = 0, at = 0, halt = () => { }; function slide(x) { at = x; gap = $('stage').clientWidth + 24; $('fit').style.transform = x ? `translateX(${x}px)` : ''; $('nPrev').style.transform = `translate(-50%,-50%) translateX(${x - gap}px)`; $('nNext').style.transform = `translate(-50%,-50%) translateX(${x + gap}px)`; }
let sw = null; const sT = $('stage'), beside = n => { const p = pages[doc.pages[doc.pages.indexOf(E.id) + n]]; return p && p.done && $(n < 0 ? 'nPrev' : 'nNext').u ? p : null; };
sT.addEventListener('pointerdown', e => { if (tool || sw || e.button) return; halt(); sw = { x: e.clientX - at, id: e.pointerId, p: pace() }; sT.setPointerCapture(e.pointerId); });
sT.addEventListener('pointermove', e => { if (!sw || e.pointerId !== sw.id) return; const d = e.clientX - sw.x; sw.p.on(d); slide(beside(d > 0 ? -1 : 1) ? d : soft(d, 150)); });
const drop2 = e => { if (!sw || e.pointerId !== sw.id) return; const v = e.type === 'pointercancel' ? 0 : sw.p.off(), n = at > 0 ? -1 : 1, p = at && beside(n), back = v && Math.sign(v) !== Math.sign(at); sw = null; if (e.type !== 'pointercancel' && p && !back && (Math.abs(at) > gap * .4 || Math.abs(v) > .3)) { halt = spring(at, -n * gap, v, slide, () => { E = p; $('eImg').src = $(n < 0 ? 'nPrev' : 'nNext').src; $('eImg').decode().catch(() => { }).then(showPage); }, .34); } else halt = spring(at, 0, v, slide, null, .3); };
for (const k of ['pointerup', 'pointercancel']) sT.addEventListener(k, drop2);

/* ---- sheet: one number, its distance from open, moves the sheet and the shade together ---- */
let sy = 0, sStop = () => { }, sH = 1; const sheetTo = y => { sy = y; $('sheet').style.transform = `translateY(${y}px)`; $('scrim').style.opacity = clamp(1 - y / sH, 0, 1); };
function openSheet() { sStop(); $('xp').showModal(); document.activeElement.blur(); sH = $('sheet').offsetHeight; sheetTo(sH); sStop = spring(sH, 0, 0, sheetTo, null, .46); }
function closeSheet(v = 0) { if (waiting) stopIt = true; if (saving || !$('xp').open) return; sStop(); const h = $('sheet').offsetHeight; sStop = spring(sy, h + 20, v, sheetTo, () => $('xp').close(), .36); }
{ let g = null; const G = $('grip'); G.addEventListener('pointerdown', e => { if (g || saving) return; sStop(); g = { y: e.clientY - sy, id: e.pointerId, p: pace() }; G.setPointerCapture(e.pointerId); }); G.addEventListener('pointermove', e => { if (!g || g.id !== e.pointerId) return; const d = e.clientY - g.y; g.p.on(d); sheetTo(d > 0 ? d : soft(d, 40)); }); const up = e => { if (!g || g.id !== e.pointerId) return; const v = e.type === 'pointercancel' ? 0 : g.p.off(); g = null; if (e.type !== 'pointercancel' && v > -.2 && (sy > sH * .4 || v > .5)) closeSheet(v); else sStop = spring(sy, 0, v, sheetTo, null, .34, .12); }; G.addEventListener('pointerup', up); G.addEventListener('pointercancel', up); }

/* Two fingers zoom into the page, one finger moves it, two taps go in and out: to check small print. */
const Z = { s: 1, x: 0, y: 0 }, fingers = new Map(); let pinch = null, tap = 0;
function zoom(s, x, y) { const f = $('fit'), w = f.offsetWidth * s, h = f.offsetHeight * s, X = Math.max(0, (w - sT.clientWidth) / 2 + 12), Y = Math.max(0, (h - sT.clientHeight) / 2 + 12); Z.s = s; Z.x = clamp(x, -X, X); Z.y = clamp(y, -Y, Y); f.style.transform = s > 1 ? `translate(${Z.x}px,${Z.y}px) scale(${s})` : ''; }
function unzoom() { pinch = null; if (Z.s !== 1) zoom(1, 0, 0); }
{ const mid = () => { const r = sT.getBoundingClientRect(), P = [...fingers.values()], a = P[0], b = P[1] || a; return { x: (a.x + b.x) / 2 - r.left - r.width / 2, y: (a.y + b.y) / 2 - r.top - r.height / 2, d: Math.hypot(a.x - b.x, a.y - b.y) }; }, grip = () => { pinch = fingers.size ? { ...mid(), n: fingers.size, s: Z.s, zx: Z.x, zy: Z.y } : null; };
  sT.addEventListener('pointerdown', e => { if (tool === 'crop') return; fingers.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t: performance.now() }); if (fingers.size > 2) return; if (fingers.size === 2 || Z.s > 1) { if (sw) { sw = null; halt(); slide(0); } sT.setPointerCapture(e.pointerId); grip(); e.stopImmediatePropagation(); } }, true);
  sT.addEventListener('pointermove', e => { const f = fingers.get(e.pointerId); if (!f) return; f.x = e.clientX; f.y = e.clientY; if (!pinch) return; e.stopImmediatePropagation(); const m = mid(), s = pinch.n > 1 ? clamp(pinch.s * m.d / Math.max(20, pinch.d), 1, 6) : Z.s; zoom(s, m.x - (pinch.x - pinch.zx) * s / pinch.s, m.y - (pinch.y - pinch.zy) * s / pinch.s); }, true);
  for (const k of ['pointerup', 'pointercancel']) sT.addEventListener(k, e => { const f = fingers.get(e.pointerId); if (!f) return; const m = mid(); fingers.delete(e.pointerId); const n = performance.now(), quick = k === 'pointerup' && !fingers.size && n - f.t < 250 && Math.hypot(f.x - f.x0, f.y - f.y0) < 10; if (pinch) { e.stopImmediatePropagation(); if (Z.s < 1.05) { zoom(1, 0, 0); pinch = null; } else grip(); } if (quick && n - tap < 320) { tap = 0; Z.s > 1 ? zoom(1, 0, 0) : zoom(2.5, -m.x * 1.5, -m.y * 1.5); } else tap = quick ? n : 0; }, true); }

/* ---- PDF ---- */
const opt = { size: 'a4', q: 'hi' }; let saving = false, waiting = false, stopIt = false;
function dl(st, f = 0) { $('dl').className = 'dl ' + st; $('dlBar').style.transform = `scaleX(${st === 'done' ? 1 : f})`; $('dlT').textContent = st === 'work' ? '正在制作…' : st === 'done' ? '已存进手机' : `下载 PDF（${doc.pages.length} 页）`; $('after').hidden = st !== 'done'; if (st === 'ready') $('xInfo').textContent = '存在手机的 Download / Vellum。'; }
$('dPdf').onclick = () => { $('xName').value = doc.name; dl('ready'); openSheet(); };
for (const [i, k] of [['xSize', 'size'], ['xQ', 'q']]) $(i).onclick = e => { const b = e.target.closest('[data-v]'); if (!b || saving) return; opt[k] = b.dataset.v; for (const x of $(i).children) x.classList.toggle('on', x === b); $(i).dataset.i = [...$(i).children].indexOf(b); dl('ready'); }; $('xName').oninput = () => dl('ready');
$('scrim').onclick = () => closeSheet(); $('xp').addEventListener('cancel', e => { e.preventDefault(); closeSheet(); }); $('xp').addEventListener('close', () => document.body.append($('toast')));
function pdf(L) {
  const enc = new TextEncoder(), parts = [], off = []; let len = 0; const add = v => { const b = typeof v === 'string' ? enc.encode(v) : v; parts.push(b); len += b.length; }, obj = (n, f) => { off[n] = len; add(`${n} 0 obj\n`); f(); add('\nendobj\n'); }, r = v => v.toFixed(2);
  add('%PDF-1.4\n%\u00e2\u00e3\n'); obj(1, () => add('<</Type/Catalog/Pages 2 0 R>>')); obj(2, () => add(`<</Type/Pages/Count ${L.length}/Kids[${L.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}]>>`));
  L.forEach((p, i) => { const b = 3 + i * 3, wide = p.w > p.h; let W = wide ? 841.89 : 595.28, H = wide ? 595.28 : 841.89; if (opt.size === 'fit') { const s = 841.89 / Math.max(p.w, p.h); W = p.w * s; H = p.h * s; } const s = Math.min(W / p.w, H / p.h), w = p.w * s, h = p.h * s, cs = `q ${r(w)} 0 0 ${r(h)} ${r((W - w) / 2)} ${r((H - h) / 2)} cm /I Do Q`;
    obj(b, () => add(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${r(W)} ${r(H)}]/Resources<</XObject<</I ${b + 2} 0 R>>>>/Contents ${b + 1} 0 R>>`)); obj(b + 1, () => add(`<</Length ${cs.length}>>stream\n${cs}\nendstream`)); obj(b + 2, () => { add(`<</Type/XObject/Subtype/Image/Width ${p.w}/Height ${p.h}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${p.b.length}>>stream\n`); add(p.b); add('\nendstream'); }); });
  const x = len, n = 3 + L.length * 3; add(`xref\n0 ${n}\n0000000000 65535 f \n`); for (let i = 1; i < n; i++) add(String(off[i]).padStart(10, '0') + ' 00000 n \n'); add(`trailer<</Size ${n}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`); return new Blob(parts, { type: 'application/pdf' });
}
async function lighter(b) { const m = await createImageBitmap(b), s = Math.min(1, 1500 / Math.max(m.width, m.height)), c = document.createElement('canvas'); c.width = Math.round(m.width * s); c.height = Math.round(m.height * s); const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(m, 0, 0, c.width, c.height); m.close(); return [await new Promise(r => c.toBlob(r, 'image/jpeg', .62)), c.width, c.height]; }
const b64 = b => new Promise((a, z) => { const r = new FileReader(); r.onload = () => a(r.result.split(',')[1]); r.onerror = z; r.readAsDataURL(b); });
const safeName = n => n.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '') || 'Vellum';
async function send(f, name, mime = 'application/pdf') { N.begin(name, mime); const S = 786432; for (let o = 0; o < f.size; o += S) N.chunk(await b64(f.slice(o, o + S))); }
/* The finished pages of a document, once they are all ready. Null when stopped, or when a photo cannot be opened. */
async function collect(d, tick, stopped) {
  const P = d.pages.map(i => pages[i]);
  for (; ;) { const bad = P.findIndex(p => p.bad); if (bad >= 0) { toast(`「${d.name}」第 ${bad + 1} 页的照片打不开，先删掉它。`); return null; } if (stopped()) return null; const k = P.filter(p => p.done && !p.busy && !p.wait).length; if (k === P.length) break; tick(k / P.length * .7, `正在处理第 ${k + 1} 页，共 ${P.length} 页`); await wait(120); }
  await idle(); const L = []; for (const [i, id] of d.pages.entries()) { const p = pages[id]; let b = await get('out', id), w = p.w, h = p.h; if (!b) throw new Error('page'); if (opt.q === 'lo') [b, w, h] = await lighter(b); L.push({ b: new Uint8Array(await b.arrayBuffer()), w, h }); tick((i + 1) / d.pages.length * .85); await wait(0); } return L;
}
let lastPdf = null;
$('dl').onclick = async () => {
  if (saving) return; saving = true; const at = Date.now(), d = doc; stopIt = false; waiting = true; dl('work', .08); if (N) N.reset();
  try {
    const L = await collect(d, (f, t) => { dl('work', f); if (t) $('dlT').textContent = t; }, () => stopIt); waiting = false; if (!L) { dl('ready'); return; }
    const f = pdf(L), base = safeName($('xName').value.trim() || d.name), name = base + '.pdf'; lastPdf = [name, f];
    if (N) { await send(f, name); const e = N.finish(); if (e) throw new Error(e); } else { const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = name; a.click(); }
    await wait(Math.max(0, 800 - (Date.now() - at))); dl('done'); $('xInfo').textContent = `${L.length} 页，${(f.size / 1048576).toFixed(1)} MB。存在手机的 Download / Vellum。${drv().on ? '正在传一份到 Drive。' : ''}`; if (N && !N.saved()) { toast('没存进 Download，请用分享来保存。'); N.share(); }
  } catch (e) { console.error(e); dl('ready'); toast('PDF 做不出来，请检查手机空间再试。'); } finally { saving = waiting = false; if (stopIt) { stopIt = false; closeSheet(); } }
};
$('xOpen').onclick = async () => { if (!lastPdf) return; const f = { name: lastPdf[0], bytes: new Uint8Array(await lastPdf[1].arrayBuffer()) }; closeSheet(); await wait(200); show(f); }; $('xShare').onclick = () => N && N.share();

/* ---- a copy to the owner's Drive ---- */
function drv() { if (!N || !N.drive) return { on: false, wait: 0, ok: 0, err: '' }; const [on, wait, ok, ...err] = N.drive().split('|'); return { on: on === '1', wait: +wait, ok: +ok, err: err.join('|') }; }
let vBusy = false;
function paintDrv() {
  const d = drv(), t = d.ok ? new Date(d.ok) : null; $('hDrv').className = 'ic ' + (!d.on ? '' : d.err ? 'bad' : 'on'); if (scr !== 'drv' || vBusy) return; $('vSet').hidden = d.on; $('vHas').hidden = !d.on; $('vTry').hidden = !d.wait;
  $('vSay').textContent = !d.on ? '还没连接。' : d.wait ? `还有 ${d.wait} 份在等着传。${d.err}` : d.err ? `已连接。${d.err}。` : t ? `已连接。最近一次传好：${when(d.ok)} ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}。` : '已连接。下一份 PDF 会自动传上去。';
}
$('hDrv').onclick = () => { go('drv'); paintDrv(); }; $('vBack').onclick = () => home(); $('vTry').onclick = () => { if (N) N.driveRetry(); toast('连上网络就会再传。'); };
$('vOn').onclick = () => { if (vBusy) return; const u = $('vLink').value.replace(/\s+/g, ''); if (!/^https:\/\/script\.google\.com\/(a\/macros\/[\w.-]+|macros)\/s\/[\w-]{20,}\/exec$/.test(u)) return $('vSay').textContent = '链接不对。要以 https://script.google.com 开头，以 /exec 结尾。'; vBusy = true; $('vOn').disabled = true; $('vSay').textContent = '正在连接…'; N.driveOn(u); };
window.onDrive = e => { vBusy = false; $('vOn').disabled = false; if (e) { $('vSay').textContent = `没连上：${e}`; return; } $('vLink').value = ''; paintDrv(); toast('连上 Drive 了。'); };
$('vOff').onclick = () => { const n = drv().wait; if (N) N.driveOff(); paintDrv(); toast(n ? `已停止。还没传的 ${n} 份不会再传，手机里的文件还在。` : '已停止。手机里的文件还在。'); };
setInterval(() => { if (!document.hidden && (scr === 'home' || scr === 'drv')) paintDrv(); }, 3000);

/* ---- called by the Android shell ---- */
window.onBack = () => { const z = window.toolBack && window.toolBack(); if (z) return z; if ($('xp').open) { closeSheet(); return 'yes'; } if (scr === 'ed') { $('eBack').click(); return 'yes'; } if (scr === 'cam') { endCam(); return 'yes'; } if (scr === 'doc' || scr === 'drv') { home(); return 'yes'; } if (sel) { $('hX').click(); return 'yes'; } return 'no'; };
window.onShared = async () => { if (!N) return; const n = N.takeShared(); if (!n) return; const f = []; for (const u of n.split(',')) f.push(await (await fetch('/shared/' + u)).blob()); into = null; bring(f); };
(async () => {
  const r = indexedDB.open('recto', 1); r.onupgradeneeded = () => ['docs', 'pages', 'raw', 'out', 'thumb', 'kv'].forEach(s => r.result.createObjectStore(s)); db = await req(r);
  docs = await all('docs'); last = await get('kv', 'last') || 'white'; size = await get('kv', 'size') || 'a4'; for (const p of await all('pages')) pages[p.id] = p; const used = new Set(docs.flatMap(d => d.pages)); for (const s of ['pages', 'raw', 'out', 'thumb']) for (const k of await keys(s)) if (!used.has(k)) await drop(s, k);
  for (const d of docs) { d.pages = d.pages.filter(i => pages[i]); if (!d.pages.length) { docs = docs.filter(x => x !== d); await drop('docs', d.id); } } for (const i of used) { const p = pages[i]; if (!p) continue; const t = await get('thumb', i); if (t) setUrl(p, t); if (!p.done && !p.bad) queue(() => build(p), p.id); }
  tossed = docs.filter(d => d.gone); docs = docs.filter(d => !d.gone); for (const d of [...tossed]) if (Date.now() - d.gone > 30 * 864e5) await killDoc(d);
  home(); window.ready = true; window.onShared(); window.onDocs && window.onDocs();
})();
