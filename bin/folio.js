#!/usr/bin/env node
/*
 * folio — open Markdown files in a local, chat-style reader.
 *
 *   folio                 open the current folder
 *   folio notes.md        open one file (its folder's other .md files appear in the sidebar)
 *   folio ~/docs          open a folder of notes
 *
 * Options: --port <n>  --no-open  --help
 *
 * Zero dependencies. The server binds to 127.0.0.1 only.
 */
'use strict';

const http = require('http');
const fs = require('fs');
const fsp = require('fs/promises');
const crypto = require('crypto');
const path = require('path');
const { spawn } = require('child_process');

const APP_DIR = path.join(__dirname, '..', 'app');
const MD_RE = /\.(md|markdown|mdown|mkd|mkdn|mdx)$/i;
const SKIP_DIRS = new Set(['node_modules', '.git', '.hg', '.svn', '__pycache__', '.venv', 'venv', '.next', '.cache', 'Library']);
const MAX_FILES = 5000;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.md': 'text/plain; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.avif': 'image/avif', '.ico': 'image/x-icon', '.bmp': 'image/bmp',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
  '.pdf': 'application/pdf', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf',
};

/* ---------------------------------------------------------------- args */
const args = process.argv.slice(2);
let target = null, port = 7780, autoOpen = true, browser = false;
// --port takes a decimal integer 0-65535 (0 asks the system for a free port).
function setPort(v) {
  const n = typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : NaN;
  if (!Number.isInteger(n) || n > 65535) {
    console.error(`folio: --port must be a whole number from 0 to 65535 (got ${JSON.stringify(v)})`);
    usage();
    process.exit(1);
  }
  port = n;
}
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '-h' || a === '--help') { usage(); process.exit(0); }
  else if (a === '--no-open') { autoOpen = false; browser = true; }
  else if (a === '--browser') browser = true;
  else if (a === '-p' || a === '--port') { setPort(args[++i]); browser = true; }
  else if (a.startsWith('--port=')) { setPort(a.slice(7)); browser = true; }
  else if (a.startsWith('-')) { console.error(`Unknown option ${a}`); usage(); process.exit(1); }
  else target = a;
}
function usage() {
  console.log(`Usage: folio [file.md | folder] [--browser] [--port 7780] [--no-open]

Opens Markdown in Folio with live reload. Defaults to the current folder.
On a Mac with the Folio app installed it opens in the app; --browser uses your web browser instead.`);
}

const abs = path.resolve(target || '.');
let stat;
try { stat = fs.statSync(abs); } catch { console.error(`folio: no such file or folder: ${abs}`); process.exit(1); }

// Prefer the desktop app when it's installed (macOS finds it by its bundle identifier).
if (process.platform === 'darwin' && !browser) {
  const r = require('child_process').spawnSync('open', ['-b', 'app.folio.reader', abs], { stdio: 'ignore' });
  if (r.status === 0) process.exit(0);
}
const singleFile = stat.isFile();
const ROOT = fs.realpathSync(singleFile ? path.dirname(abs) : abs);
const INITIAL = singleFile ? path.basename(abs) : null;
// For a single file, only list its sibling files — avoids crawling e.g. your whole home folder.
const MAX_DEPTH = singleFile ? 0 : 10;

// Is this (already absolute) path inside ROOT? Works for the filesystem root too.
function insideRoot(p) {
  const rel = path.relative(ROOT, p);
  return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

/* ---------------------------------------------------------------- files */
function listMarkdown() {
  const out = [];
  (function walk(dir, rel, depth) {
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (out.length >= MAX_FILES) return;
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) {
        if (depth < MAX_DEPTH && !e.name.startsWith('.') && !SKIP_DIRS.has(e.name)) walk(path.join(dir, e.name), r, depth + 1);
      } else if (e.isFile() && MD_RE.test(e.name)) {
        out.push(r);
      } else if (e.isSymbolicLink() && MD_RE.test(e.name)) {
        // A Markdown-named link counts only when it resolves to a real file inside ROOT.
        try {
          const real = fs.realpathSync(path.join(dir, e.name));
          if (insideRoot(real) && fs.statSync(real).isFile()) out.push(r);
        } catch {}
      }
    }
  })(ROOT, '', 0);
  if (INITIAL && !out.includes(INITIAL)) out.push(INITIAL); // e.g. README.txt opened explicitly
  return out.sort();
}
let files = listMarkdown();

// Resolve a client-supplied relative path, refusing anything outside ROOT.
function safeResolve(rel) {
  if (typeof rel !== 'string' || rel.includes('\0')) return null;
  const p = path.resolve(ROOT, '.' + path.sep + rel.replace(/^\/+/, ''));
  if (!insideRoot(p)) return null;
  return p;
}

// Symlinks can point outside ROOT. Before writing, resolve the real location of the target
// (or of its nearest existing parent folder) and require it to be inside ROOT.
async function realInsideRoot(p) {
  let cur = p;
  for (;;) {
    try {
      const real = await fsp.realpath(cur);
      return insideRoot(real);
    } catch (e) {
      if (e.code !== 'ENOENT') return false;
      const up = path.dirname(cur);
      if (up === cur) return false;
      cur = up;
    }
  }
}

// The reader page: only our own scripts, no plugins, frames or form posts.
// Images may come from the web so README badges and screenshots still show.
const APP_CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https: http:", "media-src 'self' blob: https:", "font-src 'self' data:",
  "connect-src 'self'", "worker-src 'self' blob:", "object-src 'none'", "frame-src 'none'",
  "base-uri 'none'", "form-action 'none'",
].join('; ');
// Files from the opened folder (images, PDFs, HTML…) are shown in a sandbox with no scripts,
// so a hostile .html or .svg in a repo can't act as the Folio page.
const RAW_CSP = "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; font-src 'self' data:";

function sendFile(res, file, extraHeaders = {}) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return notFound(res);
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': 'no-cache',
      'X-Folio-Mtime': String(st.mtimeMs),
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    });
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  });
}
// Serve a file from inside ROOT by its real location: safeResolve first, then resolve
// symlinks and require the result to stay inside ROOT. Missing or escaping paths 404.
async function sendRootFile(res, rel, headers) {
  const p = safeResolve(rel);
  if (!p) return notFound(res);
  const real = await fsp.realpath(p).catch(() => null);
  if (!real || !insideRoot(real)) return notFound(res);
  sendFile(res, real, headers);
}
function notFound(res) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found'); }
// The lines of the listed Markdown files that contain `query`, ignoring case: at most 5 a file and
// 100 in all, files over 2 MB skipped, long lines cut to 200 characters around the match.
// The same rules as the Mac app's search (src-tauri/src/files.rs).
async function searchFiles(query) {
  const q = query.trim().toLowerCase(), out = [];
  if (!q) return out;
  for (const rel of files) {
    if (out.length >= 100) break;
    const p = safeResolve(rel);
    let text;
    try {
      const real = await fsp.realpath(p);
      if (!insideRoot(real)) continue;
      const st = await fsp.stat(real);
      if (!st.isFile() || st.size > 2 * 1024 * 1024) continue;
      text = await fsp.readFile(real, 'utf8');
    } catch { continue; }
    let n = 0;
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length && n < 5 && out.length < 100; i++) {
      const at = lines[i].toLowerCase().indexOf(q);
      if (at < 0) continue;
      out.push({ path: rel, line: i + 1, text: excerpt(lines[i], at) });
      n++;
    }
  }
  return out;
}
function excerpt(line, at) {
  const chars = [...line.trimEnd()];
  if (chars.length <= 200) return line.trim();
  const atChar = [...line.slice(0, at)].length;
  const start = Math.max(0, atChar - 60), end = Math.min(chars.length, start + 200);
  return (start > 0 ? '…' + chars.slice(start, end).join('').trimStart() : chars.slice(start, end).join('')) + (end < chars.length ? '…' : '');
}

function json(res, obj) { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); }

/* ---------------------------------------------------------------- live reload */
const clients = new Set();
function broadcast(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) res.write(msg);
}
const pending = new Map();
let treeTimer = null;
try {
  fs.watch(ROOT, { recursive: !singleFile }, (type, filename) => {
    if (!filename) return;
    const rel = filename.split(path.sep).join('/');
    if (rel.split('/').some((s) => SKIP_DIRS.has(s) || s.startsWith('.git'))) return;
    if (/(^|\/)\.[^/]*\.folio-[0-9a-f]+\.tmp$/.test(rel)) return; // our own atomic-save temp files
    clearTimeout(pending.get(rel));
    pending.set(rel, setTimeout(() => { pending.delete(rel); broadcast('change', { path: rel }); }, 80));
    if (type === 'rename') {
      clearTimeout(treeTimer);
      treeTimer = setTimeout(() => {
        const next = listMarkdown();
        if (next.join('\n') !== files.join('\n')) { files = next; broadcast('tree', {}); }
      }, 200);
    }
  });
} catch (e) {
  console.warn('folio: live reload unavailable —', e.message);
}
setInterval(() => broadcast('ping', {}), 25000).unref();

/* ---------------------------------------------------------------- saving */
// Writes need this token, which only the reader page can read (other sites are blocked by
// the browser's same-origin rules), plus a custom header that forces a CORS preflight we never allow.
const TOKEN = crypto.randomBytes(24).toString('hex');
const MAX_BODY = 20 * 1024 * 1024;

function sendJson(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(Object.assign(new Error('File is too large to save (20 MB limit).'), { code: 413 })); req.destroy(); }
      else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
const relOf = (p) => path.relative(ROOT, p).split(path.sep).join('/');

async function handleWrite(req, res, pathname, url) {
  const origin = req.headers.origin;
  if (req.headers['x-folio-token'] !== TOKEN || (origin && origin !== `http://${req.headers.host}`)) {
    return sendJson(res, 403, { error: 'This request did not come from the Folio page.' });
  }
  const p = safeResolve(url.searchParams.get('path') || '');
  if (!p || p === ROOT || !MD_RE.test(p)) return sendJson(res, 400, { error: 'Only Markdown files (.md) inside this folder can be saved.' });
  if (!(await realInsideRoot(p))) return sendJson(res, 403, { error: 'That file is a link to somewhere outside this folder, so Folio won’t write to it.' });
  const body = await readBody(req);

  if (pathname === '/api/file' && req.method === 'PUT') {
    const st = await fsp.stat(p).catch(() => null);
    const force = req.headers['x-folio-force'] === '1';
    const base = Number(req.headers['x-folio-base-mtime']);
    if (!force) {
      if (!st) return sendJson(res, 409, { error: 'missing', message: 'This file was moved or deleted outside Folio.' });
      if (!base || Math.abs(st.mtimeMs - base) > 1) return sendJson(res, 409, { error: 'changed', mtime: st.mtimeMs, message: 'This file changed on disk since you opened it.' });
    }
    const real = st ? await fsp.realpath(p) : p;
    // A link may point at a differently named or non-Markdown file; never save over that.
    if (st && !(insideRoot(real) && MD_RE.test(real))) {
      return sendJson(res, 403, { error: 'That link points to a file Folio can’t save.' });
    }
    if (!st) await fsp.mkdir(path.dirname(real), { recursive: true });
    // Atomic save: write a temp file next to it, then rename over the original.
    const tmp = path.join(path.dirname(real), `.${path.basename(real)}.folio-${crypto.randomBytes(4).toString('hex')}.tmp`);
    try {
      await fsp.writeFile(tmp, body);
      if (st) await fsp.chmod(tmp, st.mode & 0o7777);
      await fsp.rename(tmp, real);
    } catch (e) {
      await fsp.unlink(tmp).catch(() => {});
      throw e;
    }
    const ns = await fsp.stat(real);
    if (!st) { files = listMarkdown(); broadcast('tree', {}); }
    return sendJson(res, 200, { mtime: ns.mtimeMs });
  }

  if (pathname === '/api/new' && req.method === 'POST') {
    const rel = relOf(p);
    if (singleFile && rel.includes('/')) return sendJson(res, 400, { error: 'New files go next to the file you opened.' });
    await fsp.mkdir(path.dirname(p), { recursive: true });
    try { await fsp.writeFile(p, body, { flag: 'wx' }); }
    catch (e) { if (e.code === 'EEXIST') return sendJson(res, 409, { error: 'A file with that name already exists.' }); throw e; }
    files = listMarkdown();
    if (!files.includes(rel)) { files.push(rel); files.sort(); }
    broadcast('tree', {});
    const ns = await fsp.stat(p);
    return sendJson(res, 200, { path: rel, mtime: ns.mtimeMs });
  }
  return sendJson(res, 405, { error: 'Not allowed' });
}

/* ---------------------------------------------------------------- server */
const server = http.createServer((req, res) => {
  // Only answer requests addressed to this machine (blocks DNS-rebinding tricks).
  const host = (req.headers.host || '').replace(/:\d+$/, '');
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(host)) { res.writeHead(403); return res.end('Forbidden'); }

  const url = new URL(req.url, 'http://localhost');
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch { return notFound(res); }

  if ((req.method === 'PUT' && pathname === '/api/file') || (req.method === 'POST' && pathname === '/api/new')) {
    handleWrite(req, res, pathname, url).catch((e) => {
      if (!res.headersSent) sendJson(res, e.code === 413 ? 413 : 500, { error: e.code === 413 ? e.message : `Could not save: ${e.message}` });
    });
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }

  if (pathname === '/api/info') {
    return json(res, { name: path.basename(ROOT) || ROOT, root: ROOT, initial: INITIAL, single: singleFile, token: TOKEN });
  }
  if (pathname === '/api/tree') return json(res, { files });
  if (pathname === '/api/search') return searchFiles(url.searchParams.get('q') || '').then((hits) => json(res, { hits }));
  if (pathname === '/api/file') {
    const rel = url.searchParams.get('path') || '';
    if (!(MD_RE.test(rel) || rel === INITIAL)) return notFound(res);
    return sendRootFile(res, rel, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  }
  if (pathname === '/api/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write('retry: 1500\n\n');
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }
  if (pathname.startsWith('/raw/')) {
    return sendRootFile(res, pathname.slice(5), { 'Content-Security-Policy': RAW_CSP });
  }
  // The reader app itself
  const rel = pathname === '/' ? 'index.html' : pathname.slice(1);
  const p = path.resolve(APP_DIR, rel);
  if (!p.startsWith(APP_DIR + path.sep)) return notFound(res);
  sendFile(res, p, p.endsWith('.html') ? { 'Content-Security-Policy': APP_CSP, 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' } : {});
});

// One 'listening' callback for the whole retry loop; the port may be system-assigned (0).
server.on('listening', () => {
  const bound = server.address().port;
  const url = `http://127.0.0.1:${bound}/` + (INITIAL ? `?file=${encodeURIComponent(INITIAL)}` : '');
  console.log(`\n  Folio is reading ${singleFile ? abs : ROOT}`);
  console.log(`  ${files.length} Markdown file${files.length === 1 ? '' : 's'} · ${url}`);
  console.log('  Changes on disk reload automatically. Press Ctrl+C to stop.\n');
  if (autoOpen) openBrowser(url);
});
function listen(p, attemptsLeft) {
  server.once('error', (err) => {
    if (err.code === 'EADDRINUSE' && attemptsLeft > 0 && p < 65535) listen(p + 1, attemptsLeft - 1);
    else { console.error('folio:', err.message); process.exit(1); }
  });
  server.listen(p, '127.0.0.1');
}
function openBrowser(url) {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const a = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  try { spawn(cmd, a, { stdio: 'ignore', detached: true }).unref(); } catch {}
}
listen(port, 20);
process.on('SIGINT', () => { console.log(''); process.exit(0); });
