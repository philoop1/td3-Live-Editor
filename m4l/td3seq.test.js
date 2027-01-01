// td3seq.js without Max: long patterns (up to 128 steps), what the set keeps, when Auto mutates. node m4l/td3seq.test.js
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const web = path.join(__dirname, '..', 'web'), read = f => fs.readFileSync(f, 'utf8');
let src = '';
for (const [n, f] of [['TD3', 'td3core.js'], ['TD3RANDOM', 'v2/td3random.js'], ['TD3SCALE', 'v2/td3scale.js'], ['TD3SYNC', 'v2/td3sync.js']])
  src += `const ${n} = (function () { const module = { exports: {} }, window = {};\n${read(path.join(web, f))}\nreturn module.exports; })();\n`;
const out = [], kept = {};
const c = vm.createContext({ console, outlet: (...a) => out.push(a), Dict: function () { this.get = k => kept[k]; this.set = (k, v) => { kept[k] = v; }; }, File: function () { this.isopen = false; } });
vm.runInContext(src + read(path.join(__dirname, 'td3seq.js')) + '\nthis.X = { st, au, take, toBeat, poll, play, autob, pack, unpack, dictionary, here, pageready, TD3, degree, lift, follow, lead, roll };', c);
const X = c.X, TD3 = X.TD3;
const rnd = (a, b) => a + Math.floor(Math.random() * (b - a));
for (let r = 0; r < 300; r++) {                             // pack and back
  const p = TD3.emptyPattern([1, 7, 12, 16, 24, 64, 128][r % 7]); p.triplet = r % 3 === 0;
  for (let i = 0; i < p.length; i++) Object.assign(p.steps[i], [{ mode: 'rest' }, { mode: 'tie' }, { mode: 'note', note: rnd(24, 61), accent: !!rnd(0, 2), slide: !!rnd(0, 2) }][rnd(0, 3)]);
  if (r % 5 === 0) p.part = TD3.partLen(p);
  if (r % 2) { TD3.setFlag(p, 'mute', rnd(0, p.length), true); TD3.setFlag(p, 'lock', 0, true); TD3.setFlag(p, 'lock', p.length - 1, true); }
  TD3.normalize(p); assert.deepStrictEqual(JSON.parse(X.unpack(X.pack(JSON.stringify(p)))), JSON.parse(JSON.stringify(p)));
}
const p = TD3.emptyPattern(128); for (let i = 0; i < 128; i++) Object.assign(p.steps[i], { mode: 'note', note: 24 + i % 37 });
X.dictionary('d'); X.take({ 'td3.edit': JSON.stringify(p), 'td3.first': JSON.stringify(p) });
out.length = 0; X.toBeat();
const coll = out.filter(a => a[0] === 0); assert.strictEqual(coll.length, 768); assert.ok(out.some(a => a[1] === 'ticks' && a[2] === 768));
for (let i = 0; i < 128; i++) assert.strictEqual(coll[i * 6][2], 24 + i % 37);
X.take({ 'td3.vel': '{"n":70,"a":120,"rn":true,"nr":[20,40]}' }); out.length = 0; X.toBeat();      // RND: both ends in one number
assert.strictEqual(out.filter(a => a[0] === 0)[0][3], 20 + 128 * 40); X.take({ 'td3.vel': '{"n":70,"a":120}' });
X.autob(1); assert.ok(kept.state.length < 6000, 'short enough for the set: ' + kept.state.length);
// Auto: on the last step before the 1, once per bar, a longer pattern once per round and then all over it
const every = [];
for (const L of [8, 16, 32, 64, 128]) {
  const e = TD3.emptyPattern(L); for (let i = 0; i < L; i++) Object.assign(e.steps[i], { mode: 'note', note: 24 + i % 37 });
  X.autob(0); X.poll(120, 1, 0, 0); X.take({ 'td3.edit': JSON.stringify(e), 'td3.rnd': JSON.stringify({ mutate: { change: 60 } }) }); X.autob(1);
  const round = Math.max(96, L * 6), at = [], bars = new Set(); let was = X.st.edit.steps.map(s => JSON.stringify(s));
  for (let t = 0; t < round * 6; t += 2) {
    X.poll(120, 1, t * 20, t);
    const now = X.st.edit.steps.map(s => JSON.stringify(s)), d = now.map((s, i) => s !== was[i] ? i : -1).filter(i => i >= 0);
    if (d.length) { at.push(t); d.forEach(i => bars.add(i >> 4)); }
    was = now;
  }
  assert.deepStrictEqual(at, [1, 2, 3, 4, 5, 6].map(k => k * round - 6), L + ' steps: at ' + at);
  assert.strictEqual(bars.size, Math.ceil(L / 16), L + ' steps: every bar takes part');
  every.push(`${L} steps: every ${round / 96}`);
}
// Follow: the tables for the Max objects give what degree and lift say; off = nothing moves
const coll2 = { keys: new Map(), lifts: new Map() }; let now = null, grp = null;
const hear = f => { out.length = 0; f(); for (const a of out) if (a[0] === 1) { if (coll2[a[1]]) coll2[a[1]].set(a[2], a[3]); if (a[1] === 'degree') now = a[2]; if (a[1] === 'group') grp = a[2]; } return out.filter(a => a[1] === 'ask').map(a => a[2]); };
const play = (key, n) => { const d = key == null ? now : coll2.keys.get(key); if (d >= 0) now = d; return coll2.lifts.get(now % 16 * 128 + n) + (Math.floor(now / 16) - 20) * 12; };
const MAJOR = 0b101010110101;
const J = x => JSON.stringify(x);                       // the script's arrays come from another room
hear(() => { X.follow(2); X.lead(2, 1, MAJOR, 0, 3, 'x'); }); hear(() => X.follow(0));
assert.strictEqual(J(hear(() => X.follow(1))), '[1]'); assert.strictEqual(grp, 1);
for (let n = 24; n <= 60; n++) assert.strictEqual(play(65, n), n, 'no answer yet: nothing moves');
hear(() => X.lead(2, 5, MAJOR, 1, 2, 'x')); assert.strictEqual(play(null, 48), 48, 'the other group');
hear(() => X.lead(1, 0, MAJOR, 0, 0, 'Major'));
assert.strictEqual([48, 52, 55].map(n => play(65, n)).join(), '53,57,60'); assert.strictEqual(play(77, 48), 65); assert.strictEqual(play(61, 48), 65, 'a key outside the scale'); assert.strictEqual(play(60, 49), 49);
for (const [root, mask] of [[0, MAJOR], [9, 0b10010101101], [11, 4095], [3, 0b1001]]) {
  hear(() => X.lead(1, root, mask, 0, 0, 'x')); const s = [...Array(12).keys()].filter(i => mask >> i & 1);
  for (let k = 0; k < 128; k++) { const d = X.degree(k, root, s); if (d) for (let n = 24; n <= 60; n++) assert.strictEqual(play(k, n), X.lift(n, d[0] * s.length + d[1], root, s)); }
}
hear(() => X.lead(1, 2, MAJOR, 1, 4, 'Major')); assert.strictEqual(play(null, 50), 50 + 12 + 7, 'the degree that is valid now comes with the scale');
X.roll('new'); assert.ok(X.st.edit.steps.every(q => q.mode !== 'note' || MAJOR >> (q.note + 10) % 12 & 1), 'Randomize takes the scale of the Harmony device');
hear(() => X.follow(0)); assert.strictEqual(grp, 0); for (let n = 0; n < 128; n++) assert.strictEqual(play(null, n), n, 'off');
console.log('all passed: 128 steps, Auto in bars: ' + every.join(', '));
