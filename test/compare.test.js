'use strict';
// Tests for app/compare.js — what the change marks call new, reworded or removed.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { marked } = require(path.join(__dirname, '..', 'app', 'vendor', 'marked.js'));
const { lcsPairs, blockKey, similarity, pairBlocks, wordOps } = require(path.join(__dirname, '..', 'app', 'compare.js'));

// Blocks of a document the way the page builds them.
const blocks = (md) => marked.lexer(md).filter((t) => t.type !== 'space').map((tok) => ({ tok, key: blockKey(tok) }));

// A readable summary of pairBlocks: one entry per block now ('same', 'new', or 'reworded'),
// and the keys of removed blocks by where they're shown.
function compare(before, after) {
  const A = blocks(before), B = blocks(after);
  const { status, goneAt } = pairBlocks(A, B);
  const now = status.map((s) => (!s ? 'same' : s.old ? 'reworded' : 'new'));
  const gone = Object.fromEntries([...goneAt].map(([j, bs]) => [j, bs.map((b) => b.key)]));
  return { now, gone, A, B, status };
}

// wordOps as text: added words in [brackets], removed ones as {-words-}, applied to the new text.
function words(a, b) {
  let out = b;
  for (const op of wordOps(a, b)) { // from the end, so earlier positions stay valid
    out = op.gone ? out.slice(0, op.at) + `{-${op.gone}-}` + out.slice(op.at) : out.slice(0, op.at) + `[${out.slice(op.at, op.end)}]` + out.slice(op.end);
  }
  return out;
}

test('lcsPairs matches the longest common run, start and end first', () => {
  assert.deepEqual(lcsPairs([], []), []);
  assert.deepEqual(lcsPairs(['a', 'b', 'c'], ['a', 'b', 'c']), [[0, 0], [1, 1], [2, 2]]);
  assert.deepEqual(lcsPairs(['a', 'x', 'c'], ['a', 'y', 'c']), [[0, 0], [2, 2]]);
  assert.deepEqual(lcsPairs(['a', 'b', 'c', 'd'], ['b', 'd']), [[1, 0], [3, 1]]);
  // Past the work cap only the common start and end are matched.
  const a = ['s', ...Array.from({ length: 50 }, (_, i) => 'a' + i), 'e'];
  const b = ['s', ...Array.from({ length: 50 }, (_, i) => 'a' + (i + 1)), 'e'];
  assert.equal(lcsPairs(a, b).length, 51); // a1…a49 in the middle, plus the start and the end
  assert.deepEqual(lcsPairs(a, b, 100), [[0, 0], [51, 51]]);
});

test('an unchanged document has no marks', () => {
  const md = '# Plan\n\nStep one.\n\n- a\n- b\n';
  const r = compare(md, md);
  assert.deepEqual(r.now, ['same', 'same', 'same']);
  assert.deepEqual(r.gone, {});
});

test('a reworded paragraph is paired with the one it was', () => {
  const r = compare('# Plan\n\nRotate the key every 24 hours.\n\nThe end.\n', '# Plan\n\nRotate the key every 12 hours.\n\nThe end.\n');
  assert.deepEqual(r.now, ['same', 'reworded', 'same']);
  assert.equal(r.status[1].old.key, 'Rotate the key every 24 hours.');
  assert.deepEqual(r.gone, {});
});

test('a new paragraph is new, and nothing is removed', () => {
  const r = compare('# Plan\n\nOne.\n\nTwo.\n', '# Plan\n\nOne.\n\nA paragraph the agent added about billing.\n\nTwo.\n');
  assert.deepEqual(r.now, ['same', 'same', 'new', 'same']);
  assert.deepEqual(r.gone, {});
});

test('a removed paragraph is shown where it was, or at the end', () => {
  const mid = compare('# Plan\n\nOne.\n\nDrop this paragraph about caching.\n\nTwo.\n', '# Plan\n\nOne.\n\nTwo.\n');
  assert.deepEqual(mid.now, ['same', 'same', 'same']);
  assert.deepEqual(mid.gone, { 2: ['Drop this paragraph about caching.'] });
  const end = compare('# Plan\n\nOne.\n\nLast words.\n', '# Plan\n\nOne.\n');
  assert.deepEqual(end.gone, { 2: ['Last words.'] });
});

test('a paragraph moved elsewhere reads as removed in one place and new in the other', () => {
  const r = compare(
    'Alpha paragraph here.\n\nBravo paragraph here.\n\nCharlie paragraph here.\n',
    'Bravo paragraph here.\n\nCharlie paragraph here.\n\nAlpha paragraph here.\n',
  );
  assert.deepEqual(r.now, ['same', 'same', 'new']);
  assert.deepEqual(r.gone, { 0: ['Alpha paragraph here.'] });
});

test('a list that gained an item is one reworded block', () => {
  const r = compare('# Steps\n\n- Template\n- Emails\n', '# Steps\n\n- Template\n- Invoices\n- Emails\n');
  assert.deepEqual(r.now, ['same', 'reworded']);
  assert.equal(words('Template\nEmails', 'Template\nInvoices\nEmails'), 'Template\n[Invoices]\nEmails');
});

test('a heading that grew is the same heading reworded, not a new one', () => {
  const r = compare('## Risks\n\nText.\n', '## Risks and open questions\n\nText.\n');
  assert.deepEqual(r.now, ['reworded', 'same']);
});

test('a block that was replaced by something unrelated is new, with the old one removed', () => {
  const r = compare('# Plan\n\nUse Redis for sessions.\n', '# Plan\n\nShip signed cookies on Monday instead.\n');
  assert.deepEqual(r.now, ['same', 'new']);
  assert.deepEqual(r.gone, { 1: ['Use Redis for sessions.'] });
});

test('a big rewrite marks every block that changed and keeps the ones that did not', () => {
  const before = Array.from({ length: 30 }, (_, i) => `Paragraph ${i} says something about topic ${i}.`).join('\n\n');
  const after = Array.from({ length: 30 }, (_, i) => (i % 3 ? `Paragraph ${i} says something about topic ${i}.` : `Completely different text number ${i * 7}.`)).join('\n\n');
  const r = compare(before, after);
  assert.equal(r.now.filter((s) => s === 'same').length, 20);
  assert.equal(r.now.filter((s) => s !== 'same').length, 10);
  assert.equal(Object.values(r.gone).flat().length + r.now.filter((s) => s === 'reworded').length, 10);
});

test('similarity is 1 for the same words and 0 for none shared', () => {
  const [a] = blocks('Rotate the session key daily.');
  const [b] = blocks('Rotate the session key daily.');
  const [c] = blocks('Nothing in common here.');
  assert.equal(similarity(a, b), 1);
  assert.equal(similarity(a, c), 0);
});

test('wordOps marks a changed number as removed in front of the new one', () => {
  assert.equal(words('every 24 hours', 'every 12 hours'), 'every {-24-}[12] hours');
});

test('wordOps marks added and removed words at the start and end', () => {
  assert.equal(words('the key', 'rotate the key'), '[rotate] the key');
  assert.equal(words('rotate the key daily', 'rotate the key'), 'rotate the key{-daily-}');
  assert.equal(words('old start of it', 'start of it'), '{-old-}start of it');
});

test('wordOps keeps a full stop with its sentence', () => {
  assert.equal(words('One.', 'One. Two.'), 'One. [Two.]');
  assert.equal(words('One. Two.', 'One.'), 'One.{-Two.-}');
});

test('wordOps finds nothing in the same text', () => {
  assert.deepEqual(wordOps('Same words here.', 'Same words here.'), []);
});
