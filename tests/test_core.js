// node tests/test_core.js — simulates TD-3 MIDI OUT (clock + notes) and checks the rebuild.
'use strict';
const assert = require('assert');
const TD3 = require('../web/td3core.js');

let failures = 0;
function test(name, fn) {
  try { fn(); console.log('ok   ' + name); }
  catch (e) { failures++; console.log('FAIL ' + name + '\n     ' + (e && e.message)); }
}

function pat(len, spec) {
  // spec: array of strings: 'C3', 'C3A', 'C3S', 'C3AS', '-' tie, '.' rest
  const p = TD3.emptyPattern(len);
  const names = { C: 0, 'C#': 1, D: 2, 'D#': 3, E: 4, F: 5, 'F#': 6, G: 7, 'G#': 8, A: 9, 'A#': 10, B: 11 };
  spec.forEach((t, i) => {
    const s = p.steps[i];
    if (t === '.') return;
    if (t.startsWith('-')) { s.mode = 'tie'; s.slide = t.includes('S'); return; }
    const m = /^([A-G]#?)(\d)(A?)(S?)$/.exec(t);
    s.mode = 'note'; s.note = names[m[1]] + (Number(m[2]) + 1) * 12; s.accent = !!m[3]; s.slide = !!m[4];
  });
  return TD3.normalize(p);
}

// Simulate the device: turns a pattern into a MIDI byte stream for `loops` loops.
function simulate(p, loops, opts) {
  opts = opts || {};
  const tps = TD3.TICKS_PER_STEP;
  const ev = TD3.playEvents(p, { gate: 0.5, velNormal: 90, velAccent: 127 });
  const timeline = []; // [tick, order, bytes]
  for (let l = 0; l < loops; l++) {
    for (const e of ev) {
      const t = (l * p.length + e.step + e.frac) * tps + (opts.jitter || 0);
      timeline.push([t, e.type === 'off' ? 0 : 1, e.type === 'on' ? [0x90, e.note, e.vel] : [0x80, e.note, 0]]);
    }
  }
  const total = loops * p.length * tps + 2;
  for (let k = 0; k < total; k++) timeline.push([k, -1, [0xF8]]);
  timeline.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out = opts.noStart ? [] : [[0xFA]];
  for (const t of timeline) {
    if (opts.dropBefore && t[0] < opts.dropBefore) continue;
    out.push(t[2]);
  }
  return out;
}

function capture(p, loops, opts) {
  let got = null, info = null;
  const c = new TD3.Capture({ onPattern: (x, i) => { got = x; info = i; } });
  for (const m of simulate(p, loops, opts)) c.feed(m);
  return { got, info, c };
}

function show(p) { return p.steps.slice(0, p.length).map(TD3.stepSig).join(' '); }

test('plain 16-step pattern with rests and accents', () => {
  const p = pat(16, ['C2', '.', 'C3A', '.', 'D#2', 'D#2', '.', 'G2A', 'C2', '.', 'A#2', '.', 'C2', 'F2', '.', 'G2']);
  const { got, info } = capture(p, 3);
  assert.strictEqual(info.length, 16);
  assert.strictEqual(show(got), show(p));
});

test('slide to a different pitch and ties', () => {
  const p = pat(16, ['C2S', 'C3', '-', '.', 'D#2AS', 'G2', '.', '.', 'C2', '-', '-S', 'C3A', '.', 'F2', 'F2', 'G2S']);
  const { got } = capture(p, 3);
  assert.strictEqual(show(got), show(p));
});

test('slide into same pitch is read as tie (identical on MIDI)', () => {
  const p = pat(16, ['C2S', 'C2', '.', 'D2', '.', '.', '.', '.', '.', '.', '.', '.', '.', '.', '.', '.']);
  const { got } = capture(p, 3);
  assert.strictEqual(got.steps[1].mode, 'tie');
  assert.strictEqual(got.steps[1].note, p.steps[0].note);
});

test('same-pitch slide across the loop end: length still found, step 1 reads as tie', () => {
  const p = pat(16, ['C2', 'C3', '-', '.', 'D#2AS', 'G2', '.', '.', 'C2', '.', 'A#2', '.', 'C3', '.', 'F2', 'C2S']);
  const { got, info } = capture(p, 3);
  assert.strictEqual(info.length, 16);
  assert.strictEqual(info.confirmed, true);
  assert.strictEqual(got.steps[0].mode, 'tie');
});

test('length stays confirmed at every step once two loops are in (slides at the newest step)', () => {
  const p = pat(16, ['C2S', 'C3', '-', '.', 'D#2AS', 'G2', '.', '.', 'C2', '-', '-S', 'C3A', '.', 'F2', 'F2', 'G2S']);
  const bad = [];
  const c = new TD3.Capture({ onStep: (i, abs) => { if (abs > 34 && !(c.lastInfo && c.lastInfo.confirmed)) bad.push(abs); } });
  for (const m of simulate(p, 5)) c.feed(m);
  assert.deepStrictEqual(bad, []);
});

test('length 7 detected', () => {
  const p = pat(7, ['C2', 'D2', '.', 'G2A', 'C3S', 'A#2', '.']);
  const { got, info } = capture(p, 4);
  assert.strictEqual(info.length, 7);
  assert.strictEqual(show(got), show(p));
});

test('timing jitter of one tick early is tolerated', () => {
  const p = pat(16, ['C2', '.', 'C3A', '.', 'D#2', 'D#2', '.', 'G2A', 'C2', '.', 'A#2', '.', 'C2', 'F2', '.', 'G2']);
  const { got } = capture(p, 3, { jitter: -1 });
  assert.strictEqual(show(got), show(p));
});

test('playback of a same-pitch slide merges into one held note', () => {
  const p = pat(4, ['C2S', 'C2', '.', '.']);
  const ev = TD3.playEvents(p);
  assert.deepStrictEqual(ev.map(e => e.type + e.step), ['on0', 'off1']);
});

test('SysEx encode/decode round trip (default codec)', () => {
  const p = pat(16, ['C2S', 'C3', '-', '.', 'D#2AS', 'G2', '.', '.', 'C2', '-', '-S', 'C3A', '.', 'F2', 'F2', 'G2S']);
  const d = TD3.encodeDump(p, 2, 10);
  assert.ok(TD3.isPatternDump(d));
  assert.strictEqual(d.length, 123);
  const back = TD3.decodeDump(d).pattern;
  assert.strictEqual(show(back), show(p));
  assert.deepStrictEqual(TD3.requestPattern(2, 10), [0xF0, 0, 0x20, 0x32, 0, 1, 0x0A, 0x77, 2, 10, 0xF7]);
});

test('calibration finds the codec a dump was written with', () => {
  const p = pat(16, ['C2S', 'C3', '-', '.', 'D#2AS', 'G2', '.', '.', 'C2', '-', '-S', 'C3A', '.', 'F2', 'F2', 'G2S']);
  const codec = { packed: false, bitOrder: 1, tieMeansHold: false, restMeansRest: true, pitchOffset: 24 };
  const d = TD3.encodeDump(p, 0, 0, codec);
  const best = TD3.calibrate(d, p);
  assert.strictEqual(best.score, 1);
  const back = TD3.decodeDump(d, best.codec).pattern;
  assert.strictEqual(show(back), show(p));
});

// A real dump from the user's TD-3 (reply for group 03, slot 0f).
const REAL = ('f0 00 20 32 00 01 0a 78 03 0f 00 00 02 00 00 0c 02 0b 02 08 01 0d 00 0d 01 09 02 01 00 0e 02 0f 01 01 01 04 03 00 01 06 01 02 02 0b ' +
  '00 00 00 00 00 00 00 01 ' + '00 '.repeat(24) + '00 00 00 00 00 00 00 01 ' + '00 '.repeat(24) +
  '00 00 01 00 00 00 05 0f 06 07 00 00 00 08 f7').trim().split(/\s+/).map(h => parseInt(h, 16));

test('real TD-3 dump: layout as expected (123 bytes, length 16, accent+slide on entry 4)', () => {
  assert.strictEqual(REAL.length, 123);
  assert.ok(TD3.isPatternDump(REAL));
  const raw = TD3.parseDumpRaw(REAL);
  assert.strictEqual(raw.length, 16);
  assert.deepStrictEqual(raw.pitch, [32, 12, 43, 40, 29, 13, 25, 33, 14, 47, 17, 20, 48, 22, 18, 43]);
  assert.strictEqual(raw.accent.indexOf(1), 3);
  assert.strictEqual(raw.slide.indexOf(1), 3);
});

test('real dump: every codec variant decodes; re-encode keeps header bytes 00 00', () => {
  for (const packed of [true, false]) for (const bitOrder of [0, 1]) for (const tieMeansHold of [true, false]) {
    const codec = { packed, bitOrder, tieMeansHold, restMeansRest: true, pitchOffset: 24 };
    const p = TD3.decodeDump(REAL, codec).pattern;
    assert.strictEqual(p.length, 16);
    const out = TD3.encodeDump(p, REAL[8], REAL[9], codec, [REAL[10], REAL[11]]);
    assert.deepStrictEqual(out.slice(0, 12), REAL.slice(0, 12));
    assert.strictEqual(out.length, 123);
  }
});

// IV/4/A from the user's TD-3; its capture matched 100 % with the default codec.
const IV4A = ('f0 00 20 32 00 01 0a 78 03 03 00 00 02 04 01 08 01 08 01 01 00 0c 02 08 02 00 01 01 01 08 00 0c 02 00 02 04 00 0c 02 0b 01 08 01 0b ' +
  '00 00 00 00 00 01 00 00 00 00 00 00 00 01 00 00 00 01 00 00 00 00 00 01 00 00 00 00 00 01 00 00 00 01 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00 01 ' +
  '00 00 00 01 00 01 00 01 00 01 00 01 00 00 00 00 01 00 00 00 07 0f 07 0f 00 00 00 00 f7').split(' ').map(h => parseInt(h, 16));

test('real dump IV/4/A decodes with the default codec as captured', () => {
  assert.strictEqual(IV4A.length, 123);
  const p = TD3.decodeDump(IV4A).pattern;
  assert.strictEqual(show(p), 'n48S n36 n36A n29 n24S n52 n44A t44A n29 n36AS n24 n44S n48AS n24S n55 t55S');
});

test('real dump IV/4/A: encode(decode) gives the same bytes', () => {
  const p = TD3.decodeDump(IV4A).pattern;
  const out = TD3.encodeDump(p, 3, 3, undefined, [0, 0], IV4A);
  // unused pitch entries (after the last note) are not stored in the pattern: compare the rest
  const diff = [];
  for (let i = 0; i < 123; i++) if (out[i] !== IV4A[i]) diff.push(i);
  assert.deepStrictEqual(diff, [], 'differs at ' + diff.join(','));
});

test('rotate: step r becomes step 1, ties and slides move along', () => {
  const p = pat(8, ['C2S', 'D2', '-', '.', 'E2A', '-S', 'G2', '.']);
  assert.strictEqual(show(TD3.rotate(p, 2)), show(pat(8, ['-', '.', 'E2A', '-S', 'G2', '.', 'C2S', 'D2'])));
  assert.strictEqual(show(TD3.rotate(TD3.rotate(p, 3), 5)), show(p));
});

test('TD-3 not started by MIDI: capture starts mid-pattern, calibration finds codec and rotation', () => {
  const p = pat(16, ['C2S', 'C3', '-', '.', 'D#2AS', 'G2', '.', '.', 'C2', '-', '-S', 'C3A', '.', 'F2', 'F2', 'G2S']);
  const codec = { packed: true, bitOrder: 0, tieMeansHold: false, restMeansRest: true, pitchOffset: 12 };
  const dump = TD3.encodeDump(p, 3, 3, codec, [0, 0]);
  // join while it runs: no Start, first 5 steps and a bit missed
  const { got, info } = capture(p, 5, { noStart: true, dropBefore: 5 * 6 + 3 });
  assert.strictEqual(info.length, 16);
  assert.notStrictEqual(show(got), show(p));          // rotated as captured
  const best = TD3.calibrate(dump, got);
  assert.strictEqual(best.score, 1);
  assert.strictEqual(show(TD3.rotate(got, best.rot)), show(p));
  const m = TD3.matchRotated(got, TD3.decodeDump(dump, codec).pattern);
  assert.strictEqual(m.score, 1);
  assert.strictEqual(m.rot, best.rot);
});

test('same-pitch slide in the dump matches the capture (heard as tie) at 100 %', () => {
  const p = pat(16, ['C2', 'C3S', 'C3', '.', 'D#2AS', 'G2', '.', 'G2S', 'G2', '.', 'A#2', '.', 'C3', '.', 'F2', 'G2']);
  const dump = TD3.encodeDump(p, 1, 0, undefined, [0, 0]);
  const { got } = capture(p, 3);
  assert.notStrictEqual(show(got), show(p));
  assert.strictEqual(TD3.matchScore(got, TD3.decodeDump(dump).pattern), 1);
  assert.strictEqual(TD3.calibrate(dump, got).score, 1);
});

// Diagnosis 3 (2026-11-25 17:16): TD-3 playing IV/4/A, not started by MIDI.
const DIAG3_RAW = 'n29 n24S n52 n36 n58 n29 n36AS n24 n44S n48AS n24 t24 r n48S n36 n36AS';
const DIAG3_IV4A = 'f0 00 20 32 00 01 0a 78 03 03 00 00 02 04 01 08 01 08 01 01 00 0c 02 08 01 08 02 0e 01 01 01 08 00 0c 02 00 02 04 00 0c 01 08 01 08 00 00 00 00 00 01 00 00 00 00 00 00 00 00 00 00 00 00 00 01 00 00 00 00 00 01 00 00 00 00 00 00 00 01 00 00 00 01 00 00 00 01 00 00 00 00 00 00 00 00 00 01 00 00 00 01 00 01 00 01 00 00 00 00 00 00 01 00 00 00 0f 0f 03 0f 00 00 0c 00 f7'.split(' ').map(h => parseInt(h, 16));
function fromSigs(str) {
  const sigs = str.split(' '), p = TD3.emptyPattern(sigs.length);
  sigs.forEach((g, i) => {
    const s = p.steps[i];
    if (g === 'r') return;
    const m = /^([nt])(\d+)(A?)(S?)$/.exec(g);
    s.mode = m[1] === 'n' ? 'note' : 'tie'; s.note = Number(m[2]); s.accent = !!m[3]; s.slide = !!m[4];
  });
  return TD3.normalize(p);
}

test('real hardware: slide into a rest plays as tie; IV/4/A found at 100 % with rotation 13', () => {
  const dec = TD3.decodeDump(DIAG3_IV4A).pattern;
  assert.ok(show(dec).endsWith('n24S r r'), show(dec));
  const m = TD3.matchRotated(fromSigs(DIAG3_RAW), dec);
  assert.deepStrictEqual(m, { score: 1, rot: 13 });
});

// Diagnosis 4 (2026-11-25 19:10): TD-3 playing IV/5/A, not started by MIDI. Steps 13-14 of
// the slot are "t36S n36AS": same-pitch slide into an accented note. The TD-3 sends the
// accented note anew and does not send its slide into step 15.
// as the capture reads it now (the held C2 before the same-pitch note slides)
const DIAG4_RAW = 'n60S n36S n48 n36A n24 t24S n37 n48S n36 t36S n36A n50 n44AS n36AS n48 n53AS';
const DIAG5_RAW = 't24S n37 n48S n36 t36S n36 n50 n44AS n36AS n48 n53AS n60S n36S n48 n36A n24';
const DIAG4_IV5A = 'f0 00 20 32 00 01 0a 78 03 04 00 00 01 08 02 04 02 09 03 00 01 08 02 04 01 08 00 0c 01 09 02 04 01 08 01 08 02 06 02 00 02 04 03 00 00 01 00 00 00 01 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00 00 00 01 00 00 00 01 00 00 00 00 00 01 00 00 00 01 00 01 00 01 00 00 00 00 00 01 00 00 00 01 00 01 00 01 00 00 00 01 00 01 00 00 00 00 01 00 00 00 0f 0f 0e 0e 00 00 00 00 f7'.split(' ').map(h => parseInt(h, 16));

test('real hardware: same-pitch slide into an accented note; IV/5/A found at 100 % with rotation 13', () => {
  const dec = TD3.decodeDump(DIAG4_IV5A).pattern;
  assert.ok(show(dec).includes('t36S n36AS n50'), show(dec));
  assert.deepStrictEqual(TD3.matchRotated(fromSigs(DIAG4_RAW), dec), { score: 1, rot: 13 });
  // diagnosis 5 (19:42): the same slot with the accent on step 14 removed
  const dec5 = TD3.clonePattern(dec); dec5.steps[13].accent = false;
  assert.deepStrictEqual(TD3.matchRotated(fromSigs(DIAG5_RAW), dec5), { score: 1, rot: 8 });
  // and IV/4/A still matches
  assert.deepStrictEqual(TD3.matchRotated(fromSigs(DIAG3_RAW), TD3.decodeDump(DIAG3_IV4A).pattern), { score: 1, rot: 13 });
});

test('capture: TD-3 same-pitch slide (new note-on while the note still sounds) reads as slide', () => {
  // hardware shape (IV/5/A): C2 held over two steps, a second C2 note-on arrives before the
  // first is released, then a normal D3. 4-step loop, 4 loops.
  const tl = [];
  for (let l = 0; l < 4; l++) {
    const b = l * 24;
    tl.push([b, 1, [0x90, 36, 80]], [b + 12, 1, [0x90, 36, 80]], [b + 15.5, 0, [0x80, 36, 0]],
            [b + 18, 1, [0x90, 50, 80]], [b + 21.5, 0, [0x80, 50, 0]]);
  }
  for (let k = 0; k < 4 * 24 + 2; k++) tl.push([k, -1, [0xF8]]);
  tl.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let got = null;
  const c = new TD3.Capture({ onPattern: x => { got = x; } });
  c.feed([0xFA]); for (const e of tl) c.feed(e[2]);
  assert.strictEqual(show(got), 'n36 t36S n36 n50');
});

// ---------- linked patterns ----------
const PA = pat(16, ['C2', 'C3S', 'D3', '.', 'D#2AS', 'G2', '.', 'G2', 'A#2', '.', 'C3', '.', 'F2', '.', 'G2', 'C2A']);
const PB = pat(16, ['F2A', '.', 'F3', 'F2', '.', 'G#2S', 'C3', '.', 'A#2', 'A#2', '.', 'C3A', 'D#3', '.', 'F2', '.']);
const P8a = pat(8, ['C2A', 'C3', '.', 'D#2S', 'F2', '.', 'G2', 'C2']);
const P8b = pat(8, ['G2', '.', 'G3', 'F2A', '.', 'D#2', 'C2S', 'D2']);
function slotList(entries) { return entries.map(([g, p, q]) => ({ g, p, pattern: TD3.decodeDump(TD3.encodeDump(q, g, p, undefined, [0, 0])).pattern })); }
const gp = s => ({ g: s.g, p: s.p });
const filler = (seed) => pat(16, Array.from({ length: 16 }, (_, i) => ['C2', 'D2', '.', 'E2', 'G2A', 'A2S', '.', 'C3'][(i * 7 + seed) % 8]));

test('capture: two linked 16-step patterns are found as one 32-step loop', () => {
  const chain = TD3.joinChain([PA, PB]);
  const { got, info } = capture(chain, 3);
  assert.strictEqual(info.length, 32);
  assert.strictEqual(show(got), show(chain));
});

test('capture: a single 16-step pattern is still confirmed as 16 (not as a longer loop)', () => {
  const { info } = capture(PA, 3);
  assert.strictEqual(info.length, 16);
  assert.strictEqual(info.confirmed, true);
});

test('chain search: 2 x 16 in adjacent slots, capture started mid-chain', () => {
  const slots = slotList([[3, 3, filler(1)], [3, 4, PA], [3, 5, PB], [3, 6, filler(2)], [1, 0, PB], [1, 1, PA]]);
  const raw = TD3.rotate(TD3.joinChain([PA, PB]), 21);       // heard from chain step 22 on
  const m = TD3.findChain(raw, slots);
  assert.strictEqual(m.score, 1);
  assert.strictEqual(m.n, 2);
  assert.deepStrictEqual(m.slots.map(gp), [{ g: 3, p: 4 }, { g: 3, p: 5 }]);
  assert.strictEqual(m.rot, 32 - 21);
});

test('chain search: two linked 8-step patterns vs one 16-step pattern', () => {
  const slots = slotList([[0, 2, P8a], [0, 3, P8b], [0, 4, PA]]);
  const raw = TD3.rotate(TD3.joinChain([P8a, P8b]), 3);
  const m = TD3.findChain(raw, slots);
  assert.strictEqual(m.score, 1);
  assert.strictEqual(m.n, 2);
  assert.deepStrictEqual(m.slots.map(gp), [{ g: 0, p: 2 }, { g: 0, p: 3 }]);
  // a real 16-step pattern stays one pattern
  const m1 = TD3.findChain(TD3.rotate(PA, 5), slots);
  assert.strictEqual(m1.n, 1);
  assert.deepStrictEqual(m1.slots.map(gp), [{ g: 0, p: 4 }]);
});

test('chain search: linked patterns never cross from A to B', () => {
  const slots = slotList([[2, 7, PA], [2, 8, PB]]);          // 2/8/A and 2/1/B
  const m = TD3.findChain(TD3.joinChain([PA, PB]), slots);
  assert.ok(!m || m.score < 1);
});

test('chain search: mixed lengths, 16 + 8 + 8', () => {
  const slots = slotList([[1, 4, filler(3)], [1, 5, PA], [1, 6, P8a], [1, 7, P8b], [1, 8, PB]]);
  const raw = TD3.rotate(TD3.joinChain([PA, P8a, P8b]), 13);
  const m = TD3.findChain(raw, slots, { minPieces: 2 });
  assert.strictEqual(m.score, 1);
  assert.strictEqual(m.n, 3);
  assert.deepStrictEqual(m.slots, [{ g: 1, p: 5, off: 0, len: 16 }, { g: 1, p: 6, off: 16, len: 8 }, { g: 1, p: 7, off: 24, len: 8 }]);
  assert.strictEqual(show(TD3.rotate(raw, m.rot)), show(TD3.joinChain([PA, P8a, P8b])));
});

test('chain search: mixed lengths, 8 + 16', () => {
  const slots = slotList([[2, 1, P8b], [2, 2, PB], [2, 3, PA]]);
  const raw = TD3.rotate(TD3.joinChain([P8b, PB]), 5);
  const m = TD3.findChain(raw, slots, { minPieces: 2 });
  assert.strictEqual(m.score, 1);
  assert.deepStrictEqual(m.slots.map(s => [s.p, s.len]), [[1, 8], [2, 16]]);
});

test('capture: an 8-step pattern reports period 8; the slot found last keeps it at 8', () => {
  const { info } = capture(P8a, 5);
  assert.strictEqual(info.length, 16);          // sounds like 16 with two equal halves
  assert.strictEqual(info.period, 8);
  let got = null, inf = null;
  const c = new TD3.Capture({ onPattern: (x, i) => { got = x; inf = i; } });
  c.lengthHint = 8;
  for (const m of simulate(P8a, 5)) c.feed(m);
  assert.strictEqual(inf.length, 8);
  assert.strictEqual(show(got), show(P8a));
});

test('repeatTo: 8-step capture as 16 and back', () => {
  const r16 = TD3.repeatTo(P8a, 16);
  assert.strictEqual(show(TD3.chainPiece(r16, 8, 8)), show(P8a));
  assert.strictEqual(show(TD3.repeatTo(r16, 8, 8)), show(P8a));
  assert.strictEqual(TD3.matchRotated(TD3.repeatTo(TD3.rotate(r16, 3), 8, 8), P8a).score, 1);
});

test('SynthTribe .sqs: 64 dumps in, the same 64 out', () => {
  const dumps = [];
  for (let g = 0; g < 4; g++) for (let p = 0; p < 16; p++) dumps.push(Array.from(TD3.encodeDump(filler(g * 16 + p), g, p, undefined, [0, p ? 1 : 0])));
  const f = TD3.buildSqs(dumps, '1.3.7');
  assert.strictEqual(f.length, 30 + 64 * 124);               // as SynthTribe writes it
  assert.ok(TD3.isSqs(f));
  const r = TD3.parseSqs(f);
  assert.strictEqual(r.device, 'TD-3');
  assert.strictEqual(r.firmware, '1.3.7');
  assert.deepStrictEqual(r.dumps, dumps);
});

test('chain piece / join round trip', () => {
  const chain = TD3.joinChain([PA, PB]);
  assert.strictEqual(show(TD3.chainPiece(chain, 0, 16)), show(PA));
  assert.strictEqual(show(TD3.chainPiece(chain, 16, 16)), show(PB));
});

test('playback: slide into a rest holds the note through the rest step', () => {
  const p = pat(4, ['C2S', '.', 'D2', '.']);
  const ev = TD3.playEvents(p, { gate: 0.5 });
  assert.deepStrictEqual(ev.filter(e => e.note === p.steps[0].note).map(e => e.type + (e.step + e.frac)), ['on0', 'off1.5']);
});

test('a tie right after a rest stays a rest; ties at the loop start hold the last note', () => {
  const p = pat(8, ['C2', '.', '-', 'D2', '.', '.', 'E2', 'F2']);
  assert.strictEqual(show(p), 'n36 r r n38 r r n40 n41');
  const q = pat(4, ['-', 'C2', '.', 'D2']);
  assert.strictEqual(show(q), 't38 n36 r n38');
});

test('joined mid-play without Start still finds the loop', () => {
  const p = pat(16, ['C2', '.', 'C3A', '.', 'D#2', 'D#2', '.', 'G2A', 'C2', '.', 'A#2', '.', 'C2', 'F2', '.', 'G2']);
  const { got, info } = capture(p, 4, { noStart: true, dropBefore: 6 * 6 });
  assert.strictEqual(info.length, 16);
  assert.strictEqual(info.phaseKnown, false);
  // same loop, possibly rotated
  const a = show(got).split(' '), b = show(p).split(' ');
  const rotations = b.map((_, r) => b.slice(r).concat(b.slice(0, r)).join(' '));
  assert.ok(rotations.includes(a.join(' ')), show(got));
});

// ---------- song follower ----------
// A simulated TD-3 loops two linked buffers; `reload` = it reads a buffer fresh each time
// the chain enters it (else it keeps playing what it had when started).
function songRun(song, opts) {
  opts = opts || {};
  const buffers = [song[0], song[1 % song.length]];
  const events = [], written = [];
  const f = new TD3.SongFollower({
    songLen: song.length, loop: !!opts.loop, patternOf: k => song[k],
    onFill: (b, k) => { written.push([b, k]); buffers[b] = k < 0 ? TD3.emptyPattern(16) : song[k]; },
    onEvent: e => events.push(e), running: opts.running,
  });
  const playing = [buffers[0], buffers[1]];       // what the device holds in RAM
  let b = 0, pos = 0, cur = opts.reload === false ? playing[0] : buffers[0];
  const heardSigs = [];
  let sig = [];
  const skip = (opts.skipSteps || 0) * TD3.TICKS_PER_STEP;
  for (let tick = 0; tick < opts.steps * TD3.TICKS_PER_STEP; tick++) {
    if (tick % TD3.TICKS_PER_STEP === 0 && pos === cur.length) {
      heardSigs.push(sig.join(' ')); sig = [];
      b = 1 - b; pos = 0;
      cur = opts.reload === false ? playing[b] : buffers[b];
    }
    if (tick >= skip) f.feed([0xF8], opts.ms ? tick * opts.ms : undefined);
    if (tick % TD3.TICKS_PER_STEP === 0) {
      const st = cur.steps[pos];
      const note = st.mode === 'note' ? st.note + (opts.transpose || 0) : null;
      sig.push(note == null ? '.' : note - (opts.transpose || 0));
      if (note != null && tick >= skip) f.feed([0x90, note, 100]);
      pos++;
    }
  }
  return { events, written, heardSigs, f };
}
function sigP(p) { return TD3.normalize(p).steps.slice(0, p.length).map(s => s.mode === 'note' ? s.note : '.').join(' '); }
const songPats = [
  pat(16, ['C2', '.', 'C3', '.', 'D2', '.', 'G2', '.', 'C2', '.', 'A#2', '.', 'C2', 'F2', '.', 'G2']),
  pat(16, ['E2', 'E2', '.', 'E3', '.', 'G2', '.', 'G2', 'B2', '.', '.', 'E2', '.', 'D3', 'E2', '.']),
  pat(8, ['A1', '.', 'A2', 'A1', '.', 'C2', '.', 'E2']),
  pat(16, ['F2', '.', '.', 'F2', 'G#2', '.', 'C3', '.', 'F2', '.', 'D#3', '.', 'F2', 'G2', '-', '.']),
  pat(12, ['D2', 'D3', '.', 'D2', '.', 'F2', 'A2', '.', 'D2', '.', 'C3', '.']),
];

test('song: joined mid-play, plays every song step in order (TD-3 reads buffers fresh)', () => {
  const r = songRun(songPats, { steps: 16 * 12, skipSteps: 5 });
  assert.ok(r.events.find(e => e.type === 'locked'), JSON.stringify(r.events.slice(0, 5)));
  const want = songPats.map(sigP), heard = r.heardSigs;
  const k = heard.findIndex((s, i) => s === want[1] && heard[i + 1] === want[2]);
  assert.ok(k >= 0, heard.join('\n'));
  assert.deepStrictEqual(heard.slice(k, k + 4), want.slice(1, 5));
  assert.ok(r.written.some(w => w[1] === -1), 'no empty pattern at the song end');
  const bad = r.events.filter(e => e.type === 'checked' && e.ratio < 1 && e.k >= 0);
  assert.strictEqual(bad.length, 0, JSON.stringify(bad));
});

test('song: loop goes back to the first step; transposed on the device still follows', () => {
  const r = songRun(songPats.slice(0, 3), { steps: 16 * 14, loop: true, transpose: 5 });
  const lock = r.events.find(e => e.type === 'locked');
  assert.strictEqual(lock.transpose, 5);
  const ks = r.events.filter(e => e.type === 'playing').map(e => e.k);
  assert.ok(ks.join(',').includes('0,1,2,0,1,2'), ks.join(','));
  assert.ok(!r.events.some(e => e.type === 'lost'));
});

test('song: a TD-3 that does not re-read its slots is reported (old content heard), then sync lost', () => {
  const r = songRun(songPats, { steps: 16 * 12, reload: false });
  const old = r.events.find(e => e.type === 'checked' && e.ratio < 0.75 && e.oldRatio === 1);
  assert.ok(old, JSON.stringify(r.events.filter(e => e.type === 'checked')));
  assert.ok(r.events.some(e => e.type === 'lost'));
});

test('song: first two song steps identical, TD-3 started after Arm (no MIDI Start) -> whole song plays', () => {
  const song = [songPats[0], songPats[0], songPats[2], songPats[3]];
  const r = songRun(song, { steps: 16 * 8, running: false, ms: 20 });
  assert.ok(r.events.find(e => e.type === 'locked'), JSON.stringify(r.events.slice(0, 4)));
  const want = song.map(sigP);
  assert.deepStrictEqual(r.heardSigs.slice(0, 4), want);
  assert.ok(!r.events.some(e => e.type === 'ambiguous'));
});

test('song: a pause in the clock = restart at buffer 0, followed again', () => {
  const ev = [], steps = [];
  const f = new TD3.SongFollower({ songLen: 3, patternOf: k => songPats[k], running: false, onEvent: e => ev.push(e.type), onStep: (k, s) => steps.push(k + ':' + s) });
  const play = (p, t0) => { let t = t0; for (let i = 0; i < p.length; i++) for (let c = 0; c < 6; c++) { f.feed([0xF8], t); if (!c && p.steps[i].mode === 'note') f.feed([0x90, p.steps[i].note, 100]); t += 20; } return t; };
  let t = play(songPats[0], 0); t = play(songPats[1], t);
  t = play(songPats[0], t + 2000);                 // stopped, then started again: buffer 0 first
  assert.ok(ev.includes('restart'), ev.join());
  assert.ok(steps.includes('0:15'), steps.slice(-5).join());
});

// A TD-3 that sends only notes (no clock): the device plays the two linked buffers at `dms`
// ms per step; the follower gets `fms` (from the BPM field, maybe a bit off) and a timer.
function songRunCl(song, opts) {
  opts = opts || {};
  const buffers = [song[0], song[1 % song.length]];
  const events = [], written = [];
  const dms = opts.dms || 125, fms = opts.fms || dms;
  const f = new TD3.SongFollower({
    songLen: song.length, loop: !!opts.loop, patternOf: k => song[k], msPerStep: fms, running: opts.running,
    onFill: (b, k) => { written.push([b, k]); buffers[b] = k < 0 ? TD3.emptyPattern(16) : song[k]; }, onEvent: e => events.push(e),
  });
  const heardSigs = [];
  let b = 0, pos = 0, cur = buffers[0];
  const skip = opts.skip || 0;
  for (let st = 0; st < opts.steps; st++) {
    if (pos === cur.length) { b = 1 - b; pos = 0; cur = buffers[b]; }
    if (pos === 0) heardSigs.push(sigP(cur));
    const jit = opts.jit ? ((st * 37) % 7) - 3 : 0;      // a few ms of timing jitter
    const t = st * dms + jit;
    if (st >= skip) {
      const s = cur.steps[pos];
      if (s.mode === 'note') f.feed([0x90, s.note + (opts.transpose || 0), 100], t);
      f.tick(t + dms * 0.4);
    }
    pos++;
  }
  return { events, written, heardSigs, f };
}

test('song (no clock): follows from notes + BPM, plays the whole song in order', () => {
  const r = songRunCl(songPats, { steps: 16 * 12, dms: 120, running: false, jit: true });
  assert.ok(r.events.find(e => e.type === 'locked'), JSON.stringify(r.events.slice(0, 4)));
  const want = songPats.map(sigP);
  const k = r.heardSigs.findIndex((s, i) => s === want[1] && r.heardSigs[i + 1] === want[2]);
  assert.ok(k >= 0, r.heardSigs.join('\n'));
  assert.deepStrictEqual(r.heardSigs.slice(k, k + 4), want.slice(1, 5));
  assert.ok(r.written.some(w => w[1] === -1));
  assert.ok(!r.events.some(e => e.type === 'lost'), JSON.stringify(r.events.filter(e => e.type === 'lost')));
});

test('song (no clock): BPM 8% off is corrected from the note timing, no desync', () => {
  const r = songRunCl(songPats.slice(0, 3), { steps: 16 * 10, dms: 120, fms: 130, loop: true, running: false });
  assert.ok(r.events.find(e => e.type === 'locked'));
  const ks = r.events.filter(e => e.type === 'playing').map(e => e.k);
  assert.ok(ks.join(',').includes('0,1,2,0,1,2'), ks.join(','));
  assert.ok(!r.events.some(e => e.type === 'lost'));
});

test('song (no clock): equal first two steps, started after Arm -> whole song plays', () => {
  const song = [songPats[0], songPats[0], songPats[2], songPats[3]];
  const r = songRunCl(song, { steps: 16 * 8, dms: 120, running: false });
  assert.ok(!r.events.some(e => e.type === 'ambiguous'));
  assert.deepStrictEqual(r.heardSigs.slice(0, 4), song.map(sigP));
});

test('song (no clock): joined mid-play locks by matching and follows', () => {
  const r = songRunCl(songPats, { steps: 16 * 10, dms: 120, running: true, skip: 22 });
  assert.ok(r.events.find(e => e.type === 'locked'));
  assert.ok(!r.events.some(e => e.type === 'lost'));
});

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
