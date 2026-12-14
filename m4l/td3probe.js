// TD-3 Probe – Max for Live feasibility test (Max js, ES5).
// Talks to the TD-3 straight through its MIDI port with the imp.midi externals
// (imp.midiout / imp.sysexin, by David Butler / The Impersonal Stereo), past Live:
// on Windows the TD-3 port must be switched off in Live's MIDI preferences.
// Asks for one pattern by SysEx and shows the reply.
// The imp objects are created here, only when a port is picked: created without a port
// they open the first port in the list (which Live may be using).
autowatch = 1;
var self = this;   // the js object (patcher, box)
inlets = 1;
outlets = 5;   // 0: raw bytes -> imp.midiout (wired when created) · 1: unused · 2: status text · 3: out menu · 4: in menu

var group = 0, pattern = 0;
var outPort = '', inPort = '', outOk = -1, inOk = -1, outObj = null, inObj = null;
var buf = null, pending = null, t0 = 0, got = 0, last = '';
var NOTE = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
var timer = new Task(function () {
  if (pending) { last = 'NO REPLY after 1.5 s for ' + name(pending[0], pending[1]); pending = null; show(); }
}, this);
var outList = [], inList = [];   // port names as imp.midiinfo lists them
// shortly after loading: if exactly one port has "TD-3" in its name, take it
var autoPick = new Task(function () {
  var o = tdPort(outList), i = tdPort(inList), miss = [];
  last = 'TD-3 port found, opening …';
  if (o) { outlet(3, 'setsymbol', o); useOut(o); } else miss.push('out');
  if (i) { outlet(4, 'setsymbol', i); useIn(i); } else miss.push('in');
  if (miss.length) { last = 'no single TD-3 port found for ' + miss.join(' + ') + ' – pick the port in the menu'; show(); }
}, this);
function tdPort(list) {
  var hit = [];
  for (var k = 0; k < list.length; k++) if (/td-?3/i.test(list[k])) hit.push(list[k]);
  return hit.length === 1 ? hit[0] : null;
}

function loadbang() { last = 'looking for the TD-3 …'; show(); autoPick.schedule(600); }

function name(g, p) { return ['I', 'II', 'III', 'IV'][g] + '/' + ((p % 8) + 1) + (p < 8 ? 'A' : 'B'); }
function okText(v) { return v === 1 ? 'open' : v === 0 ? 'NOT open (in use by Live? switch it off in Live\'s MIDI prefs)' : '…'; }
function show() {
  outlet(2, 'out: ' + (outPort || '–') + ' ' + okText(outOk) + '  ·  in: ' + (inPort || '–') + ' ' + okText(inOk) + '\n' + last);
}
function useOut(n) {
  if (!n || n === outPort) return;
  if (outObj) { self.patcher.remove(outObj); outObj = null; }
  outPort = n; outOk = -1;
  outObj = self.patcher.newdefault(62, 310, 'imp.midiout', n);
  self.patcher.connect(self.box, 0, outObj, 0);
  self.patcher.connect(outObj, 0, self.patcher.getnamed('ook'), 0);
  outObj.message('port', n);   // select by message (as in imp's help); its status outlet says if it opened
  show();
}
function useIn(n) {
  if (!n || n === inPort) return;
  if (inObj) { self.patcher.remove(inObj); inObj = null; }
  inPort = n; inOk = -1;
  inObj = self.patcher.newdefault(180, 310, 'imp.sysexin', n);
  self.patcher.connect(inObj, 0, self.box, 0);
  self.patcher.connect(inObj, 1, self.patcher.getnamed('iok'), 0);
  inObj.message('port', n);
  show();
}
function notifydeleted() {   // device removed: close the ports
  if (outObj) { self.patcher.remove(outObj); outObj = null; }
  if (inObj) { self.patcher.remove(inObj); inObj = null; }
}

// messages from the patch
function anything() {
  var a = arrayfromargs(arguments), v = a.join(' ');
  if (messagename === 'group') group = Math.max(0, Math.min(3, a[0] | 0));
  else if (messagename === 'pattern') pattern = Math.max(0, Math.min(15, a[0] | 0));
  else if (messagename === 'outport') useOut(v);
  else if (messagename === 'inport') useIn(v);
  else if (messagename === 'outlist' || messagename === 'inlist') {   // clear / append <name>
    var L = messagename === 'outlist' ? outList : inList;
    if (a[0] === 'clear') L.length = 0;
    else if (a[0] === 'append') L.push(a.slice(1).join(' '));
  }
  else if (messagename === 'outok') { outOk = a[0] | 0; show(); }
  else if (messagename === 'inok') { inOk = a[0] | 0; show(); }
}

function send() {
  if (!outObj) { last = 'pick the out port first'; show(); return; }
  // never send to a port that did not open: imp (RtMidi) can take the host down then
  if (outOk !== 1) { last = 'not sent: out port "' + outPort + '" is not open'; show(); return; }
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
