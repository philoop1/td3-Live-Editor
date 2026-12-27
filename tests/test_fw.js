// node tests/test_fw.js [RV0.syx] — the firmware tab (web/v2/td3fw.js): .syx decode/encode, the plus
// patch and the flash protocol against a simulated TD-3. With rv0's 30.3.0 file (argument or
// I:/Downloads/td-3-n0nx0xed_30.3.0.syx) it also checks the plus build byte for byte against Python.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const W = require('../web/v2/td3fw.js');

let failures = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const PATCH = JSON.parse(fs.readFileSync(path.join(__dirname, '../firmware/patches/plus-stage7g.json'), 'utf8'));
const msg = body => Uint8Array.from([...W.PREFIX, ...body, 0xF7]);

// a small synthetic update file: header + frames with 4 image bytes each, filler bits set
function synth(img, per = 4) {
  const sum = W.checksum(img), fr = [];
  const h = [...W.PREFIX, 0x0A, 0x00];
  for (let k = 0; k < 4; k++) h.push((img.length >> (7 * k)) & 0x7F);
  for (let k = 0; k < 4; k++) h.push((sum >> (7 * k)) & 0x7F);
  h.push(...Array.from('TD-3', c => c.charCodeAt(0)), 1, 3, 7, 0xF7);
  fr.push(h);
  for (let k = 0; k * per < img.length; k++) {
    const g = [...W.PREFIX, 0x0B, 0x00, k & 0x7F, k >> 7, 0, 0];
    for (let i = k * per; i < Math.min(img.length, (k + 1) * per); i++) g.push(((img[i] >> 4) << 2) | 0x41, ((img[i] & 15) << 2) | 0x02);
    g.push(0xF7); fr.push(g);
  }
  return Uint8Array.from(fr.flat());
}

test('decode / encode round trip (synthetic), header size + sum, filler bits kept', () => {
  const img = Uint8Array.from({ length: 10 }, (_, i) => (i * 37 + 5) & 255);
  const syx = synth(img);
  const d = W.decode(syx);
  assert.deepStrictEqual(Array.from(d.img), Array.from(img));
  assert.strictEqual(d.info.version, '1.3.7');
  assert.deepStrictEqual(Array.from(W.encode(syx, img)), Array.from(syx));
  const longer = Uint8Array.from({ length: 14 }, (_, i) => 255 - i);   // more frames than the template
  assert.deepStrictEqual(Array.from(W.decode(W.encode(syx, longer)).img), Array.from(longer));
});
test('decode refuses broken files', () => {
  const img = Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]);
  const syx = synth(img);
  const bad = Uint8Array.from(syx); bad[13] ^= 1;                     // sum byte
  assert.throws(() => W.decode(bad), /checksum/);
  const bad2 = Uint8Array.from(syx); bad2[9] = 9;                     // size
  assert.throws(() => W.decode(bad2), /size/);
  assert.throws(() => W.decode(Uint8Array.from([0xF0, 0x43, 0x10, 0xF7])), /not a TD-3/);
  assert.throws(() => W.decode(Uint8Array.from([...syx.slice(0, 30)])), /unterminated|not a TD-3/);
});
test('applyPatch refuses a wrong base and checks the result', async () => {
  await assert.rejects(W.applyPatch(new Uint8Array(PATCH.base.size), PATCH), /not the firmware file/);
  await assert.rejects(W.applyPatch(new Uint8Array(4), { format: 'x', version: 1 }), /unknown patch/);
});
test('web copy of the patch = firmware/patches (served with the app)', () => {
  const a = fs.readFileSync(path.join(__dirname, '../firmware/patches/plus-stage7g.json'), 'utf8');
  const b = fs.readFileSync(path.join(__dirname, '../web/v2/patches/plus-stage7g.json'), 'utf8');
  assert.strictEqual(a.replace(/\r/g, ''), b.replace(/\r/g, ''));
});
test('fwMsg never builds 7D, 50, 5C, 58', () => {
  for (const c of [0x7D, 0x50, 0x5C, 0x58]) assert.throws(() => W.fwMsg([c]));
  assert.strictEqual(W.hx(W.fwMsg([0x02])), 'F0 00 20 32 00 01 0A 02 F7');
});
test('the source sends 03 30 only from flashRun, and never 7D / 50 / 5C', () => {
  const src = fs.readFileSync(path.join(__dirname, '../web/v2/td3fw.js'), 'utf8');
  assert.strictEqual((src.match(/0x03, 0x30/g) || []).length, 1);     // the one UPDATE constant
  assert.strictEqual((src.match(/\bUPDATE\b/g) || []).length, 3);     // defined + 2 uses in flashRun
  assert.ok(!/fwMsg\(\[0x(7D|50|5C|58)/i.test(src));
});

// simulated TD-3 (port of flash.py's SimMidi)
function sim(o = {}) {
  const s = { mode: o.mode || 0, online: true, q: [], received: [], sent: [], rebootAt: 0, dropAfter: o.dropAfter || -1, reject: o.reject || -1,
    pat: Array.from({ length: 64 }, (_, i) => [...W.PREFIX, 0x78, i >> 4, i & 15, ...new Array(10).fill(i & 0x7F), 0xF7]), written: [] };
  const now = () => Date.now();
  s.io = {
    async connect() { if (s.rebootAt && now() > s.rebootAt) { s.online = true; s.mode = s.afterMode; s.rebootAt = 0; } return s.online; },
    close() { s.q = []; },
    send(d) {
      if (!s.online) throw new Error('send failed');
      d = Array.from(d); s.sent.push(W.hx(d)); const c = d[7];
      if ([0x7D, 0x50, 0x5C, 0x58].includes(c)) throw new Error('forbidden command sent');
      if (c === 0x02) s.q.push(msg([0x03, s.mode]));
      else if (c === 0x08 && s.mode === 0) s.q.push(msg([0x09, 0x00, 1, 3, 7]));
      else if (c === 0x77 && s.mode === 0) s.q.push(Uint8Array.from(s.pat[d[8] * 16 + d[9]]));
      else if (c === 0x78 && s.mode === 0) { s.written.push(d); s.q.push(msg([0x01, 0, 0])); }
      else if (c === 0x03 && d[8] === 0x30) {
        s.q.push(msg([0x01, 0, 0]));
        if (s.mode === 0) { s.online = false; s.rebootAt = now() + 50; s.afterMode = 0x31; }
      } else if (s.mode === 0x31 && (c === 0x0A || c === 0x0B)) {
        s.received.push(W.hx(d));
        if (s.received.length === s.dropAfter) return;
        s.q.push(msg(s.received.length === s.reject ? [0x01, 0x05, 0] : [0x01, 0, 0]));
        if (s.received.length === s.total) { s.online = false; s.rebootAt = now() + 50; s.afterMode = 0; }
      }
    },
    recv: async () => s.q.shift() || null,
    sleep: ms => new Promise(r => setTimeout(r, Math.min(ms, 5))),
  };
  return s;
}
const fast = { rebootWait: 10, reconnectMs: 2000, gap: 0, ackMs: 50 };
const frames = W.parse(synth(Uint8Array.from({ length: 12 }, (_, i) => i))).all;

test('flash: backup, reboot into update mode, all blocks, write back', async () => {
  const s = sim(); s.total = frames.length; const log = [];
  const dumps = await W.backupRun(s.io, t => log.push(t));
  assert.strictEqual(dumps.length, 64);
  assert.deepStrictEqual(dumps[17].slice(7, 10), [0x78, 1, 1]);
  let last = 0;
  await W.flashRun(s.io, frames, t => log.push(t), (i) => { last = i; }, fast);
  assert.deepStrictEqual(s.received, frames.map(f => W.hx(f)));
  assert.strictEqual(last, frames.length);
  assert.strictEqual(s.sent.filter(x => x === 'F0 00 20 32 00 01 0A 03 30 F7').length, 2);
  await W.writeBack(s.io, dumps, t => log.push(t), fast);
  assert.strictEqual(s.written.length, 64);
  assert.ok(!s.sent.some(x => /0A (7D|50|5C|58)/.test(x.slice(18, 23))));
});
test('flash continues in update mode', async () => {
  const s = sim({ mode: 0x31 }); s.total = frames.length;
  await W.flashRun(s.io, frames, () => {}, null, fast);
  assert.deepStrictEqual(s.received, frames.map(f => W.hx(f)));
});
test('flash: missing ack and rejected block stop with a clear error', async () => {
  const s = sim({ mode: 0x31, dropAfter: 2 });
  await assert.rejects(W.flashRun(s.io, frames, () => {}, null, fast), /block 2 of/);
  const s2 = sim({ mode: 0x31, reject: 3 });
  await assert.rejects(W.flashRun(s2.io, frames, () => {}, null, fast), /rejected block 3/);
  assert.strictEqual(s2.received.length, 3);
});
test('flash: no answer / never back in update mode', async () => {
  const s = sim(); s.io.send = () => {};
  await assert.rejects(W.flashRun(s.io, frames, () => {}, null, fast), /does not answer/);
  const s2 = sim(); s2.io.connect = async () => false;
  await assert.rejects(W.flashRun(s2.io, frames, () => {}, null, { ...fast, reconnectMs: 30 }), /Unplug and replug/);
});

const rv0 = process.argv[2] || 'I:/Downloads/td-3-n0nx0xed_30.3.0.syx';
if (fs.existsSync(rv0)) {
  test('rv0 30.3.0 + plus-stage7g = the Python build byte for byte (sha256 e49cb7aed679…)', async () => {
    const data = new Uint8Array(fs.readFileSync(rv0));
    const d = await W.describe(data, 'rv0');
    assert.strictEqual(d.shaImg, PATCH.base.sha256);
    assert.deepStrictEqual(Array.from(W.encode(data, d.img)), Array.from(data));     // re-encode byte-exact
    const syx = await W.buildPlus(data, PATCH);
    const p = await W.describe(syx, 'plus');
    assert.ok((await W.sha256(syx)).startsWith('e49cb7aed679'), await W.sha256(syx));
    assert.strictEqual(p.shaImg, PATCH.result.sha256);
    assert.strictEqual(p.img.length, 55296); assert.strictEqual(p.info.sum, PATCH.result.sum);
    console.log('     plus: ' + p.frames.length + ' frames, ' + syx.length + ' bytes');
  });
} else console.log('skip rv0 check: ' + rv0 + ' not found');

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); console.log('ok   ' + name); }
    catch (e) { failures++; console.log('FAIL ' + name + '\n     ' + (e && e.message)); }
  }
  console.log(failures ? failures + ' failed' : 'all passed');
  process.exit(failures ? 1 : 0);
})();
