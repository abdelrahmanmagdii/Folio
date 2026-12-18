// The comparison behind the change marks: which blocks of a document are new, reworded or gone
// since the version you read, and which words of a reworded block changed. It has no page and no
// DOM, so `node --test` checks it (test/compare.test.js); app.js draws the marks from its answers.
(function (root) {
  'use strict';

  // The pairs [i, j] of a longest common subsequence of a and b. Past `cap` cells of work it only
  // matches the common start and end, which reads as "everything in between changed".
  function lcsPairs(a, b, cap = 2.5e6) {
    const n = a.length, m = b.length;
    let s = 0, e = 0;
    while (s < n && s < m && a[s] === b[s]) s++;
    while (e < n - s && e < m - s && a[n - 1 - e] === b[m - 1 - e]) e++;
    const pairs = [];
    for (let i = 0; i < s; i++) pairs.push([i, i]);
    const N = n - s - e, M = m - s - e;
    if (N && M && N * M <= cap) {
      const w = M + 1, t = new Uint16Array((N + 1) * w);
      for (let i = N - 1; i >= 0; i--) {
        for (let j = M - 1; j >= 0; j--) {
          t[i * w + j] = a[s + i] === b[s + j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
        }
      }
      for (let i = 0, j = 0; i < N && j < M;) {
        if (a[s + i] === b[s + j]) { pairs.push([s + i, s + j]); i++; j++; }
        else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) i++;
        else j++;
      }
    }
    for (let k = e; k > 0; k--) pairs.push([n - k, m - k]);
    return pairs;
  }

  // A block as the change marks compare it: its source without the blank lines after it.
  const blockKey = (tok) => tok.raw.replace(/\s+$/, '');

  const wordsOf = (b) => (b.words ||= b.key.match(/[\p{L}\p{N}_]+/gu) || []);
  // How much of two blocks' wording is shared, 0 to 1. Blocks are { tok: { type }, key }.
  function similarity(a, b) {
    const x = wordsOf(a), y = wordsOf(b);
    if (!x.length || !y.length) return x.length === y.length && a.tok.type === b.tok.type ? 1 : 0;
    const shared = lcsPairs(x, y, 4e5).length, small = Math.min(x.length, y.length);
    // A short block that grew (or a long one cut down) still counts as the same block, if it's the same kind.
    if (a.tok.type === b.tok.type && small >= (a.tok.type === 'heading' ? 1 : 2) && shared >= small * 0.8) return 1;
    return (2 * shared) / (x.length + y.length);
  }

  // The old blocks A against the blocks now, B. Returns
  //   status: per block now, null (as it was) or { old } (new when old is null, else reworded from old)
  //   goneAt: block index now -> the old blocks removed just before it (index B.length: at the end)
  function pairBlocks(A, B) {
    const status = new Array(B.length).fill(null);
    const goneAt = new Map();
    const gone = (j, b) => { if (!goneAt.has(j)) goneAt.set(j, []); goneAt.get(j).push(b); };
    let ai = 0, bi = 0;
    for (const [pa, pb] of [...lcsPairs(A.map((x) => x.key), B.map((x) => x.key)), [A.length, B.length]]) {
      // Between two unchanged blocks: pair each new block with the old one it most resembles.
      let next = ai, after = bi; // `after`: where old blocks left over in this stretch belong
      for (let j = bi; j < pb; j++) {
        let best = -1, score = 0.4;
        for (let i = next; i < pa && i < next + 8; i++) {
          const s = similarity(A[i], B[j]);
          if (s > score) { score = s; best = i; }
        }
        if (best < 0) { status[j] = { old: null }; continue; }
        for (let i = next; i < best; i++) gone(j, A[i]);
        status[j] = { old: A[best] };
        next = best + 1; after = j + 1;
      }
      for (let i = next; i < pa; i++) gone(after, A[i]);
      ai = pa + 1; bi = pb + 1;
    }
    return { status, goneAt };
  }

  // The words of a reworded block: the text it had and the text it has (as a reader sees them).
  // Returns, from the end of the text backwards,
  //   { at, end }               words added: b.slice(at, end)
  //   { at, before, gone }      words removed, to be marked at position `at` of b (in front of the
  //                             character there when `before`, else after the one ahead of it)
  function wordOps(a, b) {
    const toks = (s) => Array.from(s.matchAll(/[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu), (m) => ({ t: m[0], s: m.index, e: m.index + m[0].length }));
    const ta = toks(a), tb = toks(b);
    const ops = [], punct = (t) => !/[\p{L}\p{N}_]/u.test(t.t);
    let i = 0, j = 0;
    for (let [pi, pj] of [...lcsPairs(ta.map((t) => t.t), tb.map((t) => t.t)), [ta.length, tb.length]]) {
      // "A. B." against "A." can be read as adding ". B" or "B.": take the one that keeps the full stop with its sentence.
      let ni = pi + 1, nj = pj + 1; // where the next stretch starts
      if (pi === i && pj > j && pj < tb.length && punct(tb[j]) && tb[j].t === tb[pj].t) { j++; pj++; nj = pj; }
      else if (pj === j && pi > i && pi < ta.length && punct(ta[i]) && ta[i].t === ta[pi].t) { i++; pi++; j++; pj++; ni = pi; nj = pj; }
      const added = pj > j;
      if (added) ops.push({ at: tb[j].s, end: tb[pj - 1].e });
      if (pi > i) {
        // Removed words are marked in front of what replaced them, or right after the word before them.
        const at = added ? tb[j].s : j > 0 ? tb[j - 1].e : pj < tb.length ? tb[pj].s : 0;
        ops.push({ at, before: added || j === 0, gone: a.slice(ta[i].s, ta[pi - 1].e).replace(/\s+/g, ' ') });
      }
      i = ni; j = nj;
    }
    // From the end; an addition before the removal mark that goes in front of it.
    return ops.sort((x, y) => y.at - x.at || (x.gone ? 1 : 0) - (y.gone ? 1 : 0));
  }

  const api = { lcsPairs, blockKey, similarity, pairBlocks, wordOps };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FolioCompare = api;
})(this);
