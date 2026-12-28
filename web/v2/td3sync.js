// Sync input: start, stop and clock of another program (Ableton through loopMIDI) for the TD-3.
// feed(message) -> the messages to send on. No DOM.
(function (root) {
  function SyncIn() {
    let pos = null, wait = 0, seen = 0;
    const o = {
      run: false,
      feed(d) {
        switch (d[0]) {
          case 0xF2: pos = d[1] | d[2] << 7; return [];       // song position in 16ths, sent before Continue
          case 0xFA: o.run = true; wait = 0; pos = null; return [[0xFA]];
          case 0xFB: {
            // started in the middle of a song: the TD-3 begins its pattern at the next bar, so its 1 is the song's 1
            o.run = true; wait = seen = 0;
            if (pos == null) return [[0xFB]];
            wait = (16 - pos % 16) % 16 * 6; pos = null;
            return wait ? [] : [[0xFA]];
          }
          case 0xF8:
            if (wait && seen++ === wait) { wait = 0; return [[0xFA], [0xF8]]; }
            return [[0xF8]];
          case 0xFC: o.run = false; wait = 0; pos = null; return [[0xFC]];
        }
        return [];
      },
    };
    return o;
  }
  // tempo from the clock ticks (24 per beat), over the last four beats; null = no clock
  function Tempo() {
    let t = [];
    return {
      tick(now) { if (t.length && now - t[t.length - 1] > 500) t = []; t.push(now); if (t.length > 97) t.shift(); },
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
  root.TD3SYNC = { SyncIn, Tempo, Smooth };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.TD3SYNC;
})(typeof window !== 'undefined' ? window : globalThis);
