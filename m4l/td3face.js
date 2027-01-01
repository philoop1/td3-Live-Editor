// The screen on the device "TD-3 Sequencer" ([v8ui], build_seq.py): the pattern small, with the play head. A click opens the editor.
// Colours after "APC Minimal" of audio-plugin-coder (MIT, github.com/Noizefield/audio-plugin-coder): one job each.
mgraphics.init();
mgraphics.relative_coords = 0;
mgraphics.autofill = 0;
inlets = 1; outlets = 1;
const C = { well: [0.055, 0.133, 0.173], off: [0.071, 0.161, 0.208], beat: [0.19, 0.35, 0.42], part: [0.62, 0.74, 0.78], rim: [0.353, 0.518, 0.573],
  note: [0.357, 0.78, 0.824], accent: [0.757, 0.549, 1], head: [0.984, 0.329, 0.239] };
let steps = [], part = 16, pos = -1;
function pattern(s) {                                      // pack() in td3seq.js
  const [h, ...q] = String(s).slice(1).split('|'), L = parseInt(h, 10), m = h.match(/m([\d,]+)/), mute = m ? m[1].split(',').map(Number) : [];
  const p = h.match(/p(\d+)/); part = p ? Number(p[1]) : /t/.test(h) ? 12 : 16;
  let off = false;
  steps = q.slice(0, L).map((x, i) => {
    if (x[0] !== 't') off = mute.includes(i);
    return { mode: x[0], note: /\d/.test(x) ? parseInt(x.slice(1), 10) : null, accent: /a/.test(x), slide: /s/.test(x), off };
  });
  mgraphics.redraw();
}
function at(n) { pos = n; mgraphics.redraw(); }
function paint() {
  const g = mgraphics, [W, H] = g.size, L = Math.max(1, steps.length), x0 = 5, w = (W - 10) / L;
  const box = (x, y, a, b, r) => { if (r) g.rectangle_rounded(x, y, a, b, r, r); else g.rectangle(x, y, a, b); g.fill(); };
  g.set_source_rgb(...C.well); box(0, 0, W, H, 6);
  for (let i = 0; i < L; i++) if (Math.floor(i / part) % 2) { g.set_source_rgb(...C.off); box(x0 + i * w, 1, w, H - 2); }
  if (pos >= 0 && pos < L) { g.set_source_rgba(...C.head, .3); box(x0 + pos * w, 1, Math.max(2, w), H - 2); }
  for (let i = 0; i <= L; i++) {
    const edge = i % part === 0;
    if (!edge && i % part % 4) continue;
    g.set_source_rgba(...(edge && i && i < L ? C.part : C.beat), edge ? .8 : .7); box(x0 + i * w - .5, 4, 1, H - 8);
  }
  const ns = steps.filter(s => s.mode !== 'r' && s.note != null).map(s => s.note);
  if (ns.length) {
    let lo = Math.min(...ns), hi = Math.max(...ns); const more = Math.max(0, 12 - (hi - lo)) / 2; lo -= more; hi += more;
    const y = n => H - 10 - (n - lo) / (hi - lo) * (H - 20);
    for (let i = 0; i < L; i++) {
      const s = steps[i], n = steps[(i + 1) % L];
      if (s.mode === 'r' || s.note == null) continue;
      const on = s.slide || n.mode === 't' && i + 1 < L, c = s.accent ? C.accent : C.note;
      g.set_source_rgba(...c, s.off ? .35 : 1);
      box(x0 + i * w + (s.mode === 't' ? 0 : .5), y(s.note) - 2, Math.max(1.5, w * (on ? 1 : .68) - .5), 4);
      if (s.slide && n.mode === 'n' && i + 1 < L) box(x0 + (i + 1) * w - 1, Math.min(y(s.note), y(n.note)) - 2, 2, Math.abs(y(s.note) - y(n.note)) + 4);
    }
  }
  g.set_source_rgba(...C.rim, .9); g.set_line_width(1); g.rectangle_rounded(.5, .5, W - 1, H - 1, 6, 6); g.stroke();
}
function onclick() { outlet(0, 'bang'); }
function onresize() { mgraphics.redraw(); }
