// TD-3 Probe – Max for Live feasibility test (Max js, ES5).
// Asks the TD-3 for one pattern by SysEx and shows the reply, to find out what works inside Live:
//   "send"    = request through [sxformat] -> [midiout]   (Ableton's SysEx-enabled path)
//   "sendraw" = request as raw bytes -> a second [midiout] (does Live pass these?)
// Replies come in through [sysexin], byte by byte.
autowatch = 1;
inlets = 1;
outlets = 4;   // 0: group -> sxformat $i1 (hot) · 1: raw bytes -> midiout · 2: status text · 3: pattern -> sxformat $i2

var group = 0, pattern = 0;
var buf = null, pending = null, t0 = 0, got = 0;
var NOTE = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
var timer = new Task(function () {
  if (pending) { status('NO REPLY after 1.5 s for ' + name(pending[0], pending[1]) + ' (' + pending[2] + ')'); pending = null; }
}, this);

function loadbang() { status('ready – send on a track with MIDI To TD-3, the reply shows on a track with MIDI From TD-3 (Monitor In)'); }

function name(g, p) { return ['I', 'II', 'III', 'IV'][g] + '/' + ((p % 8) + 1) + (p < 8 ? 'A' : 'B'); }
function status(s) { outlet(2, String(s).split(' ')); }   // as words: a single symbol shows in quotes

function group_(v) { group = Math.max(0, Math.min(3, v | 0)); }
function pattern_(v) { pattern = Math.max(0, Math.min(15, v | 0)); }
// message names from the patch: "group n", "pattern n"
function anything() {
  var a = arrayfromargs(arguments);
  if (messagename === 'group') group_(a[0]);
  else if (messagename === 'pattern') pattern_(a[0]);
}

function arm(how) {
  pending = [group, pattern, how]; t0 = new Date().getTime();
  timer.cancel(); timer.schedule(1500);
  status('asking ' + name(group, pattern) + ' (' + how + ') …');
}
function send() {
  arm('sxformat');
  outlet(3, pattern);   // cold inlet first
  outlet(0, group);     // hot inlet: sxformat sends the message
}
function sendraw() {
  arm('raw');
  var m = [240, 0, 32, 50, 0, 1, 10, 119, group, pattern, 247];
  for (var i = 0; i < m.length; i++) outlet(1, m[i]);
}

// bytes from [sysexin]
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
  if (!isTd3) { status('SysEx in (' + d.length + ' bytes), not from a TD-3: ' + hex(d.slice(0, 12))); return; }
  if (d[7] !== 120 || d.length < 122) { status('TD-3 SysEx cmd ' + d[7] + ', ' + d.length + ' bytes: ' + hex(d.slice(0, 12))); return; }
  var how = pending ? pending[2] : 'unasked';
  pending = null; timer.cancel();
  var o = 12, L = nib2(d, o + 98) || 16, trip = nib2(d, o + 96), tie = bits16(d, o + 102), rest = bits16(d, o + 106);
  var out = [], k = 0;
  for (var i = 0; i < Math.min(16, L); i++) {
    if ((rest >> i) & 1) { out.push('.'); continue; }
    if (i > 0 && !((tie >> i) & 1)) { out.push('-'); continue; }
    var n = (nib2(d, o + k * 2) & 127) + 12; k++;
    out.push(NOTE[n % 12] + (Math.floor(n / 12) - 1));
  }
  status('OK ' + name(d[8], d[9]) + ' via ' + how + (ms >= 0 ? ' in ' + ms + ' ms' : '') + ' · ' + L + ' steps' + (trip ? ' (triplet)' : '') + ' · ' + out.join(' '));
}
