// drives the sequencer patch in Max alone: Follow, with a played Harmony device. See test_seq.py --follow
inlets = 1; outlets = 8;
const res = { checks: {}, info: {}, runs: {} };
let cur = null, dir = '', dict = null, asked = [], sent = 0, through = 0, harmony = true;
const MAJOR = 0b101010110101, SCALE = [0, 2, 4, 5, 7, 9, 11];
// a 16th each: plain notes, two slides, a tie; the keys change the degree with every one of them
const PITCH = [36, 40, 43, 48, 36, 38, 41, 45, 47, 52, 55, 60, 36, 37, 43, 24], SLIDE = [2, 6, 7, 14], TIE = 10;
const KEYS = [60, 65, 67, 72, 48, 62, 64, 69, 71, 60, 77, 53, 55, 65, 60, 84];
const steps = PITCH.map((note, i) => i === TIE ? { mode: 'tie', note: null, accent: false, slide: false } : { mode: 'note', note, accent: false, slide: SLIDE.includes(i) });
const mod = (a, b) => ((a % b) + b) % b;
function up(n, key) {                                     // the plain way: count through the notes of C major
  const d = Math.floor((key - 60) / 12) * 7 + SCALE.indexOf(mod(key, 12)), all = [...Array(200).keys()].filter(x => SCALE.includes(x % 12)).map(x => x - 36);
  let i = all.length - 1; while (all[i] > n) i--;
  return all[i + d] + n - all[i];
}
const order = PITCH.map((_, i) => i).filter(i => i !== TIE);
const lifted = order.map(i => up(PITCH[i], KEYS[i])), plain = order.map(i => PITCH[i]);
function rec(p, v, t) { if (cur) res.runs[cur].ev.push([p, v, t]); }
function part(n, want) { cur = n; if (n) res.runs[n] = { want, ev: [] }; }
function asked_(g) { asked.push(g); if (harmony) outlet(5, 'raw', 'scale', g, 0, MAJOR, 0, 0, 'C', 'Major'); }
this.asked = asked_;
function keys(ms) {                                       // the key for step i comes ms after its tick (or before), and a wrong one in the middle of the step
  outlet(5, 'clear');
  const tick = 2500 / 120;
  for (let i = 0; i < 16; i++) {
    const t = ms < 0 ? mod(i * 6 - 1, 96) : i * 6;
    outlet(5, t, KEYS[i], ms < 0 ? tick + ms : ms);
    outlet(5, i * 6 + 3, 61, 0);                          // C#: not in C major, changes nothing
  }
}
const keepT = [], at = (s, f) => { const t = new Task(() => { try { f(); } catch (e) { res.info.error = String(e) + e.stack; post(res.info.error); } }, this); t.schedule(s * 1000); keepT.push(t); };
const check = (k, f) => { try { res.checks[k] = f(); } catch (e) { res.checks[k] = String(e); } };
function tdict(a, name) { dict = new Dict(name || a); }
function sent_(t) { sent = t; } this.sent = sent_;
function through_(t) { through = t; } this.through = through_;
function anything() { }
function loadbang() {
  // a set saved with Follow on: the menu already stands on Harmony A when the device starts
  at(0.3, () => { new Dict('x1td3state').set('state', encodeURIComponent(JSON.stringify({ 'td3.edit': JSON.stringify({ length: 16, triplet: false, steps }), 'td3.swing': '50' }))); dir = this.patcher.filepath.replace(/\\/g, '/').replace(/[^/]*$/, ''); outlet(6, 'set', 1); outlet(2, 'bang'); });
  at(0.8, () => check('a set with Follow on asks its Harmony device when it opens', () => asked.join() === '1' || asked.join()));
  at(0.9, () => { outlet(0, 'tempo', 120); outlet(0, 0); });
  let t = 1.2;
  const run = (name, ms, want, before) => { at(t, () => { if (before) before(); keys(ms); }); at(t + .1, () => { part(name, want); outlet(0, 1); }); at(t + 4, () => outlet(0, 0)); at(t + 4.3, () => part(null)); t += 4.4; };
  run('key 3 ms before the note', -3, lifted);
  run('key with the note', 0, lifted);
  run('key 7 ms after the note', 7, lifted);
  run('Follow off', 0, plain, () => outlet(6, 0));
  run('Harmony B, the keys are for A', 0, plain, () => outlet(6, 2));
  at(t, () => { outlet(5, 'clear'); outlet(7, 60); });
  at(t + .3, () => {
    check('notes on the track come through as late as the rest (12 ms)', () => Math.abs(through - sent - 12) < 3 || through - sent);
    res.info.through = through - sent;
    outlet(1, 'taken');                                   // has the device write its state; the pattern itself is not touched
    check('the pattern stays as it is written', () => {
      const s = JSON.parse(decodeURIComponent(dict.get('state') || '{}'))['td3.edit'] || 'nothing saved', bare = x => x[0] === 't' ? 't' : x;      // a tie may carry the pitch it holds
      return s.split('|').slice(1, 17).map(bare).join() === steps.map(x => bare(x.mode[0] + x.note + (x.slide ? 's' : ''))).join() || s;
    });
    const w = new File(dir + 'result.json', 'write', 'TEXT'), j = JSON.stringify(res);
    for (let i = 0; i < j.length; i += 1000) w.writestring(j.slice(i, i + 1000));
    w.close();
  });
}
