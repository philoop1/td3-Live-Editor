// node tests/test_library.js
const assert = require('assert');
const { N, Library, same } = require('../web/v2/td3library.js');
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
test('survives a reload', () => {
  const l = mk(); l.apply('move', 0, [3], 1, [9]); const m = Library(); assert.ok(m.unpack(JSON.parse(JSON.stringify(l.pack()))));
  const plain = x => x.sets.map(s => [s.name, s.src, s.slots, s.base]); assert.deepStrictEqual(plain(m), plain(l)); assert.deepStrictEqual(m.changes(1), [9]); assert.ok(!m.unpack({})); assert.ok(!m.unpack(null));
});
console.log(failures ? failures + ' failed' : 'all passed'); process.exitCode = failures ? 1 : 0;
