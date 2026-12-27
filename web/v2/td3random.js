// Randomizer for the editor: rolls a new pattern or mutates the one that is there. No DOM.
// Every property has a switch and a chance; switched off = that property stays as it is.
(function (root) {
  const KEYS = ['notes', 'rests', 'ties', 'slides', 'accents'];
  // mode 'mutate': only `strength` % of the steps are touched, notes move from where they are.
  // mode 'new': every step is rolled, notes lie around the centre (the root), the others are the root.
  const DEFAULTS = { mode: 'mutate', strength: 30, range: 7,
    notes: 80, rests: 20, ties: 10, slides: 20, accents: 25,
    on: { notes: true, rests: true, ties: true, slides: true, accents: true } };
  const P = (name, o) => ({ name, o: clean(o) });
  const num = (v, lo, hi, d) => typeof v === 'number' && isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d;
  function clean(o) {              // stored settings may be old or broken
    o = o && typeof o === 'object' ? o : {};
    const r = { mode: o.mode === 'new' ? 'new' : 'mutate', strength: num(o.strength, 1, 100, DEFAULTS.strength), range: num(o.range, 1, 24, DEFAULTS.range), on: {} };
    for (const k of KEYS) { r[k] = num(o[k], 0, 100, DEFAULTS[k]); r.on[k] = !(o.on && o.on[k] === false); }
    return r;
  }
  const PRESETS = [
    P('Light touch', { mode: 'mutate', strength: 15, range: 5, notes: 80, rests: 15, ties: 5, slides: 20, accents: 25 }),
    P('New notes, same groove', { mode: 'mutate', strength: 100, range: 7, notes: 80, on: { rests: false, ties: false, slides: false, accents: false } }),
    P('Acid', { mode: 'new', range: 12, notes: 60, rests: 15, ties: 5, slides: 35, accents: 35 }),
    P('Sparse', { mode: 'new', range: 7, notes: 50, rests: 55, ties: 10, slides: 10, accents: 25 }),
    P('Long notes', { mode: 'new', range: 7, notes: 70, rests: 15, ties: 50, slides: 30, accents: 15 }),
    P('Wild', { mode: 'new', range: 24, notes: 100, rests: 20, ties: 10, slides: 40, accents: 45 }),
  ];

  // p: pattern (not changed) · opts: see DEFAULTS · env: { ks: steps to roll (all when missing), root 0-11,
  // steps: scale in semitones or null, lo, hi: note limits, rnd: random source }. The caller normalizes.
  function roll(p, opts, env) {
    const o = clean(opts), q = JSON.parse(JSON.stringify(p)), L = q.length, st = q.steps;
    const rnd = env.rnd || Math.random, hit = pc => rnd() * 100 < pc;
    const fits = n => !env.steps || env.steps.includes((((n - env.root) % 12) + 12) % 12);
    const centre = 36 + (env.root || 0);
    const near = (from) => {        // another note within the range
      const c = [];
      for (let n = Math.max(env.lo, from - o.range); n <= Math.min(env.hi, from + o.range); n++) if (n !== from && fits(n)) c.push(n);
      return c.length ? c[Math.floor(rnd() * c.length)] : onScale(from);
    };
    // a note that keeps its place still has to be in the scale
    const onScale = n => { for (let d = 0; d < 12; d++) for (const x of [n - d, n + d]) if (x >= env.lo && x <= env.hi && fits(x)) return x; return n; };
    const ks = (env.ks || [...Array(L).keys()]).filter(k => k < L).sort((a, b) => a - b);
    const touched = new Set(ks.filter(() => o.mode === 'new' || hit(o.strength)));
    let last = null;                // the note before, for a rest that becomes a note
    for (let i = L - 1; i >= 0 && last == null; i--) if (st[i].mode === 'note') last = st[i].note;
    for (let i = 0; i < L; i++) {
      const s = st[i];
      if (touched.has(i)) {
        const was = s.mode;
        let to = 'note';
        if (was === 'rest' && !o.on.rests) to = 'rest';
        else if (was === 'tie' && !o.on.ties) to = 'tie';
        else if (o.on.rests && hit(o.rests)) to = 'rest';
        else if (o.on.ties && i > 0 && st[i - 1].mode !== 'rest' && hit(o.ties)) to = 'tie';
        s.mode = to;
        if (to === 'rest') { s.note = null; s.accent = s.slide = false; }
        else if (to === 'note') {
          const from = was === 'rest' || s.note == null ? (last == null ? centre : last) : s.note;
          s.note = !o.on.notes ? from : o.mode === 'new' ? (hit(o.notes) ? near(centre) : centre) : hit(o.notes) ? near(from) : onScale(from);
          if (o.on.accents) s.accent = hit(o.accents);
        }
      }
      if (s.mode === 'note') last = s.note;
    }
    // slides at the end, when all notes are known: only into a following note of another pitch
    let held = null;
    const pitch = st.slice(0, L).map(s => { if (s.mode === 'note') held = s.note; else if (s.mode === 'rest') held = null; return held; });
    for (let i = 0; i < L; i++) {
      const s = st[i], j = (i + 1) % L, n = st[j];
      if (!touched.has(i) && !touched.has(j)) continue;
      const can = L > 1 && s.mode !== 'rest' && n.mode === 'note' && n.note !== pitch[i];
      if (!can) s.slide = false;
      else if (o.on.slides && touched.has(i)) s.slide = hit(o.slides);
    }
    return q;
  }
  root.TD3RANDOM = { KEYS, DEFAULTS, PRESETS, clean, roll };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.TD3RANDOM;
})(typeof window !== 'undefined' ? window : globalThis);
