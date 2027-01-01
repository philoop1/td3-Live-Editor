/* TD-3 pattern core: model, live capture from MIDI, SysEx (experimental), calibration.
 * Plain script: in the browser it defines window.TD3, in Node module.exports. */
(function (root) {
  'use strict';

  const STEPS = 16;
  const MAX_CHAIN = 64;                // linked patterns: up to 4 x 16 steps in one loop
  const TICKS_PER_STEP = 6;            // 24 ppqn MIDI clock, 16th steps
  const SYSEX_HEADER = [0xF0, 0x00, 0x20, 0x32, 0x00, 0x01, 0x0A];
  const CMD_REQUEST = 0x77;
  const CMD_PATTERN = 0x78;
  const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

  // ---------- model ----------
  // step.mode: 'note' | 'tie' | 'rest'. A tie continues the previous note (note copied for drawing).
  // step.slide on a step means: this note glides into the next note.
  function emptyStep() { return { mode: 'rest', note: null, accent: false, slide: false }; }
  function emptyPattern(length) {
    return { length: length || 16, triplet: false, steps: Array.from({ length: Math.max(STEPS, length || 16) }, emptyStep) };
  }
  function clonePattern(p) { return JSON.parse(JSON.stringify(p)); }
  function noteName(n) { return n == null ? '—' : NOTE_NAMES[((n % 12) + 12) % 12] + (Math.floor(n / 12) - 1); }

  // Fill note values of tie steps from the note they continue; drop dangling ties.
  function normalize(p) {
    let last = null, lastAccent = false, restBefore = false;
    for (let i = 0; i < p.length; i++) {
      const s = p.steps[i];
      if (s.mode === 'note') { last = s.note; lastAccent = s.accent; }
      else if (s.mode === 'tie') {
        if (last == null && !restBefore) {
          // ties at the start of the loop continue the last note of the pattern
          // (a tie right after a rest has nothing to hold: it stays a rest)
          for (let j = p.length - 1; j > i; j--) {
            if (p.steps[j].mode === 'note') { last = p.steps[j].note; lastAccent = p.steps[j].accent; break; }
            if (p.steps[j].mode === 'rest') break;
          }
        }
        if (last == null) { s.mode = 'rest'; s.note = null; }
        else { s.note = last; s.accent = lastAccent; }
      } else { s.note = null; s.slide = false; s.accent = false; last = null; restBefore = true; }
    }
    for (let i = p.length; i < STEPS; i++) if (!p.steps[i]) p.steps[i] = emptyStep();
    return p;
  }

  // Mute and lock belong to the pattern, not to its steps: p.mute / p.lock = the steps where such a note starts
  // (or a rest); missing = none. A held step belongs to its note.
  function noteStart(p, i) { for (let n = 0, k = i; n < p.length; n++, k = (k - 1 + p.length) % p.length) if (p.steps[k].mode !== 'tie') return k; return i; }
  function flagged(p, key, i) { return !!p[key] && p[key].length > 0 && p[key].includes(noteStart(p, i)); }
  function setFlag(p, key, i, on) {
    const k = noteStart(p, i), a = (p[key] || []).filter(x => x !== k);
    if (on) a.push(k);
    if (a.length) p[key] = a.sort((x, y) => x - y); else delete p[key];
  }
  function withFlags(p, from) {          // p with the mutes and locks of another one
    for (const k of ['mute', 'lock']) if (from[k] && from[k].length) p[k] = from[k].slice(); else delete p[k];
    return p;
  }
  function mapFlags(p, fn) { for (const k of ['mute', 'lock']) if (p[k]) { p[k] = [...new Set(p[k].flatMap(fn))].sort((a, b) => a - b); if (!p[k].length) delete p[k]; } return p; }
  function flagSig(p) { return ['mute', 'lock'].map(k => (p[k] || []).filter(i => i < p.length).join()).join('|') + '|' + partLen(p); }
  // A long pattern is up to 8 patterns of the same length (1 to 16 steps) in a row; p.part = that length.
  // Missing: up to 16 steps it is one pattern, a longer one is cut into bars (or what fits).
  const PARTS = 8;
  function partLen(p) {
    const L = p.length, fits = q => q >= 1 && q <= 16 && L % q === 0 && L / q <= PARTS;
    if (fits(p.part)) return p.part;
    if (L <= 16) return L;
    for (let q = p.triplet ? 12 : 16; q > 1; q--) if (fits(q)) return q;
    return 16;
  }
  // n patterns of len steps: shorter cuts every one of them, more of them repeat what is there, over and over
  function setParts(p, len, n) {
    const q = partLen(p), m = Math.ceil(p.length / q), old = p.steps, src = (k, i) => m === 1 ? old[i] : i < q ? old[(k % m) * q + i] : null;
    const out = [];
    for (let k = 0; k < n; k++) for (let i = 0; i < len; i++) out.push(Object.assign({}, src(k, i) || emptyStep()));
    if (n === 1 && m === 1) for (let i = len; i < old.length; i++) out.push(old[i]);          // one pattern: what it had behind its end comes back with a longer one
    else mapFlags(p, x => {
      const a = m === 1 ? 0 : Math.floor(x / q), i = m === 1 ? x : x % q, to = [];
      if (i < len && a < m) for (let k = a; k < n; k += m) to.push(k * len + i);
      return to;
    });
    p.steps = out; p.length = n * len; p.part = len;
    return normalize(p);
  }
  // the pattern as it sounds: muted notes are rests, and nothing slides into them
  function heard(p) {
    if (!p || !p.mute || !p.mute.some(i => i < p.length)) return p;
    const q = clonePattern(p), L = p.length;
    for (let i = 0; i < L; i++) if (flagged(p, 'mute', i)) { q.steps[i] = emptyStep(); q.steps[(i + L - 1) % L].slide = false; }
    delete q.mute;
    return normalize(q);
  }

  function stepSig(s) {
    if (!s || s.mode === 'rest') return 'r';
    return s.mode[0] + s.note + (s.accent ? 'A' : '') + (s.slide ? 'S' : '');
  }

  function patternsEqual(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (stepSig(a.steps[i]) !== stepSig(b.steps[i])) return false;
    return true;
  }

  // Sound-equivalent form for comparing, as the TD-3 plays it (and sends it on MIDI):
  //  - a slide into the same pitch is a held note = tie
  //  - a slide into a rest holds the note through that rest step = tie (seen on hardware:
  //    IV/4/A "n24S r r" plays as "n24 t24 r")
  //    The slide stored on the note reached by a same-pitch slide is not sent at all, and
  //    its accent can not be told apart reliably (seen on hardware: IV/5/A "t36S n36AS n50"
  //    and "t36S n36S n50" both play the C2 to step 14 without a slide into the D3).
  //    So both sides become "held, no accent, no slide" there.
  function canonical(p) {
    const q = clonePattern(p), L = q.length;
    for (let i = 0; i < L; i++) {
      const s = q.steps[i], n = q.steps[(i + 1) % L];
      if (s.mode === 'rest' || !s.slide || L < 2) continue;
      if (n.mode === 'note' && n.note === s.note) {
        s.slide = false; n.mode = 'tie'; n.accent = false; n.slide = false;
      } else if (n.mode === 'rest') {
        s.slide = false; n.mode = 'tie';
      }
    }
    return normalize(q);
  }

  // Steps (0-based) where a and b differ in sound.
  function matchDiff(a, b) {
    if (a.length !== b.length) return null;
    const ca = canonical(a), cb = canonical(b), out = [];
    for (let i = 0; i < a.length; i++) if (stepSig(ca.steps[i]) !== stepSig(cb.steps[i])) out.push(i);
    return out;
  }

  // Score 0..1 how well pattern b matches pattern a (same length, transposition-exact).
  function matchScore(a, b) {
    const d = matchDiff(a, b);
    return d ? 1 - d.length / a.length : 0;
  }

  // ---------- live capture ----------
  // Feed raw MIDI bytes (clock, start, stop, note on/off). The TD-3 sends its sequencer
  // notes and clock on MIDI OUT while playing; from that the running pattern is rebuilt.
  class Capture {
    constructor(opts) {
      opts = opts || {};
      this.channel = opts.channel == null ? -1 : opts.channel;   // -1 = any channel
      this.lengthMode = opts.lengthMode || 'auto';                // 'auto' | number
      this.lengthHint = null;   // length of the slot found last: an 8-step slot keeps 8, not 16
      this.accentThreshold = opts.accentThreshold == null ? null : opts.accentThreshold;
      this.onStep = opts.onStep || null;          // (stepInPattern, absStep) per step boundary
      this.onPattern = opts.onPattern || null;    // (pattern, info) when the rebuild changes
      this.onState = opts.onState || null;        // (stateString)
      this.maxSteps = 2 * MAX_CHAIN + 32;   // two loops of the longest chain
      this.reset();
    }

    reset() {
      this.clocks = 0;            // clocks since start
      this.running = false;
      this.phaseKnown = false;    // true when a Start (FA) was seen
      this.notes = [];            // {note, vel, on, off} positions in steps (float)
      this.active = new Map();    // note -> note record
      this.lastPattern = null;
      this.lastInfo = null;
      this.stepAbs = -1;
      this.base = 0;              // abs step offset after trimming
    }

    pos() { return Math.max(0, this.clocks - 1) / TICKS_PER_STEP; }
    // Notes that arrive up to 2 ticks before a step boundary belong to that step (jitter).
    stepOfPos(p) { return Math.floor(p + 2 / TICKS_PER_STEP + 1e-9); }

    feed(data) {
      const st = data[0];
      if (st === 0xF8) return this._clock();
      if (st === 0xFA) return this._start();
      if (st === 0xFB) { this.running = true; this._state(); return; }
      if (st === 0xFC) { this.running = false; this._releaseAll(); this._state(); return; }
      const type = st & 0xF0, ch = st & 0x0F;
      if (type !== 0x90 && type !== 0x80) return;
      if (this.channel >= 0 && ch !== this.channel) return;
      const note = data[1], vel = data[2] || 0;
      if (type === 0x90 && vel > 0) this._noteOn(note, vel); else this._noteOff(note);
    }

    _state() { if (this.onState) this.onState(this.running ? (this.phaseKnown ? 'running' : 'running (start missed)') : 'stopped'); }

    _start() {
      this.reset();
      this.running = true;
      this.phaseKnown = true;
      this._state();
    }

    _clock() {
      if (!this.running) {
        // clock without start: we joined mid-play; count anyway, phase unknown
        if (this.clocks === 0 && !this.phaseKnown) { this.running = true; this._state(); }
        else if (!this.running) return;
      }
      this.clocks++;
      const s = Math.floor(this.pos());
      if (s !== this.stepAbs) {
        this.stepAbs = s;
        this._rebuild();
        if (this.onStep && this.lastInfo) {
          const L = this.lastInfo.length;
          this.onStep(((s - this.lastInfo.origin) % L + L) % L, s);
        }
        this._trim();
      }
    }

    _noteOn(note, vel) {
      if (!this.phaseKnown && this.notes.length === 0 && this.clocks > 0) {
        // anchor step 0 to the first note we hear
        this.clocks = 1;
        this.stepAbs = 0;
      }
      const p = this.pos();
      const old = this.active.get(note);
      if (old) old.off = p;
      const rec = { note, vel, on: p, off: null };
      this.notes.push(rec);
      this.active.set(note, rec);
    }

    _noteOff(note) {
      const rec = this.active.get(note);
      if (!rec) return;
      rec.off = this.pos() + 0.5 / TICKS_PER_STEP;
      this.active.delete(note);
    }

    _releaseAll() { const p = this.pos(); for (const r of this.active.values()) r.off = p; this.active.clear(); }

    _trim() {
      // keep memory bounded: drop notes far in the past
      const keepFrom = this.stepAbs - this.maxSteps;
      if (keepFrom > 0 && this.notes.length && this.notes[0].off != null && this.notes[0].off < keepFrom) {
        this.notes = this.notes.filter(n => n.off == null || n.off >= keepFrom);
      }
    }

    accentOf(vel) {
      if (this.accentThreshold != null) return vel >= this.accentThreshold;
      let lo = 127, hi = 0;
      for (const n of this.notes) { if (n.vel < lo) lo = n.vel; if (n.vel > hi) hi = n.vel; }
      if (hi - lo < 8) return false;
      return vel > (hi + lo) / 2;
    }

    // Steps 0..upTo-1 (absolute) as pattern steps.
    absSteps(upTo) {
      const out = [];
      const first = Math.max(0, upTo - this.maxSteps);
      const byStep = new Map();
      for (const n of this.notes) {
        const s = this.stepOfPos(n.on);
        if (!byStep.has(s) || byStep.get(s).vel < n.vel) byStep.set(s, n);
      }
      for (let s = first; s < upTo; s++) {
        const on = byStep.get(s);
        const st = emptyStep();
        if (on) {
          st.mode = 'note'; st.note = on.note; st.accent = this.accentOf(on.vel);
        } else {
          // held from earlier? (tie, or slide into the same pitch: identical on MIDI)
          const held = this.notes.find(n => this.stepOfPos(n.on) < s && (n.off == null || n.off > s + 0.15));
          if (held) { st.mode = 'tie'; st.note = held.note; st.accent = this.accentOf(held.vel); }
        }
        out.push({ abs: s, step: st });
      }
      // slides: next note-on arrives while the previous note still sounds (legato).
      // Same pitch: the TD-3 sends note off + note on at the same moment instead (seen on
      // hardware, IV/5/A): a note held right up to the next note-on of its pitch slides.
      for (let i = 0; i < out.length; i++) {
        const cur = out[i].step;
        if (cur.mode === 'rest') continue;
        const nxt = out[i + 1] && out[i + 1].step;
        if (!nxt || nxt.mode !== 'note') continue;
        const s = out[i + 1].abs;
        const nOn = byStep.get(s);
        const prev = this.notes.find(n => n !== nOn && this.stepOfPos(n.on) <= out[i].abs && this.stepOfPos(n.on) < s &&
          (n.off == null || n.off > nOn.on + 0.01 || (n.note === nOn.note && n.off >= nOn.on - 0.05)) && n.on < nOn.on);
        if (prev) cur.slide = true;
      }
      return out;
    }

    // Smallest period L of the newest steps. Each candidate is checked over the last
    // max(34, 2L+2) steps: short patterns are found as quickly as before, and a short repeat
    // inside one pattern of a chain does not count, because 34 steps reach into the next one.
    static detectPeriod(sigs, maxLen) {
      const N = sigs.length;
      for (let L = 1; L <= maxLen; L++) {
        if (N < 2 * L) return null;
        const w = Math.min(N, Math.max(34, 2 * L + 2)), s = N - w;
        let ok = true;
        for (let i = s; i + L < N; i++) if (sigs[i] !== sigs[i + L]) { ok = false; break; }
        if (ok) return L;
      }
      return null;
    }

    _rebuild() {
      const complete = this.stepAbs;            // steps < stepAbs are complete
      if (complete <= 0) return;
      const all = this.absSteps(complete);
      const first = all.length ? all[0].abs : 0;
      let L, confirmed = false, period = null;
      if (this.lengthMode === 'auto') {
        // look only at whole loops measured from the origin (step 0 after Start)
        // step 0 of the very first loop has no "previous loop": a tie/slide from the
        // last step shows up there as a fresh note only once, so leave it out.
        // The newest step's slide is not known yet (the next note-on has not arrived): leave it out too.
        const sigs = all.filter(x => x.abs > 0).slice(0, -1).map(x => stepSig(x.step));
        const p = Capture.detectPeriod(sigs, MAX_CHAIN);
        if (p) {
          // An 8-step pattern and a 16-step one with two equal halves sound the same: the slot
          // found last decides (lengthHint), else prefer 16 when it is consistent and seen twice.
          L = p; confirmed = true; period = p;
          const hint = this.lengthHint;
          if (hint && hint % p === 0 && hint <= MAX_CHAIN && sigs.length >= hint) L = hint;
          else for (const cand of [16, 8]) {
            if (cand > p && cand % p === 0 && sigs.length >= 2 * cand) { L = cand; break; }
          }
        } else L = 16;
      } else { L = this.lengthMode; confirmed = complete >= L; }

      // take the latest complete loop (aligned to origin 0)
      const origin = 0;
      const loops = Math.floor((complete - origin) / L);
      const pat = emptyPattern(L);
      let cycleStart;
      if (loops >= 1) cycleStart = origin + (loops - 1) * L;
      else cycleStart = origin;
      for (let i = 0; i < L; i++) {
        const a = all.find(x => x.abs === cycleStart + i);
        if (a) pat.steps[i] = Object.assign({}, a.step);
      }
      // a slide flag on the last step of the loop depends on the next loop's first note
      // (its next note-on may not have arrived yet), so take it from the loop before.
      if (loops >= 2) {
        const prevLast = all.find(x => x.abs === cycleStart - 1);
        if (prevLast && prevLast.step.mode !== 'rest' && pat.steps[L - 1].mode !== 'rest') pat.steps[L - 1].slide = prevLast.step.slide;
      }
      normalize(pat);
      const info = { length: L, period: period || L, confirmed, loops, phaseKnown: this.phaseKnown, origin, complete: loops >= 1 };
      if (!this.lastPattern || !patternsEqual(this.lastPattern, pat) || !this.lastInfo || this.lastInfo.confirmed !== confirmed) {
        this.lastPattern = pat; this.lastInfo = info;
        if (this.onPattern) this.onPattern(clonePattern(pat), info);
      } else this.lastInfo = info;
      if (first > 0) this.base = first;
    }
  }

  // ---------- SysEx (format partly guessed: calibrate against a captured pattern) ----------
  // Pattern dump layout as publicly reverse-engineered for the TD-3:
  //  F0 00 20 32 00 01 0A 78 GG PP 00 01
  //  pitch[16] x2 nibbles, accent[16] x2, slide[16] x2, triplet x2, length x2, 00 00, tie x4 nibbles, rest x4 nibbles, F7
  // Calibrated on a real TD-3 (2026-11-25, pattern IV/4/A: capture and dump matched 100 %).
  const DEFAULT_CODEC = {
    pitchOffset: 12,       // midi = (pitch value & 0x7F) + 12  (confirmed)
    packed: true,          // pitch/accent/slide: one entry per *note*, ties skip an entry (confirmed;
                           // per-step decoding misaligns after a tie). Rests: assumed to skip too (unverified)
    bitOrder: 0,           // bytes: steps 4-7, 0-3, 12-15, 8-11 (confirmed)
    tieMeansHold: false,   // tie bit 1 = new note, 0 = step holds the previous note (confirmed)
    restMeansRest: true,   // rest bit 1 = rest (as documented; one rest seen in a dump)
    calibrated: true,
  };

  function requestPattern(group, pattern) { return [...SYSEX_HEADER, CMD_REQUEST, group & 0x0F, pattern & 0x0F, 0xF7]; }

  function isPatternDump(d) {
    if (!d || d.length < 20) return false;
    for (let i = 0; i < SYSEX_HEADER.length; i++) if (d[i] !== SYSEX_HEADER[i]) return false;
    return d[7] === CMD_PATTERN;
  }

  function nib2(d, i) { return ((d[i] & 0x0F) << 4) | (d[i + 1] & 0x0F); }
  function bits16(d, i, order) {
    const n = [d[i] & 15, d[i + 1] & 15, d[i + 2] & 15, d[i + 3] & 15];
    if (order === 1) return (n[0] << 12) | (n[1] << 8) | (n[2] << 4) | n[3];
    return ((n[2] << 4 | n[3]) << 8) | (n[0] << 4 | n[1]);
  }
  function put16(v, order) {
    if (order === 1) return [(v >> 12) & 15, (v >> 8) & 15, (v >> 4) & 15, v & 15];
    const lo = v & 0xFF, hi = (v >> 8) & 0xFF;
    return [lo >> 4, lo & 15, hi >> 4, hi & 15];
  }

  function parseDumpRaw(d) {
    const o = 12;
    const pitch = [], accent = [], slide = [];
    for (let i = 0; i < 16; i++) pitch.push(nib2(d, o + i * 2));
    for (let i = 0; i < 16; i++) accent.push(nib2(d, o + 32 + i * 2));
    for (let i = 0; i < 16; i++) slide.push(nib2(d, o + 64 + i * 2));
    const triplet = nib2(d, o + 96);
    const length = nib2(d, o + 98);
    return { group: d[8], pattern: d[9], pitch, accent, slide, triplet, length, tieAt: o + 102, restAt: o + 106, bytes: Array.from(d) };
  }

  function decodeDump(d, codec) {
    codec = Object.assign({}, DEFAULT_CODEC, codec || {});
    const raw = parseDumpRaw(d);
    const L = Math.min(16, Math.max(1, raw.length || 16));
    const tie = bits16(d, raw.tieAt, codec.bitOrder);
    const rest = bits16(d, raw.restAt, codec.bitOrder);
    const p = emptyPattern(L);
    p.triplet = !!raw.triplet;
    let k = 0;
    for (let i = 0; i < L; i++) {
      const s = p.steps[i];
      const isRest = !!((rest >> i) & 1) === codec.restMeansRest;
      const isTie = !!((tie >> i) & 1) === codec.tieMeansHold;
      if (isRest) { s.mode = 'rest'; if (!codec.packed) k++; continue; }
      if (isTie && i > 0) { s.mode = 'tie'; if (!codec.packed) k++; continue; }
      const idx = codec.packed ? k++ : i;
      s.mode = 'note';
      s.note = (raw.pitch[idx] & 0x7F) + codec.pitchOffset;
      s.accent = !!raw.accent[idx];
      s.slide = !!raw.slide[idx];
      if (!codec.packed) k++;
    }
    // with packed lists the slide of a held note belongs to the last tied step
    normalize(p);
    moveSlidesToSpanEnd(p);
    return { pattern: p, raw, group: raw.group, slot: raw.pattern };
  }

  // A slide flag belongs to the last step of a note span (note + its ties).
  function moveSlidesToSpanEnd(p) {
    for (let i = 0; i < p.length; i++) {
      if (p.steps[i].mode !== 'note' || !p.steps[i].slide) continue;
      let j = i;
      while (j + 1 < p.length && p.steps[j + 1].mode === 'tie') j++;
      if (j !== i) { p.steps[i].slide = false; p.steps[j].slide = true; }
    }
  }

  // `extra` = the two bytes after group/slot as the device sent them (seen: 00 00).
  // `base` = the dump this pattern was fetched from: entries the pattern does not use
  // (after the last note) keep the device's old values, so only real changes are written.
  function encodeDump(p, group, slot, codec, extra, base) {
    codec = Object.assign({}, DEFAULT_CODEC, codec || {});
    let pitch, accent, slide;
    if (base && isPatternDump(base)) {
      const r = parseDumpRaw(base);
      pitch = r.pitch.slice(); accent = r.accent.slice(); slide = r.slide.slice();
    } else {
      pitch = new Array(16).fill(0x18); accent = new Array(16).fill(0); slide = new Array(16).fill(0);  // 0x18 = documented "null" pitch
    }
    let tie = 0, rest = 0, k = 0;
    for (let i = 0; i < p.length; i++) {
      const s = p.steps[i];
      if (s.mode === 'rest') { if (codec.restMeansRest) rest |= 1 << i; if (!codec.packed) k++; continue; }
      if (!codec.restMeansRest) rest |= 1 << i;
      if (s.mode === 'tie') {
        if (codec.tieMeansHold) tie |= 1 << i;
        // slide on a tie step = slide of the held note: store on its note entry
        if (s.slide && k > 0) slide[codec.packed ? k - 1 : i] = 1;
        if (!codec.packed) k++;
        continue;
      }
      if (!codec.tieMeansHold) tie |= 1 << i;
      const idx = codec.packed ? k : i;
      pitch[idx] = Math.max(0, Math.min(127, s.note - codec.pitchOffset));
      accent[idx] = s.accent ? 1 : 0;
      // slide flag lives at the end of the span; store it on the note entry
      let j = i; while (j + 1 < p.length && p.steps[j + 1].mode === 'tie') j++;
      slide[idx] = p.steps[j].slide ? 1 : 0;
      k++;
    }
    const ex = extra || [0x00, 0x00];
    const out = [...SYSEX_HEADER, CMD_PATTERN, group & 0x0F, slot & 0x0F, ex[0] & 0x7F, ex[1] & 0x7F];
    const n2 = v => [(v >> 4) & 15, v & 15];
    for (const v of pitch) out.push(...n2(v));
    for (const v of accent) out.push(...n2(v));
    for (const v of slide) out.push(...n2(v));
    out.push(...n2(p.triplet ? 1 : 0));
    out.push(...n2(p.length));
    out.push(0, 0);
    out.push(...put16(tie, codec.bitOrder));
    out.push(...put16(rest, codec.bitOrder));
    out.push(0xF7);
    return out;
  }

  // Try all codec variants and pitch offsets; return the one that best reproduces the captured pattern.
  function calibrateFixed(dump, captured) {
    let best = null;
    for (const packed of [true, false])
      for (const bitOrder of [0, 1])
        for (const tieMeansHold of [true, false])
          for (const restMeansRest of [true, false]) {
            const base = { packed, bitOrder, tieMeansHold, restMeansRest, pitchOffset: 0 };
            const d0 = decodeDump(dump, base).pattern;
            // pitch offset from the first note pair
            const offs = new Set();
            for (let i = 0; i < Math.min(d0.length, captured.length); i++) {
              const a = d0.steps[i], b = captured.steps[i];
              if (a.mode === 'note' && b.mode === 'note') offs.add(b.note - a.note);
            }
            if (!offs.size) offs.add(DEFAULT_CODEC.pitchOffset);
            for (const off of offs) {
              const codec = Object.assign({}, base, { pitchOffset: off });
              const dec = decodeDump(dump, codec).pattern;
              const L = captured.length;
              const cmp = clonePattern(dec); cmp.length = L; normalize(cmp);
              const score = matchScore(captured, cmp);
              if (!best || score > best.score) best = { score, codec };
            }
          }
    return best;
  }

  // Rotate a pattern: the step at `r` becomes step 1 (ties and slides move with their steps).
  function rotate(p, r) {
    const L = p.length, q = clonePattern(p);
    r = ((r % L) + L) % L;
    for (let i = 0; i < L; i++) q.steps[i] = Object.assign({}, p.steps[(i + r) % L]);
    mapFlags(q, i => i < L ? [(i - r + L) % L] : []);
    return normalize(q);
  }

  // Best score of `captured` against `ref` over all rotations: {score, rot}.
  // rot = which captured step is step 1 of ref.
  function matchRotated(captured, ref) {
    let best = { score: -1, rot: 0 };
    for (let r = 0; r < captured.length; r++) {
      const sc = matchScore(rotate(captured, r), ref);
      if (sc > best.score) best = { score: sc, rot: r };
    }
    return best;
  }

  // ---------- linked patterns (chains) ----------
  // The `len` steps from step `off` of a chain, as their own pattern.
  function chainPiece(p, off, len) {
    const q = emptyPattern(len);
    for (let i = 0; i < len; i++) q.steps[i] = Object.assign({}, p.steps[off + i]);
    q.triplet = !!p.triplet;
    return normalize(q);
  }
  // A captured loop repeated (or cut) to `len` steps; `p` must repeat after its own length or
  // after a divisor of it, as the capture's shortest period says.
  function repeatTo(p, len, period) {
    const per = period || p.length, q = emptyPattern(len);
    for (let i = 0; i < len; i++) q.steps[i] = Object.assign({}, p.steps[i % per]);
    q.triplet = !!p.triplet;
    return normalize(q);
  }
  // Pieces (each with its own length) put together into one long pattern.
  function joinChain(pieces) {
    const total = pieces.reduce((a, q) => a + q.length, 0), out = emptyPattern(total);
    let off = 0;
    for (const q of pieces) { for (let i = 0; i < q.length; i++) out.steps[off + i] = Object.assign({}, q.steps[i]); off += q.length; }
    out.triplet = !!pieces[0].triplet;
    return normalize(out);
  }
  function canonSigs(p) { const q = canonical(p); return q.steps.slice(0, q.length).map(stepSig); }

  // Find the slots of a captured loop that may be several linked patterns: n adjacent slots
  // (same group, same side A or B), each with its own length (16 + 8 + 8 too), whose lengths
  // add up to the loop length, n = 1..4. `slots`: [{g, p, pattern}] (decoded dumps).
  // Every rotation of the capture is tried.
  // Result: {score, n, rot, slots: [{g, p, off, len}], diff: [chain step indices]} or null.
  // Fewer pieces win a tie (one 16-step pattern before two linked 8-step ones).
  function findChain(captured, slots, opts) {
    opts = opts || {};
    const P = captured.length, minN = opts.minPieces || 1;
    const byKey = new Map();
    for (const s of slots) byKey.set(s.g * 16 + s.p, { s, sigs: canonSigs(s.pattern) });
    let best = null;
    const R = Math.min(P, opts.period || P);    // a loop that repeats after `period` steps: no more rotations needed
    for (let r = 0; r < R; r++) {
      const rc = rotate(captured, r), memo = new Map();
      const pieceSigs = (off, len) => {
        const k = off * 100 + len;
        if (!memo.has(k)) memo.set(k, canonSigs(chainPiece(rc, off, len)));
        return memo.get(k);
      };
      for (const first of byKey.values()) {
        const g = first.s.g, p0 = first.s.p, side = p0 >> 3;
        const run = [];
        let sum = 0;
        for (let k = 0; k < 4 && sum < P; k++) {
          const p = p0 + k, sl = byKey.get(g * 16 + p);
          if ((p >> 3) !== side || !sl) break;
          run.push({ sl, off: sum, len: sl.s.pattern.length });
          sum += sl.s.pattern.length;
        }
        if (sum !== P || run.length < minN) continue;
        let same = 0;
        const diff = [];
        for (const x of run) {
          const want = pieceSigs(x.off, x.len);
          for (let i = 0; i < x.len; i++) { if (want[i] === x.sl.sigs[i]) same++; else diff.push(x.off + i); }
        }
        const score = same / P, n = run.length;
        if (!best || score > best.score + 1e-9 || (Math.abs(score - best.score) < 1e-9 && n < best.n)) {
          best = { score, n, rot: r, slots: run.map((x, k) => ({ g, p: p0 + k, off: x.off, len: x.len })), diff };
        }
      }
    }
    return best;
  }

  // ---------- SynthTribe .sqs (all 64 patterns) ----------
  // Header: magic 87 43 91 02, then two strings (u32 byte length + UTF-16BE): device name and
  // firmware. Then one record per pattern: u32 group, u32 pattern, u32 112, and the 112 data
  // bytes of the SysEx dump (dump bytes 10..121, between "78 gg pp" and F7).
  const SQS_MAGIC = [0x87, 0x43, 0x91, 0x02];
  function isSqs(buf) { return buf.length > 8 && SQS_MAGIC.every((v, i) => buf[i] === v); }
  function parseSqs(buf) {
    if (!isSqs(buf)) throw new Error('not a SynthTribe .sqs file');
    const u32 = o => ((buf[o] << 24) | (buf[o + 1] << 16) | (buf[o + 2] << 8) | buf[o + 3]) >>> 0;
    let o = 4;
    const str = () => { const n = u32(o); o += 4; let t = ''; for (let i = 0; i < n; i += 2) t += String.fromCharCode((buf[o + i] << 8) | buf[o + i + 1]); o += n; return t; };
    const device = str(), firmware = str(), dumps = [];
    while (o + 12 <= buf.length) {
      const g = u32(o), p = u32(o + 4), n = u32(o + 8); o += 12;
      if (n !== 112 || o + n > buf.length) break;
      dumps.push([0xF0, 0x00, 0x20, 0x32, 0x00, 0x01, 0x0A, CMD_PATTERN, g, p, ...Array.from(buf.slice(o, o + n)), 0xF7]);
      o += n;
    }
    return { device, firmware, dumps };
  }
  function buildSqs(dumps, firmware) {
    const out = [...SQS_MAGIC];
    const u32 = v => out.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
    const str = t => { u32(t.length * 2); for (const ch of t) out.push(ch.charCodeAt(0) >> 8, ch.charCodeAt(0) & 255); };
    str('TD-3'); str(firmware || '1.3.7');
    for (const d of dumps) { u32(d[8]); u32(d[9]); u32(112); for (let i = 10; i < 122; i++) out.push(d[i]); }
    return Uint8Array.from(out);
  }

  // Calibrate against a capture that may start anywhere in the pattern (TD-3 not started by
  // MIDI): try every rotation of the capture. Result: {score, codec, rot}.
  function calibrate(dump, captured) {
    let best = null;
    for (let r = 0; r < captured.length; r++) {
      const c = calibrateFixed(dump, rotate(captured, r));
      if (c && (!best || c.score > best.score)) best = Object.assign(c, { rot: r });
      if (best && best.score === 1) break;
    }
    return best;
  }

  // ---------- playback (pattern -> MIDI events) ----------
  // Returns events for one loop: {step, type:'on'|'off', note, vel, frac} where frac is the
  // position inside the step (0..1+). Slides overlap the next note; ties hold.
  function playEvents(p, opts) {
    opts = opts || {};
    const gate = opts.gate == null ? 0.5 : opts.gate;
    const velN = opts.velNormal || 80, velA = opts.velAccent || 127;
    const ev = [];
    const L = p.length;
    const at = k => p.steps[((k % L) + L) % L];
    // a step whose note is merely the continuation of a same-pitch slide gets no new note-on
    const continued = new Set();
    for (let i = 0; i < L; i++) {
      const s = p.steps[i];
      if (s.mode !== 'note' || continued.has(i)) continue;
      // span: through ties and through slides into the same pitch (legato, no retrigger)
      let j = i;
      for (;;) {
        while (j + 1 < i + L && at(j + 1).mode === 'tie') j++;
        const nx = at(j + 1);
        if (at(j).slide && nx.mode === 'note' && nx.note === s.note && j + 1 < i + L) {
          j++; if (j < L) continued.add(j); else continued.add(j - L);
          continue;
        }
        break;
      }
      const end = at(j), next = at(j + 1);
      ev.push({ step: i, frac: 0, type: 'on', note: s.note, vel: s.accent ? velA : velN });
      let offStep = j, offFrac = gate;
      if (end.slide && next.mode === 'note') { offStep = j + 1; offFrac = 0.08; } // overlap = slide
      else if (end.slide && next.mode === 'rest') { offStep = j + 1; offFrac = gate; } // TD-3: held through the rest
      ev.push({ step: offStep, frac: offFrac, type: 'off', note: s.note, vel: 0 });
    }
    // a span starting at a step that turned out to be a same-pitch continuation (wrap) is dropped
    for (let k = ev.length - 2; k >= 0; k -= 2) if (continued.has(ev[k].step)) ev.splice(k, 2);
    ev.sort((a, b) => (a.step + a.frac) - (b.step + b.frac) || (a.type === 'on' ? 1 : -1));
    return ev;
  }

  // The same rules one step at a time, for playing on from one pattern into the next.
  // v: {held: the note that sounds or null, slide: the step before slides}; s: the step that starts,
  // nx: the step after it, which may belong to the next pattern.
  // -> on: a note starts (it takes over from v.held of before: overlapping = slide), gate: the held note ends in this step
  function stepVoice(v, s, nx) {
    const legato = v.held != null && v.slide, r = { on: null, accent: false, old: null, slide: false, gate: false };
    if (s.mode === 'note' && !(legato && v.held === s.note)) {
      r.on = s.note; r.accent = !!s.accent; r.old = v.held; r.slide = legato; v.held = s.note;
    }
    if (v.held != null && (s.mode === 'rest' || !(nx.mode === 'tie' || s.slide))) { r.gate = true; r.off = v.held; v.held = null; }
    v.slide = !!s.slide && s.mode !== 'rest';
    return r;
  }

  // ---------- song follower ----------
  // The TD-3 loops two linked slots ("buffers" 0 and 1); the song lives in the app. While one
  // buffer plays, the other one gets the song step after it. The follower finds where the
  // TD-3 is from its MIDI clock and notes (no Start needed: the notes are matched against the
  // two buffers' contents), and calls onFill(buffer, k) when a buffer is free to be rewritten.
  // k = index into the song, -1 = an empty pattern (song end without loop).
  // Each finished song step is checked against what was written: heard as written, or as the
  // buffer's old content (the TD-3 did not take the new one), reported via onEvent.
  function onsetsOf(p) {
    const out = [];
    for (let i = 0; i < p.length; i++) { const s = p.steps[i]; out.push(s.mode === 'note' ? s.note : null); }
    return out;
  }
  // MIDI clocks per step: straight 16ths = 6, triplet = 4 (the TD-3's triplet mode)
  function stepTicks(p) { return p && p.triplet ? 4 : TICKS_PER_STEP; }
  // Positions are counted in MIDI clocks ("ticks"), so straight and triplet patterns can follow
  // each other: every song step (piece) has its own step length. Clock mode: tick = clocks seen;
  // clock-free mode: tick = (t - t0) / mspt. Steps are still numbered globally (this.step);
  // the grid maps ticks <-> steps: while locked through the current piece (cur.T = its first
  // tick, cur.w = ticks per step) and the next one (the slot's pattern), before that uniformly
  // with the width of the slot's pattern (this.g).
  class SongFollower {
    constructor(opts) {
      this.songLen = opts.songLen;
      this.patternOf = opts.patternOf;                 // k -> pattern (k = -1: empty)
      this.loop = !!opts.loop;
      this.onFill = opts.onFill || (() => {});
      this.onEvent = opts.onEvent || (() => {});
      // One slot: the TD-3 loops a single pattern; the app overwrites that slot each loop with
      // the next song step. slotStep = the step last written into the slot (Arm writes step 0).
      this.slotStep = 0;
      this.onStep = opts.onStep || null;               // (k, stepInLoop, length) while following
      this.clockSeen = false; this.noClockNotes = 0;
      this.lastClockT = null; this.expectStart = opts.running === false;
      // triplet flag: 4 clocks per step when the TD-3 divides a MIDI clock; on trigger every pulse
      // is one step, so the flag changes nothing (opts.triplets false)
      this.triplets = opts.triplets !== false;
      this.mspt = opts.msPerStep ? opts.msPerStep / TICKS_PER_STEP : null;   // ms per clock (clock-free mode: from BPM, refined from notes)
      this.reset();
    }
    reset() {
      this.ticks = 0; this.step = -1; this.heard = new Map();
      this.locked = false; this.cur = null; this.misses = 0; this.since = 0; this.started = false; this.failNote = '';
      this.t0 = null; this.fit = []; this.raw = []; this.warnedTempo = false;   // clock-free grid: t0 = wall time of tick 0
      this.g = { s0: 0, T0: 0, w: this._w(this.pat(this.slotStep)) };
    }
    // ms per step (straight) from the app's BPM
    setTempo(ms) {
      if (!(ms > 0)) return;
      const mspt = ms / TICKS_PER_STEP;
      if (this.t0 != null && this.mspt) { const x = this._tickOf(Math.max(0, this.step)), Ts = this.t0 + x * this.mspt; this.t0 = Ts - x * mspt; }
      this.mspt = mspt;
    }
    get msps() { return this.mspt == null ? null : this.mspt * TICKS_PER_STEP; }
    pat(k) { return k < 0 ? emptyPattern(16) : this.patternOf(k); }
    _w(p) { return this.triplets ? stepTicks(p) : TICKS_PER_STEP; }
    // first tick of global step s
    _tickOf(s) {
      const c = this.locked && this.cur;
      if (!c) return this.g.T0 + (s - this.g.s0) * this.g.w;
      if (s < c.start + c.len) return c.T + (s - c.start) * c.w;
      return c.T + c.len * c.w + (s - c.start - c.len) * this._w(this.pat(this.slotStep));
    }
    // global step at tick x; f = how early (in steps) a note still counts for the next step
    _stepAt(x, f) {
      const c = this.locked && this.cur;
      if (!c) return this.g.s0 + Math.floor((x - this.g.T0) / this.g.w + f + 1e-9);
      const Te = c.T + c.len * c.w;
      if (x < Te) return c.start + Math.floor((x - c.T) / c.w + f + 1e-9);
      return c.start + c.len + Math.floor((x - Te) / this._w(this.pat(this.slotStep)) + f + 1e-9);
    }
    _runToTick(x) { while (this.step < this._stepAt(x, 0)) this._crossStep(this.step + 1); }
    feed(data, t) {
      const st = data[0];
      if (st === 0xF8) {
        if (t != null) {
          if (this.lastClockT != null && t - this.lastClockT > 250) this.expectStart = true;
          this.lastClockT = t;
        }
        if (this.expectStart) {
          this.expectStart = false;
          if (this.locked) this.onEvent({ type: 'restart' });
          this.reset(); this.started = true;
        }
        return this._clock();
      }
      if (st === 0xFA) { this.reset(); this.started = true; return; }
      if (st === 0xFC) { if (this.locked) this.onEvent({ type: 'stopped' }); this.reset(); return; }
      if ((st & 0xF0) !== 0x90 || !data[2]) return;
      this._note(data[1], t);
    }
    _clock() {
      this.clockSeen = true;
      this.ticks++;
      this._runToTick(this.ticks - 1);
    }
    // ---- clock-free: position from note timestamps and a tempo (ms per step) ----
    // A note on the grid: its absolute step = round((t - t0) / msps); t0 is anchored to the
    // first note. The app also calls tick(now) on a timer so the position moves on over rests.
    _note(note, t) {
      if (this.clockSeen) {   // clock drives the grid; the note belongs to the current clock step
        const s = this._stepAt(Math.max(0, this.ticks - 1), 1 / 3);   // a note up to a third of a step early belongs to the next one
        if (!this.heard.has(s)) this.heard.set(s, note);
        return;
      }
      if (t == null) return;
      if (this.expectStart) { this.expectStart = false; this.reset(); this.started = true; }   // fresh start: step 1, buffer 0
      this.raw.push({ t, note }); if (this.raw.length > 64) this.raw.shift();
      if (this.locked) {   // on the locked grid: place the note, feed the tempo fit
        const s = Math.max(0, this._stepAt((t - this.t0) / this.mspt, 0.5));
        if (!this.heard.has(s)) this.heard.set(s, note);
        this.fit.push({ x: this._tickOf(s), t }); if (this.fit.length > 24) this.fit.shift();
        if (s > this.step) this._runTo(s);
        return;
      }
      // not locked: estimate the tempo from the notes (BPM is only the fallback), place every
      // note on that grid and try to lock.
      const w = this._w(this.pat(this.slotStep));   // the slot's pattern: its step length
      const est = this._estTempo();
      if (est) this.mspt = est / w;
      if (this.mspt == null) { if (this.raw.length >= 6 && !this.warnedTempo) { this.warnedTempo = true; this.onEvent({ type: 'notempo' }); } return; }
      if (this.t0 == null) this.onEvent({ type: 'timemode' });
      this.t0 = this.raw[0].t;
      this.g = { s0: 0, T0: 0, w };
      this.heard = new Map(); let maxS = 0;
      for (const r of this.raw) { const s = Math.max(0, this._stepAt((r.t - this.t0) / this.mspt, 0.5)); if (!this.heard.has(s)) this.heard.set(s, r.note); if (s > maxS) maxS = s; }
      this.step = maxS;
      this._tryLock(maxS);
    }
    // ms per step from the note timing: the near-smallest gap between onsets ≈ one step
    _estTempo() {
      const r = this.raw; if (r.length < 4) return null;
      const g = [];
      for (let i = 1; i < r.length; i++) { const d = r[i].t - r[i - 1].t; if (d > 10) g.push(d); }
      if (g.length < 3) return null;
      g.sort((a, b) => a - b);
      const est = g[Math.floor(g.length * 0.2)];
      return est >= 30 && est <= 500 ? est : null;
    }
    tick(now) {
      if (this.clockSeen || this.t0 == null || this.mspt == null) return;
      this._refit();
      this._runToTick((now - this.t0) / this.mspt);
    }
    // least-squares fit t = t0 + mspt*x over recent matched onsets (x = their tick): correct the
    // rate (and a gentle phase trim), pivoting on the current step so the live position does not jump.
    _refit() {
      const f = this.fit;
      if (f.length < 5 || f[f.length - 1].x - f[0].x < 6 * TICKS_PER_STEP) return;
      let n = f.length, Ss = 0, St = 0, Sss = 0, Sst = 0;
      for (const p of f) { Ss += p.x; St += p.t; Sss += p.x * p.x; Sst += p.x * p.t; }
      const d = n * Sss - Ss * Ss; if (!d) return;
      const b = (n * Sst - Ss * St) / d;
      if (b >= 5 && b <= 125) { const xp = this._tickOf(Math.max(0, this.step)), Ts = this.t0 + xp * this.mspt; this.mspt = b; this.t0 = Ts - xp * b; }
      const last = f[f.length - 1], resid = last.t - (this.t0 + last.x * this.mspt), lim = this.mspt * 4 * 0.2;
      this.t0 += Math.max(-lim, Math.min(lim, resid)) * 0.25;   // small, never renumbers
    }
    _runTo(s) { while (this.step < s) this._crossStep(this.step + 1); }
    _crossStep(s) {
      const done = this.step;
      this.step = s;
      if (done >= 0) this._stepDone(done);
      if (this.locked) {
        this._advance(s);
        if (this.locked && this.onStep) this.onStep(this.cur.k, s - this.cur.start, this.cur.len);
      }
      if (s > 256 && s % 64 === 0) for (const k of this.heard.keys()) if (k < s - 256) this.heard.delete(k);
    }
    _match(on, h, t) { return (on == null) === (h == null) && (on == null || h - on === t); }
    _stepDone(done) {
      if (!this.locked) return this._tryLock(done);
      const c = this.cur, i = done - c.start;
      if (i < 0 || i >= c.len) return;
      const h = this.heard.has(done) ? this.heard.get(done) : null;
      c.n++;
      if (this._match(c.on[i], h, c.t)) c.hits++;
      if (c.old && this._match(c.old[i], h, c.t)) c.oldHits++;
    }
    _next(k) { return k < 0 ? -1 : k + 1 < this.songLen ? k + 1 : this.loop ? 0 : -1; }
    // the song was edited live: which step is playing (so the app can track it by id)
    songIndex() { return { cur: this.cur ? this.cur.k : null, slot: this.slotStep }; }
    // after an edit, point at the playing step's new index and rewrite the slot for the next loop
    reindex(curK) {
      this.misses = 0;                 // a live edit may cause one transient mismatch; don't drop sync for it
      if (this.cur) {
        this.cur.k = curK >= 0 ? curK : Math.max(0, Math.min(this.cur.k, this.songLen - 1));
        this.requeue();
      } else {
        if (this.slotStep >= this.songLen) this.slotStep = 0;
        const s = Math.max(0, this.step + 1);
        this.g = { s0: s, T0: this._tickOf(s), w: this._w(this.pat(this.slotStep)) };
      }
    }
    requeue() {
      if (!this.cur) return;
      this.slotStep = this._next(this.cur.k);
      this.onFill(this.slotStep);
      this.onEvent({ type: 'requeued', k: this.slotStep });
    }
    // where in the loop of the slot's current pattern are we? (all rotations; transpose allowed)
    _tryLock(done) {
      const P = onsetsOf(this.pat(this.slotStep)), C = P.length;
      const w0 = Math.max(this.since, done - C + 1), n = done - w0 + 1;
      let heardOn = 0;
      for (let s = w0; s <= done; s++) if (this.heard.has(s)) heardOn++;
      if (n < Math.min(C, 8) || (heardOn < 3 && n < C)) return;
      let best = -1, cands = [];
      for (let r = 0; r < C; r++) {
        const diffs = new Map();
        for (let s = w0; s <= done; s++) {
          const e = P[(s + r) % C], h = this.heard.get(s);
          if (e != null && h != null) diffs.set(h - e, (diffs.get(h - e) || 0) + 1);
        }
        let t = 0, tc = -1;
        for (const [d, c] of diffs) if (c > tc || (c === tc && Math.abs(d) < Math.abs(t))) { t = d; tc = c; }
        let score = 0;
        for (let s = w0; s <= done; s++) if (this._match(P[(s + r) % C], this.heard.has(s) ? this.heard.get(s) : null, t)) score++;
        if (score > best) { best = score; cands = [{ r, t }]; } else if (score === best) cands.push({ r, t });
      }
      if (best < n * 0.9) {
        if (n >= 2 * C && this.failNote !== 'nomatch') { this.failNote = 'nomatch'; this.onEvent({ type: 'nomatch' }); }
        return;
      }
      const pick = cands.length === 1 ? cands[0] : (this.started && cands.find(c => c.r === 0)) || cands[0];
      const s = done + 1, inPiece = (s + pick.r) % C, T = this._tickOf(s - inPiece);
      this.locked = true; this.misses = 0; this.failNote = '';
      this.cur = this._piece(this.slotStep, s - inPiece, T, pick.t, true, null);
      this.onEvent({ type: 'locked', k: this.cur.k, step: inPiece, transpose: pick.t });
      this._writeAhead();                        // put the next step into the slot for the next loop
    }
    _piece(k, start, T, t, partial, oldK) {
      const p = this.pat(k);
      return { k, start, T, w: this._w(p), len: p.length, t, on: onsetsOf(p), old: oldK == null ? null : onsetsOf(this.pat(oldK)), n: 0, hits: 0, oldHits: 0, partial: !!partial };
    }
    // write the step that should play next loop into the slot (a full loop of margin)
    _writeAhead() {
      const nx = this._next(this.cur.k);
      if (nx === this.slotStep) return;          // nothing new to write (e.g. a one-step loop)
      this.slotStep = nx;
      this.onFill(nx);
      this.onEvent({ type: 'filled', k: nx });
    }
    _advance(s) {
      const c = this.cur;
      if (s < c.start + c.len) return;
      if (!c.partial && c.n) {                   // the loop ended: was the new pattern taken?
        const ratio = c.hits / c.n, oldRatio = c.old ? c.oldHits / c.n : null;
        this.onEvent({ type: 'checked', k: c.k, ratio, oldRatio });
        if (ratio < 0.75) {
          if (++this.misses >= 2) { this._unlock(s); this.since = s; this.onEvent({ type: 'lost' }); return; }
        } else this.misses = 0;
      }
      // at the loop boundary the TD-3 reloads the slot = the step we wrote last loop
      const newK = this.slotStep;
      this.cur = this._piece(newK, c.start + c.len, c.T + c.len * c.w, c.t, false, c.k);
      this.onEvent({ type: 'playing', k: newK });
      if (newK < 0) { this._unlock(this.cur.start); return; }   // empty end: song finished
      this._writeAhead();
    }
    // drop the lock; the grid goes on uniformly from step s with the slot's step length
    _unlock(s) {
      const T = this._tickOf(s);
      this.locked = false; this.cur = null;
      this.g = { s0: s, T0: T, w: this._w(this.pat(this.slotStep)) };
    }
  }

  // A clock made from the notes, for when the TD-3's MIDI clock does not arrive (in Live,
  // which keeps clock away from devices). The TD-3 plays each note-on on a step start, so the
  // step time is the shortest gap between note-ons; ties and rests are whole multiples of it.
  // Feeds a Capture: Continue, then 6 clocks per step and the notes in between. Re-anchored
  // at every note-on, so tempo drift does not add up.
  class NoteClock {
    constructor(feed) { this.feedFn = feed; this.reset(); }
    reset() { this.P = 0; this.buf = []; this.anchor = null; this.fed = 0; this.started = false; this.lastT = -Infinity; }
    note(data, t) {
      const type = data[0] & 0xF0;
      if (type !== 0x90 && type !== 0x80) return;
      this.lastT = t;
      if (this.started) { this._ev(data, t); return; }
      this.buf.push([data, t]);
      const ons = [];
      for (const [d, tt] of this.buf) if (isOn(d) && (!ons.length || tt - ons[ons.length - 1] > 15)) ons.push(tt);
      if (ons.length < 5) return;
      let P = Infinity;
      for (let i = 1; i < ons.length; i++) P = Math.min(P, ons[i] - ons[i - 1]);
      this.P = P; this.started = true;
      const buf = this.buf; this.buf = [];
      let i0 = buf.findIndex(([d]) => isOn(d));
      this.anchor = buf[i0][1]; this.fed = 0;
      this.feedFn([0xFB]); this.feedFn([0xF8]);
      for (let i = i0; i < buf.length; i++) this._ev(buf[i][0], buf[i][1]);
    }
    _tick(n) { while (this.fed < n) { this.feedFn([0xF8]); this.fed++; } }
    _ev(d, t) {
      const dt = t - this.anchor, tps = TICKS_PER_STEP;
      if (isOn(d)) {
        const k = Math.round(dt / this.P);
        if (k >= 1) {
          if (k <= 4) this.P += 0.25 * (dt / k - this.P);   // follow slow tempo changes
          this._tick(k * tps);                            // the last one is the new step's first clock
          this.anchor = t; this.fed = 0;
        }
        this.feedFn(d);
      } else {
        this._tick(Math.max(0, Math.floor(dt / this.P * tps)));
        this.feedFn(d);
      }
    }
  }
  function isOn(d) { return (d[0] & 0xF0) === 0x90 && d[2] > 0; }

  const api = {
    SongFollower, stepTicks, NoteClock,
    STEPS, TICKS_PER_STEP, SYSEX_HEADER, DEFAULT_CODEC,
    emptyStep, emptyPattern, clonePattern, normalize, noteName, flagged, setFlag, withFlags, mapFlags, flagSig, partLen, setParts, heard, stepSig, patternsEqual, matchScore,
    Capture, requestPattern, isPatternDump, parseDumpRaw, decodeDump, encodeDump, calibrate, playEvents, stepVoice,
    moveSlidesToSpanEnd, rotate, matchRotated, calibrateFixed, canonical, matchDiff,
    MAX_CHAIN, chainPiece, joinChain, findChain, repeatTo,
    isSqs, parseSqs, buildSqs,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TD3 = api;
})(typeof window !== 'undefined' ? window : this);
