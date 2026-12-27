// node tests/test_random.js
const assert = require('assert');
const TD3 = require('../web/td3core.js');
const { PRESETS, clean, roll } = require('../web/v2/td3random.js');
let failures = 0;
function test(name, fn) { try { fn(); console.log('ok   ' + name); } catch (e) { failures++; console.log('FAIL ' + name + '\n     ' + e.message); } }
function rng(a) { return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const base = () => { const p = TD3.emptyPattern(16); for (let i = 0; i < 16; i++) if (i % 4 !== 3) p.steps[i] = { mode: 'note', note: 36 + i, accent: i % 5 === 0, slide: false }; p.steps[5].mode = 'tie'; return TD3.normalize(p); };
const env = (rnd, x) => Object.assign({ root: 0, steps: null, lo: 24, hi: 60, rnd }, x);
const off = { notes: false, rests: false, ties: false, slides: false, accents: false };
const many = (o, x, fn) => { const r = rng(1); for (let i = 0; i < 400; i++) fn(TD3.normalize(roll(base(), o, env(r, x)))); };
const modes = p => p.steps.slice(0, p.length).map(s => s.mode).join();

test('everything switched off changes nothing', () => {
  for (const mode of ['new', 'mutate']) many({ mode, strength: 100, on: off }, {}, q => assert.ok(TD3.patternsEqual(q, base())));
});
test('notes only: rhythm, accents and slides stay', () => {
  many({ mode: 'mutate', strength: 100, notes: 100, range: 5, on: Object.assign({}, off, { notes: true }) }, {}, q => {
    const b = base(); assert.strictEqual(modes(q), modes(b));
    q.steps.forEach((s, i) => { if (s.mode === 'note') { assert.strictEqual(s.accent, b.steps[i].accent); const d = Math.abs(s.note - b.steps[i].note); assert.ok(d >= 1 && d <= 5, 'moved ' + d); } });
  });
});
test('new: inside range, limits and scale', () => {
  many({ mode: 'new', range: 24, notes: 100 }, { root: 9, steps: [0, 3, 5, 7, 10] }, q => q.steps.forEach(s => {
    if (s.mode === 'note') { assert.ok(s.note >= 24 && s.note <= 60); assert.ok([0, 3, 5, 7, 10].includes((s.note - 9 + 120) % 12)); }
  }));
});
test('mutate at full strength: every note ends in the scale, moved or not', () => {
  many({ mode: 'mutate', strength: 100, notes: 30 }, { root: 2, steps: [0, 3, 5, 7, 10] }, q => q.steps.forEach(s => { if (s.mode === 'note') assert.ok([0, 3, 5, 7, 10].includes((s.note - 2 + 120) % 12)); }));
});
test('only the given steps are rolled', () => {
  many({ mode: 'new' }, { ks: [8, 9] }, q => { const b = base(); for (let i = 0; i < 16; i++) if (i < 7 || i > 10) assert.strictEqual(TD3.stepSig(q.steps[i]), TD3.stepSig(b.steps[i]), 'step ' + i); });
});
test('shares follow the chances', () => {
  let rest = 0, acc = 0, note = 0;
  many({ mode: 'new', rests: 40, ties: 0, accents: 30 }, {}, q => q.steps.forEach(s => { if (s.mode === 'rest') rest++; else { note++; if (s.accent) acc++; } }));
  assert.ok(Math.abs(rest / (rest + note) - .4) < .03, 'rests'); assert.ok(Math.abs(acc / note - .3) < .03, 'accents');
});
test('strength decides how many steps change', () => {
  let n = 0; many({ mode: 'mutate', strength: 20, notes: 100, on: Object.assign({}, off, { notes: true }) }, {}, q => q.steps.forEach((s, i) => { if (s.mode === 'note' && s.note !== base().steps[i].note) n++; }));
  const share = n / (400 * base().steps.filter(s => s.mode === 'note').length); assert.ok(Math.abs(share - .2) < .03, String(share));
});
test('a slide always leads into another pitch', () => {
  many({ mode: 'new', slides: 100, ties: 30, rests: 30 }, {}, q => q.steps.forEach((s, i) => { if (s.slide) { const n = q.steps[(i + 1) % 16]; assert.strictEqual(n.mode, 'note'); assert.notStrictEqual(n.note, s.note); } }));
});
test('broken settings and presets', () => {
  const c = clean({ strength: 'x', range: 99, rests: -5, on: null }); assert.strictEqual(c.range, 24); assert.strictEqual(c.rests, 0); assert.strictEqual(c.strength, 30); assert.ok(c.on.ties);
  for (const p of PRESETS) assert.deepStrictEqual(clean(p.o), p.o);
});
console.log(failures ? failures + ' failed' : 'all passed'); process.exitCode = failures ? 1 : 0;
