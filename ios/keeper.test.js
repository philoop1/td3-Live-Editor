// node ios/keeper.test.js: the page's own player (cut out of web/v2/index.html) falls asleep again and again.
// What goes out has to be the same, note for note, as from a page that never sleeps.
'use strict';
const fs = require('fs'), path = require('path'), assert = require('assert');
const root = path.join(__dirname, '..'), html = fs.readFileSync(root + '/web/v2/index.html', 'utf8');
const TD3 = require(root + '/web/td3core.js'), TD3SYNC = require(root + '/web/v2/td3sync.js');
const cut = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b, i); assert(i > 0 && j > i, a); return html.slice(i, j); };
const code = [cut('let player = null;', '// Clock, start and stop'), cut('function midiOut(', '// Swing: the TD-3 gets'),
  cut('function tickMs()', '$(\'playBtn\').onclick'), cut('function linkStart(', 'if (HOST) {'), cut('function startPlay()', '// ---------- SysEx')].join('\n');
const fresh = () => { const f = root + '/ios/keeper.js'; delete require.cache[require.resolve(f)]; return require(f); };
let seed = 5; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

function run({ pattern, bpm, swing, td3, clock = true, sync = false, sleeps, until, stopAt, link = null }) {
  const keeper = fresh(), sent = [];
  let time = 1000, timer = null, dropped = 0;
  const go = (id, b, at) => sent.push([at == null ? time : Math.max(at, time), id, ...b]);
  const port = id => ({ id, send(d, t) { if (keeper.page(id, Array.from(d), t == null ? null : t, !!d.first, time)) go(id, d, t); else dropped++; },
    silent(d, t) { if (t != null) keeper.page(id, Array.from(d), t, !!d.first, time, true); },
    clear() { keeper.clear(); for (let i = sent.length; i--;) if (sent[i][1] === id && sent[i][0] > time) sent.splice(i, 1); } });
  const S = { output: td3 ? port('td3') : null, syncOut: port('apps'), clockOut: sync ? port('sync') : null, edit: pattern, channel: 0, outNotes: new Map(), mode: '' };
  const el = { bpm: { value: bpm }, syncOutClk: { checked: clock } };
  const $ = id => el[id] || (el[id] = { classList: { add() {}, remove() {} } });
  let hidden = false;
  const page = new Function('document', 'S', '$', 'TD3', 'TD3SYNC', 'SG', 'SW', 'performance', 'setInterval', 'clearInterval', 'exact', 'draw', 'sgTdStopped', 'syncNotesOff', 'LK', 'VEL',
    code + '\nconst barLen = p => p.triplet ? 12 : 16, overLong = () => false; return { startPlay, stopPlay, hide() { if (player && player.from) scheduleLoop(); } };')({ get hidden() { return hidden; } }, S, $, TD3, TD3SYNC, { pats: [] }, { v: swing }, { now: () => time },
    f => (timer = f), () => { timer = null; }, { q: [], worker: null }, () => {}, () => {}, t => { for (const [st, n] of S.outNotes.values()) S.syncOut.send([st, n, 0], t); S.outNotes.clear(); }, link && Object.assign(TD3SYNC.Link(), link), { n: 80, a: 127 });
  page.startPlay();
  for (; time < until; time += 20) {
    if (stopAt && time >= stopAt) { stopAt = 0; page.stopPlay(); }
    const asleep = sleeps.some(([a, b]) => time >= a && time < b);
    if (asleep && !hidden) { hidden = true; page.hide(); } else if (!asleep) hidden = false;
    if (timer && !asleep) timer();
    for (const [id, b, at] of keeper.tick(time)) go(id, b, at);
  }
  const list = sent.filter(e => e[0] < until - 1000.37).sort((a, b) => a[0] - b[0]);
  return { list, dropped, rounds: keeper.rounds() };
}
const key = e => e.slice(1).join(' ');
function same(a, b, what) {
  const by = l => { const m = {}; for (const e of l) (m[key(e)] = m[key(e)] || []).push(e[0]); return m; }, x = by(a), y = by(b);
  assert.deepStrictEqual(Object.keys(y).sort(), Object.keys(x).sort(), what);
  let off = 0;
  for (const k in x) { assert.strictEqual(y[k].length, x[k].length, what + ': ' + k); x[k].forEach((t, i) => { off = Math.max(off, Math.abs(t - y[k][i])); }); }
  assert(off < 1, `${what}: ${off} ms off`);
  return off;
}
let runs = 0, worst = 0, played = 0;
for (let i = 0; i < 400; i++) {
  const length = (1 + Math.floor(rnd() * 16)) * (i % 5 ? 1 : 1 + Math.floor(rnd() * 8)), p = TD3.emptyPattern(length); p.triplet = rnd() < 0.2;
  for (let k = 0; k < length; k++) {
    const s = p.steps[k], r = rnd();
    s.mode = r < 0.65 ? 'note' : r < 0.8 ? 'tie' : 'rest'; s.note = 36 + Math.floor(rnd() * 12); s.accent = rnd() < 0.3; s.slide = rnd() < 0.35;
  }
  if (rnd() < 0.2) p.steps[length - 1].mode = 'note';
  const o = { pattern: TD3.normalize(p), bpm: 60 + Math.floor(rnd() * 180), swing: rnd() < 0.5 || length % 2 ? 50 : 50 + Math.floor(rnd() * 25), td3: rnd() < 0.5, clock: rnd() < 0.6, sync: rnd() < 0.4, until: 90000 };
  if (i % 4 === 3) o.link = { on: true, peers: 1, bpm: o.bpm + 0.37, beat: rnd() * 9, t: 1000 };      // another app has given the 1
  if (p.triplet) o.swing = 50;
  const round = length * TD3.stepTicks(p) * 2500 / o.bpm, sleeps = [];
  for (let t = 1500 + (o.link ? 240000 / o.bpm : 0) + 2 * round + rnd() * 5000; t < 85000;) { const e = t + rnd() * rnd() * 40000; sleeps.push([t, e]); t = e + 300 + rnd() * 6000; }
  const plain = run({ ...o, sleeps: [] }), slept = run({ ...o, sleeps });
  // who gets what: Sync the clock and no notes, Notes the clock only if wanted
  const got = (id, st) => slept.list.some(e => e[1] === id && (st === 0xF8 ? e[2] === st : (e[2] & 0xF0) === st));
  assert.strictEqual(got('apps', 0xF8), o.clock, 'clock on the notes port'); assert.strictEqual(got('sync', 0xF8), o.sync, 'clock on the sync port');
  assert(!got('sync', 0x90) && !got('sync', 0x80), 'notes on the sync port');
  if (o.link) {
    const first = slept.list.find(e => e[2] === 0xF8 || (e[2] & 0xF0) === 0x90 || e[2] === 0xFA), l = Object.assign(TD3SYNC.Link(), o.link);
    if (first && first[2] !== 0x90) { const b = l.at(first[0]) / 4; assert(Math.abs(b - Math.round(b)) < 1e-6, 'Play does not start on the 1 of Link'); }
  }
  assert.strictEqual(plain.rounds, 0, 'the keeper plays although the page is awake');
  worst = Math.max(worst, same(plain.list, slept.list, `run ${i}, ${JSON.stringify({ length, bpm: o.bpm, swing: o.swing, td3: o.td3, clock: o.clock, sync: o.sync, triplet: p.triplet })}`));
  played += slept.rounds; runs++;
}
// Asleep from the first round on: every note still ends. Stop ends everything.
for (let i = 0; i < 100; i++) {
  const p = TD3.emptyPattern(16);
  for (const s of p.steps) { s.mode = rnd() < 0.8 ? 'note' : 'rest'; s.note = 36 + Math.floor(rnd() * 5); s.slide = rnd() < 0.5; }
  p.steps[15].mode = 'note';
  const r = run({ pattern: TD3.normalize(p), bpm: 126, swing: 50, td3: false, sleeps: [[1100, 30000]], until: 45000, stopAt: 40000 });
  const on = {}; let last = 0;
  for (const [t, , st, n, v] of r.list) { if (st === 0x90) on[n] = t; else if (st === 0x80) delete on[n]; last = st === 0xFC ? t : last;
    for (const n in on) assert(t - on[n] < 2200, `note ${n} hangs`); }
  assert(last > 0 && !Object.keys(on).length && !r.list.some(e => e[0] > last + 1), 'Stop does not end everything');
}
// Random velocities go on being random, inside their range; the rest stays as it was sent
{
  const k = fresh(), vels = new Set();
  for (let r = 0; r < 2; r++) for (let i = 0; i < 96; i++) { k.page('a', [0xF8], r * 1920 + i * 20, i === 0, 0); if (i === 0) k.page('a', [0x90, 40, 25], r * 1920, false, 0, false, [20, 29]); if (i === 6) k.page('a', [0x90, 41, 77], r * 1920 + 120, false, 0, false, null); }
  for (let t = 1000; t < 400000; t += 20) for (const [, b] of k.tick(t)) { if (b[0] === 0x90 && b[1] === 40) vels.add(b[2]); if (b[1] === 41) assert(b[2] === 77 || b[0] === 0x80); }
  assert(vels.size === 10 && [...vels].every(v => v >= 20 && v <= 29), 'random velocity while asleep: ' + [...vels]);
}
// The app itself was asleep: it goes on with the beat and does not send everything at once.
{
  const k = fresh(); for (let r = 0; r < 2; r++) for (let i = 0; i < 96; i++) k.page('a', [0xF8], r * 1920 + i * 20, i === 0, 0);
  const out = k.tick(600000); assert(out.length <= 192 && out.every(e => e[2] > 597000), 'a flood after a long sleep');
}
console.log(`keeper: ${runs} patterns, ${played} rounds played for a sleeping page, never more than ${worst.toFixed(3)} ms off`);
