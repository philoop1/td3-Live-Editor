// TD-3 Sequencer (Max for Live MIDI effect) - the part without a beat, runs in [v8].
// The beat is made of Max objects (build_seq.py): a script runs in Max's slow thread. Here:
//   the pattern -> [coll] (one line per tick: pitch, velocity, length in ticks; 0 = nothing)
//   the buttons Play, Randomize, Mutate, Auto, Home, Restore, also while the editor is closed
//   the editor in [jweb] (seqpage.js is its other end)   the Live set: [dict] holds what the editor has to find again
// build_seq.py puts td3core, td3random, td3scale and td3sync in front: TD3, TD3RANDOM, TD3SCALE, TD3SYNC.
inlets = 1;
outlets = 5;   // 0 coll · 1 play path · 2 jweb · 3 notes of the editor · 4 the device's labels and lamps

const NOTE_MIN = 24, NOTE_MAX = 60;
const st = { edit: TD3.emptyPattern(16), page: {} };       // page: what the editor keeps, as it is in its storage
let store = null, folder = '', ready = false, base = null, last = null;
let bpm = 120, moving = false, raw = 0, tick = 0;          // from [transport]
let free = false, silent = false, late = false, mute = false, shown = '';
const parse = (s, d) => { try { const v = JSON.parse(s); return v == null ? d : v; } catch (e) { return d; } };
const same = (a, b) => !!a && !!b && !!a.triplet === !!b.triplet && TD3.patternsEqual(TD3.normalize(a), TD3.normalize(b));     // mutes and locks do not count

// ---- the pattern for the beat
function lines() {
  const v = parse(st.page['td3.vel'], {}), vel = { n: v.n > 0 && v.n < 128 ? v.n : 80, a: v.a > 0 && v.a < 128 ? v.a : 127 };
  const l = TD3SYNC.loopNotes(TD3, st.edit, 0, vel), out = Array.from({ length: l.ticks }, () => null);
  for (const [t, s, n, v] of l.notes) {
    if ((s & 0xF0) !== 0x90) continue;
    let len = l.ticks;                                     // up to the next note-off of this pitch, round the loop
    for (const [t2, s2, n2] of l.notes) if ((s2 & 0xF0) === 0x80 && n2 === n) len = Math.min(len, (t2 - t - 1 + 2 * l.ticks) % l.ticks + 1);
    out[t % l.ticks] = [n, v, len];
  }
  return out;
}
function swingNow() { const s = Number(parse(st.page['td3.swing'], 50)); return s >= 50 && s <= 75 ? s : 50; }
function channel() { const c = Number(parse(st.page['td3.outCh'], 0)); return c >= 0 && c < 16 ? c | 0 : 0; }
function toBeat() {
  face();
  const l = lines();
  l.forEach((e, i) => e ? outlet(0, i, e[0], e[1], e[2]) : outlet(0, i, 0, 0, 0));
  outlet(1, 'ticks', l.length);
  outlet(1, 'swing', st.edit.triplet ? 0 : swingNow() / 50 - 1);      // 0 = straight
  outlet(1, 'channel', channel() + 1);
}
function keep() {
  lamps();
  if (store) store.set('state', encodeURIComponent(JSON.stringify(short())));
}
// a pattern in few letters: 128 steps as JSON would be too long for the set's [dict] and for the page's address
function pack(j) {
  const p = parse(j, null);
  return !p || !Array.isArray(p.steps) ? j : '~' + p.length + (p.triplet ? 't' : '') + (p.part ? 'p' + p.part : '') + (p.mute ? 'm' + p.mute : '') + (p.lock ? 'k' + p.lock : '') + '|' +
    p.steps.slice(0, Math.max(16, p.length)).map(s => s.mode[0] + (s.note == null ? '' : s.note) + (s.accent ? 'a' : '') + (s.slide ? 's' : '')).join('|');
}
function unpack(s) {                                       // the same in seqpage.js
  if (s[0] !== '~') return s;
  const [h, ...q] = s.slice(1).split('|');
  const list = k => { const m = h.match(new RegExp(k + '([\\d,]+)')); return m ? m[1].split(',').map(Number) : undefined; };
  return JSON.stringify({ length: parseInt(h, 10), triplet: /t/.test(h), part: (list('p') || [])[0], mute: list('m'), lock: list('k'), steps: q.map(x => ({ mode: { n: 'note', t: 'tie', r: 'rest' }[x[0]],
    note: /\d/.test(x) ? parseInt(x.slice(1), 10) : null, accent: /a/.test(x), slide: /s/.test(x) })) });
}
function short() {
  const o = Object.assign({}, st.page);
  for (const k of ['td3.edit', 'td3.first']) if (o[k]) o[k] = pack(o[k]);
  return o;
}
function pattern(p) {
  st.edit = TD3.normalize(TD3.clonePattern(p));
  st.page['td3.edit'] = JSON.stringify(st.edit);
}

// Auto is lit on the device as in the editor; Restore is active while there is something to bring back
const lit = {};
function lamp(k, a, on) { if (lit[k] !== on) { lit[k] = on; outlet(4, k, a, on ? 1 : 0); } }
function lamps() {
  lamp('auto', 'set', st.page['td3.mutAuto'] === 'true');
  lamp('restore', 'active', !!first() && !same(first(), st.edit));
  const c = TD3RANDOM.clean(parse(st.page['td3.rnd'], {}).mutate, 'mutate').change;
  if (lit.change !== c) { lit.change = c; outlet(4, 'change', 'set', c); }
}
// the fader Change: how many steps of every bar (pattern) a Mutate changes, 0 to 16; the same setting as in the editor
let moved = 0;
function change(v) {
  if (!store) { delete lit.change; return; }               // Live sets the fader while it loads: the set's own state counts
  const set = parse(st.page['td3.rnd'], {}), m = TD3RANDOM.clean(set.mutate, 'mutate');
  v = Math.max(0, Math.min(16, Math.round(v))); lit.change = v; moved = Date.now();
  if (m.change === v && m.on.change) return;
  m.change = v; m.on.change = true; set.mutate = m;        // moving it also switches it on
  st.page['td3.rnd'] = JSON.stringify(set);
  keep();
  if (ready) toPage('change', v);
}
// the small screen
let drawn = '', head = -1;
function face() { const s = pack(JSON.stringify(st.edit)) ; if (s !== drawn) { drawn = s; outlet(4, 'view', 'pattern', s); } }
function faceHead(n) { if (n !== head) { head = n; outlet(4, 'view', 'at', n); } }
function autob(v) {
  if (!store) { delete lit.auto; return; }                 // Live sets the button while it loads: the set's own state counts
  lit.auto = !!v;
  st.page['td3.mutAuto'] = v ? 'true' : 'false';
  keep();
  if (ready) toPage('mutauto', !!v);
}

// ---- Play. Live runs: the button silences the pattern at once and lets it in again on the next 1 (late; the Max objects
// do that to the tick and say 'started'). Live stands still: it plays by itself
function gates() {
  outlet(1, 'live', silent || mute ? 0 : 1);
  if (!playing()) outlet(1, 'quiet');
  label();
}
function playing() { return !mute && (moving ? !silent : free); }
function play() {
  if (moving) {
    if (silent) late = !late; else silent = true;          // a second click while it waits: it stays silent
    outlet(1, 'late', late && !mute ? 1 : 0);
  }
  else { free = !free; outlet(1, 'free', free && !mute ? 1 : 0); }
  gates();
}
function started() { late = false; silent = false; gates(); }
function label() {
  const now = playing() ? 'Stop' : late ? 'Wait ...' : 'Play';
  if (now !== shown) { shown = now; outlet(4, 'play', 'text', now); }
}
// 33 times a second: tempo, does Live run, its place, the last tick played
function poll(tempo, on, ticks, t) {
  bpm = tempo; raw = ticks; tick = t;
  if (!!on !== moving) {
    moving = !!on; silent = late = false; free = false;           // the beat has stopped the free run itself
    outlet(1, 'free', 0); outlet(1, 'late', 0);
    if (!moving) outlet(1, 'offset', 0);                   // from Live's own 1 again
    gates();
  }
  autoPoll();
  const len = st.edit.length;
  faceHead(playing() ? ((Math.floor(tick / TD3.stepTicks(st.edit)) % len) + len) % len : -1);
  if (ready) outlet(2, 'host', bpm, raw / 480, tick, playing() ? 1 : 0, moving ? 1 : 0);
}

// ---- Auto of Mutate: once per bar, a longer pattern once per round, on the last step before the 1. The editor does it while it is awake (it knows what
// the hand is doing there); the page of a closed window sleeps, then it is done here.
const au = { lap: null, laps: 0, asked: 0, awake: false };
function autoPoll() {
  if (au.asked && Date.now() - au.asked > 150) { au.asked = 0; au.awake = false; autoRoll(); }   // no answer
  if (st.page['td3.mutAuto'] !== 'true' || !playing()) { au.lap = null; au.laps = 0; au.asked = 0; return; }
  const step = TD3.stepTicks(st.edit), L = st.edit.length, bar = st.edit.triplet ? 12 : 16;
  const lap = Math.floor((tick + step) / (L * step));             // goes up with the last step
  if (au.lap === null || lap < au.lap) { au.lap = lap; return; }
  if (lap === au.lap) return;
  au.lap = lap;
  if (++au.laps < Math.max(1, Math.round(bar / L))) return;
  au.laps = 0;
  if (ready && au.awake) { au.asked = Date.now(); outlet(2, 'auto', au.asked); }
  else autoRoll();
}
function autoRoll() {
  const c = TD3RANDOM.clean(parse(st.page['td3.rnd'], {}).mutate, 'mutate');
  if (c.on.change && c.change) roll('mutate', 'auto');
  if (ready) outlet(2, 'probe', Date.now());                // awake again?
}
function here() {                                          // the page is awake (again): it gets what it missed
  au.asked = 0;
  if (!au.awake) { au.awake = true; toPage('auto', st.edit); toPage('change', lit.change); }
}

// ---- Randomize, Mutate on the device; while it follows, with root and scale of the Harmony device
function env() {
  const o = parse(st.page['td3.scale'], {}), f = TD3SCALE.FAMILIES.find(x => x.key === o.key), g = f && f.groups[o.g], c = g && TD3SCALE.choices(g)[o.d];
  const cust = Array.isArray(o.cust) && o.cust.length && o.cust.every(x => x >= 0 && x < 12) ? o.cust : null;
  if (leader) return { ks: null, root: leader.root, steps: leader.steps, lo: NOTE_MIN, hi: NOTE_MAX, beat: st.edit.triplet ? 3 : 4, part: TD3.partLen(st.edit) };
  return { ks: null, root: o.root >= 0 && o.root < 12 ? o.root : 0, steps: cust || (c ? c.steps : null), lo: NOTE_MIN, hi: NOTE_MAX, beat: st.edit.triplet ? 3 : 4, part: TD3.partLen(st.edit) };
}
function first() { const f = parse(st.page['td3.first'], null); return f && Array.isArray(f.steps) ? TD3.normalize(f) : null; }
function roll(mode, kind) {
  if (!first()) st.page['td3.first'] = JSON.stringify(st.edit);
  const set = parse(st.page['td3.rnd'], {});
  const f = first();                               // home: what Mutate comes back to
  if (f && f.length === st.edit.length) base = f;
  else if (!same(st.edit, last) || !base || base.length !== st.edit.length) base = TD3.clonePattern(st.edit);
  pattern(mode === 'mutate' ? TD3RANDOM.mutate(st.edit, TD3RANDOM.clean(set.mutate, 'mutate'), env(), base) : TD3RANDOM.roll(st.edit, TD3RANDOM.clean(set.new, 'new'), env()));
  last = TD3.clonePattern(st.edit);
  fresh(kind);
}
function fresh(kind) { toBeat(); keep(); if (ready) toPage(kind || 'edit', st.edit); }
// Restore: back to the first pattern. Set home: this one is the first one from now on
function restore() { const f = first(); if (!f || same(f, st.edit)) return; pattern(TD3.withFlags(f, st.edit)); base = null; fresh(); }
function taken() {
  st.page['td3.first'] = JSON.stringify(st.edit); base = null; keep();
  if (ready) toPage('first', st.edit);
}
function randomize() { roll('new'); }
function mutate() { roll('mutate'); }
// ---- Follow: a "Midi Mutator Harmony" device on another track says root, scale and degree, all notes that leave move with it.
// The pattern stays as it is written. Keys and notes have a beat, so the Max objects (lift() in build_seq.py) move the notes;
// here two tables are made for them: key -> degree (one number: octave and place in the scale) and place, pitch -> pitch
let group = 0, leader = null, lifted = '';                 // group 0 = off, 1 = A, 2 = B
const ALL12 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], mod = (a, b) => ((a % b) + b) % b;
// degree and lift: the same as in Midi Mutator (scales.js). A key: [octave, place], the root from C3 (60) up is [0, 0]; null = not in the scale
function degree(note, tonic, steps) { const d = note - 60 - tonic, k = steps.indexOf(mod(d, 12)); return k < 0 ? null : [Math.floor(d / 12), k]; }
// a note moved by so many notes of the scale; one between two notes of it keeps its distance to the lower one
function lift(note, by, tonic, s) {
  if (!by) return note;
  const d = note - tonic, c = mod(d, 12); let o = Math.floor(d / 12), i = s.length - 1;
  while (i >= 0 && s[i] > c) i--;
  if (i < 0) { i = s.length - 1; o--; }
  const rest = d - o * 12 - s[i], k = i + by;
  return tonic + (o + Math.floor(k / s.length)) * 12 + s[mod(k, s.length)] + rest;
}
const code = (oct, at) => at + 16 * (oct + 20);
function tables() {
  const r = leader ? leader.root : 0, s = leader ? leader.steps || ALL12 : null, now = s ? r + ':' + s : 'none';
  if (now === lifted) return;
  lifted = now;
  for (let k = 0; k < 128; k++) { const d = s && degree(k, r, s); outlet(1, 'keys', k, d ? code(d[0], d[1]) : -1); }
  for (let at = 0; at < (s ? s.length : 1); at++) for (let n = 0; n < 128; n++) outlet(1, 'lifts', at * 128 + n, s ? lift(n, at, r, s) : n);
}
function follow(g) {
  g = Math.max(0, Math.min(2, g | 0));
  if (g === group) return;
  group = g; leader = null;
  outlet(1, 'group', 0); outlet(1, 'degree', code(0, 0)); tables();        // no shift until the Harmony device has answered
  if (ready) toPage('lead', null);
  if (g) { outlet(1, 'group', g); outlet(1, 'ask', g); }
}
function lead(g, root, mask, oct, at, ...name) {           // what a Harmony device says about itself
  if (!group || g !== group) return;
  const steps = mask >= 4095 || mask <= 0 ? null : ALL12.filter(s => mask >> s & 1), was = leader;
  leader = { root, steps, name: steps ? name.join(' ') : '', group };
  tables(); outlet(1, 'degree', code(oct, Math.min(at, (steps || ALL12).length - 1)));
  if (ready && JSON.stringify(was) !== JSON.stringify(leader)) toPage('lead', leader);
}

// ---- the Live set
function dictionary(name) {                                // comes when the device is there, with the set's content in it
  store = new Dict(name);
  const s = store.get('state');
  if (typeof s === 'string' && s) take(parse(decodeURIComponent(s), {}));
  tables(); toBeat(); gates(); lamps();
  if (folder) load();
}
function take(page) {
  for (const k of Object.keys(page)) if (k.startsWith('td3.') && typeof page[k] === 'string') st.page[k] = unpack(page[k]);
  const e = parse(st.page['td3.edit'], null);
  if (e && Array.isArray(e.steps)) { try { st.edit = TD3.normalize(e); } catch (x) { /* keep the pattern there is */ } }
}

// ---- the editor
const CHUNK = 1500;
function toPage(kind, o) {
  const s = encodeURIComponent(JSON.stringify(o)), n = Math.ceil(s.length / CHUNK);
  for (let i = 0; i < n; i++) outlet(2, 'part', kind, i, n, 'x' + s.slice(i * CHUNK, (i + 1) * CHUNK));
}
function path(f) { folder = String(f).replace(/\\/g, '/').replace(/[^/]*$/, ''); }     // of the device
function load() {
  ready = false; au.awake = false;
  outlet(2, 'url', 'file:///' + encodeURI(folder + 'web/v2/index.html') + '?maxseq#' + encodeURIComponent(JSON.stringify(short())));
}
let parts = [];
function page(kind, i, n, s) {
  if (i === 0) parts = [];
  parts[i] = String(s).slice(1);
  if (i < n - 1) return;
  const o = parse(decodeURIComponent(parts.join('')), null);
  if (!o) return;
  if (kind === 'host') {
    if (!au.awake && ready && st.page['td3.mutAuto'] === 'true' && playing()) delete o.page['td3.edit'];   // a page half asleep has an old pattern
    if (Date.now() - moved < 500 && o.page['td3.rnd']) {     // the hand is on the fader: what the page says is from before
      const r = parse(o.page['td3.rnd'], {}); if (r.mutate) { r.mutate.unit = 'steps'; r.mutate.change = lit.change; o.page['td3.rnd'] = JSON.stringify(r); }
    }
    const m = !!o.mute;
    take(o.page); toBeat(); keep();
    if (m !== mute) { mute = m; if (late) { late = false; outlet(1, 'late', 0); } if (!moving) outlet(1, 'free', free && !mute ? 1 : 0); gates(); }
  } else if (kind === 'save') saveFile(o);
}
function pageready() {                                     // also when Live has loaded the page anew: it may start with an old pattern
  ready = true; au.awake = true; toPage('auto', st.edit); toPage('lead', leader);
}
function press() { play(); }
function note(s, k, v, delay) { outlet(3, s, k, v, delay); }
function noteclear() { outlet(1, 'noteclear'); }
function saveFile(o) {
  const name = String(o.name).replace(/[\\/:*?"<>|]/g, '_'), dot = name.lastIndexOf('.');
  let f = folder + 'Files/' + name;
  for (let k = 2; k < 1000 && there(f); k++) f = folder + 'Files/' + (dot > 0 ? name.slice(0, dot) + ' ' + k + name.slice(dot) : name + ' ' + k);
  const w = new File(f, 'write', 'TEXT');
  const ok = w.isopen;
  if (ok) { for (let i = 0; i < o.d.length; i += 512) w.writebytes(o.d.slice(i, i + 512)); w.eof = o.d.length; w.close(); }
  toPage('saved', { ok: !!ok, path: f });
}
function there(f) { const r = new File(f, 'read'), ok = r.isopen; if (ok) r.close(); return ok; }
function anything() { }                                    // onloadstart, title ... of [jweb]
