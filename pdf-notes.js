/* =====================================================================
   Deep Time: PDF library, PDF viewer and "my updated note" on every page
   Load this file AFTER the main script of index.html:
       <script src="pdf-notes.js"></script>
   Nothing in index.html is changed. This file adds:
     - a "PDF library" card at the bottom of the Home page
     - a PDF library page (add, open, rename, replace, remove)
     - a PDF viewer (next/previous page, jump to page, zoom)
     - a note box under every page + an "outdated page" mark
     - a list of all pages that have notes, and "copy my notes"
   Your notes are saved inside Deep Time's own data (D.pdf), so they are
   part of "Save my progress" and the automatic Google Drive saving.
   The PDF files stay on this phone (they are too big for the backup).
   ===================================================================== */

var PX_CDN = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/";
var PX = { id:null, doc:null, url:null, page:1, total:0, task:null, noteTimer:0, noteBusy:null, lastTimer:0, list:false,
  pageObj:null, pw:1, ph:1, fs:1, w0:1, h0:1, vw:360, vh:500, s:1, tx:0, ty:0, q:1, rt:0, rtimer:0, chromeTimer:0, resizeTimer:0, full:false, cssFull:false, ro:null, roTimer:0, vvOn:false };

/* ---------- 1. where the PDF files are kept (inside this phone's browser storage) ---------- */
function pxOpenDB(){
  return new Promise(function(res, rej){
    var r = indexedDB.open("dt_pdf");
    r.onupgradeneeded = function(){ if (!r.result.objectStoreNames.contains("p")) r.result.createObjectStore("p", { keyPath:"id" }); };
    r.onerror = function(){ rej(r.error); };
    r.onsuccess = function(){
      var d = r.result; d.onversionchange = function(){ d.close(); };
      if (d.objectStoreNames.contains("p")){ res(d); return; }
      var nv = d.version + 1; d.close();
      var r2 = indexedDB.open("dt_pdf", nv);
      r2.onupgradeneeded = function(){ if (!r2.result.objectStoreNames.contains("p")) r2.result.createObjectStore("p", { keyPath:"id" }); };
      r2.onsuccess = function(){ res(r2.result); };
      r2.onerror = function(){ rej(r2.error); };
    };
  });
}
function pxDo(mode, fn){
  return pxOpenDB().then(function(d){
    return new Promise(function(res, rej){
      var cl = function(){ try { d.close(); } catch (e) {} };
      try {
        var t = d.transaction("p", mode), q = fn(t.objectStore("p"));
        t.oncomplete = function(){ cl(); res(q && q.result); };
        t.onerror = t.onabort = function(){ cl(); rej(t.error); };
      } catch (e) { cl(); rej(e); }
    });
  });
}
function pxGet(id){ return pxDo("readonly", function(o){ return o.get(id); }).then(function(r){ return (r && r.blob) || null; }); }
function pxPut(id, blob){ return pxDo("readwrite", function(o){ o.put({ id:id, blob:blob }); }); }
function pxDel(id){ return pxDo("readwrite", function(o){ o.delete(id); }); }

/* ---------- 2. the notes live inside Deep Time's data (D.pdf), so they are backed up ---------- */
function pxData(){ if (!D.pdf) D.pdf = {}; return D.pdf; }
function pxEntries(){
  var o = pxData();
  return Object.keys(o).map(function(k){ return o[k]; }).sort(function(a, b){ return (b.opened || b.a || 0) - (a.opened || a.a || 0); });
}
function pxNoteCount(e){ var n = 0, k; for (k in (e.notes || {})){ if ((e.notes[k].t || "").trim() || e.notes[k].o) n++; } return n; }
function pxDate(t){ try { return new Date(t).toLocaleDateString(undefined, { day:"numeric", month:"short", year:"numeric" }); } catch (e) { return ""; } }

/* ---------- 3. the PDF reader (PDF.js). Downloaded once, then kept for offline use ---------- */
var PXLIB = null;
function pxLoadScript(url){
  return new Promise(function(res, rej){
    var s = document.createElement("script");
    s.src = url; s.onload = function(){ res(); }; s.onerror = function(){ rej(new Error("The PDF reader could not be started.")); };
    document.head.appendChild(s);
  });
}
function pxLib(){
  if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
  if (PXLIB) return PXLIB;
  PXLIB = (async function(){
    var main = await pxGet("lib:main").catch(function(){ return null; });
    var work = await pxGet("lib:worker").catch(function(){ return null; });
    if (!main || !work){
      var a, b;
      try { a = await fetch(PX_CDN + "pdf.min.js"); b = await fetch(PX_CDN + "pdf.worker.min.js"); }
      catch (e) { throw new Error("The PDF reader must be downloaded once. Connect to the internet and open the PDF again."); }
      if (!a.ok || !b.ok) throw new Error("The PDF reader could not be downloaded (" + (a.ok ? b.status : a.status) + "). Try again later.");
      main = await a.blob(); work = await b.blob();
      try { await pxPut("lib:main", main); await pxPut("lib:worker", work); } catch (e) {}
    }
    await pxLoadScript(URL.createObjectURL(new Blob([main], { type:"text/javascript" })));
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([work], { type:"text/javascript" }));
    return window.pdfjsLib;
  })();
  PXLIB.catch(function(){ PXLIB = null; });
  return PXLIB;
}

/* ---------- 4. hooking into the app without touching it ---------- */
var _pxView = view;
view = function(){
  if (V.t === "pdf") return V.id ? pxViewerHTML() : pxLibraryHTML();
  var h = _pxView();
  if (V.t === "home") h += pxHomeCard();
  return h;
};
var _pxRender = render;
render = function(){
  if (V.t !== "pdf" || !V.id) pxLeave();
  _pxRender();
  if (V.t === "pdf"){ if (V.id){ pxEnter(); pxStartViewer(); } else pxFillLibrary(); }
};
function pxHomeCard(){
  var n = pxEntries().length;
  return '<div class="card tap art-ginkgo" onclick="go(\'pdf\')"><h3>📚 PDF library</h3><p class="sub">Read your paleontology PDFs and write your updated notes on any page.' + (n ? ' ' + n + ' PDF' + (n > 1 ? 's' : '') + ' added.' : '') + '</p></div>';
}

/* ---------- 5. the PDF library page ---------- */
function pxLibraryHTML(){
  return '<button class="back" onclick="go(\'home\')">‹ Home</button><h1>📚 PDF library</h1>' +
    '<p class="sub">Add your PDFs, read them here and write your updated notes under any page. Your notes are saved in Deep Time and in your Google Drive backup. The PDF files themselves stay on this phone.</p>' +
    '<div class="card"><button class="btn" onclick="pxPick()">➕ Add PDF from my phone</button><p class="sub" id="pxmsg" style="margin:8px 0 0"></p></div><div id="pxlist"></div>';
}
function pxFillLibrary(){
  var el = document.getElementById("pxlist"); if (!el) return;
  var L = pxEntries();
  if (!L.length){ el.innerHTML = '<div class="card"><p class="sub">No PDFs yet. Tap “Add PDF from my phone”.</p></div>'; return; }
  el.innerHTML = L.map(function(e){
    var n = pxNoteCount(e);
    return '<div class="card"><h3 style="margin:0 0 4px">' + esc(e.t) + '</h3>' +
      '<p class="sub" style="margin:0 0 8px">' + (e.total ? e.total + ' pages · ' : '') + fmtSize(e.sz) + ' · ' + n + ' page note' + (n === 1 ? '' : 's') + (e.last > 1 ? ' · stopped at page ' + e.last : '') + ' · added ' + pxDate(e.a) + '</p>' +
      '<button class="btn" onclick="go(\'pdf\',{id:\'' + e.id + '\'})">📖 Open</button>' +
      '<button class="btn g" onclick="pxRename(\'' + e.id + '\')">✎ Rename</button>' +
      '<button class="btn g" onclick="pxReplace(\'' + e.id + '\')">🔄 Replace file</button>' +
      '<button class="btn g" onclick="pxRemove(\'' + e.id + '\')">🗑 Remove</button></div>';
  }).join("");
}
function pxMsg(t){ var m = document.getElementById("pxmsg"); if (m) m.textContent = t || ""; }
function pxId(){ return "p" + Date.now() + Math.floor(Math.random() * 1e3); }
function pxChoose(multi, cb){
  var i = document.createElement("input"); i.type = "file"; i.accept = "application/pdf,.pdf"; i.multiple = !!multi;
  i.onchange = function(){ var f = Array.prototype.slice.call(i.files || []); if (f.length) cb(f); };
  i.click();
}
function pxPick(){
  pxChoose(true, async function(files){
    var added = 0;
    for (var k = 0; k < files.length; k++){
      var f = files[k];
      if (!/\.pdf$/i.test(f.name) && f.type !== "application/pdf"){ pxMsg("“" + f.name + "” is not a PDF."); continue; }
      pxMsg("Saving “" + f.name + "”…");
      try {
        var id = pxId();
        await pxPut(id, f);
        pxData()[id] = { id:id, t:f.name.replace(/\.pdf$/i, ""), fn:f.name, sz:f.size, a:Date.now(), opened:0, last:1, total:0, notes:{} };
        if (!save()){ await pxDel(id).catch(function(){}); delete pxData()[id]; pxMsg("Could not save: the notes storage is full."); return; }
        added++;
      } catch (e) { pxMsg("“" + f.name + "” could not be saved: " + errTxt(e)); }
    }
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}
    if (added) pxMsg(added + " PDF" + (added > 1 ? "s" : "") + " added.");
    pxFillLibrary();
  });
}
function pxRename(id){
  var e = pxData()[id]; if (!e) return;
  var t = prompt("New name for this PDF:", e.t);
  if (t && t.trim()){ e.t = t.trim(); save(); pxFillLibrary(); }
}
function pxReplace(id){
  var e = pxData()[id]; if (!e) return;
  if (!confirm("Choose the new PDF file. Your notes stay, but if the pages changed, check that each note is still on the right page.")) return;
  pxChoose(false, async function(files){
    var f = files[0];
    try {
      await pxPut(id, f);
      e.fn = f.name; e.sz = f.size; e.total = 0; save();
      if (PX.id === id) pxLeave();
      pxMsg("File replaced. Your notes were kept.");
    } catch (x) { pxMsg("The file could not be saved: " + errTxt(x)); }
    pxFillLibrary();
  });
}
function pxRemove(id){
  var e = pxData()[id]; if (!e) return;
  var n = pxNoteCount(e);
  if (!confirm("Remove “" + e.t + "” from the library?" + (n ? "\n\nYour " + n + " page note" + (n === 1 ? "" : "s") + " for it will be deleted too." : ""))) return;
  pxDel(id).catch(function(){});
  delete pxData()[id]; save(); pxFillLibrary();
}

/* ---------- 6. the viewer page (pinch zoom, double-tap zoom, fullscreen, like a PDF app) ---------- */
function pxViewerHTML(){
  var e = pxData()[V.id];
  if (!e) return '<button class="back" onclick="go(\'pdf\')">‹ Library</button><p class="sub">This PDF is no longer in the library.</p>';
  var sz = 1; try { sz = +localStorage.getItem("px_nsz"); if (!(sz >= 0 && sz <= 2) || isNaN(sz)) sz = 1; } catch (x) {}
  return '<div class="pxlay" id="pxlay">' +
    '<div class="pxhead"><button class="back" onclick="go(\'pdf\')">‹ Library</button><div class="pxtitle">' + esc(e.t) + '</div></div>' +
    '<div class="pxbar">' +
      '<button onclick="pxPrev()" aria-label="Previous page">◀</button>' +
      '<input id="pxpg" type="number" min="1" inputmode="numeric" onchange="pxJump(this.value)"><span id="pxtot">/ …</span>' +
      '<button onclick="pxNext()" aria-label="Next page">▶</button>' +
      '<button onclick="pxZoom(-1)" aria-label="Zoom out">−</button><button onclick="pxZoom(0)" aria-label="Fit page">Fit</button><button onclick="pxZoom(1)" aria-label="Zoom in">＋</button>' +
      '<button onclick="pxFull()" aria-label="Fullscreen">⛶</button>' +
    '</div>' +
    '<div class="pxfs" id="pxfs"><div class="pxview" id="pxview"><div class="pxstage" id="pxstage"><canvas id="pxc"></canvas></div>' +
      '<div class="pxout" id="pxout" style="display:none">⚠ Outdated page · see my note</div>' +
      '<div class="pxstat" id="pxstat">Opening…</div>' +
      '<div class="pxchrome" id="pxchrome"><div class="pxctop"><span id="pxcpg">1 / …</span><span><button onclick="pxNoteFromFull()">📝 Note</button><button onclick="pxFull()">✕ Close</button></span></div>' +
      '<div class="pxhint">Pinch or double-tap to zoom · swipe or tap the edges to turn pages</div></div>' +
    '</div></div>' +
    '<div class="pxnote pxn' + sz + '" id="pxnotep">' +
      '<div class="pxnh"><label for="pxnt">📝 My updated note · page <b id="pxnp">1</b></label>' +
        '<label class="pxck"><input type="checkbox" id="pxoc" onchange="pxOutdated(this.checked)"> ⚠ Outdated</label>' +
        '<span class="pxnbtn"><button onclick="pxToggleList()" aria-label="Pages with notes">📋</button><button onclick="pxCopyNotes()" aria-label="Copy all my notes">📤</button><button onclick="pxNoteSize()" aria-label="Change the size of the note box">⇕</button></span></div>' +
      '<textarea id="pxnt" placeholder="Write what is new or different from this page…" oninput="pxNoteInput(this)" onblur="pxFlush()"></textarea>' +
      '<div class="pxns" id="pxns"></div>' +
    '</div>' +
    '<div id="pxlistbox"></div>' +
  '</div>';
}

/* the layout fills the screen above the bottom bar, so the PDF and my note are always seen together */
function pxNavH(){ var n = document.getElementById("nav"); return (n && n.offsetHeight) || 0; }
function pxVV(){                                 // keep the note box above the keyboard while typing
  var lay = document.getElementById("pxlay"); if (!lay) return;
  var vv = window.visualViewport, nh = pxNavH();
  if (!vv){ lay.style.top = "0px"; lay.style.bottom = nh + "px"; return; }
  var kb = Math.max(0, (window.innerHeight || vv.height) - vv.height - vv.offsetTop);
  if (kb > 80){ lay.style.top = vv.offsetTop + "px"; lay.style.bottom = kb + "px"; }
  else { lay.style.top = "0px"; lay.style.bottom = nh + "px"; }
}
function pxSizeChanged(){                        // the window got a new size (keyboard, note box size, turning the phone)
  if (!PX.pageObj) return;
  var ofs = PX.fs;
  if (!pxMeasure()) return;
  if (Math.abs(PX.fs - ofs) > 0.001){ pxResetView(); pxPaint(); }
  else { pxClamp(); pxPlace(); }
}
function pxEnter(){
  try { document.body.classList.add("pxon"); } catch (e) {}
  pxVV();
  if (window.visualViewport && !PX.vvOn){ PX.vvOn = true; window.visualViewport.addEventListener("resize", pxVV); window.visualViewport.addEventListener("scroll", pxVV); }
  var v = document.getElementById("pxview");
  if (v && window.ResizeObserver){
    if (PX.ro){ try { PX.ro.disconnect(); } catch (e) {} }
    PX.ro = new ResizeObserver(function(){ clearTimeout(PX.roTimer); PX.roTimer = setTimeout(pxSizeChanged, 60); });
    PX.ro.observe(v);
  }
}
function pxNoteSize(){                           // small → big → hidden (only the title row)
  var p = document.getElementById("pxnotep"); if (!p) return;
  var cur = p.classList.contains("pxn2") ? 2 : (p.classList.contains("pxn0") ? 0 : 1), nx = cur === 1 ? 2 : (cur === 2 ? 0 : 1);
  p.classList.remove("pxn0"); p.classList.remove("pxn1"); p.classList.remove("pxn2"); p.classList.add("pxn" + nx);
  try { localStorage.setItem("px_nsz", String(nx)); } catch (e) {}
  setTimeout(pxSizeChanged, 80);
}

async function pxStartViewer(){
  var e = pxData()[V.id], stat = document.getElementById("pxstat");
  if (!e) return;
  if (PX.id === V.id && PX.doc){ pxGestures(); pxShowPage(PX.page, true); return; }   // already open: just redraw
  pxLeave(); pxEnter(); PX.id = V.id;      // (pxLeave also unlocks the page, so lock it again)
  try {
    var lib = await pxLib();
    var blob = await pxGet(V.id);
    if (!blob){ if (stat) stat.innerHTML = "This PDF file is not on this phone any more. Go back and tap “🔄 Replace file” to choose it again. Your notes are safe."; PX.id = null; return; }
    if (PX.id !== V.id) return;
    PX.url = URL.createObjectURL(blob);
    var task = lib.getDocument({ url:PX.url });
    task.onPassword = function(update, reason){ var p = prompt(reason === 2 ? "Wrong password. Try again:" : "This PDF needs a password:"); if (p === null) { task.destroy(); } else update(p); };
    PX.doc = await task.promise;
    PX.total = PX.doc.numPages;
    if (e.total !== PX.total){ e.total = PX.total; }
    e.opened = Date.now(); save();
    var tot = document.getElementById("pxtot"); if (tot) tot.textContent = "/ " + PX.total;
    var inp = document.getElementById("pxpg"); if (inp) inp.max = PX.total;
    pxGestures();
    pxShowPage(Math.max(1, Math.min(PX.total, e.last || 1)), true);
  } catch (err) {
    PX.id = null;
    var s2 = document.getElementById("pxstat");
    if (s2) s2.textContent = "Could not open this PDF: " + ((err && err.message) || err);
  }
}

function pxEntry(){ return PX.id ? pxData()[PX.id] : null; }
function pxNoteOf(n){ var e = pxEntry(); return (e && e.notes && e.notes[n]) || { t:"", o:false }; }

/* where the page sits in its window: size, zoom (s) and position (tx, ty) */
function pxMeasure(){
  var v = document.getElementById("pxview"); if (!v || !PX.pageObj) return false;
  PX.vw = v.clientWidth || 360; PX.vh = v.clientHeight || 500;
  var fit = PX.full ? Math.min(PX.vw / PX.pw, PX.vh / PX.ph) : (PX.vw - 2) / PX.pw;   // fullscreen: the whole page, centred
  PX.fs = fit; PX.w0 = PX.pw * fit; PX.h0 = PX.ph * fit;
  return true;
}
function pxClamp(){
  var w = PX.w0 * PX.s, h = PX.h0 * PX.s;
  PX.tx = w <= PX.vw ? (PX.vw - w) / 2 : Math.min(0, Math.max(PX.vw - w, PX.tx));
  PX.ty = h <= PX.vh ? (PX.vh - h) / 2 : Math.min(0, Math.max(PX.vh - h, PX.ty));
}
function pxPlace(anim){
  var st = document.getElementById("pxstage"); if (!st) return;
  st.style.width = PX.w0 + "px"; st.style.height = PX.h0 + "px";
  if (anim){ st.classList.add("pxanim"); setTimeout(function(){ st.classList.remove("pxanim"); }, 300); }
  st.style.transform = "translate(" + PX.tx + "px," + PX.ty + "px) scale(" + PX.s + ")";
}
function pxResetView(){ PX.s = 1; PX.tx = 0; PX.ty = 0; pxClamp(); pxPlace(); }
async function pxPaint(){                      // draw the page sharply for the current zoom
  var cv = document.getElementById("pxc"), stat = document.getElementById("pxstat");
  if (!PX.pageObj || !cv) return;
  var my = ++PX.rt, dpr = Math.min(window.devicePixelRatio || 1, 2);
  var area = PX.w0 * PX.h0 * dpr * dpr, qmax = Math.max(1, Math.sqrt(12e6 / Math.max(1, area)));   // keep the picture under about 12 megapixels
  var q = Math.min(Math.ceil(Math.max(1, Math.min(PX.s, 6)) * 2) / 2, qmax);
  PX.q = q;
  try {
    var vp = PX.pageObj.getViewport({ scale:PX.fs * dpr * q });
    cv.width = Math.floor(vp.width); cv.height = Math.floor(vp.height);
    if (PX.task){ try { PX.task.cancel(); } catch (x) {} }
    PX.task = PX.pageObj.render({ canvasContext:cv.getContext("2d"), viewport:vp });
    await PX.task.promise;
    if (my === PX.rt && stat) stat.textContent = "";
  } catch (err) {
    if (err && err.name === "RenderingCancelledException") return;
    if (stat) stat.textContent = "Could not draw this page: " + ((err && err.message) || err);
  }
}
function pxSoon(){                              // after a gesture: redraw sharper (or lighter) if needed
  clearTimeout(PX.rtimer);
  PX.rtimer = setTimeout(function(){ if (PX.pageObj && (PX.s > PX.q * 1.02 || PX.s < PX.q / 1.8)) pxPaint(); }, 250);
}
function pxRelayout(){                          // window size changed (fullscreen, turning the phone)
  if (!PX.pageObj || !pxMeasure()) return;
  pxResetView(); pxPaint();
}

async function pxShowPage(n, redraw){
  if (!PX.doc) return;
  n = Math.max(1, Math.min(PX.total, Math.round(+n) || 1));
  if (n !== PX.page) pxFlush();
  var changed = (n !== PX.page) || !PX.pageObj;
  PX.page = n;
  var e = pxEntry(); if (e){ e.last = n; clearTimeout(PX.lastTimer); PX.lastTimer = setTimeout(function(){ save(); }, 800); }
  var inp = document.getElementById("pxpg"); if (inp) inp.value = n;
  var np = document.getElementById("pxnp"); if (np) np.textContent = n;
  var cp = document.getElementById("pxcpg"); if (cp) cp.textContent = n + " / " + PX.total;
  var note = pxNoteOf(n), nt = document.getElementById("pxnt"), oc = document.getElementById("pxoc"), out = document.getElementById("pxout"), ns = document.getElementById("pxns");
  if (nt) nt.value = note.t || "";
  if (oc) oc.checked = !!note.o;
  if (out) out.style.display = note.o ? "block" : "none";
  if (ns) ns.textContent = note.u ? "Updated " + pxDate(note.u) : "";
  var stat = document.getElementById("pxstat");
  if (stat) stat.textContent = "Loading page " + n + "…";
  try {
    var page = await PX.doc.getPage(n);
    if (PX.page !== n) return;
    PX.pageObj = page;
    var vp1 = page.getViewport({ scale:1 }); PX.pw = vp1.width; PX.ph = vp1.height;
    if (!pxMeasure()) return;
    if (changed || redraw){ pxResetView(); }
    await pxPaint();
  } catch (err) {
    if (stat) stat.textContent = "Could not load this page: " + ((err && err.message) || err);
  }
}
function pxPrev(){ pxShowPage(PX.page - 1); }
function pxNext(){ pxShowPage(PX.page + 1); }
function pxJump(v){ pxShowPage(v); }

/* zoom buttons (and double tap) zoom around a point of the window */
function pxZoomAt(s1, x, y, anim){
  s1 = Math.max(1, Math.min(6, s1));
  var cx = (x - PX.tx) / PX.s, cy = (y - PX.ty) / PX.s;     // the spot of the page under that point
  PX.s = s1; PX.tx = x - cx * s1; PX.ty = y - cy * s1;
  pxClamp(); pxPlace(anim); pxSoon();
}
function pxZoom(d){
  if (!PX.pageObj) return;
  if (d === 0){ PX.s = 1; PX.tx = 0; PX.ty = 0; pxClamp(); pxPlace(true); pxSoon(); return; }
  pxZoomAt(PX.s * (d > 0 ? 1.5 : 1 / 1.5), PX.vw / 2, PX.vh / 2, true);
}
function pxDoubleTap(x, y){ pxZoomAt(PX.s < 1.3 ? 2.5 : 1, x, y, true); }

/* fingers: pinch to zoom, drag to move, swipe to turn the page, double tap to zoom, tap the edges in fullscreen */
function pxChrome(on){
  var c = document.getElementById("pxchrome"); if (!c) return;
  clearTimeout(PX.chromeTimer);
  if (on){ c.classList.add("show"); PX.chromeTimer = setTimeout(function(){ c.classList.remove("show"); }, 3200); }
  else c.classList.remove("show");
}
function pxSingleTap(x){
  if (!PX.full) return;
  if (PX.s <= 1.02 && x < PX.vw * 0.18){ pxPrev(); return; }
  if (PX.s <= 1.02 && x > PX.vw * 0.82){ pxNext(); return; }
  var c = document.getElementById("pxchrome"); pxChrome(!(c && c.classList.contains("show")));
}
function pxGestures(){
  var v = document.getElementById("pxview"); if (!v || v._px) return; v._px = 1;
  var P = {}, g = null, ps = false, lastTap = 0, lastX = 0, lastY = 0, tapTimer = 0;   // ps: a pinch happened since the first finger touched
  function rel(e){ var r = v.getBoundingClientRect(); return { x:e.clientX - r.left, y:e.clientY - r.top }; }
  function ids(){ return Object.keys(P); }
  function begin(){
    var k = ids(); g = { n:k.length, s0:PX.s, tx0:PX.tx, ty0:PX.ty, pinched:false };
    if (k.length >= 2){
      var a = P[k[0]], b = P[k[1]];
      g.d0 = Math.hypot(a.x - b.x, a.y - b.y) || 1; g.m0 = { x:(a.x + b.x) / 2, y:(a.y + b.y) / 2 };
      g.c = { x:(g.m0.x - PX.tx) / PX.s, y:(g.m0.y - PX.ty) / PX.s };
    } else if (k.length === 1){ g.a0 = { x:P[k[0]].x, y:P[k[0]].y }; }
  }
  v.addEventListener("pointerdown", function(e){
    if (!PX.pageObj) return;
    try { v.setPointerCapture(e.pointerId); } catch (x) {}
    var p = rel(e); P[e.pointerId] = { x:p.x, y:p.y, sx:p.x, sy:p.y, t:Date.now() };
    begin();
  });
  v.addEventListener("pointermove", function(e){
    var q = P[e.pointerId]; if (!q || !g) return;
    var p = rel(e); q.x = p.x; q.y = p.y;
    var k = ids();
    if (k.length >= 2 && g.d0){
      var a = P[k[0]], b = P[k[1]], d = Math.hypot(a.x - b.x, a.y - b.y) || 1, m = { x:(a.x + b.x) / 2, y:(a.y + b.y) / 2 };
      g.pinched = true; ps = true;
      PX.s = Math.max(1, Math.min(6, g.s0 * d / g.d0));
      PX.tx = m.x - g.c.x * PX.s; PX.ty = m.y - g.c.y * PX.s;
      pxClamp(); pxPlace();
    } else if (k.length === 1 && g.a0){
      PX.tx = g.tx0 + (q.x - g.a0.x); PX.ty = g.ty0 + (q.y - g.a0.y);
      pxClamp(); pxPlace();
    }
  });
  function up(e){
    var q = P[e.pointerId]; delete P[e.pointerId];
    if (!q) return;
    var left = ids().length;
    if (ps){ if (left === 0){ ps = false; g = null; pxSoon(); } else begin(); return; }   // after a pinch, lifting a finger is never a tap or a swipe
    if (left > 0){ begin(); return; }
    var dx = q.x - q.sx, dy = q.y - q.sy, dt = Date.now() - q.t, moved = Math.hypot(dx, dy);
    g = null;
    if (e.type === "pointercancel"){ pxSoon(); return; }
    if (moved < 10 && dt < 350){
      var now = Date.now();
      if (now - lastTap < 320 && Math.hypot(q.x - lastX, q.y - lastY) < 40){ clearTimeout(tapTimer); lastTap = 0; pxDoubleTap(q.x, q.y); }
      else { lastTap = now; lastX = q.x; lastY = q.y; clearTimeout(tapTimer); tapTimer = setTimeout(function(){ pxSingleTap(lastX); }, 320); }
    } else if (PX.s <= 1.02 && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5 && dt < 700){
      if (dx < 0) pxNext(); else pxPrev();
    } else pxSoon();
  }
  v.addEventListener("pointerup", up);
  v.addEventListener("pointercancel", up);
  v.addEventListener("wheel", function(e){
    if (!PX.pageObj) return;
    e.preventDefault();
    var p = rel(e);
    if (e.ctrlKey) pxZoomAt(PX.s * (e.deltaY < 0 ? 1.15 : 1 / 1.15), p.x, p.y, false);
    else { PX.ty -= e.deltaY; pxClamp(); pxPlace(); pxSoon(); }
  }, { passive:false });
}

/* fullscreen: the page centred on the whole screen */
function pxSetFull(on, css){
  var el = document.getElementById("pxfs"); if (!el) return;
  PX.full = on; PX.cssFull = !!(on && css);
  if (on) el.classList.add("pxfull"); else el.classList.remove("pxfull");
  if (on && css) el.classList.add("pxcss"); else el.classList.remove("pxcss");
  if (on){ try { window.scrollTo(0, 0); } catch (e) {} pxChrome(true); } else pxChrome(false);
  setTimeout(pxRelayout, 90);
}
function pxFull(){
  var el = document.getElementById("pxfs"); if (!el) return;
  if (PX.full){
    if (document.fullscreenElement){ try { document.exitFullscreen(); } catch (e) {} }
    pxSetFull(false); return;
  }
  if (el.requestFullscreen){
    var r = el.requestFullscreen();
    if (r && r.then) r.then(function(){ pxSetFull(true); }, function(){ pxSetFull(true, true); }); else pxSetFull(true);
  } else pxSetFull(true, true);
}
function pxNoteFromFull(){
  if (PX.full) pxFull();
  setTimeout(function(){ var t = document.getElementById("pxnt"); if (t){ try { t.scrollIntoView({ block:"center" }); t.focus(); } catch (e) {} } }, 350);
}
document.addEventListener("fullscreenchange", function(){
  if (!document.fullscreenElement && PX.full && !PX.cssFull){ PX.full = false; var el = document.getElementById("pxfs"); if (el) el.classList.remove("pxfull"); pxChrome(false); setTimeout(pxRelayout, 90); }
});
window.addEventListener("resize", function(){ clearTimeout(PX.resizeTimer); PX.resizeTimer = setTimeout(function(){ pxVV(); pxSizeChanged(); }, 150); });

/* ---------- 7. my note on a page ---------- */
function pxNoteInput(el){
  PX.noteBusy = { page:PX.page, t:el.value };
  var ns = document.getElementById("pxns"); if (ns) ns.textContent = "…";
  clearTimeout(PX.noteTimer); PX.noteTimer = setTimeout(pxFlush, 700);
}
function pxStore(page, t, o){
  var e = pxEntry(); if (!e) return true;
  if (!e.notes) e.notes = {};
  var cur = e.notes[page] || { t:"", o:false };
  if (t !== null) cur.t = t;
  if (o !== null) cur.o = !!o;
  if (!(cur.t || "").trim() && !cur.o) delete e.notes[page];
  else { cur.u = Date.now(); e.notes[page] = cur; }
  return save();
}
function pxFlush(){
  clearTimeout(PX.noteTimer);
  var b = PX.noteBusy; PX.noteBusy = null;
  if (!b) return;
  var good = pxStore(b.page, b.t, null);
  var ns = document.getElementById("pxns"); if (ns && b.page === PX.page) ns.textContent = good ? "Saved ✓" : "Not saved (storage full)";
}
function pxOutdated(on){
  pxFlush();
  var good = pxStore(PX.page, null, on);
  var out = document.getElementById("pxout"); if (out) out.style.display = on ? "block" : "none";
  var ns = document.getElementById("pxns"); if (ns) ns.textContent = good ? "Saved ✓" : "Not saved (storage full)";
}
function pxToggleList(){
  PX.list = !PX.list;
  var box = document.getElementById("pxlistbox"); if (!box) return;
  if (!PX.list){ box.innerHTML = ""; return; }
  pxFlush();
  var e = pxEntry(), notes = (e && e.notes) || {}, pages = Object.keys(notes).map(Number).sort(function(a, b){ return a - b; });
  if (!pages.length){ box.innerHTML = '<div class="card"><p class="sub">No notes yet. Write one under any page.</p></div>'; return; }
  box.innerHTML = '<div class="card"><h3 style="margin:0 0 6px">Pages with notes <span style="float:right;font-weight:400;font-size:13px" onclick="pxToggleList()">✕ close</span></h3>' + pages.map(function(p){
    var n = notes[p], txt = (n.t || "").trim().replace(/\s+/g, " ");
    return '<div class="pxrow" onclick="pxGoList(' + p + ')"><b>Page ' + p + '</b>' + (n.o ? ' <span class="pxflag">⚠ outdated</span>' : '') + '<div class="sub" style="margin:2px 0 0">' + esc(txt.length > 90 ? txt.slice(0, 90) + "…" : (txt || "(no text)")) + '</div></div>';
  }).join("") + '</div>';
}
function pxGoList(p){ PX.list = false; var box = document.getElementById("pxlistbox"); if (box) box.innerHTML = ""; pxShowPage(p); window.scrollTo(0, 0); }
function pxNotesText(){
  var e = pxEntry(); if (!e) return "";
  pxFlush();
  var notes = e.notes || {}, pages = Object.keys(notes).map(Number).sort(function(a, b){ return a - b; });
  return e.t + "\nMy updated notes\n\n" + pages.map(function(p){ var n = notes[p]; return "Page " + p + (n.o ? " (outdated page)" : "") + ":\n" + ((n.t || "").trim() || "(marked outdated)"); }).join("\n\n");
}
function pxCopyNotes(){
  var t = pxNotesText();
  if (!t || t.indexOf("Page ") < 0){ toast("No notes to copy yet."); return; }
  try { navigator.clipboard.writeText(t).then(function(){ toast("All your notes for this PDF are copied."); }, function(){ toast("Could not copy."); }); }
  catch (e) { toast("Could not copy."); }
}

/* ---------- 8. cleaning up when you leave the viewer ---------- */
function pxLeave(){
  try { pxFlush(); } catch (e) {}
  clearTimeout(PX.lastTimer); if (PX.id) { try { save(); } catch (e) {} }
  if (PX.task){ try { PX.task.cancel(); } catch (e) {} PX.task = null; }
  if (PX.doc){ try { PX.doc.destroy(); } catch (e) {} PX.doc = null; }
  if (PX.url){ try { URL.revokeObjectURL(PX.url); } catch (e) {} PX.url = null; }
  if (PX.full){ if (document.fullscreenElement){ try { document.exitFullscreen(); } catch (e) {} } PX.full = false; PX.cssFull = false; }
  clearTimeout(PX.rtimer); clearTimeout(PX.chromeTimer); clearTimeout(PX.roTimer);
  if (PX.ro){ try { PX.ro.disconnect(); } catch (e) {} PX.ro = null; }
  try { document.body.classList.remove("pxon"); } catch (e) {}
  PX.id = null; PX.list = false; PX.s = 1; PX.tx = 0; PX.ty = 0; PX.page = 1; PX.total = 0; PX.pageObj = null;
}
window.addEventListener("pagehide", function(){ try { pxFlush(); } catch (e) {} });

/* ---------- 9. looks (uses the app's own colours) ---------- */
(function(){
  var st = document.createElement("style");
  st.textContent =
    "body.pxon #sb,body.pxon #ctb,body.pxon #sbub{display:none!important}" +
    ".pxlay{position:fixed;left:0;right:0;top:0;bottom:60px;z-index:35;max-width:720px;margin:0 auto;box-sizing:border-box;background:var(--bg);display:flex;flex-direction:column;padding:calc(env(safe-area-inset-top,0px) + 6px) 10px 6px;overflow:hidden}" +
    ".pxhead{flex:none;display:flex;align-items:center;gap:8px}.pxhead .back{margin:0;padding:6px 6px;flex:none}" +
    ".pxtitle{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:700;font-size:15px}" +
    ".pxbar{flex:none;display:flex;align-items:center;gap:5px;flex-wrap:wrap;margin:6px 0}" +
    ".pxbar button{min-width:40px;height:38px;border-radius:11px;border:1px solid var(--line);background:var(--card,#2a2724);color:var(--tx);font-size:15px;font-weight:600;padding:0 8px}" +
    ".pxbar input{width:56px;height:38px;text-align:center;border-radius:11px;border:1px solid var(--line);background:var(--card,#2a2724);color:var(--tx);font-size:15px}" +
    ".pxbar span{color:var(--mu);font-size:14px}" +
    ".pxfs{position:relative;flex:1 1 auto;min-height:150px;display:flex;flex-direction:column;background:#1b1a19;border-radius:10px;border:1px solid var(--line);overflow:hidden}" +
    ".pxview{position:relative;flex:1 1 auto;min-height:0;overflow:hidden;touch-action:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}" +
    ".pxstage{position:absolute;left:0;top:0;transform-origin:0 0;will-change:transform;background:#fff;box-shadow:0 2px 14px rgba(0,0,0,.6)}" +
    ".pxstage.pxanim{transition:transform .26s ease-out}" +
    ".pxstage canvas{display:block;width:100%;height:100%}" +
    ".pxfs.pxfull,.pxfs.pxcss{border:0;border-radius:0;background:#000}" +
    ".pxfs.pxcss{position:fixed;left:0;top:0;right:0;bottom:0;z-index:90}" +
    ".pxfs.pxfull .pxview,.pxfs.pxcss .pxview{height:100vh;width:100vw;flex:none}" +
    ".pxout{position:absolute;left:8px;top:8px;z-index:3;background:#b3261e;color:#fff;font:700 12px system-ui,sans-serif;padding:4px 10px;border-radius:10px;box-shadow:0 2px 6px rgba(0,0,0,.5);pointer-events:none}" +
    ".pxfull .pxout,.pxcss .pxout{top:calc(env(safe-area-inset-top,0px) + 56px)}" +
    ".pxstat{position:absolute;left:0;right:0;bottom:8px;text-align:center;color:#ddd;font:13px system-ui,sans-serif;pointer-events:none;z-index:3}" +
    ".pxchrome{display:none;position:absolute;left:0;top:0;right:0;bottom:0;pointer-events:none;opacity:0;transition:opacity .2s;z-index:4}" +
    ".pxfull .pxchrome,.pxcss .pxchrome{display:block}.pxchrome.show{opacity:1}" +
    ".pxctop{position:absolute;left:0;right:0;top:0;display:flex;justify-content:space-between;align-items:center;gap:8px;padding:calc(env(safe-area-inset-top,0px) + 8px) 12px 22px;background:linear-gradient(rgba(0,0,0,.75),transparent);color:#fff;font:600 15px system-ui,sans-serif}" +
    ".pxctop button{pointer-events:auto;height:40px;border-radius:20px;border:0;background:rgba(255,255,255,.2);color:#fff;font:600 14px system-ui,sans-serif;padding:0 14px;margin-left:6px}" +
    ".pxhint{position:absolute;left:0;right:0;bottom:calc(env(safe-area-inset-bottom,0px) + 14px);text-align:center;color:#ddd;font:12px system-ui,sans-serif;text-shadow:0 1px 3px #000}" +
    ".pxnote{flex:0 0 32%;min-height:118px;margin-top:8px;display:flex;flex-direction:column;background:var(--card,#2a2724);border:1px solid var(--line);border-radius:12px;padding:8px 10px;box-sizing:border-box}" +
    ".pxnote.pxn2{flex-basis:56%}.pxnote.pxn0{flex:0 0 auto;min-height:0}.pxnote.pxn0 textarea,.pxnote.pxn0 .pxns{display:none}" +
    ".pxnh{flex:none;display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px}" +
    ".pxnh label{font-size:13px;font-weight:700;margin:0}.pxnh .pxck{font-weight:600;font-size:12px}.pxnh .pxck input{width:auto;margin-right:4px}" +
    ".pxnbtn{margin-left:auto;display:flex;gap:5px}.pxnbtn button{height:34px;min-width:38px;border-radius:10px;border:1px solid var(--line);background:#1c1a18;color:var(--tx);font-size:15px;padding:0 8px}" +
    ".pxnote textarea{flex:1 1 auto;min-height:0;width:100%;border-radius:10px;border:1px solid var(--line);background:#14110f;color:var(--tx);padding:8px;font:14px/1.4 system-ui,sans-serif;resize:none;box-sizing:border-box}" +
    ".pxns{flex:none;font-size:11px;color:#7fc99a;min-height:14px;margin-top:3px}" +
    "#pxlistbox{position:absolute;left:10px;right:10px;top:96px;max-height:55%;overflow:auto;z-index:6}#pxlistbox .card{margin:0;box-shadow:0 8px 24px rgba(0,0,0,.65)}" +
    ".pxrow{padding:9px 4px;border-bottom:1px solid var(--line);cursor:pointer}.pxrow:last-child{border-bottom:0}" +
    ".pxflag{color:#ff8a80;font-size:12px;font-weight:700}";
  document.head.appendChild(st);
})();

/* ---------- 10. show the PDF card every time ----------
   The app draws its first page the moment it starts, which is just BEFORE this file has loaded.
   So that first Home page has no PDF card. Here we draw Home once more as soon as this file is ready. */
function pxEnsureCard(){
  try {
    var a = document.getElementById("app");
    if (V && V.t === "home" && a && a.innerHTML.indexOf("PDF library") < 0) render();
  } catch (e) {}
}
pxEnsureCard();
window.addEventListener("load", pxEnsureCard);
setTimeout(pxEnsureCard, 600);
