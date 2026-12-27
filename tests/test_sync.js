// node tests/test_sync.js
const assert = require('assert');
const { SyncIn, Tempo } = require('../web/v2/td3sync.js');
let failures = 0;
function test(name, fn) { try { fn(); console.log('ok   ' + name); } catch (e) { failures++; console.log('FAIL ' + name + '\n     ' + e.message); } }
const run = (s, ...m) => m.flatMap(d => s.feed(d)).map(d => d[0].toString(16)).join(' ');
test('start, clock and stop go through', () => {
  const s = SyncIn(); assert.strictEqual(run(s, [0xFA], [0xF8], [0xF8]), 'fa f8 f8'); assert.ok(s.run);
  assert.strictEqual(run(s, [0xFC]), 'fc'); assert.ok(!s.run);
});
test('continue on a bar = start; continue without a position stays continue', () => {
  assert.strictEqual(run(SyncIn(), [0xF2, 32, 0], [0xFB], [0xF8]), 'fa f8'); assert.strictEqual(run(SyncIn(), [0xF2, 0, 1], [0xFB]), 'fa');
  assert.strictEqual(run(SyncIn(), [0xFB], [0xF8]), 'fb f8');
});
test('continue inside a bar: start exactly at the next bar', () => {
  const s = SyncIn(); s.feed([0xF2, 14, 0]); s.feed([0xFB]);      // 2 sixteenths = 12 ticks before the bar
  const out = Array.from({ length: 14 }, () => s.feed([0xF8]).length); assert.deepStrictEqual(out, [...Array(12).fill(1), 2, 1]);
});
test('stop while waiting for the bar: no late start', () => {
  const s = SyncIn(); s.feed([0xF2, 15, 0]); s.feed([0xFB]); s.feed([0xF8]); s.feed([0xFC]);
  for (let k = 0; k < 20; k++) assert.strictEqual(s.feed([0xF8]).length, 1);
});
test('notes and SysEx are not passed on', () => assert.strictEqual(run(SyncIn(), [0x90, 60, 100], [0xF0, 1, 0xF7], [0xFE]), ''));
test('tempo', () => {
  const t = Tempo(); let now = 0; assert.strictEqual(t.bpm(0), null);
  for (let k = 0; k < 60; k++) t.tick(now += 2500 / 128); assert.ok(Math.abs(t.bpm(now) - 128) < 0.01); assert.strictEqual(t.bpm(now + 600), null);
});
console.log(failures ? failures + ' failed' : 'all passed'); process.exitCode = failures ? 1 : 0;
