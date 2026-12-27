const assert = require('assert');
const { FAMILIES, modeSteps, inScale, snap } = require('../web/v2/td3scale.js');
let failures = 0;
function test(name, fn) { try { fn(); console.log('ok   ' + name); } catch (e) { failures++; console.log('FAIL ' + name + '\n     ' + e.message); } }
const mode = (key, name) => { for (const g of FAMILIES.find(f => f.key === key).groups) { const i = g.modes.indexOf(name); if (i >= 0) return modeSteps(g.steps, i).join(' '); } throw new Error('no ' + name); };

test('every mode has a name, starts on its tonic and rises', () => {
  for (const f of FAMILIES) for (const g of f.groups) {
    assert.strictEqual(g.modes.length, g.steps.length, f.name);
    g.modes.forEach((_, i) => { const s = modeSteps(g.steps, i); assert.strictEqual(s[0], 0); for (let k = 1; k < s.length; k++) assert.ok(s[k] > s[k - 1]); });
  }
});
test('well known modes', () => {
  assert.strictEqual(mode('dia', 'Dorian'), '0 2 3 5 7 9 10');
  assert.strictEqual(mode('dia', 'Aeolian (minor)'), '0 2 3 5 7 8 10');
  assert.strictEqual(mode('harm', 'Phrygian dominant'), '0 1 4 5 7 8 10');
  assert.strictEqual(mode('harm', 'Ultralocrian'), '0 1 3 4 6 8 9');
  assert.strictEqual(mode('mel', 'Altered'), '0 1 3 4 6 8 10');
  assert.strictEqual(mode('mel', 'Lydian dominant'), '0 2 4 6 7 9 10');
  assert.strictEqual(mode('dbl', 'Hungarian minor'), '0 2 3 6 7 8 11');
  assert.strictEqual(mode('dbl', 'Locrian ♭♭3 ♭♭7'), '0 1 2 5 6 8 9');
  assert.strictEqual(mode('pent', 'Minor pentatonic'), '0 3 5 7 10');
  assert.strictEqual(mode('pent', 'Iwato'), '0 1 5 6 10');
  assert.strictEqual(mode('pent', 'In (Sakura)'), '0 1 5 7 8');
  assert.strictEqual(mode('pent', 'Chinese'), '0 4 6 7 11');
});
test('snap: nearest note, lower one when equal, always in the scale and in range', () => {
  const minor = [0, 2, 3, 5, 7, 8, 10];
  assert.strictEqual(snap(40, 0, minor, 24, 60), 39);          // E -> D# in C minor
  assert.strictEqual(snap(39, 0, minor, 24, 60), 39);
  assert.strictEqual(snap(37, 0, minor, 24, 60), 36);          // C# between C and D
  assert.strictEqual(snap(24, 1, [0], 24, 60), 25);            // nothing below C1
  for (const f of FAMILIES) for (const g of f.groups) for (let m = 0; m < g.steps.length; m++) for (let t = 0; t < 12; t++) for (let n = 24; n <= 60; n++) {
    const s = modeSteps(g.steps, m), r = snap(n, t, s, 24, 60);
    assert.ok(r >= 24 && r <= 60 && inScale(r, t, s));
  }
});
console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
