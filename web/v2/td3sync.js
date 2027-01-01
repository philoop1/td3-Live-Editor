// Sync input: start, stop and clock of another program (Ableton through loopMIDI) for the TD-3.
// feed(message) -> the messages to send on. No DOM.
(function (root) {
  function SyncIn() {
    const BAR = 96;                       // clock ticks in 4/4
    let pos = null, n = 0;                // n: ticks since the start of the song
    const o = {
      run: false,                         // the other program runs
      free: false,                        // only its clock came, no start: the 1 is where Play was pressed
      td: 'stop',                         // the TD-3: 'play', 'wait' (starts at the next bar) or 'stop'
      feed(d) {
        switch (d[0]) {
          case 0xF2: pos = d[1] | d[2] << 7; return [];       // song position in 16ths, sent before Continue
          case 0xFA: o.run = true; o.free = false; n = 0; pos = null; o.td = 'play'; return [[0xFA]];
          case 0xFB: {
            // started in the middle of a song: the TD-3 begins its pattern at the next bar, so its 1 is the song's 1
            o.run = true; o.free = false;
            if (pos == null) { o.td = 'play'; return [[0xFB]]; }
            n = pos * 6; pos = null;
            if (n % BAR) { o.td = 'wait'; return []; }
            o.td = 'play'; return [[0xFA]];
          }
          case 0xF8:
            if (o.run && n++ % BAR === 0 && o.td === 'wait') { o.td = 'play'; return [[0xFA], [0xF8]]; }
            return [[0xF8]];
          case 0xFC: o.run = o.free = false; pos = null; o.td = 'stop'; return [[0xFC]];
        }
        return [];
      },
      // the Play button while the other program runs: stop now, start at the next bar
      toggle() {
        if (!o.run) { o.run = o.free = true; n = 0; }
        if (o.td === 'stop') { o.td = 'wait'; return []; }
        o.td = 'stop'; return [[0xFC]];
      },
    };
    return o;
  }
  // tempo from the clock ticks (24 per beat), over the last four beats; null = no clock
  function Tempo() {
    let t = [];
    return {
      tick(now) { if (t.length && now - t[t.length - 1] > 500) t = []; t.push(now); if (t.length > 97) t.shift(); },
      alive(now) { return t.length > 0 && now - t[t.length - 1] <= 500; },
      bpm(now) { return t.length < 25 || now - t[t.length - 1] > 500 ? null : 2500 * (t.length - 1) / (t[t.length - 1] - t[0]); },
    };
  }
  // Even clock out of an uneven one: a straight line through the last two beats of ticks, and each
  // tick leaves at its place on that line. tick(t) -> the evened time of this tick.
  function Smooth() {
    const N = 48, PRIOR = 3000;            // PRIOR: how much the period known before weighs while there are few ticks
    let t = [], per = null, off = 0, err = 0;
    function line() {                      // the line's value at the last tick; sets the period
      const n = t.length, mx = (n - 1) / 2; let mt = 0, sxy = 0, sxx = 0;
      for (const v of t) mt += v - t[0]; mt = t[0] + mt / n;
      for (let i = 0; i < n; i++) { sxy += (i - mx) * (t[i] - mt); sxx += (i - mx) * (i - mx); }
      if (per != null) { sxy += PRIOR / n * per; sxx += PRIOR / n; }
      if (sxx) per = sxy / sxx;
      return mt + (per || 0) * (n - 1 - mx);
    }
    const o = {
      start() { t = []; off = 0; },        // the 1 is new, the tempo stays
      tick(now) {
        if (t.length && now - t[t.length - 1] > 500) { t = []; per = null; off = 0; }
        t.push(now); if (t.length > N) t.shift();
        let v = line();
        // all to one side for a quarter beat = the tempo changed: forget the old ticks
        const e = now - v; off += (e - off) / 6; err += (Math.abs(e) - err) / 24;
        if (t.length > 12 && Math.abs(off) > 3) { t = t.slice(-7); per = (t[6] - t[0]) / 6; off = 0; v = line(); }
        return v;
      },
      jitter() { return err; },
    };
    return o;
  }
  // Swing: how many ticks later tick k of a pair of 16ths (12 ticks) comes. s: the share of the pair the
  // first 16th gets, 0.5 = straight. The ticks between move along evenly, never earlier than straight.
  function swingDelay(k, s) {
    k = (k % 12 + 12) % 12;
    return 12 * (k < 6 ? k / 6 * s : s + (k - 6) / 6 * (1 - s)) - k;
  }
  // Ableton Link as the page sees it: a straight line, beat over time (ms), renewed by the app a few times a second
  function Link() {
    const o = {
      on: false, peers: 0, blocked: 0, bpm: 120, beat: 0, t: 0, n: 0,        // n: commands sent; older answers do not count
      at: t => o.beat + (t - o.t) * o.bpm / 60000,
      time: b => o.t + (b - o.beat) * 60000 / o.bpm,
      take(s) { if (s.n < o.n) return false; Object.assign(o, s); return true; },
      tempo(bpm, now) { o.beat = o.at(now); o.t = now; o.bpm = bpm; },
      zero(t) { o.beat = 0; o.t = t; },
      bar(t) { const beat = Math.ceil(o.at(t) / 4 - 1e-6) * 4; return { beat, t: o.time(beat) }; },     // the first 1 from t on
      // A round that starts at t0 and is beats long: how long it has to take to end on Link's beat.
      // null = more than a beat off, for example because another app has joined: start again on the 1
      round(t0, beat, beats) {
        const plain = beats * 60000 / o.bpm, left = o.time(beat + beats) - t0;
        return Math.abs(left - plain) > 60000 / o.bpm ? null : Math.min(plain * 2, Math.max(plain / 2, left));
      },
    };
    return o;
  }
  // One round of a pattern as the app plays it over and over (iPad plug-in, ios/seq.cpp): [[tick, status, note, velocity], …],
  // 24 ticks to a beat, not swung. The same notes as soloStep in index.html sends.
  // How hard: vel = {n, a} without and with accent, 1 to 127. With rn / ra it is a range [softest, loudest] (nr / ar),
  // and every note gets one of its own. -> [lo, hi], the same twice = fixed
  function velRange(vel, accent) {
    const k = accent ? 'a' : 'n', r = vel && vel['r' + k] && vel[k + 'r'], ok = x => x >= 1 && x <= 127;
    if (Array.isArray(r) && ok(r[0]) && ok(r[1]) && r[0] <= r[1]) return [r[0], r[1]];
    const v = vel && ok(vel[k]) ? vel[k] : accent ? 127 : 80;
    return [v, v];
  }
  const velPick = r => r[0] + Math.floor(Math.random() * (r[1] - r[0] + 1));
  // notes: [tick, status, pitch, velocity], with a range [tick, status, pitch, softest, loudest]
  function loopNotes(TD3, p, channel, vel) {
    p = TD3.heard(p);                                     // without the muted notes
    const st = TD3.stepTicks(p), len = p.length, v = { held: null, slide: false }, out = [];
    let off = [], note = null;
    const end = is => { off = off.filter(o => { if (!is(o)) return true; note(0x80, o.note, 0); return false; }); };
    for (let n = 0; n < 3 * len * st; n++) {              // the third round: what the last one left over is in it
      note = (s, k, v, hi) => { if (n >= 2 * len * st) out.push([n - 2 * len * st, s | channel & 15, k, v].concat(hi > v ? [hi] : [])); };
      for (const o of off) o.left--;
      if (n % st === 0) {
        const i = n / st % len, r = TD3.stepVoice(v, p.steps[i], p.steps[(i + 1) % len]);
        if (r.on != null) {
          end(o => o.note === r.on);
          if (r.old != null && !r.slide) note(0x80, r.old, 0);
          note(0x90, r.on, ...velRange(vel, r.accent));
          if (r.slide) off.push({ note: r.old, left: 1 });
        }
        if (r.gate) off.push({ note: r.off, left: Math.round(st / 2) });
      }
      end(o => o.left <= 0);
    }
    return { ticks: len * st, notes: out };
  }
  root.TD3SYNC = { SyncIn, Tempo, Smooth, swingDelay, Link, loopNotes, velRange, velPick };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.TD3SYNC;
})(typeof window !== 'undefined' ? window : globalThis);
