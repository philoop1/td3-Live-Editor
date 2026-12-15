// Web MIDI stand-in for the VST3 plugin (the page runs in the plugin's WebView2 there).
// Same idea as web/maxmidi.js. Injected by the plugin before the page's own scripts
// (WebView2 AddScriptToExecuteOnDocumentCreated) and only active with ?vst in the URL.
// The app sees one input and one output "TD-3 (VST)"; bytes go through the JUCE bridge:
//   page -> plugin : event 'midi' {d: [bytes], delay: ms}   (delay from send(data, timestamp))
//   plugin -> page : event 'rx'   [[bytes], [bytes], ...]   (everything the TD-3 sends)
//                    event 'port' {state: 'connected'|'disconnected', text}
//                    event 'setlen' {len: 12|16, trip: 0|1}
(function () {
  if (!/[?&]vst\b/.test(location.search)) return;
  var backend = function () { return window.__JUCE__ && window.__JUCE__.backend; };
  var input = { id: 'vst-in', name: 'TD-3 (VST)', type: 'input', state: 'disconnected', onmidimessage: null };
  var output = {
    id: 'vst-out', name: 'TD-3 (VST)', type: 'output', state: 'disconnected',
    send: function (data, t) {
      var delay = t ? Math.max(0, Math.round(t - performance.now())) : 0;
      queue.push({ d: Array.prototype.slice.call(data), delay: delay });
      flush();
    }
  };
  var queue = [], bound = false, calls = 0;
  var access = { sysexEnabled: true, onstatechange: null,
    inputs: new Map([[input.id, input]]), outputs: new Map([[output.id, output]]) };
  function flush() { var b = backend(); if (!bound || !b) return; while (queue.length) b.emitEvent('midi', queue.shift()); }
  function pill(text, good) {
    var el = document.getElementById('midiState');
    if (el) { el.textContent = text; el.className = 'pill ' + (good ? 'good' : 'bad'); el.title = text; }
  }
  var portText = '';
  function bind() {
    var b = backend();
    if (!b || !document.body) { setTimeout(bind, 20); return; }
    b.addEventListener('rx', function (msgs) {
      if (!input.onmidimessage) return;
      var now = performance.now();
      for (var i = 0; i < msgs.length; i++) input.onmidimessage({ data: Uint8Array.from(msgs[i]), timeStamp: now });
    });
    b.addEventListener('port', function (p) {
      var st = p.state === 'connected' ? 'connected' : 'disconnected';
      portText = p.text || '';
      pill(portText || st, st === 'connected');
      if (input.state !== st) {
        input.state = output.state = st;
        if (access.onstatechange) access.onstatechange({ port: input });
      }
    });
    b.addEventListener('setlen', function (o) { if (window.td3SetLength) window.td3SetLength(o.len | 0, !!o.trip); });
    bound = true;
    flush();
    b.emitEvent('ready', { calls: calls, app: !!window.TD3 });
  }
  navigator.requestMIDIAccess = function () {
    calls++;
    // the app writes "MIDI + SysEx ok" into the pill when this resolves: show the port state again
    setTimeout(function () { if (portText) pill(portText, input.state === 'connected'); }, 0);
    return Promise.resolve(access);
  };
  window.TD3_IN_VST = true;
  if (document.readyState === 'complete') bind(); else window.addEventListener('load', bind);
})();
