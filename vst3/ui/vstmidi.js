// Web MIDI stand-in for the VST3 plugin (the page runs in the plugin's WebView2 there).
// Same idea as web/maxmidi.js. Injected by the plugin before the page's own scripts
// (WebView2 AddScriptToExecuteOnDocumentCreated) and only active with ?vst in the URL.
// The app sees one input and one output "TD-3 (VST)"; bytes go through the JUCE bridge:
//   page -> plugin : event 'midi' {d: [bytes], delay: ms}   (delay from send(data, timestamp))
//   plugin -> page : event 'rx'   {now, m: [[t, bytes...], ...]}   (everything the TD-3 sends;
//                    t = the MIDI driver's arrival time, now = when the plugin sent the batch,
//                    both ms on the plugin's clock -> timeStamp = performance.now() - (now - t),
//                    so the app gets the real gaps between notes, as Web MIDI in Chrome gives them)
//                    event 'port' {state: 'connected'|'disconnected', text}
//                    event 'setlen' {len: 12|16, trip: 0|1}
//                    event 'timing' {mode: 'notes'|'clock', bpm}  (the song's Timing / BPM)
//   page -> plugin : event 'slot'  {g, p}   (the running slot, when it changes)
//                    event 'pos'   {t, pos, len, known}  (the TD-3's step in its slot at plugin time t)
//                    event 'save'  {name, b64}  (a download: saved to Documents\TD-3 Live Pattern)
//   plugin -> page : event 'saved' {ok, path}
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
    var b = backend(), nowMs = performance.now();
    if (!b || (pos >= 0 && nowMs - lastSent < 250)) return;
    lastSent = nowMs;
    b.emitEvent('pos', { t: t, pos: pos, len: len, known: known });
  }
  function bind() {
    var b = backend();
    if (!b || !document.body) { setTimeout(bind, 20); return; }
    b.addEventListener('rx', function (o) {
      if (!input.onmidimessage || !o || !o.m) return;
      var pageNow = performance.now(), now = o.now;
      for (var i = 0; i < o.m.length; i++) {
        var m = o.m[i];
        input.onmidimessage({ data: Uint8Array.from(m.slice(1)), timeStamp: Math.min(pageNow, pageNow - (now - m[0])) });
        stepSeen(m[0]);
      }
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
    b.addEventListener('saved', function (o) {
      var el = document.getElementById('sysState');
      if (el) el.textContent = (o.ok ? 'saved to ' : 'could not save ') + o.path;
    });
    b.addEventListener('timing', function (o) {
      var set = function (id, v) {
        var el = document.getElementById(id);
        if (!el || v == null || String(el.value) === String(v)) return;
        el.value = v; el.dispatchEvent(new Event('change'));   // the app saves it and updates its help
      };
      set('sgMode', o.mode);
      if (o.bpm) set('sgBpm', o.bpm);
    });
    b.addEventListener('setlen', function (o) { if (window.td3SetLength) window.td3SetLength(o.len | 0, !!o.trip); });
    b.addEventListener('cfg', showConfig);
    // shifted by d 16ths against Live: number d is marked in the step row (6 16ths off: the 6); none when on the one
    var liveOne = -1;
    function markLiveOne() {
      var g = byId('grid');
      if (!g) return;
      var kids = g.children;
      for (var i = 0; i < kids.length; i++) {
        var on = liveOne > 0 && i === liveOne - 1 && !S.chain && i < S.edit.length;
        if (kids[i].classList.contains('liveOne') !== on) kids[i].classList.toggle('liveOne', on);
      }
    }
    b.addEventListener('liveOne', function (o) { liveOne = typeof o.step === 'number' ? o.step : -1; markLiveOne(); });
    var gridEl = byId('grid');
    if (gridEl) new MutationObserver(markLiveOne).observe(gridEl, { childList: true });
    // Auto, Auto-write, Backup: kept by the plugin for all projects (the page's own storage is per project)
    b.addEventListener('prefs', function (o) {
      try {
        if (typeof o.autoLoad === 'boolean') { byId('autoLoad').checked = o.autoLoad; save('td3.autoLoad', o.autoLoad); }
        if (typeof o.backup === 'boolean') { byId('backupSw').checked = o.backup; save('td3.backup', o.backup); }
        if (typeof o.autoWrite === 'boolean') {
          S.awPref = o.autoWrite; save('td3.autoWrite', o.autoWrite);
          if (!S.target) byId('autoWrite').checked = o.autoWrite;
          else if (!o.autoWrite) byId('autoWrite').checked = false;
        }
      } catch (e) {}
    });
    ['autoLoad', 'backupSw', 'autoWrite'].forEach(function (id) {
      var e = byId(id);
      if (e) e.addEventListener('change', function () {
        setTimeout(function () {   // after the page's own handler (Auto-write may be refused there)
          try { b.emitEvent('prefs', { autoLoad: byId('autoLoad').checked, backup: byId('backupSw').checked, autoWrite: S.awPref !== false }); } catch (x) {}
        }, 0);
      });
    });
    // status texts of the page -> the plugin's bar
    var lastStatus = '';
    function statusChanged(e) {
      var t = (e && e.textContent || '').trim();
      if (!t || t === lastStatus) return;
      lastStatus = t;
      b.emitEvent('status', { text: t });
    }
    ['sysState', 'ovState', 'info'].forEach(function (id) {
      var e = document.getElementById(id);
      if (!e) return;
      new MutationObserver(function () {
        // the editor's info: only its messages (reading, taken, searching ...), not "length 16"
        if (id === 'info' && /^length \d+$/.test((e.textContent || '').trim())) return;
        statusChanged(e);
      }).observe(e, { childList: true, characterData: true, subtree: true });
    });
    b.addEventListener('backupGo', function (o) { backupToProject(o.project, o.stamp); });
    b.addEventListener('seed', function (o) {   // slot copies after Backup all into this (new) project
      try {
        (o.dumps || []).forEach(function (h) { var d = unhex(h); if (TD3.isPatternDump(d)) { cachePut(d); S.ovFresh.add(hex([d[8], d[9]])); } });
        renderOverview();
      } catch (e) {}
    });
    bound = true;
    flush();
    b.emitEvent('ready', { calls: calls, app: !!window.TD3 });
    // help mode (the ? in the page): the plugin shows its own bar's explanations too
    var helpNow = false;
    try { helpNow = JSON.parse(localStorage.getItem('td3.help')) === true; } catch (e) {}
    b.emitEvent('help', { on: helpNow });
    window.addEventListener('td3help', function (e) { b.emitEvent('help', { on: !!e.detail }); });
    // the running slot (S.target in the page), so the plugin can switch 12 / 16 itself while the
    // window is closed; a chain sends its first slot. S is the page's global (script scope).
    var lastSlot = '';
    setInterval(function () {
      var t = null;
      try { t = (typeof S !== 'undefined' && S.target) ? S.target : null; } catch (e) {}
      var k = t ? t.g + ' ' + t.p : '';
      if (k && k !== lastSlot) { lastSlot = k; b.emitEvent('slot', { g: t.g, p: t.p }); }
    }, 500);
  }
  // the app's downloads (a.download + blob URL) go to the plugin, which saves them to
  // Documents\TD-3 Live Pattern instead of the browser's download folder
  var origClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    var b = backend();
    if (!this.download || !/^blob:/.test(this.href) || !b) return origClick.call(this);
    var name = this.download;
    fetch(this.href).then(function (r) { return r.arrayBuffer(); }).then(function (buf) {
      var bytes = new Uint8Array(buf), s = '';
      for (var i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      b.emitEvent('save', { name: name, b64: btoa(s) });
    });
  };
  navigator.requestMIDIAccess = function () {
    calls++;
    // the app writes "MIDI + SysEx ok" into the pill when this resolves: show the port state again
    setTimeout(function () { if (portText) pill(portText, input.state === 'connected'); }, 0);
    return Promise.resolve(access);
  };
  window.TD3_IN_VST = true;
  // the plugin runs on a PC screen, not a phone: keep the A / S buttons under the steps in full
  // screen too (the web app hides them there to save room on phones; the gestures still work)
  // In Live the tempo comes from Live or from the TD-3 (trigger), so the app's own playback
  // (Play, BPM, Send clock, velocities and its hint) is hidden in the plugin; Clear, transpose and
  // rotate in the same row stay.
  var css = '#editMain:fullscreen .cell .flags, #editMain:-webkit-full-screen .cell .flags { display: flex !important; }\n'
    + '#playBtn, label:has(> #bpm), label:has(> #sendClock), label:has(> #velN), label:has(> #velA),'
    + ' #editPanel > .row:first-child + p.muted,'
    // the song's Timing and BPM: the plugin's "Takt" menu sets them
    + ' label:has(> #sgMode), label:has(> #sgBpm),'
    // In / Out: the plugin has one TD-3 port (Config: "TD-3 port"), the page's selects only show "TD-3 (VST)"
    + ' label:has(> #inSel), label:has(> #outSel),'
    // "Save diagnosis" is for troubleshooting in the browser; not needed in the plugin
    + ' #diagBtn,'
    // the page's status texts (fetch / write / save, overview) are shown in the plugin's bottom bar
    + ' #sysState, #ovState, #backupSqsBtn,'
    // the slot(s) of the editor and the length info: the bottom bar shows what matters
    + ' #undoSlot, #info,'
    // the song's timing hint: Live gives the tempo, the plugin's Timing menu sets the mode
    + ' #sgHelp { display: none !important; }'
    // the number of 16ths the TD-3 runs shifted against Live: that step number is marked
    + ' #grid .cell.liveOne .n { color: #10141c !important; background: #ffb547; border-radius: 3px; }'
    + ' #grid .cell.liveOne.cur .n { background: #ffd27a; }';
  function addStyle() {
    var st = document.createElement('style');
    st.id = 'td3vst-style';
    st.textContent = css;
    (document.head || document.documentElement).appendChild(st);
  }
  if (document.head) addStyle(); else document.addEventListener('DOMContentLoaded', addStyle);
  // The plugin's editor rows (web/ unchanged):
  //   Clear · Save · [file] · Pattern [I] [1] [A] · Fetch · Write · status ···· transpose, rotate
  //   ... Auto-write · Backup
  // "Save" stores the editor's pattern as a .syx for the chosen slot (Documents\TD-3 Live
  // Pattern\Patterns); the .json save, the backup row and the Take hint are hidden.
  function saveSyx() {
    try {
      if (S.edit.length > 16) { byId('sysState').textContent = 'not saved: longer than one pattern'; return; }
      var sl = slot(), t = S.target, same = t && t.g === sl.g && t.p === sl.p && !S.chain;
      var d = TD3.encodeDump(S.edit, sl.g, sl.p, S.codec, same ? t.extra : undefined, same ? t.backup : undefined);
      var n = new Date(), two = function (v) { return (v < 10 ? '0' : '') + v; };
      var stamp = n.getFullYear() + '-' + two(n.getMonth() + 1) + '-' + two(n.getDate()) + ' ' + two(n.getHours()) + '-' + two(n.getMinutes());
      var name = slotName(sl.g, sl.p).replace(/ \/ /, '-').replace(/ \/ /, '');   // "II / 3 / B" -> "II-3B"
      download('TD-3 Pattern ' + name + ' ' + stamp + '.syx', new Uint8Array(d));
    } catch (e) { byId('sysState').textContent = 'not saved: ' + e.message; }
  }
  function byId(id) { return document.getElementById(id); }

  // Backup all (plugin): the plugin asks which project; then all 64 are read fresh and saved there:
  // All 64 (.syx and SynthTribe .sqs), the 64 single patterns (Patterns/<date time>) and the song.
  function b64(bytes) { var s = ''; for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]); return btoa(s); }
  function saveTo(project, dir, name, bytes) {
    var b = backend();
    if (b) b.emitEvent('save', { name: name, b64: b64(bytes), project: project, dir: dir, quiet: true });
  }
  async function backupToProject(project, stamp) {
    var st = byId('ovState');
    try {
      await readAll();
      var dumps = [];
      for (var g = 0; g < 4; g++) for (var p = 0; p < 16; p++) dumps.push(ovDump(g, p));
      saveTo(project, 'All 64', 'TD-3 All 64 ' + stamp + '.syx', Uint8Array.from([].concat.apply([], dumps)));
      saveTo(project, 'All 64', 'TD-3 All 64 ' + stamp + '.sqs', TD3.buildSqs(dumps, S.sqsFirmware));
      dumps.forEach(function (d) {
        var n = slotName(d[8], d[9]).replace(/ \/ /, '-').replace(/ \/ /, '');
        saveTo(project, 'Patterns/' + stamp, 'TD-3 Pattern ' + n + '.syx', Uint8Array.from(d));
      });
      var songs = 0;
      if (SG.song.length) {
        var song = SG.song.map(function (e) { var o = Object.assign({}, e); delete o.id; return o; });
        var json = JSON.stringify({ format: 'td3-song', version: 1, name: 'Backup ' + stamp, loop: byId('sgLoop').checked, song: song }, null, 1);
        saveTo(project, 'Songs', 'TD-3 Song ' + stamp + '.json', new TextEncoder().encode(json));
        songs = 1;
      }
      st.textContent = 'backup of all 64' + (songs ? ' and the song' : '') + ' saved to project ' + project;
      var b = backend();
      if (b) b.emitEvent('backupDone', { project: project, dumps: dumps.map(function (d) { return hex(d); }) });
    } catch (e) { st.textContent = 'backup failed: ' + e.message; }
  }

  // Config page, plugin part: TD-3 port, timing (Trigger / Clock from Live), length CC + Learn +
  // triplet flag. The plugin keeps them (Live set); 'cfg' shows them, 'config' sends a change.
  function sendConfig(o) { var b = backend(); if (b) b.emitEvent('config', o); }
  function el(tag, props, kids) {
    var e = document.createElement(tag);
    for (var k in props) { if (k === 'text') e.textContent = props[k]; else e[k] = props[k]; }
    (kids || []).forEach(function (c) { e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return e;
  }
  function buildConfig() {
    var midi = byId('cfgMidi'), timing = byId('cfgTiming');
    if (!midi || !timing || byId('vstPort')) return;
    // In and Out: the same TD-3 (its input and output belong together); changing either picks it
    var port = el('select', { id: 'vstPort' }), portOut = el('select', { id: 'vstPortOut' });
    port.onchange = function () { sendConfig({ port: port.value }); };
    portOut.onchange = function () { sendConfig({ port: portOut.value }); };
    var tip = 'The TD-3 of this instance - its MIDI in and out go together. For two TD-3s: two instances on two tracks.';
    var inCh = byId('inChSel') && byId('inChSel').closest('label');
    midi.insertBefore(el('label', { title: tip }, ['In ', port]), inCh || midi.firstChild);
    var outCh = byId('chSel') && byId('chSel').closest('label');
    midi.insertBefore(el('label', { title: tip }, ['Out ', portOut]), outCh || null);
    var tm = el('select', { id: 'vstTiming' }, [el('option', { value: 'trigger', text: 'Trigger' }), el('option', { value: 'ableton', text: 'Clock from Live' }), el('option', { value: 'td3', text: 'Clock from the TD-3' })]);
    tm.onchange = function () { sendConfig({ timing: tm.value }); };
    timing.appendChild(el('label', { title: 'Trigger: the TD-3 runs from its trigger input, the app follows its notes. Clock from Live: Live sends MIDI clock to the TD-3 (set it to MIDI sync) and to the app. Clock from the TD-3: the TD-3 runs on its own and the app follows its MIDI clock.' }, ['Timing ', tm]));
    var cc = el('input', { id: 'vstCC', type: 'number', min: 0, max: 127, style: 'width:62px' });
    cc.onchange = function () { var v = Math.max(0, Math.min(127, parseInt(cc.value, 10) || 0)); sendConfig({ cc: v }); };
    var learn = el('button', { id: 'vstLearn', text: 'Learn' });
    learn.onclick = function () { sendConfig({ learn: !learn.classList.contains('on') }); };
    var view = byId('configView');
    view.appendChild(el('h2', { style: 'margin-top:16px', text: 'Length 12 / 16 by CC' }));
    view.appendChild(el('div', { className: 'row' }, [
      el('label', { title: 'CC number on this track that switches the running slot: value >= 64 -> 12 steps, < 64 -> 16 (e.g. Groove Lines: CC 85)' }, ['CC ', cc]),
      learn,
    ]));
    view.appendChild(el('p', { className: 'muted', text: 'A CC on this track (e.g. from Groove Lines) switches the running slot between 12 and 16 steps; the CC itself does not go to the TD-3. Learn: the next CC on this track becomes the length CC.' }));
  }
  function showConfig(o) {
    buildConfig();
    if (!o || !byId('vstPort')) return;
    var opts = [['', 'Auto (first free TD-3)']];
    (o.ports || []).forEach(function (n) { opts.push([n, n]); });
    ['vstPort', 'vstPortOut'].forEach(function (id) {
      var sel = byId(id);
      if (!sel) return;
      sel.innerHTML = '';
      opts.forEach(function (x) {
        var t = x[1];
        if (!x[0] && o.active) t = 'Auto: ' + o.active;   // Auto shows the TD-3 it took
        else if (x[0] && x[0] === o.active) t += '  (connected)';
        sel.appendChild(el('option', { value: x[0], text: t }));
      });
      sel.value = o.port || '';
    });
    byId('vstTiming').value = o.timing === 'ableton' || o.timing === 'td3' ? o.timing : 'trigger';
    if (document.activeElement !== byId('vstCC')) byId('vstCC').value = o.cc;
    var learn = byId('vstLearn');
    learn.classList.toggle('on', !!o.learning);
    learn.textContent = o.learning ? 'move a CC …' : 'Learn';
  }
  function moveLoadFile() {
    buildConfig();
    var bk = byId('backupAllBtn');
    if (bk && !bk.dataset.vst) {   // one "Backup all ..." (to a project); the .sqs comes with it
      bk.dataset.vst = '1';
      bk.textContent = 'Backup all …';
      bk.title = 'Reads all 64 patterns and saves them, one by one and all in one file (.syx and .sqs), and the song into a project';
      bk.onclick = function () { var b = backend(); if (b) b.emitEvent('backupAsk', {}); };
    }
    var clear = byId('clearBtn');
    if (!clear || byId('td3vstSave')) return;
    var lab = function (id) { var e = byId(id); return e && e.closest('label'); };
    var save = document.createElement('button');
    save.id = 'td3vstSave'; save.textContent = 'Save';
    save.title = 'Saves the pattern in the editor as a .syx file for the slot chosen at "Pattern" (folder Patterns)';
    save.onclick = saveSyx;
    var pat = document.createElement('span');
    pat.textContent = 'Pattern'; pat.className = 'muted';
    var sels = ['grpSel', 'patSel', 'secSel'].map(byId);
    var titles = ['Group', 'Pattern', 'Side'];
    var oldLabels = ['grpSel', 'patSel', 'secSel'].map(lab);
    var oldRow = byId('fetchBtn') && byId('fetchBtn').parentElement;
    // Load ...: our own button for the hidden file field (WebView2's "choose file" field speaks
    // the language of Windows, not the app's)
    var fileLab = lab('loadFile'), load = document.createElement('button');
    load.id = 'td3vstLoad'; load.textContent = 'Load …';
    load.onclick = function () { byId('loadFile').click(); };
    if (fileLab) fileLab.style.display = 'none';
    var items = [save, load, pat].concat(sels).concat([byId('fetchBtn'), byId('writeBtn'), byId('sysState')]);
    sels.forEach(function (e, k) { if (e) e.title = titles[k]; });
    var at = clear;
    items.forEach(function (e) { if (e) { at.after(e); at = e; } });
    oldLabels.forEach(function (l) { if (l && !l.querySelector('select')) l.remove(); });
    if (oldRow && oldRow !== clear.parentElement && !oldRow.querySelector('button, select, input')) oldRow.style.display = 'none';
    // Backup: a short tick box next to Auto-write
    var bk = lab('backupSw'), aw = lab('autoWrite');
    if (bk && aw) {
      var bkRow = bk.parentElement;
      bk.title = 'Before the first write to a slot, it is saved as a .syx file (folder Backups)';
      Array.from(bk.childNodes).forEach(function (c) { if (c.nodeType === 3) c.remove(); });
      bk.appendChild(document.createTextNode(' Backup'));
      aw.after(bk);
      var rs = byId('restoreBtn');
      if (rs) bk.after(rs);
      if (bkRow && !bkRow.querySelector('button, select, input')) bkRow.style.display = 'none';
    }
    // the .json save row and the Take hint
    var sv = byId('saveBtn');
    if (sv && sv.parentElement) sv.parentElement.style.display = 'none';
    Array.from(document.querySelectorAll('#editPanel p.muted')).forEach(function (p) {
      if (p.textContent.indexOf('Take') >= 0 && p.textContent.indexOf('Fetch/Write') >= 0) p.style.display = 'none';
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', moveLoadFile); else moveLoadFile();
  if (document.readyState === 'complete') bind(); else window.addEventListener('load', bind);
})();
