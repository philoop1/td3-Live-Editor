// node tests/test_config.js — the TD-3 Config tab (web/v2/td3config.js) builds the bytes of
// firmware/NOTES.md and the SynthTribe captures, and refuses the dangerous commands.
'use strict';
const assert = require('assert');
const C = require('../web/v2/td3config.js');

let failures = 0;
function test(name, fn) {
  try { fn(); console.log('ok   ' + name); }
  catch (e) { failures++; console.log('FAIL ' + name + '\n     ' + (e && e.message)); }
}
const H = 'F0 00 20 32 00 01 0A ';
const eq = (bytes, body) => assert.strictEqual(C.hx(bytes), H + body + ' F7');

test('queries as SynthTribe sends them', () => {
  eq(C.B.version(), '08 00');
  eq(C.B.readGlobals(), '75');
  eq(C.B.polyState(), '02');
  eq(C.B.polySettings(), '7E');
});
test('MIDI channels: 0E 01 out in, 0-based, no trailing 00 (capture)', () => {
  eq(C.B.setChannels(0, 2), '0E 01 00 02');
  eq(C.B.setChannels(1, 1), '0E 01 01 01');
});
test('set commands <cmd> <value> 00 (capture)', () => {
  eq(C.B.setValue(0x14, 1), '14 01 00');
  eq(C.B.setValue(0x11, 3), '11 03 00');
  eq(C.B.setValue(0x1C, 96), '1C 60 00');
  eq(C.B.setValue(0x0F, 99), '0F 18 00');   // clamped to 24
  assert.throws(() => C.B.setValue(0x10, 1));   // 10 is not a set command
});
test('poly chain enable sequence', () => {
  assert.deepStrictEqual(C.B.polyEnable(2, 3, 1, 2).map(C.hx),
    ['03 21', '79 00', '7A 02', '7C 03 01 02', '03 20'].map(b => H + b + ' F7'));
  assert.strictEqual(C.hx(C.B.polyEnable(2, 1, 1, 2)[3]), H + '7C 01 00 00 F7');
  assert.strictEqual(C.hx(C.B.polyEnable(1, 4, 0, 0)[3]), H + '7C 04 00 00 F7');
  assert.throws(() => C.B.polyEnable(2, 2, 0, 0));
  eq(C.B.polyDisable(), '03 00');
});
test('calibration steps (capture poly.2)', () => {
  eq(C.B.calStart(), '03 10');
  eq(C.B.calStep(1, 35, C.CAL_DOWN), '0D 00 01 23 00 00 02');
  eq(C.B.calStep(2, 35, C.CAL_UP), '0D 00 02 23 00 00 01');
  eq(C.B.calStep(4, 1, C.CAL_SHOW), '0D 00 04 01 00 00 00');
  eq(C.B.calStep(0, 600, C.CAL_UP), '0D 00 00 58 04 00 01');   // 600 = 4·128 + 88
  eq(C.B.calSave(), '0D 40 00 00 00 00 00');      // as in the first calibration capture
  eq(C.B.calDefault(), '0D 20 00 00 00 00 00');
  eq(C.B.calExit(), '03 00');
});
test('dangerous commands are refused', () => {
  for (const body of [[0x7D], [0x03, 0x30], [0x50, 0x06], [0x58], [0x5C]]) assert.throws(() => C.msg(...body), /refused/);
  assert.throws(() => C.msg(0x0F, 0x80));
});
test('patched firmware commands', () => {
  eq(C.B.ramRead(0x03F4, 12), '40 74 07 0C');
  eq(C.B.eepromRead(0x1000 + 0x100 + 0x20, 32), '42 20 22 20');
  eq(C.B.trackWrite(0xFA, 0xC9), '44 0F 0A 0C 09');
  eq(C.B.trackWrite(0, C.barByte(1, 2, 3)), '44 00 00 03 0A');   // B3, transpose 3 = 0x3A
  eq(C.B.trackWrite(249, 0xFF), '44 0F 09 0F 0F');
  assert.throws(() => C.B.trackWrite(0xFB, 0));       // index > 0xFA
  eq(C.B.ramRead(0x1FE0, 32), '40 60 3F 20');          // last allowed block ends exactly at 0x2000
  assert.throws(() => C.B.ramRead(0x1FE1, 32));       // would read past 0x2000: HardFault on stage 4b
  assert.throws(() => C.B.ramRead(0x2000, 1));
  assert.throws(() => C.B.ramRead(-1, 1));
  eq(C.B.settings(3, true), '4A 03');                  // stage 5c settings byte
  eq(C.B.settings(0, true), '4A 00');
  assert.throws(() => C.B.settings(1));               // never without detected plus
  assert.throws(() => C.B.settings(4, true));         // bits 2..6 stay 0
  assert.throws(() => C.B.settings(0x80, true));
  assert.strictEqual(C.settingsByte({ noteTr: true, pcOn: true }), 1);
  assert.strictEqual(C.settingsByte({ noteTr: false, pcOn: false }), 2);
  assert.strictEqual(C.settingsByte({ noteTr: false, pcOn: true }), 0);   // power-on default
  assert.deepStrictEqual(C.settingsFrom(3), { noteTr: true, pcOn: false });
  assert.ok(C.SETTINGS_ADDR + 1 <= 0x2000); eq(C.B.ramRead(C.SETTINGS_ADDR, 1), '40 71 2B 01');
  const fixed = [...C.inspectRequests(), ...C.splitReads(C.RUN_READS), C.SONG_POS_READ, { addr: C.STACK_FROM, n: C.STACK_N }];
  for (const q of fixed) assert.ok(q.addr + q.n <= 0x2000, 'fixed RAM read past 0x2000');
  assert.throws(() => C.B.trackWrite(0xFA, 0xFA));    // length-1 <= 0xF9
  assert.throws(() => C.B.trackWrite(3, 0x100));
});
test('replies', () => {
  const r = C.parse([0xF0, 0, 0x20, 0x32, 0, 1, 0x0A, 0x76, 0x00, 0x01, 0x0C, 0x02, 0x02, 0x00, 0x01, 0x00, 0x03, 0x60, 0xF7]);
  const g = C.decodeGlobals(r.data);
  assert.deepStrictEqual(g, { out: 0, in: 1, transpose: 12, bend: 2, prio: 2, mtrig: 0, pol: 1, rate: 0, clock: 3, accent: 96 });
  assert.strictEqual(C.decodeVersion([0, 1, 3, 7]).kind, 'Behringer 1.3.7');
  assert.strictEqual(C.decodeVersion([0, 0x1E, 3, 0]).kind, 'n0nx0xed 30.3.0');
  assert.deepStrictEqual(C.patchFeatures({}), { ramRead: false, eepromRead: false, trackWrite: false, randomize: false, ramInspect: false, transpose: false, instantWrite: false, ramWrite: false, settings: false });
  const p = C.patchFeatures({ ramRead: true, eepromRead: true, ramWrite: true, settings: true });
  assert.ok(p.ramRead && p.eepromRead && p.trackWrite && p.randomize && p.ramInspect && p.transpose && p.instantWrite && !p.ramWrite && !p.settings);   // settings only after the 4A read-back
  const half = C.patchFeatures({ ramRead: true, eepromRead: false });   // one probe only: no writing
  assert.ok(half.ramRead && !half.eepromRead && !half.trackWrite && !half.randomize && !half.ramInspect && !half.transpose && !half.instantWrite);
  assert.deepStrictEqual(C.decodePolySettings([0, 2, 3, 1, 2]), { total: 2, mode: 3, modeName: 'Mono', value: 1, prio: 2 });
  assert.deepStrictEqual(C.decodeNibbles([0x74, 0x07, 2, 0x0A, 0x05, 0x0F, 0x00]), { addr: 0x03F4, n: 2, bytes: [0xA5, 0xF0] });
});

test('patch probe: only on n0nx0xed 30.3.x, matching 1-byte reply only', () => {
  assert.strictEqual(C.mayProbe(C.decodeVersion([0, 1, 3, 7])), false);      // stock: never probed
  assert.strictEqual(C.mayProbe(null), false);
  assert.strictEqual(C.mayProbe(C.decodeVersion([0, 0x1E, 3, 0])), true);
  eq(C.B.ramRead(C.PROBES.ramRead.addr, 1), '40 74 07 01');
  eq(C.B.eepromRead(C.PROBES.eepromRead.addr, 1), '42 00 00 01');
  assert.ok(C.probeMatches('ramRead', { cmd: 0x41, data: [0x74, 0x07, 1, 0x0A, 0x05] }));
  assert.ok(!C.probeMatches('ramRead', { cmd: 0x41, data: [0x00, 0x00, 1, 0x0A, 0x05] }));   // other address
  assert.ok(!C.probeMatches('ramRead', { cmd: 0x01, data: [0x01, 0x00] }));                  // error ack
  assert.ok(!C.probeMatches('eepromRead', null));                                             // no reply
  assert.ok(C.probeMatches('eepromRead', { cmd: 0x43, data: [0, 0, 1, 0x0F, 0x0F] }));
});

test('58 randomize: refused unless the plus firmware was detected', () => {
  assert.throws(() => C.msg(0x58), /refused/);                         // never through msg()
  for (const det of [undefined, false, null, 1, 'true', {}]) assert.throws(() => C.B.randomize(det), /refused/);
  assert.throws(() => C.B.randomize(C.patchFeatures({}).randomize), /refused/);
  assert.throws(() => C.B.randomize(C.patchFeatures({ ramRead: true }).randomize), /refused/);
  eq(C.B.randomize(C.patchFeatures({ ramRead: true, eepromRead: true }).randomize), '58');
});
test('track: current track address, diff sends only changed bytes', () => {
  assert.strictEqual(C.TRACK_CUR_ADDR, 0x1A4A);
  assert.strictEqual(C.trackAddr(2), 0x1200);
  eq(C.B.ramRead(C.TRACK_CUR_ADDR, 1), '40 4A 34 01');
  const dev = new Array(256).fill(0); dev[0xFA] = 15;
  const ed = dev.slice(); ed[1] = 0x2B; ed[0xFA] = 7;
  assert.deepStrictEqual(C.trackDiff(dev, ed).map(C.hx), [H + '44 00 01 02 0B F7', H + '44 0F 0A 00 07 F7']);
  assert.deepStrictEqual(C.trackDiff(dev, dev.slice()), []);
});

test('RAM inspector: 40 reads of max. 32 bytes cover exactly the four areas', () => {
  const q = C.inspectRequests();
  assert.ok(q.every(r => r.n >= 1 && r.n <= 32));
  const covered = new Set(); for (const r of q) for (let i = 0; i < r.n; i++) covered.add(r.addr + i);
  let want = 0; for (const r of C.INSPECT_RANGES) for (let a = r.from; a <= r.to; a++) { want++; assert.ok(covered.has(a), a.toString(16)); }
  assert.strictEqual(covered.size, want);                       // 0x38 + 0x50 + 0x28 + 0x60
  assert.strictEqual(want, 0x38 + 0x50 + 0x28 + 0x60);
  eq(C.B.ramRead(q[0].addr, q[0].n), '40 48 07 20');               // 0x03C8, 32 bytes
  assert.deepStrictEqual(q.map(r => r.addr), [0x03C8, 0x03E8, 0x0400, 0x0420, 0x0440, 0x0BE4, 0x0C04, 0x1A44, 0x1A64, 0x1A84]);
});
test('RAM inspector: changed bytes and text copy', () => {
  const r = [{ from: 0x0BE4, to: 0x0BE7 }];
  const prev = { 0xBE4: 1, 0xBE5: 2, 0xBE6: 3, 0xBE7: 4 }, mem = { 0xBE4: 1, 0xBE5: 9, 0xBE6: 3, 0xBE7: 4 };
  assert.deepStrictEqual(C.inspectRows(mem, prev, r)[0].rows[0].cells.map(c => c.changed), [false, true, false, false]);
  assert.deepStrictEqual(C.inspectRows(mem, null, r)[0].rows[0].cells.map(c => c.changed), [false, false, false, false]);
  assert.strictEqual(C.inspectText('Gruppe 2, B, Slot 5, gestoppt', mem, r), '# Gruppe 2, B, Slot 5, gestoppt\n0x20000BE4  01 09 03 04');
});

test('reads longer than 32 bytes are split (running pattern 0x0420 × 0x28)', () => {
  assert.deepStrictEqual(C.splitReads([{ addr: 0x0420, n: 0x28 }]), [{ addr: 0x0420, n: 32 }, { addr: 0x0440, n: 8 }]);
  assert.deepStrictEqual(C.splitReads([{ addr: 0x03F4, n: 12 }]), [{ addr: 0x03F4, n: 12 }]);
  const parts = C.splitReads(C.LIVE_READS);
  assert.ok(parts.every(q => q.n <= 32));
  assert.ok(parts.some(q => q.addr <= 0x0444 && q.addr + q.n >= 0x0448), 'effective transpose 0x20000444 is read');
  assert.deepStrictEqual(parts.map(q => C.hx(C.B.ramRead(q.addr, q.n)).slice(21, -3)),
    ['40 74 07 0C', '40 64 17 14', '40 04 08 02', '40 20 08 20', '40 40 08 08', '40 4C 07 04']);
});

test('transpose 48 t and its read-back', () => {
  eq(C.B.transpose(0), '48 00');
  eq(C.B.transpose(7), '48 07');
  eq(C.B.transpose(12), '48 0C');
  eq(C.B.transpose(13), '48 0C');                                  // clamped, never > 12
  eq(C.B.ramRead(C.TRANSPOSE_EFF_ADDR, 1), '40 44 08 01');          // 0x20000444
  eq(C.B.ramRead(C.TRANSPOSE_SEL_ADDR, 1), '40 4C 07 01');          // 0x200003CC
  assert.ok(C.transposeOk(5, 5));
  assert.ok(!C.transposeOk(5, 0));                                 // stage 1 ignores 48
  assert.ok(!C.transposeOk(5, null));                              // no reply
});

test('plus controls: hidden without detection, usable after it, locked only with a reason', () => {
  const none = C.plusUi(C.patchFeatures({}), false);
  assert.deepStrictEqual(none, { trShown: false, trEnabled: false, trMsg: '', iwShown: false });
  const plus = C.patchFeatures({ ramRead: true, eepromRead: true });
  assert.deepStrictEqual(C.plusUi(plus, false), { trShown: true, trEnabled: true, trMsg: '', iwShown: true });
  const st1 = C.plusUi(plus, true);
  assert.ok(st1.trShown && !st1.trEnabled && /stage 1/.test(st1.trMsg) && st1.iwShown);
});
test('hidden rows really disappear (.row display:flex must not override [hidden])', () => {
  const fs = require('fs'), path = require('path');
  const js = fs.readFileSync(path.join(__dirname, '../web/v2/td3config.js'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '../web/v2/index.html'), 'utf8');
  assert.ok(/#td3cfgView \[hidden\] \{ display: none !important; \}/.test(js));
  assert.ok(/\[hidden\] \{ display: none !important; \}/.test(html));
  assert.ok(/id="instantWrap" hidden/.test(html) && /id="instantSw"/.test(html));   // "at once" sits in the editor bar
  assert.ok(!/id="tcIw"/.test(js));
});

test('running slot from RAM (group 0x3F8, A/B 0xBF4, slot 0xBE8, loaded 0x404)', () => {
  const reads = C.RUN_READS.map(q => C.hx(C.B.ramRead(q.addr, q.n)).slice(21, -3));
  assert.deepStrictEqual(reads, ['40 78 07 04', '40 68 17 04', '40 74 17 01', '40 04 08 02']);
  const mem = { 0x3F8: 2, 0x3F9: 0, 0x3FA: 0, 0x3FB: 0, 0xBE8: 4, 0xBE9: 0, 0xBEA: 0, 0xBEB: 0, 0xBF4: 1, 0x404: 0x00, 0x405: 0x0B };
  // group III, B, slot 5 -> 77/78 numbering g 2, p 8 + 4 = 12; loaded 0x0B00 >> 6 = 44 = 2*16 + 8 + 4
  assert.deepStrictEqual(C.decodeRunningSlot(mem), { g: 2, ab: 1, slot: 4, p: 12, loaded: 44 });
  assert.strictEqual(C.decodeRunningSlot(Object.assign({}, mem, { 0x404: 0xFF, 0x405: 0xFF })).loaded, null);
  assert.strictEqual(C.decodeRunningSlot(Object.assign({}, mem, { 0x3F8: 7 })), null);   // implausible
  assert.strictEqual(C.decodeRunningSlot({}), null);
});

test('fast follow: 0x0404 loaded pattern (2 bytes), 0xFFFF = reload', () => {
  eq(C.B.ramRead(0x0404, 2), '40 04 08 02');
  eq(C.B.ramRead(0x0BEC, 4), '40 6C 17 04');
  assert.strictEqual(C.decodeLoaded([0x00, 0x0B]), 44);             // 0x0B00 >> 6
  assert.deepStrictEqual(C.loadedToSlot(44), { g: 2, p: 12 });       // III / 5 / B
  assert.deepStrictEqual(C.loadedToSlot(0), { g: 0, p: 0 });
  assert.deepStrictEqual(C.loadedToSlot(63), { g: 3, p: 15 });
  assert.strictEqual(C.decodeLoaded([0xFF, 0xFF]), 'reload');
  assert.strictEqual(C.decodeLoaded([0x00, 0x20]), null);            // 0x2000 >> 6 = 128: not a pattern
});

test('editor: plus detection without the config tab, capture-based Auto off with plus', () => {
  const fs = require('fs'), path = require('path');
  const html = fs.readFileSync(path.join(__dirname, '../web/v2/index.html'), 'utf8');
  const bind = html.slice(html.indexOf('function bindPorts()'), html.indexOf('// raw log of everything'));
  assert.ok(/TD3CFG\.portsChanged\(\)/.test(bind), 'bindPorts starts the detection');
  assert.ok(/ids !== S\.boundIds/.test(bind), 'only when the ports really changed');
  const alc = html.slice(html.indexOf('function autoLoadCheck()'), html.indexOf("$('autoLoad').checked = load"));
  assert.ok(/TD3CFG\.state\.feats\.ramRead && S\.codec\.calibrated\) return;/.test(alc), 'no capture-based take with plus');
});

// simulated TD-3 for the RAM song: steps advance in time, the slot holds what was written last
// (stage 2: a 78 counts at once, the length too); polls every ~25 ms with a reply delay.
function simSong({ lens, loop = true, msps, loops = 12, pollMs = 25, lat = [4, 14], tempoAt = null, seed = 1 }) {
  let rnd = seed; const r = () => ((rnd = (rnd * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const pats = lens.map(n => ({ length: n }));
  let slot = 0, step = 0, t = 0, nextStepT = msps, sp = msps, wrote = [];
  const heard = [];                    // per loop: the song steps that sounded at each step
  let cur = [0];
  const song = new C.RamSong({ songLen: lens.length, loop, patternOf: k => pats[k],
    write: k => { slot = k; wrote.push({ t, step, k }); }, event: () => {} });
  let pollT = 0;
  while (heard.length < loops) {
    // next event: a step boundary or a poll
    if (nextStepT <= pollT) {
      t = nextStepT;
      const L = slot < 0 ? 16 : pats[slot].length;
      step++;
      if (step >= L) { heard.push(cur); cur = []; step = 0; }
      cur.push(slot);
      if (tempoAt && heard.length === tempoAt.loop) sp = tempoAt.msps;
      nextStepT += sp;
    } else {
      t = pollT;
      const seen = step;                       // read when the request arrives
      const d = lat[0] + r() * (lat[1] - lat[0]);
      // the reply comes d ms later: the step may have moved on meanwhile – feed what was read
      song.feed(seen, true);
      pollT = t + Math.max(pollMs, d);
    }
  }
  return { heard, wrote };
}
function checkSong(res, lens, loop = true) {
  // every loop after the first: one song step all the way through, in song order
  const seq = [];
  let prevK = res.heard[0][0];
  const lenOf = k => k < 0 ? 16 : lens[k];
  for (const l of res.heard.slice(1)) {
    const k = l[l.length - 1];
    // a longer step is written at the wrap: its first step may still be the old one, nothing else
    // after a 1-step pattern a longer one is written at once: the TD-3 runs on into it (one step short)
    // a 1-step pattern plays once and the TD-3 runs straight on into the next (longer) one
    if (l.length > 1 && lenOf(l[0]) === 1 && l[0] !== k) {
      assert.ok(l.slice(1).every(x => x === k) && l.length === lenOf(k), 'after a 1-step pattern: ' + JSON.stringify(l));
      seq.push(l[0], k); prevK = k; continue;
    }
    const body = lenOf(k) > lenOf(prevK) ? l.slice(1) : l;
    assert.ok(body.every(x => x === k), 'a loop mixed two song steps: ' + JSON.stringify(l));
    assert.strictEqual(l.length, lenOf(k), 'loop length ' + JSON.stringify(l));
    seq.push(k); prevK = k;
  }
  let k = res.heard[0][0];
  for (const x of seq) { const n = k + 1 < lens.length ? k + 1 : loop ? 0 : -1; assert.strictEqual(x, n, 'song order: ' + JSON.stringify(seq)); k = x; }
  // every write happened during the last step of the loop that played then
  return seq;
}
test('RAM song: decode position (step u32 0x420, running u32 0x428)', () => {
  eq(C.B.ramRead(C.SONG_POS_READ.addr, C.SONG_POS_READ.n), '40 20 08 0C');
  assert.deepStrictEqual(C.decodeSongPos([5, 0, 0, 0, 9, 9, 9, 9, 1, 0, 0, 0]), { step: 5, running: true });
  assert.deepStrictEqual(C.decodeSongPos([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), { step: 0, running: false });
});
test('RAM song: 16 steps at 128 / 175 / 300 BPM, writes only in the last step', () => {
  for (const bpm of [128, 175, 300]) {
    const msps = 60000 / bpm / 4, lens = [16, 16, 16];
    const res = simSong({ lens, msps });
    checkSong(res, lens);
    for (const w of res.wrote) assert.strictEqual(w.step, 15, `${bpm} BPM: written at step ${w.step + 1}`);
  }
});
test('RAM song: mixed lengths (1, 3, 7, 16, 12), triplet timing, tempo change', () => {
  const lens = [16, 3, 7, 1, 12, 16];
  checkSong(simSong({ lens, msps: 60000 / 140 / 4 }), lens);
  checkSong(simSong({ lens, msps: 60000 / 140 / 6 }), lens);                          // triplets: shorter steps
  checkSong(simSong({ lens, msps: 60000 / 90 / 4, tempoAt: { loop: 4, msps: 60000 / 220 / 4 } }), lens);
});
test('RAM song: no loop ends with the empty pattern', () => {
  const lens = [8, 8], res = simSong({ lens, loop: false, msps: 100, loops: 5 });
  assert.deepStrictEqual(res.heard.slice(1, 4).map(l => l[l.length - 1]), [1, -1, -1]);
});
test('RAM song: missed last step is written at once (late)', () => {
  const ev = [], w = [];
  const s = new C.RamSong({ songLen: 2, loop: true, patternOf: () => ({ length: 4 }), write: k => w.push(k), event: e => ev.push(e.type) });
  s.feed(0, true); s.feed(1, true); s.feed(2, true); s.feed(0, true);   // step 4 never seen
  assert.deepStrictEqual(w, [1]); assert.ok(ev.includes('late') && ev.includes('playing'));
  assert.strictEqual(s.cur, 1);
});

test('editor: setPlus does not touch the song part before it exists (init runs first)', () => {
  const html = require('fs').readFileSync(require('path').join(__dirname, '../web/v2/index.html'), 'utf8');
  const line = html.split('\n').find(l => l.includes('TD3CFG.init('));
  assert.ok(line && !/[^(]sgPlusMode\(\)/.test(line) && /setTimeout\(sgPlusMode, 0\)/.test(line), line);
});

test('editor: plus shows one Live switch, backup in the editor bar, one Config tab', () => {
  const html = require('fs').readFileSync(require('path').join(__dirname, '../web/v2/index.html'), 'utf8');
  assert.ok(/id="liveSw"/.test(html) && /id="liveWrap" hidden/.test(html), 'Live switch, hidden without plus');
  const bar = html.slice(html.indexOf('<div id="editorView">'), html.indexOf('<div id="overView"'));
  assert.ok(/id="backupSw"/.test(bar), 'backup switch in the editor bar');
  assert.strictEqual((html.match(/id="backupSw"/g) || []).length, 1);
  assert.ok(!/id="tabTd3"/.test(html) && /⚙ Config/.test(html), 'App + TD-3 Config are one tab');
  assert.ok(html.indexOf('<div id="configView"') < html.indexOf('<div id="td3cfgView"'), 'MIDI first');
  const sched = html.slice(html.indexOf('function scheduleAutoWrite()'), html.indexOf("$('autoWrite').onchange"));
  assert.ok(/!awOn\(\)/.test(sched) && /instantOn\(\)/.test(sched), 'auto write goes through Live');
  assert.ok(/S\.backedUp\.has\(bk\)/.test(html), 'backup once per slot per session');
});

test('linked patterns from RAM (chain block 0x0BE4..0x0C0B)', () => {
  eq(C.B.ramRead(C.CHAIN_READ.addr, 32), '40 64 17 20');
  eq(C.B.ramRead(C.CHAIN_READ.addr + 32, 8), '40 04 18 08');
  const mem = {}, put32 = (a, v) => { for (let k = 0; k < 4; k++) mem[a + k] = (v >> (8 * k)) & 255; };
  for (let a = 0xBE4; a <= 0xC0B; a++) mem[a] = 0;
  put32(0xBE8, 2); put32(0xBEC, 1); put32(0xBF0, 3); mem[0xBF4] = 0;      // A2..A4, playing A3
  assert.deepStrictEqual(C.decodeChain(mem), { cur: 2, first: 1, last: 3, ab: 0, next: null });
  assert.deepStrictEqual(C.chainIdx(1, C.decodeChain(mem)), [17, 18, 19]);   // group II
  put32(0xBF8, 1); put32(0xBFC, 5); put32(0xC00, 5); put32(0xC04, 5); mem[0xC08] = 1;   // next: B6
  assert.deepStrictEqual(C.decodeChain(mem).next, { cur: 5, first: 5, last: 5, ab: 1 });
  put32(0xBE8, 3); put32(0xBEC, 3); put32(0xBF0, 3);                   // single pattern: first = last
  assert.deepStrictEqual(C.chainIdx(0, C.decodeChain(mem)), [3]);
  put32(0xBEC, 5);                                                     // first > last: not trusted
  assert.strictEqual(C.decodeChain(mem), null);
});

test('fast follow: what plays comes from the sequencer block, with the step for the locator', () => {
  const mem = {}, put32 = (a, v) => { for (let k = 0; k < 4; k++) mem[a + k] = (v >> (8 * k)) & 255; };
  for (let a = 0x3F8; a < 0x408; a++) mem[a] = 0;
  for (let a = 0xBE4; a < 0xC04; a++) mem[a] = 0;
  for (let a = 0x420; a < 0x42C; a++) mem[a] = 0;
  put32(0x3F8, 1); put32(0xBE8, 2); put32(0xBEC, 1); put32(0xBF0, 3); mem[0xBF4] = 0;   // II, A2..A4, playing A3
  mem[0x404] = (17 << 6) & 255; mem[0x405] = (17 << 6) >> 8;                            // 0x0404 still says A2
  put32(0x420, 5); put32(0x428, 1);
  const pl = C.decodePlaying(mem);
  assert.strictEqual(pl.idx, 18); assert.strictEqual(pl.loaded, 17);
  assert.deepStrictEqual(pl.pos, { step: 5, running: true });
  put32(0xBF0, 9);                                                     // block not plausible: 0x0404
  assert.strictEqual(C.decodePlaying(mem).idx, 17);
});

test('track builder: bars <-> track bytes, bytes past the length kept, length byte = n-1', () => {
  const base = new Array(256).fill(0x55);
  const bars = [{ p: 0, tr: 0 }, { p: 9, tr: 5 }, { p: 15, tr: 12 }];
  const b = C.barsToTrack(bars, base);
  assert(b[0] === 0x00 && b[1] === ((5 << 4) | 8 | 1) && b[2] === ((12 << 4) | 8 | 7), 'bar bytes');
  assert(b[0xFA] === 2 && b[3] === 0x55 && b[0xFB] === 0x55, 'length and rest kept');
  assert(JSON.stringify(C.trackToBars(b)) === JSON.stringify(bars), 'round trip');
  assert(C.trackDiff(base, b).length === 4, 'only changed bytes are sent');
  assert(C.barsToTrack([{ p: 0, tr: 99 }])[0] === (12 << 4), 'transpose clamped to 12');
});
test('track builder in the Patterns tab', () => {
  const fs = require('fs'), path = require('path');
  const html = fs.readFileSync(path.join(__dirname, '../web/v2/index.html'), 'utf8');
  assert(/id="trackView"/.test(html) && /id="tkWrite"/.test(html) && /id="tkSave"/.test(html), 'panel');
  assert(/writeTrack/.test(fs.readFileSync(path.join(__dirname, '../web/v2/td3config.js'), 'utf8')), 'writeTrack exported');
});
test('stack dump: text with full addresses, 64 lines, lowest differing address', () => {
  const m1 = {}, m2 = {};
  for (let a = C.STACK_FROM; a < C.STACK_FROM + C.STACK_N; a++) { m1[a] = 0xAA; m2[a] = 0xAA; }
  assert(C.stackFirstDiff(m1, m2) === null, 'same = null');
  m2[0x1900] = 0x12; m2[0x19F0] = 0x34;
  assert(C.stackFirstDiff(m1, m2) === 0x20001900, 'lowest differing');
  const t = C.stackText('x', m2, 'now').split('\n');
  assert(t.length === 65 && t[0] === '# x  (now)' && t[1].startsWith('0x20001620  AA AA'), 'header and first line');
  assert(t[64].startsWith('0x20001A10'), 'last line');
  assert(C.splitReads([{ addr: C.STACK_FROM, n: C.STACK_N }]).every(q => q.n <= 32), 'reads of max. 32 bytes');
});
test('reply matching: 41 / 43 only with the same address bytes', () => {
  const req = C.B.ramRead(0x1CAC, 4);                                 // 40 2C 39 04
  const r = (cmd, data) => ({ cmd, data });
  assert(C.replyMatches(req, [0x41], r(0x41, [0x2C, 0x39, 4])), 'own address');
  assert(!C.replyMatches(req, [0x41], r(0x41, [0x20, 0x08, 12])), 'fast-follow reply (0x0420) does not count');
  assert(!C.replyMatches(req, [0x41], r(0x01, [0])), 'not expected');
  assert(C.replyMatches([...C.HEADER, 0x77, 0, 0, 0xF7], [0x78], r(0x78, [])), 'pattern dump');
});
test('manual read: result text reaches the field (hex rows, or why not)', () => {
  const mem = { 0x1CAC: 0x5A, 0x1CAD: 0x01, 0x1CAE: 0x00, 0x1CAF: 0xFF };
  assert(C.patchResultText(mem, 0x1CAC, 4, 'RAM 1CAC × 4', 30) === '1CAC  5A 01 00 FF', 'hex row');
  assert(C.patchResultText({ 0x1CAC: 1 }, 0x1CAC, 2, 'x', 0) === '1CAC  01 ··', 'missing byte marked');
  assert(/no reply \(waited 1501 ms\)/.test(C.patchResultText(null, 0x1CAC, 4, 'RAM 1CAC × 4', 1501)), 'no reply says so');
  const src = require('fs').readFileSync(require('path').join(__dirname, '../web/v2/td3config.js'), 'utf8');
  assert(/\$\('tcPOut'\)\.textContent = patchResultText\(mem, addr, n/.test(src), 'patchRead writes the result into #tcPOut');
});
test('key monitor: u32 little endian, bit numbers, display line', () => {
  assert(C.u32le([0x00, 0x02, 0x10, 0x00]) === 0x00100200, 'little endian');
  assert(C.u32le([0, 0, 0, 0x80]) === 0x80000000, 'top bit stays positive');
  assert(C.bitList(0x00100200).join() === '9,20', 'bits 9 and 20');
  assert(C.bitList(0).length === 0 && C.bitList(0xFFFFFFFF).length === 32, 'none / all');
  assert(C.keyMonLine('held (key no.)', 0x00100200) === 'held (key no.): 0x00100200  9, 20', 'line');
  assert(C.keyMonLine('held (index)', 0) === 'held (index): 0x00000000  –', 'nothing held');
  assert(C.KEYMON.every(q => q.addr + q.n <= 0x2000), 'reads below 0x2000');
});
(async () => {
  // one at a time: the second request goes out only after the first finished; foreground before bg
  const order = []; const pend = [];
  const q = C.makeQueue(it => new Promise(res => { order.push('send ' + it.n); pend.push(() => { order.push('reply ' + it.n); res(it.n); }); }));
  const tick = () => new Promise(r => setTimeout(r, 0));
  const a = q.add({ n: 'poll1', bg: true }), b = q.add({ n: 'poll2', bg: true }), c = q.add({ n: 'manual' });
  await tick();
  const ok1 = order.join() === 'send poll1';
  pend.shift()(); await tick(); await tick();
  const ok2 = order.join() === 'send poll1,reply poll1,send manual';   // manual jumps ahead of poll2
  pend.shift()(); await tick(); await tick(); pend.shift()(); await tick();
  const res = await Promise.all([a, b, c]);
  try {
    assert(ok1, 'only one in flight'); assert(ok2, 'foreground first, after the reply');
    assert(order.join() === 'send poll1,reply poll1,send manual,reply manual,send poll2,reply poll2', 'whole order');
    assert(res.join() === 'poll1,poll2,manual', 'results to their callers');
    console.log('ok   queue: one request in flight, manual before background polls');
  } catch (e) { failures++; console.log('FAIL queue: ' + e.message); }
  // watchdog: a request whose start never settles does not block the queue
  const q2 = C.makeQueue(it => it.n === 'stuck' ? new Promise(() => {}) : Promise.resolve(it.n));
  let stuck = false;
  const s1 = q2.add({ n: 'stuck', timeout: 10, onStuck: () => { stuck = true; } }), s2 = q2.add({ n: 'next', timeout: 10 });
  const r2 = await Promise.race([Promise.all([s1, s2]), new Promise(r => setTimeout(() => r('hung'), 3000))]);
  try {
    assert(r2 !== 'hung' && r2[0] === null && r2[1] === 'next' && stuck, 'watchdog frees the queue');
    console.log('ok   queue watchdog: a stuck request is dropped after timeout + 1 s');
  } catch (e) { failures++; console.log('FAIL queue watchdog: ' + e.message); }
  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})();
