/* BNK Python Practical Lab - progress tracking, bookmarks, notes and the "My progress" dashboard.
   Loaded after script.js. script.js tells this file what happens through window.BNKLearn.
   This data is stored apart from the student's files, so it can never damage them. */
(function () {
  "use strict";
  const KEY = "bnk.learn.v1";
  const blank = () => ({ prog: {}, files: {}, stars: {}, lines: {}, notes: {}, days: [], runs: 0 });

  /* ---------- Saved data (localStorage + IndexedDB, like the project) ---------- */
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k); // a file may be called "constructor"
  function clean(d) {
    const out = blank();
    if (d && typeof d === "object") for (const k in out) if (d[k] && typeof d[k] === typeof out[k]) out[k] = d[k];
    return out;
  }
  let data = blank(), loadedTs = 0;
  try {
    data = clean(JSON.parse(localStorage.getItem(KEY)));
    loadedTs = parseInt(localStorage.getItem(KEY + ".ts"), 10) || 0;
  } catch (_) {}

  let timer = 0, pending = false, changes = 0;
  function write() {
    clearTimeout(timer); pending = false;
    const json = JSON.stringify(data), ts = Date.now();
    let lsOk = true;
    try { localStorage.setItem(KEY, json); localStorage.setItem(KEY + ".ts", String(ts)); } catch (_) { lsOk = false; }
    idbPut(KEY, { ts, json }).then(() => noteState("Saved"), () => noteState(lsOk ? "Saved" : "Not saved: storage is full"));
  }
  function save() { changes++; pending = true; clearTimeout(timer); timer = setTimeout(write, 300); }
  function flush() { if (pending) write(); }
  const flushFiles = window.bnkFlush;
  window.bnkFlush = () => { if (flushFiles) flushFiles(); flush(); };
  addEventListener("pagehide", flush);
  addEventListener("blur", flush);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush(); });

  /* ---------- Practicals ---------- */
  let catalog = [];                       // [{ title, items: [{ id, title, code }] }]
  const allItems = () => catalog.flatMap(t => t.items);
  const itemById = id => allItems().find(i => i.id === id);
  const idOf = name => (has(data.files, name) ? data.files[name] : null);
  const linesOf = name => (has(data.lines, name) ? data.lines[name] : []);
  const prog = id => data.prog[id] || (data.prog[id] = { opened: 0, done: 0, runs: 0, last: 0 });
  const statusOf = id => { const p = data.prog[id]; return !p || !(p.opened || p.done) ? "new" : p.done ? "done" : "open"; };
  const slug = title => title.replace(/\W+/g, "_").replace(/^_|_$/g, "").toLowerCase();

  function link(name, id) {
    data.files[name] = id;
    const p = prog(id); p.opened = p.opened || Date.now(); p.last = Date.now(); p.file = name;
    save();
  }
  function openPractical(id) {
    const it = itemById(id); if (!it) return;
    const mine = Object.keys(data.files).filter(n => data.files[n] === id && has(project.files, n));
    let name = mine.includes(prog(id).file) ? prog(id).file : mine[mine.length - 1];
    if (!name) { name = uniqueName(slug(it.title) + ".py"); makeFile(name, it.code); }
    link(name, id); setActive(name);
  }
  function setDone(id, done) {
    const p = prog(id);
    p.done = done ? Date.now() : 0;
    if (done) p.opened = p.opened || Date.now();
    p.last = Date.now(); save(); refreshAll();
  }

  /* ---------- Runs: a practical is completed when it runs without an error ---------- */
  const dayKey = d => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  function onRun(name, code, status) {
    data.runs++;
    const today = dayKey(new Date());
    if (!data.days.includes(today)) data.days.push(today);
    const id = idOf(name);
    if (id) {
      const p = prog(id);
      p.runs++; p.last = Date.now(); p.file = name; p.opened = p.opened || Date.now();
      // a file with nothing but comments runs "successfully" but practises nothing
      if (status === 0 && !p.done && code.split("\n").some(l => l.trim() && !l.trim().startsWith("#"))) {
        p.done = Date.now(); toast("Practical completed \u2713");
      }
    }
    save(); refreshAll();
  }
  function streak() {
    const set = new Set(data.days), d = new Date();
    if (!set.has(dayKey(d))) d.setDate(d.getDate() - 1); // today is not over yet, so yesterday still counts
    let n = 0;
    while (set.has(dayKey(d))) { n++; d.setDate(d.getDate() - 1); }
    return n;
  }

  /* ---------- Line bookmarks ---------- */
  let shownFile = null, shownText = "";
  // keep bookmarks on their line while text is typed or deleted above them
  function shiftLines(name, oldText, newText) {
    const list = linesOf(name); if (!list.length) return;
    const a = oldText.split("\n"), b = newText.split("\n");
    let p = 0, s = 0;
    while (p < a.length && p < b.length && a[p] === b[p]) p++;
    while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
    const seen = new Set();
    data.lines[name] = list.map(m => {
      let i = m.line - 1;
      if (i >= a.length - s) i += b.length - a.length;
      else if (i >= p) i = p + Math.min(i - p, Math.max(0, b.length - p - s - 1));
      i = Math.max(0, Math.min(b.length - 1, i));
      return { line: i + 1, text: b[i] };
    }).filter(m => !seen.has(m.line) && seen.add(m.line));
    save();
  }
  // a program (or a restore) may have rewritten the file: find each bookmarked line again by its text
  function anchorLines(name, text) {
    const list = linesOf(name); if (!list.length) return;
    const t = text.split("\n");
    let moved = false;
    list.forEach(m => {
      if (t[m.line - 1] === m.text) return;
      let best = -1;
      t.forEach((l, i) => { if (l === m.text && (best < 0 || Math.abs(i + 1 - m.line) < Math.abs(best + 1 - m.line))) best = i; });
      const i = best >= 0 ? best : Math.min(m.line, t.length) - 1;
      m.line = i + 1; m.text = t[i]; moved = true;
    });
    if (moved) save();
  }
  function paintGutter() {
    const marks = new Set(linesOf(project.active).map(m => m.line));
    if (!marks.size) return;
    const n = ed.value.split("\n").length;
    let g = ""; for (let i = 1; i <= n; i++) g += (marks.has(i) ? '<b class="bm">' + i + "</b>" : i) + "\n";
    gutter.innerHTML = g;
  }
  // called by script.js after every redraw of the editor
  function onRender() {
    const name = project.active, text = ed.value;
    if (name !== shownFile) anchorLines(name, text);
    else if (text !== shownText) shiftLines(name, shownText, text);
    shownFile = name; shownText = text;
    paintGutter();
    paintTools();
  }
  function toggleLine(line) {
    const name = project.active, t = ed.value.split("\n");
    if (line < 1 || line > t.length) return;
    const list = linesOf(name).slice(), i = list.findIndex(m => m.line === line);
    if (i >= 0) list.splice(i, 1); else list.push({ line, text: t[line - 1] });
    if (list.length) data.lines[name] = list.sort((x, y) => x.line - y.line); else delete data.lines[name];
    save(); refreshEditor();
    toast(i >= 0 ? "Bookmark removed from line " + line : "Line " + line + " bookmarked");
  }
  gutter.addEventListener("mousedown", e => e.preventDefault()); // keep the cursor / keyboard where it is
  gutter.addEventListener("click", e => {
    const top = parseFloat(getComputedStyle(gutter).paddingTop) || 14;
    toggleLine(Math.floor((e.clientY - gutter.getBoundingClientRect().top + gutter.scrollTop - top) / LH()) + 1);
  });

  /* ---------- Toolbar beside the file tabs ---------- */
  const lineBtn = $("lineMarkBtn"), starBtn = $("starBtn"), doneBtn = $("doneBtn");
  function paintTools() {
    const id = idOf(project.active);
    starBtn.hidden = doneBtn.hidden = !id;
    const line = ed.value.slice(0, ed.selectionStart).split("\n").length;
    pressed(lineBtn, linesOf(project.active).some(m => m.line === line), "Bookmark this line", "Remove the bookmark from this line");
    if (!id) return;
    pressed(starBtn, !!data.stars[id], "Bookmark this practical", "Remove this practical from bookmarks");
    pressed(doneBtn, statusOf(id) === "done", "Mark this practical as completed", "Completed. Tap to mark as not completed");
  }
  function pressed(b, on, offLabel, onLabel) {
    b.classList.toggle("on", on); b.setAttribute("aria-pressed", on);
    b.title = on ? onLabel : offLabel; b.setAttribute("aria-label", b.title);
  }
  function toggleStar(id) {
    if (data.stars[id]) delete data.stars[id]; else data.stars[id] = Date.now();
    save(); paintTools();
    toast(data.stars[id] ? "Practical bookmarked" : "Bookmark removed");
  }
  [lineBtn, starBtn, doneBtn].forEach(b => b.addEventListener("mousedown", e => e.preventDefault()));
  lineBtn.onclick = () => toggleLine(ed.value.slice(0, ed.selectionStart).split("\n").length);
  starBtn.onclick = () => toggleStar(idOf(project.active));
  doneBtn.onclick = () => {
    const id = idOf(project.active), done = statusOf(id) !== "done";
    setDone(id, done); toast(done ? "Marked as completed" : "Marked as not completed");
  };
  ["click", "keyup"].forEach(ev => ed.addEventListener(ev, paintTools));

  /* ---------- Notes: one for each practical, or for each file of your own ---------- */
  const noteBox = $("noteText"), noteTab = $("notesTab");
  const noteKeyFor = name => (idOf(name) ? "p:" + idOf(name) : "f:" + name);
  let noteKey = "";
  function noteTitle(key) {
    if (key.startsWith("p:")) { const it = itemById(key.slice(2)); return it ? it.title : (data.notes[key] && data.notes[key].title) || "Practical"; }
    return key.startsWith("o:") ? data.notes[key].title + " (deleted file)" : key.slice(2);
  }
  function noteState(text) { $("noteState").textContent = text; }
  function showNote() {
    const key = noteKeyFor(project.active), text = has(data.notes, key) ? data.notes[key].text : "";
    if (key !== noteKey) noteState("");
    noteKey = key;
    if (noteBox.value !== text) noteBox.value = text;
    $("noteFor").textContent = noteTitle(key);
    noteTab.classList.toggle("has", !!text.trim());
  }
  noteBox.addEventListener("input", () => {
    if (noteBox.value.trim()) data.notes[noteKey] = { text: noteBox.value, ts: Date.now(), title: noteTitle(noteKey) };
    else delete data.notes[noteKey];
    noteTab.classList.toggle("has", !!noteBox.value.trim());
    noteState("Saving\u2026"); save();
  });

  /* ---------- Keeping up with renamed and deleted files ---------- */
  function onRename(from, to) {
    if (has(data.files, from)) {
      const id = data.files[from];
      data.files[to] = id; delete data.files[from];
      if (prog(id).file === from) prog(id).file = to;
    } else if (has(data.notes, "f:" + from)) {
      const old = data.notes["f:" + to], n = data.notes["f:" + from];
      data.notes["f:" + to] = old ? { text: old.text + "\n\n" + n.text, ts: Date.now(), title: to } : n;
      data.notes["f:" + to].title = to;
      delete data.notes["f:" + from];
    }
    if (has(data.lines, from)) { data.lines[to] = data.lines[from]; delete data.lines[from]; }
    if (shownFile === from) shownFile = to;
    save();
  }
  function onDelete(name) {
    // notes are never thrown away with a file: they stay in the dashboard until the student removes them
    if (has(data.notes, "f:" + name)) { data.notes["o:" + Date.now() + ":" + name] = data.notes["f:" + name]; delete data.notes["f:" + name]; }
    delete data.files[name]; delete data.lines[name];
    if (shownFile === name) shownFile = null;
    save();
  }

  /* ---------- Dashboard ---------- */
  const dash = $("dash"), dashBody = $("dashBody");
  const openTopics = new Set();
  let todoOnly = false;
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function btn(cls, text, label, fn) {
    const b = el("button", cls, text); b.type = "button";
    if (label) { b.title = label; b.setAttribute("aria-label", label); }
    b.onclick = fn; return b;
  }
  function bar(done, total) {
    const b = el("div", "pbar"), i = el("i");
    i.style.width = (total ? Math.round(done / total * 100) : 0) + "%";
    b.appendChild(i); return b;
  }
  const plural = (n, word) => n + " " + word + (n === 1 ? "" : "s");
  function section(title) { const s = el("section"); s.appendChild(el("h2", "", title)); dashBody.appendChild(s); return s; }
  function row(main, sub, open, remove, removeLabel) {
    const r = el("div", "drow"), b = btn("dmain", null, null, open);
    b.appendChild(el("span", "dt", main));
    if (sub) b.appendChild(el("span", "ds", sub));
    r.appendChild(b);
    if (remove) r.appendChild(btn("dx", "\u00d7", removeLabel, remove));
    return r;
  }
  // close the dashboard and show the editor
  function go(fn) { closeDash(); fn(); if (isCompact()) $("tree").classList.add("collapsed"); }
  function showLine(name, line) {
    setActive(name);
    const lines = ed.value.split("\n");
    const start = lines.slice(0, line - 1).join("\n").length + (line > 1 ? 1 : 0);
    ed.setSelectionRange(start, start); // no focus(), so the phone keyboard does not jump up
    ed.scrollTop = Math.max(0, (line - 4) * LH()); syncScroll(); updatePos(); paintTools();
  }
  function renderDash() {
    const items = allItems(), total = items.length;
    const done = items.filter(i => statusOf(i.id) === "done").length;
    const started = items.filter(i => statusOf(i.id) === "open").length;
    dashBody.textContent = "";

    const sum = el("div", "dsum");
    sum.appendChild(el("div", "dbig", total ? done + " of " + total + " practicals completed" : "Loading practicals\u2026"));
    sum.appendChild(bar(done, total));
    const days = streak();
    sum.appendChild(el("p", "ds", [started + " in progress", plural(data.runs, "run"), days ? days + "-day streak" : "Run a program to start a streak"].join(", ")));
    dashBody.appendChild(sum);

    // continue: the unfinished practical used most recently, otherwise the next one not done
    const unfinished = items.filter(i => statusOf(i.id) === "open").sort((a, b) => data.prog[b.id].last - data.prog[a.id].last)[0];
    const next = unfinished || items.find(i => statusOf(i.id) === "new");
    if (next) {
      const b = btn("dnext", null, null, () => go(() => openPractical(next.id)));
      b.appendChild(el("span", "ds", unfinished ? "Continue where you left off" : done ? "Next practical" : "Start here"));
      b.appendChild(el("span", "dt", next.title));
      sum.appendChild(b);
    }

    const topics = section("Topics");
    topics.appendChild(btn("dsave", todoOnly ? "Show all practicals" : "Show only to-do", null, () => { todoOnly = !todoOnly; renderDash(); }));
    catalog.forEach((t, n) => {
      const d = el("details"), s = el("summary");
      const count = t.items.filter(i => statusOf(i.id) === "done").length;
      s.appendChild(el("span", "dt", t.title));
      s.appendChild(el("span", "ds", count + "/" + t.items.length));
      s.appendChild(bar(count, t.items.length));
      d.appendChild(s);
      d.open = openTopics.has(n);
      d.ontoggle = () => { if (d.open) openTopics.add(n); else openTopics.delete(n); };
      t.items.filter(it => !todoOnly || statusOf(it.id) !== "done").forEach(it => {
        const st = statusOf(it.id), r = row(it.title, { done: "Completed", open: "In progress", new: "" }[st], () => go(() => openPractical(it.id)));
        r.classList.add(st);
        const mark = btn("dcheck", st === "done" ? "\u2713" : "", (st === "done" ? "Mark as not completed: " : "Mark as completed: ") + it.title,
          () => { setDone(it.id, statusOf(it.id) !== "done"); });
        mark.setAttribute("aria-pressed", st === "done");
        const star = btn("dstar" + (data.stars[it.id] ? " on" : ""), data.stars[it.id] ? "\u2605" : "\u2606",
          (data.stars[it.id] ? "Remove bookmark: " : "Bookmark: ") + it.title, () => { toggleStar(it.id); renderDash(); });
        r.prepend(mark); r.appendChild(star);
        d.appendChild(r);
      });
      topics.appendChild(d);
    });

    const marks = section("Bookmarks");
    Object.keys(data.stars).sort((a, b) => data.stars[b] - data.stars[a]).forEach(id => {
      const it = itemById(id); if (!it) return;
      marks.appendChild(row("\u2605 " + it.title, "Practical", () => go(() => openPractical(id)),
        () => { delete data.stars[id]; save(); paintTools(); renderDash(); }, "Remove bookmark: " + it.title));
    });
    Object.keys(data.lines).sort().forEach(name => {
      if (!has(project.files, name)) return;
      data.lines[name].forEach(m => {
        marks.appendChild(row("Line " + m.line + " in " + name, m.text.trim() || "(empty line)", () => go(() => showLine(name, m.line)),
          () => {
            data.lines[name] = data.lines[name].filter(x => x !== m);
            if (!data.lines[name].length) delete data.lines[name];
            save(); refreshEditor(); renderDash();
          }, "Remove bookmark: line " + m.line + " in " + name));
      });
    });
    if (marks.children.length === 1) marks.appendChild(el("p", "ds", "Nothing bookmarked yet. Star a practical, or tap a line number in the editor."));

    const notes = section("Notes");
    const keys = Object.keys(data.notes).sort((a, b) => data.notes[b].ts - data.notes[a].ts);
    keys.forEach(key => {
      const n = data.notes[key], title = noteTitle(key);
      const name = key.slice(2), canOpen = key.startsWith("p:") ? !!itemById(name) : key.startsWith("f:") && has(project.files, name);
      const r = row(title, n.text, canOpen ? () => go(() => {
        if (key.startsWith("p:")) openPractical(name); else setActive(name);
        showPane("notesPane");
      }) : () => r.classList.toggle("full"),
        () => { if (!confirm("Delete the note for " + title + "?")) return; delete data.notes[key]; save(); showNote(); renderDash(); }, "Delete note: " + title);
      r.classList.add("note");
      notes.appendChild(r);
    });
    if (!keys.length) notes.appendChild(el("p", "ds", "No notes yet. Open the Notes tab under the editor and write one."));
    else notes.appendChild(btn("dsave", "Save all notes to device", null, () => {
      const text = keys.map(k => "## " + noteTitle(k) + "\n\n" + data.notes[k].text.trim() + "\n").join("\n");
      saveToDevice("bnk-notes.txt", new TextEncoder().encode(text), "text/plain");
    }));
  }
  function openDash() {
    if (isCompact()) $("tree").classList.add("collapsed");
    try { document.activeElement.blur(); } catch (_) {}
    renderDash(); dash.hidden = false; dashBody.scrollTop = 0; $("dashClose").focus();
  }
  function closeDash() { dash.hidden = true; }
  $("dashBtn").onclick = openDash;
  $("dashClose").onclick = closeDash;
  dash.addEventListener("click", e => { if (e.target === dash) closeDash(); });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && !dash.hidden) closeDash(); });
  const back = window.bnkBack;
  window.bnkBack = () => { if (!dash.hidden) { closeDash(); return true; } return back ? back() : false; };

  function refreshAll() {
    paintTools(); showNote();
    if (!dash.hidden) { const y = dashBody.scrollTop; renderDash(); dashBody.scrollTop = y; }
  }

  // carry over "My Learning" data saved by the earlier build (kept in project.learn)
  function migrate() {
    const old = project.learn; if (!old || catalog.length < LESSON_FILES.length) return;
    const id = k => { const [f, i] = String(k).split(":"), t = catalog[LESSON_FILES.indexOf(f)]; return t && t.items[i] && t.items[i].id; };
    const each = (map, fn) => Object.keys(map || {}).forEach(k => { const x = id(k); if (x) fn(x, map[k]); });
    each(old.done, x => { const p = prog(x); p.done = p.done || Date.now(); p.opened = p.opened || Date.now(); });
    each(old.star, x => { data.stars[x] = data.stars[x] || Date.now(); });
    each(old.notes, (x, text) => { if (!data.notes["p:" + x]) data.notes["p:" + x] = { text, ts: Date.now(), title: itemById(x).title }; });
    Object.entries(old.src || {}).forEach(([name, k]) => { const x = id(k); if (x) data.files[name] = x; });
    delete project.learn; save(); saveProject();
  }

  window.BNKLearn = {
    setCatalog(c) { catalog = c; migrate(); refreshAll(); },
    link, onRun, onRender, onRename, onDelete,
    onActive() { showNote(); paintTools(); }
  };

  if (window.bnkCatalog) { catalog = window.bnkCatalog; migrate(); }
  onRender(); showNote();

  // restore from the second copy if it is newer (for example after localStorage was cleared or filled up)
  idbGet(KEY).then(rec => {
    if (!rec || !rec.json || !(rec.ts > loadedTs) || changes) return;
    data = clean(JSON.parse(rec.json));
    shownFile = null; refreshEditor(); refreshAll();
  }).catch(() => {});
})();
