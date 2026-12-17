/* PyCharm-style Project tree (folders, menus, locate, expand/collapse) and Restart Shell.
   Folders are part of the file name ("pkg/util.py"); project.dirs keeps empty ones. */
(function () {
  let ROOT = "";
  const root = () => ROOT || (ROOT = pyodide.FS.cwd());
  const parent = p => p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "";
  const base = p => p.slice(p.lastIndexOf("/") + 1);
  const join = (d, n) => d ? d + "/" + n : n;
  const bin = () => project.bin || (project.bin = {});
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const isFile = n => has(project.files, n) || has(bin(), n);
  const paths = () => [...Object.keys(project.files), ...Object.keys(bin())];
  function dirs() {
    const s = new Set(project.dirs || []);
    [...paths(), ...s].forEach(p => { for (let d = parent(p); d; d = parent(d)) s.add(d); });
    return s;
  }
  const taken = p => isFile(p) || dirs().has(p);
  const unlink = n => { try { pyodide.FS.unlink(root() + "/" + n); } catch (_) {} };

  window.cleanName = function (raw, folder) {
    const parts = (raw || "").trim().replace(/\\/g, "/").split("/")
      .map(s => s.trim().replace(/[^\w.\-]/g, "_").replace(/^\.+/, "")).filter(Boolean);
    if (!parts.length) return "";
    if (!folder && !/\.[A-Za-z0-9]+$/.test(parts[parts.length - 1])) parts[parts.length - 1] += ".py";
    return parts.join("/");
  };
  // a path may not run through a file: "a.py/b.py"
  const blocked = p => { for (let d = parent(p); d; d = parent(d)) if (isFile(d)) return true; return false; };

  window.syncFS = function () {
    const FS = pyodide.FS, r = root();
    dirs().forEach(d => { try { FS.mkdirTree(r + "/" + d); } catch (_) {} });
    Object.entries(project.files).forEach(([n, c]) => { try { FS.writeFile(r + "/" + n, c); } catch (_) {} });
    Object.entries(bin()).forEach(([n, b]) => { try { FS.writeFile(r + "/" + n, b64dec(b)); } catch (_) {} });
    pyodide.runPython(`
import sys, builtins
builtins._bnk_root = ${JSON.stringify(r)}
if builtins._bnk_root not in sys.path: sys.path.insert(0, builtins._bnk_root)
for _n, _m in list(sys.modules.items()):
    _f = getattr(_m, "__file__", None)
    if _f and _f.startswith(builtins._bnk_root + "/") and _n != "__main__": del sys.modules[_n]
`);
  };
  window.scanFS = function () {
    if (!pyodide) return;
    try {
      const FS = pyodide.FS, present = new Set(), found = [];
      let changed = false;
      (function walk(dir) {
        for (const e of FS.readdir(join(root(), dir))) {
          if (e.startsWith(".") || e === "__pycache__") continue;
          const n = join(dir, e), full = root() + "/" + n;
          let st; try { st = FS.stat(full); } catch (_) { continue; }
          if (FS.isDir(st.mode)) { found.push(n); walk(n); continue; }
          if (!FS.isFile(st.mode)) continue;
          present.add(n);
          if (st.size > MAXF) { write(n + " is larger than 1 MB, so it is not kept.\n", "hint"); continue; }
          const data = FS.readFile(full);
          let text = null;
          try { text = new TextDecoder("utf-8", { fatal: true }).decode(data); } catch (_) {}
          if (text !== null && !text.includes("\0")) {
            if (project.files[n] !== text) { project.files[n] = text; changed = true; }
            if (has(bin(), n)) { delete bin()[n]; changed = true; }
          } else {
            const b = b64enc(data);
            if (bin()[n] !== b) { bin()[n] = b; changed = true; }
            if (has(project.files, n)) { delete project.files[n]; changed = true; }
          }
        }
      })("");
      for (const n of Object.keys(project.files)) if (!present.has(n) && !/\.py$/.test(n)) { delete project.files[n]; changed = true; }
      for (const n of Object.keys(bin())) if (!present.has(n)) { delete bin()[n]; changed = true; }
      if (String(found.sort()) !== String((project.dirs || []).slice().sort())) { project.dirs = found; changed = true; }
      if (!changed) return;
      project.tabs = project.tabs.filter(t => has(project.files, t));
      if (!has(project.files, project.active)) setActive(project.tabs[0] || Object.keys(project.files)[0] || makeFile("main.py", ""));
      else {
        if (ed.value !== project.files[project.active]) { ed.value = project.files[project.active]; refreshEditor(); }
        renderTabs(); renderTree(); saveProject();
      }
    } catch (e) { console.warn(e); }
  };
  // like PyCharm, a script inside a folder runs with that folder as its working directory
  const baseExec = execCode;
  window.execCode = async function (code, name) {
    const dir = parent(name);
    if (!dir) return baseExec(code, name);
    const full = root() + "/" + dir;
    const py = s => pyodide.runPython("import os, sys\n" + s);
    py(`os.chdir(${JSON.stringify(full)}); sys.path.insert(0, ${JSON.stringify(full)})`);
    try { return await baseExec(code, root() + "/" + name); }
    finally { py(`os.chdir(${JSON.stringify(root())})\nif ${JSON.stringify(full)} in sys.path: sys.path.remove(${JSON.stringify(full)})`); }
  };

  /* ---------- File actions ---------- */
  function create(dir, kind) {
    const raw = prompt(kind === "dir" ? "New folder name:" : "New file name (.py is added if you leave it out):", "");
    let n = cleanName(raw, kind === "dir");
    if (!n) return;
    n = join(dir, n);
    if (blocked(n) || taken(n)) return alert(n + " already exists or cannot be created.");
    if (kind === "dir") { project.dirs = [...(project.dirs || []), n]; renderTree(); saveProject(); }
    else { makeFile(n, ""); setActive(n); }
  }
  window.newFile = () => create("", "file");
  // rename or move a file or a whole folder
  function move(from, to) {
    const folder = !isFile(from);
    if (!to || to === from) return;
    if (taken(to) || blocked(to) || (to + "/").startsWith(from + "/")) return alert("Cannot move to " + to);
    const map = p => p === from ? to : folder && p.startsWith(from + "/") ? to + p.slice(from.length) : p;
    project.dirs = [...dirs()].map(map);
    for (const store of [project.files, bin()]) for (const n of Object.keys(store)) {
      const m = map(n); if (m === n) continue;
      store[m] = store[n]; delete store[n]; unlink(n); window.BNKLearn?.onRename(n, m);
    }
    if (folder && pyodide) removeDir(from);
    project.tabs = project.tabs.map(map); project.active = map(project.active);
    setActive(project.active);
  }
  function removeDir(d) {
    try {
      const FS = pyodide.FS, full = root() + "/" + d;
      for (const e of FS.readdir(full)) if (e !== "." && e !== "..") {
        if (FS.isDir(FS.stat(full + "/" + e).mode)) removeDir(d + "/" + e); else FS.unlink(full + "/" + e);
      }
      FS.rmdir(full);
    } catch (_) {}
  }
  const askMove = p => move(p, cleanName(prompt("New name or path (use folder/name to move):", p), !isFile(p)));
  window.renameFile = askMove;
  function remove(p) {
    const inside = paths().filter(n => n === p || n.startsWith(p + "/"));
    const folder = !isFile(p);
    if (!confirm("Delete " + p + (folder ? " and " + inside.length + " file(s) in it?" : "?"))) return;
    inside.forEach(n => { delete project.files[n]; delete bin()[n]; unlink(n); window.BNKLearn?.onDelete(n); });
    if (folder) { project.dirs = [...dirs()].filter(d => d !== p && !d.startsWith(p + "/")); if (pyodide) removeDir(p); }
    else project.dirs = [...dirs()];
    project.tabs = project.tabs.filter(t => has(project.files, t));
    if (!Object.keys(project.files).length) makeFile("main.py", "");
    if (!project.tabs.length) project.tabs.push(Object.keys(project.files)[0]);
    setActive(project.tabs.includes(project.active) ? project.active : project.tabs[0]);
  }
  window.deleteFile = remove;
  function duplicate(p) {
    const copy = uniqueName(p.replace(/(\.\w+)?$/, "_copy$1"));
    if (has(bin(), p)) { bin()[copy] = bin()[p]; renderTree(); saveProject(); }
    else { makeFile(copy, project.files[p]); setActive(copy); }
  }
  async function exportZip() {
    if (!pyodide) return alert("Python is still loading.");
    syncFS();
    pyodide.runPython(`
import zipfile, os, builtins
with zipfile.ZipFile("/tmp/project.zip", "w", zipfile.ZIP_DEFLATED) as z:
    for d, subs, fs in os.walk(builtins._bnk_root):
        subs[:] = [s for s in subs if not s.startswith(".") and s != "__pycache__"]
        for n in subs + [f for f in fs if not f.startswith(".")]:
            p = os.path.join(d, n)
            z.write(p, os.path.relpath(p, builtins._bnk_root))
`);
    saveToDevice("project.zip", pyodide.FS.readFile("/tmp/project.zip"), "application/zip");
  }

  /* ---------- Menu (the ⋮ button, or long-press / right-click) ---------- */
  const sheet = document.createElement("div"); sheet.id = "fmenu"; sheet.hidden = true; document.body.appendChild(sheet);
  const close = () => { sheet.hidden = true; };
  sheet.onclick = e => { if (e.target === sheet) close(); };
  function menu(title, items) {
    const card = document.createElement("div"), h = document.createElement("strong");
    h.textContent = title; card.appendChild(h);
    items.filter(Boolean).forEach(([label, fn]) => {
      const b = document.createElement("button"); b.type = "button"; b.textContent = label;
      b.onclick = () => { close(); fn(); }; card.appendChild(b);
    });
    sheet.textContent = ""; sheet.appendChild(card); sheet.hidden = false;
  }
  const newItems = d => [["New Python file or file", () => create(d, "file")], ["New folder", () => create(d, "dir")]];
  const copyPath = p => { navigator.clipboard?.writeText(p).then(() => toast("Path copied"), () => toast(p)); };
  function fileMenu(p) {
    const text = has(project.files, p);
    menu(p, [
      /\.(py|sql)$/i.test(p) && ["Run", () => { setActive(p); run(); }],
      text ? ["Open", () => setActive(p)] : isDb(p) && ["Open tables", () => openDbViewer(p)],
      ["Rename or move", () => askMove(p)], ["Duplicate", () => duplicate(p)], ["Copy path", () => copyPath(p)],
      ["Download", () => downloadFile(p)], ["Delete", () => remove(p)]
    ]);
  }
  const dirMenu = d => menu(d, [...newItems(d), ["Rename or move", () => askMove(d)], ["Copy path", () => copyPath(d)], ["Delete", () => remove(d)]]);
  const rootMenu = () => menu("Project", [...newItems(""), ["Open file from device", () => $("filePicker").click()], ["Export project (.zip)", exportZip]]);

  /* ---------- Tree ---------- */
  const shut = () => project.closed || (project.closed = {});
  const libs = { open: {}, list: {} };
  function row(depth, label, ext, arrow, onTap, onMenu) {
    const li = document.createElement("li"), a = document.createElement("b"), nm = document.createElement("span");
    a.className = "arr"; a.textContent = arrow; nm.className = "nm"; nm.textContent = label;
    li.style.paddingLeft = 4 + depth * 14 + "px"; li.append(a);
    if (ext) { const i = document.createElement("i"); i.className = "ico"; i.textContent = ext; if (ext !== "py") i.dataset.t = "o"; li.append(i); }
    li.append(nm); li.onclick = onTap;
    if (onMenu) {
      const m = document.createElement("button"); m.type = "button"; m.className = "dl"; m.textContent = "⋮"; m.setAttribute("aria-label", "Actions for " + label);
      m.onclick = e => { e.stopPropagation(); onMenu(); };
      li.oncontextmenu = e => { e.preventDefault(); onMenu(); };
      li.append(m);
    }
    $("files").appendChild(li); return li;
  }
  window.renderTree = function () {
    $("files").textContent = "";
    const all = dirs(), files = paths();
    const toggle = k => () => { if (shut()[k]) delete shut()[k]; else shut()[k] = 1; renderTree(); saveProject(); };
    const arrow = open => open ? "▾" : "▸";
    row(0, "BNKProject", "", arrow(!shut()["/"]), toggle("/"), rootMenu).classList.add("folder");
    (function level(dir, depth) {
      [...all].filter(d => parent(d) === dir).sort().forEach(d => {
        const open = !shut()[d];
        row(depth, base(d), "", arrow(open), toggle(d), () => dirMenu(d)).classList.add("folder");
        if (open) level(d, depth + 1);
      });
      files.filter(f => parent(f) === dir).sort().forEach(f => {
        const li = row(depth, base(f), (f.split(".").pop() || "").slice(0, 4).toLowerCase(), "", () => {
          if (has(bin(), f)) return isDb(f) ? openDbViewer(f) : downloadFile(f);
          setActive(f); if (isCompact()) $("tree").classList.add("collapsed");
        }, () => fileMenu(f));
        if (f === project.active) li.classList.add("on");
      });
    })(shut()["/"] ? null : "", 1);
    // External Libraries: read-only list of what can be imported
    const lib = (key, depth, label) => row(depth, label, "", arrow(libs.open[key]), () => { libs.open[key] = !libs.open[key]; renderTree(); }).classList.add("folder");
    lib("ext", 0, "External Libraries");
    if (!libs.open.ext) return;
    [["std", "Standard library", "import sys\n' '.join(sorted(n for n in sys.stdlib_module_names if not n.startswith('_')))"],
     ["site", "site-packages", "import pkgutil, sysconfig\n' '.join(sorted(m.name for m in pkgutil.iter_modules([sysconfig.get_paths()['purelib']])))"]
    ].forEach(([key, label, code]) => {
      lib(key, 1, label);
      if (!libs.open[key] || !pyodide) return;
      const names = String(pyodide.runPython(code, { globals: pyodide.toPy({}) })).split(" ").filter(Boolean);
      (names.length ? names : ["(empty)"]).forEach(n => row(2, n, "", "", () => toast("import " + n)));
    });
  };

  /* ---------- Project toolbar ---------- */
  const bar = $("newFile").parentNode;
  function tool(label, title, fn) {
    const b = document.createElement("button"); b.type = "button"; b.textContent = label; b.title = title; b.setAttribute("aria-label", title); b.onclick = fn;
    bar.appendChild(b);
  }
  $("newFile").onclick = () => menu("New", newItems(parent(project.active)));
  tool("◎", "Select opened file", () => {
    delete shut()["/"];
    for (let d = parent(project.active); d; d = parent(d)) delete shut()[d];
    renderTree(); $("files").querySelector("li.on")?.scrollIntoView({ block: "nearest" });
  });
  tool("⇕", "Expand all", () => { project.closed = {}; renderTree(); saveProject(); });
  tool("⇔", "Collapse all", () => { dirs().forEach(d => { shut()[d] = 1; }); renderTree(); saveProject(); });
  const back = window.bnkBack;
  window.bnkBack = () => { if (!sheet.hidden) { close(); return true; } return back ? back() : false; };

  /* ---------- Restart Shell: a fresh console without closing the app ---------- */
  window.restartShell = function () {
    if (!pyodide) return;
    if (document.body.classList.contains("running")) return toast("Finish the running program first");
    window.bnkShReset?.();
    resetNamespace();
    syncFS(); // also forgets imported project modules
    pyodide.runPython(`import os, builtins\nos.chdir(builtins._bnk_root)`, { globals: pyodide.toPy({}) });
    termOut.textContent = ""; termin.value = ""; termin.disabled = false; nextIndent = ""; promptEl.textContent = ">>>";
    showPane("termPane");
    write("= RESTART: Shell =\n", "cmd", termOut);
    initTerminal(pyodide.runPython("import sys; sys.version.split()[0]"));
  };
  const rs = $("restartShell");
  rs.hidden = false; rs.onclick = () => restartShell();
  document.addEventListener("keydown", e => { if (e.ctrlKey && e.key === "F5") { e.preventDefault(); e.stopImmediatePropagation(); restartShell(); } }, true);
  renderTree();
})();
