// The web app v2 in the plugin's WebView: Web MIDI stand-in, and Live as the page's "host" (the same way the
// iPad plug-in does it, ios/bridge.js). Injected before the page's own scripts, only active with ?vst in the URL.
//   page -> plugin : 'midi'      {d: [bytes], delay: ms}      to the TD-3
//                    'host'      {ticks, swing, notes, mute, page}   the editor's pattern as notes, and what the Live set keeps
//                    'press'                                  the Play button
//                    'hostNote'  {d, delay} / 'hostClear'     notes the page sends itself (songs, listening)
//                    'slot'      {g, p}                       the running slot, when it changes
//                    'pos'       {t, pos, len, known}         the TD-3's step in its slot at plugin time t
//                    'save'      {name, b64}                  a download: into the project's folder
//                    'config'    {td3?, port?, timing?, cc?, trip?, learn?}   'prefs' {autoLoad, autoWrite}   'help' {on}
//   plugin -> page : 'rx'        {now, m: [[t, bytes...], ...]}   everything the TD-3 sends; t = arrival time, now = when the
//                                plugin sent the batch, both on the plugin's clock: the page gets the real gaps between notes
//                    'host'      {bpm, beat, tick, ahead, playing, moving}   20 times a second
//                    'port'      {state, text, name}   'cfg'   'timing' {mode, bpm}   'setlen' {len, trip}   'liveOne' {step}
//                    'saved'     {ok, path}            'prefs'
(function () {
  if (!/[?&]vst\b/.test(location.search)) return;
  var backend = function () { return window.__JUCE__ && window.__JUCE__.backend; };
  var byId = function (id) { return document.getElementById(id); };
  var queue = [], bound = false, calls = 0;
  function emit(name, o) { queue.push([name, o || {}]); flush(); }
  function flush() { var b = backend(); if (!bound || !b) return; while (queue.length) { var q = queue.shift(); b.emitEvent(q[0], q[1]); } }
  function delayOf(t) { return t ? Math.max(0, t - performance.now()) : 0; }

  // ---- ports: the TD-3 while it is there, and Live
  var input = null, output = null;
  var live = {
    id: 'host', name: 'Ableton Live', type: 'output', state: 'connected', connection: 'open',
    send: function (data, t) { if (data[0] < 0xA0) emit('hostNote', { d: Array.prototype.slice.call(data), delay: delayOf(t) }); },   // start, stop and clock are Live's
    silent: function () {}, clear: function () { emit('hostClear'); }
  };
  var access = { sysexEnabled: true, onstatechange: null, inputs: new Map(), outputs: new Map([[live.id, live]]) };
  function td3Port(on, name) {
    var id = 'vst:' + (name || 'TD-3');
    if (on && output && output.id === id || !on && !output) return;
    access.inputs.clear(); access.outputs.clear(); access.outputs.set(live.id, live);
    input = output = null;
    if (on) {
      input = { id: id, name: 'TD-3', type: 'input', state: 'connected', connection: 'open', onmidimessage: null };
      output = { id: id, name: 'TD-3', type: 'output', state: 'connected', connection: 'open',
        send: function (data, t) { emit('midi', { d: Array.prototype.slice.call(data), delay: delayOf(t) }); } };
      access.inputs.set(id, input); access.outputs.set(id, output);
    }
    if (access.onstatechange) access.onstatechange({ port: output || live });
  }
  navigator.requestMIDIAccess = function () { calls++; return Promise.resolve(access); };

  // ---- Live as the host. The Live set has its own pattern; the rest is shared by the project
  var kept = window.__host || {};
  try {
    localStorage.removeItem('td3.mutAuto');
    if (kept['td3.edit']) localStorage.removeItem('td3.first');      // another set's
    Object.keys(kept).forEach(function (k) { if (k.indexOf('td3.') === 0) localStorage.setItem(k, kept[k]); });
    localStorage.setItem('td3.syncOut', JSON.stringify({ id: live.id, name: live.name }));
    localStorage.setItem('td3.syncOutNotes', 'true'); localStorage.setItem('td3.syncOff', 'true');
    localStorage.removeItem('td3.clockOut');
  } catch (e) {}
  window.__td3 = {
    onlink: null, linkTo: function () {},          // tempo and beat are Live's
    host: { state: null, post: function (o) { emit('host', o); }, press: function () { emit('press'); } }
  };
  window.TD3_IN_VST = true;

  // where the TD-3 is in its slot (S.livePos: 0 = the slot's real step 1, known once the slot is
  // found), with the plugin time of the message that moved it: the plugin puts it next to Live's
  // position and shows where the TD-3's step 1 falls in Live's bar. At most 4 a second.
  var lastPos = -2, lastSent = 0;
  function stepSeen(t) {
    var pos = -1, len = 16, known = false;
    try {
      if (typeof S !== 'undefined') { pos = S.livePos; len = S.live ? S.live.length : 16; known = !!S.ref && !S.chain; }
    } catch (e) { return; }
    if (pos === lastPos) return;
    lastPos = pos;
    var nowMs = performance.now();
    if (pos >= 0 && nowMs - lastSent < 250) return;
    lastSent = nowMs;
    emit('pos', { t: t, pos: pos, len: len, known: known });
  }

  function bind() {
    var b = backend();
    if (!b || !document.body) { setTimeout(bind, 20); return; }
    b.addEventListener('rx', function (o) {
      if (!input || !o || !o.m) return;
      var pageNow = performance.now(), now = o.now;
      for (var i = 0; i < o.m.length && input; i++) {
        var m = o.m[i];
        if (input.onmidimessage) input.onmidimessage({ data: Uint8Array.from(m.slice(1)), timeStamp: Math.min(pageNow, pageNow - (now - m[0])), target: input });
        stepSeen(m[0]);
      }
    });
    b.addEventListener('host', function (s) {
      if (!window.__td3.onlink) return;
      window.__td3.onlink({ on: true, peers: 1, bpm: s.bpm, beat: s.beat, t: performance.now() + s.ahead, n: 0, blocked: 0,
        tick: s.tick, playing: s.playing, moving: s.moving });
    });
    b.addEventListener('port', function (p) { td3Port(p.state === 'connected', p.name); portNow = p; showTd3(); });
    b.addEventListener('saved', function (o) { toast((o.ok ? 'Saved: ' : 'Could not save: ') + o.path); });
    b.addEventListener('timing', function (o) {
      var set = function (id, v) {
        var e = byId(id);
        if (!e || v == null || String(e.value) === String(v)) return;
        e.value = v; if (e.onchange) e.onchange(new Event('change'));   // the app saves it and updates its help
      };
      set('sgMode', o.mode);
      if (o.bpm) set('sgBpm', o.bpm);
    });
    b.addEventListener('setlen', function (o) { if (window.td3SetLength) window.td3SetLength(o.len | 0, !!o.trip); });
    b.addEventListener('cfg', showConfig);
    // shifted by d 16ths against Live: step d is marked in the step row (6 16ths off: the 6th); none when on the one
    var liveOne = -1, grid = byId('grid');
    function markLiveOne() {
      for (var i = 0; i < grid.children.length; i++) {
        var on = liveOne > 0 && i === liveOne - 1 && !S.chain && i < S.edit.length;
        if (grid.children[i].classList.contains('liveOne') !== on) grid.children[i].classList.toggle('liveOne', on);
      }
    }
    if (grid) {
      b.addEventListener('liveOne', function (o) { liveOne = typeof o.step === 'number' ? o.step : -1; markLiveOne(); });
      new MutationObserver(markLiveOne).observe(grid, { childList: true });
    }
    // Auto and Auto-write: kept by the plugin for all projects (the page's own storage is per project)
    b.addEventListener('prefs', function (o) {
      try {
        if (typeof o.autoLoad === 'boolean') { byId('autoLoad').checked = o.autoLoad; save('td3.autoLoad', o.autoLoad); }
        if (typeof o.autoWrite === 'boolean') {
          S.awPref = o.autoWrite; save('td3.autoWrite', o.autoWrite);
          if (!S.target) byId('autoWrite').checked = o.autoWrite;
          else if (!o.autoWrite) byId('autoWrite').checked = false;
        }
      } catch (e) {}
    });
    ['autoLoad', 'autoWrite'].forEach(function (id) {
      var e = byId(id);
      if (e) e.addEventListener('change', function () {
        setTimeout(function () {   // after the page's own handler (Auto-write may be refused there)
          try { emit('prefs', { autoLoad: byId('autoLoad').checked, autoWrite: S.awPref !== false }); } catch (x) {}
        }, 0);
      });
    });
    bound = true;
    queue.unshift(['ready', { calls: calls, app: !!window.TD3 && !!window.TD3SYNC }]);
    flush();
    // help mode (the ? in the page): the plugin shows its own bar's explanations too
    var helpNow = false;
    try { helpNow = JSON.parse(localStorage.getItem('td3.help')) === true; } catch (e) {}
    emit('help', { on: helpNow });
    window.addEventListener('td3help', function (e) { emit('help', { on: !!e.detail }); });
    // the running slot (S.target in the page), so the plugin can switch 12 / 16 itself while the
    // window is closed; a chain sends its first slot. S is the page's global (script scope).
    var lastSlot = '';
    setInterval(function () {
      var t = null;
      try { t = (typeof S !== 'undefined' && S.target) ? S.target : null; } catch (e) {}
      var k = t ? t.g + ' ' + t.p : '';
      if (k && k !== lastSlot) { lastSlot = k; emit('slot', { g: t.g, p: t.p }); }
    }, 500);
  }

  // ---- files: the app's downloads go into the project's folder. Without the browser's own save and
  // open windows the page asks for the name itself.
  try { window.showSaveFilePicker = undefined; window.showOpenFilePicker = undefined; } catch (e) {}
  function toast(text) {
    var e = document.createElement('div');
    e.textContent = text;
    e.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:9999;max-width:90%;' +
      'background:#222936;color:#eef2f8;border:1px solid #4fd1e8;border-radius:8px;padding:10px 16px;font:15px system-ui;pointer-events:none';
    document.body.appendChild(e);
    setTimeout(function () { e.remove(); }, 5000);
  }
  var origClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (!this.download || !/^blob:/.test(this.href) || !backend()) return origClick.call(this);
    var name = this.download;
    fetch(this.href).then(function (r) { return r.arrayBuffer(); }).then(function (buf) {
      var bytes = new Uint8Array(buf), s = '';
      for (var i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      emit('save', { name: name, b64: btoa(s) });
    });
  };

  // ---- Config: the plugin's part. The plugin keeps it in the Live set; 'cfg' shows it, 'config' sends a change.
  function el(tag, props, kids) {
    var e = document.createElement(tag);
    for (var k in props) { if (k === 'text') e.textContent = props[k]; else e[k] = props[k]; }
    (kids || []).forEach(function (c) { e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return e;
  }
  // The TD-3 is optional. The switch: off = a sequencer only, no search and its port free for others.
  // While none is connected everything that needs one is hidden (class noTd, see css)
  var portNow = { state: '', text: '' }, td3On = false;
  function showTd3() {
    var on = portNow.state === 'connected';
    if (document.body) { document.body.classList.toggle('noTd', !on); document.body.classList.toggle('td3Off', !td3On); }
    var b = byId('vstTd3');
    if (!b) return;
    b.textContent = !td3On ? 'Search for TD-3' : on ? 'TD-3 connected' : 'Searching …';
    b.classList.toggle('on', td3On);
    b.setAttribute('aria-pressed', td3On);
    b.title = td3On ? 'Click: off. The plugin is a sequencer only, the port is free for other programs' : 'Click: looks for a TD-3 on USB and keeps looking until it is there';
    byId('vstTd3Text').textContent = !td3On ? 'Off: the plugin is a sequencer. Editor, Librarian and songs work without a TD-3.' : on ? '' : portNow.text;
  }
  function buildConfig() {
    var midi = byId('cfgMidi');
    if (!midi || byId('vstPort')) return;
    var note = function (t) { return el('p', { className: 'vstNote', text: t }); };
    var port = el('select', { id: 'vstPort', title: 'The TD-3 of this plugin. For two TD-3s: two plugins on two tracks.' });
    port.onchange = function () { emit('config', { port: port.value }); };
    var tm = el('select', { id: 'vstTiming', title: 'How the TD-3 keeps time with Live' }, [el('option', { value: 'ableton', text: 'Clock from Live' }), el('option', { value: 'trigger', text: 'Trigger input' }), el('option', { value: 'td3', text: 'Its own clock' })]);
    tm.onchange = function () { emit('config', { timing: tm.value }); };
    var cc = el('input', { id: 'vstCC', type: 'number', min: 0, max: 127, title: 'CC on this track that switches the running slot: 64 and more = 12 steps, less = 16' });
    cc.onchange = function () { emit('config', { cc: Math.max(0, Math.min(127, parseInt(cc.value, 10) || 0)) }); };
    var learn = el('button', { id: 'vstLearn', text: 'Learn', title: 'The next CC on this track becomes the length CC' });
    learn.onclick = function () { emit('config', { learn: !learn.classList.contains('on') }); };
    var sw = el('button', { id: 'vstTd3' });
    sw.onclick = function () { td3On = !td3On; showTd3(); emit('config', { td3: td3On }); };
    midi.parentNode.insertBefore(el('div', { className: 'panel', id: 'vstPanel' }, [
      el('h2', { text: 'TD-3' }),
      el('div', { className: 'row' }, [sw, el('span', { id: 'vstTd3Text' })]),
      el('div', { className: 'row', id: 'vstTdRow' }, [el('label', {}, ['Port ', port]), el('label', {}, ['Timing ', tm]), el('label', {}, ['12 / 16 steps by CC ', cc]), learn]),
      el('p', { className: 'vstNote', id: 'vstTdNote', text: 'Clock from Live: the TD-3 starts and stops with Live and with Play in the editor. Set its Clock source to MIDI USB (below).' })
    ]), midi.parentNode.firstChild);
    showTd3();
    midi.appendChild(note('Play another instrument in Live with this sequencer: put it on a second MIDI track. There, under “MIDI From”, choose the track of this plugin, ' +
      'in the box below it “TD-3 Live Pattern”, and set Monitor to “In”.'));
  }
  function showConfig(o) {
    buildConfig();
    var sel = byId('vstPort');
    if (!o || !sel) return;
    td3On = !!o.td3; showTd3();
    sel.innerHTML = '';
    var opts = [['', o.active ? 'Auto: ' + o.active : 'Auto (first free TD-3)']];
    (o.ports || []).forEach(function (n) { opts.push([n, n + (n === o.active ? '  (connected)' : '')]); });
    opts.forEach(function (x) { sel.appendChild(el('option', { value: x[0], text: x[1] })); });
    sel.value = o.port || '';
    byId('vstTiming').value = o.timing === 'trigger' || o.timing === 'td3' ? o.timing : 'ableton';
    if (document.activeElement !== byId('vstCC')) byId('vstCC').value = o.cc;
    var learn = byId('vstLearn');
    learn.classList.toggle('on', !!o.learning);
    learn.textContent = o.learning ? 'move a CC …' : 'Learn';
  }

  var css = '#tabFw, label:has(> #sgMode), .cfgG > :nth-child(n + 5):nth-child(-n + 12) { display: none !important; }\n' +   // no flashing from a plugin; the TD-3's port has its own box
    '#vstPanel { font-size: 16px; } #vstPanel .row { gap: 12px 22px; } #vstPanel :is(select, input, button) { min-height: 40px; } #vstCC { width: 72px; }\n' +
    '.vstNote { margin: 12px 0 0; font-size: 15px; line-height: 1.45; max-width: 820px; }\n' +
    '.td3Off :is(#vstTdRow, #vstTdNote) { display: none !important; }\n' +   // .noTd: see the page
    '#vstTd3 { min-width: 170px; font-weight: 600; } #vstTd3.on { background: var(--note); color: #0b0e13; border-color: var(--note); } #vstTd3Text { font-size: 15px; } #vstTdRow { margin-top: 12px; }\n' +
    // the number of 16ths the TD-3 runs shifted against Live: that step has a blue frame
    '#grid .cell.liveOne { border-color: #4fd1e8 !important; box-shadow: 0 0 6px rgba(79,209,232,.8); }';
  function begin() {
    document.head.appendChild(el('style', { id: 'td3vst-style', textContent: css }));
    buildConfig();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', begin); else begin();
  if (document.readyState === 'complete') bind(); else window.addEventListener('load', bind);
})();
