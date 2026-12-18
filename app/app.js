/* Folio — local Markdown reader and editor. No network access; everything runs on this machine. */
(() => {
  'use strict';

  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const MD_RE = /\.(md|markdown|mdown|mkd|mkdn|mdx)$/i;
  const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  const MOD = IS_MAC ? '⌘' : 'Ctrl+';
  const SHIFT = IS_MAC ? '⇧' : 'Shift+';
  const ALT = IS_MAC ? '⌥' : 'Alt+';

  /* ------------------------------------------------------------------ icons */
  const svg = (d, extra = '') =>
    `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${d}</svg>`;
  const ICON = {
    sidebar: svg('<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/>'),
    search: svg('<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>'),
    copy: svg('<rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V6.5A2.5 2.5 0 0 0 13.5 4h-7A2.5 2.5 0 0 0 4 6.5v7A2.5 2.5 0 0 0 6.5 16H8"/>'),
    check: svg('<path d="m5 12.5 4.5 4.5L19 7.5"/>'),
    print: svg('<path d="M7 9V4h10v5"/><rect x="3.5" y="9" width="17" height="8" rx="2"/><path d="M7 14h10v6H7z"/>'),
    settings: svg('<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>'),
    chev: svg('<path d="m9 6 6 6-6 6"/>', 'class="chev"').replace('class="icon" ', ''),
    file: svg('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>'),
    newFile: svg('<path d="M12 5v14M5 12h14"/>'),
    more: svg('<circle cx="5.5" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="18.5" cy="12" r="1.4" fill="currentColor" stroke="none"/>'),
    pin: svg('<path d="M9 4h6l-1 6 3 3v1.5H7V13l3-3z"/><path d="M12 14.5V20"/>'),
    x: svg('<path d="m7 7 10 10M17 7 7 17"/>'),
    folder: svg('<path d="M3.5 7.5A2.5 2.5 0 0 1 6 5h3.5l2 2.5H18a2.5 2.5 0 0 1 2.5 2.5v7A2.5 2.5 0 0 1 18 19.5H6A2.5 2.5 0 0 1 3.5 17z"/>'),
    open: svg('<path d="M3.5 17V7.5A2.5 2.5 0 0 1 6 5h3.5l2 2.5H16a2.5 2.5 0 0 1 2.5 2.5v.5"/><path d="M3.5 17 6 11.6A2 2 0 0 1 7.8 10.5h12a1.2 1.2 0 0 1 1.1 1.7L18.6 18a2.5 2.5 0 0 1-2.3 1.5H6A2.5 2.5 0 0 1 3.5 17z"/>'),
    download: svg('<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>'),
    alert: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5M12 16h.01"/>'),
    read: svg('<path d="M3 6.5c2.6-1.6 5.6-1.6 9 .6 3.4-2.2 6.4-2.2 9-.6V19c-2.6-1.6-5.6-1.6-9 .6-3.4-2.2-6.4-2.2-9-.6z"/><path d="M12 7.1v12.5"/>'),
    split: svg('<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M12 4.5v15"/>'),
    write: svg('<path d="M4 20h4L18.5 9.5a2.8 2.8 0 0 0-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>'),
    note: svg('<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>'),
    tip: svg('<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.2 1 2V16h5.2v-.2c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z"/>'),
    important: svg('<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v9a2.5 2.5 0 0 1-2.5 2.5H10l-5 4V5.5z"/><path d="M12 7v4M12 14h.01"/>'),
    warning: svg('<path d="M10.3 4.2 2.8 17.5A2 2 0 0 0 4.5 20.5h15a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0z"/><path d="M12 9.5v4M12 17h.01"/>'),
    caution: svg('<path d="M8.2 3h7.6L21 8.2v7.6L15.8 21H8.2L3 15.8V8.2z"/><path d="M12 8v4.5M12 16h.01"/>'),
    // toolbar
    heading: svg('<path d="M6 5v14M17 5v14M6 12h11"/>'),
    bold: svg('<path d="M7 5h5.5a3.5 3.5 0 0 1 0 7H7zM7 12h6.5a3.5 3.5 0 0 1 0 7H7z"/>', 'stroke-width="2.1"'),
    italic: svg('<path d="M11 5h7M6 19h7M14.5 5l-5 14"/>'),
    strike: svg('<path d="M4 12h16M16.5 7.5C15.8 5.9 14.1 5 12 5 9.5 5 7.7 6.3 7.7 8.2c0 1.1.6 2 1.7 2.6M8 16.3c.7 1.7 2.4 2.7 4.5 2.7 2.6 0 4.3-1.3 4.3-3.2 0-.5-.1-1-.4-1.4"/>'),
    code: svg('<path d="m8.5 8-4 4 4 4M15.5 8l4 4-4 4"/>'),
    link: svg('<path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1"/><path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1"/>'),
    ul: svg('<path d="M9.5 6.5h10M9.5 12h10M9.5 17.5h10"/><circle cx="5" cy="6.5" r="1" fill="currentColor"/><circle cx="5" cy="12" r="1" fill="currentColor"/><circle cx="5" cy="17.5" r="1" fill="currentColor"/>'),
    ol: svg('<path d="M10.5 6.5h9M10.5 12h9M10.5 17.5h9M4.5 4.8 6 4v5M4.3 14.6c.3-.6.9-1 1.6-1 .9 0 1.6.6 1.6 1.4 0 1.3-3.2 2.1-3.2 3.5h3.3"/>'),
    task: svg('<rect x="3.5" y="4.5" width="6" height="6" rx="1.5"/><path d="m5 7.6 1.3 1.3L8.4 6.6M13 7.5h7.5M13 16.5h7.5"/><rect x="3.5" y="13.5" width="6" height="6" rx="1.5"/>'),
    quote: svg('<path d="M5 6v12M10 8h9.5M10 12h9.5M10 16h6"/>'),
    codeblock: svg('<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="m10 10-2 2 2 2M14 10l2 2-2 2"/>'),
    table: svg('<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M3.5 10h17M3.5 15h17M10 4.5v15"/>'),
    hr: svg('<path d="M4 12h16"/><path d="M9 7.5h6M9 16.5h6" opacity=".45"/>'),
    find: svg('<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>'),
    // review
    comment: svg('<path d="M5.5 5h13A2.5 2.5 0 0 1 21 7.5v7a2.5 2.5 0 0 1-2.5 2.5H12l-4.5 3.5V17h-2A2.5 2.5 0 0 1 3 14.5v-7A2.5 2.5 0 0 1 5.5 5z"/>'),
    up: svg('<path d="m6 14.5 6-6 6 6"/>'),
    down: svg('<path d="m6 9.5 6 6 6-6"/>'),
    follow: svg('<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>'),
  };

  /* -------------------------------------------------------------- settings */
  const THEME_IDS = ['standard', 'paper', 'sepia', 'forest'];
  const DEFAULTS = {
    mode: 'system', theme: 'standard', font: 'serif', size: 17,
    width: 'medium', codeWrap: false, toc: true, sidebar: true,
    autosave: true, lineNumbers: false, split: 50, follow: false,
  };
  const KEY = 'folio.settings';
  let settings = { ...DEFAULTS };
  try { Object.assign(settings, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch {}
  for (const k in settings) if (!(k in DEFAULTS)) delete settings[k]; // drop retired settings
  if (!THEME_IDS.includes(settings.theme)) settings.theme = DEFAULTS.theme;
  const saveSettings = () => { try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch {} };
  const darkMQ = matchMedia('(prefers-color-scheme: dark)');
  const isDark = () => settings.mode === 'dark' || (settings.mode === 'system' && darkMQ.matches);
  const narrow = () => innerWidth <= 860;

  function applySettings() {
    const d = document.documentElement;
    const prevMode = d.dataset.mode;
    d.dataset.mode = isDark() ? 'dark' : 'light';
    d.dataset.theme = settings.theme;
    d.dataset.font = settings.font;
    d.dataset.width = settings.width;
    d.style.setProperty('--font-size', settings.size + 'px');
    d.style.setProperty('--split', settings.split + '%');
    document.body.classList.toggle('code-wrap', !!settings.codeWrap);
    document.body.classList.toggle('hide-toc', !settings.toc);
    document.body.classList.toggle('sidebar-collapsed', !settings.sidebar);
    editor?.setLineNumbers(!!settings.lineNumbers);
    $('#followBtn')?.setAttribute('aria-pressed', String(!!settings.follow));
    if (prevMode !== d.dataset.mode) { mermaidCache.clear(); renderMermaidAll(); }
  }
  darkMQ.addEventListener('change', applySettings);

  function setSetting(k, v, persist = true) {
    settings[k] = v;
    if (persist) saveSettings();
    applySettings();
    renderSettings();
    if (k === 'autosave') { if (v && state.dirty) scheduleSave(); else if (!v) clearTimeout(saveTimer); }
  }

  /* -------------------------------------------------------------- path utils */
  const dirname = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
  const basename = (p) => p.slice(p.lastIndexOf('/') + 1);
  function joinPath(base, rel) {
    const parts = (rel.startsWith('/') ? rel.slice(1) : (base ? base + '/' : '') + rel).split('/');
    const out = [];
    for (const part of parts) {
      if (!part || part === '.') continue;
      if (part === '..') out.pop(); else out.push(part);
    }
    return out.join('/');
  }
  const isExternal = (u) => /^[a-z][a-z0-9+.-]*:|^\/\//i.test(u);
  const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const encodePath = (p) => p.split('/').map(encodeURIComponent).join('/');

  // Decode file bytes. The editor works with \n; we remember CRLF and a BOM to restore them on save,
  // and refuse to save files that aren't valid UTF-8 (saving would replace characters with U+FFFD).
  function decodeFile(buf) {
    let text, utf8 = true;
    try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf); }
    catch { utf8 = false; text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(buf); }
    const bom = text.charCodeAt(0) === 0xFEFF;
    if (bom) text = text.slice(1);
    const crlf = /\r\n/.test(text);
    return { text: text.replace(/\r\n?/g, '\n'), format: { bom, crlf, utf8 } };
  }
  const encodeText = (text, f) => (f?.bom ? '\uFEFF' : '') + (f?.crlf ? text.replace(/\n/g, '\r\n') : text);

  /* --------------------------------------------------------------- sources */
  // A "source" lists, reads and writes files. Two kinds:
  //   server — started via the `folio` command: live reload, saving through the local server
  //   app    — the Folio desktop app: the window's folder, through the app's own commands
  let source = null;

  // The desktop app (Tauri). Each window has one folder open; the app only lets it touch that folder.
  const TAURI = window.__TAURI__ || null;
  const invoke = (cmd, args) => TAURI.core.invoke(cmd, args).catch((e) => { throw new Error(String(e)); });

  // One source per folder open in the window (a window's tabs can come from several folders).
  async function connectApp(info) {
    const root = info.id;
    const src = {
      kind: 'app', name: info.name, info, rootId: root,
      files: [],
      folders: [],          // a file opened on its own: the subfolders shown beside it
      listed: new Set(),    // …and the open ones the app has read
      dirs: savedTreeDirs(info.root), // folders open in the sidebar's tree
      sentDirs: '',
      setTree(t) { this.files = t.files; this.folders = t.folders; this.listed = new Set(t.open); this.sentDirs = t.open.join('\n'); },
      async refresh() { this.setTree(await invoke('list_tree', { root })); },
      async read(p) {
        const buf = await invoke('read_file', { root, path: p });
        // The first 8 bytes are the file's modification time (ms, float64 little-endian).
        const mtime = new DataView(buf).getFloat64(0, true);
        return { ...decodeFile(new Uint8Array(buf, 8)), mtime };
      },
      asset(p) { return TAURI.core.convertFileSrc(`${root}/${p}`, 'folio'); },
      search(q) { return invoke('search_files', { root, query: q }); },
      openOther(p) { invoke('open_local', { root, path: p }).catch((e) => toast(e.message)); },
      canWrite(p) { return MD_RE.test(p); },
      canCreate() { return true; },
      write(p, text, { mtime, force, format } = {}) {
        return invoke('write_file', { root, path: p, text: encodeText(text, format), baseMtime: mtime || null, force: !!force });
      },
      async create(p, text) {
        const rel = await invoke('create_file', { root, path: p, text });
        await this.refresh();
        return rel;
      },
    };
    await src.refresh();
    trackListing(src);
    await syncDirs(src);
    return src;
  }

  // Native yes/no question in the app, the browser's confirm() otherwise.
  function askUser(message, ok) {
    if (TAURI) return invoke('ask', { message, ok, cancel: 'Cancel' }).catch(() => false);
    return Promise.resolve(confirm(message));
  }

  async function connectServer() {
    if (!location.protocol.startsWith('http')) return null;
    try {
      const res = await fetch('api/info', { cache: 'no-store' });
      if (!res.ok) return null;
      const info = await res.json();
      const headers = { 'X-Folio-Token': info.token };
      // folio makes a new token each time it starts; fetch it again if the server was restarted.
      const refreshToken = async () => {
        try { headers['X-Folio-Token'] = (await (await fetch('api/info', { cache: 'no-store' })).json()).token; return true; }
        catch { return false; }
      };
      const src = {
        kind: 'server', name: info.name, info,
        files: [],
        async refresh() { this.files = (await (await fetch('api/tree', { cache: 'no-store' })).json()).files; },
        async read(p) {
          const r = await fetch('api/file?path=' + encodeURIComponent(p), { cache: 'no-store' });
          if (!r.ok) throw new Error(r.status === 404 ? 'not-found' : 'HTTP ' + r.status);
          return { ...decodeFile(await r.arrayBuffer()), mtime: Number(r.headers.get('X-Folio-Mtime')) || 0 };
        },
        asset(p) { return 'raw/' + encodePath(p); },
        async search(q) { return (await (await fetch('api/search?q=' + encodeURIComponent(q), { cache: 'no-store' })).json()).hits; },
        canWrite(p) { return MD_RE.test(p); },
        canCreate() { return true; },
        async write(p, text, { mtime, force, format } = {}) {
          let r;
          const put = () => fetch('api/file?path=' + encodeURIComponent(p), {
            method: 'PUT', body: encodeText(text, format), keepalive: text.length < 60000,
            headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8', 'X-Folio-Base-Mtime': String(mtime || ''), ...(force ? { 'X-Folio-Force': '1' } : {}) },
          });
          try {
            r = await put();
            if (r.status === 403 && (await refreshToken())) r = await put();
          } catch { throw new Error('Folio’s server isn’t running. Start folio again to save.'); }
          const body = await r.json().catch(() => ({}));
          if (r.status === 409) return { conflict: body.error === 'missing' ? 'missing' : 'changed' };
          if (!r.ok) throw new Error(body.error || 'Could not save (HTTP ' + r.status + ')');
          return { mtime: body.mtime };
        },
        async create(p, text) {
          const post = () => fetch('api/new?path=' + encodeURIComponent(p), { method: 'POST', body: text, headers });
          let r = await post();
          if (r.status === 403 && (await refreshToken())) r = await post();
          const body = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(body.error || 'Could not create the file');
          await this.refresh();
          return body.path;
        },
      };
      await src.refresh();
      trackListing(src);
      const es = new EventSource('api/events');
      es.addEventListener('change', (e) => { const p = JSON.parse(e.data).path; if (source === src) onFileChanged(p); noteChange(src, p); });
      es.addEventListener('tree', async () => { if (source === src) { await src.refresh(); renderTree(); } });
      src.close = () => es.close();
      return src;
    } catch { return null; }
  }

  // Pickers belong to the app; in a browser, `folio <path>` opens files.
  const openFolderPicker = () => { if (TAURI) invoke('pick', { folder: true }); };
  const openFilePicker = () => { if (TAURI) invoke('pick', { folder: false }); };
  // A file dropped on the browser page would replace it; the app takes drops itself.
  if (!TAURI) {
    addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault(); });
    addEventListener('drop', (e) => {
      if (!e.dataTransfer?.types?.includes('Files')) return;
      e.preventDefault(); toast('To read another file, run folio with its path in Terminal');
    });
  }

  /* ------------------------------------------------------------- markdown */
  function tex(src, display) {
    try { return katex.renderToString(src, { displayMode: display, throwOnError: false, strict: 'ignore', output: 'htmlAndMathml' }); }
    catch { return `<span class="math-error">${escapeHtml(src)}</span>`; }
  }
  const mathBlock = {
    name: 'mathBlock', level: 'block',
    start(src) { const m = src.match(/(?:^|\n)[ \t]*(\$\$|\\\[)/); return m ? m.index + (m[0].length - m[1].length) : undefined; },
    tokenizer(src) {
      const m = /^[ \t]*\$\$([\s\S]+?)\$\$[ \t]*(?:\n+|$)/.exec(src) || /^[ \t]*\\\[([\s\S]+?)\\\][ \t]*(?:\n+|$)/.exec(src);
      if (m) return { type: 'mathBlock', raw: m[0], text: m[1].trim() };
    },
    renderer(t) { return `<div class="math-block">${tex(t.text, true)}</div>\n`; },
  };
  const mathInline = {
    name: 'mathInline', level: 'inline',
    start(src) { const i = src.search(/\$|\\\(/); return i < 0 ? undefined : i; },
    tokenizer(src) {
      let m = /^\$\$(?!\$)([\s\S]+?)\$\$/.exec(src);
      if (m) return { type: 'mathInline', raw: m[0], text: m[1], display: true };
      m = /^\$(?![\s$])((?:\\.|[^\\$\n])+?)(?<![\s\\])\$(?!\d)/.exec(src);
      if (m) return { type: 'mathInline', raw: m[0], text: m[1], display: false };
      m = /^\\\(([\s\S]+?)\\\)/.exec(src);
      if (m) return { type: 'mathInline', raw: m[0], text: m[1], display: false };
    },
    renderer(t) { return tex(t.text, t.display); },
  };
  const highlightExt = { // ==highlighted text==
    name: 'mark', level: 'inline',
    start(src) { const i = src.indexOf('=='); return i < 0 ? undefined : i; },
    tokenizer(src) {
      const m = /^==(?=\S)([^=\n]+?)(?<=\S)==/.exec(src);
      if (m) return { type: 'mark', raw: m[0], tokens: this.lexer.inlineTokens(m[1]) };
    },
    renderer(t) { return `<mark>${this.parser.parseInline(t.tokens)}</mark>`; },
  };

  let slugCounts = new Map();
  function slugify(text) {
    const s = text.toLowerCase().trim()
      .replace(/<[^>]*>/g, '')
      .replace(/[^\p{L}\p{N}\s_-]/gu, '')
      .replace(/\s+/g, '-') || 'section';
    const n = slugCounts.get(s) || 0;
    slugCounts.set(s, n + 1);
    return n ? `${s}-${n}` : s;
  }
  // Parse heading HTML in an inert document: nothing in it loads or runs (unlike a detached <div>).
  const inertText = (html) => new DOMParser().parseFromString(html, 'text/html').body.textContent || '';
  marked.use({
    gfm: true, breaks: false,
    extensions: [mathBlock, mathInline, highlightExt],
    renderer: {
      heading({ tokens, depth }) {
        const html = this.parser.parseInline(tokens);
        // id is applied after sanitizing; DOMPurify drops ids like "images" or "forms".
        return `<h${depth} data-hid="${escapeHtml(slugify(inertText(html)))}">${html}</h${depth}>\n`;
      },
    },
  });

  function splitFrontMatter(text) {
    const m = /^﻿?---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(text);
    if (!m) return { body: text, meta: null, lines: 0 };
    const meta = []; let cur = null;
    for (const line of m[1].split(/\r?\n/)) {
      const kv = /^([A-Za-z0-9_][\w .-]*):\s*(.*)$/.exec(line);
      if (kv) { cur = [kv[1], kv[2]]; meta.push(cur); }
      else if (cur && line.trim()) cur[1] += (cur[1] ? '\n' : '') + line.trim();
    }
    return { body: text.slice(m[0].length), meta: meta.length ? meta : null, lines: (m[0].match(/\n/g) || []).length };
  }

  // Render Markdown and tag each top-level block with the source line it starts on (for scroll sync).
  // The comparison behind the change marks lives in compare.js.
  const { blockKey, pairBlocks, wordOps } = window.FolioCompare;
  function markdownToHtml(body, lineOffset) {
    slugCounts = new Map();
    const tokens = marked.lexer(body);
    let line = lineOffset + 1, out = '';
    state.blocks = [];
    for (const tok of tokens) {
      const start = line;
      line += (tok.raw.match(/\n/g) || []).length;
      if (tok.type === 'space') continue;
      state.blocks.push({ line: start, tok, key: blockKey(tok) });
      const one = [tok]; one.links = tokens.links;
      out += marked.parser(one).replace(/^(\s*<[a-zA-Z][\w-]*)/, `$1 data-line="${start}"`);
    }
    return out;
  }

  DOMPurify.addHook('uponSanitizeElement', (node, data) => {
    if (data.tagName === 'input' && (node.getAttribute('type') || '').toLowerCase() !== 'checkbox') node.parentNode?.removeChild(node);
  });
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (node.tagName === 'INPUT') { node.setAttribute('disabled', ''); node.removeAttribute('name'); node.removeAttribute('form'); }
  });
  const PURIFY = {
    ADD_ATTR: ['target', 'align'],
    ADD_TAGS: ['annotation', 'semantics'],
    FORBID_TAGS: ['style', 'form', 'button', 'textarea', 'select', 'option', 'dialog'],
    FORBID_ATTR: ['autofocus', 'formaction', 'action'],
  };
  // Ids inside the document get a prefix so a heading called "Settings" or raw HTML with
  // id="toast" can't collide with the app's own elements.
  const DOC_ID = 'doc-';
  const docEl = (id) => document.getElementById(DOC_ID + id);

  /* ---------------------------------------------------------------- state */
  const state = {
    path: null,
    text: '',      // what the editor / reader shows now
    saved: '',     // what we believe is on disk
    mtime: 0,      // disk modification time when last read or saved
    dirty: false,
    view: 'read',  // read | split | write
    headings: [],
    lines: [],     // [{line, el}] for scroll sync
    blocks: [],    // [{line, tok, key}] the top-level blocks as last rendered (for change marks)
    format: { bom: false, crlf: false, utf8: true }, // how the file is encoded on disk
  };
  // Can the current file be saved? (Not if the browser has no write access or it isn't UTF-8.)
  const writable = () => !!(state.path && source?.canWrite(state.path) && state.format.utf8);
  const doc = $('#doc'), main = $('#main'), reader = $('#reader');
  let mermaidSeq = 0;
  const hlCache = new Map(), mermaidCache = new Map();
  const previewScroller = () => (state.view === 'split' && !narrow() ? reader : main);

  function pickDefault(files) {
    const pref = (re) => files.find((f) => !f.includes('/') && re.test(f)) || files.find((f) => re.test(basename(f)));
    return pref(/^readme\.(md|markdown)$/i) || pref(/^index\.(md|markdown)$/i) || files[0];
  }

  // Before leaving the current file: save (autosave) or ask. Returns false to stay.
  async function leaveCurrentFile() {
    if (!state.dirty || !state.path) return true;
    clearTimeout(saveTimer);
    if (settings.autosave && writable()) {
      await save();
      if (!state.dirty) return true;
    }
    return askUser(`“${basename(state.path)}” has unsaved changes. Leave without saving them?`, 'Discard Changes');
  }

  let openSeq = 0;
  async function openFile(path, { push = true, hash = null, keepScroll = false, force = false } = {}) {
    if (!source) return;
    const seq = ++openSeq;
    const changedFile = state.path !== path;
    // Same file with unsaved edits (clicking it again, a self-link, Back): never swap in the disk copy.
    if (!changedFile && state.dirty) { if (hash) scrollToId(hash); return; }
    if (changedFile && !force && !(await leaveCurrentFile())) return;
    let res;
    try { res = await source.read(path); }
    catch (e) {
      if (seq === openSeq) showError(path, e.message === 'not-found' ? 'This file no longer exists.' : 'This file could not be read.');
      return;
    }
    if (seq !== openSeq) return; // a later click won
    // Typed into the previous file while this one was loading: save or ask again.
    if (changedFile && state.dirty && !force && !(await leaveCurrentFile())) return;
    if (seq !== openSeq) return;
    document.body.classList.remove('empty');
    const prevScroll = previewScroller().scrollTop;
    clearTimeout(saveTimer);
    state.path = path; state.text = res.text; state.saved = res.text; state.mtime = res.mtime; state.dirty = false;
    state.format = res.format;
    noteOpened();
    retryDelay = 0;
    setSaveState('saved');
    hideBanner();
    if (push && changedFile && source.kind === 'server') {
      history.pushState({ path }, '', '?file=' + encodeURIComponent(path) + (hash ? '#' + hash : ''));
    }
    if (editor) {
      if (changedFile) { editor.load(res.text); resetCursorStatus(); }
      else editor.setText(res.text);
    }
    await render();
    updateTitle();
    renderCrumbs();
    if (changedFile) revealInTree(path);
    markActiveInTree();
    if (source.kind === 'app') {
      const t = activeTab();
      if (t) { t.root = source.rootId; t.path = path; renderTabs(); }
      if (changedFile) invoke('note_open', { root: source.rootId, path }).catch(() => {});
    }
    updateSaveStatus();
    if (keepScroll && !changedFile) previewScroller().scrollTo({ top: prevScroll, behavior: 'instant' });
    else if (hash) scrollToId(hash, false);
    else { previewScroller().scrollTo({ top: 0, behavior: 'instant' }); editor?.scrollToLine(1); }
    if (narrow() && changedFile && settings.sidebar) setSetting('sidebar', false, false);
  }

  // Nothing editable stays on screen after a failed open, so later typing can't be saved into the wrong file.
  async function showError(path, msg) {
    clearTimeout(saveTimer);
    state.path = null; state.text = ''; state.saved = ''; state.dirty = false; state.mtime = 0;
    hideBanner();
    editor?.load('');
    if (state.view !== 'read') await setView('read');
    doc.innerHTML = `<div class="error-state"><h2>Can’t open ${escapeHtml(basename(path))}</h2><p>${escapeHtml(msg)}</p></div>`;
    $('#toc').innerHTML = ''; $('#docMeta').textContent = '';
    state.headings = []; state.lines = [];
    reviewPass();
    renderCrumbs(); updateTitle(); updateSaveStatus(); markActiveInTree();
    if (source?.refresh) { await source.refresh(); renderTree(); }
  }

  let previewStale = false;
  async function render() {
    if (state.view === 'write') { previewStale = true; updateMeta(splitFrontMatter(state.text).body); reviewPass(); return; }
    previewStale = false;
    const { body, meta, lines } = splitFrontMatter(state.text);
    const sc = previewScroller();
    const keep = sc.scrollTop;
    const clean = DOMPurify.sanitize(markdownToHtml(body, lines), PURIFY);
    let fm = '';
    if (meta) {
      fm = `<details class="frontmatter"${doc.querySelector('.frontmatter[open]') ? ' open' : ''}><summary>${ICON.chev}<span>Properties</span></summary><dl>${
        meta.map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v.replace(/^["']|["']$/g, ''))}</dd>`).join('')
      }</dl></details>`;
    }
    doc.innerHTML = fm + clean;
    for (const el of $$('[id]', doc)) el.id = DOC_ID + el.id;
    for (const el of $$('[data-hid]', doc)) {
      if (/^H[1-6]$/.test(el.tagName)) el.id = DOC_ID + el.dataset.hid;
      el.removeAttribute('data-hid');
    }
    enhance();
    state.lines = $$('[data-line]', doc).map((el) => ({ line: +el.dataset.line, el }));
    reviewPass();
    updateMeta(body);
    sc.scrollTop = keep;
  }

  function countWords(text) {
    return (text.replace(/```[\s\S]*?```/g, '').match(/[\p{L}\p{N}’']+/gu) || []).length;
  }
  function updateMeta(body) {
    const words = countWords(body);
    const mins = Math.max(1, Math.round(words / 230));
    const el = $('#docMeta');
    el.textContent = `${mins} min read`;
    el.title = `${words.toLocaleString()} words`;
    $('#wordCount').textContent = `${words.toLocaleString()} word${words === 1 ? '' : 's'}`;
  }

  /* --------------------------------------------------- post-render polish */
  function highlightCode(text, lang) {
    const key = lang + '\u0000' + text;
    let html = hlCache.get(key);
    if (html === undefined) {
      html = hljs.highlight(text, { language: lang, ignoreIllegals: true }).value;
      if (hlCache.size > 300) hlCache.clear();
      hlCache.set(key, html);
    }
    return html;
  }

  function enhance() {
    const base = dirname(state.path || '');

    // Code blocks → card with language label and copy button
    for (const pre of $$('pre', doc)) {
      const code = pre.querySelector('code');
      if (!code || pre.closest('.codeblock')) continue;
      const lang = ((code.className.match(/language-([^\s]+)/) || [])[1] || '').toLowerCase();
      const text = code.textContent;
      if (lang === 'mermaid') {
        const box = document.createElement('div');
        box.className = 'mermaid-block';
        box.dataset.src = text;
        if (pre.dataset.line) box.dataset.line = pre.dataset.line;
        pre.replaceWith(box);
        continue;
      }
      if (lang && hljs.getLanguage(lang)) code.innerHTML = highlightCode(text, lang);
      const wrap = document.createElement('div');
      wrap.className = 'codeblock';
      if (pre.dataset.line) { wrap.dataset.line = pre.dataset.line; pre.removeAttribute('data-line'); }
      wrap.innerHTML = `<div class="codeblock-head"><span class="lang">${escapeHtml(lang || 'text')}</span><button class="copy-btn" type="button">${ICON.copy}<span>Copy</span></button></div>`;
      pre.replaceWith(wrap);
      wrap.appendChild(pre);
      wrap.querySelector('.copy-btn').addEventListener('click', (e) => {
        const btn = e.currentTarget;
        copyText(text.replace(/\n$/, '')).then(() => {
          btn.classList.add('copied'); btn.innerHTML = `${ICON.check}<span>Copied</span>`;
          setTimeout(() => { btn.classList.remove('copied'); btn.innerHTML = `${ICON.copy}<span>Copy</span>`; }, 1600);
        });
      });
    }

    // Tables scroll horizontally inside a rounded frame
    for (const t of $$('table', doc)) {
      if (t.parentElement.classList.contains('table-wrap')) continue;
      const w = document.createElement('div'); w.className = 'table-wrap';
      if (t.dataset.line) { w.dataset.line = t.dataset.line; t.removeAttribute('data-line'); }
      t.replaceWith(w); w.appendChild(t);
    }

    // Task lists
    for (const cb of $$('li > input[type="checkbox"], li > p:first-child > input[type="checkbox"]', doc)) {
      const li = cb.closest('li'); li.classList.add('task'); if (cb.checked) li.classList.add('done');
    }

    // GitHub-style alerts: > [!NOTE]
    for (const bq of $$('blockquote', doc)) {
      const p = bq.firstElementChild;
      if (!p || p.tagName !== 'P') continue;
      const m = /^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i.exec(p.innerHTML);
      if (!m) continue;
      const kind = m[1].toLowerCase();
      p.innerHTML = p.innerHTML.slice(m[0].length).replace(/^<br>\s*/, '');
      if (!p.innerHTML.trim()) p.remove();
      bq.classList.add('callout', 'callout-' + kind);
      const title = document.createElement('div');
      title.className = 'callout-title';
      title.innerHTML = ICON[kind] + `<span>${kind[0].toUpperCase() + kind.slice(1)}</span>`;
      bq.prepend(title);
    }

    // Images: resolve paths relative to the current file
    for (const img of $$('img, video, source', doc)) {
      const src = img.getAttribute('src');
      if (!src || isExternal(src) || src.startsWith('data:') || src.startsWith('blob:')) continue;
      let rel;
      try { rel = decodeURIComponent(src.split(/[?#]/)[0]); } catch { rel = src.split(/[?#]/)[0]; }
      const p = joinPath(src.startsWith('/') ? '' : base, rel);
      img.removeAttribute('src');
      Promise.resolve(source?.asset(p)).then((u) => { if (u) img.src = u; });
      if (img.tagName === 'IMG') img.loading = 'lazy';
    }

    // Links
    for (const a of $$('a[href]', doc)) {
      const href = a.getAttribute('href');
      if (href.startsWith('#')) {
        a.addEventListener('click', (e) => { e.preventDefault(); scrollToId(decodeURIComponent(href.slice(1))); });
      } else if (isExternal(href)) {
        a.target = '_blank'; a.rel = 'noopener noreferrer';
      } else {
        const [pathPart, frag] = href.split('#');
        let rel;
        try { rel = decodeURIComponent(pathPart.split('?')[0]); } catch { rel = pathPart.split('?')[0]; }
        const target = joinPath(pathPart.startsWith('/') ? '' : base, rel);
        if (MD_RE.test(target) || source?.files.includes(target)) {
          a.addEventListener('click', (e) => {
            if (e.metaKey || e.ctrlKey) { if (TAURI) { e.preventDefault(); openTab(source.rootId, target); } return; }
            e.preventDefault(); openFile(target, { hash: frag ? decodeURIComponent(frag) : null });
          });
        } else if (source?.kind === 'server') {
          a.href = source.asset(target); a.target = '_blank';
        } else if (source?.kind === 'app') {
          a.addEventListener('click', (e) => { e.preventDefault(); source.openOther(target); });
        }
      }
    }

    // Heading anchors + outline
    state.headings = [];
    for (const h of $$('h1, h2, h3, h4', doc)) {
      if (!h.id.startsWith(DOC_ID)) continue;
      const id = h.id.slice(DOC_ID.length);
      const a = document.createElement('a');
      a.className = 'anchor'; a.href = '#' + id; a.textContent = '#'; a.setAttribute('aria-hidden', 'true');
      a.addEventListener('click', (e) => { e.preventDefault(); scrollToId(id); });
      h.prepend(a);
      state.headings.push({ id, level: +h.tagName[1], text: h.textContent.replace(/^#/, '').trim(), el: h });
    }
    renderToc();
    renderMermaidAll();
  }

  /* -------------------------------------------------------------- mermaid */
  // Adds a script from the page's own folder; resolves when it has run.
  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src; s.onload = resolve; s.onerror = reject;
      document.head.appendChild(s);
    });
  }

  // Mermaid is most of the page's weight, so it loads only once a diagram shows up.
  let mermaidLoading = null;
  function renderMermaidAll() {
    const blocks = $$('.mermaid-block', doc).filter((b) => !b.dataset.done);
    if (!blocks.length) return;
    if (!window.mermaid) {
      if (!mermaidLoading) {
        mermaidLoading = loadScript('vendor/mermaid.min.js').then(renderMermaidAll, () => {
          mermaidLoading = null;
          for (const b of $$('.mermaid-block', doc)) if (!b.dataset.done) { b.classList.add('error'); b.textContent = 'Diagram error: could not load the diagram library'; }
        });
      }
      return;
    }
    const mode = isDark() ? 'dark' : 'light';
    const pending = [];
    for (const box of blocks) {
      const cached = mermaidCache.get(mode + '\u0000' + box.dataset.src);
      if (cached) { box.innerHTML = cached; box.dataset.done = '1'; }
      else pending.push(box);
    }
    if (!pending.length) return;
    const cs = getComputedStyle(document.documentElement);
    const v = (n) => cs.getPropertyValue(n).trim();
    mermaid.initialize({
      startOnLoad: false, securityLevel: 'strict', theme: 'base',
      fontFamily: v('--sans'),
      themeVariables: {
        darkMode: mode === 'dark',
        background: v('--raised'), primaryColor: v('--surface'), primaryBorderColor: v('--border-strong'),
        primaryTextColor: v('--text'), secondaryColor: v('--accent-soft'), tertiaryColor: v('--bg'),
        lineColor: v('--muted'), textColor: v('--body'), mainBkg: v('--surface'), nodeBorder: v('--border-strong'),
        clusterBkg: v('--bg'), clusterBorder: v('--border'), edgeLabelBackground: v('--raised'),
        noteBkgColor: v('--accent-soft'), noteBorderColor: v('--accent'),
        actorBkg: v('--surface'), actorBorder: v('--border-strong'), fontSize: '14px',
      },
    });
    for (const box of pending) {
      const id = 'mmd-' + (++mermaidSeq);
      const src = box.dataset.src;
      mermaid.render(id, src).then(({ svg: out }) => {
        if (mermaidCache.size > 50) mermaidCache.clear();
        mermaidCache.set(mode + '\u0000' + src, out);
        box.classList.remove('error'); box.innerHTML = out; box.dataset.done = '1';
      }).catch((err) => {
        box.classList.add('error');
        box.textContent = 'Diagram error: ' + String(err?.message || err).split('\n')[0];
        document.getElementById('d' + id)?.remove();
      });
    }
  }

  /* ---------------------------------------------------------------- outline */
  function renderToc() {
    const toc = $('#toc');
    const hs = state.headings;
    if (hs.length < 2) { toc.innerHTML = ''; return; }
    const min = Math.min(...hs.map((h) => h.level));
    toc.innerHTML = `<p class="toc-title">On this page</p><ol>${
      hs.map((h) => `<li><a href="#${escapeHtml(h.id)}" data-id="${escapeHtml(h.id)}" class="l${h.level - min + 1}">${escapeHtml(h.text)}</a></li>`).join('')
    }</ol>`;
    for (const a of $$('a', toc)) a.addEventListener('click', (e) => { e.preventDefault(); scrollToId(a.dataset.id); });
    spy();
  }
  function spy() {
    const hs = state.headings; if (!hs.length || state.view !== 'read') return;
    let cur = hs[0].id;
    for (const h of hs) { if (h.el.getBoundingClientRect().top < 120) cur = h.id; else break; }
    if (main.scrollTop + main.clientHeight >= main.scrollHeight - 4) cur = hs[hs.length - 1].id;
    for (const a of $$('#toc a')) a.classList.toggle('active', a.dataset.id === cur);
    const active = $('#toc a.active');
    if (active) {
      const toc = $('#toc'); const r = active.offsetTop;
      if (r < toc.scrollTop || r > toc.scrollTop + toc.clientHeight - 30) toc.scrollTop = r - 60;
    }
  }
  let spyRaf = 0;
  main.addEventListener('scroll', () => {
    $('#topbar').classList.toggle('scrolled', main.scrollTop > 4);
    if (!spyRaf) spyRaf = requestAnimationFrame(() => { spyRaf = 0; spy(); });
  }, { passive: true });

  function scrollToId(id, smooth = true) {
    const el = docEl(id);
    if (!el) return;
    el.scrollIntoView({ behavior: smooth && state.view === 'read' ? 'smooth' : 'instant', block: 'start' });
    if (source?.kind === 'server') history.replaceState(history.state, '', location.search + '#' + encodeURIComponent(id));
  }

  /* ------------------------------------------------------------ live reload */
  let pulseT = 0, savingText = null;
  async function onFileChanged(path) {
    if (path !== state.path) return;
    let res;
    try { res = await source.read(path); }
    catch (e) {
      // Deleted or moved away. Keep the text on screen and offer to put it back.
      if (e.message === 'not-found' && path === state.path) showConflict('missing');
      return;
    }
    if (path !== state.path) return;
    if (bannerKind === 'missing') hideBanner(); // it came back (editors often save by delete + recreate)
    // Our own save echoing back, or a touch without content change.
    if (res.text === state.saved || res.text === savingText) { if (res.text === state.saved) state.mtime = res.mtime; return; }
    if (res.text === state.text) { state.saved = res.text; state.mtime = res.mtime; state.dirty = false; updateSaveStatus(); return; }
    if (state.dirty) { showConflict('changed', res); return; }
    // Clean editor: take the new version from disk.
    state.saved = res.text; state.text = res.text; state.mtime = res.mtime; state.format = res.format;
    editor?.setText(res.text);
    await render();
    follow(source, path);
    const dot = $('#crumbs .live');
    if (dot) { dot.classList.add('pulse'); clearTimeout(pulseT); pulseT = setTimeout(() => dot.classList.remove('pulse'), 1200); }
  }

  /* ================================================================= REVIEW */
  // For reading a file somebody else (often an AI agent) keeps rewriting:
  //   changes  — what differs from the version you last read, marked in the rendered page
  //   comments — notes on passages, kept by Folio and never written into the file, copied out as feedback
  const docKey = () => (state.path && source
    ? (source.info?.root ? source.info.root + '/' : `${source.kind}:${source.name}/`) + state.path : null);

  /* ------------------------------------------------- the version you last read */
  // Kept in the page's storage too, so the marks are still there after Folio restarts: the 40
  // files read last, up to about a million characters in all (larger files last only while open).
  const bases = new Map(); // document -> { text, blocks, seen (when you last looked at it) }, oldest first
  const BASES_MAX = 40, READ_KEY = 'folio.read', READ_CHARS = 1e6, READ_FILE_MAX = 2e5;
  try { for (const [k, text, seen] of JSON.parse(localStorage.getItem(READ_KEY) || '[]')) bases.set(k, { text, blocks: null, seen }); } catch {}
  const basesToSave = new Set();
  let basesT = 0;
  function setBase(key, text) { if (key) putBase(key, { text, blocks: null, seen: bases.get(key)?.seen }); }
  function putBase(key, base) {
    bases.delete(key);
    if (base) bases.set(key, base); // no base: forget the file (it was deleted)
    if (bases.size > BASES_MAX) bases.delete(bases.keys().next().value);
    baseChanged(key);
  }
  function baseChanged(key) { basesToSave.add(key); clearTimeout(basesT); basesT = setTimeout(saveBases, 1000); }
  // Merge into what's stored, since other windows write there too.
  function saveBases() {
    clearTimeout(basesT);
    if (!basesToSave.size) return;
    let stored = [];
    try { stored = JSON.parse(localStorage.getItem(READ_KEY) || '[]'); } catch {}
    const m = new Map(stored.map(([k, ...v]) => [k, v]));
    for (const k of basesToSave) {
      m.delete(k);
      const b = bases.get(k);
      if (b && b.text.length <= READ_FILE_MAX) m.set(k, [b.text, b.seen || 0]);
    }
    basesToSave.clear();
    const list = [...m].map(([k, v]) => [k, ...v]);
    let total = list.reduce((n, [, t]) => n + t.length, 0);
    while (list.length > BASES_MAX || total > READ_CHARS) total -= list.shift()[1].length;
    try { localStorage.setItem(READ_KEY, JSON.stringify(list)); } catch {}
  }
  // Leaving: the file in front counts as looked at until now.
  const leaveBases = () => { if (state.path) seenFile(); saveBases(); };
  addEventListener('pagehide', leaveBases);
  document.addEventListener('visibilitychange', () => { if (document.hidden) leaveBases(); });
  // A file comes to the front: what's on screen counts as read, unless Folio holds an earlier reading of it.
  function noteOpened() { const k = docKey(); if (k && !bases.has(k)) setBase(k, state.text); seenFile(); }

  /* ------------------------------------------------------------- comparing */
  function blocksOf(body) {
    const tokens = marked.lexer(body);
    return { links: tokens.links, list: tokens.filter((t) => t.type !== 'space').map((tok) => ({ tok, key: blockKey(tok) })) };
  }

  // The text of a rendered block as a reader sees it, with where each piece sits in the page.
  // Skips Folio's own additions; a formula counts as one piece (its TeX source).
  const NOT_TEXT = '.anchor, .codeblock-head, .callout-title, .chg-gone, .mermaid-block';
  function textSegs(root) {
    const segs = []; let pos = 0;
    const add = (seg, text) => { segs.push({ ...seg, start: pos, text }); pos += text.length; };
    (function walk(n) {
      for (let c = n.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 3) { if (c.data) add({ node: c }, c.data); }
        else if (c.nodeType === 1 && !c.matches(NOT_TEXT)) {
          if (c.classList.contains('katex')) add({ el: c }, `$${c.querySelector('annotation')?.textContent || 'math'}$`);
          else walk(c);
        }
      }
    })(root);
    return { segs, text: segs.map((g) => g.text).join('') };
  }
  // Wrap the text from s to e (positions from textSegs) in <tag class>. Call from the end of the
  // page backwards: a wrap splits text nodes after its start, never before.
  function wrapText(segs, s, e, tag, cls, data) {
    for (let k = segs.length - 1; k >= 0; k--) {
      const g = segs[k], gs = g.start, ge = gs + g.text.length;
      if (ge <= s) break;
      if (gs >= e) continue;
      if (g.el) { g.el.classList.add(...cls.split(' ')); if (data) Object.assign(g.el.dataset, data); continue; }
      const node = g.node, a = Math.max(s, gs) - gs, b = Math.min(Math.min(e, ge) - gs, node.data.length);
      if (a >= b || !node.data.slice(a, b).trim()) continue; // gone already, or only the space between two blocks
      const mid = node.splitText(a);
      if (b - a < mid.data.length) mid.splitText(b - a);
      const w = document.createElement(tag);
      w.className = cls;
      if (data) Object.assign(w.dataset, data);
      mid.replaceWith(w); w.appendChild(mid);
    }
  }
  // Put `el` at position p: just before the character there (`before`), or just after the one ahead of it.
  function insertAt(segs, p, el, before) {
    if (!segs.length) return;
    const g = (before ? segs.find((x) => p < x.start + x.text.length) : segs.findLast((x) => x.start < p))
      || (before ? segs[segs.length - 1] : segs[0]);
    const k = p - g.start;
    if (g.el) { if (k <= 0) g.el.before(el); else g.el.after(el); return; }
    if (k <= 0) g.node.before(el);
    else if (k >= g.node.data.length) g.node.after(el);
    else g.node.splitText(k).before(el);
  }
  function unwrap(sel, cls) {
    for (const m of $$(sel, doc)) {
      if (m.classList.contains('katex')) { m.classList.remove(...cls.split(' ')); delete m.dataset.cmt; continue; }
      const p = m.parentNode; m.replaceWith(...m.childNodes); p.normalize();
    }
  }
  const snip = (s, n) => { s = s.replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s; };

  /* ---------------------------------------------------------- change marks */
  let hunks = [], curHunk = -1; // where each run of changes starts in the page; the one last jumped to

  function markChanges() {
    const key = docKey(), base = key && bases.get(key);
    if (!base || base.text === state.text) return;
    const old = splitFrontMatter(base.text), cur = splitFrontMatter(state.text);
    base.blocks ||= blocksOf(old.body);
    const A = base.blocks.list, B = state.blocks;
    const byLine = new Map(state.lines.map((l) => [l.line, l.el]));
    const { status, goneAt } = pairBlocks(A, B);

    const flow = []; // what got marked, in page order: [element, is it a wholly new block]
    const head = (s) => s.slice(0, s.length - splitFrontMatter(s).body.length);
    const fm = doc.querySelector('.frontmatter');
    if (fm && head(base.text) !== head(state.text)) { fm.classList.add('chg-block'); flow.push([fm, false]); }
    for (let j = 0; j <= B.length; j++) {
      const el = j < B.length ? byLine.get(B[j].line) : null;
      if (goneAt.has(j)) {
        let at = el;
        for (let k = j + 1; !at && k < B.length; k++) at = byLine.get(B[k].line);
        flow.push([goneMarker(goneAt.get(j), base.blocks.links, at), false]);
      }
      if (j === B.length) break;
      if (!status[j]) { flow.push(null); continue; }
      if (!el) continue;
      el.classList.add('chg-block');
      if (status[j].old) markWords(status[j].old, base.blocks.links, el);
      flow.push([el, !status[j].old]);
    }
    // Each reworded block and each removal is a change to stop at; new blocks in a row are one.
    hunks = flow.filter((f, i) => f && !(f[1] && flow[i - 1]?.[1])).map((f) => f[0]);
  }

  // Blocks that were removed: a thin marker where they used to be, which opens to show them.
  function goneMarker(blocks, links, before) {
    const m = document.createElement('div');
    m.className = 'chg-gone';
    const preview = snip(blocks.map((b) => b.key).join(' ').replace(/[#>*_`~|[\]()-]+/g, ' '), 64);
    m.innerHTML = `<button type="button" class="chg-gone-btn" aria-expanded="false" title="Show what was removed here">${ICON.chev}<span>Removed${preview ? ': ' + escapeHtml(preview) : ''}</span></button><div class="chg-gone-body" hidden></div>`;
    m.querySelector('button').addEventListener('click', (e) => {
      const btn = e.currentTarget, body = m.lastChild, open = body.hidden;
      if (open && !body.firstChild) {
        const toks = blocks.map((b) => b.tok); toks.links = links;
        body.innerHTML = DOMPurify.sanitize(marked.parser(toks), PURIFY);
        // It's a picture of old text, not part of the document: nothing in it links, loads or has an id.
        for (const el of $$('[id], [data-hid], [href], [src]', body)) for (const a of ['id', 'data-hid', 'href', 'src']) el.removeAttribute(a);
      }
      body.hidden = !open;
      btn.setAttribute('aria-expanded', String(open));
    });
    if (before) before.before(m); else doc.append(m);
    return m;
  }

  // A reworded block: highlight the words that are new, and leave a small mark where words went.
  function markWords(oldBlock, links, el) {
    if (el.matches('.mermaid-block')) return;
    const one = [oldBlock.tok]; one.links = links;
    const was = new DOMParser().parseFromString(DOMPurify.sanitize(marked.parser(one), PURIFY), 'text/html').body;
    for (const p of $$('blockquote > p:first-child', was)) p.innerHTML = p.innerHTML.replace(/^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(<br>\s*)?/i, ''); // as enhance() does
    const a = textSegs(was), b = textSegs(el);
    if (a.text === b.text) return; // only the markup changed: the bar beside the block says so
    const ops = wordOps(a.text, b.text);
    for (const op of ops) {
      if (!op.gone) { wrapText(b.segs, op.at, op.end, 'ins', 'chg'); continue; }
      if (b.segs.some((g) => g.el && g.start < op.at && op.at < g.start + g.text.length)) continue; // inside a formula, which is lit whole
      const d = document.createElement('del');
      d.className = 'chg-del'; d.tabIndex = 0; d.dataset.text = op.gone;
      d.setAttribute('role', 'button');
      d.setAttribute('aria-label', `Removed: ${op.gone}`);
      d.title = `Removed: ${snip(op.gone, 200)}`;
      insertAt(b.segs, op.at, d, op.before);
    }
  }

  function jumpChange(step) {
    if (!hunks.length) return;
    const sc = previewScroller(), top = sc.getBoundingClientRect().top + 84;
    const ys = hunks.map((h) => h.getBoundingClientRect().top - top);
    let i = curHunk;
    if (i >= 0) i = (i + step + hunks.length) % hunks.length;
    else if (step > 0) { i = sc.scrollTop < 4 ? 0 : ys.findIndex((y) => y > 8); if (i < 0) i = 0; }
    else { i = ys.findLastIndex((y) => y < -8); if (i < 0) i = hunks.length - 1; }
    curHunk = i;
    sc.scrollTo({ top: sc.scrollTop + ys[i], behavior: 'smooth' });
    flash(hunks[i]);
    renderReviewBar();
  }
  function flash(el) {
    el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 1300);
  }
  // Scrolling by hand: "next" goes by where you are again, not by the last jump.
  for (const sc of [main, reader]) for (const ev of ['wheel', 'touchmove']) {
    sc.addEventListener(ev, () => { if (curHunk >= 0) { curHunk = -1; renderReviewBar(); } }, { passive: true });
  }
  async function markAsRead() {
    const key = docKey(), prev = bases.get(key);
    if (!key) return;
    setBase(key, state.text);
    await render();
    if (prev) toast('Marked as read', { label: 'Undo', run: () => { putBase(key, prev); if (docKey() === key) render(); } });
  }

  /* --------------------------------------------------------------- comments */
  const NOTES_KEY = 'folio.comments';
  let notes = {}; // document -> [{ id, quote, before, after, note, line, at }]
  const loadNotes = () => { try { notes = JSON.parse(localStorage.getItem(NOTES_KEY) || '{}') || {}; } catch { notes = {}; } };
  const saveNotes = () => { try { localStorage.setItem(NOTES_KEY, JSON.stringify(notes)); } catch {} };
  loadNotes();
  const notesHere = () => (state.path && notes[docKey()]) || [];
  let placed = new Map(); // comment id -> { start } in the page now, or { stale } when its passage is gone
  const isStale = (c) => !!placed.get(c.id)?.stale;
  const sortedNotes = () => notesHere().slice().sort((a, b) =>
    isStale(a) - isStale(b) || (placed.get(a.id)?.start ?? 0) - (placed.get(b.id)?.start ?? 0) || (a.line || 0) - (b.line || 0));

  const squash = (s) => s.replace(/\s+/g, '');
  // Where a comment's passage is in the page text now: the same words, whatever the spacing. If the
  // words appear more than once, the place whose surroundings match best.
  function findQuote(text, c) {
    const parts = c.quote.split(/\s+/).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (!parts.length) return null;
    const re = new RegExp(parts.join('\\s+'), 'g');
    let best = null, m, tries = 0;
    while ((m = re.exec(text)) && tries++ < 200) {
      const pre = squash(text.slice(Math.max(0, m.index - 160), m.index)), post = squash(text.slice(m.index + m[0].length, m.index + m[0].length + 160));
      let score = 0;
      for (let k = 1; k <= c.before.length && pre[pre.length - k] === c.before[c.before.length - k]; k++) score++;
      for (let k = 0; k < c.after.length && post[k] === c.after[k]; k++) score++;
      if (!best || score > best.score) best = { s: m.index, e: m.index + m[0].length, score };
      if (!m[0].length) re.lastIndex++;
    }
    return best;
  }
  // The source line a passage starts on, given the block it was found in.
  function sourceLine(block, quote, lines) {
    if (!block) return null;
    const first = +block.dataset.line;
    const next = state.lines.find((l) => l.line > first)?.line ?? lines.length + 1;
    const start = quote.split('\n')[0].trim();
    for (const probe of [start.slice(0, 40), start.slice(0, 16), start.split(/\s+/)[0]]) {
      if (!probe) continue;
      for (let i = first; i < next; i++) if (lines[i - 1]?.includes(probe)) return i;
    }
    return first;
  }
  function markComments() {
    const list = notesHere();
    if (!list.length) return;
    const { segs, text } = textSegs(doc), lines = state.text.split('\n'), found = [];
    for (const c of list) {
      const at = findQuote(text, c);
      if (at) found.push({ c, ...at }); else placed.set(c.id, { stale: true });
    }
    let moved = false;
    for (const f of found.sort((x, y) => y.s - x.s)) {
      const g = segs.find((x) => f.s < x.start + x.text.length);
      const line = sourceLine((g.el || g.node.parentElement).closest('[data-line]'), f.c.quote, lines);
      if (line !== f.c.line) { f.c.line = line; moved = true; }
      wrapText(segs, f.s, f.e, 'mark', 'cmt', { cmt: f.c.id });
      placed.set(f.c.id, { start: f.s });
    }
    if (moved) saveNotes();
  }
  function refreshComments() {
    unwrap('.cmt', 'cmt draft');
    placed = new Map();
    if (state.path && state.view !== 'write') markComments();
    renderNotes(); renderReviewBar();
  }

  // What's selected in the rendered page, as a comment could be attached to it.
  function selectionInDoc() {
    const sel = getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount || !state.path || state.view === 'write') return null;
    const range = sel.getRangeAt(0);
    if (!doc.contains(range.commonAncestorContainer)) return null;
    const { segs, text } = textSegs(doc);
    let s = Infinity, e = -1;
    for (const g of segs) {
      const n = g.el || g.node;
      if (!range.intersectsNode(n)) continue;
      const a = g.node && n === range.startContainer ? range.startOffset : 0;
      const b = g.node && n === range.endContainer ? range.endOffset : g.text.length;
      if (b <= a) continue;
      s = Math.min(s, g.start + a); e = Math.max(e, g.start + b);
    }
    while (s < e && /\s/.test(text[s])) s++;
    while (e > s && /\s/.test(text[e - 1])) e--;
    if (!(e > s)) return null;
    const g = segs.find((x) => s < x.start + x.text.length);
    const quote = text.slice(s, e).replace(/[ \t\r\f\v]+/g, ' ').replace(/ ?\n\s*/g, '\n');
    return {
      range: range.cloneRange(), s, e,
      draft: {
        quote,
        before: squash(text.slice(Math.max(0, s - 160), s)).slice(-40),
        after: squash(text.slice(e, e + 160)).slice(0, 40),
        line: sourceLine((g.el || g.node.parentElement).closest('[data-line]'), quote, state.text.split('\n')),
      },
    };
  }

  /* The Comment button that follows a selection */
  let offered = null;
  function hideCmtAdd() { offered = null; $('#cmtAdd').hidden = true; }
  function offerComment() {
    if (!$('#cmtBox').hidden) return;
    offered = selectionInDoc();
    $('#cmtAdd').hidden = !offered;
    placeCmtAdd();
  }
  function placeCmtAdd() {
    const btn = $('#cmtAdd');
    if (!offered || btn.hidden) return;
    const rects = offered.range.getClientRects();
    if (!rects.length) { hideCmtAdd(); return; }
    const first = rects[0], last = rects[rects.length - 1], w = btn.offsetWidth, h = btn.offsetHeight;
    let top = first.top - h - 8, mid = first.left + first.width / 2;
    if (top < 60) { top = last.bottom + 8; mid = last.left + last.width / 2; }
    btn.style.top = Math.round(top) + 'px';
    btn.style.left = Math.round(Math.max(8, Math.min(innerWidth - w - 8, mid - w / 2))) + 'px';
    btn.style.visibility = top < 52 || top > innerHeight - h ? 'hidden' : ''; // scrolled out of view
  }
  document.addEventListener('mouseup', (e) => { if (!e.target.closest?.('#cmtAdd, #cmtBox')) setTimeout(offerComment); });
  document.addEventListener('keyup', (e) => { if (e.shiftKey || e.key === 'Shift') offerComment(); });
  document.addEventListener('selectionchange', () => { if (offered && getSelection().isCollapsed) hideCmtAdd(); });
  for (const sc of [main, reader]) sc.addEventListener('scroll', placeCmtAdd, { passive: true });
  $('#cmtAdd').innerHTML = `${ICON.comment}<span>Comment</span>`;
  $('#cmtAdd').title = `Comment on this passage (${MOD}${ALT}M)`;
  $('#cmtAdd').addEventListener('mousedown', (e) => e.preventDefault()); // keep the selection
  $('#cmtAdd').addEventListener('click', commentOnSelection);

  /* The box a comment is written in */
  let cmtEditing = null; // { id } of the comment being edited, or { draft } for a new one
  function commentOnSelection() {
    const pick = offered || selectionInDoc();
    if (!pick) return;
    const rect = pick.range.getBoundingClientRect();
    hideCmtAdd();
    getSelection().removeAllRanges();
    wrapText(textSegs(doc).segs, pick.s, pick.e, 'mark', 'cmt draft'); // stays lit while you type
    openCmt(rect, { draft: pick.draft });
  }
  function openCmt(rect, what) {
    const c = what.id ? notesHere().find((x) => x.id === what.id) : what.draft;
    if (!c) return;
    const hadDraft = cmtEditing?.draft && !what.draft;
    cmtEditing = what;
    if (hadDraft) refreshComments(); // the passage lit for a comment you didn't finish
    const box = $('#cmtBox'), ta = $('#cmtText');
    $('#cmtQuote').textContent = snip(c.quote, 160);
    ta.value = c.note || '';
    $('#cmtDelete').hidden = !what.id;
    $('#cmtSave').textContent = what.id ? 'Save' : 'Comment';
    box.hidden = false;
    const w = box.offsetWidth, h = box.offsetHeight;
    let top = rect.bottom + 10;
    if (top + h > innerHeight - 12) top = Math.max(60, rect.top - h - 10);
    box.style.top = Math.round(Math.max(60, Math.min(innerHeight - h - 12, top))) + 'px';
    box.style.left = Math.round(Math.max(12, Math.min(innerWidth - w - 12, rect.left))) + 'px';
    ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
    $('#cmtSave').disabled = !ta.value.trim();
  }
  function closeCmt() {
    if ($('#cmtBox').hidden) return;
    $('#cmtBox').hidden = true;
    const draft = cmtEditing?.draft;
    cmtEditing = null;
    if (draft) refreshComments(); // unlight the passage
  }
  function saveCmt() {
    const note = $('#cmtText').value.trim(), key = docKey(), what = cmtEditing;
    if (!note || !what || !key) return;
    loadNotes(); // another window may have added some
    const list = (notes[key] ||= []);
    if (what.id) { const c = list.find((x) => x.id === what.id); if (c) c.note = note; }
    else list.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), ...what.draft, note, at: Date.now() });
    saveNotes();
    closeCmt();
    refreshComments();
  }
  function removeNotes(ids, done) {
    const key = docKey();
    loadNotes();
    const before = (notes[key] || []).slice(), left = before.filter((c) => !ids.includes(c.id));
    if (left.length === before.length) return;
    if (left.length) notes[key] = left; else delete notes[key];
    saveNotes(); closeCmt(); refreshComments();
    toast(done, { label: 'Undo', run: () => { loadNotes(); notes[key] = before; saveNotes(); if (docKey() === key) refreshComments(); } });
  }
  $('#cmtText').addEventListener('input', () => { $('#cmtSave').disabled = !$('#cmtText').value.trim(); });
  $('#cmtText').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); saveCmt(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeCmt(); }
  });
  $('#cmtSave').addEventListener('click', saveCmt);
  $('#cmtCancel').addEventListener('click', closeCmt);
  $('#cmtDelete').addEventListener('click', () => { if (cmtEditing?.id) removeNotes([cmtEditing.id], 'Comment deleted'); });
  // Click away to close, unless there's a note typed that would be lost.
  document.addEventListener('mousedown', (e) => {
    if (!$('#cmtBox').hidden && !e.target.closest('#cmtBox')) {
      const c = cmtEditing?.id && notesHere().find((x) => x.id === cmtEditing.id);
      if ($('#cmtText').value.trim() === (c?.note || '')) closeCmt();
    }
    if (document.body.classList.contains('notes-open') && !e.target.closest('#notes, #reviewBar, #cmtBox')) closeNotes();
  });
  addEventListener('storage', (e) => { if (e.key === NOTES_KEY) { loadNotes(); refreshComments(); } });

  // In the page: open a comment by clicking its passage; show removed words by clicking their mark.
  doc.addEventListener('click', (e) => {
    const d = e.target.closest('.chg-del');
    if (d) { e.preventDefault(); e.stopPropagation(); d.classList.toggle('open'); return; }
    const m = e.target.closest('.cmt[data-cmt]');
    if (m && !e.target.closest('a') && getSelection().isCollapsed) openCmt(m.getBoundingClientRect(), { id: m.dataset.cmt });
  }, true);
  doc.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.classList?.contains('chg-del')) { e.preventDefault(); e.target.classList.toggle('open'); }
  });

  /* The list of comments: beside the outline when there's room, otherwise opened from the bar */
  const closeNotes = () => document.body.classList.remove('notes-open');
  // Is there room for the list beside the page? (Not in Split, a narrow window, or with little margin left.)
  function layoutNotes() {
    const room = (main.clientWidth - doc.offsetWidth) / 2;
    document.body.classList.toggle('notes-float', state.view !== 'read' || innerWidth <= 1240 || room < 292);
  }
  new ResizeObserver(() => { layoutNotes(); placeCmtAdd(); }).observe(main);
  function renderNotes() {
    const el = $('#notes'), list = state.view === 'write' ? [] : sortedNotes();
    layoutNotes();
    el.hidden = !list.length;
    if (!list.length) { el.innerHTML = ''; closeNotes(); return; }
    const esc = escapeHtml;
    el.innerHTML = `<div class="notes-head"><p class="toc-title">Comments</p><button class="icon-btn notes-close" data-act="close" title="Close" aria-label="Close comments">${ICON.x}</button></div>
      <ol class="notes-list">${list.map((c) => `<li data-id="${esc(c.id)}"${isStale(c) ? ' class="stale"' : ''}>
        <button type="button" class="note-row" data-act="jump"><span class="note-quote">${esc(snip(c.quote, 90))}</span><span class="note-text">${esc(c.note)}</span>${
          isStale(c) ? '<span class="note-flag">Passage changed</span>' : ''}</button>
        <span class="note-actions"><button type="button" data-act="edit" title="Edit" aria-label="Edit comment">${ICON.write}</button><button type="button" data-act="delete" title="Delete" aria-label="Delete comment">${ICON.x}</button></span>
      </li>`).join('')}</ol>
      <div class="notes-foot"><button type="button" class="btn primary" data-act="copy">${ICON.copy}Copy feedback</button><button type="button" class="text-btn" data-act="clear">Clear all</button></div>`;
  }
  $('#notes').addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act, li = e.target.closest('li[data-id]');
    const c = li && notesHere().find((x) => x.id === li.dataset.id);
    const mark = c && doc.querySelector(`.cmt[data-cmt="${c.id}"]`);
    if (act === 'close') closeNotes();
    else if (act === 'copy') copyFeedback();
    else if (act === 'clear') removeNotes(notesHere().map((x) => x.id), 'Comments cleared');
    else if (act === 'delete' && c) removeNotes([c.id], 'Comment deleted');
    else if (act === 'edit' && c) openCmt((mark || li).getBoundingClientRect(), { id: c.id });
    else if (act === 'jump' && c) {
      if (!mark) { toast('That passage has changed since you commented on it'); return; }
      mark.scrollIntoView({ behavior: 'smooth', block: 'center' });
      for (const m of $$(`.cmt[data-cmt="${c.id}"]`, doc)) flash(m);
    }
  });

  // What you hand back to whoever wrote the file: each passage, where it is, and your note.
  function feedbackText() {
    const where = source?.info?.root ? `${source.info.root}/${state.path}` : state.path;
    const out = [`Feedback on \`${where}\`:`, ''];
    sortedNotes().forEach((c, i) => {
      const at = [c.line ? `Line ${c.line}` : '', isStale(c) ? 'this passage has changed since the comment was written' : ''].filter(Boolean);
      out.push(`${i + 1}. ${at.length ? at.join(' — ') + ':' : 'Passage:'}`);
      for (const l of c.quote.split('\n')) out.push(`   > ${l}`);
      out.push('', ...c.note.split('\n').map((l) => `   ${l}`), '');
    });
    return out.join('\n').trimEnd() + '\n';
  }
  function copyFeedback() {
    const n = notesHere().length;
    if (n) copyText(feedbackText()).then(() => toast(`Feedback copied (${n} comment${n === 1 ? '' : 's'})`));
  }

  /* ------------------------------------------------------------- the bar */
  function renderReviewBar() {
    const bar = $('#reviewBar');
    const on = !!state.path && state.view !== 'write';
    const n = on ? hunks.length : 0, c = on ? notesHere().length : 0;
    bar.hidden = !(n || c);
    document.body.classList.toggle('has-review', !bar.hidden);
    if (bar.hidden) { bar.innerHTML = ''; return; }
    const count = curHunk >= 0 && curHunk < n ? `Change ${curHunk + 1} of ${n}` : `${n} change${n === 1 ? '' : 's'}`;
    bar.innerHTML = (n ? `<span class="rv-dot" aria-hidden="true"></span><span class="rv-count">${count}</span>
        <button type="button" class="rv-icon" data-act="prev" title="Previous change" aria-label="Previous change">${ICON.up}</button>
        <button type="button" class="rv-icon" data-act="next" title="Next change" aria-label="Next change">${ICON.down}</button>
        <button type="button" class="rv-btn" data-act="read" title="Clear the marks: what's here now is what you've read">Mark as read</button>` : '')
      + (n && c ? '<span class="rv-sep" aria-hidden="true"></span>' : '')
      + (c ? `<button type="button" class="rv-btn" data-act="notes" title="Show the comments">${ICON.comment}<span>${c} comment${c === 1 ? '' : 's'}</span></button>
        <button type="button" class="rv-btn strong" data-act="copy" title="Copy every comment, with its passage and line, to paste to whoever wrote this">Copy feedback</button>` : '');
  }
  $('#reviewBar').addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'prev') jumpChange(-1);
    else if (act === 'next') jumpChange(1);
    else if (act === 'read') markAsRead();
    else if (act === 'copy') copyFeedback();
    else if (act === 'notes') {
      if (document.body.classList.contains('notes-float')) document.body.classList.toggle('notes-open');
      else flash($('#notes'));
    }
  });

  // After the page is drawn (or emptied): put the marks in and bring the bar and the list up to date.
  // `keep`: the page wasn't redrawn, only where things sit has changed.
  function reviewPass(keep = false) {
    const on = !!state.path && state.view !== 'write';
    if (!keep) {
      hunks = []; curHunk = -1; placed = new Map();
      hideCmtAdd(); // the page was redrawn, so whatever was selected is gone
      if (on) { markChanges(); markComments(); }
    }
    if (!on) { closeCmt(); hideCmtAdd(); }
    renderNotes(); renderReviewBar();
  }

  /* ================================================================ EDITING */
  let editor = null, editorLoading = null;

  function loadEditorScript() {
    if (window.FolioEditor) return Promise.resolve();
    if (!editorLoading) {
      editorLoading = loadScript('vendor/folio-editor.js')
        .catch(() => { editorLoading = null; throw new Error('Could not load the editor'); });
    }
    return editorLoading;
  }

  let editorPromise = null;
  function ensureEditor() {
    if (editor) return Promise.resolve(editor);
    editorPromise ||= createEditor().catch((e) => { editorPromise = null; throw e; });
    return editorPromise;
  }
  async function createEditor() {
    const host = $('#editorHost');
    host.innerHTML = '<div class="editor-loading">Loading editor…</div>';
    await loadEditorScript();
    host.innerHTML = '';
    const api = window.FolioEditor.create(host, {
      doc: state.text,
      lineNumbers: settings.lineNumbers,
      placeholder: 'Start writing in Markdown…',
      onChange: onEditorChange,
      onSave: () => save({ manual: true }),
      onCursor: ({ line, col, selected }) => {
        $('#cursorPos').textContent = `Line ${line}, column ${col}` + (selected ? ` (${selected.toLocaleString()} selected)` : '');
      },
      onScroll: onEditorScroll,
    });
    editor = api;
    resetCursorStatus();
    return editor;
  }

  const resetCursorStatus = () => { $('#cursorPos').textContent = 'Line 1, column 1'; };

  let previewTimer = 0;
  function onEditorChange(text) {
    state.text = text;
    setBase(docKey(), text); // your own edits are never marked as changes
    state.dirty = text !== state.saved;
    updateTitle(); updateSaveStatus(); markDirtyInTree();
    clearTimeout(previewTimer);
    previewTimer = setTimeout(async () => {
      await render();
      if (state.view === 'split') syncPreviewFromEditor();
    }, text.length > 150000 ? 450 : 140);
    if (state.dirty) scheduleSave();
  }

  /* ------------------------------------------------------------ saving */
  let saveTimer = 0, inflight = null, retryDelay = 0;
  let saveState = { kind: 'saved', message: '' };
  function scheduleSave(delay = 900) {
    clearTimeout(saveTimer);
    // No autosave while a conflict is open: the user has to choose first.
    if (!settings.autosave || !writable() || saveState.kind === 'conflict') { updateSaveStatus(); return; }
    saveTimer = setTimeout(() => { if (settings.autosave) save(); }, delay);
  }
  function scheduleRetry() {
    if (!settings.autosave) return;
    retryDelay = Math.min(30000, (retryDelay || 2500) * 2);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { if (settings.autosave && state.dirty) save(); }, retryDelay);
  }

  // One save at a time. A caller that arrives mid-save waits, then re-checks what still needs saving.
  async function save({ force = false, manual = false } = {}) {
    while (inflight) await inflight;
    if (!state.path || !source) return;
    clearTimeout(saveTimer);
    if (!writable()) {
      if (manual && !state.format.utf8) toast('This file isn’t UTF-8 text, so Folio won’t save it (that could garble characters).');
      else if (manual) downloadCurrent();
      return;
    }
    if (!state.dirty && !force) { if (manual) flashStatus('Saved'); return; }
    inflight = doSave(force, manual).finally(() => { inflight = null; });
    return inflight;
  }
  async function doSave(force, manual) {
    const path = state.path, text = state.text;
    savingText = text;
    setSaveState('saving');
    try {
      const r = await source.write(path, text, { mtime: state.mtime, force, format: state.format });
      if (path !== state.path) return;
      if (r.conflict) { showConflict(r.conflict); return; }
      state.saved = text; state.mtime = r.mtime;
      state.dirty = state.text !== state.saved;
      retryDelay = 0;
      hideBanner();
      setSaveState(state.dirty ? 'unsaved' : 'saved');
      updateTitle(); markDirtyInTree();
      if (state.dirty) scheduleSave();
    } catch (e) {
      if (path !== state.path) return;
      setSaveState('error', e.message); scheduleRetry();
    } finally {
      savingText = null;
    }
  }
  // Leaving the tab or closing the window: save what's pending.
  const flush = () => { if (state.dirty && settings.autosave && writable() && saveState.kind !== 'conflict') save(); };
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
  addEventListener('pagehide', flush);

  function downloadCurrent() {
    if (!state.path) return;
    if (TAURI) {
      const name = basename(state.path).replace(/\.[^.]*$/, '') + ' (copy).md';
      invoke('save_copy', { name, text: encodeText(state.text, { ...state.format, utf8: true }) })
        .then((where) => { if (where) toast(`Saved a copy to ${where}`); })
        .catch((e) => toast(e.message));
      return;
    }
    const blob = new Blob([encodeText(state.text, state.format)], { type: 'text/markdown;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = basename(state.path);
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast(`Downloaded ${basename(state.path)}`);
  }

  function setSaveState(kind, message = '') { saveState = { kind, message }; updateSaveStatus(); }
  function updateSaveStatus() {
    reportDocState();
    const el = $('#saveStatus');
    const editing = state.view !== 'read';
    if (!state.path || !source) { el.hidden = true; return; }
    let kind = saveState.kind;
    if (!state.format.utf8) kind = 'encoding';
    else if (!source.canWrite(state.path)) kind = 'readonly';
    else if (kind === 'saved' && state.dirty) kind = 'unsaved';
    else if (kind === 'unsaved' && !state.dirty) kind = 'saved';
    if (!editing && !state.dirty && (kind === 'saved' || kind === 'readonly' || kind === 'encoding')) { el.hidden = true; return; }
    el.hidden = false;
    el.dataset.state = kind;
    el.title = '';
    const map = {
      saved: [ICON.check, 'Saved'],
      saving: ['', 'Saving…'],
      unsaved: ['<span class="dot"></span>', settings.autosave ? 'Unsaved' : `Unsaved <kbd>${MOD}S</kbd>`],
      error: [ICON.alert, 'Couldn’t save'],
      conflict: [ICON.alert, 'Changed on disk'],
      readonly: [ICON.download, TAURI ? 'Save a copy' : 'Download'],
      encoding: [ICON.alert, 'Read-only'],
    };
    const [icon, label] = map[kind];
    el.innerHTML = `${icon}<span class="text">${label}</span>`;
    if (kind === 'error') el.title = saveState.message + ' Click to try again.';
    if (kind === 'readonly') el.title = `Folio only saves Markdown files. ${TAURI ? 'Save' : 'Download'} a copy with your changes.`;
    if (kind === 'encoding') el.title = `This file isn’t UTF-8 text. You can edit and ${TAURI ? 'save' : 'download'} a copy, but Folio won’t overwrite it.`;
    if (kind === 'unsaved') el.title = `Save (${MOD}S)`;
  }
  let flashT = 0;
  function flashStatus(text) {
    const el = $('#saveStatus');
    el.hidden = false; el.dataset.state = 'saved';
    el.innerHTML = `${ICON.check}<span class="text">${text}</span>`;
    clearTimeout(flashT); flashT = setTimeout(updateSaveStatus, 1400);
  }
  $('#saveStatus').addEventListener('click', () => {
    const k = $('#saveStatus').dataset.state;
    if (k === 'readonly' || k === 'encoding') downloadCurrent();
    else if (k === 'error' || k === 'unsaved') save({ manual: true });
    else if (k === 'conflict') $('#banner').scrollIntoView?.();
  });

  function updateTitle() {
    document.title = state.path ? `${state.dirty ? '• ' : ''}${basename(state.path).replace(MD_RE, '')} — Folio` : 'Folio';
    reportDocState();
  }
  // The app needs the window title, and whether closing the window would lose edits.
  let reported = '';
  function reportDocState() {
    if (!TAURI) return;
    const title = state.path ? basename(state.path) : 'Folio';
    const dirty = !!state.dirty || tabs.some((t) => t.id !== activeId && t.dirty);
    const root = source?.rootId ?? null;
    const key = [title, dirty, root].join('\n');
    if (key === reported) return;
    reported = key;
    invoke('doc_state', { title, dirty, root }).catch(() => {});
    renderTabs();
  }

  /* ------------------------------------------------------------ conflicts */
  let bannerKind = null;
  function showConflict(kind) {
    clearTimeout(saveTimer);
    bannerKind = kind;
    setSaveState('conflict');
    const b = $('#banner');
    const canCopy = source?.canCreate?.();
    if (kind === 'missing') {
      b.innerHTML = `<div class="msg"><strong>This file was moved or deleted outside Folio.</strong> <span>Your text is still here.</span></div>
        <button class="btn" data-act="force">Save it again</button>
        <button class="btn" data-act="download">${TAURI ? 'Save a copy' : 'Download a copy'}</button>`;
    } else {
      b.innerHTML = `<div class="msg"><strong>This file changed on disk while you had unsaved edits.</strong> <span>Nothing is overwritten until you choose.</span></div>
        ${canCopy ? '<button class="btn" data-act="copy">Save mine as a copy</button>' : ''}
        <button class="btn" data-act="theirs">Use the disk version</button>
        <button class="btn" data-act="force">Overwrite with mine</button>`;
    }
    b.hidden = false;
  }
  function hideBanner() {
    $('#banner').hidden = true; bannerKind = null;
    if (saveState.kind === 'conflict') setSaveState(state.dirty ? 'unsaved' : 'saved');
  }
  async function loadDiskVersion() {
    const res = await source.read(state.path).catch(() => null); // always the latest, never a stale copy
    if (!res) { toast('Couldn’t read the file on disk'); return false; }
    hideBanner();
    state.saved = res.text; state.mtime = res.mtime; state.text = res.text; state.format = res.format; state.dirty = false;
    editor?.setText(res.text); // undoable
    await render(); updateTitle(); updateSaveStatus(); markDirtyInTree();
    return true;
  }
  async function uniqueCopyName(p) {
    const dir = dirname(p), stem = basename(p).replace(MD_RE, ''), ext = (basename(p).match(MD_RE) || ['.md'])[0];
    for (let n = 1; n < 100; n++) {
      const name = `${stem} (my version${n > 1 ? ' ' + n : ''})${ext}`;
      const cand = dir ? `${dir}/${name}` : name;
      if (!source.files.includes(cand)) return cand;
    }
    return (dir ? dir + '/' : '') + `${stem} (my version ${Date.now()})${ext}`;
  }
  $('#banner').addEventListener('click', async (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'force') { hideBanner(); await save({ force: true, manual: true }); }
    else if (act === 'download') downloadCurrent();
    else if (act === 'theirs') {
      if (await loadDiskVersion()) toast('Loaded the version on disk', { label: 'Undo', run: () => { editor?.undo(); } });
    } else if (act === 'copy') {
      const mine = state.text;
      try {
        const name = await source.create(await uniqueCopyName(state.path), encodeText(mine, state.format));
        renderTree();
        if (await loadDiskVersion()) toast(`Your version is saved as ${basename(name)}`);
      } catch (err) { toast(err.message); }
    }
  });

  /* ------------------------------------------------------------ view modes */
  async function setView(v) {
    if (v === 'split' && narrow()) v = 'write';
    const prev = state.view;
    if (v === prev && (v === 'read' || editor)) return;
    // Keep the reader roughly where it was when switching.
    let anchorLine = null;
    if (prev === 'read') anchorLine = lineAtPreviewTop();
    else if (editor) anchorLine = editor.topLine();

    state.view = v;
    closeCmt(); hideCmtAdd();
    document.body.classList.remove('view-read', 'view-split', 'view-write');
    document.body.classList.add('view-' + v);
    for (const b of $$('.view-seg button')) {
      const on = b.dataset.view === v;
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
    }
    if (v !== 'read') {
      try { await ensureEditor(); }
      catch { toast('The editor could not be loaded'); return setView('read'); }
      if (editor.getText() !== state.text) { editor.load(state.text); resetCursorStatus(); }
    }
    if (previewStale || prev === 'write') await render();
    else reviewPass(true); // the bar and the comments list sit differently in each view
    updateSaveStatus();
    requestAnimationFrame(() => {
      if (anchorLine != null) {
        if (v !== 'read') editor.scrollToLine(anchorLine);
        if (v !== 'write') scrollPreviewToLine(anchorLine);
      }
      if (v !== 'read' && state.path) editor.focus();
      spy();
    });
  }
  for (const b of $$('.view-seg button')) b.addEventListener('click', () => setView(b.dataset.view));
  $('#viewRead').innerHTML = `${ICON.read}<span class="label">Read</span>`;
  $('#viewSplit').innerHTML = `${ICON.split}<span class="label">Split</span>`;
  $('#viewWrite').innerHTML = `${ICON.write}<span class="label">Write</span>`;
  $('#viewSplit').title = `Edit with live preview (${MOD}${SHIFT}E)`;
  $('#viewWrite').title = 'Edit without the preview';
  $('#viewRead').title = `Read (${MOD}${SHIFT}E)`;

  /* ------------------------------------------------------------ toolbar */
  const TOOLS = [
    ['heading', 'Heading level', `${MOD}${SHIFT}H cycles`], '|',
    ['bold', 'Bold', `${MOD}B`], ['italic', 'Italic', `${MOD}I`], ['strike', 'Strikethrough', `${MOD}${SHIFT}X`],
    ['code', 'Inline code', `${MOD}E`], ['link', 'Link', `${MOD}K`], '|',
    ['ul', 'Bulleted list', `${MOD}${SHIFT}8`], ['ol', 'Numbered list', `${MOD}${SHIFT}7`],
    ['task', 'Checklist', `${MOD}${SHIFT}9`], ['quote', 'Quote', `${MOD}${SHIFT}.`], '|',
    ['codeblock', 'Code block', `${MOD}${ALT}C`], ['table', 'Table'], ['hr', 'Divider'], '|',
    ['find', 'Find and replace', `${MOD}F`],
  ];
  $('#toolbar').innerHTML = TOOLS.map((t) => (t === '|'
    ? '<span class="tool-sep" aria-hidden="true"></span>'
    : `<button type="button" class="tool" data-cmd="${t[0]}" title="${t[1]}${t[2] ? ` (${t[2]})` : ''}" aria-label="${t[1]}">${ICON[t[0]]}</button>`)).join('');
  $('#toolbar').addEventListener('mousedown', (e) => { if (e.target.closest('.tool')) e.preventDefault(); }); // keep editor selection
  $('#toolbar').addEventListener('click', (e) => {
    const btn = e.target.closest('.tool');
    const cmd = btn?.dataset.cmd;
    if (!cmd || !editor) return;
    if (cmd === 'heading') { toggleHeadingMenu(btn); return; }
    editor.run(cmd);
  });

  const headingMenu = document.createElement('div');
  headingMenu.className = 'menu'; headingMenu.hidden = true; headingMenu.setAttribute('role', 'menu');
  headingMenu.innerHTML = [[0, 'Normal text'], [1, 'Heading 1'], [2, 'Heading 2'], [3, 'Heading 3'], [4, 'Heading 4']]
    .map(([n, label]) => `<button type="button" role="menuitem" data-level="${n}" class="menu-h${n}">${label}</button>`).join('');
  document.body.appendChild(headingMenu);
  function toggleHeadingMenu(btn, force) {
    const show = force ?? headingMenu.hidden;
    headingMenu.hidden = !show;
    btn?.setAttribute('aria-expanded', String(show));
    if (!show) return;
    const r = btn.getBoundingClientRect();
    headingMenu.style.left = Math.max(8, Math.min(r.left, innerWidth - 200)) + 'px';
    headingMenu.style.top = r.bottom + 6 + 'px';
    const level = editor?.headingLevel() ?? 0;
    for (const b of $$('button', headingMenu)) b.classList.toggle('on', +b.dataset.level === level);
    headingMenu.querySelector('.on')?.focus();
  }
  headingMenu.addEventListener('mousedown', (e) => e.preventDefault());
  headingMenu.addEventListener('click', (e) => {
    const b = e.target.closest('[data-level]'); if (!b) return;
    editor?.setHeading(+b.dataset.level);
    toggleHeadingMenu($('.tool[data-cmd="heading"]'), false);
  });
  headingMenu.addEventListener('keydown', (e) => {
    const items = $$('button', headingMenu); const i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
    else if (e.key === 'Escape') { e.stopPropagation(); toggleHeadingMenu($('.tool[data-cmd="heading"]'), false); editor?.focus(); }
  });
  document.addEventListener('mousedown', (e) => {
    if (!headingMenu.hidden && !e.target.closest('.menu, .tool[data-cmd="heading"]')) toggleHeadingMenu($('.tool[data-cmd="heading"]'), false);
  });

  /* ------------------------------------------------------------ scroll sync */
  function elTop(el, sc) { return el.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop; }
  function lineAtPreviewTop() {
    const sc = previewScroller(); const ls = state.lines;
    if (!ls.length) return 1;
    const y = sc.scrollTop + (sc === main ? 60 : 8);
    let i = 0;
    while (i + 1 < ls.length && elTop(ls[i + 1].el, sc) <= y) i++;
    const a = ls[i], b = ls[i + 1];
    const ya = elTop(a.el, sc);
    if (!b) { // inside the last block: spread its height over the remaining lines
      const total = editor ? editor.lineCount() : a.line;
      const f = Math.min(1, Math.max(0, (y - ya) / Math.max(1, a.el.offsetHeight)));
      return a.line + f * Math.max(0, total - a.line);
    }
    const yb = elTop(b.el, sc);
    const f = yb > ya ? Math.min(1, Math.max(0, (y - ya) / (yb - ya))) : 0;
    return a.line + f * (b.line - a.line);
  }
  function scrollPreviewToLine(line) {
    const sc = previewScroller(); const ls = state.lines;
    if (!ls.length) return;
    let i = 0;
    while (i + 1 < ls.length && ls[i + 1].line <= line) i++;
    const a = ls[i], b = ls[i + 1];
    const ya = elTop(a.el, sc);
    let y = ya;
    if (line < a.line) y = ya * (line - 1) / Math.max(1, a.line - 1); // before the first block
    else if (b) { const yb = elTop(b.el, sc); y = ya + (yb - ya) * ((line - a.line) / Math.max(1, b.line - a.line)); }
    else { const total = editor ? editor.lineCount() : a.line; y = ya + a.el.offsetHeight * Math.min(1, (line - a.line) / Math.max(1, total - a.line)); }
    sc.scrollTo({ top: Math.max(0, y - (sc === main ? 60 : 8)), behavior: 'instant' });
  }
  // Bring a line of the file into view and mark its block for a moment (a search result).
  // `q`: the text searched for. In a list or table, the item that has it is marked, not the whole block.
  function showLine(line, q = '') {
    if (state.view !== 'read') editor?.scrollToLine(Math.max(1, line - 3));
    if (state.view === 'write') return;
    const at = state.lines.findLast((l) => l.line <= line);
    if (!at) return;
    let el = at.el;
    const ql = q.toLowerCase();
    if (ql) {
      // The k-th line of the block with the text is the k-th innermost item that shows it.
      const k = state.text.split('\n').slice(at.line - 1, line).filter((l) => l.toLowerCase().includes(ql)).length;
      const has = (e) => e.textContent.toLowerCase().includes(ql);
      const items = $$('li, tr, p, dt, dd', el).filter((e) => has(e) && !$$('li, tr, p, dt, dd', e).some(has));
      el = items[k - 1] || el;
    }
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    flash(el);
  }
  let ignoreEditorScrollUntil = 0, ignorePreviewScrollUntil = 0, syncRaf = 0;
  function syncPreviewFromEditor() {
    if (!editor || state.view !== 'split' || narrow()) return;
    ignorePreviewScrollUntil = performance.now() + 120;
    if (editor.atBottom()) reader.scrollTo({ top: reader.scrollHeight, behavior: 'instant' });
    else scrollPreviewToLine(editor.topLine());
  }
  function onEditorScroll() {
    if (performance.now() < ignoreEditorScrollUntil || state.view !== 'split') return;
    cancelAnimationFrame(syncRaf);
    syncRaf = requestAnimationFrame(syncPreviewFromEditor);
  }
  reader.addEventListener('scroll', () => {
    if (performance.now() < ignorePreviewScrollUntil || state.view !== 'split' || !editor) return;
    cancelAnimationFrame(syncRaf);
    syncRaf = requestAnimationFrame(() => {
      ignoreEditorScrollUntil = performance.now() + 120;
      if (reader.scrollTop + reader.clientHeight >= reader.scrollHeight - 4) editor.scrollToLine(editor.lineCount());
      else editor.scrollToLine(lineAtPreviewTop());
    });
  }, { passive: true });

  /* ------------------------------------------------------------ resizer */
  const resizer = $('#resizer');
  resizer.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    resizer.setPointerCapture(e.pointerId);
    resizer.classList.add('dragging'); document.body.classList.add('resizing');
    const box = $('#workspace').getBoundingClientRect();
    const move = (ev) => {
      const pct = Math.min(75, Math.max(25, ((ev.clientX - box.left) / box.width) * 100));
      settings.split = Math.round(pct * 10) / 10;
      document.documentElement.style.setProperty('--split', settings.split + '%');
    };
    const up = () => {
      resizer.removeEventListener('pointermove', move); resizer.removeEventListener('pointerup', up); resizer.removeEventListener('pointercancel', up);
      resizer.classList.remove('dragging'); document.body.classList.remove('resizing');
      saveSettings();
    };
    resizer.addEventListener('pointermove', move); resizer.addEventListener('pointerup', up); resizer.addEventListener('pointercancel', up);
  });
  resizer.addEventListener('dblclick', () => setSetting('split', 50));
  resizer.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      setSetting('split', Math.min(75, Math.max(25, settings.split + (e.key === 'ArrowLeft' ? -2 : 2))));
    }
  });

  /* ---------------------------------------------------------------- sidebar */
  // Folders open in the tree. Browser version: one set, kept for this visit.
  const openDirs = new Set((() => { try { return JSON.parse(sessionStorage.getItem('folio.dirs') || '[]'); } catch { return []; } })());
  const saveDirs = () => { try { sessionStorage.setItem('folio.dirs', JSON.stringify([...openDirs])); } catch {} };
  // Desktop app: one set per folder (`source.dirs`), remembered between visits.
  const TREE_KEY = 'folio.treeDirs', TREE_ROOTS = 40;
  function savedTreeDirs(rootPath) {
    try { return new Set(JSON.parse(localStorage.getItem(TREE_KEY) || '{}')[rootPath] || []); } catch { return new Set(); }
  }
  function saveTreeDirs(src) {
    try {
      const all = JSON.parse(localStorage.getItem(TREE_KEY) || '{}'); // read again: another window may have saved
      delete all[src.info.root];
      if (src.dirs.size) all[src.info.root] = [...src.dirs].slice(0, 200);
      const keys = Object.keys(all); // oldest first
      for (const k of keys.slice(0, Math.max(0, keys.length - TREE_ROOTS))) delete all[k];
      localStorage.setItem(TREE_KEY, JSON.stringify(all));
    } catch {}
  }
  const dirsAbove = (path) => path.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('/'));

  // A file opened on its own shows its folder, and a subfolder is only read once you open it.
  // Tell the app which ones are open so it lists and watches them (plus the folders of open
  // tabs, so their documents keep reloading after you close the folder here).
  async function syncDirs(src) {
    if (!src?.info.single) return;
    const want = new Set(src.dirs);
    for (const t of tabs) {
      const p = t.root !== src.rootId ? null : t.id === activeId ? state.path : t.path;
      if (p) for (const d of dirsAbove(p)) want.add(d);
    }
    const dirs = [...want].sort();
    const key = dirs.join('\n');
    if (key === src.sentDirs) return;
    src.sentDirs = key;
    try {
      src.setTree(await invoke('set_open_dirs', { root: src.rootId, dirs }));
      src.sentDirs = key;
    } catch { src.sentDirs = null; return; }
    // Folders that are gone (or can't be opened) close again.
    let dropped = false;
    for (const d of dirs) if (!src.listed.has(d) && src.dirs.delete(d)) dropped = true;
    if (dropped) saveTreeDirs(src);
    if (src === source) renderTree();
  }

  const dirIsOpen = (d) => (TAURI ? !!source?.dirs.has(d) : openDirs.has(d));
  function setDirOpen(d, open) {
    if (!TAURI) { open ? openDirs.add(d) : openDirs.delete(d); saveDirs(); renderTree(); return; }
    const src = source;
    if (!src) return;
    open ? src.dirs.add(d) : src.dirs.delete(d);
    saveTreeDirs(src);
    renderTree();
    syncDirs(src);
  }

  // `folders` adds folders that have no files listed (yet): the subfolders next to a file opened on its own.
  function buildTree(paths, folders = []) {
    const root = { dirs: new Map(), files: [] };
    const dir = (parts) => {
      let node = root, acc = '';
      for (const d of parts) {
        acc = acc ? acc + '/' + d : d;
        if (!node.dirs.has(d)) node.dirs.set(d, { path: acc, dirs: new Map(), files: [] });
        node = node.dirs.get(d);
      }
      return node;
    };
    for (const f of folders) dir(f.split('/'));
    for (const p of paths) dir(p.split('/').slice(0, -1)).files.push(p);
    return root;
  }
  // A folder tree of Markdown paths. `listed` (a file opened on its own) says which open folders
  // the app has read so far; an open folder that isn't in it yet is still on its way.
  function treeHtml(paths, isOpen, folders = [], listed = null) {
    const html = (node) => {
      const dirs = [...node.dirs.entries()].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }));
      const files = node.files.slice().sort((a, b) => basename(a).localeCompare(basename(b), undefined, { numeric: true }));
      const none = node.path && !dirs.length && !files.length && (!listed || listed.has(node.path));
      return '<ul>' +
        dirs.map(([name, d]) => {
          const open = isOpen(d.path);
          return `<li><button type="button" class="tree-row folder${open ? ' open' : ''}" data-dir="${escapeHtml(d.path)}" aria-expanded="${open}">${ICON.chev}<span class="label">${escapeHtml(name)}</span></button>${open ? html(d) : ''}</li>`;
        }).join('') +
        files.map((f) => `<li><button type="button" class="tree-row file" data-file="${escapeHtml(f)}" title="${escapeHtml(f)}"><span class="label">${escapeHtml(basename(f))}</span></button></li>`).join('') +
        (none ? '<li class="tree-note">No Markdown files</li>' : '') +
        '</ul>';
    };
    return html(buildTree(paths, folders));
  }
  // Keyboard focus survives a redraw: the row with focus is found again by what it stands for.
  const ROW_KEYS = ['dir', 'file'];
  function focusedRow() {
    const el = document.activeElement;
    if (!el || !$('#tree').contains(el)) return null;
    const k = ROW_KEYS.find((k) => el.dataset[k] !== undefined);
    return k ? [k, el.dataset[k]] : null;
  }
  function refocusRow(key) {
    if (!key) return;
    $$(`#tree [data-${key[0]}]`).find((el) => el.dataset[key[0]] === key[1])?.focus({ preventScroll: true });
  }
  function renderTree() {
    const tree = $('#tree');
    if (TAURI) { renderAppSidebar(); return; }
    if (!source) { tree.innerHTML = `<p class="tree-empty">Open a file or folder to see it here.</p>`; return; }
    if (!source.files.length) { tree.innerHTML = `<p class="tree-empty">No Markdown files in this folder yet.</p>`; return; }
    const focus = focusedRow();
    tree.innerHTML = treeHtml(source.files, dirIsOpen);
    refocusRow(focus);
    $('#rootName').textContent = source.name;
    $('#rootName').title = source.info?.root || source.name;
    markActiveInTree();
    paintChanged();
  }

  /* ------------------------------------------------------------ sidebar (desktop app) */
  // The sidebar is the folder of the file in front, and nothing else: its Markdown files by
  // name, its subfolders closed until you open them. Nothing in it moves when you open a file.
  // Files you opened before are in File ▸ Open Recent and in "Find a file"; folders you opened
  // are behind the button at the bottom.
  let recentList = { projects: [], files: [] };

  const activeFolder = () => (source?.info && !source.info.single ? source.info.root : null);
  const activeDocPath = () => (state.path && source?.info?.root ? source.info.root + '/' + state.path : null);

  async function loadRecents() {
    try { recentList = await invoke('recents'); } catch { return; }
    renderSwitcher();
    if (!$('#quickOpen').hidden) renderQuick(true);
  }

  function renderAppSidebar() {
    const tree = $('#tree'), top = tree.scrollTop, focus = focusedRow();
    if (!source) tree.innerHTML = `<p class="tree-empty">Open a file and its folder shows here.</p>`;
    else {
      const esc = escapeHtml;
      tree.innerHTML = `<div class="side-label" title="${esc(source.info.root)}">${esc(source.name)}</div>` +
        (source.files.length || source.folders.length
          ? treeHtml(source.files, dirIsOpen, source.folders, source.info.single ? source.listed : null)
          : `<p class="tree-empty">No Markdown files in this folder yet.</p>`);
    }
    tree.scrollTop = top;
    refocusRow(focus);
    markActiveInTree();
    renderSwitcher();
    paintChanged();
  }

  // The button at the bottom names the folder you're in; its menu lists the folders you've
  // opened ("recent locations"), which keep their places, and opens another.
  const switcherOpen = () => !$('#switchMenu').hidden;
  let switchOrder = []; // the rows as they were when the menu opened: pinning one doesn't move it under the pointer
  function renderSwitcher() {
    if (!TAURI) return;
    const esc = escapeHtml, cur = activeFolder();
    $('#switchBtn').innerHTML = `<span class="proj-icon">${ICON.folder}</span><span class="label">${esc(source ? source.name : 'Folders')}</span>${ICON.chev}`;
    $('#switchBtn').title = source ? `${source.info.root}\nRecent locations` : 'Recent locations';
    if (!switcherOpen()) return;
    const menu = $('#switchMenu'), focus = document.activeElement?.closest?.('#switchMenu [data-proj]')?.dataset.proj;
    const row = (p) => {
      const here = p.path === cur;
      return `<li class="side-row"><button type="button" role="menuitem" class="tree-row folder-link${here ? ' current' : ''}" data-proj="${esc(p.path)}"${here ? ' aria-current="true"' : ''} title="${esc(p.place ? p.place + '/' + p.name : p.path)}"><span class="proj-icon">${ICON.folder}</span><span class="label">${esc(p.name)}</span><span class="doc-where">${esc(p.place)}</span></button>
        <span class="row-actions"><button type="button" data-pin="${esc(p.path)}" aria-pressed="${p.pinned}" title="${p.pinned ? 'Unpin' : 'Pin to the top'}" aria-label="${p.pinned ? 'Unpin' : 'Pin'} ${esc(p.name)}">${ICON.pin}</button><button type="button" data-forget="${esc(p.path)}" title="Remove from this list" aria-label="Remove ${esc(p.name)} from this list">${ICON.x}</button></span></li>`;
    };
    const at = (p) => { const i = switchOrder.indexOf(p.path); return i < 0 ? switchOrder.length : i; };
    const list = recentList.projects.slice().sort((a, b) => at(a) - at(b));
    menu.innerHTML = `<div class="switch-head">Recent locations</div>` +
      (list.length ? `<ul class="doc-list">${list.map(row).join('')}</ul>` : `<p class="tree-empty">Folders you open are kept here.</p>`) +
      `<div class="switch-foot">${source?.kind === 'app' ? '<button type="button" role="menuitem" class="tree-row" data-deleted-files><span class="label">Deleted Files…</span></button>' : ''}<button type="button" role="menuitem" class="tree-row" data-open-folder><span class="label">Open Folder…</span><kbd>${MOD}${SHIFT}O</kbd></button></div>`;
    if (focus) $$('#switchMenu [data-proj]').find((el) => el.dataset.proj === focus)?.focus({ preventScroll: true });
  }
  function toggleSwitcher(open = !switcherOpen()) {
    if (!TAURI || open === switcherOpen()) return;
    $('#switchMenu').hidden = !open;
    $('#switchBtn').setAttribute('aria-expanded', open);
    if (!open) return;
    switchOrder = recentList.projects.map((p) => p.path);
    renderSwitcher();
    ($('#switchMenu .current') || $('#switchMenu .tree-row'))?.focus({ preventScroll: true });
  }
  $('#switchBtn')?.addEventListener('click', () => toggleSwitcher());
  $('#switchMenu')?.addEventListener('click', (e) => {
    const t = e.target;
    const pin = t.closest('[data-pin]');
    if (pin) { invoke('recent_pin', { path: pin.dataset.pin, pinned: pin.getAttribute('aria-pressed') !== 'true' }); return; }
    const forget = t.closest('[data-forget]');
    if (forget) { invoke('recent_forget', { path: forget.dataset.forget }); return; }
    if (t.closest('[data-open-folder]')) { toggleSwitcher(false); openFolderPicker(); return; }
    if (t.closest('[data-deleted-files]')) { toggleSwitcher(false); openDeleted(); return; }
    const row = t.closest('[data-proj]');
    if (!row) return;
    const newTab = e.metaKey || e.ctrlKey;
    toggleSwitcher(false);
    if (row.dataset.proj !== activeFolder() || newTab) openRecent(row.dataset.proj, null, newTab ? 'tab' : 'here');
  });
  $('#switchMenu')?.addEventListener('contextmenu', (e) => {
    const row = e.target.closest('[data-proj]');
    if (row) projectMenu(e, row.dataset.proj);
  });
  $('#sideSwitch')?.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || !switcherOpen()) return;
    const rows = $$('#switchMenu .tree-row'), i = rows.indexOf(document.activeElement);
    switch (e.key) {
      case 'ArrowDown': rows[i < 0 ? 0 : Math.min(rows.length - 1, i + 1)]?.focus(); break;
      case 'ArrowUp': rows[i < 0 ? rows.length - 1 : Math.max(0, i - 1)]?.focus(); break;
      case 'Home': rows[0]?.focus(); break;
      case 'End': rows[rows.length - 1]?.focus(); break;
      case 'Escape': toggleSwitcher(false); $('#switchBtn').focus(); break;
      default: return;
    }
    e.preventDefault(); e.stopPropagation();
  });
  // A click anywhere else puts the menu away.
  document.addEventListener('mousedown', (e) => { if (TAURI && switcherOpen() && !e.target.closest?.('#sideSwitch')) toggleSwitcher(false); });

  // Right-click menus (native menus in the app).
  let ctxActions = {};
  function contextMenu(e, entries) {
    e.preventDefault();
    ctxActions = {};
    const items = entries.map((en, i) => {
      if (en === '-') return ['sep' + i, '-'];
      ctxActions['a' + i] = en[1];
      return ['a' + i, en[0]];
    });
    invoke('context_menu', { items }).catch(() => {});
  }
  function projectMenu(e, p) {
    const pinned = recentList.projects.find((x) => x.path === p)?.pinned;
    contextMenu(e, [['Open', () => openRecent(p, null, 'here')], ['Open in New Tab', () => openRecent(p, null, 'tab')], ['Open in New Window', () => openRecent(p, null, 'window')], '-',
      [pinned ? 'Unpin' : 'Pin to Top', () => invoke('recent_pin', { path: p, pinned: !pinned })], ['Remove from This List', () => invoke('recent_forget', { path: p })]]);
  }
  $('#tree').addEventListener('contextmenu', (e) => {
    if (!TAURI) return;
    const row = e.target.closest('.tree-row');
    if (row?.dataset.file && source?.kind === 'app') {
      const f = row.dataset.file;
      const root = source.rootId;
      contextMenu(e, [['Open', () => navigate(root, f)], ['Open in New Tab', () => openTab(root, f)], '-',
        ['Show in Finder', () => invoke('reveal', { root, path: f }).catch((err) => toast(err.message))], ['Version History…', () => openHistory(f, root)], '-', ['Move to Trash', () => trashFile(f)]]);
    }
  });

  // Move a file to the Trash (it can be put back from there). Tabs showing it close.
  async function trashFile(path) {
    if (!(await askUser(`Move “${basename(path)}” to the Trash?`, 'Move to Trash'))) return;
    const root = source.rootId;
    const showing = tabs.filter((t) => t.root === root && (t.id === activeId ? state.path : t.path) === path);
    for (const t of showing) { t.dirty = false; if (t.id === activeId) { clearTimeout(saveTimer); state.dirty = false; state.path = null; } }
    const gk = keyOf(source, path);
    quietGone.add(gk); setTimeout(() => quietGone.delete(gk), 10000);
    changed.delete(gk);
    try { await invoke('trash_file', { root, path }); }
    catch (e) { if (showing.some((t) => t.id === activeId)) state.path = path; toast(e.message); return; }
    await sources.get(root)?.refresh();
    for (const t of showing) await closeTab(t.id);
    renderTree();
    toast(`Moved ${basename(path)} to the Trash`);
  }

  /* ------------------------------------------------------- version history */
  // The app keeps earlier versions of a folder's Markdown files on this computer
  // (src-tauri/src/history.rs). Here you look at one, compare the file with it (the change
  // marks, with that version as the one you read), or put it back.
  const hist = { mode: null, root: null, path: null, versions: [], deleted: null, gone: [], sel: -1, texts: new Map() };
  const historyOpen = () => !$('#history').hidden;
  const histOk = () => TAURI && source?.kind === 'app';
  function when(ms) {
    const d = new Date(ms), mins = Math.floor((Date.now() - ms) / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins} min ago`;
    const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const day = (n) => new Date(Date.now() - n * 86400000).toDateString();
    if (d.toDateString() === day(0)) return `today at ${time}`;
    if (d.toDateString() === day(1)) return `yesterday at ${time}`;
    const sameYear = d.getFullYear() === new Date().getFullYear();
    return `${d.toLocaleDateString([], { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) })} at ${time}`;
  }
  const sizeOf = (n) => (n < 1024 ? `${n} bytes` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);

  async function openHistory(path, root = source?.rootId) {
    if (!histOk() || !path) return;
    let h;
    try { h = await invoke('history_list', { root, path }); } catch (e) { toast(e.message); return; }
    Object.assign(hist, { mode: 'file', root, path, versions: h.versions, deleted: h.deleted, sel: h.versions.length ? 0 : -1, texts: new Map() });
    showHistory();
  }
  async function openDeleted(root = source?.rootId) {
    if (!histOk()) return;
    let gone;
    try { gone = await invoke('history_deleted', { root }); } catch (e) { toast(e.message); return; }
    Object.assign(hist, { mode: 'deleted', root, path: null, gone, sel: gone.length ? 0 : -1, texts: new Map() });
    showHistory();
  }
  function closeHistory() {
    if (!historyOpen()) return;
    $('#history').hidden = true;
    if (state.view !== 'read') editor?.focus();
  }
  // The version the selected row stands for: [path, id].
  const histPick = () => {
    if (hist.mode === 'file') { const v = hist.versions[hist.sel]; return v ? [hist.path, v.id] : null; }
    const g = hist.gone[hist.sel]; return g ? [g.path, g.last.id] : null;
  };
  async function histText(path, id) {
    const k = path + '\n' + id;
    if (!hist.texts.has(k)) hist.texts.set(k, await invoke('history_read', { root: hist.root, path, id }));
    return hist.texts.get(k);
  }

  function showHistory() {
    const esc = escapeHtml, file = hist.mode === 'file';
    const n = file ? hist.versions.length : hist.gone.length;
    $('#historyTitle').textContent = file ? basename(hist.path) : 'Deleted files';
    $('#historySub').textContent = file
      ? (hist.deleted ? `Deleted ${when(hist.deleted)}. ` : '') + (n ? `${n} version${n === 1 ? '' : 's'} kept on this computer` : '')
      : `In ${sources.get(hist.root)?.name || 'this folder'}. Kept for 30 days after they’re deleted.`;
    const rows = file
      ? hist.versions.map((v, i) => `<li role="option" data-i="${i}"><span>${esc(when(v.id))}${i === 0 ? ' <em>latest</em>' : ''}</span><span class="dir">${esc(sizeOf(v.size))}</span></li>`)
      : hist.gone.map((g, i) => `<li role="option" data-i="${i}" title="${esc(g.path)}"><span>${esc(basename(g.path))}</span><span class="dir">${esc(g.path.includes('/') ? g.path.slice(0, g.path.lastIndexOf('/')) + ' · ' : '')}deleted ${esc(when(g.deleted))}</span></li>`);
    $('#historyList').innerHTML = rows.join('') || `<li class="none">${file
      ? 'No versions kept yet. Folio keeps one each time this file changes while its folder is open.'
      : 'No deleted files. When a Markdown file in this folder is deleted, its last version is kept here.'}</li>`;
    $('#history').hidden = false;
    selectHistory(hist.sel);
    $('#historyList').focus();
  }

  async function selectHistory(i) {
    hist.sel = i;
    $$('#historyList li[data-i]').forEach((li) => li.classList.toggle('sel', +li.dataset.i === i));
    $('#historyList li.sel')?.scrollIntoView({ block: 'nearest' });
    const pick = histPick(), pre = $('#historyText'), acts = $('#historyActions');
    if (!pick) { pre.textContent = ''; acts.innerHTML = ''; return; }
    const file = hist.mode === 'file', canCompare = file && !hist.deleted;
    acts.innerHTML = (file ? '' : '<button type="button" class="btn" data-hact="versions">All versions</button>')
      + (canCompare ? '<button type="button" class="btn" data-hact="compare" title="Mark what has changed in the file since this version">Compare with current</button>' : '')
      + '<button type="button" class="btn" data-hact="copy">Copy text</button><span class="grow"></span>'
      + `<button type="button" class="btn primary" data-hact="restore">${file && !hist.deleted ? 'Restore this version' : 'Restore file'}</button>`;
    pre.textContent = 'Loading…';
    try {
      const text = await histText(...pick);
      if (histPick()?.join('\n') === pick.join('\n')) pre.textContent = text;
    } catch (e) { pre.textContent = e.message; }
  }

  // Compare: the file with this version as the "before" of the change marks.
  async function compareVersion(path, id) {
    const root = hist.root, old = await histText(path, id);
    closeHistory();
    if (source?.rootId !== root || state.path !== path) await navigate(root, path);
    if (source?.rootId !== root || state.path !== path) return;
    if (state.view === 'write') await setView('read');
    if (old === state.text) { toast('That version is the same as the file now'); return; }
    const key = docKey(), prev = bases.get(key);
    setBase(key, old);
    await render();
    toast(`Marked the changes since ${when(id)}`, prev ? { label: 'Undo', run: () => { putBase(key, prev); if (docKey() === key) render(); } } : undefined);
  }

  async function restoreVersion(path, id) {
    const root = hist.root, gone = hist.mode === 'deleted' || !!hist.deleted;
    const msg = gone
      ? `Restore “${basename(path)}” as it was ${when(id)}?`
      : `Restore “${basename(path)}” to the version from ${when(id)}? What’s in the file now stays in its history, so you can go back to it.`;
    if (!(await askUser(msg, 'Restore'))) return;
    // Unsaved edits are saved first, so they're in the history too.
    if (source?.rootId === root && state.path === path && state.dirty) {
      await save({ manual: true });
      if (state.dirty) { toast('Save your edits first'); return; }
    }
    try { await invoke('history_restore', { root, path, id }); } catch (e) { toast(e.message); return; }
    closeHistory();
    if (gone) { await sources.get(root)?.refresh(); renderTree(); }
    if (source?.rootId === root && state.path === path) await onFileChanged(path);
    else await navigate(root, path);
    toast(`Restored ${basename(path)}`);
  }

  $('#historyList').addEventListener('click', (e) => { const li = e.target.closest('li[data-i]'); if (li) selectHistory(+li.dataset.i); });
  $('#historyList').addEventListener('dblclick', (e) => { if (e.target.closest('li[data-i]') && hist.mode === 'deleted') openHistory(histPick()[0], hist.root); });
  $('#history').addEventListener('keydown', (e) => {
    const n = hist.mode === 'file' ? hist.versions.length : hist.gone.length;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeHistory(); }
    else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && n && !e.target.closest('button')) {
      e.preventDefault(); selectHistory((hist.sel + (e.key === 'ArrowDown' ? 1 : n - 1)) % n);
    }
  });
  $('#history').addEventListener('mousedown', (e) => { if (e.target.id === 'history') closeHistory(); });
  $('#historyClose').addEventListener('click', closeHistory);
  $('#historyActions').addEventListener('click', async (e) => {
    const act = e.target.closest('[data-hact]')?.dataset.hact, pick = histPick();
    if (!act || !pick) return;
    if (act === 'versions') openHistory(pick[0], hist.root);
    else if (act === 'compare') compareVersion(...pick).catch((err) => toast(err.message));
    else if (act === 'restore') restoreVersion(...pick);
    else if (act === 'copy') { try { await copyText(await histText(...pick)); toast('Copied'); } catch (err) { toast(err.message); } }
  });

  // Reopen a folder or file you opened before: in this tab, a new tab (⌘-click), or a new window.
  // A file comes back with its own folder, whichever folder it was opened from last time.
  async function openRecent(path, file, how = 'here') {
    try { await invoke('recent_open', { path, file: file || null, newWindow: how === 'window', here: how === 'here' }); }
    catch (e) { toast(e.message); loadRecents(); }
  }

  $('#tree').addEventListener('click', (e) => {
    const row = e.target.closest('.tree-row'); if (!row) return;
    // Browsers on the Mac don't focus a button you click; the arrow keys need a place to start from.
    row.focus({ preventScroll: true });
    const newTab = e.metaKey || e.ctrlKey;
    if (row.dataset.dir) setDirOpen(row.dataset.dir, !dirIsOpen(row.dataset.dir));
    else if (row.dataset.file) {
      if (TAURI && source) (newTab ? openTab : navigate)(source.rootId, row.dataset.file);
      else openFile(row.dataset.file);
    }
  });

  // Up and Down move through the rows; Right opens a folder (or steps into it), Left closes it
  // (or steps out to it); Return opens a file; Esc goes back to the document.
  $('#tree').addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const row = e.target.closest('.tree-row');
    if (!row) return;
    const rows = $$('#tree .tree-row'), i = rows.indexOf(row);
    const folds = row.matches('.folder'), open = row.getAttribute('aria-expanded') === 'true';
    const go = (el) => el?.focus();
    switch (e.key) {
      case 'ArrowDown': go(rows[i + 1]); break;
      case 'ArrowUp': go(rows[i - 1]); break;
      case 'Home': go(rows[0]); break;
      case 'End': go(rows[rows.length - 1]); break;
      case 'ArrowRight':
        if (folds && !open) row.click();
        else if (folds) go(rows[i + 1]);
        break;
      case 'ArrowLeft': {
        if (folds && open) { row.click(); break; }
        const parent = row.closest('ul')?.previousElementSibling;
        if (parent?.matches('.tree-row.folder')) go(parent);
        break;
      }
      case 'Escape':
        if (state.view !== 'read' && editor) editor.focus(); else row.blur();
        break;
      default: return;
    }
    e.preventDefault();
  });

  // Open the folders above a file once, when it comes to the front, so it shows in the tree.
  // (Doing this on every redraw made those folders impossible to close.)
  function revealInTree(path) {
    const dirs = dirsAbove(path);
    if (TAURI) {
      const src = source;
      if (!src) return;
      const closed = dirs.filter((d) => !src.dirs.has(d));
      for (const d of closed) src.dirs.add(d);
      if (closed.length) { saveTreeDirs(src); renderTree(); }
      syncDirs(src);
      return;
    }
    const closed = dirs.filter((d) => !openDirs.has(d));
    for (const d of closed) openDirs.add(d);
    if (closed.length) { saveDirs(); renderTree(); }
  }
  let scrolledTo = null;
  function markActiveInTree() {
    const full = activeDocPath();
    for (const r of $$('#tree .tree-row.file')) r.classList.toggle('active', !!state.path && r.dataset.file === state.path);
    markDirtyInTree();
    // Scroll only when a different document comes to the front, never on a redraw, and only as
    // far as it takes to bring its row into view.
    const row = $('#tree .tree-row.file.active');
    if (row && full !== scrolledTo) { scrolledTo = full; row.scrollIntoView({ block: 'nearest' }); }
  }
  function markDirtyInTree() {
    for (const r of $$('#tree .tree-row.file')) r.classList.toggle('dirty', r.dataset.file === state.path && state.dirty);
  }

  // New file
  function updateNewFileButton() { $('#newFileBtn').hidden = !TAURI && !source?.canCreate?.(); }
  function startNewFile() {
    if (!source?.canCreate?.()) return;
    if (!settings.sidebar) setSetting('sidebar', true, false);
    $('#newFileRow')?.remove();
    const dir = state.path ? dirname(state.path) : '';
    const row = document.createElement('div');
    row.className = 'new-file-row'; row.id = 'newFileRow';
    row.innerHTML = `<input type="text" spellcheck="false" aria-label="New file name" placeholder="name.md" value="${escapeHtml(dir ? dir + '/' : '')}"><div class="hint">Enter to create, Esc to cancel</div>`;
    $('.side-search').after(row); // outside the list, so a redraw can't remove it while you type
    const inp = row.querySelector('input');
    inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length);
    const hint = row.querySelector('.hint');
    inp.addEventListener('keydown', async (e) => {
      if (e.key === 'Escape') { row.remove(); return; }
      if (e.key !== 'Enter') return;
      e.preventDefault();
      let name = inp.value.trim().replace(/^\/+/, '');
      if (!name || name.endsWith('/')) { hint.textContent = 'Type a file name.'; hint.classList.add('err'); return; }
      if (!MD_RE.test(name)) name += '.md';
      if (name.split('/').some((s) => s === '..' || s === '.' || s.startsWith('.'))) { hint.textContent = 'Use a plain name without dots at the start.'; hint.classList.add('err'); return; }
      const title = basename(name).replace(MD_RE, '').replace(/[-_]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
      try {
        if (!TAURI && !(await leaveCurrentFile())) return;
        const created = await source.create(name, `# ${title}\n\n`);
        row.remove();
        renderTree();
        if (TAURI) await openTab(source.rootId, created);
        else await openFile(created, { force: true });
        await setView(narrow() ? 'write' : (state.view === 'read' ? 'split' : state.view));
        editor?.view.dispatch({ selection: { anchor: editor.view.state.doc.length } });
        editor?.focus();
        toast(`Created ${basename(created)}`);
      } catch (err) { hint.textContent = err.message; hint.classList.add('err'); }
    });
    inp.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== inp) row.remove(); }, 150));
  }
  // In the app the button asks for a name and place (File ▸ New File…); in the browser it names a file here.
  $('#newFileBtn').addEventListener('click', () => (TAURI ? invoke('new_file') : startNewFile()));

  function renderCrumbs() {
    const c = $('#crumbs');
    if (!state.path) { c.innerHTML = ''; return; }
    const parts = state.path.split('/');
    c.innerHTML = parts.slice(0, -1).map((p) => `<span>${escapeHtml(p)}</span><span class="sep">/</span>`).join('') +
      `<span class="here">${escapeHtml(parts[parts.length - 1])}</span><span class="live" title="Reloaded from disk"></span>`;
  }

  /* ------------------------------------------------------------- quick open */
  let quickSel = 0, quickItems = [];
  function fuzzy(q, s) {
    const ql = q.toLowerCase(), sl = s.toLowerCase();
    let qi = 0, score = 0, last = -2; const idx = [];
    for (let i = 0; i < sl.length && qi < ql.length; i++) {
      if (sl[i] === ql[qi]) {
        idx.push(i);
        score += last === i - 1 ? 3 : 1;
        if (i === 0 || '/-_ .'.includes(sl[i - 1])) score += 2;
        last = i; qi++;
      }
    }
    if (qi < ql.length) return null;
    if (idx[0] >= s.lastIndexOf('/') + 1) score += 4;
    return { score: score - s.length * 0.01, idx };
  }
  let quickNewTab = false;
  // An item is a file of the folder in front (`f`), or one you opened before, from anywhere (`doc`).
  async function quickPick(it, newTab) {
    newTab = newTab || quickNewTab;
    quickNewTab = false;
    if (it.hit) {
      const { path, line } = it.hit;
      if (TAURI && (newTab || !activeTab())) await openTab(source.rootId, path);
      else if (TAURI) await navigate(source.rootId, path);
      else await openFile(path);
      if (state.path === path) showLine(line, quickHits.q || '');
    } else if (it.doc) openRecent(it.doc.path, null, newTab ? 'tab' : 'here');
    else if (TAURI && (newTab || !activeTab())) openTab(source.rootId, it.f);
    else openFile(it.f);
  }
  function openQuick() {
    if (!source && !recentList.files.length) { openFilePicker(); return; }
    $('#quickOpen').hidden = false;
    quickOrder = null;
    const inp = $('#quickInput'); inp.value = ''; renderQuick(); inp.focus();
  }
  function closeQuick() { if ($('#quickOpen').hidden) return; $('#quickOpen').hidden = true; if (state.view !== 'read') editor?.focus(); }
  // Before you type: the files you opened last (pinned ones first), then this folder's files.
  // Latest-first is fine here: the list is put away as soon as you choose.
  const QUICK_RECENT = 10;
  let quickCount = QUICK_RECENT;
  let quickOrder = null; // the recent files as they were when the list opened: pinning one doesn't move it
  // `keep`: the list changed behind an open finder (you pinned a row); stay on the row you were on.
  function renderQuick(keep = false) {
    const q = $('#quickInput').value.trim();
    const files = source?.files || [];
    const base = source?.info?.root, front = activeDocPath();
    const recent = recentList.files.filter((d) => d.path !== front).sort((a, b) => b.pinned - a.pinned);
    if (!quickOrder) {
      quickOrder = recent.map((d) => d.path);
      quickCount = Math.max(QUICK_RECENT, recent.filter((d) => d.pinned).length); // every pinned file shows
    }
    const at = (d) => { const i = quickOrder.indexOf(d.path); return i < 0 ? quickOrder.length : i; };
    recent.sort((a, b) => at(a) - at(b));
    const was = keep ? quickSel : 0;
    if (q) {
      const inFolder = new Set(base ? files.map((f) => base + '/' + f) : []);
      quickItems = files.map((f) => ({ f, m: fuzzy(q, f) }))
        .concat(recent.filter((d) => !inFolder.has(d.path)).map((doc) => ({ doc, m: fuzzy(q, doc.name) })))
        .filter((x) => x.m).sort((a, b) => b.m.score - a.m.score).slice(0, 60);
    } else {
      const docs = recent.slice(0, quickCount);
      const shown = new Set(docs.map((d) => d.path));
      quickItems = docs.map((doc) => ({ doc, m: null }))
        .concat(files.filter((f) => !shown.has(base + '/' + f)).slice(0, 60).map((f) => ({ f, m: null })));
    }
    const hits = q && quickHits.q === q ? quickHits.hits : [];
    if (hits.length) quickItems = quickItems.slice(0, 8).concat(hits.map((hit) => ({ hit })));
    quickSel = Math.min(was, Math.max(0, quickItems.length - 1));
    const list = $('#quickList'), esc = escapeHtml;
    if (!quickItems.length) {
      const looking = q.length >= 2 && quickHits.q !== q;
      list.innerHTML = `<li class="none">${q ? (looking ? 'Searching…' : `Nothing matches “${esc(q)}”`) : 'No Markdown files here yet'}</li>`;
      return;
    }
    let group = null;
    const grouped = (!q && quickItems.some((x) => x.doc)) || hits.length > 0;
    list.innerHTML = quickItems.map(({ f, doc, m, hit }, i) => {
      const lit = new Set(m ? m.idx : []);
      const mark = (text, from, to) => [...text.slice(from, to)].map((ch, j) => (lit.has(from + j) ? `<b>${esc(ch)}</b>` : esc(ch))).join('');
      // Headings only while nothing is typed and there are recent files to tell apart; a search is one list, best match first.
      const g = !grouped ? null : hit ? 'In files' : q ? 'Files' : doc ? 'Recent' : source.name;
      const head = g && g !== group ? `<li class="group">${esc(g)}</li>` : '';
      group = g;
      if (hit) {
        const at = hit.text.toLowerCase().indexOf(q.toLowerCase());
        const text = at < 0 ? esc(hit.text) : esc(hit.text.slice(0, at)) + `<b>${esc(hit.text.slice(at, at + q.length))}</b>` + esc(hit.text.slice(at + q.length));
        return `${head}<li role="option" data-i="${i}" class="hit${i === quickSel ? ' sel' : ''}" title="${esc(hit.path)}, line ${hit.line}"><span class="hit-text">${text}</span><span class="dir">${esc(basename(hit.path))}:${hit.line}</span></li>`;
      }
      if (doc) {
        return `${head}<li role="option" data-i="${i}" class="${i === quickSel ? 'sel' : ''}" title="${esc(doc.place + '/' + doc.name)}"><span>${mark(doc.name, 0, doc.name.length)}</span><span class="dir">${esc(doc.folder)}</span><button type="button" class="quick-pin" data-pin="${esc(doc.path)}" aria-pressed="${doc.pinned}" title="${doc.pinned ? 'Unpin' : 'Keep at the top of Open Recent'}" aria-label="${doc.pinned ? 'Unpin' : 'Pin'} ${esc(doc.name)}">${ICON.pin}</button></li>`;
      }
      const start = f.lastIndexOf('/') + 1;
      return `${head}<li role="option" data-i="${i}" class="${i === quickSel ? 'sel' : ''}"><span>${mark(f, start, f.length)}</span><span class="dir">${mark(f, 0, Math.max(0, start - 1))}</span></li>`;
    }).join('');
  }
  function moveQuick(d) {
    if (!quickItems.length) return;
    quickSel = (quickSel + d + quickItems.length) % quickItems.length;
    $$('#quickList li[data-i]').forEach((li, i) => li.classList.toggle('sel', i === quickSel));
    $('#quickList li.sel')?.scrollIntoView({ block: 'nearest' });
  }
  // Searching inside files: after a short pause, for two characters or more, in the folder in front.
  let quickHits = { q: null, hits: [] }, searchT = 0, searchSeq = 0;
  function searchQuick() {
    clearTimeout(searchT);
    const q = $('#quickInput').value.trim();
    if (q.length < 2 || !source?.search) { quickHits = { q, hits: [] }; return; }
    const seq = ++searchSeq;
    searchT = setTimeout(async () => {
      let hits = [];
      try { hits = await source.search(q); } catch {}
      if (seq !== searchSeq || $('#quickOpen').hidden) return;
      quickHits = { q, hits };
      renderQuick(true);
    }, 180);
  }
  $('#quickInput').addEventListener('input', () => { renderQuick(); searchQuick(); });
  $('#quickInput').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); moveQuick(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); moveQuick(-1); }
    else if (e.key === 'Enter') { e.preventDefault(); const it = quickItems[quickSel]; if (it) { closeQuick(); quickPick(it, e.metaKey); } }
    else if (e.key === 'Escape') { e.stopPropagation(); closeQuick(); }
  });
  $('#quickList').addEventListener('click', (e) => {
    const pin = e.target.closest('[data-pin]');
    if (pin) { invoke('recent_pin', { path: pin.dataset.pin, pinned: pin.getAttribute('aria-pressed') !== 'true' }); $('#quickInput').focus(); return; }
    const li = e.target.closest('li[data-i]'); if (!li) return;
    closeQuick(); quickPick(quickItems[+li.dataset.i], e.metaKey);
  });
  $('#quickOpen').addEventListener('mousedown', (e) => { if (e.target.id === 'quickOpen') closeQuick(); });

  /* ---------------------------------------------------------------- settings UI */
  const THEMES = [
    ['standard', 'Standard', { light: ['#FAF9F5', '#C96442', '#3D3D3A'], dark: ['#262624', '#D97757', '#E5E3DA'] }],
    ['paper', 'Paper', { light: ['#FFFFFF', '#2E62D9', '#2E2E33'], dark: ['#1C1C1F', '#6C9CFF', '#E4E4E7'] }],
    ['sepia', 'Sepia', { light: ['#F5EEDC', '#9A5B13', '#45372A'], dark: ['#2A231B', '#E2A458', '#E2D4BA'] }],
    ['forest', 'Forest', { light: ['#F6F8F4', '#2F7A4F', '#2B372D'], dark: ['#1A201B', '#6CC08F', '#DAE3D7'] }],
  ];
  const seg = (key, opts) => `<div class="seg" role="group">${
    opts.map(([v, label]) => `<button type="button" data-k="${key}" data-v="${v}" class="${settings[key] === v ? 'on' : ''}" aria-pressed="${settings[key] === v}">${label}</button>`).join('')
  }</div>`;
  const toggle = (key, label) => `<label class="toggle-row"><span>${label}</span><span class="switch"><input type="checkbox" data-toggle="${key}" ${settings[key] ? 'checked' : ''}><span></span></span></label>`;
  function renderSettings() {
    const pop = $('#settings');
    if (pop.hidden) return;
    const mode = isDark() ? 'dark' : 'light';
    pop.innerHTML = `
      <h3>Settings</h3>
      <div class="set-row"><div class="set-label">Appearance</div>${seg('mode', [['system', 'System'], ['light', 'Light'], ['dark', 'Dark']])}</div>
      <div class="set-row"><div class="set-label">Theme</div><div class="themes">${
        THEMES.map(([id, name, c]) => {
          const [bg, acc, tx] = c[mode];
          return `<button type="button" class="theme-swatch ${settings.theme === id ? 'on' : ''}" data-theme-id="${id}" aria-pressed="${settings.theme === id}">
            <span class="sw" style="background:${bg};--sw-accent:${acc};--sw-text:${tx}"><i></i><i></i></span><span class="name">${name}</span></button>`;
        }).join('')
      }</div></div>
      <div class="set-row"><div class="set-label">Font</div>${seg('font', [['serif', 'Serif'], ['sans', 'Sans'], ['mono', 'Mono']])}</div>
      <div class="set-row"><div class="set-label"><span>Text size</span><output>${settings.size}px</output></div>
        <input type="range" min="13" max="24" step="1" value="${settings.size}" data-range="size" aria-label="Text size"></div>
      <div class="set-row"><div class="set-label">Line width</div>${seg('width', [['narrow', 'Narrow'], ['medium', 'Medium'], ['wide', 'Wide'], ['full', 'Full']])}</div>
      <div class="set-row">
        ${toggle('toc', 'Show outline')}
        ${toggle('codeWrap', 'Wrap long code lines')}
      </div>
      <div class="set-row"><div class="set-label">Editing</div>
        ${toggle('autosave', 'Save automatically')}
        ${toggle('lineNumbers', 'Line numbers')}
      </div>
      <div class="set-foot"><button type="button" class="text-btn" data-reset>Reset to defaults</button></div>`;
  }
  $('#settings').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.k) setSetting(b.dataset.k, b.dataset.v);
    else if (b.dataset.themeId) setSetting('theme', b.dataset.themeId);
    else if ('reset' in b.dataset) { settings = { ...DEFAULTS, sidebar: settings.sidebar }; saveSettings(); applySettings(); renderSettings(); }
  });
  $('#settings').addEventListener('input', (e) => {
    const t = e.target;
    if (t.dataset.range) {
      settings[t.dataset.range] = +t.value; saveSettings(); applySettings();
      t.closest('.set-row').querySelector('output').textContent = t.value + 'px';
    } else if (t.dataset.toggle) setSetting(t.dataset.toggle, t.checked);
  });
  function toggleSettings(force) {
    const pop = $('#settings');
    const show = force ?? pop.hidden;
    pop.hidden = !show;
    $('#settingsBtn').setAttribute('aria-expanded', String(show));
    if (show) renderSettings();
  }
  document.addEventListener('mousedown', (e) => {
    if (!$('#settings').hidden && !e.target.closest('#settings, #settingsBtn')) toggleSettings(false);
  });

  /* ---------------------------------------------------------------- helpers */
  async function copyText(t) {
    try { await navigator.clipboard.writeText(t); }
    catch {
      const ta = document.createElement('textarea'); ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
    }
  }
  let toastT = 0;
  function toast(msg, action) {
    const t = $('#toast');
    t.textContent = msg;
    if (action) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'toast-action'; b.textContent = action.label;
      b.addEventListener('click', () => { t.classList.remove('show'); action.run(); });
      t.appendChild(b);
    }
    t.classList.toggle('has-action', !!action);
    t.classList.add('show');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), action ? 8000 : 2400);
  }

  function showWelcome() {
    state.path = null;
    document.title = 'Folio';
    document.body.classList.add('empty');
    doc.innerHTML = TAURI ? `
      <section class="welcome">
        <h1>Read Markdown the way it was meant to look.</h1>
        <p>Open a single file or a whole folder of notes to read or edit. Everything stays on this computer — nothing is uploaded anywhere.</p>
        <div class="actions">
          <button class="btn primary" id="wOpenFile">${ICON.open}Open file</button>
          <button class="btn" id="wOpenFolder">${ICON.folder}Open folder</button>
          <button class="btn" id="wNewFile">${ICON.newFile}New file</button>
        </div>
        <div class="dropzone">Or drop a <code>.md</code> file or folder anywhere in this window.<br>
          From Terminal, <code>folio notes.md</code> opens a file in Folio.</div>
      </section>` : `
      <section class="welcome">
        <h1>Read Markdown the way it was meant to look.</h1>
        <p>This page opens files through Folio’s local server. In Terminal, run <code>folio --browser notes.md</code> for a file, or <code>folio --browser</code> in a folder.</p>
      </section>`;
    $('#wOpenFile')?.addEventListener('click', openFilePicker);
    $('#wOpenFolder')?.addEventListener('click', openFolderPicker);
    $('#wNewFile')?.addEventListener('click', () => invoke('new_file'));
    $('#toc').innerHTML = ''; $('#docMeta').textContent = '';
    reviewPass();
    renderCrumbs(); updateSaveStatus();
  }

  /* ---------------------------------------------------------------- wiring */
  $('#sidebarClose').innerHTML = ICON.sidebar;
  $('#sidebarOpen').innerHTML = ICON.sidebar;
  $('#newFileBtn').innerHTML = ICON.newFile;
  $('#openBtn').innerHTML = ICON.open;
  $('#copyBtn').innerHTML = ICON.copy;
  $('#followBtn').innerHTML = ICON.follow;
  $('#followBtn').addEventListener('click', toggleFollow);
  $('#followBtn').title = `Follow changes: show each file as it’s written (${MOD}${SHIFT}L)`;
  $('#printBtn').innerHTML = ICON.print;
  $('#settingsBtn').innerHTML = ICON.settings;
  $('.search-icon').outerHTML = ICON.search.replace('class="icon"', 'class="icon search-icon" style="width:15px;height:15px"');
  $('#quickOpenBtn kbd').textContent = `${MOD}P`;
  $('#sidebarClose').title = `Hide sidebar (${MOD}\\)`;
  $('#sidebarOpen').title = `Show sidebar (${MOD}\\)`;
  $('#settingsBtn').title = 'Settings';
  $('#newFileBtn').title = TAURI ? `New file (${MOD}N)` : `New file (${MOD}${ALT}N)`;
  $('#openBtn').title = `Open file (${MOD}O)`;

  $('#sidebarClose').addEventListener('click', () => setSetting('sidebar', false));
  $('#sidebarOpen').addEventListener('click', () => setSetting('sidebar', true));
  $('#scrim').addEventListener('click', () => setSetting('sidebar', false, false));
  $('#quickOpenBtn').addEventListener('click', openQuick);
  $('#openBtn').addEventListener('click', openFilePicker);
  $('#settingsBtn').addEventListener('click', () => toggleSettings());
  async function printDoc() {
    if (previewStale) await render();
    if (TAURI) invoke('print_page').catch((e) => toast(e.message)); else print();
  }
  $('#printBtn').addEventListener('click', printDoc);
  $('#copyBtn').addEventListener('click', () => {
    if (!state.text) return;
    copyText(state.text).then(() => toast('Markdown copied'));
  });

  let lastEditView = 'split';
  function toggleEditing() {
    if (!state.path) return;
    if (state.view === 'read') setView(lastEditView);
    else { lastEditView = state.view; setView('read'); }
  }
  addEventListener('keydown', (e) => {
    if (e.defaultPrevented) return; // the editor already handled it (⌘B, ⌘K…)
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key.toLowerCase();
    const inField = e.target.closest?.('input, textarea, [contenteditable="true"]');
    // In the app these shortcuts belong to the menu bar, which runs the same actions (menuAction).
    if (TAURI && mod && (['s', 'p', 'o', '\\'].includes(key) || (e.shiftKey && key === 'e') || (e.altKey && key === 'n'))) return;
    if (TAURI && mod && e.shiftKey && (e.code === 'BracketLeft' || e.code === 'BracketRight')) { e.preventDefault(); cycleTab(e.code === 'BracketRight' ? 1 : -1); return; }
    if (mod && key === 's') { e.preventDefault(); save({ manual: true }); }
    else if (mod && key === 'p' && !e.shiftKey) { e.preventDefault(); openQuick(); }
    else if (mod && key === 'k' && !e.shiftKey && !inField) { e.preventDefault(); openQuick(); }
    else if (mod && e.shiftKey && key === 'e') { e.preventDefault(); toggleEditing(); }
    else if (mod && e.shiftKey && key === 'l') { e.preventDefault(); toggleFollow(); }
    else if (mod && e.key === '\\') { e.preventDefault(); setSetting('sidebar', !settings.sidebar); }
    else if (mod && key === 'o' && !e.shiftKey) { e.preventDefault(); openFilePicker(); }
    else if (mod && e.altKey && key === 'n') { e.preventDefault(); startNewFile(); }
    else if (mod && e.altKey && e.code === 'KeyM') { e.preventDefault(); commentOnSelection(); }
    else if (e.key === 'Escape') { closeQuick(); closeHistory(); toggleSettings(false); closeCmt(); hideCmtAdd(); closeNotes(); }
  });

  addEventListener('beforeunload', (e) => {
    if (state.dirty) { e.preventDefault(); e.returnValue = ''; }
  });

  addEventListener('popstate', async () => {
    const p = new URLSearchParams(location.search).get('file');
    if (p && p !== state.path) {
      const before = state.path;
      await openFile(p, { push: false, hash: location.hash.slice(1) ? decodeURIComponent(location.hash.slice(1)) : null });
      if (state.path === before && before) history.pushState({ path: before }, '', '?file=' + encodeURIComponent(before));
    }
  });

  addEventListener('resize', () => { if (state.view === 'split' && narrow()) setView('write'); });



  /* ------------------------------------------------------------ tabs (desktop app) */
  // Each tab is one document from one of the window's folders. The tab in front lives in
  // `state`/`source`/the editor; the others keep a snapshot (text, unsaved edits, view,
  // scroll, and the editor with its undo history).
  const tabs = [];
  let activeId = null, nextTabId = 1;
  const sources = new Map(); // folder id -> source
  const activeTab = () => tabs.find((t) => t.id === activeId) || null;
  // The tab showing a file. The same file can be reached through two folders (its own, and a
  // larger one you opened as a folder), so it's also matched by where it is on disk.
  const diskPath = (root, path) => (path && sources.get(root) ? sources.get(root).info.root + '/' + path : null);
  const findTab = (root, path) => tabs.find((t) => t.root === root && t.path === path)
    || (diskPath(root, path) ? tabs.find((t) => diskPath(t.root, t.path) === diskPath(root, path)) : undefined);

  /* -------------------------------------------- files changed since you looked */
  // Files of the folders open in this window that changed on disk, or went, while you were
  // looking at something else (an agent rewrote its plan in another worktree, say). A dot marks
  // them in the sidebar and the tabs, and the Changed list above the sidebar gathers them from
  // every open folder, until you open them. When a folder opens, files you read before that
  // differ now (an agent ran overnight) are listed too.
  const changed = new Map(); // file key (as docKey) -> { src, path, at, gone }
  const quietGone = new Set(); // files Folio itself moved to the Trash
  const keyOf = (src, path) => (src?.info?.root ? src.info.root + '/' : `${src?.kind}:${src?.name}/`) + path;
  const inFront = (src, path) => src === source && path === state.path;

  // Remember every file a folder has listed, and look again at files that drop out of it
  // (a folder holding them may have been moved or deleted).
  function trackListing(src) {
    const refresh = src.refresh.bind(src);
    src.known = new Set(src.files);
    // Files you read before that changed or went while Folio was closed.
    const root = keyOf(src, '');
    for (const [k, b] of bases) if (k.startsWith(root)) noteChange(src, k.slice(root.length), b.seen || 0, false);
    src.refresh = async () => {
      const before = src.files;
      await refresh();
      for (const f of src.files) src.known.add(f);
      for (const f of before) if (!src.files.includes(f)) noteChange(src, f);
    };
  }

  // `since`: list the file only if it was modified after then (when you last looked at it).
  // `live`: it changed just now (not found when a folder opened), so Follow may go to it.
  async function noteChange(src, path, since = 0, live = true) {
    if (!src || !MD_RE.test(path) || inFront(src, path)) return; // the file in front shows its own changes
    const key = keyOf(src, path);
    let text = null, mtime = 0;
    try { ({ text, mtime } = await src.read(path)); } catch {}
    if (src.closed || inFront(src, path) || (text !== null && since && mtime && mtime <= since)) return;
    if (text === null) {
      if (quietGone.has(key) || !(src.known?.has(path) || changed.has(key) || bases.has(key))) return;
    } else if (bases.get(key)?.text === text) {
      // As you last read it (or Folio's own save of a tab in the back).
      if (changed.delete(key)) paintChanged();
      return;
    }
    const was = changed.get(key);
    const at = was && was.gone === (text === null) ? was.at : Math.min(Date.now(), mtime || Date.now());
    changed.set(key, { src, path, at, gone: text === null });
    paintChanged();
    if (text !== null && live) follow(src, path);
  }
  function seenFile(src = source, path = state.path) {
    if (!src || !path) return;
    const key = keyOf(src, path), b = bases.get(key);
    if (b) { b.seen = Date.now(); baseChanged(key); }
    if (changed.delete(key)) paintChanged();
  }

  // Put the dots on the sidebar's rows and the tabs, and draw the list.
  function paintChanged() {
    for (const [k, e] of changed) if (e.src.closed) changed.delete(k); // its folder closed
    const live = (src, f) => { const e = changed.get(keyOf(src, f)); return !!e && !e.gone; };
    for (const r of $$('#tree .tree-row.file')) r.classList.toggle('changed', !!source && live(source, r.dataset.file));
    const here = source ? [...changed.values()].filter((e) => e.src === source && !e.gone).map((e) => e.path) : [];
    for (const r of $$('#tree .tree-row.folder')) r.classList.toggle('changed', here.some((p) => p.startsWith(r.dataset.dir + '/')));
    for (const el of $$('#tabbar .tab')) {
      const t = tabs.find((x) => x.id === +el.dataset.tab);
      el.classList.toggle('changed', !!t && t.id !== activeId && !!t.path && live(sources.get(t.root), t.path));
    }
    const box = $('#changedBox'), list = [...changed.entries()].sort((a, b) => b[1].at - a[1].at);
    box.hidden = !list.length;
    if (!list.length) { box.innerHTML = ''; return; }
    const esc = escapeHtml, many = new Set(list.map(([, e]) => e.src)).size > 1 || list.some(([, e]) => e.src !== source);
    box.innerHTML = `<div class="chg-head"><span>Changed</span><span class="chg-count">${list.length}</span><button type="button" class="chg-clear" data-chg-clear title="Clear this list: you've seen these">Clear</button></div><ul class="chg-list">` +
      list.map(([k, e]) => {
        const dir = e.path.includes('/') ? dirname(e.path) : '';
        const where = [many ? e.src.name : '', dir].filter(Boolean).join(' / ');
        const tip = e.gone ? (TAURI ? 'Deleted. Click to see its versions and restore it.' : 'Deleted.') : keyOf(e.src, e.path);
        return `<li><button type="button" class="chg-row${e.gone ? ' gone' : ''}" data-chg="${esc(k)}" title="${esc(tip)}"><span class="chg-name">${esc(basename(e.path))}</span>` +
          `<span class="chg-where">${esc(where ? where + ' · ' : '')}${e.gone ? 'deleted ' : ''}${esc(when(e.at))}</span></button></li>`;
      }).join('') + '</ul>';
  }
  setInterval(() => { if (changed.size && !document.hidden) paintChanged(); }, 60000); // "2 min ago" moves on

  /* ------------------------------------------------------------ follow */
  // With Follow on, Folio shows each file as it's written and scrolls to its first change, so it
  // can sit beside the terminal panes where agents run. It waits until you've stopped reading,
  // typing or editing for a few seconds, and then goes to the file that changed last.
  const FOLLOW_IDLE = 4000;
  let followNext = null, followT = 0, lastInput = 0;
  for (const ev of ['keydown', 'mousedown', 'wheel', 'touchstart']) addEventListener(ev, () => { lastInput = Date.now(); }, { capture: true, passive: true });
  function follow(src, path) {
    if (!settings.follow || !src) return;
    followNext = { src, path };
    clearTimeout(followT); followT = setTimeout(followNow, 600);
  }
  const busy = () => state.dirty || state.view !== 'read' || !$('#cmtBox').hidden || !$('#quickOpen').hidden
    || !$('#history').hidden || !$('#settings').hidden || !!getSelection()?.toString();
  async function followNow() {
    const n = followNext;
    if (!n || !settings.follow) return;
    const idle = Date.now() - lastInput;
    if (idle < FOLLOW_IDLE || busy()) { followT = setTimeout(followNow, Math.max(1000, FOLLOW_IDLE - idle)); return; }
    followNext = null;
    if (n.src.closed) return;
    if (!inFront(n.src, n.path)) {
      if (n.src.kind === 'app') await navigate(n.src.rootId, n.path);
      else if (n.src === source) await openFile(n.path);
    }
    if (!inFront(n.src, n.path) || !hunks.length) return;
    previewScroller().scrollTop = 0; curHunk = -1;
    jumpChange(1);
  }
  function toggleFollow() {
    setSetting('follow', !settings.follow);
    toast(settings.follow ? 'Following: Folio shows each file as it changes' : 'Stopped following');
  }

  $('#changedBox').addEventListener('click', async (e) => {
    if (e.target.closest('[data-chg-clear]')) {
      for (const [k, it] of changed) if (it.gone) putBase(k, null);
      changed.clear(); paintChanged(); return;
    }
    const k = e.target.closest('[data-chg]')?.dataset.chg, it = k && changed.get(k);
    if (!it) return;
    if (it.gone) {
      putBase(k, null);
      if (it.src.kind === 'app') { changed.delete(k); paintChanged(); openHistory(it.path, it.src.rootId); }
      else { changed.delete(k); paintChanged(); toast(`${basename(it.path)} was deleted`); }
      return;
    }
    if (it.src.kind === 'app') await ((e.metaKey || e.ctrlKey) ? openTab(it.src.rootId, it.path) : navigate(it.src.rootId, it.path));
    else if (it.src === source) await openFile(it.path);
  });

  async function syncRoots() {
    const list = await invoke('roots');
    for (const info of list) if (!sources.has(info.id)) sources.set(info.id, await connectApp(info));
    for (const [id, src] of [...sources]) if (!list.some((i) => i.id === id)) { src.closed = true; sources.delete(id); }
  }
  // Stop watching folders no tab uses any more.
  function releaseRoots() {
    let gone = false;
    for (const id of [...sources.keys()]) {
      if (!tabs.some((t) => t.root === id)) { sources.get(id).closed = gone = true; sources.delete(id); invoke('close_root', { root: id }).catch(() => {}); }
    }
    if (gone) paintChanged();
  }

  // Before the tab in front goes to the back: finish saving (or keep its edits in the snapshot).
  async function settleActive() {
    while (inflight) await inflight;
    clearTimeout(saveTimer); clearTimeout(previewTimer);
    if (state.dirty && settings.autosave && writable() && saveState.kind !== 'conflict') await save();
  }
  function snapshot(t) {
    if (!t) return;
    Object.assign(t, {
      root: source?.rootId ?? t.root, path: state.path, text: state.text, saved: state.saved, mtime: state.mtime,
      dirty: state.dirty, format: state.format, view: state.view, scroll: previewScroller().scrollTop,
      editorState: editor && editor.getText() === state.text ? editor.view.state : null,
      editorTop: editor && state.view !== 'read' ? editor.topLine() : null,
    });
  }
  // Put a tab's snapshot in front.
  async function restore(t) {
    ++openSeq;
    activeId = t.id;
    source = sources.get(t.root) || null;
    Object.assign(state, { path: t.path, text: t.text, saved: t.saved, mtime: t.mtime, dirty: t.dirty, format: t.format });
    seenFile(); // it's in front now; its own marks show what changed
    retryDelay = 0;
    hideBanner();
    setSaveState(t.dirty ? 'unsaved' : 'saved');
    document.body.classList.toggle('empty', !t.path);
    if (editor) {
      if (t.editorState && t.editorState.doc.toString() === t.text) editor.view.setState(t.editorState);
      else editor.load(t.text);
      editor.setLineNumbers(!settings.lineNumbers); editor.setLineNumbers(!!settings.lineNumbers);
      resetCursorStatus();
    }
    if (t.view !== state.view) await setView(t.view);
    else await render();
    if (!t.path) { doc.innerHTML = `<div class="error-state"><h2>No Markdown files here yet</h2><p>Use the new-file button in the sidebar, or File ▸ New File.</p></div>`; reviewPass(); }
    requestAnimationFrame(() => {
      previewScroller().scrollTo({ top: t.scroll || 0, behavior: 'instant' });
      if (editor && t.editorTop) editor.scrollToLine(t.editorTop);
    });
    updateTitle(); renderCrumbs(); renderTree(); updateSaveStatus(); updateNewFileButton(); renderTabs();
    if (t.path) { revealInTree(t.path); markActiveInTree(); onFileChanged(t.path); } // catch changes made while it was in the back
  }

  async function activateTab(id) {
    if (id === activeId) return;
    const t = tabs.find((x) => x.id === id);
    if (!t) return;
    await settleActive();
    snapshot(activeTab());
    await restore(t);
  }

  // Open a file in a new tab (or show its tab if it's already open).
  async function openTab(root, path) {
    if (!sources.has(root)) await syncRoots();
    const existing = findTab(root, path);
    if (existing) return activateTab(existing.id);
    const src = sources.get(root);
    if (!src) return;
    if (!path) path = pickDefault(src.files) || null;
    const again = path && findTab(root, path);
    if (again) return activateTab(again.id);
    await settleActive();
    snapshot(activeTab());
    const t = { id: nextTabId++, root, path: null, text: '', saved: '', mtime: 0, dirty: false, format: { bom: false, crlf: false, utf8: true }, view: 'read', scroll: 0 };
    const at = tabs.indexOf(activeTab());
    tabs.splice(at < 0 ? tabs.length : at + 1, 0, t);
    await restore(t);
    if (path) await openFile(path, { force: true });
  }

  // Open a file in the tab in front (sidebar clicks, links), or show its tab if it's open.
  async function navigate(root, path) {
    if (!sources.has(root)) await syncRoots();
    const existing = findTab(root, path);
    if (existing) return activateTab(existing.id);
    const t = activeTab();
    if (!t) return openTab(root, path);
    const src = sources.get(root);
    if (!src) return;
    if (!path) path = pickDefault(src.files) || null;
    if (t.root === root && path) return openFile(path);
    if (!(await leaveCurrentFile())) return;
    t.root = root; t.path = null; source = src;
    state.path = null; state.dirty = false;
    releaseRoots();
    renderTree(); updateNewFileButton(); // the tab has moved to another folder
    if (path) await openFile(path, { force: true });
    else await restore(Object.assign(t, { text: '', saved: '', dirty: false }));
  }

  async function closeTab(id = activeId) {
    const t = tabs.find((x) => x.id === id);
    if (!t) { if (!tabs.length) invoke('close_window'); return; }
    if (id !== activeId && t.dirty) await activateTab(id); // to save it, or ask about its edits
    if (id === activeId && !(await leaveCurrentFile())) return;
    const i = tabs.indexOf(t);
    tabs.splice(i, 1);
    if (id !== activeId) { renderTabs(); reportDocState(); releaseRoots(); return; }
    activeId = null;
    clearTimeout(saveTimer);
    const next = tabs[i] || tabs[i - 1];
    if (next) await restore(next);
    else showNoTabs();
    releaseRoots();
  }

  function showNoTabs() {
    source = null;
    Object.assign(state, { path: null, text: '', saved: '', dirty: false, mtime: 0 });
    hideBanner();
    editor?.load('');
    if (state.view !== 'read') setView('read');
    renderTree(); updateNewFileButton(); renderTabs(); showWelcome(); reportDocState();
  }

  function cycleTab(step) {
    if (tabs.length < 2) return;
    const i = tabs.findIndex((t) => t.id === activeId);
    activateTab(tabs[(i + step + tabs.length) % tabs.length].id);
  }

  // Close every tab before the window closes: save, or ask about unsaved edits.
  async function leaveAllTabs() {
    for (const t of [...tabs]) {
      if (t.id !== activeId && !t.dirty) continue;
      if (t.id !== activeId) await activateTab(t.id);
      if (!(await leaveCurrentFile())) return false;
      if (t.id === activeId) { state.dirty = false; t.dirty = false; }
    }
    return true;
  }

  // The tab bar sits in the top bar once two or more tabs are open.
  function tabLabel(t) {
    const name = t.path ? basename(t.path).replace(MD_RE, '') : (sources.get(t.root)?.name || 'Folio');
    const twin = t.path && tabs.some((o) => o !== t && o.path && basename(o.path) === basename(t.path));
    return { name, where: twin ? sources.get(t.root)?.name || '' : '' };
  }
  function renderTabs() {
    const bar = $('#tabbar');
    if (!bar) return;
    const show = TAURI && tabs.length > 1;
    bar.hidden = !show;
    document.body.classList.toggle('has-tabs', show);
    if (!show) { bar.innerHTML = ''; return; }
    bar.innerHTML = tabs.map((t) => {
      const on = t.id === activeId;
      const dirty = on ? state.dirty : t.dirty;
      const { name, where } = tabLabel(t);
      const src = sources.get(t.root);
      const tip = src ? `${src.info.root}/${t.path || ''}` : name;
      return `<div class="tab${on ? ' on' : ''}${dirty ? ' dirty' : ''}" role="tab" aria-selected="${on}" data-tab="${t.id}" title="${escapeHtml(tip)}">
        <span class="tab-name">${escapeHtml(name)}${where ? ` <span class="tab-where">${escapeHtml(where)}</span>` : ''}</span>
        <button type="button" class="tab-close" data-close="${t.id}" aria-label="Close ${escapeHtml(name)}" title="Close tab (${MOD}W)">${ICON.x}<span class="tab-dot"></span></button>
      </div>`;
    }).join('');
    bar.querySelector('.tab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    paintChanged();
  }
  if ($('#tabbar')) {
    const bar = $('#tabbar');
    let drag = null;
    bar.addEventListener('pointerdown', (e) => {
      const tab = e.target.closest('.tab');
      if (!tab || e.button !== 0 || e.target.closest('.tab-close')) return;
      drag = { id: +tab.dataset.tab, x: e.clientX, moved: false };
      bar.setPointerCapture(e.pointerId);
    });
    bar.addEventListener('pointermove', (e) => {
      if (!drag) return;
      if (!drag.moved && Math.abs(e.clientX - drag.x) < 5) return;
      drag.moved = true;
      // Move the dragged tab to where the pointer is.
      const els = [...bar.querySelectorAll('.tab')];
      const to = els.findIndex((el) => { const r = el.getBoundingClientRect(); return e.clientX < r.left + r.width / 2; });
      const from = tabs.findIndex((t) => t.id === drag.id);
      let dest = to < 0 ? tabs.length - 1 : to > from ? to - 1 : to;
      if (dest !== from) { const [t] = tabs.splice(from, 1); tabs.splice(dest, 0, t); renderTabs(); }
    });
    const end = (e) => {
      if (!drag) return;
      const d = drag; drag = null;
      if (!d.moved) activateTab(d.id);
    };
    bar.addEventListener('pointerup', end);
    bar.addEventListener('pointercancel', () => { drag = null; });
    bar.addEventListener('click', (e) => { const c = e.target.closest('[data-close]'); if (c) { e.stopPropagation(); closeTab(+c.dataset.close); } });
    bar.addEventListener('auxclick', (e) => { const tab = e.target.closest('.tab'); if (tab && e.button === 1) closeTab(+tab.dataset.tab); });
    bar.addEventListener('contextmenu', (e) => {
      const tab = e.target.closest('.tab');
      if (!tab || !TAURI) return;
      const id = +tab.dataset.tab;
      contextMenu(e, [['Close Tab', () => closeTab(id)], ['Close Other Tabs', async () => { for (const t of tabs.filter((x) => x.id !== id)) await closeTab(t.id); }],
        '-', ['Show in Finder', () => { const t = tabs.find((x) => x.id === id); if (t?.path) invoke('reveal', { root: t.root, path: t.path }).catch((err) => toast(err.message)); }]]);
    });
  }

  // Files the app asks this window to open (Finder, the Open dialog, drops, the sidebar).
  let draining = Promise.resolve();
  function drainPending() {
    draining = draining.then(async () => {
      const items = await invoke('take_pending').catch(() => []);
      if (!items.length) return;
      await syncRoots();
      for (const it of items) {
        const path = it.path ?? null;
        if (it.here) await navigate(it.root, path);
        else await openTab(it.root, path);
      }
      releaseRoots(); // a folder that came with a file whose tab was already open
    });
    return draining;
  }

  /* ------------------------------------------------------------ desktop app */
  // Menu items run the same code as the keyboard shortcuts.
  function menuAction(id) {
    const views = { read: 'read', split: 'split', write: 'write' };
    if (views[id]) { if (state.path) setView(views[id]); return; }
    switch (id) {
      case 'settings': toggleSettings(true); break;
      case 'new_file': startNewFile(); break;
      case 'find_file': openQuick(); break;
      case 'version_history': if (state.path) openHistory(state.path); break;
      case 'deleted_files': openDeleted(); break;
      case 'save': save({ manual: true }); break;
      case 'print': printDoc(); break;
      case 'copy_markdown': if (state.text) copyText(state.text).then(() => toast('Markdown copied')); break;
      case 'find': if (state.view !== 'read' && editor) editor.run('find'); break;
      case 'toggle_edit': toggleEditing(); break;
      case 'follow': toggleFollow(); break;
      case 'close_tab': closeTab(); break;
      case 'next_tab': cycleTab(1); break;
      case 'prev_tab': cycleTab(-1); break;
      case 'new_tab': if (source) { quickNewTab = true; openQuick(); } else openFilePicker(); break;
      case 'sidebar': setSetting('sidebar', !settings.sidebar); break;
      case 'bigger': setSetting('size', Math.min(24, settings.size + 1)); break;
      case 'smaller': setSetting('size', Math.max(13, settings.size - 1)); break;
      case 'actual_size': setSetting('size', 17); break;
    }
  }

  async function setUpApp() {
    // Events meant for this window only. (The plain `listen` hears events sent to *any* window,
    // which made one window's "open this file" or menu command run in every window.)
    $('#openBtn').hidden = false;
    $('#sideSwitch').hidden = false;
    updateNewFileButton();
    const me = TAURI.webviewWindow.getCurrentWebviewWindow();
    const listen = (event, handler) => me.listen(event, handler);
    // The title bar is part of the page: let its empty space drag the window.
    for (const el of [$('#topbar'), $('.sidebar-head'), $('.brand'), $('#rootName'), $('.topbar-left'), $('#crumbs')]) el?.setAttribute('data-tauri-drag-region', '');
    // Listen before asking for the folder, so a file opened during startup isn't missed.
    await Promise.all([
      listen('folio:change', (e) => {
        if (source?.rootId === e.payload.root) onFileChanged(e.payload.path);
        noteChange(sources.get(e.payload.root), e.payload.path);
      }),
      listen('folio:tree', async (e) => {
        const src = sources.get(e.payload?.root);
        if (!src) return;
        await src.refresh();
        if (src === source) renderTree();
        syncDirs(src); // a subfolder that came back is listed again
      }),
      listen('folio:pending', () => drainPending()),
      listen('folio:menu', (e) => menuAction(e.payload)),
      TAURI.event.listen('folio:recents', () => loadRecents()), // sent to every window
      listen('folio:ctx', (e) => ctxActions[e.payload]?.()),
      listen('folio:close-requested', async () => { if (await leaveAllTabs()) invoke('close_window'); }),
      // Files dragged onto this window arrive from the app, with their real paths.
      TAURI.webview.getCurrentWebview().onDragDropEvent((e) => {
        const { type, paths } = e.payload;
        if (type === 'enter') $('#dropOverlay').hidden = !paths?.length;
        else if (type === 'leave') $('#dropOverlay').hidden = true;
        else if (type === 'drop') {
          $('#dropOverlay').hidden = true;
          if (paths?.length) invoke('open_paths', { paths });
        }
      }),
    ]);
    // Web links open in the browser, never inside Folio's window.
    document.addEventListener('click', (e) => {
      const a = e.target.closest?.('a[href]');
      if (!a || e.defaultPrevented) return;
      const href = a.getAttribute('href');
      if (!isExternal(href)) return;
      e.preventDefault();
      if (/^(https?:|mailto:)/i.test(href)) invoke('open_url', { url: a.href }).catch((err) => toast(err.message));
      else toast('Folio only opens web and email links');
    });
    loadRecents();
  }

  /* ---------------------------------------------------------------- boot */
  (async function boot() {
    if (narrow()) settings.sidebar = false;
    document.body.classList.add('view-read');
    applySettings();
    if (TAURI) {
      await setUpApp();
      await drainPending();
      if (!tabs.length) { renderTree(); showWelcome(); }
      return;
    }
    source = await connectServer();
    updateNewFileButton();
    if (source) {
      renderTree();
      if (source.files.length <= 1 && !narrow() && !localStorage.getItem(KEY)) setSetting('sidebar', false, false);
      const q = new URLSearchParams(location.search).get('file');
      const start = q || source.info.initial || pickDefault(source.files);
      if (start) {
        await openFile(start, { push: false, hash: location.hash ? decodeURIComponent(location.hash.slice(1)) : null });
        if (!q) history.replaceState({ path: start }, '', '?file=' + encodeURIComponent(start));
      } else {
        doc.innerHTML = `<div class="error-state"><h2>No Markdown files here</h2><p>Folio didn’t find any .md files in ${escapeHtml(source.info.root)}. Use the new-file button in the sidebar to start one.</p></div>`;
        if (!settings.sidebar) setSetting('sidebar', true, false);
      }
    } else {
      document.body.classList.add('no-source'); // nothing to list: the page explains how to start
      showWelcome();
    }
  })();
})();
