// Randomizer and mutator for the editor. No DOM.
//  roll()   rolls the steps anew; every property has a chance in %.
//  mutate() changes only a few steps, one small thing each, so that a pattern morphs with every call;
//           the same numbers are weights there: what changes more often than what.
// A property that is switched off stays as it is; range off = any note, back off = never back,
// root: how likely a new note is the root (any octave within the range), more likely on the 1 and on the beats;
// repeat off = no pitch is repeated on purpose, change off = mutate() leaves the pattern alone.
(function (root) {
  const KEYS = ['notes', 'rests', 'ties', 'slides', 'accents'];
  const SWITCHES = ['change', 'back', 'root', 'range', 'repeat', ...KEYS];     // what has an on / off of its own
  // change: so many steps of every bar change with one mutate(), 0 (none) to 16; of every pattern when several play in a row
  const DEFAULTS = {
    new: { change: 2, back: 0, root: 20, range: 7, repeat: 0, notes: 100, rests: 20, ties: 10, slides: 20, accents: 25 },
    mutate: { change: 2, back: 0, root: 20, range: 5, repeat: 0, notes: 50, rests: 20, ties: 10, slides: 20, accents: 20 },
  };
  const num = (v, lo, hi, d) => typeof v === 'number' && isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d;
  function clean(o, mode) {        // stored settings may be old or broken
    o = o && typeof o === 'object' ? o : {};
    const m = (mode || o.mode) === 'mutate' ? 'mutate' : 'new', D = DEFAULTS[m];
    // older settings of the randomizer have no root: what `notes` left out was the root
    if (m === 'new' && o.root === undefined && o.notes !== undefined) o = Object.assign({}, o, { root: 100 - num(o.notes, 0, 100, 100), notes: 100 });
    // older settings have % there: no unit
    const change = o.unit === 'steps' ? num(o.change, 0, 16, D.change) : typeof o.change === 'number' && isFinite(o.change) ? Math.max(1, Math.round(num(o.change, 1, 100, 10) * .16)) : D.change;
    const r = { mode: m, unit: 'steps', change, back: num(o.back, 0, 100, D.back), root: num(o.root, 0, 100, D.root), range: num(o.range, 1, 24, D.range), repeat: num(o.repeat, 0, 100, D.repeat), on: {} };
    for (const k of KEYS) r[k] = num(o[k], 0, 100, D[k]);
    for (const k of SWITCHES) r.on[k] = !(o.on && o.on[k] === false);
    return r;
  }
  const only = (...ks) => Object.fromEntries(KEYS.map(k => [k, ks.includes(k)]));
  const P = (name, o) => ({ name, o: clean(o) });
  const PRESETS = [
    P('New notes, same groove', { mode: 'new', range: 7, root: 20, notes: 100, on: only('notes') }),
    P('Acid', { mode: 'new', range: 12, root: 40, notes: 100, rests: 15, ties: 5, slides: 35, accents: 35 }),
    P('Sparse', { mode: 'new', range: 7, root: 50, notes: 100, rests: 55, ties: 10, slides: 10, accents: 25 }),
    P('Long notes', { mode: 'new', range: 7, root: 30, notes: 100, rests: 15, ties: 50, slides: 30, accents: 15 }),
    P('Wild', { mode: 'new', range: 24, root: 5, notes: 100, rests: 20, ties: 10, slides: 40, accents: 45 }),
    P('Slow drift', { mode: 'mutate', unit: 'steps', change: 1, range: 3, notes: 50, rests: 15, ties: 10, slides: 20, accents: 20 }),
    P('Melody only', { mode: 'mutate', unit: 'steps', change: 2, range: 5, notes: 100, on: only('notes') }),
    P('Groove only', { mode: 'mutate', unit: 'steps', change: 2, rests: 40, ties: 25, slides: 40, accents: 50, on: only('rests', 'ties', 'slides', 'accents') }),
    P('Stay close', { mode: 'mutate', unit: 'steps', change: 2, back: 50, range: 5, notes: 50, rests: 20, ties: 10, slides: 20, accents: 20 }),
    P('Fast', { mode: 'mutate', unit: 'steps', change: 6, range: 12, notes: 50, rests: 25, ties: 15, slides: 30, accents: 30 }),
  ];

  // env: { ks: steps that may change (all when missing), root 0-11, steps: scale in semitones or null,
  // lo, hi: note limits, beat: steps per quarter (4, triplets 3), part: steps of one pattern when several are in a row (a bar when missing), rnd: random source }
  function tools(o, env) {
    const rnd = env.rnd || Math.random;
    const fits = n => !env.steps || env.steps.includes((((n - env.root) % 12) + 12) % 12);
    const onScale = n => { for (let d = 0; d < 12; d++) for (const x of [n - d, n + d]) if (x >= env.lo && x <= env.hi && fits(x)) return x; return n; };
    const pick = a => a[Math.floor(rnd() * a.length)];
    const within = (from, self) => { // the notes of the scale within the range
      const c = [], far = o.on.range ? o.range : 127;
      for (let n = Math.max(env.lo, from - far); n <= Math.min(env.hi, from + far); n++) if ((self || n !== from) && fits(n)) c.push(n);
      return c;
    };
    const near = (from, self) => { const c = within(from, self); return c.length ? pick(c) : onScale(from); };
    const isRoot = n => (((n - (env.root || 0)) % 12) + 12) % 12 === 0, hasRoot = fits(env.root || 0);
    // a root within the range; when none is in reach, as far towards the nearest one as the range allows
    const toRoot = from => {
      const c = within(from, true), r = c.filter(isRoot);
      if (r.length) return pick(r);
      const roots = []; for (let n = env.lo; n <= env.hi; n++) if (isRoot(n)) roots.push(n);
      const d = n => Math.min(...roots.map(x => Math.abs(x - n)));
      return c.length && roots.length ? c.reduce((a, b) => d(b) < d(a) ? b : a) : onScale(from);
    };
    // the mean over a bar is about o.root; 0 and 100 are exact
    const rootOn = k => o.on.root && o.root > 0 && hasRoot && rnd() < 1 - Math.pow(1 - o.root / 100, k % (4 * (env.beat || 4)) === 0 ? 2 : k % (env.beat || 4) ? .85 : 1.4);
    const hit = pc => rnd() * 100 < pc;
    return { rnd, pick, near, onScale, hit, isRoot, toRoot, rootOn, again: () => o.on.repeat && o.repeat > 0 && hit(o.repeat) };   // again: take the pitch of the note before
  }
  // p.lock: the notes (where they start) that stay as they are, with their held steps
  const locked = (p, k) => { if (!p.lock || !p.lock.length) return false; const L = p.length; let n = 0; while (n++ < L && p.steps[k].mode === 'tie') k = (k - 1 + L) % L; return p.lock.includes(k); };
  const steps = (env, p) => (env.ks || [...Array(p.length).keys()]).filter(k => k >= 0 && k < p.length && !locked(p, k)).sort((a, b) => a - b);
  // what happened around a locked note must not make it longer, nor take the slide it ends with
  function hold(p, q) {
    const L = p.length;
    if (p.lock && p.lock.length) for (let k = 0; k < L; k++) {
      const n = (k + 1) % L;
      if (!locked(p, k)) continue;
      q.steps[k] = Object.assign({}, p.steps[k]);
      if (!locked(p, n) && (q.steps[n].mode === 'tie' && p.steps[n].mode !== 'tie' || p.steps[k].slide && p.steps[k].mode !== 'rest' && !canSlide(q.steps, L, k))) q.steps[n] = Object.assign({}, p.steps[n]);
    }
    return q;
  }
  // the note that sounds on step i (a tie holds the one before), null = rest
  function sounding(st, L, i) { for (let n = 0; n < L; n++, i = (i - 1 + L) % L) { if (st[i].mode === 'note') return st[i].note; if (st[i].mode === 'rest') return null; } return null; }
  function before(st, L, i) { for (let n = 1; n <= L; n++) { const s = st[(i - n + L) % L]; if (s.mode === 'note') return s.note; } return null; }
  // a slide needs a following note of another pitch
  function canSlide(st, L, i) { const n = st[(i + 1) % L]; return L > 1 && st[i].mode !== 'rest' && n.mode === 'note' && n.note !== sounding(st, L, i); }

  // p is not changed; the caller normalizes the result
  function roll(p, opts, env) {
    const o = clean(opts, 'new'), q = JSON.parse(JSON.stringify(p)), L = q.length, st = q.steps;
    const { hit, pick, near, onScale, again, toRoot, rootOn } = tools(o, env), centre = onScale(36 + (env.root || 0));
    const touched = new Set(steps(env, p));
    let last = before(st, L, 0);
    // the pitch to repeat: from a note that stays, or one rolled in this round, never from one still to be rolled
    const src = [...Array(L).keys()].reverse().find(k => st[k].mode === 'note');
    let heard = src != null && !touched.has(src) ? st[src].note : null;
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
          if (o.on.notes) { if (was !== 'note' || s.note == null || hit(o.notes)) s.note = heard != null && again() ? onScale(heard) : rootOn(i) ? pick([centre, toRoot(centre)]) : near(centre, true); }
          else if (was === 'rest' || s.note == null) s.note = last == null ? centre : last;
          if (o.on.accents) s.accent = hit(o.accents);
        }
      }
      if (s.mode === 'note') last = heard = s.note;
    }
    // slides at the end, when all notes are known
    for (let i = 0; i < L; i++) {
      if (!touched.has(i) && !touched.has((i + 1) % L)) continue;
      if (!canSlide(st, L, i)) st[i].slide = false;
      else if (o.on.slides && touched.has(i)) st[i].slide = hit(o.slides);
    }
    return hold(p, q);
  }

  // home: the pattern the morphing started from. The number of rests, ties, slides and accents swings
  // around what it has, so the character stays; a slider above 50 moves that aim up, at 100 to as many as
  // possible (rests: three quarters, so that something is left to hear). `notes` above 50 fills the rests, at 100 none is
  // left; with the rests switched off they stay where they are. `back` % of the changes bring a step back to it.
  function mutate(p, opts, env, home) {
    const o = clean(opts, 'mutate'), q = JSON.parse(JSON.stringify(p)), L = q.length, st = q.steps;
    const { rnd, hit, pick, near, onScale, again, isRoot, toRoot, rootOn } = tools(o, env), ks = steps(env, p), used = new Set();
    if (!o.on.change || !o.change) return q;
    // home, its pitches on the scale that is on now: home may be from before the scale was chosen
    const H = (home && home.length === L ? home.steps : p.steps).map(s => s.note == null ? s : Object.assign({}, s, { note: onScale(s.note) }));
    let here = ks;                                          // the steps of the bar that is changed now
    const free = f => here.filter(k => !used.has(k) && f(st[k], k));
    const full = o.on.notes && o.on.rests ? Math.max(0, o.notes - 50) / 50 : 0, isRest = s => s.mode === 'rest';
    const count = is => ks.filter(k => is(st[k])).length;
    const aim = (key, is) => {
      const was = ks.filter(k => is(H[k])).length, most = ks.length * (key === 'rests' ? .75 : 1);
      return (was + Math.max(0, o[key] - 50) / 50 * Math.max(0, most - was)) * (key === 'rests' ? 1 - full : 1);
    };
    const more = (key, is) => full === 1 && key === 'rests' ? false : rnd() < Math.min(.9, Math.max(.1, .5 - .15 * (count(is) - aim(key, is))));
    const fewer = () => full > 0 && count(isRest) > aim('rests', isRest);       // too many rests for what `notes` asks
    const tieNext = k => st[(k + 1) % L].mode === 'tie';
    const at = (list, fn) => { if (!list.length) return false; const k = pick(list); used.add(k); return fn(st[k], k) !== false; };
    const toNote = (s, k) => { const b = before(st, L, k); s.mode = 'note'; s.note = b != null && again() ? onScale(b) : (rootOn(k) ? toRoot : near)(b == null ? onScale(36 + (env.root || 0)) : b); s.accent = s.slide = false; };
    const DO = {
      notes: () => again()
        ? at(free((s, k) => s.mode === 'note' && s.note !== onScale(before(st, L, k))), (s, k) => { s.note = onScale(before(st, L, k)); })
        : at(free(s => s.mode === 'note'), (s, k) => {
          if (!rootOn(k)) s.note = near(s.note);
          else if (isRoot(s.note)) { used.delete(k); return false; }     // it has its root already: another try
          else s.note = toRoot(s.note);
        }),
      rests: () => more('rests', s => s.mode === 'rest')
        ? at(free((s, k) => s.mode !== 'rest' && !tieNext(k)), s => { s.mode = 'rest'; s.note = null; s.accent = s.slide = false; })
        : at(free(s => s.mode === 'rest'), toNote),
      ties: () => more('ties', s => s.mode === 'tie')
        ? at(free((s, k) => k > 0 && s.mode === 'note' && st[k - 1].mode !== 'rest'), s => { s.mode = 'tie'; s.accent = s.slide = false; })
        : at(free(s => s.mode === 'tie'), toNote),
      slides: () => { const on = more('slides', s => s.slide); return at(free((s, k) => on ? !s.slide && canSlide(st, L, k) : s.slide), s => { s.slide = on; }); },
      accents: () => { const on = more('accents', s => s.mode === 'note' && s.accent); return at(free(s => s.mode === 'note' && !!s.accent !== on), s => { s.accent = on; }); },
    };
    const W = KEYS.filter(k => o.on[k] && o[k] > 0), sum = W.reduce((a, k) => a + o[k], 0);
    const same = (a, b) => a.mode === b.mode && (a.mode === 'rest' || (a.note === b.note || a.mode === 'tie') && !!a.accent === !!b.accent && !!a.slide === !!b.slide);
    const part = env.part || 4 * (env.beat || 4);
    for (let from = 0; from < L; from += part) {
    here = ks.filter(k => k >= from && k < from + part);
    let todo = Math.min(o.change, here.length);
    for (let tries = 0; todo > 0 && tries < 200; tries++) {
      if (fewer() && hit(full * 100) && at(free(isRest), toNote)) { todo--; continue; }
      if (o.on.back && hit(o.back) && at(free((s, k) => !same(s, H[k]) && !(isRest(H[k]) && (full === 1 || fewer()))), (s, k) => { st[k] = Object.assign({}, H[k]); })) { todo--; continue; }
      if (!sum) break;
      let x = rnd() * sum, key = W[0];
      for (const k of W) { key = k; if ((x -= o[k]) < 0) break; }
      if (DO[key]()) todo--;
    }
    }
    for (let i = 0; i < L; i++) if (st[i].slide && (used.has(i) || used.has((i + 1) % L)) && !canSlide(st, L, i)) st[i].slide = false;
    return hold(p, q);
  }
  root.TD3RANDOM = { KEYS, SWITCHES, DEFAULTS, PRESETS, clean, roll, mutate };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.TD3RANDOM;
})(typeof window !== 'undefined' ? window : globalThis);
