// td3seq.js without Max: long patterns (up to 128 steps), what the set keeps, Auto bar by bar. node m4l/td3seq.test.js
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const web = path.join(__dirname, '..', 'web'), read = f => fs.readFileSync(f, 'utf8');
let src = '';
for (const [n, f] of [['TD3', 'td3core.js'], ['TD3RANDOM', 'v2/td3random.js'], ['TD3SCALE', 'v2/td3scale.js'], ['TD3SYNC', 'v2/td3sync.js']])
  src += `const ${n} = (function () { const module = { exports: {} }, window = {};\n${read(path.join(web, f))}\nreturn module.exports; })();\n`;
const out = [], kept = {};
const c = vm.createContext({ console, outlet: (...a) => out.push(a), Dict: function () { this.get = k => kept[k]; this.set = (k, v) => { kept[k] = v; }; }, File: function () { this.isopen = false; } });
vm.runInContext(src + read(path.join(__dirname, 'td3seq.js')) + '\nthis.X = { st, au, take, toBeat, poll, play, autob, pack, unpack, dictionary, here, pageready, TD3 };', c);
const X = c.X, TD3 = X.TD3;
const rnd = (a, b) => a + Math.floor(Math.random() * (b - a));
for (let r = 0; r < 300; r++) {                             // pack and back
  const p = TD3.emptyPattern([1, 7, 12, 16, 24, 64, 128][r % 7]); p.triplet = r % 3 === 0;
  for (let i = 0; i < p.length; i++) Object.assign(p.steps[i], [{ mode: 'rest' }, { mode: 'tie' }, { mode: 'note', note: rnd(24, 61), accent: !!rnd(0, 2), slide: !!rnd(0, 2) }][rnd(0, 3)]);
  TD3.normalize(p); assert.deepStrictEqual(JSON.parse(X.unpack(X.pack(JSON.stringify(p)))), JSON.parse(JSON.stringify(p)));
}
const p = TD3.emptyPattern(128); for (let i = 0; i < 128; i++) Object.assign(p.steps[i], { mode: 'note', note: 24 + i % 37 });
X.dictionary('d'); X.take({ 'td3.edit': JSON.stringify(p), 'td3.first': JSON.stringify(p) });
out.length = 0; X.toBeat();
const coll = out.filter(a => a[0] === 0); assert.strictEqual(coll.length, 768); assert.ok(out.some(a => a[1] === 'ticks' && a[2] === 768));
for (let i = 0; i < 128; i++) assert.strictEqual(coll[i * 6][2], 24 + i % 37);
X.autob(1); assert.ok(kept.state.length < 6000, 'short enough for the set: ' + kept.state.length);
// Auto: the bar that comes next, once per bar, all eight in turn
const bars = []; let was = JSON.stringify(X.st.edit.steps);
for (let t = 0; t < 768 * 3; t += 2) {
  X.poll(120, 1, t * 20, t);
  const now = X.st.edit.steps.map(s => JSON.stringify(s)), old = JSON.parse(was).map(s => JSON.stringify(s)), d = now.map((s, i) => s !== old[i] ? i : -1).filter(i => i >= 0);
  if (d.length) { const b = Math.floor(((t + 6) % 768) / 96); assert.ok(d.every(i => i >> 4 === b), `tick ${t}: steps ${d}`); bars.push(b); }
  was = JSON.stringify(X.st.edit.steps);
}
assert.ok(bars.length >= 20 && new Set(bars).size === 8, 'bars ' + bars);
console.log('all passed: 128 steps, set ' + kept.state.length + ' letters, Auto changed bars ' + bars.join(' '));
