// Goes on with the pattern while the page is asleep. Runs in the app itself (JavaScriptCore), not in the page.
// iPadOS can stop the page behind another app, whatever keeps the app awake. The page sends each round of the
// pattern ahead, its first clock tick marked. The keeper remembers the round, and when the next one does not
// come in time it plays the same round again, exactly in time. When the page is back it catches up on what it
// missed: those rounds have been played and are dropped, up to the first one that has not.
// All times in ms on the page's clock. Test: node ios/keeper.test.js
var keeper = (function () {
  var cur = null, skip = false, filled = -Infinity, rounds = 0;
  function reset() { cur = null; skip = false; filled = -Infinity; }

  function duration(c) {
    var n = c.ticks.length, m = Math.floor((n - 1) / 12) * 12;     // swing: only every 12th tick is where it belongs
    if (n < 2) return 0;
    return n * (m ? c.ticks[m] / m : c.ticks[n - 1] / (n - 1));
  }
  // A note over the end of the round gets its note off in the next one. The first round after Start has none.
  function close(c, dur) {
    var first = {}, last = {}, tick = dur / c.ticks.length;
    c.ev.slice().sort(function (a, b) { return a.off - b.off; }).forEach(function (e) {
      if ((e.b[0] & 0xE0) !== 0x80) return;
      var k = e.id + ' ' + (e.b[0] & 15) + ' ' + e.b[1], on = (e.b[0] & 0xF0) === 0x90 && e.b[2] > 0;
      if (!first[k]) first[k] = { on: on, off: e.off };
      last[k] = { on: on, e: e };
    });
    Object.keys(last).forEach(function (k) {
      if (!last[k].on || !first[k].on) return;
      var e = last[k].e, at = Math.max(0, Math.min(3 * tick, first[k].off - 1));
      c.ev.push({ id: e.id, b: [0x80 | e.b[0] & 15, e.b[1], 0], off: at });
    });
  }

  // vel = [softest, loudest]: random velocities go on being random
  function bytes(e) { return e.vel ? [e.b[0], e.b[1], e.vel[0] + Math.floor(Math.random() * (e.vel[1] - e.vel[0] + 1))] : e.b; }

  return {
    // The page sends something. at: when it is due, null = now. mute: only the beat, nothing goes out. False: it has been played already.
    page: function (id, b, at, first, now, mute, vel) {
      if (b[0] === 0xFA || b[0] === 0xFC) { reset(); return true; }
      if (at == null) return true;
      if (skip) {
        if (!(first && id === cur.id && at >= filled - 4)) return false;
        skip = false;
      }
      if (first && (!cur || id === cur.id)) cur = { id: id, t0: at, ev: [], ticks: [], closed: false };
      if (!cur) return true;
      cur.heard = now;
      cur.ev.push({ id: id, b: b, off: at - cur.t0, mute: !!mute, vel: vel && vel.length === 2 ? vel : null });
      if (b[0] === 0xF8 && id === cur.id) cur.ticks.push(at - cur.t0);
      return true;
    },
    // Every few ms while another app is in front: what the app has to send itself, as [id, bytes, at].
    tick: function (now) {
      var out = [];
      if (!cur || now - cur.heard < 60) return out;
      var dur = duration(cur);
      if (!(dur > 20) || now < cur.t0 + dur - 100) return out;     // the page is normally 250 ms ahead
      if (!cur.closed) { close(cur, dur); cur.closed = true; }
      var behind = Math.floor((now - cur.t0 - dur) / dur);
      if (behind > 0) cur.t0 += behind * dur;                      // the app itself was asleep: on with the beat, not with all it missed
      while (now >= cur.t0 + dur - 100) {
        cur.t0 += dur; rounds++;
        for (var i = 0; i < cur.ev.length; i++) if (!cur.ev[i].mute) out.push([cur.ev[i].id, bytes(cur.ev[i]), cur.t0 + cur.ev[i].off]);
      }
      filled = cur.t0 + dur; skip = true;
      return out;
    },
    // The page is gone for good (iPadOS ended it): what ends its notes and the clock, as [id, bytes].
    end: function () {
      var out = [], seen = {};
      (cur ? cur.ev : []).forEach(function (e) {
        if (e.mute) return;
        var note = (e.b[0] & 0xF0) === 0x90, b = note ? [0x80 | e.b[0] & 15, e.b[1], 0] : e.b[0] === 0xF8 ? [0xFC] : null;
        if (b && !seen[e.id + ' ' + b]) { seen[e.id + ' ' + b] = true; out.push([e.id, b]); }
      });
      reset();
      return out;
    },
    clear: reset,
    filled: function () { return skip ? filled : -1; },
    rounds: function () { return rounds; }
  };
})();
if (typeof module !== 'undefined') module.exports = keeper;
