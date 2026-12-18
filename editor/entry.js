// Folio editor: a CodeMirror 6 Markdown editor exposed as window.FolioEditor.
// Built into app/vendor/folio-editor.js with `npm run build:editor`.
import { EditorState, EditorSelection, Compartment, Transaction } from '@codemirror/state';
import {
  EditorView, keymap, drawSelection, highlightActiveLine, lineNumbers,
  highlightActiveLineGutter, placeholder, rectangularSelection, dropCursor,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab, undo } from '@codemirror/commands';
import { syntaxHighlighting, HighlightStyle, indentOnInput, bracketMatching } from '@codemirror/language';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { search, searchKeymap, highlightSelectionMatches, openSearchPanel } from '@codemirror/search';
import { tags as t, styleTags, Tag } from '@lezer/highlight';

/* ------------------------------------------------------------ look */
const markTag = Tag.define();        // #, >, -, 1. — the Markdown "punctuation"
const blockCodeTag = Tag.define();   // text inside fenced code blocks

const mdStyles = {
  props: [styleTags({
    'HeaderMark QuoteMark ListMark': markTag,
    'FencedCode/CodeText CodeBlock/CodeText': blockCodeTag,
  })],
};

const highlight = HighlightStyle.define([
  { tag: [t.heading1, t.heading2, t.heading3, t.heading4, t.heading5, t.heading6], fontWeight: '700', color: 'var(--text)' },
  { tag: t.heading1, fontSize: '1.12em' },
  { tag: t.strong, fontWeight: '700', color: 'var(--text)' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through', color: 'var(--muted)' },
  { tag: t.link, color: 'var(--link)' },
  { tag: t.url, color: 'var(--muted)', textDecoration: 'underline', textDecorationColor: 'var(--border-strong)' },
  { tag: t.monospace, color: 'var(--code-inline)' },
  { tag: blockCodeTag, color: 'var(--body)' },
  { tag: t.quote, color: 'var(--muted)', fontStyle: 'italic' },
  { tag: markTag, color: 'var(--accent)' },
  { tag: [t.processingInstruction, t.meta, t.contentSeparator], color: 'var(--faint)' },
  { tag: t.labelName, color: 'var(--muted)' },
  { tag: t.comment, color: 'var(--hl-comment)', fontStyle: 'italic' },
  { tag: [t.angleBracket, t.tagName, t.attributeName], color: 'var(--hl-meta)' },
  { tag: t.attributeValue, color: 'var(--hl-string)' },
]);

const theme = EditorView.theme({
  '&': { height: '100%', backgroundColor: 'transparent', color: 'var(--body)', fontSize: 'var(--editor-size, 14.5px)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--mono)', lineHeight: '1.75', overflow: 'auto' },
  '.cm-content': { padding: '28px 0 40vh', caretColor: 'var(--accent)' },
  '.cm-line': { padding: '0 32px' },
  '.cm-cursor, .cm-dropCursor': { borderLeft: '2px solid var(--accent)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection':
    { backgroundColor: 'var(--accent-soft) !important' },
  '.cm-activeLine': { backgroundColor: 'color-mix(in srgb, var(--surface) 55%, transparent)' },
  '.cm-gutters': { backgroundColor: 'transparent', border: 'none', color: 'var(--faint)', fontFamily: 'var(--mono)' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 4px 0 16px', fontSize: '0.85em' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--muted)' },
  '.cm-placeholder': { color: 'var(--faint)', fontStyle: 'italic' },
  '.cm-selectionMatch': { backgroundColor: 'color-mix(in srgb, var(--accent) 14%, transparent)' },
  '.cm-searchMatch': { backgroundColor: 'color-mix(in srgb, var(--accent) 22%, transparent)', borderRadius: '2px' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'color-mix(in srgb, var(--accent) 45%, transparent)' },
  '.cm-matchingBracket': { backgroundColor: 'var(--accent-soft)', outline: 'none' },
  '.cm-panels': { backgroundColor: 'var(--sidebar)', color: 'var(--body)', fontFamily: 'var(--sans)' },
  '.cm-panels-top': { borderBottom: '1px solid var(--border)' },
  '.cm-panel.cm-search': { padding: '8px 12px', fontSize: '13px' },
  '.cm-panel.cm-search input, .cm-panel.cm-search button': { fontFamily: 'var(--sans)', fontSize: '13px' },
  '.cm-textfield': {
    backgroundColor: 'var(--raised)', color: 'var(--text)', border: '1px solid var(--border-strong)',
    borderRadius: '6px', padding: '4px 8px',
  },
  '.cm-button': {
    backgroundImage: 'none', backgroundColor: 'var(--raised)', color: 'var(--body)',
    border: '1px solid var(--border-strong)', borderRadius: '6px', padding: '3px 10px',
  },
  '.cm-panel.cm-search label': { color: 'var(--muted)' },
  '.cm-panel.cm-search [name=close]': { color: 'var(--muted)', fontSize: '18px', top: '6px', right: '8px' },
});

/* ------------------------------------------------------------ commands */
function selectedLines(state) {
  const seen = new Set(); const lines = [];
  for (const r of state.selection.ranges) {
    const end = r.to > r.from && state.doc.lineAt(r.to).from === r.to ? r.to - 1 : r.to;
    for (let pos = r.from; pos <= end;) {
      const line = state.doc.lineAt(pos);
      if (!seen.has(line.number)) { seen.add(line.number); lines.push(line); }
      pos = line.to + 1;
    }
  }
  return lines;
}

function toggleWrap(view, before, after = before, filler = 'text') {
  const { state } = view;
  const tr = state.changeByRange((range) => {
    const bl = before.length, al = after.length;
    if (state.sliceDoc(range.from - bl, range.from) === before && state.sliceDoc(range.to, range.to + al) === after) {
      return {
        changes: [{ from: range.from - bl, to: range.from }, { from: range.to, to: range.to + al }],
        range: EditorSelection.range(range.from - bl, range.to - bl),
      };
    }
    const text = state.sliceDoc(range.from, range.to);
    if (text.length >= bl + al && text.startsWith(before) && text.endsWith(after)) {
      const inner = text.slice(bl, text.length - al);
      return { changes: { from: range.from, to: range.to, insert: inner }, range: EditorSelection.range(range.from, range.from + inner.length) };
    }
    if (range.empty) {
      return {
        changes: { from: range.from, insert: before + filler + after },
        range: EditorSelection.range(range.from + bl, range.from + bl + filler.length),
      };
    }
    return {
      changes: [{ from: range.from, insert: before }, { from: range.to, insert: after }],
      range: EditorSelection.range(range.from + bl, range.to + bl),
    };
  });
  view.dispatch(state.update(tr, { scrollIntoView: true, userEvent: 'input.format' }));
  view.focus();
  return true;
}

const ANY_PREFIX = /^(?:#{1,6}\s+|>\s?|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)/;

// Toggle a line prefix (quote, list, task) on every selected line.
function toggleLinePrefix(view, kind) {
  const { state } = view;
  let lines = selectedLines(state);
  if (lines.length > 1) lines = lines.filter((l) => l.text.trim());
  if (!lines.length) return true;
  const spec = {
    quote: { re: /^>\s?/, make: () => '> ', strip: false },
    ul: { re: /^[-*+]\s+(?!\[[ xX]\])/, make: () => '- ', strip: true },
    ol: { re: /^\d+[.)]\s+/, make: (n) => `${n}. `, strip: true },
    task: { re: /^[-*+]\s+\[[ xX]\]\s+/, make: () => '- [ ] ', strip: true },
  }[kind];
  const rest = (l) => { const ind = /^\s*/.exec(l.text)[0].length; return { ind, text: l.text.slice(ind) }; };
  const all = lines.every((l) => spec.re.test(rest(l).text));
  const changes = []; let n = 1;
  for (const l of lines) {
    const { ind, text } = rest(l);
    const at = l.from + ind;
    if (all) changes.push({ from: at, to: at + spec.re.exec(text)[0].length });
    else {
      const other = spec.strip ? ANY_PREFIX.exec(text) : null;
      changes.push({ from: at, to: at + (other ? other[0].length : 0), insert: spec.make(n++) });
    }
  }
  view.dispatch({ changes, scrollIntoView: true, userEvent: 'input.format' });
  view.focus();
  return true;
}

const headingLevel = (state) => {
  const m = /^(#{1,6})\s/.exec(state.doc.lineAt(state.selection.main.head).text);
  return m ? m[1].length : 0;
};

// Set the heading level (0 = normal text) on the selected lines.
function setHeading(view, level) {
  const changes = selectedLines(view.state).map((l) => {
    const m = /^#{1,6}[ \t]+/.exec(l.text);
    return { from: l.from, to: l.from + (m ? m[0].length : 0), insert: level ? '#'.repeat(level) + ' ' : '' };
  });
  view.dispatch({ changes, scrollIntoView: true, userEvent: 'input.format' });
  view.focus();
  return true;
}

// Keyboard shortcut: cycle none → # → ## → ### → none
const cycleHeading = (view) => setHeading(view, (headingLevel(view.state) + 1) % 4);

// Insert a block on its own lines, with blank lines around it.
function insertBlock(view, text, selectFrom, selectTo) {
  const { state } = view;
  const r = state.selection.main;
  const line = state.doc.lineAt(r.from);
  let prefix = '';
  if (line.text.trim() && r.from !== line.from) prefix = '\n\n';
  else if (line.text.trim()) prefix = '';
  else if (line.number > 1 && state.doc.line(line.number - 1).text.trim()) prefix = '\n';
  const at = line.text.trim() && r.from !== line.from ? line.to : r.from;
  const after = state.sliceDoc(at, at + 1) === '\n' || at >= state.doc.length ? '\n' : '\n\n';
  const insert = prefix + text + after;
  const base = at + prefix.length;
  view.dispatch({
    changes: { from: at, to: line.text.trim() && r.from !== line.from ? at : r.to, insert },
    selection: EditorSelection.range(base + selectFrom, base + (selectTo ?? selectFrom)),
    scrollIntoView: true, userEvent: 'input.format',
  });
  view.focus();
  return true;
}

function codeBlock(view) {
  const { state } = view;
  const r = state.selection.main;
  if (!r.empty) {
    const from = state.doc.lineAt(r.from).from, to = state.doc.lineAt(r.to).to;
    const body = state.sliceDoc(from, to);
    view.dispatch({
      changes: { from, to, insert: '```\n' + body + '\n```' },
      selection: EditorSelection.cursor(from + 3),
      scrollIntoView: true, userEvent: 'input.format',
    });
    view.focus();
    return true;
  }
  return insertBlock(view, '```\n\n```', 4);
}

const URL_RE = /^(https?:\/\/|mailto:)\S+$/i;
function link(view) {
  const { state } = view;
  const r = state.selection.main;
  const text = state.sliceDoc(r.from, r.to);
  if (URL_RE.test(text)) {
    view.dispatch({ changes: { from: r.from, to: r.to, insert: `[](${text})` }, selection: EditorSelection.cursor(r.from + 1), userEvent: 'input.format' });
  } else if (text) {
    const ins = `[${text}](url)`;
    view.dispatch({ changes: { from: r.from, to: r.to, insert: ins }, selection: EditorSelection.range(r.from + text.length + 3, r.from + text.length + 6), userEvent: 'input.format' });
  } else {
    view.dispatch({ changes: { from: r.from, insert: '[text](url)' }, selection: EditorSelection.range(r.from + 1, r.from + 5), userEvent: 'input.format' });
  }
  view.focus();
  return true;
}

const COMMANDS = {
  bold: (v) => toggleWrap(v, '**'),
  italic: (v) => toggleWrap(v, '_'),
  strike: (v) => toggleWrap(v, '~~'),
  code: (v) => toggleWrap(v, '`', '`', 'code'),
  link,
  heading: cycleHeading,
  quote: (v) => toggleLinePrefix(v, 'quote'),
  ul: (v) => toggleLinePrefix(v, 'ul'),
  ol: (v) => toggleLinePrefix(v, 'ol'),
  task: (v) => toggleLinePrefix(v, 'task'),
  codeblock: codeBlock,
  table: (v) => insertBlock(v, '| Column | Column |\n| ------ | ------ |\n| Cell   | Cell   |', 2, 8),
  hr: (v) => insertBlock(v, '---', 4),
};

const formatKeys = keymap.of([
  { key: 'Mod-b', run: COMMANDS.bold },
  { key: 'Mod-i', run: COMMANDS.italic },
  { key: 'Mod-Shift-x', run: COMMANDS.strike },
  { key: 'Mod-e', run: COMMANDS.code },
  { key: 'Mod-k', run: COMMANDS.link },
  { key: 'Mod-Alt-c', run: COMMANDS.codeblock },
  { key: 'Mod-Shift-8', run: COMMANDS.ul },
  { key: 'Mod-Shift-7', run: COMMANDS.ol },
  { key: 'Mod-Shift-9', run: COMMANDS.task },
  { key: 'Mod-Shift-.', run: COMMANDS.quote },
  { key: 'Mod-Shift-h', run: COMMANDS.heading },
]);

// Typing *, _, `, ~, (, [ or " with text selected wraps the selection instead of replacing it.
const PAIRS = { '*': '*', '_': '_', '`': '`', '~': '~', '(': ')', '[': ']', '"': '"' };
const wrapOnType = EditorView.inputHandler.of((view, from, to, text) => {
  if (from === to || !(text in PAIRS) || view.state.selection.ranges.length > 1) return false;
  const r = view.state.selection.main;
  if (r.from !== from || r.to !== to) return false;
  view.dispatch({
    changes: [{ from, insert: text }, { from: to, insert: PAIRS[text] }],
    selection: EditorSelection.range(from + 1, to + 1),
    userEvent: 'input.type',
  });
  return true;
});

// Pasting a URL over selected text turns the selection into a link.
const pasteLink = EditorView.domEventHandlers({
  paste(e, view) {
    const url = e.clipboardData?.getData('text/plain')?.trim();
    const r = view.state.selection.main;
    if (!url || r.empty || !URL_RE.test(url) || view.state.selection.ranges.length > 1) return false;
    const sel = view.state.sliceDoc(r.from, r.to);
    if (URL_RE.test(sel) || sel.includes('\n')) return false;
    e.preventDefault();
    const ins = `[${sel}](${url})`;
    view.dispatch({ changes: { from: r.from, to: r.to, insert: ins }, selection: EditorSelection.cursor(r.from + ins.length), userEvent: 'input.paste' });
    return true;
  },
});

/* ------------------------------------------------------------ public API */
function create(parent, opts = {}) {
  const gutter = new Compartment();
  const gutterExt = (on) => (on ? [lineNumbers(), highlightActiveLineGutter()] : []);
  let silent = false;
  let showNumbers = !!opts.lineNumbers;

  const extensions = () => [
        gutter.of(gutterExt(showNumbers)),
        history(),
        drawSelection(),
        dropCursor(),
        rectangularSelection(),
        indentOnInput(),
        bracketMatching(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        EditorView.lineWrapping,
        EditorState.allowMultipleSelections.of(true),
        markdown({ base: markdownLanguage, extensions: [mdStyles] }),
        syntaxHighlighting(highlight),
        search({ top: true }),
        placeholder(opts.placeholder || 'Start writing…'),
        wrapOnType,
        pasteLink,
        formatKeys,
        keymap.of([
          { key: 'Mod-s', run: () => { opts.onSave?.(); return true; }, preventDefault: true },
          ...searchKeymap, ...historyKeymap, ...defaultKeymap, indentWithTab,
        ]),
        theme,
        EditorView.contentAttributes.of({ spellcheck: 'true', autocorrect: 'on', autocapitalize: 'sentences', 'aria-label': 'Markdown editor' }),
        EditorView.updateListener.of((u) => {
          if (u.docChanged && !silent) opts.onChange?.(u.state.doc.toString());
          if (u.selectionSet || u.docChanged) {
            const head = u.state.selection.main.head;
            const line = u.state.doc.lineAt(head);
            opts.onCursor?.({ line: line.number, col: head - line.from + 1, selected: u.state.selection.main.to - u.state.selection.main.from });
          }
        }),
  ];

  const view = new EditorView({ parent, state: EditorState.create({ doc: opts.doc || '', extensions: extensions() }) });
  if (opts.onScroll) view.scrollDOM.addEventListener('scroll', opts.onScroll, { passive: true });

  const padTop = () => view.documentPadding.top;
  return {
    view,
    scroller: view.scrollDOM,
    getText: () => view.state.doc.toString(),
    // Replace the whole document. `addToHistory` false keeps undo clean on first load.
    setText(text, { addToHistory = true, notify = false } = {}) {
      const cur = view.state.doc.toString();
      if (cur === text) return;
      // Keep the cursor near where it was: change only the differing middle.
      let start = 0;
      while (start < cur.length && start < text.length && cur[start] === text[start]) start++;
      let endA = cur.length, endB = text.length;
      while (endA > start && endB > start && cur[endA - 1] === text[endB - 1]) { endA--; endB--; }
      silent = !notify;
      view.dispatch({
        changes: { from: start, to: endA, insert: text.slice(start, endB) },
        annotations: addToHistory ? [] : [Transaction.addToHistory.of(false)],
      });
      silent = false;
    },
    // Show a different file: new document, fresh undo history, cursor at the top.
    load(text) {
      view.setState(EditorState.create({ doc: text, extensions: extensions() }));
      view.scrollDOM.scrollTop = 0;
    },
    focus: () => view.focus(),
    undo: () => { undo(view); view.focus(); },
    headingLevel: () => headingLevel(view.state),
    setHeading: (level) => setHeading(view, level),
    run: (name) => (name === 'find' ? openSearchPanel(view) : COMMANDS[name]?.(view)),
    setLineNumbers(on) {
      if (on === showNumbers) return;
      showNumbers = on;
      view.dispatch({ effects: gutter.reconfigure(gutterExt(on)) });
    },
    // Fractional 1-based line number at the top of the viewport.
    topLine() {
      const y = view.scrollDOM.scrollTop - padTop();
      if (y <= 0) return 1;
      const block = view.lineBlockAtHeight(y);
      const line = view.state.doc.lineAt(block.from).number;
      return line + Math.min(1, Math.max(0, (y - block.top) / Math.max(1, block.height)));
    },
    scrollToLine(f) {
      const doc = view.state.doc;
      const n = Math.min(doc.lines, Math.max(1, Math.floor(f)));
      const block = view.lineBlockAt(doc.line(n).from);
      view.scrollDOM.scrollTop = block.top + (f - n) * block.height + padTop();
    },
    atBottom: () => view.scrollDOM.scrollTop + view.scrollDOM.clientHeight >= view.scrollDOM.scrollHeight - 4,
    lineCount: () => view.state.doc.lines,
    destroy: () => view.destroy(),
  };
}

window.FolioEditor = { create };
