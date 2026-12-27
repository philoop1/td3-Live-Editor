// node tests/test_versions.js
const assert = require('assert');
const { MAX, WAIT, Versions } = require('../web/v2/td3versions.js');
let failures = 0;
function test(name, fn) { try { fn(); console.log('ok   ' + name); } catch (e) { failures++; console.log('FAIL ' + name + '\n     ' + e.message); } }
const mem = (limit) => { const m = {}; return { getItem: k => m[k] == null ? null : m[k], setItem: (k, v) => { if (limit && v.length > limit) throw new Error('full'); m[k] = v; } }; };
const same = (a, b) => a.join() === b.join();
const vals = (v, k) => v.list(k).map(x => x.d[0]);

test('survives a reload', () => {
  const s = mem(); Versions(s, 'v', same).put('a', [1, 200], 5);
  assert.deepStrictEqual(Versions(s, 'v', same).list('a'), [{ t: 5, d: [1, 200] }]);
});
test('while editing: one version per 10 minutes, forced ones at once', () => {
  const v = Versions(mem(), 'v', same);
  assert.ok(v.put('a', [1], 0)); assert.ok(!v.put('a', [2], WAIT - 1)); assert.ok(v.put('a', [3], WAIT)); assert.ok(v.put('a', [4], WAIT + 1, true));
  assert.deepStrictEqual(vals(v, 'a'), [1, 3, 4]); assert.ok(v.put('b', [2], 1));
});
test('no doubles; a known one becomes the newest, the first stays first', () => {
  const v = Versions(mem(), 'v', same);
  for (const x of [1, 2, 3, 3, 2, 1]) v.put('a', [x], 0, true);
  assert.deepStrictEqual(vals(v, 'a'), [1, 3, 2]);
});
test('the oldest is never dropped, neither by the limit nor when the storage is full', () => {
  const v = Versions(mem(), 'v', same); for (let i = 0; i < 100; i++) v.put('a', [i], i, true);
  assert.strictEqual(v.list('a').length, MAX); assert.strictEqual(vals(v, 'a')[0], 0); assert.strictEqual(vals(v, 'a').pop(), 99);
  const w = Versions(mem(120), 'v', same); for (let i = 0; i < 20; i++) w.put('a', [i], i, true);
  assert.strictEqual(vals(w, 'a')[0], 0); assert.strictEqual(vals(w, 'a').pop(), 19);
});
console.log(failures ? failures + ' failed' : 'all passed'); process.exitCode = failures ? 1 : 0;
