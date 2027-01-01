// node tests/test_random.js
const assert = require('assert');
const TD3 = require('../web/td3core.js');
const { PRESETS, clean, roll, mutate } = require('../web/v2/td3random.js');
let failures = 0;
function test(name, fn) { try { fn(); console.log('ok   ' + name); } catch (e) { failures++; console.log('FAIL ' + name + '\n     ' + e.message); } }
function rng(a) { return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const base = () => { const p = TD3.emptyPattern(16); for (let i = 0; i < 16; i++) if (i % 4 !== 3) p.steps[i] = { mode: 'note', note: 36 + i, accent: i % 5 === 0, slide: false }; p.steps[5].mode = 'tie'; return TD3.normalize(p); };
const env = (rnd, x) => Object.assign({ root: 0, steps: null, lo: 24, hi: 60, rnd }, x);
const off = { notes: false, rests: false, ties: false, slides: false, accents: false };
const many = (o, x, fn) => { const r = rng(1); for (let i = 0; i < 400; i++) fn(TD3.normalize(roll(base(), o, env(r, x)))); };
// one pattern, mutated n times
const morph = (o, x, n, seed) => { const r = rng(seed || 1), h = base(); let q = base(); const seen = []; for (let i = 0; i < n; i++) { const b = q; q = TD3.normalize(mutate(q, o, env(r, x), h)); seen.push([b, q]); } return seen; };
const differ = (a, b) => a.steps.slice(0, a.length).filter((s, i) => TD3.stepSig(s) !== TD3.stepSig(b.steps[i])).length;
const modes = p => p.steps.slice(0, p.length).map(s => s.mode).join();

test('everything switched off changes nothing', () => {
  many({ on: off }, {}, q => assert.ok(TD3.patternsEqual(q, base())));
  for (const [a, b] of morph({ on: off }, {}, 20)) assert.ok(TD3.patternsEqual(a, b));
});
test('mutate, notes only: rhythm, accents and slides stay, small moves', () => {
  for (const [a, b] of morph({ range: 5, change: 20, on: Object.assign({}, off, { notes: true }) }, {}, 300)) {
    assert.strictEqual(modes(a), modes(b));
    b.steps.forEach((s, i) => { if (s.mode === 'note') { assert.strictEqual(s.accent, a.steps[i].accent); assert.ok(Math.abs(s.note - a.steps[i].note) <= 5); } });
  }
});
test('mutate changes little, but something, on every call', () => {
  const d = morph({ change: 10 }, {}, 400).map(([a, b]) => differ(a, b));   // 2 steps, held steps and slides may follow
  assert.ok(Math.min(...d) >= 1, 'min ' + Math.min(...d)); assert.ok(d.reduce((x, y) => x + y) / d.length < 3, 'mean');
});
test('mutate drifts away, but keeps the character', () => {
  const run = morph({ change: 10 }, {}, 400).map(x => x[1]);
  assert.ok(differ(run[60], base()) > differ(run[0], base()));
  const mean = run.reduce((n, q) => n + q.steps.filter(s => s.mode === 'rest').length, 0) / run.length;
  assert.ok(Math.abs(mean - 4) < 2.5, 'rests ' + mean);
});
test('back 100: returns to where it started', () => {
  const far = morph({ change: 30 }, {}, 50).pop()[1], r = rng(5); let q = far;
  for (let i = 0; i < 40; i++) q = TD3.normalize(mutate(q, { back: 100, change: 10, on: off }, env(r), base()));
  assert.ok(TD3.patternsEqual(q, base()));
});
test('back home from before the scale: its notes come back on the scale that is on', () => {
  const steps = [0, 2, 4, 5, 7, 9, 11], home = TD3.emptyPattern(16), r = rng(9);
  for (let i = 0; i < 16; i++) Object.assign(home.steps[i], { mode: 'note', note: 36 + i });
  let q = TD3.normalize(Object.assign(TD3.clonePattern(home), {})); q.steps.forEach(s => { s.note = 36; });
  for (let i = 0; i < 300; i++) { q = TD3.normalize(mutate(q, { back: 60, change: 30 }, Object.assign(env(r), { root: 0, steps }), home)); assert.ok(q.steps.every(s => s.mode !== 'note' || steps.includes(s.note % 12))); }
});
test('switched off: back never goes home, range allows any note', () => {
  const far = morph({ change: 30 }, {}, 50).pop()[1], r = rng(5);
  assert.ok(TD3.patternsEqual(TD3.normalize(mutate(far, { back: 100, change: 50, on: Object.assign({}, off, { back: false }) }, env(r), base())), far));
  const jump = on => Math.max(...morph({ range: 1, change: 30, on: Object.assign({}, off, { notes: true, range: on }) }, {}, 100).map(([a, b]) => Math.max(...b.steps.map((s, i) => s.mode === 'note' ? Math.abs(s.note - a.steps[i].note) : 0))));
  assert.strictEqual(jump(true), 1); assert.ok(jump(false) > 12);
});
test('mutate: moved notes are in the scale, only given steps change', () => {
  for (const [a, b] of morph({ change: 50 }, { root: 2, steps: [0, 3, 5, 7, 10], ks: [4, 5, 6] }, 200)) b.steps.forEach((s, i) => {
    if (s.mode === 'note' && s.note !== a.steps[i].note) assert.ok([0, 3, 5, 7, 10].includes((s.note - 2 + 120) % 12));
    if (i < 3 || i > 7) assert.strictEqual(TD3.stepSig(s), TD3.stepSig(a.steps[i]));
  });
});
test('new: inside range, limits and scale', () => {
  many({ mode: 'new', range: 24, notes: 100 }, { root: 9, steps: [0, 3, 5, 7, 10] }, q => q.steps.forEach(s => {
    if (s.mode === 'note') { assert.ok(s.note >= 24 && s.note <= 60); assert.ok([0, 3, 5, 7, 10].includes((s.note - 9 + 120) % 12)); }
  }));
});
test('only the given steps are rolled', () => {
  many({ mode: 'new' }, { ks: [8, 9] }, q => { const b = base(); for (let i = 0; i < 16; i++) if (i < 7 || i > 10) assert.strictEqual(TD3.stepSig(q.steps[i]), TD3.stepSig(b.steps[i]), 'step ' + i); });
});
test('shares follow the chances', () => {
  let rest = 0, acc = 0, note = 0;
  many({ mode: 'new', rests: 40, ties: 0, accents: 30 }, {}, q => q.steps.forEach(s => { if (s.mode === 'rest') rest++; else { note++; if (s.accent) acc++; } }));
  assert.ok(Math.abs(rest / (rest + note) - .4) < .03, 'rests'); assert.ok(Math.abs(acc / note - .3) < .03, 'accents');
});
test('a slide always leads into another pitch', () => {
  many({ mode: 'new', slides: 100, ties: 30, rests: 30 }, {}, q => q.steps.forEach((s, i) => { if (s.slide) { const n = q.steps[(i + 1) % 16]; assert.strictEqual(n.mode, 'note'); assert.notStrictEqual(n.note, s.note); } }));
});
test('note repeat: 0 as before, 100 always one pitch, not always the same one', () => {
  const pitches = q => new Set(q.steps.filter(s => s.mode === 'note').map(s => s.note)), seen = new Set();
  many({ mode: 'new', notes: 100, range: 12, repeat: 100 }, {}, q => { const n = pitches(q); assert.ok(n.size <= 1); n.forEach(x => seen.add(x)); assert.ok(!q.steps.some(s => s.slide)); });
  assert.ok(seen.size > 5);
  const same = repeat => { let a = 0, b = 0; many({ mode: 'new', notes: 100, range: 12, rests: 0, ties: 0, repeat }, {}, q => q.steps.forEach((s, i) => { if (i) { b++; if (s.note === q.steps[i - 1].note) a++; } })); return a / b; };
  assert.ok(same(0) < .1); assert.ok(Math.abs(same(50) - .52) < .06, 'half');
  let p = base(); for (let i = 0; i < 600; i++) p = TD3.normalize(mutate(p, { change: 30, repeat: 100, on: Object.assign({}, off, { notes: true }) }, { root: 0, lo: 24, hi: 60 }, base()));
  assert.strictEqual(pitches(p).size, 1);
});
test('root: comes as often as set, more on the 1, octaves within the range', () => {
  const run = (root, x) => { let n = 0, r = 0, one = 0, runs = 0; many(Object.assign({ mode: 'new', notes: 100, range: 12, rests: 0, ties: 0, root }, x), { root: 2 }, q => { runs++; q.steps.forEach((s, i) => { n++; if ((s.note - 2) % 12 === 0) { r++; if (!i) one++; } }); }); return [r / n, one / runs]; };
  assert.ok(Math.abs(run(0)[0] - .12) < .02); assert.strictEqual(run(100)[0], 1);
  const [all, one] = run(30); assert.ok(Math.abs(all - .38) < .03, 'all ' + all); assert.ok(one > all + .1, 'on the 1 ' + one);
  const oct = new Set(); many({ mode: 'new', notes: 100, range: 12, root: 100 }, {}, q => q.steps.forEach(s => { if (s.mode === 'note') oct.add(s.note); })); assert.deepStrictEqual([...oct].sort(), [24, 36, 48]);
});
test('root: a scale without it gets none', () => many({ mode: 'new', notes: 100, root: 100 }, { steps: [2, 5, 7] }, q => q.steps.forEach(s => assert.ok(s.mode !== 'note' || [2, 5, 7].includes(s.note % 12)))));
test('mutate: root pulls the pattern to the root, within the range', () => {
  const share = root => { let r = 0, n = 0; morph({ change: 20, range: 3, root, on: Object.assign({}, off, { notes: true }) }, {}, 600).slice(100).forEach(([a, b]) => b.steps.forEach((s, i) => { if (s.mode === 'note') { n++; if (s.note % 12 === 0) r++; assert.ok(Math.abs(s.note - a.steps[i].note) <= 3); } })); return r / n; };
  const a = share(0), b = share(50); assert.ok(a < .15, 'none ' + a); assert.ok(b > .3, 'half ' + b); assert.ok(share(100) > .95);
});
test('older settings: what notes left out becomes the root', () => {
  const c = clean({ notes: 70, range: 9 }, 'new'); assert.strictEqual(c.root, 30); assert.strictEqual(c.notes, 100); assert.deepStrictEqual(clean(c), c);
});
test('mutate: up to 50 as many ties as at the start, above that more, long notes at 100', () => {
  const ties = v => { const a = [].concat(...[1, 2, 3, 4, 5, 6, 7, 8].map(seed => morph({ change: 20, ties: v }, {}, 600, seed).slice(200))).map(x => x[1].steps.filter(s => s.mode === 'tie').length); return a.reduce((x, y) => x + y) / a.length; };
  const a = ties(50), b = ties(75), c = ties(100); assert.ok(a < 3 && b > a + 1 && c > b + 1, [a, b, c].join(' '));
});
test('mutate: rests at 100 leave something to hear', () => assert.ok(morph({ change: 20, rests: 100 }, {}, 600).every(x => x[1].steps.some(s => s.mode === 'note'))));
test('mutate: notes up to 50 leave the rests alone, above that fewer, at 100 none is left and none comes back', () => {
  const rests = q => q.steps.slice(0, 16).filter(s => s.mode === 'rest').length, mean = a => a.reduce((x, y) => x + y) / a.length;
  const m = (notes, x) => mean([].concat(...[1, 2, 3, 4].map(seed => morph(Object.assign({ change: 20, notes }, x), {}, 300, seed).slice(60).map(y => rests(y[1])))));
  const a = m(50), b = m(75), at = rests(base()); assert.ok(Math.abs(a - at) < 1 && b < a - 1, [at, a, b].join(' '));
  for (const x of [{}, { back: 70 }, { rests: 100 }, { rests: 0 }]) assert.strictEqual(m(100, x), 0);
  assert.strictEqual(m(100, { on: { rests: false } }), at);      // rests switched off: they stay where they are
});
test('a locked note or rest stays as it is, with its length and its slide', () => {
  let seen = 0;
  for (let seed = 1; seed < 400; seed++) {
    const p = base(), L = p.length, full = { change: 60, back: 20, notes: 100, rests: 60, ties: 90, slides: 50, accents: 50 };
    for (let k = 0; k < L; k++) if (p.steps[k].mode !== 'rest' && p.steps[(k + 1) % L].mode === 'note') p.steps[k].slide = true;
    for (const k of [seed % L, (seed * 7) % L]) TD3.setFlag(p, 'lock', k, true);
    for (const q of [TD3.normalize(mutate(p, full, env(rng(seed)), p)), TD3.normalize(roll(p, full, env(rng(seed))))]) {
      assert.deepStrictEqual(q.lock, p.lock);
      for (let k = 0; k < L; k++) if (TD3.flagged(p, 'lock', k)) {
        seen++;
        assert.strictEqual(TD3.stepSig(q.steps[k]), TD3.stepSig(p.steps[k]));
        const n = (k + 1) % L; if (p.steps[n].mode !== 'tie' && p.steps[k].mode !== 'rest') assert.notStrictEqual(q.steps[n].mode, 'tie');
      }
    }
  }
  assert.ok(seen > 500);
});
test('a muted note is a rest in what sounds, with its held steps; the pattern keeps it; flags turn with Rotate', () => {
  const p = base(); p.steps[3] = { mode: 'note', note: 40, accent: false, slide: true }; TD3.normalize(p);
  assert.strictEqual(TD3.heard(p), p);
  TD3.setFlag(p, 'mute', 5, true);                      // step 5 is held: the note on 4 is meant
  assert.deepStrictEqual(p.mute, [4]); assert.ok(TD3.flagged(p, 'mute', 5));
  const q = TD3.heard(p); assert.deepStrictEqual([3, 4, 5, 6].map(i => q.steps[i].mode), ['note', 'rest', 'rest', 'note']);
  assert.strictEqual(q.steps[3].slide, false); assert.strictEqual(p.steps[4].mode, 'note'); assert.ok(!q.mute);
  assert.deepStrictEqual(TD3.rotate(p, 5).mute, [15]); assert.deepStrictEqual(TD3.rotate(p, -1).mute, [5]);
  TD3.setFlag(p, 'mute', 4, false); assert.ok(!('mute' in p));
});
test('patterns in a row: 7 steps, one more each time up to 8; shorter cuts each; flags go along', () => {
  const p = base(), notes = q => q.steps.slice(0, q.length).map(TD3.stepSig);
  TD3.setParts(p, 7, 1); assert.strictEqual(p.length, 7); const one = notes(p); TD3.setFlag(p, 'lock', 2, true);
  for (let n = 2; n <= 8; n++) {
    TD3.setParts(p, 7, n); assert.deepStrictEqual([p.length, TD3.partLen(p)], [7 * n, 7]);
    for (let i = 0; i < 7 * n; i++) assert.strictEqual(notes(p)[i], one[i % 7]);
    assert.deepStrictEqual(p.lock, Array.from({ length: n }, (_, k) => 7 * k + 2));
  }
  p.steps[9].note = 50;                                   // the second one is its own pattern now
  TD3.setParts(p, 5, 3); assert.strictEqual(p.length, 15); assert.strictEqual(p.steps[7].note, 50); assert.strictEqual(p.steps[2].note, 38);
  TD3.setParts(p, 5, 1); assert.deepStrictEqual(p.lock, [2]);
  const q = base(), sig = notes(q); TD3.setParts(q, 4, 1); TD3.setParts(q, 16, 1); assert.deepStrictEqual(notes(q), sig);
  const old = TD3.emptyPattern(64); assert.strictEqual(TD3.partLen(old), 16); old.length = 24; assert.strictEqual(TD3.partLen(old), 12);
});
test('mutate: so many steps in every pattern of a row, 0 = none, 16 = all', () => {
  const on = Object.assign({}, off, { notes: true }), r = rng(3);
  for (const [len, n] of [[16, 1], [16, 4], [7, 3], [16, 8]]) for (const change of [0, 1, 3, 16]) {
    const p = TD3.emptyPattern(16); p.steps.forEach(s => Object.assign(s, { mode: 'note', note: 40 })); TD3.setParts(p, len, n);
    const q = mutate(p, { unit: 'steps', change, on }, env(r, { part: TD3.partLen(p) }), p);
    for (let k = 0; k < n; k++) assert.strictEqual(q.steps.slice(k * len, k * len + len).filter(s => s.note !== 40).length, Math.min(change, len), [len, n, change, k].join());
  }
});
test('mutate: change off holds the pattern', () => {
  assert.deepStrictEqual(mutate(base(), { change: 50, on: { change: false } }, { root: 0, lo: 24, hi: 60 }, base()), base());
});
test('broken settings and presets', () => {
  const c = clean({ change: 'x', range: 99, rests: -5, on: null }); assert.strictEqual(c.range, 24); assert.strictEqual(c.rests, 0); assert.strictEqual(c.change, 2);
  const st = x => clean(Object.assign({ mode: 'mutate' }, x)).change;      // % of before, steps now
  assert.deepStrictEqual([1, 10, 20, 50, 100].map(v => st({ change: v })), [1, 2, 3, 8, 16]);
  assert.deepStrictEqual([0, 1, 16, 40].map(v => st({ change: v, unit: 'steps' })), [0, 1, 16, 16]); assert.strictEqual(clean(clean({ change: 50 })).change, 8); assert.ok(c.on.ties);
  for (const p of PRESETS) assert.deepStrictEqual(clean(p.o), p.o);
});
console.log(failures ? failures + ' failed' : 'all passed'); process.exitCode = failures ? 1 : 0;
