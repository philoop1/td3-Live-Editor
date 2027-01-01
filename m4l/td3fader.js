// What the fader Change on the device "TD-3 Sequencer" looks like ([v8ui], build_seq.py): a tile that fills up, as in the editor.
// It only draws and lets the mouse through; the [live.slider] under it is the real one (mouse, automation, MIDI and key mapping).
mgraphics.init();
mgraphics.relative_coords = 0;
mgraphics.autofill = 0;
inlets = 1; outlets = 0;
let v = 2;
function msg_int(x) { msg_float(x); }
function msg_float(x) { x = Math.round(x); if (x !== v) { v = x; mgraphics.redraw(); } }
function set(x) { msg_float(x); }
function paint() {
  const g = mgraphics, [W, H] = g.size, pad = 7, x = pad + (W - 2 * pad) * v / 16;      // pad: where the slider under it begins and ends
  g.set_source_rgb(.055, .133, .173); g.rectangle_rounded(0, 0, W, H, 6, 6); g.fill();
  g.set_source_rgba(.984, .329, .239, .42); g.rectangle_rounded(1, 1, Math.max(6, x - 1), H - 2, 5, 5); g.fill();
  g.set_source_rgb(.984, .329, .239); g.rectangle_rounded(x - 1.5, 2, 3, H - 4, 1.5, 1.5); g.fill();
  g.set_source_rgba(.353, .518, .573, .9); g.set_line_width(1); g.rectangle_rounded(.5, .5, W - 1, H - 1, 6, 6); g.stroke();
  g.select_font_face('Ableton Sans Medium'); g.set_font_size(12); g.set_source_rgb(.918, .949, .953);
  const t = v + (v === 1 ? ' step' : ' steps'), y = H / 2 + 4;
  g.move_to(10, y); g.show_text('Change');
  g.move_to(W - 10 - g.text_measure(t)[0], y); g.show_text(t);
}
