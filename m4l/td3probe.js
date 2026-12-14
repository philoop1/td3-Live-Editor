// TD-3 Probe – Max for Live feasibility test (Max js, ES5).
// Talks to the TD-3 straight through its MIDI port with the imp.midi externals
// (imp.midiout / imp.sysexin, by David Butler / The Impersonal Stereo), past Live:
// on Windows the TD-3 port must be switched off in Live's MIDI preferences.
// Asks for one pattern by SysEx and shows the reply.
autowatch = 1;
inlets = 1;
outlets = 3;   // 0: -> imp.midiout (port name, raw bytes) · 1: -> imp.sysexin (port name) · 2: status text

var group = 0, pattern = 0;
var outPort = '', inPort = '', outOk = -1, inOk = -1;
var buf = null, pending = null, t0 = 0, got = 0, last = '';
var NOTE = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
var timer = new Task(function () {
  if (pending) { last = 'NO REPLY after 1.5 s for ' + name(pending[0], pending[1]); pending = null; show(); }
}, this);
// after loading: try the port called "TD-3" (the menus can pick another one)
var autoPort = new Task(function () { useOut('TD-3'); useIn('TD-3'); }, this);

function loadbang() { last = 'ready'; show(); autoPort.schedule(400); }

function name(g, p) { return ['I', 'II', 'III', 'IV'][g] + '/' + ((p % 8) + 1) + (p < 8 ? 'A' : 'B'); }
function okText(v) { return v === 1 ? 'open' : v === 0 ? 'NOT open (in use by Live? switch it off in Live\'s MIDI prefs)' : '…'; }
function show() {
  outlet(2, 'out: ' + (outPort || '–') + ' ' + okText(outOk) + '  ·  in: ' + (inPort || '–') + ' ' + okText(inOk) + '\n' + last);
}
function useOut(n) { outPort = n; outOk = -1; outlet(0, n); show(); }
function useIn(n) { inPort = n; inOk = -1; outlet(1, n); show(); }

// messages from the patch
function anything() {
  var a = arrayfromargs(arguments), v = a.join(' ');
  if (messagename === 'group') group = Math.max(0, Math.min(3, a[0] | 0));
  else if (messagename === 'pattern') pattern = Math.max(0, Math.min(15, a[0] | 0));
  else if (messagename === 'outport') useOut(v);
  else if (messagename === 'inport') useIn(v);
  else if (messagename === 'outok') { outOk = a[0] | 0; show(); }
  else if (messagename === 'inok') { inOk = a[0] | 0; show(); }
}

function send() {
  pending = [group, pattern]; t0 = new Date().getTime();
  timer.cancel(); timer.schedule(1500);
  last = 'asking ' + name(group, pattern) + ' …'; show();
  var m = [240, 0, 32, 50, 0, 1, 10, 119, group, pattern, 247];
  for (var i = 0; i < m.length; i++) outlet(0, m[i]);
}

// bytes from imp.sysexin
function msg_int(b) {
  if (b === 240) { buf = [240]; return; }
  if (!buf) return;
  buf.push(b);
  if (b === 247) { var d = buf; buf = null; reply(d); }
  else if (buf.length > 4096) buf = null;
}

function nib2(d, i) { return ((d[i] & 15) << 4) | (d[i + 1] & 15); }
function bits16(d, i) { var n = [d[i] & 15, d[i + 1] & 15, d[i + 2] & 15, d[i + 3] & 15]; return ((n[2] << 4 | n[3]) << 8) | (n[0] << 4 | n[1]); }
function hex(d) { var s = []; for (var i = 0; i < d.length; i++) s.push((d[i] < 16 ? '0' : '') + d[i].toString(16)); return s.join(' '); }

function reply(d) {
  got++;
  var ms = pending ? (new Date().getTime() - t0) : -1;
  post('td3probe reply #' + got + ' (' + d.length + ' bytes): ' + hex(d) + '\n');
  var isTd3 = d.length > 10 && d[1] === 0 && d[2] === 32 && d[3] === 50 && d[6] === 10;
  if (!isTd3) { last = 'SysEx in (' + d.length + ' bytes), not from a TD-3: ' + hex(d.slice(0, 12)); show(); return; }
  if (d[7] !== 120 || d.length < 122) { last = 'TD-3 SysEx cmd ' + d[7] + ', ' + d.length + ' bytes: ' + hex(d.slice(0, 12)); show(); return; }
  pending = null; timer.cancel();
  var o = 12, L = nib2(d, o + 98) || 16, trip = nib2(d, o + 96), tie = bits16(d, o + 102), rest = bits16(d, o + 106);
  var out = [], k = 0;
  for (var i = 0; i < Math.min(16, L); i++) {
    if ((rest >> i) & 1) { out.push('.'); continue; }
    if (i > 0 && !((tie >> i) & 1)) { out.push('-'); continue; }
    var n = (nib2(d, o + k * 2) & 127) + 12; k++;
    out.push(NOTE[n % 12] + (Math.floor(n / 12) - 1));
  }
  last = 'OK ' + name(d[8], d[9]) + (ms >= 0 ? ' in ' + ms + ' ms' : '') + ' · ' + L + ' steps' + (trip ? ' (triplet)' : '') + ' · ' + out.join(' ');
  show();
}
