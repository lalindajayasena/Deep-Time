/* =====================================================================
   Deep Time: PDF library, PDF viewer and "my updated note" on every page
   Load this file AFTER the main script of index.html:
       <script src="pdf-notes.js"></script>
   Nothing in index.html is changed. This file adds:
     - a "PDF library" card at the bottom of the Home page
     - a PDF library page (add, open, rename, replace, remove)
     - a PDF viewer (next/previous page, jump to page, zoom)
     - pinch-to-zoom, double-tap-to-zoom and fullscreen
     - a note box under every page + an "outdated page" mark
     - a list of all pages that have notes, and "copy my notes"
   Your notes are saved inside Deep Time's own data (D.pdf), so they are
   part of "Save my progress" and the automatic Google Drive saving.
   The PDF files stay on this phone (they are too big for the backup).
   ===================================================================== */

var PX_CDN = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/";
var PX = { id:null, doc:null, url:null, page:1, total:0, zoom:1, task:null, noteTimer:0, noteBusy:null, lastTimer:0, list:false };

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
  if (V.t === "pdf"){ if (V.id) pxStartViewer(); else pxFillLibrary(); }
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

/* ---------- 6. the viewer page ---------- */
function pxViewerHTML(){
  var e = pxData()[V.id];
  if (!e) return '<button class="back" onclick="go(\'pdf\')">‹ Library</button><p class="sub">This PDF is no longer in the library.</p>';
  return '<button class="back" onclick="go(\'pdf\')">‹ Library</button>' +
    '<div class="pxtitle">' + esc(e.t) + '</div>' +
    '<div class="pxbar">' +
      '<button onclick="pxPrev()" aria-label="Previous page">◀</button>' +
      '<input id="pxpg" type="number" min="1" inputmode="numeric" onchange="pxJump(this.value)"><span id="pxtot">/ …</span>' +
      '<button onclick="pxNext()" aria-label="Next page">▶</button>' +
      '<button onclick="pxZoom(-1)" aria-label="Zoom out">−</button><button onclick="pxZoom(0)" aria-label="Fit width">Fit</button><button onclick="pxZoom(1)" aria-label="Zoom in">＋</button>' +
      '<button onclick="pxFull()" aria-label="Fullscreen">⛶</button>' +
    '</div>' +
    '<div class="pxwrap" id="pxwrap"><canvas id="pxc"></canvas><div class="pxout" id="pxout" style="display:none">⚠ Outdated page · see my note</div><div class="pxstat" id="pxstat">Opening…</div></div>' +
    '<div class="card pxnote"><label for="pxnt">📝 My updated note for page <b id="pxnp">1</b></label>' +
      '<label class="pxck"><input type="checkbox" id="pxoc" onchange="pxOutdated(this.checked)"> ⚠ This page is outdated</label>' +
      '<textarea id="pxnt" rows="5" placeholder="Write what is new or different from this page…" oninput="pxNoteInput(this)" onblur="pxFlush()"></textarea>' +
      '<div class="pxns" id="pxns"></div></div>' +
    '<div class="pxtools"><button class="btn g" onclick="pxToggleList()">📋 Pages with notes</button><button class="btn g" onclick="pxCopyNotes()">📤 Copy all my notes</button></div>' +
    '<div id="pxlistbox"></div>';
}

async function pxStartViewer(){
  var e = pxData()[V.id], stat = document.getElementById("pxstat");
  if (!e) return;
  if (PX.id === V.id && PX.doc){ pxShowPage(PX.page, true); return; }   // already open: just redraw
  pxLeave(); PX.id = V.id;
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
    pxSwipe();
    pxShowPage(Math.max(1, Math.min(PX.total, e.last || 1)), true);
  } catch (err) {
    PX.id = null;
    var s2 = document.getElementById("pxstat");
    if (s2) s2.textContent = "Could not open this PDF: " + ((err && err.message) || err);
  }
}

function pxEntry(){ return PX.id ? pxData()[PX.id] : null; }
function pxNoteOf(n){ var e = pxEntry(); return (e && e.notes && e.notes[n]) || { t:"", o:false }; }

async function pxShowPage(n, redraw){
  if (!PX.doc) return;
  n = Math.max(1, Math.min(PX.total, Math.round(+n) || 1));
  if (n !== PX.page || redraw){ if (n !== PX.page) pxFlush(); }
  PX.page = n;
  var e = pxEntry(); if (e){ e.last = n; clearTimeout(PX.lastTimer); PX.lastTimer = setTimeout(function(){ save(); }, 800); }
  var inp = document.getElementById("pxpg"); if (inp) inp.value = n;
  var np = document.getElementById("pxnp"); if (np) np.textContent = n;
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
    var wrap = document.getElementById("pxwrap"), cv = document.getElementById("pxc");
    if (!wrap || !cv) return;
    var vp1 = page.getViewport({ scale:1 });
    var fit = Math.max(120, wrap.clientWidth - 2) / vp1.width, css = fit * PX.zoom;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var vp = page.getViewport({ scale:css * dpr });
    cv.style.transform = "";
    cv.width = Math.floor(vp.width); cv.height = Math.floor(vp.height);
    cv.style.width = Math.floor(vp.width / dpr) + "px"; cv.style.height = Math.floor(vp.height / dpr) + "px";
    if (PX.task){ try { PX.task.cancel(); } catch (x) {} }
    PX.task = page.render({ canvasContext:cv.getContext("2d"), viewport:vp });
    await PX.task.promise;
    if (stat) stat.textContent = "";
  } catch (err) {
    if (err && err.name === "RenderingCancelledException") return;
    if (stat) stat.textContent = "Could not draw this page: " + ((err && err.message) || err);
  }
}
function pxPrev(){ pxShowPage(PX.page - 1); }
function pxNext(){ pxShowPage(PX.page + 1); }
function pxJump(v){ pxShowPage(v); }
function pxZoom(d){ PX.zoom = d === 0 ? 1 : Math.max(1, Math.min(4, PX.zoom + d * 0.5)); pxShowPage(PX.page, true); }

/* ---------- fullscreen ---------- */
function pxFull(){
  var w = document.getElementById("pxwrap"); if (!w) return;
  var d = document;
  var isFs = d.fullscreenElement || d.webkitFullscreenElement;
  try {
    if (!isFs){
      var el = w;
      (el.requestFullscreen || el.webkitRequestFullscreen || el.msRequestFullscreen).call(el);
    } else {
      (d.exitFullscreen || d.webkitExitFullscreen || d.msExitFullscreen).call(d);
    }
  } catch (e) { toast && toast("Fullscreen is not available in this browser."); }
}

/* ---------- gestures: swipe page, pinch zoom, double-tap zoom ---------- */
function pxSwipe(){
  var w = document.getElementById("pxwrap"); if (!w || w._px) return; w._px = 1;
  var x0 = 0, y0 = 0, pinch0 = 0, zoom0 = 1, zNow = 1, lastTap = 0;
  function d2(t){ var dx = t[0].clientX - t[1].clientX, dy = t[0].clientY - t[1].clientY; return Math.sqrt(dx * dx + dy * dy); }
  w.addEventListener("touchstart", function(e){
    if (e.touches.length === 2){ pinch0 = d2(e.touches); zoom0 = PX.zoom; zNow = PX.zoom; }
    else if (e.touches.length === 1){ x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }
  }, { passive:true });
  w.addEventListener("touchmove", function(e){
    if (e.touches.length === 2 && pinch0){
      zNow = Math.max(1, Math.min(4, zoom0 * d2(e.touches) / pinch0));
      var cv = document.getElementById("pxc");
      if (cv){ cv.style.transform = "scale(" + (zNow / PX.zoom) + ")"; cv.style.transformOrigin = "center center"; }
    }
  }, { passive:true });
  w.addEventListener("touchend", function(e){
    if (pinch0 && e.touches.length === 0){
      pinch0 = 0;
      if (Math.abs(zNow - PX.zoom) > 0.05){ PX.zoom = zNow; pxShowPage(PX.page, true); }
      return;
    }
    if (e.changedTouches.length === 1 && e.touches.length === 0 && !pinch0){
      var t = e.changedTouches[0], dx = t.clientX - x0, dy = t.clientY - y0, now = Date.now();
      if (Math.abs(dx) < 12 && Math.abs(dy) < 12){
        if (now - lastTap < 300){ PX.zoom = PX.zoom > 1 ? 1 : 2; pxShowPage(PX.page, true); lastTap = 0; }
        else { lastTap = now; }
        return;
      }
      if (PX.zoom <= 1 && Math.abs(dx) > 70 && Math.abs(dy) < 50){ if (dx < 0) pxNext(); else pxPrev(); }
    }
  }, { passive:true });
}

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
  box.innerHTML = '<div class="card"><h3 style="margin:0 0 6px">Pages with notes</h3>' + pages.map(function(p){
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
  PX.id = null; PX.list = false; PX.zoom = 1; PX.page = 1; PX.total = 0;
}
window.addEventListener("pagehide", function(){ try { pxFlush(); } catch (e) {} });

/* ---------- 9. looks (uses the app's own colours) ---------- */
(function(){
  var st = document.createElement("style");
  st.textContent =
    ".pxtitle{font-weight:700;font-size:16px;margin:6px 0 8px}" +
    ".pxbar{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:8px}" +
    ".pxbar button{min-width:42px;height:42px;border-radius:12px;border:1px solid var(--line);background:var(--card,#2a2724);color:var(--tx);font-size:15px;font-weight:600}" +
    ".pxbar input{width:62px;height:42px;text-align:center;border-radius:12px;border:1px solid var(--line);background:var(--card,#2a2724);color:var(--tx);font-size:15px}" +
    ".pxbar span{color:var(--mu);font-size:14px}" +
    ".pxwrap{position:relative;overflow:auto;max-height:78vh;background:#1b1a19;border-radius:10px;border:1px solid var(--line);-webkit-overflow-scrolling:touch;touch-action:pan-x pan-y}" +
    ".pxwrap canvas{display:block;background:#fff;margin:0 auto}" +
    ".pxwrap:fullscreen{max-height:100vh;height:100vh;border-radius:0;border:0}" +
    ".pxwrap:-webkit-full-screen{max-height:100vh;height:100vh;border-radius:0;border:0}" +
    ".pxout{position:absolute;left:8px;top:8px;background:#b3261e;color:#fff;font:700 12px system-ui,sans-serif;padding:4px 10px;border-radius:10px;box-shadow:0 2px 6px rgba(0,0,0,.5)}" +
    ".pxstat{position:absolute;left:0;right:0;bottom:8px;text-align:center;color:#ddd;font:13px system-ui,sans-serif;pointer-events:none}" +
    ".pxnote{margin-top:10px}.pxnote label{display:block;font-size:13px;font-weight:700;margin-bottom:6px}" +
    ".pxnote .pxck{font-weight:600;margin:4px 0 8px}.pxnote .pxck input{width:auto;margin-right:6px}" +
    ".pxnote textarea{width:100%;min-height:110px;border-radius:10px;border:1px solid var(--line);background:#14110f;color:var(--tx);padding:9px;font:14px/1.45 system-ui,sans-serif;resize:vertical}" +
    ".pxns{font-size:11px;color:#7fc99a;min-height:14px;margin-top:4px}" +
    ".pxtools{display:flex;gap:8px;flex-wrap:wrap;margin:8px 0}.pxtools .btn{flex:1}" +
    ".pxrow{padding:9px 4px;border-bottom:1px solid var(--line);cursor:pointer}.pxrow:last-child{border-bottom:0}" +
    ".pxflag{color:#ff8a80;font-size:12px;font-weight:700}";
  document.head.appendChild(st);
})();
