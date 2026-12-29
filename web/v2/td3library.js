// Librarian: two sets of 64 patterns side by side. Everything happens on copies here; the page writes
// to the TD-3 only when asked. Slot i = group * 16 + pattern (0-7 side A, 8-15 side B). No DOM.
(function (root) {
  const N = 64, HISTORY = 50;
  const hx = d => d ? Array.from(d, b => b.toString(16).padStart(2, '0')).join('') : null;
  const un = h => h ? h.match(/../g).map(x => parseInt(x, 16)) : null;
  // the pattern itself: everything between the slot number and F7
  const same = (a, b) => a === b || !!(a && b && a.length === b.length && a.every((v, i) => i === 8 || i === 9 || v === b[i]));
  // what a marking is: one pattern, a whole side (8), a whole bank (16); null = something else
  const partOf = idx => {
    const o = [...idx].sort((a, b) => a - b), n = o.length, kind = { 1: 'pattern', 8: 'side', 16: 'bank' }[n];
    return kind && o[0] % n === 0 && o[n - 1] - o[0] === n - 1 ? { kind, at: o[0], n } : null;
  };
  let loads = 0;
  const blank = () => ({ id: ++loads, name: '', src: '', slots: new Array(N).fill(null), base: new Array(N).fill(null) });
  // the same pattern for another slot
  const at = (d, i) => { if (!d) return null; const o = d.slice(); o[8] = i >> 4; o[9] = i & 15; return o; };

  // empty(i, old): dump of an empty pattern for slot i (what a moved pattern leaves behind)
  function Library(empty) {
    let sets = [blank(), blank()];
    const undo = [], redo = [];
    const snap = () => sets.map(s => ({ id: s.id, name: s.name, src: s.src, slots: s.slots.slice(), base: s.base.slice() }));
    const keep = () => { undo.push(snap()); if (undo.length > HISTORY) undo.shift(); redo.length = 0; };
    return {
      get sets() { return sets; },
      canUndo: () => undo.length > 0, canRedo: () => redo.length > 0,
      undo() { if (!undo.length) return false; redo.push(snap()); sets = undo.pop(); return true; },
      redo() { if (!redo.length) return false; undo.push(snap()); sets = redo.pop(); return true; },
      // src: 'td3' = read from the TD-3 (its changes are what has to be written), 'file' or 'saved'
      load(s, name, src, dumps) {
        keep();
        const t = blank(); t.name = name; t.src = src;
        for (const d of dumps) if (d[8] < 4 && d[9] < 16) t.slots[d[8] * 16 + d[9]] = Array.from(d);
        t.base = t.slots.slice(); sets[s] = t;
      },
      // dumps (null = leave that place alone) into the places from `to` on; one step in undo
      put(s, to, dumps) {
        if (to < 0 || to + dumps.length > N || !dumps.some(Boolean)) return 0;
        keep(); let n = 0;
        dumps.forEach((d, k) => { if (d) { sets[s].slots[to + k] = at(Array.from(d), to + k); n++; } });
        return n;
      },
      // dumps one after another into the first free places (nothing there, or isFree(dump) = an empty pattern);
      // returns the places, null = not enough room and nothing done. A set without a name gets `name`.
      add(s, dumps, isFree, name) {
        const S = sets[s].slots, to = [];
        for (let i = 0; i < N && to.length < dumps.length; i++) if (!S[i] || isFree && isFree(S[i])) to.push(i);
        if (!dumps.length || to.length < dumps.length) return null;
        const all = new Array(N).fill(null); to.forEach((i, k) => { all[i] = dumps[k]; });
        const fresh = !S.some(Boolean);
        this.put(s, 0, all); if (fresh) { sets[s].name = name || ''; sets[s].src = ''; }
        return to;
      },
      // where the patterns idx of a drag land, grabbed at `from` and dropped at `to`; null = does not fit
      targets(idx, from, to) { const o = idx.map(i => i + to - from); return o.every(i => i >= 0 && i < N) ? o : null; },
      // kind: copy, swap, move. Returns the number of patterns, 0 = nothing done
      apply(kind, a, idx, b, dst) {
        const from = sets[a].slots.slice(), old = sets[b].slots.slice();
        const pairs = idx.map((i, k) => [i, dst[k]]).filter(([i, j]) => from[i] && !(a === b && i === j));
        if (!pairs.length) return 0;
        // a swap needs two separate places
        if (kind === 'swap' && a === b && pairs.some(([i]) => pairs.some(([, j]) => i === j))) return 0;
        keep();
        const A = sets[a].slots, B = sets[b].slots;
        if (kind === 'move') for (const [i] of pairs) A[i] = empty(i, from[i]);
        for (const [i, j] of pairs) B[j] = at(from[i], j);
        if (kind === 'swap') for (const [i, j] of pairs) A[i] = at(old[j], i);
        return pairs.length;
      },
      changed: (s, i) => !same(sets[s].slots[i], sets[s].base[i]),
      changes(s) { const o = []; for (let i = 0; i < N; i++) if (this.changed(s, i)) o.push(i); return o; },
      filled(s) { const o = []; for (let i = 0; i < N; i++) if (sets[s].slots[i]) o.push(i); return o; },
      // these slots are on the TD-3 now: also for the older states of this set, so undo shows what differs again
      written(s, idx) {
        const { id, slots } = sets[s];
        for (const st of [sets, ...undo, ...redo]) for (const t of st) if (t.id === id) for (const i of idx) t.base[i] = slots[i];
      },
      pack: () => sets.map(s => ({ name: s.name, src: s.src, slots: s.slots.map(hx), base: s.base.map((d, i) => d === s.slots[i] ? 1 : hx(d)) })),
      unpack(p) {
        if (!Array.isArray(p) || p.length !== 2 || !p.every(s => s && s.slots && s.slots.length === N && s.base && s.base.length === N)) return false;
        sets = p.map(s => { const slots = s.slots.map(un); return { id: ++loads, name: s.name, src: s.src, slots, base: s.base.map((h, i) => h === 1 ? slots[i] : un(h)) }; });
        return true;
      },
    };
  }
  root.TD3LIB = { N, Library, partOf, same, at, hx, un };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.TD3LIB;
})(typeof window !== 'undefined' ? window : globalThis);
