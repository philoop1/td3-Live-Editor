// TD-3 Config (v2): replaces SynthTribe's settings, poly chain and CV calibration pages.
// Every byte here comes from firmware/NOTES.md (firmware 1.3.7 / n0nx0xed 30.3.0 and the
// SynthTribe captures). Commands that are not known are never sent: msg() refuses the
// factory reset 7D, the updater 03 30, the test commands 50 / 5C and 58 (regenerates and
// stores all 64 patterns) outright.
// Plain functions (TD3CFG.B, parse, decode…) work in node too: tests/test_config.js.
(function (root) {
  'use strict';
  const HEADER = [0xF0, 0x00, 0x20, 0x32, 0x00, 0x01, 0x0A];

  // ---------- message builders ----------
  function forbidden(body) {
    const c = body[0];
    // 0x58 regenerates all 64 patterns on stock / n0nx0xed (overwrites them): never through msg().
    // Only B.randomize() may send it, and only when the "plus" firmware was detected.
    return c === 0x7D || c === 0x50 || c === 0x58 || c === 0x5C || (c === 0x03 && body[1] === 0x30);
  }
  function msg(...body) {
    if (forbidden(body)) throw new Error('refused: command ' + hx(body.slice(0, 2)) + ' is never sent by this app');
    for (const b of body) if (!Number.isInteger(b) || b < 0 || b > 0x7F) throw new Error('data byte out of range: ' + b);
    return [...HEADER, ...body, 0xF7];
  }
  const s7 = v => [v & 0x7F, (v >> 7) & 0x7F, (v >> 14) & 0x7F];   // 21 bit, low group first (Coarse 35 = 23 00 00)
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v | 0));

  // the global settings: byte index in the 0x76 reply, set command, range, value names
  const SETTINGS = [
    { key: 'out', idx: 0, name: 'MIDI Out channel', lo: 0, hi: 15, fmt: v => 'Ch ' + (v + 1) },
    { key: 'in', idx: 1, name: 'MIDI In channel', lo: 0, hi: 16, fmt: v => v === 16 ? '16 (omni? unconfirmed)' : 'Ch ' + (v + 1) },
    { key: 'transpose', idx: 2, cmd: 0x0F, name: 'MIDI In transpose', lo: 0, hi: 24, fmt: v => (v > 12 ? '+' : '') + (v - 12) },
    { key: 'bend', idx: 3, cmd: 0x11, name: 'Pitch bend range', lo: 0, hi: 12, fmt: v => v + ' semitones' },
    { key: 'prio', idx: 4, cmd: 0x12, name: 'Key priority', lo: 0, hi: 2, names: ['Low', 'High', 'Last'] },
    { key: 'mtrig', idx: 5, cmd: 0x14, name: 'Multiple trigger', lo: 0, hi: 2, names: ['Off', 'On · Slide', 'On · Legato'] },
    { key: 'pol', idx: 6, cmd: 0x19, name: 'Trigger polarity', lo: 0, hi: 1, names: ['Fall', 'Rise'] },
    { key: 'rate', idx: 7, cmd: 0x1A, name: 'Trigger rate', lo: 0, hi: 3, names: ['1 PPS', '2 PPQ', '24 PPQ', '48 PPQ'] },
    { key: 'clock', idx: 8, cmd: 0x1B, name: 'Clock source', lo: 0, hi: 3, names: ['Internal', 'MIDI DIN', 'MIDI USB', 'TRIG'] },
    { key: 'accent', idx: 9, cmd: 0x1C, name: 'Accent velocity', lo: 0, hi: 127, fmt: v => String(v) },
  ];
  const SET_CMDS = new Set(SETTINGS.filter(s => s.cmd).map(s => s.cmd));

  const VOICE = { poly: 1, mono: 3, unison: 4 };          // 7C mode byte (2 is never used by SynthTribe)
  const CAL_POINTS = 5;                                     // 0..4 = 1 V .. 5 V
  const CAL_UP = 0x01, CAL_DOWN = 0x02, CAL_SHOW = 0x00;    // 01 = PWM value up, 02 = down, 00 = output only

  const RAM_END = 0x2000;          // 40 reads only below this (13-bit address; stage 4b has no check)
  const B = {
    version: () => msg(0x08, 0x00),                         // -> 09 00 a b c
    readGlobals: () => msg(0x75),                           // -> 76 + 10 bytes
    setChannels: (out, inn) => msg(0x0E, 0x01, clamp(out, 0, 15), clamp(inn, 0, 16)),   // 0-based, no trailing 00
    setValue(cmd, v) {                                      // like SynthTribe: <cmd> <value> 00 -> 01 00
      if (!SET_CMDS.has(cmd)) throw new Error('not a known set command: ' + hx([cmd]));
      const s = SETTINGS.find(x => x.cmd === cmd);
      return msg(cmd, clamp(v, s.lo, s.hi), 0x00);
    },
    polyState: () => msg(0x02),                             // -> 03 <00 off | 20 on>
    polySettings: () => msg(0x7E),                          // -> 7E 00 <total> <mode> <value> <prio>
    polyEnable(devices, mode, nr, prio) {                   // 03 21, 79 00, 7A n, 7C m x y, 03 20
      const m = mode | 0;
      if (![VOICE.poly, VOICE.mono, VOICE.unison].includes(m)) throw new Error('voice mode must be 1, 3 or 4');
      const n = clamp(devices, 1, 15);
      const seven = m === VOICE.mono ? msg(0x7C, m, clamp(nr, 0, n), clamp(prio, 0, 2)) : msg(0x7C, m, 0x00, 0x00);
      return [msg(0x03, 0x21), msg(0x79, 0x00), msg(0x7A, n), seven, msg(0x03, 0x20)];
    },
    polyDisable: () => msg(0x03, 0x00),
    calStart: () => msg(0x03, 0x10),
    calStep: (point, step, dir) => msg(0x0D, 0x00, clamp(point, 0, CAL_POINTS - 1), ...s7(clamp(step, 0, 0x419F)), dir & 0x03),
    // Save / Default: handler 0x0800AB20 reads 0D c v a0 a1 a2 d and sets c = 0 when v > 4, so the
    // point byte must stay valid; the rest is ignored. SynthTribe sent exactly 0D 40 00 00 00 00 00.
    // Save writes all 5 values (EEPROM 0x3100); Default loads the factory table (0x3180) into the
    // working memory only – stored only by a following Save.
    calSave: () => msg(0x0D, 0x40, 0x00, 0x00, 0x00, 0x00, 0x00),
    calDefault: () => msg(0x0D, 0x20, 0x00, 0x00, 0x00, 0x00, 0x00),
    calExit: () => msg(0x03, 0x00),
    // ---- patched firmware (NOTES.md §5, phase 1, read only; unlocked only by the read probe) ----
    // stage 4b dropped the range check in the firmware: a read past 0x2000 HardFaults the TD-3
    // (power cycle needed), so the app refuses it here – addr 0..0x1FFF and addr + n <= 0x2000
    ramRead(addr, n) {
      n = clamp(n, 1, 32);
      if (!Number.isInteger(addr) || addr < 0 || addr + n > RAM_END) throw new Error('RAM read must stay below 0x2000');
      return msg(0x40, addr & 0x7F, (addr >> 7) & 0x7F, n);                               // -> 41 lo hi n' nibbles
    },
    eepromRead: (addr, n) => msg(0x42, addr & 0x7F, (addr >> 7) & 0x7F, clamp(n, 1, 32)),   // -> 43 lo hi n' nibbles
    // ---- firmware "plus" (NOTES.md §7): 40 / 42 / 44 / 58 ----
    // 44 i1 i0 v1 v0 (nibbles, high first), no reply: bar i of the track SELECTED ON THE TD-3.
    // i 0..249 = bars (Transpose<<4 | AB<<3 | Slot), i 0xFA = length-1 (value <= 0xF9); the
    // firmware refuses i > 0xFA. One EEPROM write each: ~10 ms between messages.
    trackWrite(i, v) {
      if (!Number.isInteger(i) || i < 0 || i > 0xFA) throw new Error('track index 0..0xFA');
      if (!Number.isInteger(v) || v < 0 || v > (i === 0xFA ? 0xF9 : 0xFF)) throw new Error('track value out of range');
      return msg(0x44, (i >> 4) & 15, i & 15, (v >> 4) & 15, v & 15);
    },
    // 48 t on plus stage 2 = transpose at once, t 0..12 (> 12 counts as 0 in the firmware), no reply.
    // Sets 0x200003CC (chosen) and 0x20000444 (effective). On stage 1 it is silently dropped
    // (unknown byte), which the read-back of 0x0444 shows.
    transpose: t => msg(0x48, clamp(t, 0, 12)),
    // 58 on "plus" = randomize the ACTIVE pattern (length and triplets stay), no reply.
    // On stock / n0nx0xed 58 overwrites all 64 patterns, so this refuses unless patched === true.
    randomize(patched) {
      if (patched !== true) throw new Error('refused: 58 is only sent to the detected "plus" firmware (elsewhere it overwrites all 64 patterns)');
      return [...HEADER, 0x58, 0xF7];
    },
    // 4A v on plus stage 5c (NOTES.md §20): RAM 0x200015F1 = v, the whole settings byte.
    // Bit 0 = transpose by note while running, bit 1 = ignore Program Change, bits 2..6 stay 0.
    // Older plus stages drop 4A silently; the app finds out by reading 0x15F1 back (40).
    settings(v, patched) {
      if (patched !== true) throw new Error('refused: 4A is only sent to the detected "plus" firmware');
      if (!Number.isInteger(v) || v < 0 || v > 3) throw new Error('settings byte: only bits 0 and 1');
      return msg(0x4A, v);
    },
  };

  // ---------- replies ----------
  function parse(d) {
    if (!d || d.length < 9 || d[d.length - 1] !== 0xF7) return null;
    for (let i = 0; i < HEADER.length; i++) if (d[i] !== HEADER[i]) return null;
    return { cmd: d[7], data: Array.from(d.slice(8, d.length - 1)) };
  }
  function decodeGlobals(data) {           // reply 76: 10 bytes
    if (!data || data.length < 10) return null;
    const o = {}; for (const s of SETTINGS) o[s.key] = data[s.idx]; return o;
  }
  function decodeVersion(data) {           // reply 09 00 a b c
    if (!data || data.length < 4 || data[0] !== 0x00) return null;
    const [a, b, c] = data.slice(1, 4);
    const v = { a, b, c, text: `${a}.${b}.${c}` };
    v.kind = a === 1 && b === 3 && c === 7 ? 'Behringer 1.3.7' :
      a === 0x1E && b === 3 && c === 0 ? 'n0nx0xed 30.3.0' :
      a === 0x1E ? 'n0nx0xed (unknown build)' : 'unknown';
    return v;
  }
  function decodePolySettings(data) {      // reply 7E 00 total mode value prio
    if (!data || data.length < 5) return null;
    const modeName = { 1: 'Poly', 2: '2 (unused)', 3: 'Mono', 4: 'Unison' }[data[2]] || ('? ' + data[2]);
    return { total: data[1], mode: data[2], modeName, value: data[3], prio: data[4] };
  }
  function decodeNibbles(data) {           // reply 41 / 43: lo hi n' <2n' nibbles, high first>
    if (!data || data.length < 3) return null;
    const addr = data[0] | (data[1] << 7), n = data[2], bytes = [];
    for (let i = 0; i < n && 3 + 2 * i + 1 < data.length; i++) bytes.push(((data[3 + 2 * i] & 15) << 4) | (data[4 + 2 * i] & 15));
    return { addr, n, bytes };
  }

  // Patched firmware ("plus", NOTES.md §7): the version number stays 30.3.0 (maybe 1.3.7 later, for SynthTribe), so the
  // patch is found by a probe of the read commands themselves: RAM read and EEPROM read of 1 byte
  // (read only, nothing is written). The probe is sent ONLY when 08 00 reports n0nx0xed 30.3.x –
  // stock 1.3.7 never gets a command it does not know. A matching 41 / 43 reply = patch present;
  // no reply or an error ack = not present.
  const PROBES = { ramRead: { cmd: 0x40, addr: 0x03F4 }, eepromRead: { cmd: 0x42, addr: 0x0000 } };
  const mayProbe = ver => !!(ver && ver.a === 0x1E && ver.b === 3);
  function probeMatches(key, r) {           // r: parsed reply or null
    const p = PROBES[key]; if (!r || r.cmd !== p.cmd + 1) return false;
    const d = decodeNibbles(r.data); return !!(d && d.addr === p.addr && d.n === 1 && d.bytes.length === 1);
  }
  // needs: probes that must ALL have answered. 44 and 58 come only in the "plus" build together
  // with 40 / 42 (there is no read-only build), so both probes = plus.
  const PATCH_FEATURES = [
    { key: 'ramRead', name: 'RAM read (40 → 41)', needs: ['ramRead'] },
    { key: 'eepromRead', name: 'EEPROM read (42 → 43)', needs: ['eepromRead'] },
    { key: 'trackWrite', name: 'Track write (44)', needs: ['ramRead', 'eepromRead'] },
    { key: 'randomize', name: 'Randomize (58)', needs: ['ramRead', 'eepromRead'] },
    { key: 'ramInspect', name: 'RAM inspector (40, read only)', needs: ['ramRead', 'eepromRead'] },
    { key: 'transpose', name: 'Transpose at once (48, stage 2)', needs: ['ramRead', 'eepromRead'] },
    { key: 'instantWrite', name: 'Editor writes at once (78 plays at once, stage 2)', needs: ['ramRead', 'eepromRead'] },
    // found after the probes: a 4A write that reads back from 0x15F1 (stage 5c)
    { key: 'settings', name: 'Transpose by note · Program Change switch (4A, stage 5c)', needs: null },
  ];
  function patchFeatures(probed) {          // probed: {ramRead: true/false, eepromRead: …}
    const out = {};
    for (const f of PATCH_FEATURES) out[f.key] = !!(f.needs && probed && f.needs.every(k => probed[k] === true));
    return out;
  }

  // running pattern from RAM (NOTES.md §4, static analysis – shown as "tentative")
  const LIVE_READS = [
    { addr: 0x03F4, n: 12 }, { addr: 0x0BE4, n: 0x14 }, { addr: 0x0404, n: 2 }, { addr: 0x0420, n: 0x28 }, { addr: 0x03CC, n: 4 },
  ];
  function decodeLive(mem) {               // mem: {addr: byte}
    const u8 = a => mem[a], u16 = a => mem[a] | (mem[a + 1] << 8), u32 = a => (mem[a] | (mem[a + 1] << 8) | (mem[a + 2] << 16) | (mem[a + 3] << 24)) >>> 0;
    const loaded = u16(0x0404);
    return {
      track: u8(0x03F4), group: u32(0x03F8), ab: u8(0x0BF4) ? 'B' : 'A', slot: u32(0x0BE8), chainFirst: u32(0x0BEC), chainLast: u32(0x0BF0),
      loadedPattern: loaded === 0xFFFF ? 'reload' : (loaded >> 6), step: u32(0x0420), running: u32(0x0428) !== 0,
      pitchIndex: u32(0x042C), transpose: u32(0x0444) | 0, selTranspose: u32(0x03CC),
    };
  }
  // track bars (NOTES.md "Track-Format"): Transpose<<4 | AB<<3 | Slot; 0xFA = length-1
  const TRACK_CUR_ADDR = 0x1A4A;           // RAM 0x20001A44+6: track selected on the TD-3 (0..6)
  const trackAddr = t => 0x1000 + t * 0x100;
  const barByte = (ab, slot, tr) => ((tr & 15) << 4) | ((ab & 1) << 3) | (slot & 7);   // slot 0..7
  // the 44 messages that turn track bytes `from` into `to` (only changed bytes; 0..0xFA)
  function trackDiff(from, to) {
    const out = [];
    for (let i = 0; i <= 0xFA; i++) if (to[i] != null && to[i] !== from[i]) out.push(B.trackWrite(i, to[i]));
    return out;
  }
  // the editor's bar list [{p (0..15 = AB*8+slot), tr (0..12)}] <-> the 256 track bytes (bytes past the length stay)
  function barsToTrack(bars, base) {
    const out = (base || new Array(256).fill(0)).slice();
    const n = Math.max(1, Math.min(250, bars.length));
    for (let i = 0; i < Math.min(bars.length, 250); i++) out[i] = barByte(bars[i].p >> 3, bars[i].p & 7, clamp(bars[i].tr | 0, 0, 12));
    out[0xFA] = n - 1;
    return out;
  }
  function trackToBars(bytes) {
    const len = Math.min((bytes[0xFA] | 0), 249) + 1, bars = [];
    for (let i = 0; i < len; i++) { const b = bytes[i] | 0; bars.push({ p: ((b >> 3) & 1) * 8 + (b & 7), tr: Math.min(b >> 4, 12) }); }
    return bars;
  }
  function decodeTrack(bytes) {
    const len = (bytes[0xFA] | 0) + 1, bars = [];
    for (let i = 0; i < Math.min(len, 250); i++) { const b = bytes[i]; bars.push({ ab: (b >> 3) & 1 ? 'B' : 'A', slot: (b & 7) + 1, transpose: b >> 4, raw: b }); }
    return { len, bars };
  }

  // RAM inspector: the areas n0n may use for the pattern choice (offsets from 0x20000000, end incl.)
  const INSPECT_RANGES = [
    { from: 0x03C8, to: 0x03FF }, { from: 0x0400, to: 0x044F }, { from: 0x0BE4, to: 0x0C0B }, { from: 0x1A44, to: 0x1AA3 },
  ];
  // the firmware answers at most 32 bytes per 40 / 42: longer reads are split into 32-byte pieces
  function splitReads(reqs) {
    const out = [];
    for (const q of reqs) for (let o = 0; o < q.n; o += 32) out.push({ addr: q.addr + o, n: Math.min(32, q.n - o) });
    return out;
  }
  function inspectRequests(ranges = INSPECT_RANGES) {     // 40 reads, at most 32 bytes each
    const out = [];
    for (const r of ranges) for (let a = r.from; a <= r.to; a += 32) out.push({ addr: a, n: Math.min(32, r.to - a + 1) });
    return out;
  }
  const ramName = a => '0x' + (0x20000000 + a).toString(16).toUpperCase();
  // rows of 16 bytes per range; changed = address differs from prev (prev null = nothing marked)
  function inspectRows(mem, prev, ranges = INSPECT_RANGES) {
    return ranges.map(r => {
      const rows = [];
      for (let a = r.from; a <= r.to; a += 16) {
        const cells = [];
        for (let i = a; i <= Math.min(a + 15, r.to); i++) cells.push({ addr: i, v: mem[i], changed: !!(prev && prev[i] != null && mem[i] != null && prev[i] !== mem[i]) });
        rows.push({ addr: a, cells });
      }
      return { range: r, rows };
    });
  }
  function inspectText(label, mem, ranges = INSPECT_RANGES) {
    const lines = ['# ' + (label || '(no label)')];
    for (const g of inspectRows(mem, null, ranges)) for (const row of g.rows)
      lines.push(ramName(row.addr) + '  ' + row.cells.map(c => c.v == null ? '··' : hx([c.v])).join(' '));
    return lines.join('\n');
  }

  // stack dump for the firmware session (chain length question): RAM 0x1620–0x1A1F, read only
  const STACK_FROM = 0x1620, STACK_N = 0x400;
  function stackText(label, mem, when) {
    const lines = ['# ' + (label || '(no label)') + (when ? '  (' + when + ')' : '')];
    for (let a = STACK_FROM; a < STACK_FROM + STACK_N; a += 16) {
      const row = []; for (let i = a; i < a + 16; i++) row.push(mem[i] == null ? '··' : hx([mem[i]]));
      lines.push('0x' + (0x20000000 + a).toString(16).toUpperCase() + '  ' + row.join(' '));
    }
    return lines.join('\n');
  }
  // lowest address whose byte differs between two dumps (null = none / missing)
  function stackFirstDiff(m1, m2) {
    if (!m1 || !m2) return null;
    for (let a = STACK_FROM; a < STACK_FROM + STACK_N; a++) if (m1[a] != null && m2[a] != null && m1[a] !== m2[a]) return 0x20000000 + a;
    return null;
  }

  // the running slot (NOTES.md, measured on the device): group 0x3F8 (u32, 0..3; a group chosen on
  // the switch counts only after a pattern key, 0x3F8 is what plays), A/B 0xBF4 (u8), slot 0xBE8
  // (u32, 0..7), loaded pattern 0x404 (u16 EEPROM address, >>6 = index, 0xFFFF = reload)
  const RUN_READS = [{ addr: 0x03F8, n: 4 }, { addr: 0x0BE8, n: 4 }, { addr: 0x0BF4, n: 1 }, { addr: 0x0404, n: 2 }];
  function decodeRunningSlot(mem) {
    const u32 = a => (mem[a] | (mem[a + 1] << 8) | (mem[a + 2] << 16) | (mem[a + 3] << 24)) >>> 0;
    if ([0x3F8, 0xBE8, 0xBF4, 0x404].some(a => mem[a] == null)) return null;
    const g = u32(0x3F8), slot = u32(0xBE8), ab = mem[0xBF4] ? 1 : 0, loaded = mem[0x404] | (mem[0x405] << 8);
    if (g > 3 || slot > 7) return null;
    return { g, ab, slot, p: ab * 8 + slot, loaded: loaded === 0xFFFF ? null : loaded >> 6 };   // p as 77 / 78 number it
  }
  // 0x0404 (u16 LE): EEPROM address of the loaded pattern; >>6 = index 0..63, 0xFFFF = being reloaded
  function decodeLoaded(bytes) {
    const v = bytes[0] | (bytes[1] << 8);
    if (v === 0xFFFF) return 'reload';
    const i = v >> 6; return i <= 63 ? i : null;
  }
  const loadedToSlot = i => ({ g: i >> 4, p: i & 15 });   // 77 / 78 numbering (p = AB*8 + slot)

  // Linked patterns (stock structure, NOTES.md): active block 0x0BE4 – 0x0BE8 current slot, 0x0BEC
  // first, 0x0BF0 last (u32, 0..7), 0x0BF4 A/B (u8, one bank for the whole chain); chosen next
  // (taken at the pattern end) 0x0BF8 flag ≠ 0, 0x0BFC current, 0x0C00 first, 0x0C04 last, 0x0C08 A/B.
  // A single pattern is first = last. mem: {addr: byte} over 0x0BE4..0x0C0B.
  const CHAIN_READ = { addr: 0x0BE4, n: 0x28 };
  function decodeChain(mem) {
    const u32 = a => (mem[a] | (mem[a + 1] << 8) | (mem[a + 2] << 16) | (mem[a + 3] << 24)) >>> 0;
    if ([0xBE8, 0xBEC, 0xBF0, 0xBF4].some(a => mem[a] == null)) return null;
    const blk = (cur, first, last, ab) => (cur <= 7 && first <= last && last <= 7 && cur >= first && cur <= last) ? { cur, first, last, ab: ab ? 1 : 0 } : null;
    const act = blk(u32(0xBE8), u32(0xBEC), u32(0xBF0), mem[0xBF4]);
    if (!act) return null;
    act.next = mem[0xBF8] != null && u32(0xBF8) !== 0 && mem[0xC08] != null ? blk(u32(0xBFC), u32(0xC00), u32(0xC04), mem[0xC08]) : null;
    return act;
  }
  // what plays: the sequencer's own block (group 0x3F8, A/B, current slot) – it changes at the pattern
  // end; 0x0404 (loaded pattern) is only the fallback when the block is not plausible
  function decodePlaying(mem) {
    const u32 = a => (mem[a] | (mem[a + 1] << 8) | (mem[a + 2] << 16) | (mem[a + 3] << 24)) >>> 0;
    const loaded = mem[0x404] == null ? null : decodeLoaded([mem[0x404], mem[0x405]]);
    const g = mem[0x3F8] == null ? null : u32(0x3F8);
    const chain = decodeChain(mem);
    const pos = mem[0x420] == null ? null : decodeSongPos(Array.from({ length: 12 }, (_, k) => mem[0x420 + k] | 0));   // step + running
    if (chain && g != null && g <= 3) return { idx: g * 16 + chain.ab * 8 + chain.cur, loaded, g, chain, pos };
    if (typeof loaded === 'number') return { idx: loaded, loaded, g: loaded >> 4, chain: null, pos };
    return null;
  }
  // the pattern indices (group*16 + AB*8 + slot) of a chain block in group g
  const chainIdx = (g, c) => { const out = []; for (let k = c.first; k <= c.last; k++) out.push(g * 16 + c.ab * 8 + k); return out; };

  // ---------- song by RAM position (plus, stage 2) ----------
  // One read of 0x0420..0x042B: step being played (u32 0x420), running (u32 0x428 ≠ 0).
  const SONG_POS_READ = { addr: 0x0420, n: 12 };
  function decodeSongPos(bytes) {
    if (!bytes || bytes.length < 12) return null;
    const u32 = o => (bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16) | (bytes[o + 3] << 24)) >>> 0;
    return { step: u32(0), running: u32(8) !== 0 };
  }
  // The TD-3 loops the song slot. A 78 to the playing slot takes effect at once (stage 2), so the
  // next song step is written when the LAST step of the current one has begun: the whole new
  // content counts from the next loop and the step that sounds now is left alone. Never earlier.
  // Exception: the next step is LONGER. A 78 counts at once, length included, so written in the
  // last step the TD-3 would not wrap but run on into the new pattern's later steps (the song
  // would shift). Then it is written right after the wrap instead: the timing stays, only the
  // first step of that loop may still sound as the old pattern ('atwrap').
  // feed(step, running) per poll; calls write(k) (k = -1: empty end pattern) and event(e).
  class RamSong {
    constructor(o) {
      this.songLen = o.songLen; this.loop = !!o.loop; this.patternOf = o.patternOf;
      this.write = o.write; this.event = o.event || (() => {}); this.onStep = o.onStep || null;
      this.cur = 0; this.slot = 0;          // playing song step / song step written into the slot (Arm writes 0)
      this.deferred = false;                // the next step is longer: write it at the wrap
      this.prev = null; this.running = false;
    }
    len(k) { const p = k < 0 ? null : this.patternOf(k); return p ? Math.max(1, p.length) : 16; }
    next(k) { return k < 0 ? -1 : k + 1 < this.songLen ? k + 1 : this.loop ? 0 : -1; }
    _fill(why) {
      const n = this.next(this.cur);
      if (n === this.cur && this.slot === this.cur) return false;   // one-step loop: nothing new to write
      this.slot = n; this.write(n); this.event({ type: why, k: n });
      return true;
    }
    feed(step, running) {
      if (!running) {
        if (this.running) this.event({ type: 'stopped' });
        this.running = false; this.prev = null; this.deferred = false; return;
      }
      if (!this.running) {   // (re)start: the TD-3 plays what is in the slot now
        this.running = true; if (this.slot !== this.cur && this.slot >= 0) this.cur = this.slot;
        this.event({ type: 'running', k: this.cur, step });
      }
      const wrapped = this.prev != null && step < this.prev;
      if (this.deferred && (wrapped || step >= this.len(this.cur))) { this.deferred = false; this._fill('atwrap'); }
      // moved on: a new loop began (step went back), or the step is past the end of the
      // current pattern (after a 1-step pattern the step never goes back)
      if (wrapped || step >= this.len(this.cur)) {
        if (wrapped && this.slot === this.cur && this.next(this.cur) !== this.cur) this._fill('late');   // last step missed
        if (this.slot !== this.cur) {
          this.cur = this.slot; this.event({ type: 'playing', k: this.cur });
          if (this.cur < 0) { this.prev = step; return; }
        }
      }
      if (this.cur >= 0 && this.slot === this.cur && !this.deferred && step >= this.len(this.cur) - 1) {
        // longer: at the wrap – except after a 1-step pattern, whose step never goes back (written at once)
        if (this.len(this.next(this.cur)) > this.len(this.cur) && this.len(this.cur) > 1 && step < this.len(this.cur)) this.deferred = true;
        else this._fill('filled');
      }
      if (this.onStep && this.cur >= 0) this.onStep(this.cur, Math.min(step, this.len(this.cur) - 1), this.len(this.cur));
      this.prev = step;
    }
    // song edited while running (same interface as td3core's SongFollower)
    songIndex() { return { cur: this.cur, slot: this.slot }; }
    reindex(curK) {
      this.cur = curK >= 0 ? curK : Math.max(0, Math.min(this.cur, this.songLen - 1));
      if (this.slot !== this.cur) this.requeue();
      else this.deferred = false;           // decided again at the last step
    }
    requeue() { this.slot = this.next(this.cur); this.write(this.slot); this.event({ type: 'requeued', k: this.slot }); }
    setTempo() {}
  }
  const TRANSPOSE_SEL_ADDR = 0x03CC, TRANSPOSE_EFF_ADDR = 0x0444;   // RAM offsets (chosen / effective)
  // settings byte (stage 5b/5c), 0 after every power-on
  const SETTINGS_ADDR = 0x15F1;
  const settingsByte = ({ noteTr, pcOn }) => (noteTr ? 1 : 0) | (pcOn ? 0 : 2);
  const settingsFrom = b => ({ noteTr: !!(b & 1), pcOn: !(b & 2) });
  // after 48 t: is the effective transpose t? (byte read from 0x0444; null = no reply)
  // what the plus controls show: visible only when detected; locked only with a reason
  function plusUi(feats, no48) {
    const f = feats || {};
    return {
      trShown: !!f.transpose, trEnabled: !!f.transpose && !no48,
      trMsg: !f.transpose ? '' : no48 ? '48 not supported by this build (stage 1)' : '',
      iwShown: !!f.instantWrite,
    };
  }
  const transposeOk = (t, readBack) => readBack != null && readBack === clamp(t, 0, 12);

  function hx(a) { return Array.from(a, b => (b & 0xFF).toString(16).toUpperCase().padStart(2, '0')).join(' '); }

  // The TD-3 has ONE SysEx receive buffer: a second message that arrives before the first was
  // handled overwrites it, and the first is never answered. So every request goes through one
  // queue, one at a time; background polls (bg) wait behind everything else.
  function makeQueue(start) {              // start(item) -> Promise of the result
    const q = []; let busy = false, cur = null;
    function pump() {
      if (busy || !q.length) return;
      busy = true; const it = q.shift(); cur = it;
      // watchdog: an item never blocks the queue longer than its timeout + 1 s
      let dog; const guard = new Promise(res => { dog = setTimeout(() => { if (it.onStuck) it.onStuck(); res(null); }, (it.timeout || 800) + 1000); });
      Promise.race([Promise.resolve().then(() => start(it)), guard]).then(r => it.resolve(r), () => it.resolve(null))
        .then(() => { clearTimeout(dog); busy = false; cur = null; pump(); });
    }
    return {
      add(it) {
        return new Promise(res => {
          it.resolve = res;
          const i = it.bg ? -1 : q.findIndex(x => x.bg);
          if (i < 0) q.push(it); else q.splice(i, 0, it);
          pump();
        });
      },
      get size() { return q.length + (busy ? 1 : 0); },
      ahead(it) { return q.indexOf(it) + (busy ? 1 : 0); },          // items before it (in flight included)
      get current() { return cur; },
    };
  }
  // key monitor: u32 little endian from 4 bytes, the set bit numbers, one display line
  const KEYMON = [{ addr: 0x1A78, n: 4, name: 'held (key no.)' }, { addr: 0x1CAC, n: 4, name: 'held (index)' }];
  const u32le = b => ((b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)) >>> 0);
  function bitList(v) { const out = []; for (let i = 0; i < 32; i++) if ((v >>> i) & 1) out.push(i); return out; }
  function keyMonLine(name, v) {
    const bits = bitList(v);
    return `${name}: 0x${v.toString(16).toUpperCase().padStart(8, '0')}  ${bits.length ? bits.join(', ') : '–'}`;
  }
  // text for the manual read field: hex rows, or why there is none
  function patchResultText(mem, addr, n, what, ms) {
    if (!mem) return `${what}: no reply (waited ${Math.round(ms)} ms)`;
    const rows = [];
    for (let a = addr; a < addr + n; a += 16) {
      const row = []; for (let i = a; i < Math.min(a + 16, addr + n); i++) row.push(mem[i] == null ? '··' : hx([mem[i]]));
      rows.push(a.toString(16).toUpperCase().padStart(4, '0') + '  ' + row.join(' '));
    }
    return rows.join('\n');
  }
  // does reply r (parsed) answer request bytes? 40 / 42 need 41 / 43 with the same address bytes
  function replyMatches(bytes, expect, r) {
    if (!r || !expect || !expect.includes(r.cmd)) return false;
    const c = bytes[7];
    if ((c === 0x40 || c === 0x42) && r.cmd === c + 1) return r.data[0] === bytes[8] && r.data[1] === bytes[9];
    return true;
  }

  const api = { makeQueue, replyMatches, patchResultText, KEYMON, u32le, bitList, keyMonLine, HEADER, SETTINGS, VOICE, CAL_UP, CAL_DOWN, CAL_SHOW, PATCH_FEATURES, PROBES, LIVE_READS, B, msg, forbidden, s7, parse,
    decodeGlobals, decodeVersion, decodePolySettings, decodeNibbles, patchFeatures, mayProbe, probeMatches, decodeLive, decodeTrack, hx,
    TRACK_CUR_ADDR, trackAddr, barByte, trackDiff, barsToTrack, trackToBars, INSPECT_RANGES, RUN_READS, decodeRunningSlot, decodeLoaded, loadedToSlot, SONG_POS_READ, decodeSongPos, RamSong, CHAIN_READ, decodeChain, chainIdx, decodePlaying, TRANSPOSE_SEL_ADDR, TRANSPOSE_EFF_ADDR, SETTINGS_ADDR, settingsByte, settingsFrom, transposeOk, plusUi, splitReads, inspectRequests, inspectRows, inspectText, STACK_FROM, STACK_N, stackText, stackFirstDiff };

  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
  root.TD3CFG = api;

  // =====================================================================================
  // UI (browser only)
  // =====================================================================================
  let io = null;            // { out: () => MIDIOutput|null }
  let waiter = null;        // { cmds:Set, resolve, to }
  const st = { ver: null, globals: null, feats: {}, cal: { on: false, point: 0, step: 35, offs: [0, 0, 0, 0, 0] }, read: false };
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

  function log(dir, bytes, note, cls) {
    const box = $('tcLog'); if (!box) return;
    const line = document.createElement('div');
    if (cls) line.className = cls;
    const t = new Date().toTimeString().slice(0, 8);
    line.innerHTML = `<span class="t">${t}</span> ${dir} <b>${bytes ? hx(bytes) : ''}</b> <i>${esc(note || '')}</i>`;
    box.appendChild(line);
    while (box.childNodes.length > 400) box.removeChild(box.firstChild);
    box.scrollTop = box.scrollHeight;
  }
  // one message out; expect = reply command bytes to wait for (or null = no reply expected)
  // silent: nothing in the log (the fast polls of the editor would flood it)
  // every request that expects a reply goes through this queue (also the editor's 77 / 78)
  const queue = makeQueue(it => new Promise(resolve => {
    const { bytes, note, expect, timeout, quiet, silent } = it;
    const out = io && io.out();
    if (st.held) return resolve(null);            // the Firmware tab is flashing: nothing else is sent
    if (!out) { if (!silent) log('→', bytes, note + ' – not sent: no MIDI output', 'wr'); return resolve(null); }
    if (expect) waiter = { bytes, expect, resolve, silent, to: setTimeout(() => {
      waiter = null; if (!silent) log('…', null, note + ': no reply', quiet ? '' : 'bad');
      setTimeout(() => resolve(null), 40);        // a late reply must not meet the next request
    }, timeout) };
    try { out.send(bytes); } catch (e) { if (waiter) { clearTimeout(waiter.to); waiter = null; } log('→', bytes, note + ' – send failed: ' + e.message, 'bad'); return resolve(null); }
    if (!silent) log('→', bytes, note);
    if (!expect) setTimeout(() => resolve(true), 25);   // small gap between messages without reply
  }));
  function xfer(bytes, note, expect, timeout = 800, quiet = false, silent = false, bg = false, trace = false) {
    const it = { bytes, note, expect, timeout, quiet, silent, bg };
    it.onStuck = () => { waiter = null; log('!', null, note + ': queue watchdog – request dropped after ' + (timeout + 1000) + ' ms', 'bad'); };
    const p = queue.add(it);
    if (trace) {
      const cur = queue.current;
      log('⋯', null, `${note}: queued, ${queue.ahead(it)} ahead` + (cur && cur !== it ? ` (in flight: ${cur.note}${cur.bg ? ', background' : ''})` : ''));
    }
    return p;
  }
  const bgXfer = (bytes, note, expect, timeout) => xfer(bytes, note, expect, timeout, true, true, true);
  // for the editor: pattern requests (77 → 78) and writes (78 → ack 01), first in line
  const request = (bytes, note, expect, timeout = 1500) => xfer(Array.from(bytes), note, expect, timeout, true, true);
  function onSysex(d) {
    const r = parse(d); if (!r) return false;
    const known = { 0x01: 'ack', 0x03: 'poly state', 0x09: 'version', 0x76: 'settings', 0x7E: 'poly settings', 0x41: 'RAM', 0x43: 'EEPROM' };
    if (waiter && waiter.expect.includes(r.cmd)) {
      if (!replyMatches(waiter.bytes, waiter.expect, r)) {       // a late answer to an earlier read
        if (!waiter.silent) log('←', d, 'late reply for another address – ignored', '');
        return true;
      }
      const w = waiter; waiter = null; clearTimeout(w.to);
      const ok = r.cmd !== 0x01 || r.data[0] === 0x00;
      if (!w.silent && r.cmd in known) log('←', d, known[r.cmd] + (r.cmd === 0x01 ? (ok ? ' ok' : ' ERROR ' + hx(r.data)) : ''), ok ? 'ok' : 'bad');
      else if (w.silent && r.cmd === 0x01 && !ok) log('←', d, 'ack ERROR ' + hx(r.data), 'bad');
      r.raw = d; w.resolve(r);
      return r.cmd in known;                    // pattern dumps (78) also go on to the editor
    }
    if (!(r.cmd in known)) return false;          // pattern dumps (78) etc. stay with the editor
    if (r.cmd === 0x01) {                         // an ack nobody waits for: log only
      log('←', d, 'ack' + (r.data[0] === 0x00 ? ' ok' : ' ERROR ' + hx(r.data)), r.data[0] === 0x00 ? 'ok' : 'bad');
      return false;
    }
    if (r.cmd === 0x41 || r.cmd === 0x43) return true;   // late read reply, nobody waits: drop quietly
    log('←', d, known[r.cmd], 'ok');
    return true;
  }
  const isOk = r => r && r.cmd === 0x01 && r.data[0] === 0x00;

  // ---------- actions ----------
  async function readVersion() {
    const r = await xfer(B.version(), 'firmware version', [0x09]);
    st.ver = r ? decodeVersion(r.data) : null;
    renderVersion();
    const probed = {};
    if (mayProbe(st.ver)) {
      for (const key of Object.keys(PROBES)) {
        const p = PROBES[key];
        const bytes = p.cmd === 0x40 ? B.ramRead(p.addr, 1) : B.eepromRead(p.addr, 1);
        const a = await xfer(bytes, `probe patched firmware: ${key === 'ramRead' ? 'RAM' : 'EEPROM'} read, 1 byte`, [p.cmd + 1, 0x01], 800, true);
        probed[key] = probeMatches(key, a);
      }
    }
    st.probed = mayProbe(st.ver); st.feats = patchFeatures(probed); st.no48 = false;
    renderVersion();                                   // now with "plus" when the probes answered
    $('tcTrState').textContent = ''; delete $('tcTrState').dataset.extra;
    renderPatch();
    if (st.feats.transpose) await trLoad();
    await setLoad();
  }
  async function readGlobals() {
    const r = await xfer(B.readGlobals(), 'read settings', [0x76]);
    const g = r && decodeGlobals(r.data);
    if (g) { st.globals = g; renderGlobals(); }
    return g;
  }
  async function readPoly() {
    const a = await xfer(B.polyState(), 'poly chain state', [0x03]);
    const b = await xfer(B.polySettings(), 'poly chain settings', [0x7E]);
    const s = b && decodePolySettings(b.data);
    $('tcPolyState').textContent = !a ? 'no reply' :
      (a.data[0] === 0x20 ? 'ON' : a.data[0] === 0x00 ? 'off' : 'state ' + hx(a.data)) +
      (s ? ` · devices ${s.total} · ${s.modeName} · value ${s.value} · priority ${['Low', 'High', 'Last'][s.prio] || s.prio}` : '');
    $('tcPolyState').className = 'pill' + (a && a.data[0] === 0x20 ? ' good' : '');
  }
  let reading = null;     // one read at a time: tab opening and the button must not interleave
  function readAll() {
    if (reading) return reading;
    st.read = true;
    reading = (async () => { try { await readVersion(); await readGlobals(); await readPoly(); } finally { reading = null; } })();
    return reading;
  }
  async function setSetting(s, v) {
    const bytes = s.key === 'out' || s.key === 'in'
      ? B.setChannels(s.key === 'out' ? v : st.globals ? st.globals.out : 0, s.key === 'in' ? v : st.globals ? st.globals.in : 0)
      : B.setValue(s.cmd, v);
    if ((s.key === 'out' || s.key === 'in') && !st.globals) { log('!', null, 'read the settings first (the channel command sets In and Out together)', 'bad'); return; }
    const r = await xfer(bytes, `set ${s.name} = ${label(s, v)}`, [0x01]);
    if (r && !isOk(r)) log('!', null, 'TD-3 refused the value', 'bad');
    await readGlobals();      // read back like SynthTribe
  }
  function label(s, v) { return s.names ? (s.names[v] || v) : s.fmt ? s.fmt(v) : v; }

  async function polyEnable() {
    const mode = Number($('tcPolyMode').value), n = Number($('tcPolyDev').value), nr = Number($('tcPolyNr').value), pr = Number($('tcPolyPrio').value);
    const seq = B.polyEnable(n, mode, nr, pr);
    const names = ['setup mode (03 21)', 'device position (79 00)', 'total devices', 'voice mode', 'poly chain on (03 20)'];
    for (let i = 0; i < seq.length; i++) {
      const r = await xfer(seq[i], 'enable: ' + names[i], [0x01], 600);
      if (r && !isOk(r)) { log('!', null, 'stopped: the TD-3 refused a step. Press Disable to leave the setup mode.', 'bad'); break; }
    }
    await readPoly();
  }
  async function polyDisable() { await xfer(B.polyDisable(), 'poly chain off (03 00)', [0x01], 600); await readPoly(); }

  // calibration
  function calRender() {
    const c = st.cal;
    $('tcCalState').textContent = c.on ? 'calibration mode ON – the sequencer is stopped' : 'off';
    $('tcCalState').className = 'pill' + (c.on ? ' good' : '');
    for (const el of document.querySelectorAll('.tcCalOn')) el.disabled = !c.on;
    for (const el of document.querySelectorAll('#tcCalPts button')) el.classList.toggle('on', Number(el.dataset.p) === c.point);
    for (const el of document.querySelectorAll('#tcCalSteps button')) el.classList.toggle('on', Number(el.dataset.s) === c.step);
    $('tcCalStep').value = c.step;
    $('tcCalOffs').textContent = c.offs.map((o, i) => `${i + 1} V: ${o > 0 ? '+' : ''}${o}`).join('   ');
  }
  async function calStart() {
    await xfer(B.calStart(), 'calibration start (03 10)', [0x01], 600);   // acked with 01 00 (capture); 0D steps are not acked
    st.cal.on = true; st.cal.offs = [0, 0, 0, 0, 0];
    // after start the TD-3 outputs point 0; switch to the chosen point at once (direction 00 = output only)
    await xfer(B.calStep(st.cal.point, st.cal.step, CAL_SHOW), `point ${st.cal.point + 1} V (output only)`);
    calRender();
  }
  async function calPoint(p) {
    st.cal.point = p; calRender();
    if (st.cal.on) await xfer(B.calStep(p, st.cal.step, CAL_SHOW), `point ${p + 1} V (output only)`);
  }
  async function calMove(dir) {
    const c = st.cal;
    await xfer(B.calStep(c.point, c.step, dir), `${c.point + 1} V: value ${dir === CAL_UP ? 'up' : 'down'} by ${c.step}`);
    c.offs[c.point] += (dir === CAL_UP ? 1 : -1) * c.step; calRender();
  }
  async function calSave() {
    if (!confirm('Save all 5 calibration values to the TD-3 (EEPROM)?')) return;
    await xfer(B.calSave(), 'SAVE calibration (0D 40 00 00 00 00 00)');
    st.cal.offs = [0, 0, 0, 0, 0]; calRender();
  }
  async function calDefault() {
    if (!confirm('⚠ FACTORY CALIBRATION\n\nThis loads the factory values (EEPROM 0x3180) into the working memory and throws away the values you set since Start.\n' +
      'Nothing is stored until you press Save – but if you then press Save, YOUR OWN CALIBRATION IS OVERWRITTEN for good.\n\nLoad the factory values?')) return;
    await xfer(B.calDefault(), 'DEFAULT calibration (0D 20 00 00 00 00 00) – not saved yet');
    st.cal.offs = [0, 0, 0, 0, 0]; calRender();
  }
  async function calExit() {
    await xfer(B.calExit(), 'calibration exit (03 00)', [0x01], 500);
    st.cal.on = false; calRender();
  }

  // patched firmware
  async function readBlocks(cmd, reqs, label, silent = false, timeout = 800) {
    const mem = {};
    for (const q of splitReads(reqs)) {
      const bytes = cmd === 0x40 ? B.ramRead(q.addr, q.n) : B.eepromRead(q.addr, q.n);
      const r = await xfer(bytes, `${label} ${q.addr.toString(16).toUpperCase().padStart(4, '0')} × ${q.n}`, [cmd + 1], timeout, silent, silent, false, !silent);
      const d = r && decodeNibbles(r.data);
      if (!d) return null;
      d.bytes.forEach((b, i) => { mem[d.addr + i] = b; });
    }
    return mem;
  }
  function dump(mem, from, n) {
    const rows = [];
    for (let a = from; a < from + n; a += 16) {
      const row = []; for (let i = a; i < Math.min(a + 16, from + n); i++) row.push(mem[i] == null ? '··' : hx([mem[i]]));
      rows.push(a.toString(16).toUpperCase().padStart(4, '0') + '  ' + row.join(' '));
    }
    return rows.join('\n');
  }
  async function patchRead(kind) {
    const addr = parseInt($('tcPAddr').value, 16) || 0, n = clamp(Number($('tcPN').value) || 16, 1, 32);
    if (kind === 'ram' && addr + n > RAM_END) { $('tcPOut').textContent = 'not sent: RAM reads must end at 0x2000 or below (a read past it makes the TD-3 hang until power off)'; return; }
    const t0 = performance.now(), what = `${kind === 'ram' ? 'RAM' : 'EEPROM'} ${addr.toString(16).toUpperCase().padStart(4, '0')} × ${n}`;
    $('tcPOut').textContent = `reading ${what} …`;
    const mem = await readBlocks(kind === 'ram' ? 0x40 : 0x42, [{ addr, n }], kind === 'ram' ? 'RAM' : 'EEPROM', false, 1500);
    $('tcPOut').textContent = patchResultText(mem, addr, n, what, performance.now() - t0);
  }
  async function patchLive() {
    const mem = await readBlocks(0x40, LIVE_READS, 'RAM');
    if (!mem) { $('tcPOut').textContent = 'no reply'; return; }
    const v = decodeLive(mem);
    $('tcPOut').textContent = 'running pattern (tentative, NOTES.md §4)\n' +
      `track ${v.track + 1} · group ${v.group + 1} · ${v.ab}${v.slot + 1} (chain ${v.chainFirst + 1}–${v.chainLast + 1}) · loaded pattern ${v.loadedPattern}\n` +
      `step ${v.step + 1} · ${v.running ? 'running' : 'stopped'} · pitch index ${v.pitchIndex} · transpose ${v.transpose} (selected ${v.selTranspose})`;
  }
  async function patchTrack() {
    const t = clamp(Number($('tcPTrack').value), 0, 6), reqs = [];
    for (let k = 0; k < 8; k++) reqs.push({ addr: 0x1000 + t * 0x100 + k * 0x20, n: 32 });
    const mem = await readBlocks(0x42, reqs, 'EEPROM');
    if (!mem) { $('tcPOut').textContent = 'no reply'; return; }
    const bytes = []; for (let i = 0; i < 256; i++) bytes.push(mem[0x1000 + t * 0x100 + i] | 0);
    const tr = decodeTrack(bytes);
    $('tcPOut').textContent = `track ${t + 1}: ${tr.len} bars (length byte 0xFA = length−1)\n` +
      tr.bars.map((b, i) => `${String(i + 1).padStart(3)}: ${b.ab}${b.slot}${b.transpose ? ' +' + b.transpose : ''}`).join('\n');
  }

  // ---- track editor (44): always the track selected on the TD-3 ----
  async function readCurTrack() {
    const m = await readBlocks(0x40, [{ addr: TRACK_CUR_ADDR, n: 1 }], 'RAM current track');
    const t = m && m[TRACK_CUR_ADDR];
    return t != null && t <= 6 ? t : null;
  }
  async function readTrackBytes(t) {
    const reqs = []; for (let k = 0; k < 8; k++) reqs.push({ addr: trackAddr(t) + k * 0x20, n: 32 });
    const mem = await readBlocks(0x42, reqs, 'EEPROM');
    if (!mem) return null;
    const bytes = []; for (let i = 0; i < 256; i++) bytes.push(mem[trackAddr(t) + i] | 0);
    return bytes;
  }
  // ---- stack dump (last two kept, also over a reload) ----
  function stackLoad() { try { return JSON.parse(localStorage.getItem('td3.stackDumps') || '[]'); } catch { return []; } }
  function stackShow() {
    const d = stackLoad();
    $('tcStackState').textContent = d.length ? d.map((x, i) => `dump ${i + 1}: ${x.when}`).join(' · ') : 'no dump yet';
    const a = d.length === 2 ? stackFirstDiff(d[0].mem, d[1].mem) : null;
    $('tcStackDiff').textContent = d.length < 2 ? '' : a == null ? 'dump 1 and dump 2 are the same' : 'lowest address that differs between dump 1 and dump 2: 0x' + a.toString(16).toUpperCase();
  }
  async function stackDump() {
    const btn = $('tcStackDump'); btn.disabled = true; $('tcStackState').textContent = 'reading 1 KB …';
    try {
      const reqs = []; for (let k = 0; k < STACK_N / 32; k++) reqs.push({ addr: STACK_FROM + k * 32, n: 32 });
      const mem = await readBlocks(0x40, reqs, 'stack', true);
      if (!mem) { $('tcStackState').textContent = 'no reply'; return; }
      const d = stackLoad(); d.push({ when: new Date().toLocaleString(), mem }); while (d.length > 2) d.shift();
      localStorage.setItem('td3.stackDumps', JSON.stringify(d));
      stackShow(); log('…', null, 'stack dump read (0x20001620–0x20001A1F, 32 reads)');
    } finally { btn.disabled = false; }
  }
  function stackCopy() {
    const d = stackLoad(); if (!d.length) { $('tcStackState').textContent = 'no dump yet'; return; }
    const a = d.length === 2 ? stackFirstDiff(d[0].mem, d[1].mem) : null;
    const t = d.map((x, i) => stackText(`stack dump ${i + 1}${$('tcInspLabel').value.trim() ? ' – ' + $('tcInspLabel').value.trim() : ''}`, x.mem, x.when)).join('\n\n') +
      (d.length === 2 ? '\n\n# lowest address that differs between dump 1 and dump 2: ' + (a == null ? 'none' : '0x' + a.toString(16).toUpperCase()) : '');
    if (navigator.clipboard) navigator.clipboard.writeText(t).then(() => { $('tcStackState').textContent = 'copied'; }, () => { $('tcStackState').textContent = 'copy failed'; });
  }
  async function trkLoad() {
    const t = await readCurTrack();
    if (t == null) { $('tcTrkState').textContent = 'could not read the current track'; return; }
    const bytes = await readTrackBytes(t);
    if (!bytes) { $('tcTrkState').textContent = 'no reply'; return; }
    st.trk = { t, dev: bytes, edit: bytes.slice() };
    trkRender(); $('tcTrkState').textContent = `track ${t + 1} read`;
  }
  const BAR_OPTS = (() => { let h = ''; for (let ab = 0; ab < 2; ab++) for (let sl = 0; sl < 8; sl++) h += `<option value="${ab * 8 + sl}">${ab ? 'B' : 'A'}${sl + 1}</option>`; return h; })();
  const TR_OPTS = Array.from({ length: 13 }, (_, i) => `<option value="${i}">${i ? '+' + i : '0'}</option>`).join('');
  function trkRender() {
    const k = st.trk, box = $('tcTrkBars');
    if (!k) { box.innerHTML = ''; $('tcTrkHead').hidden = true; return; }
    $('tcTrkHead').hidden = false;
    $('tcTrkNo').textContent = k.t + 1;
    const len = Math.min(k.edit[0xFA], 0xF9) + 1;
    $('tcTrkLen').value = len;
    let h = '';
    for (let i = 0; i < len; i++) {
      const b = k.edit[i], ch = b !== k.dev[i];
      h += `<div class="tcBar${ch ? ' ch' : ''}"><span>${i + 1}</span><select data-i="${i}" data-f="p">${BAR_OPTS}</select><select data-i="${i}" data-f="t">${TR_OPTS}</select></div>`;
    }
    box.innerHTML = h;
    for (const el of box.querySelectorAll('select')) {
      const i = Number(el.dataset.i), b = k.edit[i];
      el.value = el.dataset.f === 'p' ? ((b >> 3) & 1) * 8 + (b & 7) : Math.min(b >> 4, 12);
      el.onchange = () => {
        const p = Number(box.querySelector(`select[data-i="${i}"][data-f="p"]`).value), tr = Number(box.querySelector(`select[data-i="${i}"][data-f="t"]`).value);
        k.edit[i] = barByte(p >> 3, p & 7, tr); trkRender();
      };
    }
    const n = trackDiff(k.dev, k.edit).length;
    $('tcTrkWrite').textContent = n ? `Write ${n} change${n > 1 ? 's' : ''}` : 'Write';
    $('tcTrkWrite').disabled = !n || !st.feats.trackWrite;
  }
  // for the Patterns tab: write `edit` over `dev` into track t (only if the TD-3 has t selected)
  async function writeTrack(t, dev, edit) {
    if (!st.feats.trackWrite) return { ok: false, msg: 'needs the plus firmware (track write)' };
    const cur = await readCurTrack();
    if (cur !== t) return { ok: false, msg: cur == null ? 'no reply from the TD-3' : `select track ${t + 1} on the TD-3 first (it has track ${cur + 1} selected)` };
    const msgs = trackDiff(dev, edit);
    for (const m of msgs) await xfer(m, `track ${t + 1}: ${m[8] === 0xF && m[9] === 0xA ? 'length' : 'bar ' + ((m[8] << 4 | m[9]) + 1)} = ${hx([m[10] << 4 | m[11]])}`);
    await new Promise(r => setTimeout(r, 20));
    const back = await readTrackBytes(t);
    if (!back) return { ok: false, msg: 'written, read back failed' };
    let bad = 0; for (let i = 0; i <= 0xFA; i++) if (back[i] !== edit[i]) bad++;
    return { ok: !bad, back, n: msgs.length, msg: bad ? `read back: ${bad} byte(s) differ` : msgs.length ? `${msgs.length} change(s) written to track ${t + 1}, read back ok` : `track ${t + 1} already the same` };
  }
  async function trkWrite() {
    const k = st.trk; if (!k || !st.feats.trackWrite) return;
    const t = await readCurTrack();
    if (t !== k.t) { $('tcTrkState').textContent = `stopped: the TD-3 now has track ${t == null ? '?' : t + 1} selected, not ${k.t + 1} – read again`; return; }
    const msgs = trackDiff(k.dev, k.edit);
    for (const m of msgs) await xfer(m, `track ${k.t + 1}: ${m[8] === 0xF && m[9] === 0xA ? 'length' : 'bar ' + ((m[8] << 4 | m[9]) + 1)} = ${hx([m[10] << 4 | m[11]])}`);
    await new Promise(r => setTimeout(r, 20));
    const back = await readTrackBytes(k.t);            // read back with 42
    if (!back) { $('tcTrkState').textContent = 'written, read back failed'; return; }
    let bad = 0; for (let i = 0; i <= 0xFA; i++) if (back[i] !== k.edit[i]) bad++;
    k.dev = back; if (!bad) k.edit = back.slice();
    $('tcTrkState').textContent = bad ? `read back: ${bad} byte(s) differ` : `${msgs.length} change(s) written and read back ok`;
    trkRender();
  }
  async function randomize() {
    if (!st.feats.randomize) return false;
    if (!confirm('Randomize the pattern that is active on the TD-3?\n\nIts notes, accents and slides are replaced at once (length and triplets stay). There is no undo here – save the pattern first if you need it.')) return false;
    await xfer(B.randomize(st.feats.randomize === true), 'randomize (58, plus firmware)');
    return true;
  }

  // ---- transpose (48) and instant write (stage 2) ----
  async function readByte(addr, label) {
    const m = await readBlocks(0x40, [{ addr, n: 1 }], label);
    return m ? m[addr] : null;
  }
  async function trLoad() {
    const v = await readByte(TRANSPOSE_SEL_ADDR, 'RAM chosen transpose');
    const el = document.getElementById('edTr');                 // the transpose menu in the editor bar
    if (el && v != null && v <= 12) el.value = v;
  }
  async function trSet(t) {
    if (!st.feats.transpose || st.no48) return;
    await xfer(B.transpose(t), `transpose ${t} (48)`);
    const back = await readByte(TRANSPOSE_EFF_ADDR, 'RAM effective transpose');
    if (transposeOk(t, back)) { $('tcTrState').textContent = `effective transpose ${back}`; return; }
    st.no48 = true;
    $('tcTrState').dataset.extra = back == null ? ' – no reply' : ` – 0x20000444 = ${back} (read again with ↻ to retry)`;
    renderPatch();
  }

  // ---- settings byte 0x15F1 (4A, stage 5c): remembered here, sent again on every connect ----
  const SET_KEY = 'td3.plusSettings';
  const setWanted = () => { try { const o = JSON.parse(localStorage.getItem(SET_KEY)); return o && typeof o === 'object' ? settingsFrom(settingsByte(o)) : null; } catch (e) { return null; } };
  async function setWrite(v) {                   // true when 0x15F1 reads back as v
    await xfer(B.settings(v, true), `settings byte = ${v} (4A): transpose by note ${v & 1 ? 'on' : 'off'}, Program Change ${v & 2 ? 'ignored' : 'received'}`);
    return (await readByte(SETTINGS_ADDR, 'RAM settings byte')) === v;
  }
  // on connect: read the byte, then write the wanted value with bit 1 flipped and then the wanted
  // value itself – both must read back, otherwise this plus stage has no 4A (switches stay locked)
  async function setLoad() {
    st.feats.settings = false; st.setVal = null;
    if (!st.feats.ramRead) return setRender();
    const cur = await readByte(SETTINGS_ADDR, 'RAM settings byte');
    if (cur == null) return setRender();
    const want = settingsByte(setWanted() || settingsFrom(cur & 3));
    if (await setWrite(want ^ 2) && await setWrite(want)) { st.feats.settings = true; st.setVal = want; }
    else log('…', null, 'settings byte: 4A not answered (needs plus stage 5c) – switches stay locked');
    renderPatch();
  }
  async function setToggle() {
    if (!st.feats.settings) return;
    const o = { noteTr: $('tcSetNote').checked, pcOn: $('tcSetPc').checked };
    localStorage.setItem(SET_KEY, JSON.stringify(o));
    const v = settingsByte(o);
    if (await setWrite(v)) st.setVal = v;
    else { log('!', null, 'settings byte did not read back – switches show the TD-3 state', 'bad'); st.setVal = await readByte(SETTINGS_ADDR, 'RAM settings byte'); }
    setRender();
  }
  function setRender() {
    const box = document.getElementById('tcSetBox'); if (!box) return;
    box.hidden = !st.feats.ramRead;
    const on = !!st.feats.settings, s = settingsFrom(st.setVal != null ? st.setVal : settingsByte(setWanted() || { noteTr: false, pcOn: true }));
    for (const [id, v] of [['tcSetNote', s.noteTr], ['tcSetPc', s.pcOn]]) { const el = $(id); el.checked = v; el.disabled = !on; el.closest('label').style.cssText += on ? ';border:1px solid transparent' : ';border:1px dashed var(--line);border-radius:6px;padding:2px 6px'; }
    $('tcSetState').textContent = on ? 'sent again on every connect (the TD-3 forgets it at power off)' : 'locked: needs plus stage 5c (command 4A)';
  }

  // ---- key monitor (plus): held keys from RAM about every 150 ms, background, silent ----
  const km = { on: false, timer: null, last: KEYMON.map(() => ({ v: 0, t: 0 })) };
  function kmStop() {
    km.on = false; clearTimeout(km.timer);
    const cb = document.getElementById('tcKeyMon'); if (cb) cb.checked = false;
  }
  async function kmTick() {
    if (!km.on) return;
    if ($('td3cfgView').hidden || !(io && io.out()) || !st.feats.ramRead) { kmStop(); return; }
    const lines = [];
    for (let k = 0; k < KEYMON.length; k++) {
      const q = KEYMON[k];
      const r = await bgXfer(B.ramRead(q.addr, q.n), 'RAM keys', [0x41], 300);
      const d = r && decodeNibbles(r.data);
      const now = performance.now(), L = km.last[k];
      if (d && d.bytes.length === 4) {
        const v = u32le(d.bytes);
        if (v) { L.v = v; L.t = now; }
        const show = v || (now - L.t < 2000 ? L.v : 0);
        lines.push(keyMonLine(q.name, show) + (!v && show ? '  (held a moment ago)' : ''));
      } else lines.push(`${q.name}: no reply`);
    }
    if (!km.on) return;
    $('tcKeyMonOut').textContent = lines.join('\n');
    km.timer = setTimeout(kmTick, 150);
  }
  function kmToggle() {
    if ($('tcKeyMon').checked) { km.on = true; km.last.forEach(L => { L.v = 0; L.t = 0; }); kmTick(); }
    else kmStop();
  }

  // ---- RAM inspector (40 only, nothing is written) ----
  // base = the last Snapshot: a Snapshot marks what changed since the one before; Live marks what
  // differs from the last Snapshot (stays coloured while it differs)
  const insp = { mem: null, base: null, cmp: null, live: false, busy: false, timer: null };
  async function inspRead(snapshot) {
    if (insp.busy || !st.feats.ramInspect) return null;
    insp.busy = true;
    const mem = await readBlocks(0x40, inspectRequests(), 'RAM');
    insp.busy = false;
    if (!mem) { $('tcInspState').textContent = 'no reply'; return false; }
    if (snapshot || !insp.base) { insp.cmp = insp.base; insp.base = mem; } else insp.cmp = insp.base;
    insp.mem = mem;
    inspRender(); $('tcInspState').textContent = (snapshot ? 'snapshot ' : 'live ') + new Date().toTimeString().slice(0, 8);
    return true;
  }
  const inspSnap = () => inspRead(true);
  function inspRender() {
    const box = $('tcInspOut'); if (!insp.mem) { box.innerHTML = ''; return; }
    box.innerHTML = inspectRows(insp.mem, insp.cmp).map(g =>
      `<div class="muted">${ramName(g.range.from)} – ${ramName(g.range.to)}</div>` +
      g.rows.map(row => ramName(row.addr) + '  ' + row.cells.map(c => `<span${c.changed ? ' class="chg"' : ''}>${c.v == null ? '··' : hx([c.v])}</span>`).join(' ')).join('\n')
    ).join('\n');
  }
  function inspLive(on) {
    insp.live = on; clearTimeout(insp.timer);
    $('tcInspLive').classList.toggle('on', on); $('tcInspLive').textContent = on ? '● Live' : 'Live';
    const loop = async () => {             // next read 300 ms after the last one finished: never overlapping
      if (!insp.live || !st.feats.ramInspect) return inspLive(false);
      if (st.songBusy) { insp.timer = setTimeout(loop, 500); $('tcInspState').textContent = 'paused – a song runs by RAM'; return; }
      const ok = await inspRead(false);
      if (ok === false) return inspLive(false);
      if (insp.live) insp.timer = setTimeout(loop, 300);
    };
    if (on) loop();
  }
  function inspCopy() {
    if (!insp.mem) return;
    const t = inspectText($('tcInspLabel').value.trim(), insp.mem);
    if (navigator.clipboard) navigator.clipboard.writeText(t).then(() => { $('tcInspState').textContent = 'copied'; }, () => { $('tcInspState').textContent = 'copy failed'; });
  }

  // ---------- rendering ----------
  function renderVersion() {
    const v = st.ver;
    const f = st.feats || {};
    const plus = f.ramRead && f.eepromRead ? ' plus' : '';
    $('tcVer').textContent = v ? `${v.text} – ${v.kind}${plus}` : 'unknown (no reply)';
    $('tcVer').className = 'pill' + (v ? ' good' : ' bad');
    const fw = document.getElementById('fwState');            // the same in the header, next to MIDI
    if (fw) { fw.hidden = false; fw.textContent = v ? (v.kind === 'unknown' ? v.text : v.kind) + plus : 'TD-3: no reply'; fw.className = 'pill' + (v ? ' good' : ' bad');
      fw.title = v ? `Firmware ${v.text} – ${v.kind}${plus}` : 'The TD-3 did not answer the version request'; }
    // no reply at all: the connection, not the firmware – say what to check
    const out = io && io.out(), inp = io && io.in && io.in();
    $('tcConnHint').hidden = !!v;
    $('tcConnHint').textContent = v ? '' : !out
      ? 'Nothing was sent: no MIDI output. This browser has no MIDI access (see the pill at the top) or no Out is chosen under MIDI at the top of this tab. Open the page in Chrome or Edge, allow MIDI + SysEx, pick the TD-3 as In and Out.'
      : `No reply from the TD-3 (Out: ${out ? out.name : 'none'} · In: ${inp ? inp.name : 'none'}). ` +
      'Check In and Out under MIDI at the top of this tab (both the TD-3), and close everything else that uses the TD-3 (SynthTribe, the rv0 flasher page, Ableton/the plugin, another tab with this app) – on Windows only one program can have it. Then press ↻ Read from TD-3. ' +
      'If the TD-3 is still in update mode after flashing, it does not answer either.';
  }
  function renderGlobals() {
    const g = st.globals;
    for (const s of SETTINGS) { const el = $('tcS_' + s.key); if (el && g) el.value = g[s.key]; }
    if (g) mtRender(g.mtrig);
    btnRender();
    $('tcGState').textContent = g ? 'read ' + new Date().toTimeString().slice(0, 8) : '';
  }
  function renderPatch() {
    const box = $('tcPatchList'); box.innerHTML = '';
    for (const f of PATCH_FEATURES) {
      const on = !!st.feats[f.key];
      const li = document.createElement('div');
      li.innerHTML = `<span class="pill ${on ? 'good' : ''}">${on ? 'available' : 'locked'}</span> ${esc(f.name)}` + (f.todo ? ` <span class="warn">${esc(f.todo)}</span>` : '');
      box.appendChild(li);
    }
    const any = st.feats.ramRead || st.feats.eepromRead;
    $('tcPatchTools').hidden = !any;
    $('tcPatchNote').textContent = any ? 'Patched firmware detected (the read commands answered a 1-byte probe).' :
      st.probed ? 'Not detected: the 1-byte read probe got no matching reply.' :
      'Not probed: the read probe is sent only when 08 00 reports n0nx0xed 30.3.x (stock 1.3.7 never gets unknown commands).';
    for (const el of document.querySelectorAll('.tcRam')) el.disabled = !st.feats.ramRead;
    for (const el of document.querySelectorAll('.tcEep')) el.disabled = !st.feats.eepromRead;
    $('tcPlus').hidden = !st.feats.trackWrite;
    $('tcTrkLoad').disabled = !st.feats.trackWrite;
    if (!st.feats.trackWrite) { st.trk = null; }
    const ui = plusUi(st.feats, st.no48);
    const trW = document.getElementById('edTrWrap');
    if (trW) { trW.hidden = !ui.trShown; $('edTr').disabled = !ui.trEnabled; trW.title = ui.trMsg || 'Plus firmware: transposes the playing pattern at once (48, 0 to +12 semitones), like the transpose key'; }
    if (ui.trMsg) $('tcTrState').textContent = ui.trMsg + ($('tcTrState').dataset.extra || '');
    $('tcIwHint').hidden = !ui.iwShown;
    if (io && io.setPlus) io.setPlus({ instantWrite: ui.iwShown, ramSong: !!st.feats.ramRead });   // the editor shows its "at once" switch
    $('tcInsp').hidden = !st.feats.ramInspect; if (!st.feats.ramInspect && insp.live) inspLive(false);
    trkRender();
    setRender();
  }

  const CSS = `
  #td3cfgView h2 { margin-top: 4px; }
  #td3cfgView [hidden] { display: none !important; }   /* .row (display:flex) must not override hidden */
  #tcCalBox > summary { cursor: pointer; list-style: none; }
  #tcCalBox > summary::-webkit-details-marker { display: none; }
  #tcCalBox > summary h2 { display: inline-flex; align-items: center; gap: 8px; margin: 0; }
  #tcCalBox > summary h2::before { content: '▶'; font-size: 11px; transition: transform .15s; }
  #tcCalBox[open] > summary h2::before { transform: rotate(90deg); }
  #tcCalBox[open] > summary { margin-bottom: 8px; }
  #td3cfgView .tcGrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 8px 16px; }
  #td3cfgView .tcGrid label { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
  /* compact like a plugin panel: control right next to its name, columns only as wide as needed */
  /* three boxes like the sections of a plugin panel */
  #td3cfgView .tcBoxes { display: flex; flex-wrap: wrap; gap: 10px; }
  #td3cfgView .tcBox { background: var(--panel2); border: 1px solid var(--line); border-radius: 8px; padding: 8px 14px 12px; }
  #td3cfgView .tcBox select, #td3cfgView .tcBox button:not(.on) { background: var(--panel); }
  #td3cfgView .tcBox h3 { margin: 0 0 8px; font-size: 12px; font-weight: 600; letter-spacing: 1px; text-transform: uppercase; color: var(--note); }
  #td3cfgView .tcGlob { display: flex; flex-wrap: wrap; gap: 10px 32px; }   /* wraps on narrow screens instead of running out of the box */
  #td3cfgView .tcGlob label { justify-content: flex-start; gap: 10px; }
  #td3cfgView .tcName { line-height: 1.2; }
  #td3cfgView .tcGlob label.tcBtnL { justify-content: flex-start; }      /* buttons right after the name */
  #td3cfgView .tcGlob .tcName { min-width: 6.5em; }
  #td3cfgView .tcGlob select { width: 8.5em; }   /* same width everywhere (MIDI In has a long option) */
  #td3cfgView .tcSec { border-top: 1px solid var(--line); margin-top: 14px; padding-top: 10px; }
  #td3cfgView .danger { border-color: var(--bad); color: var(--bad); }
  #td3cfgView .big { font-size: 18px; padding: 6px 18px; }
  #tcLog { font: 12px/1.45 Consolas, monospace; color: var(--dim); max-height: 260px; overflow: auto; margin-top: 6px; white-space: pre-wrap; background: #151a23; border-radius: 6px; padding: 6px 8px; }
  #tcLog b { color: var(--text); font-weight: 500; } #tcLog i { font-style: normal; }
  #tcLog .ok b { color: var(--good); } #tcLog .bad i { color: var(--bad); } #tcLog .wr i { color: var(--slide); }
  #tcLog .t { opacity: .85; }
  #tcTrkBars { display: grid; grid-template-columns: repeat(auto-fill, minmax(128px, 1fr)); gap: 4px; margin-top: 6px; max-height: 320px; overflow: auto; }
  .tcBar { display: flex; gap: 3px; align-items: center; font-size: 12px; }
  .tcBar span { width: 26px; text-align: right; color: var(--dim); }
  .tcBar.ch select { border-color: var(--slide); }
  #tcInspOut { font: 12px/1.4 Consolas, monospace; white-space: pre; overflow: auto; color: var(--text); }
  #tcInspOut .chg { color: #0b0e13; background: var(--slide); border-radius: 2px; }
  #tcPOut { font: 12px/1.4 Consolas, monospace; white-space: pre; overflow: auto; max-height: 260px; color: var(--text); }
  `;
  // global settings in three rows: MIDI · trigger / clock · the rest; every name on two lines
  const GLOB_GROUPS = [
    { name: 'MIDI', keys: ['out', 'in', 'transpose', 'bend'] },
    { name: 'Trigger · clock', keys: ['mtrig', 'pol', 'rate', 'clock'] },
    { name: 'Playing', keys: ['prio', 'accent'] },
  ];
  const BTN_KEYS = ['pol', 'prio'];
  function btnRender() {
    for (const k of BTN_KEYS) for (const b of document.querySelectorAll(`.tcBtns[data-k="${k}"] button`))
      b.classList.toggle('on', !!st.globals && Number(b.dataset.v) === st.globals[k]);
  }
  function twoLines(name) { const i = name.lastIndexOf(' '); return `<span class="tcName">${esc(name.slice(0, i))}<br>${esc(name.slice(i + 1))}</span>`; }
  function html() {
    const opt = (s) => { let h = ''; for (let v = s.lo; v <= s.hi; v++) h += `<option value="${v}">${esc(label(s, v))}</option>`; return h; };
    return `
    <div class="row"><button id="tcReadAll" title="Version, settings and poly chain state (08 00, 75, 02, 7E)">↻ Read from TD-3</button>
      <span class="muted">Every message sent and received is in the log at the bottom.</span>
      <span style="margin-left:12px">Firmware</span> <span id="tcVer" class="pill">–</span>
    </div>
    <p id="tcConnHint" class="warn" hidden></p>

    <div class="tcSec"><h2>Global settings <span id="tcGState" class="muted" style="text-transform:none;letter-spacing:0"></span></h2>
      <div class="tcBoxes">${GLOB_GROUPS.map(gr => `<div class="tcBox"><h3>${esc(gr.name)}</h3><div class="tcGrid tcGlob">${gr.keys.map(k => SETTINGS.find(x => x.key === k)).map(s => s.key === 'mtrig'
        // one byte on the TD-3 (0 off, 1 on + slide, 2 on + legato), shown as SynthTribe does: switch + mode
        ? `<label class="tcBtnL">${twoLines(s.name)} <span class="row" style="gap:4px;flex-wrap:nowrap;white-space:nowrap"><button id="tcMtOn" title="Multiple trigger on / off">Off</button>
             <span id="tcMtMode" class="row" style="gap:0;flex-wrap:nowrap"><button data-m="1" title="On: notes are slid (14 01 00)">Slide</button><button data-m="2" title="On: notes are legato (14 02 00)">Legato</button></span></span>
             <select id="tcS_mtrig" hidden>${opt(s)}</select></label>`
        : BTN_KEYS.includes(s.key)
        // few values: buttons (the hidden menu keeps the value and sends the change)
        ? `<label class="tcBtnL">${twoLines(s.name)} <span class="row tcBtns" data-k="${s.key}" style="gap:0;flex-wrap:nowrap">${s.names.map((n, v) => `<button data-v="${v}">${esc(n)}</button>`).join('')}</span>
             <select id="tcS_${s.key}" hidden>${opt(s)}</select></label>`
        : `<label>${twoLines(s.name)} <select id="tcS_${s.key}" class="tcSet">${opt(s)}</select></label>`).join('')}</div></div>`).join('')}
      <div class="tcBox"><h3>Poly chain <span id="tcPolyState" class="pill" style="text-transform:none;letter-spacing:0">–</span></h3>
        <div class="tcGrid tcGlob">
          <label>${twoLines('Voice mode')} <select id="tcPolyMode"><option value="1">Poly</option><option value="3">Mono</option><option value="4">Unison</option></select></label>
          <label>${twoLines('Total devices')} <select id="tcPolyDev">${Array.from({ length: 15 }, (_, i) => `<option value="${i + 1}"${i === 1 ? ' selected' : ''}>${i + 1}</option>`).join('')}</select></label>
          <label class="tcMono" title="Mono only. Whether the number is 0- or 1-based is still open (NOTES.md); the TD-3 only limits it to Total devices.">${twoLines('Voice no.')} <select id="tcPolyNr"></select></label>
          <label class="tcMono" title="Mono only"><span class="tcName">Priority</span> <select id="tcPolyPrio"><option value="0">Low</option><option value="1">High</option><option value="2" selected>Last</option></select></label>
          <span class="row" style="gap:6px"><button id="tcPolyOn">Enable</button> <button id="tcPolyOff">Disable</button></span>
        </div>
      </div></div>
    </div>

    <details class="tcSec" id="tcCalBox"><summary><h2>CV calibration <span id="tcCalState" class="pill">off</span></h2></summary>
      <div class="row"><button id="tcCalStart">▶ Start</button> <button id="tcCalExit" class="tcCalOn">■ Exit</button>
        <span class="muted">Measure the CV OUT with a meter. Start loads the stored table; Save writes all 5 points.</span></div>
      <div class="row" style="margin-top:8px" id="tcCalPts"><span>Point</span>${[0, 1, 2, 3, 4].map(p => `<button data-p="${p}">${p + 1} V</button>`).join('')}
        <span class="muted">switches straight away (0D … 00 = output only), no restart</span></div>
      <div class="row" style="margin-top:8px" id="tcCalSteps"><span>Step</span>
        <button data-s="1" title="≈ 0.3 mV">Fine 1</button><button data-s="35" title="≈ 11 mV (SynthTribe Coarse)">Coarse 35</button>
        <button data-s="150" title="≈ 50 mV">150</button><button data-s="600" title="≈ 0.2 V">600</button>
        <label>custom <input id="tcCalStep" type="number" min="1" max="4000" value="35" style="width:80px"></label>
        <span class="muted">≈ 3060 steps per volt</span></div>
      <div class="row" style="margin-top:8px">
        <button id="tcCalDown" class="tcCalOn big" title="direction 02: PWM value down">▼ value down</button>
        <button id="tcCalUp" class="tcCalOn big" title="direction 01: PWM value up">▲ value up</button>
        <span class="muted">01 = PWM value up (= higher voltage, according to the firmware; check with the meter)</span></div>
      <div class="muted" style="margin-top:6px">Moved since Start: <span id="tcCalOffs"></span></div>
      <div class="row" style="margin-top:8px">
        <button id="tcCalSave" class="tcCalOn">💾 Save</button>
        <button id="tcCalDef" class="tcCalOn danger" title="Loads the factory table – saving afterwards overwrites your calibration">⚠ Factory default…</button>
      </div>
      <p class="muted">Save = 0D 40 00 00 00 00 00 (all 5 points to the EEPROM). Factory default = 0D 20 00 00 00 00 00: loads the factory table into the working memory only; it is stored only if you press Save afterwards.</p>
    </details>

    <div class="tcSec"><h2>Patched firmware</h2>
      <div class="tcBox"><h3>Features</h3>
        <p class="muted" id="tcPatchNote" style="margin:0 0 6px"></p>
        <div id="tcPatchList"></div>
      </div>
      <div id="tcSetBox" class="tcBox" hidden style="margin-top:8px"><h3>Live input</h3>
        <label title="While the sequencer runs, a note on the TD-3's MIDI channel sets transpose = note mod 12 (C = 0 … B = +11); the note itself is not played"><input id="tcSetNote" type="checkbox"> Transpose by note (while running)</label>
        <label title="Program Change 0–63 on the TD-3's channel selects group, A/B and pattern (only while stopped)" style="margin-left:18px"><input id="tcSetPc" type="checkbox"> Receive Program Change</label>
        <span id="tcSetState" class="muted" style="margin-left:18px"></span>
      </div>
      <div id="tcPatchTools" hidden style="margin-top:8px">
        <div class="row"><label>Address (hex) <input id="tcPAddr" value="03F4" style="width:70px"></label>
          <label>Bytes <input id="tcPN" type="number" min="1" max="32" value="16" style="width:56px"></label>
          <button id="tcPRam" class="tcRam">Read RAM</button> <button id="tcPEep" class="tcEep">Read EEPROM</button>
          <button id="tcPLive" class="tcRam" title="5 reads of the sequencer state">Running pattern</button>
          <label>Track <select id="tcPTrack">${[0, 1, 2, 3, 4, 5, 6].map(t => `<option value="${t}">${t + 1}</option>`).join('')}</select></label>
          <button id="tcPTrk" class="tcEep">Read track</button></div>
        <div id="tcPOut" style="margin-top:6px"></div>
        <div class="row" style="margin-top:8px"><label title="Reads 0x1A78 and 0x1CAC (4 bytes each) about every 150 ms while on: the keys held on the TD-3 right now. A short press stays visible for 2 s."><input id="tcKeyMon" type="checkbox"> Key monitor</label></div>
        <div id="tcKeyMonOut" style="font: 13px/1.5 Consolas, monospace; white-space: pre; color: var(--text)"></div>
      </div>
      <div id="tcPlus" hidden style="margin-top:10px">
        <div class="row"><button id="tcTrkLoad" title="Reads which track is selected on the TD-3 (RAM) and that track (EEPROM)">Edit current track</button>
          <span id="tcTrkState" class="muted"></span></div>
        <div id="tcTrkHead" hidden class="row" style="margin-top:6px">Track <b id="tcTrkNo"></b>
          <label>Length <input id="tcTrkLen" type="number" min="1" max="250" style="width:64px"></label>
          <button id="tcTrkWrite">Write</button>
          <span class="muted">Only changed bars are sent (44, ~25 ms apart), then read back with 42. Writes always go to the track selected on the TD-3.</span></div>
        <div id="tcTrkBars"></div>
      </div>
      <span id="tcTrState" hidden></span>
      <p id="tcIwHint" hidden class="muted">Write at once (78 plays at once on stage 2): the switch “at once” next to Auto-write in the editor.</p>
      <div id="tcInsp" hidden style="margin-top:12px">
        <h2>RAM inspector</h2>
        <div class="row"><button id="tcInspSnap" title="Reads the areas once (40, max. 32 bytes per request)">Snapshot</button>
          <button id="tcInspLive" title="Reads again about every 300 ms">Live</button>
          <input id="tcInspLabel" placeholder="label, e.g. group 2, B, slot 5, stopped" style="flex:1;min-width:220px">
          <button id="tcInspCopy" title="Label line + address and hex of all areas">Copy as text</button>
          <span id="tcInspState" class="muted"></span></div>
        <p class="muted">Read only. Coloured: Snapshot = changed since the previous snapshot; Live = differs from the last snapshot.</p>
        <div id="tcInspOut"></div>
        <div class="row" style="margin-top:10px"><button id="tcStackDump" title="Reads RAM 0x20001620–0x20001A1F (1 KB, 32 reads, read only) and keeps the last two dumps">Stack dump</button>
          <button id="tcStackCopy" title="Label line + both dumps (address and hex, 16 bytes per line)">Copy as text</button>
          <span id="tcStackState" class="muted"></span></div>
        <p class="muted">Dump 1 directly after switching on, then use everything for a few minutes (play, chains, live edit, track, randomize, read config), then dump 2.</p>
        <div id="tcStackDiff" class="muted"></div>
      </div>
    </div>

    <div class="tcSec"><h2>MIDI log <button id="tcLogCopy">Copy</button> <button id="tcLogClear">Clear</button></h2>
      <div id="tcLog"></div>
    </div>`;
  }
  // multiple trigger: switch + Slide / Legato. Off is value 0, so the mode is remembered here
  // (the TD-3 does not keep it while off); default Slide.
  let mtMode = 1;
  function mtRender(v) {
    if (v === 1 || v === 2) mtMode = v;
    const on = v === 1 || v === 2;
    $('tcMtOn').textContent = on ? 'On' : 'Off'; $('tcMtOn').classList.toggle('on', on);
    for (const b of document.querySelectorAll('#tcMtMode button')) { b.classList.toggle('on', Number(b.dataset.m) === mtMode); b.style.opacity = on ? 1 : 0.75; }
  }
  function mtSet(v) { const s = SETTINGS.find(x => x.key === 'mtrig'); mtRender(v); setSetting(s, v); }
  function mtInit() {
    $('tcMtOn').onclick = () => mtSet(st.globals && st.globals.mtrig ? 0 : mtMode);
    for (const b of document.querySelectorAll('#tcMtMode button')) b.onclick = () => {
      mtMode = Number(b.dataset.m);
      if (st.globals && st.globals.mtrig) mtSet(mtMode); else mtRender(0);   // off: only choose the mode, nothing sent
    };
    mtRender(0);
  }
  function fillNr() {
    const n = Number($('tcPolyDev').value), sel = $('tcPolyNr'), keep = sel.value;
    sel.innerHTML = ''; for (let i = 0; i <= n; i++) sel.innerHTML += `<option value="${i}">${i}</option>`;
    sel.value = keep && Number(keep) <= n ? keep : '1';
    const mono = $('tcPolyMode').value === '3';
    for (const el of document.querySelectorAll('.tcMono')) for (const f of el.querySelectorAll('select')) f.style.borderStyle = mono ? '' : 'dashed';
    $('tcPolyNr').disabled = $('tcPolyPrio').disabled = !mono;
  }

  function init(opts) {
    io = opts;
    const style = document.createElement('style'); style.textContent = CSS; document.head.appendChild(style);
    const view = $('td3cfgView'); view.innerHTML = html();
    $('tcReadAll').onclick = readAll;
    for (const s of SETTINGS) $('tcS_' + s.key).onchange = e => setSetting(s, Number(e.target.value));
    for (const box of document.querySelectorAll('.tcBtns')) {
      const s = SETTINGS.find(x => x.key === box.dataset.k);
      for (const b of box.querySelectorAll('button')) b.onclick = e => { e.preventDefault(); setSetting(s, Number(b.dataset.v)); };
    }
    mtInit();
    $('tcPolyDev').onchange = fillNr; $('tcPolyMode').onchange = fillNr; fillNr();
    $('tcPolyOn').onclick = polyEnable; $('tcPolyOff').onclick = polyDisable;
    $('tcCalStart').onclick = calStart; $('tcCalExit').onclick = calExit;
    for (const b of document.querySelectorAll('#tcCalPts button')) b.onclick = () => calPoint(Number(b.dataset.p));
    for (const b of document.querySelectorAll('#tcCalSteps button')) b.onclick = () => { st.cal.step = Number(b.dataset.s); calRender(); };
    $('tcCalStep').onchange = e => { st.cal.step = clamp(Number(e.target.value) || 1, 1, 4000); calRender(); };
    $('tcCalUp').onclick = () => calMove(CAL_UP); $('tcCalDown').onclick = () => calMove(CAL_DOWN);
    $('tcCalSave').onclick = calSave; $('tcCalDef').onclick = calDefault;
    $('tcKeyMon').onchange = kmToggle;
    $('tcSetNote').onchange = setToggle; $('tcSetPc').onchange = setToggle;
    $('tcPRam').onclick = () => patchRead('ram'); $('tcPEep').onclick = () => patchRead('eep');
    $('tcPLive').onclick = patchLive; $('tcPTrk').onclick = patchTrack;

    $('tcStackDump').onclick = stackDump; $('tcStackCopy').onclick = stackCopy; stackShow();
    $('tcInspSnap').onclick = inspSnap; $('tcInspLive').onclick = () => inspLive(!insp.live); $('tcInspCopy').onclick = inspCopy;
 $('tcTrkLoad').onclick = trkLoad; $('tcTrkWrite').onclick = trkWrite;
    $('tcTrkLen').onchange = e => { if (!st.trk) return; st.trk.edit[0xFA] = clamp(Number(e.target.value) || 1, 1, 250) - 1; trkRender(); };
    $('tcLogClear').onclick = () => { $('tcLog').innerHTML = ''; };
    $('tcLogCopy').onclick = () => navigator.clipboard && navigator.clipboard.writeText($('tcLog').innerText);
    calRender(); renderPatch();
  }
  // first time the tab is shown: read like SynthTribe does on connect (harmless queries only)
  function shown() { if (!st.read && io && io.out()) readAll(); }
  // MIDI ports bound or changed (also replugged): forget the old state and detect again – the
  // editor needs the plus detection without anyone opening this tab (fast follow, Take from RAM)
  let portTimer = null;
  function portsChanged() {
    clearTimeout(portTimer);
    if (st.held) return;                          // flashing: the ports come and go, detect again afterwards
    st.read = false; st.feats = {}; st.ver = null;
    kmStop();
    if (document.getElementById('tcPatchList')) renderPatch();
    // right after a reload the TD-3's port may still be closing from the old page: no reply yet.
    // Try again a few times, otherwise plus is not seen and the old switches (Take / Auto) show.
    let tries = 0;
    const go = async () => {
      if (!(io && io.out() && (!io.in || io.in()))) return;
      await readAll();
      if ((!st.ver || (mayProbe(st.ver) && !st.feats.ramRead)) && ++tries < 4) { log('…', null, st.ver ? 'plus probe got no answer – trying again' : 'no reply from the TD-3 yet – asking again'); portTimer = setTimeout(go, 1500); }
    };
    portTimer = setTimeout(go, 400);
  }

  // for the editor (plus only): which slot plays right now, read from RAM; null = not available
  // fast follow (editor, plus only): one 2-byte read of 0x0404, silent. Returns the loaded pattern
  // index 0..63 (= group*16 + AB*8 + slot), 'reload' for 0xFFFF, or null (no reply / not plus).
  async function readLoaded() {
    if (!st.feats.ramRead) return null;
    const r = await bgXfer(B.ramRead(0x0404, 2), 'RAM loaded pattern', [0x41], 300);
    const d = r && decodeNibbles(r.data);
    return d && d.addr === 0x0404 && d.bytes.length === 2 ? decodeLoaded(d.bytes) : null;
  }
  // what the sequencer plays (fast follow, silent): 0x03F8 × 16 (group u32 at 0x3F8, loaded pattern
  // u16 at 0x404) and 0x0BE4 × 32 (current / first / last slot, A/B, chosen-next flag + slot + first);
  // with full = true also 0x0C04 × 8 (chosen-next last + A/B). Returns { idx, loaded, g, chain } or null.
  async function readPlaying(full) {
    if (!st.feats.ramRead) return null;
    const mem = {};
    // the step first: if the pattern changes in between, the slot is the newer one and the pair
    // looks far ahead (rejected until confirmed) instead of a whole pattern behind
    const reqs = [{ addr: 0x0420, n: 12 }, { addr: 0x03F8, n: 16 }, { addr: 0x0BE4, n: 32 }].concat(full ? [{ addr: 0x0C04, n: 8 }] : []);
    let stepT = null;
    for (const q of reqs) {
      const t0 = performance.now();
      const r = await bgXfer(B.ramRead(q.addr, q.n), 'RAM playing', [0x41], 300);
      if (q.addr === 0x0420) stepT = (t0 + performance.now()) / 2;   // when the step was read: about halfway
      const d = r && decodeNibbles(r.data);
      if (!d || d.addr !== q.addr) return null;
      d.bytes.forEach((v, k) => { mem[q.addr + k] = v; });
    }
    const pl = decodePlaying(mem);
    if (pl && pl.pos) pl.pos.t = stepT;
    return pl;
  }
  // song position (silent, one request)
  async function readSongPos() {
    if (!st.feats.ramRead) return null;
    const t0 = performance.now();
    const r = await bgXfer(B.ramRead(SONG_POS_READ.addr, SONG_POS_READ.n), 'RAM song position', [0x41], 200);
    const d = r && decodeNibbles(r.data);
    const pos = d && d.addr === SONG_POS_READ.addr ? decodeSongPos(d.bytes) : null;
    if (pos) pos.t = (t0 + performance.now()) / 2;   // when the step was read: about halfway
    return pos;
  }
  // the chain block (active + chosen next), silent: two reads (32 + 8 bytes)
  async function readChain() {
    if (!st.feats.ramRead) return null;
    const mem = {};
    for (const q of splitReads([CHAIN_READ])) {
      const r = await bgXfer(B.ramRead(q.addr, q.n), 'RAM chain', [0x41], 300);
      const d = r && decodeNibbles(r.data);
      if (!d || d.addr !== q.addr) return null;
      d.bytes.forEach((v, k) => { mem[q.addr + k] = v; });
    }
    return decodeChain(mem);
  }
  async function runningSlot() {
    if (!st.feats.ramRead) return null;
    const m = await readBlocks(0x40, RUN_READS, 'RAM running slot');
    return m ? decodeRunningSlot(m) : null;
  }
  // Firmware tab: hold = send nothing (background reads, key monitor); release = detect again
  function hold(on) {
    st.held = !!on;
    if (on) { kmStop(); clearTimeout(portTimer); } else portsChanged();
  }
  Object.assign(root.TD3CFG, { hold, init, onSysex, shown, portsChanged, state: st, randomize, trSet, request, runningSlot, readLoaded, readChain, readPlaying, readSongPos, log, readTrackBytes, readCurTrack, writeTrack });
})(typeof window !== 'undefined' ? window : this);
