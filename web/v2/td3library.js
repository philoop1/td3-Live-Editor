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
  // ---------- files of the TB-303 emulator ro-mono-303 (Lemus): its whole state, with the 303's pattern memory ----------
  // A JUCE ValueTree "LEMUS" { version, savedBy, machine: "tb303", state }; state = "VC2!", length, XML; its attribute
  // `machine` = base64 of 01 "303", the 3072 nibbles of the pattern RAM (one per byte) and, in its own files, the CPU.
  // Without the CPU the emulator switches the 303 on afresh, with this memory.
  // Pattern i: 16 nibbles at 0x400 + 16 * (group * 32 + side * 16 + number): 0-12 = C to C', F = rest, E = end, D in
  // step 16 = triplets; 0x80 further the flags: 1 = octave down, 2 = up, 4 = accent, 8 = slide. Held = same note, slide before.
  const RAM = 3072, MAGIC = [1, 0x33, 0x30, 0x33], ramAt = i => 0x400 + (i >> 4) * 0x200 + (i >> 3 & 1) * 0x100 + (i & 7) * 16;
  const text = b => { let s = ''; for (const v of b) s += String.fromCharCode(v); return s; };
  const bytes = s => Array.from(s, c => c.charCodeAt(0) & 255);
  const le = v => [v & 255, v >> 8 & 255, v >> 16 & 255, v >>> 24];
  const isLemus = buf => buf.length > 6 && text(buf.slice(0, 6)) === 'LEMUS\0';
  // { patterns: 64, empty: no note in any of them, base: its XML without the memory = the knobs }; throws when it is none
  function readLemus(buf) {
    const all = text(buf), xml = (/<\?xml[^]*<\/TB303>|<\?xml[^]*<TB303[^>]*\/>/.exec(all) || [])[0], m = xml && / machine="([^"]*)"/.exec(xml);
    let ram = null;
    try { ram = m && bytes(atob(m[1])); } catch (e) { /* damaged */ }
    if (!isLemus(buf) || !ram || ram.length < 4 + RAM || !MAGIC.every((v, i) => ram[i] === v)) throw new Error('This emulator file has no TB-303 pattern memory.');
    ram = ram.slice(4, 4 + RAM);
    const patterns = Array.from({ length: N }, (_, i) => {
      const a = ramAt(i), triplet = ram[a + 15] === 13, max = triplet ? 15 : 16;
      let n = 0; while (n < max && ram[a + n] !== 14) n++;
      const length = Math.max(1, n), on = k => k < n && ram[a + k] <= 12, fl = k => ram[a + 0x80 + k];
      const note = k => 36 + ram[a + k] + (fl(k) & 1 ? -12 : fl(k) & 2 ? 12 : 0);
      const held = k => k > 0 && on(k) && on(k - 1) && !!(fl(k - 1) & 8) && note(k) === note(k - 1) && (fl(k) & 4) === (fl(k - 1) & 4);
      return { length, triplet, steps: Array.from({ length: 16 }, (_, k) => on(k)
        ? { mode: held(k) ? 'tie' : 'note', note: note(k), accent: !!(fl(k) & 4), slide: !!(fl(k) & 8) && !held(k + 1) }
        : { mode: 'rest', note: null, accent: false, slide: false }) };
    });
    return { patterns, empty: patterns.every(p => p.steps.every(s => s.mode === 'rest')), base: xml.replace(m[0], '') };
  }
  const KNOBS = '<?xml version="1.0" encoding="UTF-8"?> <TB303 model="4"></TB303>';     // the emulator's own settings for the rest
  // the 303 comes up in Pattern Play, group I: pattern A1 is the first one heard
  const toPlay = xml => xml.replace(/(<PARAM id="(mode|track)" value=")[^"]*/g, (m, a, id) => a + (id === 'mode' ? '2.0' : '0.0'));
  // patterns: up to 64, null = empty. Returns { bytes, cut: places whose 16th triplet step has no room on a 303 }
  function writeLemus(patterns, base) {
    const ram = new Array(RAM).fill(0), cut = [];
    for (let i = 0; i < N; i++) {
      const a = ramAt(i), p = patterns[i];
      for (let k = 0; k < 16; k++) ram[a + k] = 15;
      if (!p) continue;
      const max = p.triplet ? 15 : 16, n = Math.min(p.length, max);
      if (p.length > max) cut.push(i);
      let key = null;                                          // [nibble, flags] of the note that sounds
      for (let k = 0; k < n; k++) {
        const s = p.steps[k], next = k + 1 < n && p.steps[k + 1].mode === 'tie';
        if (s.mode === 'rest') { key = null; continue; }
        if (s.mode === 'tie' && !key && s.note == null) continue;
        if (s.mode === 'note' || !key) {
          const v = Math.max(0, Math.min(36, s.note - 24)), o = v < 12 ? 0 : v < 24 ? 1 : 2;
          key = [v - o * 12, [1, 0, 2][o] | (s.accent ? 4 : 0)];
        }
        ram[a + k] = key[0]; ram[a + 0x80 + k] = key[1] | (next || s.slide ? 8 : 0);
      }
      if (n < max) ram[a + n] = 14;
      if (p.triplet) ram[a + 15] = 13;
    }
    const xml = bytes(toPlay(base || KNOBS).replace(/<TB303/, '<TB303 machine="' + btoa(text([...MAGIC, ...ram])) + '"'));
    const num = v => { const o = []; for (; v > 0; v = Math.floor(v / 256)) o.push(v & 255); return [o.length, ...o]; };   // JUCE "compressed int"
    const prop = (name, type, data) => [...bytes(name), 0, ...num(data.length + 1), type, ...data];
    return { cut, bytes: Uint8Array.from([...bytes('LEMUS'), 0, ...num(4), ...prop('version', 1, le(1)), ...prop('savedBy', 5, [...bytes('0.5.2'), 0]),
      ...prop('machine', 5, [...bytes('tb303'), 0]), ...prop('state', 8, [...bytes('VC2!'), ...le(xml.length), ...xml, 0]), 0]) };
  }
  root.TD3LIB = { N, Library, partOf, same, at, hx, un, isLemus, readLemus, writeLemus };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.TD3LIB;
})(typeof window !== 'undefined' ? window : globalThis);
