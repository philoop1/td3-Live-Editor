// node tests/test_library.js
const assert = require('assert');
const { N, Library, partOf, same } = require('../web/v2/td3library.js');
let failures = 0;
function test(name, fn) { try { fn(); console.log('ok   ' + name); } catch (e) { failures++; console.log('FAIL ' + name + '\n     ' + e.message); } }
const dump = (i, v) => [0xF0, 0, 0x20, 0x32, 0, 1, 10, 0x78, i >> 4, i & 15, v, v, 0xF7];
const set = v => Array.from({ length: N }, (_, i) => dump(i, (v + i) & 127));
const mk = () => { const l = Library(i => dump(i, 127)); l.load(0, 'a', 'td3', set(0)); l.load(1, 'b', 'file', set(64)); return l; };
const val = (l, s, i) => l.sets[s].slots[i] && l.sets[s].slots[i][10];
const own = l => l.sets.forEach(s => s.slots.forEach((d, i) => { if (d) assert.strictEqual(d[8] * 16 + d[9], i, 'slot number'); }));
const bank = g => Array.from({ length: 16 }, (_, p) => g * 16 + p);

test('copy one pattern to the other set, with the new slot number', () => {
  const l = mk(); assert.strictEqual(l.apply('copy', 0, [3], 1, [40]), 1);
  assert.strictEqual(val(l, 1, 40), 3); assert.strictEqual(val(l, 0, 3), 3); own(l);
  assert.deepStrictEqual(l.changes(1), [40]); assert.deepStrictEqual(l.changes(0), []);
});
test('swap a whole bank between the sets, undo and redo', () => {
  const l = mk(), t = l.targets(bank(1), 16, 48); assert.deepStrictEqual(t, bank(3));
  assert.strictEqual(l.apply('swap', 0, bank(1), 1, t), 16);
  assert.strictEqual(val(l, 1, 48), 16); assert.strictEqual(val(l, 0, 16), 112); own(l);
  l.undo(); assert.deepStrictEqual(l.changes(0).concat(l.changes(1)), []); l.redo(); assert.strictEqual(l.changes(1).length, 16);
});
test('move leaves an empty pattern, also when source and target overlap', () => {
  const l = mk(); l.apply('move', 0, [0, 1, 2], 0, [1, 2, 3]);
  assert.deepStrictEqual([0, 1, 2, 3].map(i => val(l, 0, i)), [127, 0, 1, 2]); own(l);
});
test('an overlapping swap, an own place and an empty place do nothing', () => {
  const l = mk(); assert.strictEqual(l.apply('swap', 0, [0, 1], 0, [1, 2]), 0); assert.strictEqual(l.apply('copy', 0, [5], 0, [5]), 0);
  l.load(1, 'one', 'file', [dump(7, 1)]); assert.strictEqual(l.apply('copy', 1, [8], 0, [8]), 0); assert.deepStrictEqual(l.changes(0), []);
  assert.deepStrictEqual(l.filled(1), [7]);
});
test('a drop over the edge does not fit', () => { const l = mk(); assert.strictEqual(l.targets([62, 63], 62, 63), null); assert.strictEqual(l.targets([0, 5], 5, 4), null); });
test('back to the old content = not changed; written = the new base', () => {
  const l = mk(); l.apply('swap', 0, [0], 0, [1]); assert.deepStrictEqual(l.changes(0), [0, 1]);
  l.apply('swap', 0, [0], 0, [1]); assert.deepStrictEqual(l.changes(0), []);
  l.apply('copy', 0, [0], 0, [1]); l.written(0, [1]); assert.deepStrictEqual(l.changes(0), []); assert.ok(same(dump(1, 0), l.sets[0].slots[1]));
});
test('undo after writing: the older state differs from the TD-3 again', () => {
  const l = mk(); l.apply('swap', 0, [0], 0, [1]); l.written(0, l.changes(0)); assert.deepStrictEqual(l.changes(0), []);
  l.undo(); assert.deepStrictEqual(l.changes(0), [0, 1]); l.redo(); assert.deepStrictEqual(l.changes(0), []);
});
test('a marking is a pattern, a side, a bank or none of them', () => {
  const r = (a, n) => Array.from({ length: n }, (_, k) => a + k), p = partOf;
  assert.deepStrictEqual(p(new Set([5])), { kind: 'pattern', at: 5, n: 1 }); assert.deepStrictEqual(p(r(8, 8).reverse()), { kind: 'side', at: 8, n: 8 });
  assert.deepStrictEqual(p(r(48, 16)), { kind: 'bank', at: 48, n: 16 });
  for (const x of [[], [1, 2], r(4, 8), r(8, 16), r(0, 7).concat(9), r(0, 64)]) assert.strictEqual(p(x), null);
});
test('put loads a saved part into its new place, gaps leave the old pattern, undo in one go', () => {
  const l = mk(), was = val(l, 0, 25); assert.strictEqual(l.put(0, 24, [dump(0, 99), null, dump(2, 98)]), 2);
  assert.deepStrictEqual([24, 25, 26].map(i => val(l, 0, i)), [99, was, 98]); own(l); assert.deepStrictEqual(l.changes(0), [24, 26]);
  assert.strictEqual(l.put(0, 63, [dump(0, 1), dump(1, 1)]), 0); l.undo(); assert.deepStrictEqual(l.changes(0), []);
});
test('add fills the first free places, overwrites nothing, all or none', () => {
  const l = Library(); assert.deepStrictEqual(l.add(1, [dump(0, 5)], null, 'mine'), [0]); assert.strictEqual(l.sets[1].name, 'mine');
  l.put(1, 2, [dump(0, 6)]); assert.deepStrictEqual(l.add(1, [dump(0, 7), dump(0, 8)], null, 'other'), [1, 3]);
  assert.deepStrictEqual([0, 1, 2, 3].map(i => val(l, 1, i)), [5, 7, 6, 8]); own(l); assert.strictEqual(l.sets[1].name, 'mine');
  l.undo(); assert.deepStrictEqual(l.filled(1), [0, 2]);
  const f = mk(), was = JSON.stringify(f.pack()); f.put(1, 0, [...Array(64).keys()].map(i => dump(i, 1))); const full = JSON.stringify(f.pack());
  assert.strictEqual(f.add(1, [dump(0, 9)]), null); assert.strictEqual(JSON.stringify(f.pack()), full); f.undo(); assert.strictEqual(JSON.stringify(f.pack()), was);
  f.put(1, 0, [...Array(64).keys()].map(i => dump(i, i === 20 ? 2 : 1))); assert.deepStrictEqual(f.add(1, [dump(0, 9)], d => d[10] === 2), [20]);
});
test('survives a reload', () => {
  const l = mk(); l.apply('move', 0, [3], 1, [9]); const m = Library(); assert.ok(m.unpack(JSON.parse(JSON.stringify(l.pack()))));
  const plain = x => x.sets.map(s => [s.name, s.src, s.slots, s.base]); assert.deepStrictEqual(plain(m), plain(l)); assert.deepStrictEqual(m.changes(1), [9]); assert.ok(!m.unpack({})); assert.ok(!m.unpack(null));
});
// files of the emulator ro-mono-303
const { isLemus, readLemus, writeLemus } = require('../web/v2/td3library.js'), TD3 = require('../web/td3core.js');
const pat = (t, o = {}) => {                     // 36as = note, accent, slide; - = held; . = rest
  const p = TD3.emptyPattern(16), a = t.split(' '); p.length = a.length; Object.assign(p, o);
  a.forEach((x, i) => { if (x !== '.') p.steps[i] = { mode: x[0] === '-' ? 'tie' : 'note', note: x[0] === '-' ? null : parseInt(x), accent: /a/.test(x), slide: /s/.test(x) }; });
  return TD3.normalize(p);
};
const ram = (f, a) => { const m = / machine="([^"]*)"/.exec(Buffer.from(f.bytes).toString('latin1')); return Buffer.from(m[1], 'base64')[4 + a]; };
test('303 file: the memory of one pattern as the 303 writes it', () => {
  const f = writeLemus([null, pat('24 36a -s 47 48s 60 . 59')]), A = 0x410, hex = (a, n) => Array.from({ length: n }, (_, i) => ram(f, a + i).toString(16)).join('');
  assert.strictEqual(hex(A, 16), '000b0cfbefffffff'); assert.strictEqual(hex(A + 0x80, 8), '1cc0a202');
  assert.strictEqual(hex(0x400, 16), 'f'.repeat(16)); assert.ok(isLemus(f.bytes));
});
test('303 file: 64 patterns there and back, each in its place', () => {
  const src = Array.from({ length: 64 }, (_, i) => pat(`${24 + i % 37} . 30a - -s 41s 43 - . 60as 24`.split(' ').slice(0, 3 + i % 9).join(' ')));
  const r = readLemus(writeLemus(src).bytes); assert.ok(!r.empty);
  src.forEach((p, i) => assert.ok(TD3.patternsEqual(TD3.normalize(r.patterns[i]), p), 'pattern ' + i));
});
test('303 file: triplets have 15 steps at most, and say so', () => {
  const f = writeLemus([pat(Array(16).fill('40').join(' '), { triplet: true }), pat('40 41 42', { triplet: true })]), r = readLemus(f.bytes);
  assert.deepStrictEqual(f.cut, [0]); assert.deepStrictEqual([r.patterns[0].length, r.patterns[1].length, r.patterns[1].triplet], [15, 3, true]);
});
test('303 file: knobs of another file are kept, the 303 comes up in Pattern Play', () => {
  const xml = '<?xml version="1.0" encoding="UTF-8"?> <TB303 model="4"><PARAM id="cutoff" value="0.7"/><PARAM id="mode" value="3.0"/><PARAM id="track" value="4.0"/></TB303>';
  const r = readLemus(writeLemus([pat('40')], xml).bytes); assert.ok(/id="cutoff" value="0.7"/.test(r.base) && /id="mode" value="2.0"/.test(r.base) && /id="track" value="0.0"/.test(r.base) && !/machine=/.test(r.base));
  assert.ok(readLemus(writeLemus([]).bytes).empty);
});
test('303 file: anything else is refused', () => {
  assert.ok(!isLemus([0xF0, 0, 0x20])); assert.throws(() => readLemus(Buffer.from('LEMUS\0 something else')), /no TB-303/);
});
console.log(failures ? failures + ' failed' : 'all passed'); process.exitCode = failures ? 1 : 0;
