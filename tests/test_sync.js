// node tests/test_sync.js
const assert = require('assert');
const { SyncIn, Tempo, Smooth, swingDelay, Link, loopNotes, velPick } = require('../web/v2/td3sync.js');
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
test('Play button: stop at once, start again on the next bar', () => {
  const s = SyncIn(); s.feed([0xFA]); for (let k = 0; k < 130; k++) s.feed([0xF8]);
  assert.deepStrictEqual(s.toggle(), [[0xFC]]); assert.strictEqual(s.td, 'stop'); s.feed([0xF8]); assert.deepStrictEqual(s.toggle(), []); assert.strictEqual(s.td, 'wait');
  let k = 131; while (s.feed([0xF8]).length < 2) k++; assert.strictEqual(k, 192); assert.strictEqual(s.td, 'play');
  s.toggle(); s.toggle(); s.toggle(); assert.strictEqual(s.td, 'stop');                  // waiting, called off
  for (let i = 0; i < 200; i++) assert.strictEqual(s.feed([0xF8]).length, 1);
  assert.strictEqual(run(s, [0xFC]), 'fc'); assert.strictEqual(run(s, [0xFA]), 'fa');
});
test('clock without a start (Link apps): Play begins at the next tick, later on that bar', () => {
  const s = SyncIn(); s.feed([0xF8]); s.feed([0xF8]); assert.deepStrictEqual(s.toggle(), []); assert.ok(s.free);
  assert.strictEqual(run(s, [0xF8]), 'fa f8'); for (let k = 1; k < 50; k++) s.feed([0xF8]);
  s.toggle(); s.toggle(); let k = 50; while (s.feed([0xF8]).length < 2) k++; assert.strictEqual(k, 96);
  s.feed([0xFA]); assert.ok(!s.free && s.td === 'play');
});
test('notes and SysEx are not passed on', () => assert.strictEqual(run(SyncIn(), [0x90, 60, 100], [0xF0, 1, 0xF7], [0xFE]), ''));
test('the notes of the plug-in take the velocities that are set', () => {
  const TD3 = require('../web/td3core.js'), p = TD3.emptyPattern(16);
  Object.assign(p.steps[0], { mode: 'note', note: 36 }); Object.assign(p.steps[4], { mode: 'note', note: 36, accent: true });
  const vel = v => loopNotes(TD3, p, 0, v).notes.filter(e => e[1] === 0x90).map(e => e[3]);
  assert.deepStrictEqual(vel(), [80, 127]);
  assert.deepStrictEqual(vel({ n: 40, a: 101 }), [40, 101]);
  // RND: the note carries its range; switched off or broken = the fixed one
  const on = v => loopNotes(TD3, p, 0, v).notes.filter(e => e[1] === 0x90).map(e => e.slice(3));
  assert.deepStrictEqual(on({ n: 40, a: 101, rn: true, nr: [20, 60], ar: [90, 99] }), [[20, 60], [101]]);
  assert.deepStrictEqual(on({ n: 40, a: 101, rn: true, nr: [60, 20], ra: true, ar: [99, 99] }), [[40], [99]]);
  const seen = new Set(); for (let i = 0; i < 2000; i++) seen.add(velPick([20, 29]));
  assert.deepStrictEqual([...seen].sort(), [20, 21, 22, 23, 24, 25, 26, 27, 28, 29]);
});
test('Link: the next 1, and rounds that end on the beat', () => {
  const k = Link(); k.take({ on: true, peers: 1, blocked: 0, bpm: 120, beat: 5.5, t: 1000, n: 0 });
  assert.deepStrictEqual(k.bar(1000), { beat: 8, t: 2250 }); assert.deepStrictEqual(k.bar(2250), { beat: 8, t: 2250 });
  assert.ok(Math.abs(k.round(2250, 8, 4) - 2000) < 1e-9);
  // a faster tempo in the middle of the round: the next ones catch up and are on the beat again
  k.tempo(130, 3000); let t = 4250, beat = 12;
  for (let i = 0; i < 3; i++) { t += k.round(t, beat, 4); beat += 4; }
  assert.ok(Math.abs(k.at(t) - beat) < 1e-9);
  assert.strictEqual(k.round(t, beat + 2, 4), null);                  // two beats off: start again on the 1
  k.n = 3; assert.strictEqual(k.take({ n: 2, bpm: 99 }), false); assert.strictEqual(k.bpm, 130);
  k.take({ n: 3, beat: -2.5, t: 0, bpm: 60 }); assert.ok(Math.abs(k.bar(0).t - 2500) < 1e-6);
});
test('tempo', () => {
  const t = Tempo(); let now = 0; assert.strictEqual(t.bpm(0), null);
  for (let k = 0; k < 60; k++) t.tick(now += 2500 / 128); assert.ok(Math.abs(t.bpm(now) - 128) < 0.01); assert.strictEqual(t.bpm(now + 600), null);
});
// uneven clock (audio blocks of the sender) and a page that is sometimes busy: how even is what goes out?
let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
function chain(bpmAt, n, delay, smooth) {
  const s = Smooth(); let ideal = 1000, last = 0; const out = [], id = [];
  for (let k = 0; k < n; k++) {
    ideal += 2500 / bpmAt(k); const t = Math.ceil(ideal / 11.6) * 11.6 + rnd() * 2, handled = t + (rnd() < 0.05 ? 35 * rnd() : 1);
    last = Math.max(last, handled, (smooth ? s.tick(t) : t) + delay); out.push(last); id.push(ideal);
  }
  const gaps = out.slice(1).map((v, i) => Math.abs(v - out[i] - (id[i + 1] - id[i]))); return { out, id, worst: a => Math.max(...gaps.slice(a)) };
}
test('smoothing: the uneven clock goes out even', () => {
  const before = chain(() => 128, 600, 10, false).worst(48), after = chain(() => 128, 600, 60, true).worst(48), first = chain(() => 128, 600, 60, true).worst(0);
  console.log(`     worst step error: before ${before.toFixed(1)} ms, now ${after.toFixed(1)} ms, in the first two beats ${first.toFixed(1)} ms`);
  assert.ok(before > 8 && after < 2);
});
test('smoothing: follows a tempo change, no drift', () => {
  const r = chain(k => k < 300 ? 128 : 140, 700, 60, true), lag = r.out.map((v, i) => v - r.id[i]);
  const avg = a => a.reduce((x, y) => x + y, 0) / a.length; assert.ok(Math.abs(avg(lag.slice(200, 300)) - avg(lag.slice(400, 500))) < 3); assert.ok(Math.max(...lag.slice(300, 400)) < 100);
});
test('smoothing: ticks never go back', () => {
  const s = Smooth(); let l = -1e9; for (let k = 0; k < 500; k++) { const v = s.tick(k * 19.53 + rnd() * 12); assert.ok(v > l - 12); l = v; }
});
test('swing: 50 % moves nothing, 75 % the second 16th by a quarter of the pair, ticks stay in order', () => {
  for (let k = 0; k < 12; k++) assert.ok(Math.abs(swingDelay(k, 0.5)) < 1e-9);
  assert.strictEqual(swingDelay(6, 0.75), 3); assert.strictEqual(swingDelay(0, 0.75), 0); assert.strictEqual(swingDelay(18, 0.75), 3);
  let l = -1; for (let k = 0; k < 48; k++) { const v = k + swingDelay(k, 0.75); assert.ok(v > l + 0.4 && v >= k); l = v; }
});
console.log(failures ? failures + ' failed' : 'all passed'); process.exitCode = failures ? 1 : 0;
