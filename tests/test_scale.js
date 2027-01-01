const assert = require('assert');
const { FAMILIES, ROWS, choices, buttons, inScale, snap } = require('../web/v2/td3scale.js');
let failures = 0;
function test(name, fn) { try { fn(); console.log('ok   ' + name); } catch (e) { failures++; console.log('FAIL ' + name + '\n     ' + e.message); } }
const mode = (key, name) => { for (const g of FAMILIES.find(f => f.key === key).groups) { const c = choices(g).find(x => x.name === name); if (c) return c.steps.join(' '); } throw new Error('no ' + name); };

test('every mode has a name, starts on its tonic and rises', () => {
  for (const f of FAMILIES) for (const g of f.groups) {
    if (g.modes) assert.strictEqual(g.modes.length, g.steps.length, f.name);
    choices(g).forEach(({ steps: s }) => { assert.strictEqual(s[0], 0); for (let k = 1; k < s.length; k++) assert.ok(s[k] > s[k - 1]); });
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
  assert.strictEqual(mode('pent', 'Major pentatonic'), '0 2 4 7 9');
  assert.strictEqual(mode('pent', 'Blues minor'), '0 3 5 8 10');
  assert.strictEqual(mode('pent', 'Suspended (Egyptian)'), '0 2 5 7 10');
  assert.strictEqual(mode('pent', 'Scottish (blues major)'), '0 2 5 7 9');
  assert.strictEqual(mode('ind', 'Hamsadhwani (cry of the swan)'), '0 2 4 7 11');
  assert.strictEqual(mode('ind', 'Malkauns'), '0 3 5 8 10');
  assert.strictEqual(mode('mixp', 'Mixolydian pentatonic'), '0 4 5 7 10');
  for (const n of ['Mixolydian', 'Locrian', 'Ionian', 'Dorian', 'Lydian']) {   // each one lies inside its church mode
    const full = mode('dia', n === 'Ionian' ? 'Ionian (major)' : n).split(' ');
    assert.ok(mode('mixp', n + ' pentatonic').split(' ').every(x => full.includes(x)), n);
  }
  assert.strictEqual(mode('bali', 'Bali (Bati major)'), '0 4 5 7 11');
  assert.strictEqual(mode('bali', 'Pelog (Phrygian)'), '0 1 3 7 8');
  for (const [b, d] of [['Pelog (Phrygian)', 'Phrygian'], ['Bali Lydian', 'Lydian'], ['Bali Mixolydian', 'Mixolydian'], ['Bali Locrian', 'Locrian']])
    assert.ok(mode('bali', b).split(' ').every(x => mode('dia', d).split(' ').includes(x)), b);
  assert.strictEqual(mode('eth', 'Anchihoye'), '0 1 5 6 9');
  assert.strictEqual(mode('blues', 'Minor blues'), '0 3 5 6 7 10');
  assert.strictEqual(mode('blues', 'Major blues'), '0 2 3 4 7 9');
  for (const [b, k, d] of [['Bebop dominant', 'dia', 'Mixolydian'], ['Bebop major', 'dia', 'Ionian (major)'], ['Bebop Dorian', 'dia', 'Dorian'],
    ['Bebop melodic minor', 'mel', 'Melodic minor'], ['Bebop harmonic minor', 'harm', 'Harmonic minor'], ['Bebop half-diminished', 'dia', 'Locrian'], ['Bebop Dorian ♮7', 'dia', 'Dorian']]) {   // its scale and one note more
    const s = mode('bebop', b).split(' ');
    assert.strictEqual(s.length, 8, b); assert.ok(mode(k, d).split(' ').every(x => s.includes(x)), b);
  }
});
test('Purvi, Todi, Manaranjani', () => {
  assert.strictEqual(mode('purvi', 'Purvi thaat'), '0 1 4 6 7 8 11'); assert.strictEqual(mode('purvi', 'Chromatic Dorian'), '0 1 2 5 7 8 9');
  assert.strictEqual(mode('todi', 'Todi thaat'), '0 1 3 6 7 8 11'); assert.strictEqual(mode('goa', 'Manaranjani Phrygian dominant'), '0 1 4 7 10');
  for (const d of ['Phrygian dominant', 'Lydian ♯2', 'Ultralocrian', 'Locrian ♮6', 'Dorian ♯4'])
    assert.ok(mode('goa', 'Manaranjani ' + d).split(' ').every(x => mode('harm', d).split(' ').includes(x)), d);
});
test('every family and every scale has one button', () => {
  assert.deepStrictEqual(ROWS.flat().sort(), FAMILIES.map(f => f.key).sort());
  for (const f of FAMILIES) for (const g of f.groups) assert.deepStrictEqual(buttons(g).map(b => b.d).sort((a, b) => a - b), choices(g).map((_, d) => d), f.name);
  assert.deepStrictEqual(buttons(FAMILIES.find(f => f.key === 'bebop').groups[0]).map(b => b.short), ['dominant', 'major', 'Dorian', 'Dorian ♮7', 'melodic minor', 'harmonic minor', 'half-diminished', '7♭5']);
});
test('scales saved before keep their place', () => {
  const at = (k, d) => choices(FAMILIES.find(f => f.key === k).groups[0])[d].steps.join(' ');
  assert.deepStrictEqual([0, 1, 2, 3, 4].map(d => at('blues', d)), ['0 3 5 6 7 10', '0 2 3 4 7 9', '0 2 3 5 6 9 10', '0 2 3 5 6 7 9 10', '0 2 3 4 5 6 7 9 10']);
  assert.deepStrictEqual([2, 3, 4, 5].map(d => at('bebop', d)), ['0 2 3 4 5 7 9 10', '0 2 3 5 7 8 9 11', '0 2 3 5 7 8 10 11', '0 1 3 5 6 7 8 10']);
});
test('no scale is offered twice in one tab', () => {
  for (const f of FAMILIES) { const all = f.groups.flatMap(g => choices(g).map(c => c.steps.join())); assert.strictEqual(new Set(all).size, all.length, f.name); }
});
test('snap: nearest note, lower one when equal, always in the scale and in range', () => {
  const minor = [0, 2, 3, 5, 7, 8, 10];
  assert.strictEqual(snap(40, 0, minor, 24, 60), 39);          // E -> D# in C minor
  assert.strictEqual(snap(39, 0, minor, 24, 60), 39);
  assert.strictEqual(snap(37, 0, minor, 24, 60), 36);          // C# between C and D
  assert.strictEqual(snap(24, 1, [0], 24, 60), 25);            // nothing below C1
  for (const f of FAMILIES) for (const g of f.groups) for (const { steps: s } of choices(g)) for (let t = 0; t < 12; t++) for (let n = 24; n <= 60; n++) {
    const r = snap(n, t, s, 24, 60);
    assert.ok(r >= 24 && r <= 60 && inScale(r, t, s));
  }
});
console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
