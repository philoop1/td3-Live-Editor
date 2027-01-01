// The editor (web/v2) inside the Max for Live device "TD-3 Sequencer": Live is the page's host, the same way as in
// the VST and iPad plug-ins. build_seq.py puts this file in front of the page's scripts. Other end: td3seq.js.
(function () {
  if (!/[?&]maxseq\b/.test(location.search)) return;
  var CHUNK = 1500, queue = [];
  var there = function () { return window.max && typeof window.max.outlet === 'function'; };
  function out() { queue.push(Array.prototype.slice.call(arguments)); flush(); }
  function flush() { while (queue.length && there()) window.max.outlet.apply(window.max, queue.shift()); }
  function big(kind, o) {
    var s = encodeURIComponent(JSON.stringify(o)), n = Math.ceil(s.length / CHUNK);
    for (var i = 0; i < n; i++) out('page', kind, i, n, 'x' + s.slice(i * CHUNK, (i + 1) * CHUNK));
  }
  var live = { id: 'host', name: 'Ableton Live', type: 'output', state: 'connected', connection: 'open',
    send: function (d, t) { if (d[0] < 0xA0) out('note', d[0], d[1], d[2] || 0, t ? Math.max(0, t - performance.now()) : 0); },
    silent: function () {}, clear: function () { out('noteclear'); } };
  var access = { sysexEnabled: true, onstatechange: null, inputs: new Map(), outputs: new Map([[live.id, live]]) };
  navigator.requestMIDIAccess = function () { return Promise.resolve(access); };

  // short form of a pattern (td3seq.js, pack): 128 steps as JSON would be too much for an address
  function unpack(s) {
    if (s[0] !== '~') return s;
    var q = s.slice(1).split('|'), h = q.shift();
    var list = function (k) { var m = h.match(new RegExp(k + '([\\d,]+)')); return m ? m[1].split(',').map(Number) : undefined; };
    return JSON.stringify({ length: parseInt(h, 10), triplet: /t/.test(h), part: (list('p') || [])[0], mute: list('m'), lock: list('k'), steps: q.map(function (x) {
      return { mode: { n: 'note', t: 'tie', r: 'rest' }[x[0]], note: /\d/.test(x) ? parseInt(x.slice(1), 10) : null, accent: /a/.test(x), slide: /s/.test(x) };
    }) });
  }
  // the Live set has its own pattern and settings
  try {
    var kept = JSON.parse(decodeURIComponent(location.hash.slice(1)) || '{}');
    ['td3.edit', 'td3.first', 'td3.mutAuto', 'td3.scale', 'td3.swing', 'td3.vel', 'td3.outCh', 'td3.rnd'].forEach(function (k) {
      if (typeof kept[k] === 'string') localStorage.setItem(k, unpack(kept[k])); else localStorage.removeItem(k);
    });
    localStorage.setItem('td3.syncOut', JSON.stringify({ id: live.id, name: live.name }));
    localStorage.setItem('td3.syncOutNotes', 'true'); localStorage.setItem('td3.syncOff', 'true');
    localStorage.removeItem('td3.clockOut');
  } catch (e) {}
  window.__td3 = { onlink: null, linkTo: function () {},
    host: { state: null, auto: true, press: function () { out('press'); },
      post: function (o) { big('host', { mute: o.mute, page: o.page }); } } };

  function toast(text) {
    var e = document.createElement('div');
    e.textContent = text;
    e.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:9999;max-width:90%;' +
      'background:#222936;color:#eef2f8;border:1px solid #4fd1e8;border-radius:8px;padding:10px 16px;font:15px system-ui;pointer-events:none';
    document.body.appendChild(e);
    setTimeout(function () { e.remove(); }, 6000);
  }
  var FROM = {
    edit: function (p) { S.edit = TD3.normalize(p); changed(); },      // Randomize / Mutate on the device, one step in Undo
    mutauto: function (on) { if (on !== (MA.key != null)) mutAutoSet(on, on ? 'Auto mutate: once per bar' : 'Auto mutate off'); },   // Auto on the device
    // Auto of Mutate went on in the device while this page was asleep: all of it one step in Undo, as in mutAutoGo
    auto: function (p) {
      var h = H(), n = h.undo.length, on = MA.last && TD3.patternsEqual(MA.last, S.edit);
      if (TD3.patternsEqual(TD3.normalize(p), S.edit)) return;
      S.edit = p; changed(); MA.last = TD3.clonePattern(S.edit);
      if (on && h.undo.length > n) { h.undo.pop(); updateUndo(); }
    },
    change: function (v) {                                                         // the fader Change on the device
      var m = RN.set.mutate;
      if (m.change === v && m.on.change) return;
      RN.set.mutate = TD3RANDOM.clean(Object.assign({}, m, { change: v, on: Object.assign({}, m.on, { change: true }) }), 'mutate');
      save('td3.rnd', RN.set); rnRender();
    },
    first: function (p) { firstSet(p); rnRender(); },                              // Home on the device
    lead: function (o) { scLead(o); },                                             // Follow on the device: this scale counts
    saved: function (o) { toast((o.ok ? 'Saved: ' : 'Could not save: ') + o.path); }
  };
  var parts = [];
  function bind() {
    if (!there()) { setTimeout(bind, 50); return; }
    window.max.bindInlet('host', function (bpm, beat, tick, playing, moving) {
      if (window.__td3.onlink) window.__td3.onlink({ on: true, peers: 1, bpm: bpm, beat: beat, t: performance.now(), n: 0, blocked: 0, tick: tick, playing: !!playing, moving: !!moving });
    });
    window.max.bindInlet('part', function (kind, i, n, s) {
      if (i === 0) parts = [];
      parts[i] = String(s).slice(1);
      if (i === n - 1 && FROM[kind]) FROM[kind](JSON.parse(decodeURIComponent(parts.join(''))));
    });
    // Auto of Mutate: the device says when. A closed window's page sleeps and gets this too late, then the device
    // has mutated by itself (td3seq.js, autoDue) and only wants to know when the page is awake again.
    window.max.bindInlet('auto', function (t) { if (Date.now() - t < 100) { out('here'); mutAutoGo(); window.__td3.host.push(); } });
    window.max.bindInlet('probe', function (t) { if (Date.now() - t < 100) out('here'); });
    document.addEventListener('visibilitychange', function () { if (!document.hidden) out('here'); });
    window.addEventListener('focus', function () { out('here'); });
    flush();
    out('pageready');
  }
  if (document.readyState === 'complete') bind(); else window.addEventListener('load', bind);

  // files: the page asks for the name itself, the device writes the file
  try { window.showSaveFilePicker = undefined; window.showOpenFilePicker = undefined; } catch (e) {}
  var click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (!this.download || !/^blob:/.test(this.href)) return click.call(this);
    var name = this.download;
    fetch(this.href).then(function (r) { return r.arrayBuffer(); }).then(function (b) { big('save', { name: name, d: Array.from(new Uint8Array(b)) }); });
  };
  // a window bigger than the usual 1240 x 800 (full screen): everything grows with it
  function zoom() {
    var z = Math.max(1, Math.round(Math.min(innerWidth / 1240, innerHeight / 800) * 100) / 100), st = document.documentElement.style;
    st.zoom = z; st.setProperty('--z', z);        // vh and vw do not know the zoom
  }
  zoom(); window.addEventListener('resize', zoom);
  document.addEventListener('DOMContentLoaded', function () {
    document.body.classList.add('noTd');
    var st = document.createElement('style');       // no flashing and no TD-3 from here
    st.textContent = '#tabFw, #midiHint, label:has(> #sgMode), .cfgG > :nth-child(n + 5):nth-child(-n + 12) { display: none !important; }';
    document.head.appendChild(st);
  });
})();
