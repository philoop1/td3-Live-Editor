// Web MIDI stand-in for the Max for Live device (the page runs in Max's [jweb] there).
// Only active when the page is opened with ?max in its URL. The app then sees one
// input and one output called "TD-3 (Live)"; bytes go to and come from Max through
// jweb's bridge: window.max.outlet('midi', ...bytes) out, the 'rx' binding in.
(function () {
  if (!/[?&]max\b/.test(location.search)) return;
  var input = { id: 'live-in', name: 'TD-3 (Live)', type: 'input', state: 'connected', onmidimessage: null };
  var queue = [];   // bytes sent before window.max was ready
  function maxReady() { return window.max && typeof window.max.outlet === 'function'; }
  function flush() { while (queue.length && maxReady()) window.max.outlet.apply(window.max, ['midi'].concat(queue.shift())); }
  var output = {
    id: 'live-out', name: 'TD-3 (Live)', type: 'output', state: 'connected',
    send: function (data) {   // the timestamp is ignored: Max sends at once
      queue.push(Array.prototype.slice.call(data));
      flush();
    }
  };
  var access = { sysexEnabled: true, onstatechange: null,
    inputs: new Map([[input.id, input]]), outputs: new Map([[output.id, output]]) };
  function bind() {
    if (!maxReady()) { setTimeout(bind, 50); return; }
    window.max.bindInlet('rx', function () {   // one MIDI message: rx b0 b1 ...
      if (input.onmidimessage) input.onmidimessage({ data: Uint8Array.from(arguments), timeStamp: performance.now() });
    });
    // length 12 / 16 from the device (CC from the Groove Master): setlen <12|16> <triplet flag 0|1>
    window.max.bindInlet('setlen', function (len, trip) { if (window.td3SetLength) window.td3SetLength(len | 0, !!trip); });
    flush();
    window.max.outlet('ready');
  }
  bind();
  navigator.requestMIDIAccess = function () { return Promise.resolve(access); };
  window.TD3_IN_MAX = true;
})();
