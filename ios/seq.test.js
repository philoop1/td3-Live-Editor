// The plug-in's sequencer (seq.cpp) against the page's own player: node ios/seq.test.js [compiled seq.test.cpp]
'use strict';
const fs = require('fs'), path = require('path'), assert = require('assert'), { spawnSync } = require('child_process');
const root = path.join(__dirname, '..'), html = fs.readFileSync(root + '/web/v2/index.html', 'utf8');
const TD3 = require(root + '/web/td3core.js'), TD3SYNC = require(root + '/web/v2/td3sync.js');
const cut = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b, i); assert(i > 0 && j > i, a); return html.slice(i, j); };
const code = [cut('function outLater(', '// The app plays the editor'), cut('const soloSong =', 'function send(')].join('\n');
let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const cases = 400, lines = [cases];
for (let c = 0; c < cases; c++) {
  const length = (1 + Math.floor(rnd() * 16)) * (c % 5 ? 1 : 1 + Math.floor(rnd() * 8)), p = TD3.emptyPattern(length);      // some as long as 8 bars p.triplet = rnd() < 0.2;
  for (const s of p.steps) { const r = rnd(); s.mode = r < 0.65 ? 'note' : r < 0.8 ? 'tie' : 'rest'; s.note = 36 + Math.floor(rnd() * 12); s.accent = rnd() < 0.3; s.slide = rnd() < 0.35; }
  TD3.normalize(p);
  const swing = p.triplet || rnd() < 0.4 ? 50 : 50 + Math.floor(rnd() * 26), channel = Math.floor(rnd() * 16), VEL = { n: 1 + Math.floor(rnd() * 90), a: 91 + Math.floor(rnd() * 37) }, want = [];
  const S = { edit: p, channel, outNotes: new Map(), syncOut: { send: (d, t) => want.push([t / 24000, ...d]) }, mode: '' };
  const page = new Function('S', 'TD3', 'TD3SYNC', 'SG', 'SW', 'performance', 'exact', 'tickMs', 'player', 'draw', 'syncNotesOff', 'save', '$', 'VEL', code + '\nreturn soloStep;')(
    S, TD3, TD3SYNC, { pats: [] }, { v: swing }, { now: () => 0 }, { worker: null, q: [] }, () => 1000, {}, () => {}, () => {}, () => {}, () => ({}), VEL);
  page([0xFA], 0);
  const l = TD3SYNC.loopNotes(TD3, p, channel, VEL);
  for (let n = 0; n < 6 * l.ticks; n++) page(n ? [0xF8] : Object.assign([0xF8], { first: true }), n * 1000);
  lines.push(`${l.ticks} ${p.triplet ? 0.5 : swing / 100} ${l.notes.length}`, ...l.notes.map(e => e.join(' ')), want.length, ...want.map(e => e.join(' ')));
}
if (process.argv[2]) {
  const r = spawnSync(path.resolve(process.argv[2]), { input: lines.join('\n') + '\n', maxBuffer: 1e8 });
  process.stdout.write(r.stdout); process.exitCode = r.status;
}
else console.log('loopNotes: ' + cases + ' patterns made; give the compiled seq.test.cpp to compare them');
