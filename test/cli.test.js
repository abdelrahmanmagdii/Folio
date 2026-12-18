'use strict';
// Tests for bin/folio.js — the local server. Every test uses its own temporary
// folder and stops the server it started, even when an assertion fails.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const BIN = path.join(__dirname, '..', 'bin', 'folio.js');
const STARTUP_MS = 15000;

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folio-cli-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// Start `folio --no-open --port 0 <target>` and resolve once it prints its URL.
// Rejects if the process exits early, errors, or never starts within STARTUP_MS.
function startFolio(target, ...args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [BIN, '--no-open', '--port', '0', ...args, target], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    let settled = false;
    const finish = (e, url) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (e) {
        child.kill('SIGKILL');
        reject(e);
      } else {
        resolve({ child, base: new URL(url).origin });
      }
    };
    const timer = setTimeout(
      () => finish(new Error(`folio did not start within ${STARTUP_MS}ms\nstdout:\n${out}\nstderr:\n${err}`)),
      STARTUP_MS,
    );
    child.stdout.on('data', (d) => {
      out += d;
      const m = out.match(/http:\/\/127\.0\.0\.1:\d+\/\S*/);
      if (m) finish(null, m[0]);
    });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => finish(e));
    child.on('exit', (code) => finish(new Error(`folio exited early with code ${code}\nstdout:\n${out}\nstderr:\n${err}`)));
  });
}

async function stopFolio(child) {
  if (child.exitCode === null && child.signalCode === null) {
    child.kill('SIGTERM');
    await once(child, 'exit');
  }
}

function getJson(base, pathname) {
  return fetch(base + pathname).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null), headers: r.headers }));
}

function getText(base, pathname) {
  return fetch(base + pathname).then(async (r) => ({ status: r.status, text: await r.text(), headers: r.headers }));
}

function getBytes(base, pathname) {
  return fetch(base + pathname).then(async (r) => ({ status: r.status, bytes: Buffer.from(await r.arrayBuffer()), headers: r.headers }));
}

function putFile(base, rel, body, { token, mtime, force } = {}) {
  const headers = { 'Content-Type': 'text/plain; charset=utf-8' };
  if (token !== undefined) headers['X-Folio-Token'] = token;
  if (mtime !== undefined) headers['X-Folio-Base-Mtime'] = String(mtime);
  if (force) headers['X-Folio-Force'] = '1';
  return fetch(`${base}/api/file?path=${encodeURIComponent(rel)}`, { method: 'PUT', headers, body });
}

test('serves only Markdown files inside the opened folder', async (t) => {
  const dir = tmpDir(t);
  fs.mkdirSync(path.join(dir, 'notes', 'sub'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'node_modules', 'dep'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'top.md'), '# Top\n');
  fs.writeFileSync(path.join(dir, 'notes', 'hello.md'), '# Hello\n\nSome *text*.\n');
  fs.writeFileSync(path.join(dir, 'notes', 'sub', 'deep.md'), 'deep\n');
  fs.writeFileSync(path.join(dir, 'notes', 'data.txt'), 'plain text, not markdown\n');
  fs.writeFileSync(path.join(dir, 'notes', 'pic.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]));
  fs.writeFileSync(path.join(dir, 'node_modules', 'dep', 'x.md'), 'ignored\n');
  // Pin the mtime so the stale-base check is deterministic on coarse timestamp file systems.
  const old = new Date('2000-01-01T00:00:00Z');
  fs.utimesSync(path.join(dir, 'notes', 'hello.md'), old, old);

  const { child, base } = await startFolio(dir);
  try {
    const info = await getJson(base, '/api/info');
    assert.equal(info.status, 200);
    assert.equal(info.body.single, false);
    assert.equal(info.body.initial, null);
    assert.equal(info.body.root, fs.realpathSync(dir));
    assert.equal(typeof info.body.token, 'string');

    // The tree lists Markdown only: no .txt, no images, nothing under node_modules.
    const tree = await getJson(base, '/api/tree');
    assert.deepEqual(tree.body.files, ['notes/hello.md', 'notes/sub/deep.md', 'top.md']);

    // Reading a Markdown file works and reports its mtime.
    const read = await getText(base, '/api/file?path=' + encodeURIComponent('notes/hello.md'));
    assert.equal(read.status, 200);
    assert.equal(read.text, '# Hello\n\nSome *text*.\n');
    assert.match(read.headers.get('content-type'), /text\/plain/);
    const mtime = Number(read.headers.get('x-folio-mtime'));
    assert.ok(mtime > 0);

    // Non-Markdown files and anything resolving outside the folder are not served.
    for (const p of ['notes/data.txt', 'notes/pic.png', '../../outside.md', 'notes/../notes/data.txt']) {
      assert.equal((await getText(base, '/api/file?path=' + encodeURIComponent(p))).status, 404, p);
    }

    // In-folder assets are served through /raw/ inside a sandbox.
    const raw = await getBytes(base, '/raw/' + encodeURIComponent('notes/pic.png'));
    assert.equal(raw.status, 200);
    assert.match(raw.headers.get('content-type'), /image\/png/);
    assert.match(raw.headers.get('content-security-policy'), /sandbox/);
    assert.deepEqual([...raw.bytes], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    assert.equal((await getBytes(base, '/raw/' + encodeURIComponent('../../outside.md'))).status, 404);

    // A token-authenticated write round-trips; a stale base time conflicts and keeps the bytes.
    const noToken = await putFile(base, 'notes/hello.md', '# nope\n');
    assert.equal(noToken.status, 403);
    const put = await putFile(base, 'notes/hello.md', '# Updated\n', { token: info.body.token, mtime });
    assert.equal(put.status, 200);
    const putBody = await put.json();
    assert.ok(putBody.mtime > 0);
    assert.equal(fs.readFileSync(path.join(dir, 'notes', 'hello.md'), 'utf8'), '# Updated\n');
    const stale = await putFile(base, 'notes/hello.md', '# stale\n', { token: info.body.token, mtime });
    assert.equal(stale.status, 409);
    assert.equal((await stale.json()).error, 'changed');
    assert.equal(fs.readFileSync(path.join(dir, 'notes', 'hello.md'), 'utf8'), '# Updated\n');

    // Writes stay Markdown-only.
    const badPut = await putFile(base, 'notes/data.txt', 'x', { token: info.body.token, force: true });
    assert.equal(badPut.status, 400);
    assert.equal(fs.readFileSync(path.join(dir, 'notes', 'data.txt'), 'utf8'), 'plain text, not markdown\n');
  } finally {
    await stopFolio(child);
  }
});

test('an explicitly opened non-Markdown file can be read but not written', async (t) => {
  const dir = tmpDir(t);
  fs.mkdirSync(path.join(dir, 'notes'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'notes', 'data.txt'), 'plain text\n');
  fs.writeFileSync(path.join(dir, 'notes', 'other.md'), '# Other\n');

  const target = path.join(dir, 'notes', 'data.txt');
  const { child, base } = await startFolio(target);
  try {
    const info = await getJson(base, '/api/info');
    assert.equal(info.status, 200);
    assert.equal(info.body.single, true);
    assert.equal(info.body.initial, 'data.txt');

    const tree = await getJson(base, '/api/tree');
    assert.deepEqual(tree.body.files, ['data.txt', 'other.md']);

    // The opened file itself is readable even though it is not Markdown.
    const read = await getText(base, '/api/file?path=' + encodeURIComponent('data.txt'));
    assert.equal(read.status, 200);
    assert.equal(read.text, 'plain text\n');
    assert.equal((await getText(base, '/api/file?path=' + encodeURIComponent('other.md'))).status, 200);
    // But it cannot be saved, and neither can paths that merely look like it.
    const put = await putFile(base, 'data.txt', 'changed\n', { token: info.body.token, force: true });
    assert.equal(put.status, 400);
    assert.equal(fs.readFileSync(target, 'utf8'), 'plain text\n');
    assert.equal((await getText(base, '/api/file?path=' + encodeURIComponent('notes/../data.txt'))).status, 404);
  } finally {
    await stopFolio(child);
  }
});

test('an invalid --port exits cleanly without a stack trace', async (t) => {
  const dir = tmpDir(t);
  for (const bad of ['abc', '70000', '-1', '']) {
    const r = spawnSync(process.execPath, [BIN, '--no-open', '--port', bad, dir], { encoding: 'utf8', timeout: 5000 });
    assert.equal(r.status, 1, `--port ${JSON.stringify(bad)}`);
    assert.match(r.stderr, /--port/, `--port ${JSON.stringify(bad)}`);
    assert.doesNotMatch(r.stderr, /^\s+at /m, `--port ${JSON.stringify(bad)} printed a stack`);
  }
});

test('symlinks are served only when they resolve inside the folder', { skip: process.platform === 'win32' }, async (t) => {
  const dir = tmpDir(t);
  const root = path.join(dir, 'root');
  const outside = path.join(dir, 'outside');
  fs.mkdirSync(path.join(root, 'sub'), { recursive: true });
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(root, 'real.md'), 'real\n');
  fs.writeFileSync(path.join(root, 'sub', 'inner.md'), 'inner\n');
  fs.writeFileSync(path.join(root, 'note.txt'), 'original\n');
  fs.writeFileSync(path.join(outside, 'secret.md'), 'secret\n');
  fs.symlinkSync(path.join(root, 'real.md'), path.join(root, 'good.md'));
  fs.symlinkSync(path.join(outside, 'secret.md'), path.join(root, 'external.md'));
  fs.symlinkSync(path.join(root, 'sub'), path.join(root, 'dirlink.md'));
  fs.symlinkSync(path.join(root, 'missing.md'), path.join(root, 'broken.md'));
  fs.symlinkSync(path.join(root, 'note.txt'), path.join(root, 'text-alias.md'));

  const { child, base } = await startFolio(root);
  try {
    const info = await getJson(base, '/api/info');
    const token = info.body.token;

    // Only links resolving to files inside the folder are listed.
    const tree = await getJson(base, '/api/tree');
    assert.deepEqual(tree.body.files, ['good.md', 'real.md', 'sub/inner.md', 'text-alias.md']);

    // In-root links read and write through to the real file; the link itself stays.
    assert.equal((await getText(base, '/api/file?path=' + encodeURIComponent('good.md'))).text, 'real\n');
    const put = await putFile(base, 'good.md', 'via link\n', { token, force: true });
    assert.equal(put.status, 200);
    assert.equal(fs.readFileSync(path.join(root, 'real.md'), 'utf8'), 'via link\n');
    assert.ok(fs.lstatSync(path.join(root, 'good.md')).isSymbolicLink());

    // Links leaving the folder and directory links are never served or saved through.
    for (const p of ['external.md', 'dirlink.md']) {
      assert.equal((await getText(base, '/api/file?path=' + encodeURIComponent(p))).status, 404, `read ${p}`);
      assert.equal((await getBytes(base, '/raw/' + encodeURIComponent(p))).status, 404, `raw ${p}`);
      const w = await putFile(base, p, 'x\n', { token, force: true });
      assert.ok(w.status === 400 || w.status === 403, `write ${p} -> ${w.status}`);
    }
    assert.equal(fs.readFileSync(path.join(outside, 'secret.md'), 'utf8'), 'secret\n');
    // A Markdown-named link can't be used to save over a non-Markdown file.
    const typed = await putFile(base, 'text-alias.md', 'changed\n', { token, force: true });
    assert.equal(typed.status, 403);
    assert.equal(fs.readFileSync(path.join(root, 'note.txt'), 'utf8'), 'original\n');
    // A broken link can't be read.
    assert.equal((await getText(base, '/api/file?path=' + encodeURIComponent('broken.md'))).status, 404);
    assert.equal((await getText(base, '/api/file?path=' + encodeURIComponent('sub/inner.md'))).status, 200);
  } finally {
    await stopFolio(child);
  }
});

test('searches inside the listed Markdown files', async (t) => {
  const dir = tmpDir(t);
  fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'node_modules'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'plan.md'), '# Plan\n\nRotate the Session key daily.\n');
  fs.writeFileSync(path.join(dir, 'docs', 'long.md'), 'x'.repeat(300) + 'session' + 'y'.repeat(300) + '\n');
  fs.writeFileSync(path.join(dir, 'many.md'), 'session\n'.repeat(20));
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'session\n');
  fs.writeFileSync(path.join(dir, 'node_modules', 'x.md'), 'session\n');
  const { child, base } = await startFolio(dir);
  try {
    const { body } = await getJson(base, '/api/search?q=' + encodeURIComponent('  SESSION '));
    assert.deepEqual(body.hits[0], { path: 'docs/long.md', line: 1, text: body.hits[0].text });
    assert.ok(body.hits[0].text.startsWith('…') && body.hits[0].text.endsWith('…') && body.hits[0].text.includes('session'));
    assert.equal(body.hits.filter((h) => h.path === 'many.md').length, 5);
    assert.deepEqual(body.hits.find((h) => h.path === 'plan.md'), { path: 'plan.md', line: 3, text: 'Rotate the Session key daily.' });
    assert.equal(body.hits.length, 7); // nothing from .txt files or node_modules
    assert.deepEqual((await getJson(base, '/api/search?q=%20')).body.hits, []);
  } finally {
    await stopFolio(child);
  }
});
