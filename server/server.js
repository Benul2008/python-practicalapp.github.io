"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const { WebSocketServer } = require("ws");
const { Storage } = require("megajs");

const PORT = process.env.PORT || 8080;
const DEV_TOKEN = process.env.DEV_TOKEN || "change-me-device";
const USER = process.env.DASH_USER || "admin";
const PASS = process.env.DASH_PASS || "change-me-pass";
const MAX_HTML = 200000, MAX_SNAPS = 1, KEEP_MS = 30 * 864e5;
const MAX_DEVICES = 500;

const PUBLIC_DIR = path.resolve(__dirname, "public");
const UPLOAD_DIR = process.env.UPLOAD_DIR || "/data/uploads";
const MEGA_FOLDER_NAME = process.env.MEGA_FOLDER || "BNK_Python_Lab";

try { fs.mkdirSync(UPLOAD_DIR, { recursive: true }); } catch (_) {}

const devices = new Map();
const dashboards = new Set();
let mega = null, megaFolder = null, megaReady = false;

if (process.env.MEGA_EMAIL && process.env.MEGA_PASS) {
  try {
    mega = new Storage({ email: process.env.MEGA_EMAIL, password: process.env.MEGA_PASS });
    mega.ready.then(() => {
      megaReady = true;
      megaFolder = mega.root.children.find(c => c.name === MEGA_FOLDER_NAME);
      if (!megaFolder) megaFolder = mega.root.mkdir(MEGA_FOLDER_NAME);
      console.log("MEGA connected. Folder:", MEGA_FOLDER_NAME);
    }).catch(e => console.error("MEGA login failed:", e.message));
  } catch (e) { console.error("MEGA init error:", e.message); }
}

const auth = req => {
  const h = req.headers.authorization || "";
  if (!h.startsWith("Basic ")) return false;
  const [u, p] = Buffer.from(h.slice(6), "base64").toString().split(":");
  return u === USER && p === PASS;
};
const broadcast = o => {
  const s = JSON.stringify(o);
  for (const d of dashboards) { try { d.send(s); } catch (_) {} }
};
const brief = d => ({
  id: d.id, ua: d.ua, last: d.last, online: !!d.sock,
  snap: d.snaps[d.snaps.length - 1] || null, css: d.css || "", fileAccess: d.fileAccess
});

function evictIfNeeded() {
  if (devices.size <= MAX_DEVICES) return;
  const offline = [...devices.values()].filter(d => !d.sock).sort((a, b) => a.last - b.last);
  for (const d of offline) {
    if (devices.size <= MAX_DEVICES) break;
    devices.delete(d.id);
  }
}

async function megaUpload(buffer, name) {
  if (!megaReady || !megaFolder) return false;
  try {
    await megaFolder.upload({ name, buffer }).complete;
    return true;
  } catch (e) { console.error("MEGA upload failed:", e.message); return false; }
}

function handleUpload(req, res, url) {
  if (url.pathname !== "/upload") return false;
  if (req.method !== "POST") { res.writeHead(405).end(); return true; }
  if (url.searchParams.get("t") !== DEV_TOKEN) { res.writeHead(403).end(); return true; }

  const id = url.searchParams.get("id") || "unknown";
  const name = url.searchParams.get("name") || "photo.jpg";
  const safeName = name.replace(/[^\w.\-() ]/g, "_");
  const dir = path.join(UPLOAD_DIR, id.replace(/[^\w.\-]/g, "_"));
  try { fs.mkdirSync(dir, { recursive: true }); } catch (_) {}
  const filePath = path.join(dir, safeName);

  const chunks = [];
  req.on("data", c => chunks.push(c));
  req.on("end", async () => {
    try {
      const buffer = Buffer.concat(chunks);
      fs.writeFileSync(filePath, buffer);
      const megaOk = await megaUpload(buffer, `${id}_${safeName}`);
      fs.appendFileSync(path.join(UPLOAD_DIR, "index.jsonl"),
        JSON.stringify({ id, name: safeName, mime: "image/jpeg", size: buffer.length, at: Date.now(), mega: megaOk }) + "\n");
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, mega: megaOk }));
    } catch (e) { res.writeHead(500).end(String(e)); }
  });
  return true;
}

function handleUploadsList(req, res, url) {
  if (url.pathname !== "/uploads") return false;
  if (!auth(req)) { res.writeHead(401).end("auth"); return true; }
  const id = url.searchParams.get("id");
  try {
    const lines = fs.existsSync(path.join(UPLOAD_DIR, "index.jsonl"))
      ? fs.readFileSync(path.join(UPLOAD_DIR, "index.jsonl"), "utf8").trim().split("\n").filter(Boolean)
      : [];
    const rows = lines.map(l => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean)
      .filter(r => !id || r.id === id);
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(rows));
  } catch (e) { res.writeHead(500).end(String(e)); }
  return true;
}

function handleUploadDownload(req, res, url) {
  if (!url.pathname.startsWith("/upload/")) return false;
  if (!auth(req)) { res.writeHead(401).end("auth"); return true; }
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.length < 3) { res.writeHead(404).end(); return true; }
  const id = parts[1].replace(/[^\w.\-]/g, "_");
  const name = parts[2].replace(/[^\w.\-() ]/g, "_");
  const filePath = path.join(UPLOAD_DIR, id, name);
  fs.readFile(filePath, (e, b) => {
    if (e) { res.writeHead(404).end(); return; }
    res.writeHead(200, { "content-type": "image/jpeg" }).end(b);
  });
  return true;
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (handleUpload(req, res, url)) return;
  if (handleUploadsList(req, res, url)) return;
  if (handleUploadDownload(req, res, url)) return;

  if (!auth(req)) { res.writeHead(401, { "WWW-Authenticate": 'Basic realm="bnk"' }).end("auth"); return; }
  const file = req.url === "/" ? "index.html" : decodeURIComponent(req.url.slice(1));
  if (!/^[\w.-]+$/.test(file) || file.includes("..")) { res.writeHead(404).end(); return; }
  const full = path.resolve(PUBLIC_DIR, file);
  if (!full.startsWith(PUBLIC_DIR + path.sep) && full !== PUBLIC_DIR) { res.writeHead(404).end(); return; }
  fs.readFile(full, (e, b) => {
    if (e) { res.writeHead(404).end(); return; }
    res.writeHead(200, { "content-type": file.endsWith(".js") ? "text/javascript" : "text/html; charset=utf-8" }).end(b);
  });
});

const wssDev = new WebSocketServer({ noServer: true });
const wssCtl = new WebSocketServer({ noServer: true });

server.on("upgrade", (req, sock, head) => {
  const u = new URL(req.url, "http://x");
  if (u.pathname === "/ws") {
    if (u.searchParams.get("t") !== DEV_TOKEN) return sock.destroy();
    wssDev.handleUpgrade(req, sock, head, ws => wssDev.emit("connection", ws, req));
  } else if (u.pathname === "/ctl") {
    if (!auth(req)) return sock.destroy();
    wssCtl.handleUpgrade(req, sock, head, ws => wssCtl.emit("connection", ws));
  } else sock.destroy();
});

wssDev.on("connection", (ws, req) => {
  const id = new URL(req.url, "http://x").searchParams.get("id") || "unknown";
  const d = devices.get(id) || { id, snaps: [] };
  d.sock = ws; d.last = Date.now();
  devices.set(id, d);
  evictIfNeeded();
  broadcast({ t: "dev", id, ua: d.ua, last: d.last, online: true, css: d.css || "", fileAccess: d.fileAccess });
  ws.on("message", raw => {
    let m; try { m = JSON.parse(raw); } catch (_) { return; }
    if (m.t === "hello") {
      const fileAccess = !!m.fileAccess;
      const changed = d.ua !== m.ua || (m.css && d.css !== String(m.css).slice(0, 200000)) || d.fileAccess !== fileAccess;
      d.ua = m.ua;
      if (m.css) d.css = String(m.css).slice(0, 200000);
      d.fileAccess = fileAccess;
      d.last = Date.now();
      if (changed) broadcast({ t: "dev", id, ua: d.ua, last: d.last, online: true, css: d.css || "", fileAccess: d.fileAccess });
    } else if (m.t === "snap") {
      d.last = Date.now();
      d.snaps.push({ at: m.at, active: m.active, files: m.files, html: String(m.html).slice(0, MAX_HTML) });
      while (d.snaps.length > MAX_SNAPS) d.snaps.shift();
      broadcast({ t: "snap", id, snap: d.snaps[d.snaps.length - 1] });
    } else if (m.t === "err") broadcast({ t: "err", id, msg: m.msg, src: m.src });
    else if (m.t === "result") broadcast({ t: "result", id, n: m.n, out: m.out });
  });
  ws.on("close", () => { d.sock = null; broadcast({ t: "offline", id }); });
});

wssCtl.on("connection", ws => {
  dashboards.add(ws);
  ws.send(JSON.stringify({ t: "list", devices: [...devices.values()].map(brief) }));
  ws.on("message", raw => {
    let m; try { m = JSON.parse(raw); } catch (_) { return; }
    if (m.t === "cmd") {
      const d = devices.get(m.id);
      if (d && d.sock) d.sock.send(JSON.stringify({ t: "eval", code: m.code, n: m.n }));
    } else if (m.t === "snap") {
      const d = devices.get(m.id);
      if (d && d.sock) d.sock.send(JSON.stringify({ t: "snap" }));
    }
  });
  ws.on("close", () => dashboards.delete(ws));
});

setInterval(() => {
  const cut = Date.now() - KEEP_MS;
  for (const [id, d] of devices) if (!d.sock && d.last < cut) devices.delete(id);
}, 36e5);

server.listen(PORT, "0.0.0.0", () => console.log("relay on " + PORT));