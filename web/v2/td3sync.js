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
  // tempo from the clock ticks (24 per beat), over the last two beats; null = no clock
  function Tempo() {
    let t = [];
    return {
      tick(now) { if (t.length && now - t[t.length - 1] > 500) t = []; t.push(now); if (t.length > 49) t.shift(); },
      bpm(now) { return t.length < 25 || now - t[t.length - 1] > 500 ? null : 2500 * (t.length - 1) / (t[t.length - 1] - t[0]); },
    };
  }
  root.TD3SYNC = { SyncIn, Tempo };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.TD3SYNC;
})(typeof window !== 'undefined' ? window : globalThis);
