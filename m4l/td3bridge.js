// TD-3 Live Pattern – Max for Live bridge (Max js, ES5).
// The web app runs in [jweb] (editor window); web/maxmidi.js gives it a Web MIDI stand-in.
//   page -> 'midi b0 b1 ...'  : SysEx goes out through a [sxformat] made for that one message
//                               (Live only passes SysEx from sxformat), short messages as bytes to [midiout]
//   'mi' bytes (from the In device's [midiin]) and 'sx' bytes (its [sysexin]) -> page as 'rx b0 b1 ...'
// SysEx has to come in on another track than it goes out (Live): the "TD-3 Live Pattern In"
// device on a track with MIDI From TD-3 forwards everything here (send/receive td3lp_mi, td3lp_sx).
autowatch = 1;
var self = this;
inlets = 1;
outlets = 4;   // 0: bytes -> midiout · 1: -> jweb (url, rx, setlen) · 2: status text · 3: CC number box

var nOut = 0, nIn = 0, ready = false, sx = null, mi = null, miLen = 0;
// optional: MIDI clock for the page from Live's transport ([metro 20 ticks] = 24 per quarter),
// for when Live clocks the TD-3. Off: the page makes its clock from the TD-3's notes.
var liveClock = 0, running = false, lastTick = 0;
// length 12 / 16 by a CC on this track's input (the Groove Master: CC 85, 127 = triplet, 0 = 16ths)
var lenCC = 85, learning = false, tripFlag = 0, tin = null, lastLen = 0;
var stopCheck = new Task(function () {
  if (running && new Date().getTime() - lastTick > 250) { running = false; outlet(1, ['rx', 252]); show(); }
}, this);
stopCheck.interval = 100; stopCheck.repeat();

function status(s) { outlet(2, String(s).split(' ')); }
function show() {
  status((ready ? 'editor ready' : 'editor not open') + ' · sent ' + nOut + ' · received ' + nIn +
    ' · clock: ' + (liveClock ? 'Live (' + (running ? 'running' : 'stopped') + ')' : 'from the TD-3 notes') +
    ' · CC ' + lenCC + (lastLen ? ' -> ' + lastLen + ' steps' : '') +
    (nIn ? '' : ' (no reply yet? put "TD-3 Live Pattern In" on a track with MIDI From TD-3)'));
}

function loadbang() { load(); show(); }
// the web app lies next to the device: <device folder>/web/index.html
function load() {
  var f = self.patcher.filepath || '';
  if (!f) { status('save/place the device in its folder first (web/ must lie next to it)'); return; }
  var dir = f.replace(/\\/g, '/').replace(/[^\/]*$/, '');
  outlet(1, 'url', 'file:///' + encodeURI(dir + 'web/index.html') + '?max');
}

// messages from the page and from the In device
function anything() {
  var a = arrayfromargs(arguments);
  if (messagename === 'ready') { ready = true; show(); }
  else if (messagename === 'midi') out(a);
  else if (messagename === 'liveclock') { liveClock = a[0] ? 1 : 0; if (!liveClock && running) { running = false; outlet(1, ['rx', 252]); } show(); }
  else if (messagename === 'tick') tick();
  else if (messagename === 'tin') { for (var k = 0; k < a.length; k++) trackByte(a[k] | 0); }
  else if (messagename === 'learn') { learning = true; status('learn: move the control that should switch 12 / 16 …'); }
  else if (messagename === 'ccnum') { lenCC = Math.max(0, Math.min(127, a[0] | 0)); }
  else if (messagename === 'tripflag') { tripFlag = a[0] ? 1 : 0; }
  else if (messagename === 'mi') { for (var i = 0; i < a.length; i++) midiByte(a[i] | 0); }
  else if (messagename === 'sx') { for (var j = 0; j < a.length; j++) sysexByte(a[j] | 0); }
}
function tick() {
  if (!liveClock) return;
  lastTick = new Date().getTime();
  if (!running) { running = true; outlet(1, ['rx', 250]); show(); }
  outlet(1, ['rx', 248]);
}
// CCs on the track input: [status, number, value]
function trackByte(v) {
  if (v >= 248) return;
  if (v >= 128) { tin = (v & 0xF0) === 0xB0 ? [v] : null; return; }
  if (!tin) return;
  tin.push(v);
  if (tin.length === 3) { cc(tin[1], tin[2]); tin = [tin[0]]; }
}
function cc(num, val) {
  if (learning) { learning = false; lenCC = num; outlet(3, 'set', num); show(); }
  if (num !== lenCC) return;
  var len = val >= 64 ? 12 : 16;
  lastLen = len;
  outlet(1, ['setlen', len, tripFlag]);
  show();
}
function reload() { ready = false; load(); show(); }

function out(b) {
  if (!b.length) return;
  nOut++;
  if (b[0] === 240) sendSysex(b);
  else for (var i = 0; i < b.length; i++) outlet(0, b[i] | 0);
  show();
}
// [sxformat 240 ... 247] holding exactly these bytes, wired to [midiout], banged, removed
function sendSysex(b) {
  if (b[b.length - 1] !== 247) b.push(247);
  var mo = self.patcher.getnamed('mo');
  var args = [40, 400, 'sxformat'];
  for (var i = 0; i < b.length; i++) args.push(b[i] | 0);
  var o = self.patcher.newdefault.apply(self.patcher, args);
  self.patcher.connect(o, 0, mo, 0);
  o.message('bang');
  self.patcher.remove(o);
}

function toPage(b) { nIn++; outlet(1, ['rx'].concat(b)); show(); }
function sysexByte(v) {
  if (v === 240) { sx = [240]; return; }
  if (!sx) return;
  sx.push(v);
  if (v === 247) { var d = sx; sx = null; toPage(d); }
  else if (sx.length > 4096) sx = null;
}
// short messages from a byte stream (running status not needed: Max sends whole messages)
function midiByte(v) {
  if (v >= 248) { outlet(1, ['rx', v]); return; }   // clock etc. – not counted
  if (v >= 128) {
    var hi = v & 0xF0;
    miLen = (hi === 0xC0 || hi === 0xD0) ? 2 : (v >= 0xF0 ? 0 : 3);
    mi = miLen ? [v] : null;
    return;
  }
  if (!mi) return;
  mi.push(v);
  if (mi.length === miLen) { toPage(mi); mi = [mi[0]]; }   // keep status for running status
}
