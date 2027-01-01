// iPad app: Web MIDI, saving and clipboard for the page (web/v2), which stays as it is.
// Injected before the page's scripts; the other side is App.swift.
//   page -> app: {cmd:'start'} {cmd:'send', id, d:[bytes], at, now, first, mute, vel} {cmd:'clear', id}
//                {cmd:'save', name, b64} {cmd:'copy', text}
//                {cmd:'link', now, n, on, bpm, zero}      Ableton Link: on or off, tempo, where the 1 is
//   app -> page: __td3.ports({inputs:[{id,name}], outputs:[…]})  __td3.rx([[id, ms ago, bytes…], …], host ms)
//                __td3.saved(ok, text)
// In the plug-in (Plugin.swift) window.__host = {port, state} is there before this file:
//   page -> app: {cmd:'host', ticks, swing, notes, mute, page}  the pattern and what the page has to find again   {cmd:'press'}
//   app -> page: __td3.link({… tick, playing, moving})
(function () {
  function post(o) { window.webkit.messageHandlers.td3.postMessage(o); }
  var access = { sysexEnabled: true, onstatechange: null, inputs: new Map(), outputs: new Map() };
  var filled = -1;        // up to here (this page's clock) the app has played while the page was asleep
  var ready, started = new Promise(function (r) { ready = r; }), asked = false;

  function port(type, p) {
    var o = { id: p.id, name: p.name, manufacturer: '', type: type, state: 'connected', connection: 'open',
      open: function () { return Promise.resolve(o); }, close: function () { return Promise.resolve(o); } };
    if (type === 'input') o.onmidimessage = null;
    else {
      o.syncOnly = p.name === 'Other iPad apps: sync';          // the app's own second port, see createAppPorts in App.swift
      o.silent = function (data, t) { if (t) o.send(data, t, true); };      // only for keeper.js: the beat of notes that go out without a clock
      o.send = function (data, t, mute) {
        var m = { cmd: 'send', id: o.id, d: Array.prototype.slice.call(data) };
        if (mute) m.mute = true;
        if (data.vel) m.vel = data.vel;                           // random velocity: its range, for keeper.js
        if (data[0] === 0xFA || data[0] === 0xFC) filled = -1;
        if (t) {
          if (t < filled - 4) return;                             // the app has played it, see keeper.js
          m.at = t; m.now = performance.now(); if (data.first) m.first = true;
        }
        post(m);
      };
      o.clear = function () { filled = -1; post({ cmd: 'clear', id: o.id }); };
    }
    return o;
  }
  // the port objects stay the same while a port is there: the page has put its handler on them
  function sync(map, type, list) {
    var changed = null, ids = list.map(function (p) { return p.id; });
    Array.from(map.keys()).forEach(function (id) {
      if (ids.indexOf(id) < 0) { changed = map.get(id); changed.state = 'disconnected'; map.delete(id); }
    });
    list.forEach(function (p) { if (!map.has(p.id)) { changed = port(type, p); map.set(p.id, changed); } });
    return changed;
  }
  function toast(text) {
    var el = document.createElement('div');
    el.textContent = text;
    el.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:9999;max-width:90%;' +
      'background:#222936;color:#eef2f8;border:1px solid #4fd1e8;border-radius:8px;padding:10px 16px;font:15px system-ui;pointer-events:none';
    document.body.appendChild(el);
    setTimeout(function () { el.remove(); }, 4000);
  }
  var offset = null;      // the page's clock minus the host's, from the quickest delivery so far
  var zoomed = function () {};      // the app has set the zoom of the view, see below
  window.__td3 = {
    ports: function (o) {
      var a = sync(access.inputs, 'input', o.inputs), b = sync(access.outputs, 'output', o.outputs);
      ready(access);
      if ((a || b) && access.onstatechange) access.onstatechange({ port: b || a });
    },
    rx: function (list, host) {
      var now = performance.now();
      if (host != null) {
        var seen = now - host;
        offset = offset == null || Math.abs(seen - offset) > 1000 ? seen : Math.min(seen, offset + 0.0005 * (seen - offset));
        now = host + offset;
      }
      for (var i = 0; i < list.length; i++) {
        var m = list[i], p = access.inputs.get(m[0]);
        if (p && p.onmidimessage) p.onmidimessage({ data: Uint8Array.from(m.slice(2)), timeStamp: now - m[1], target: p });
      }
    },
    onlink: null,          // the page's: gets {on, peers, bpm, beat, t, n, blocked}, t on this page's clock
    link: function (s) { if (this.onlink) this.onlink(s); },
    linkTo: function (o) { post(Object.assign({ cmd: 'link', now: performance.now() }, o)); },
    tick: function (t) { filled = t; return 0; },      // keeps the page awake in the background, see App.swift
    zoomed: function (v, kept) { zoomed(v, kept); },
    testzoomed: function (v, stood) { window.__zoom = v; window.__stood = stood; },      // self-test
    saved: function (ok, text) { toast((ok ? 'Saved: ' : 'Could not save: ') + text); }
  };
  if (window.__host) {
    var kept = window.__host.state || {}, port0 = JSON.stringify({ id: window.__host.port, name: 'Host' });
    // the song or project of the host has its own pattern; the rest is shared by all of them
    try {
      localStorage.removeItem('td3.mutAuto');
      if (kept['td3.edit']) localStorage.removeItem('td3.first');      // another song's
      Object.keys(kept).forEach(function (k) { if (k.indexOf('td3.') === 0) localStorage.setItem(k, kept[k]); });
      localStorage.setItem('td3.syncOut', port0); localStorage.setItem('td3.syncOutNotes', 'true'); localStorage.setItem('td3.syncOff', 'true');
      localStorage.removeItem('td3.clockOut');
    } catch (e) {}
    window.__td3.host = { state: null,
      post: function (o) { post(Object.assign({ now: performance.now() }, o)); },
      press: function () { post({ cmd: 'press' }); } };
  }
  navigator.requestMIDIAccess = function () {
    if (!asked) { asked = true; post({ cmd: 'start' }); }
    return started;
  };

  // downloads (blob URL + a.download) become files in the Files app
  var blobs = new Map(), create = URL.createObjectURL, revoke = URL.revokeObjectURL;
  URL.createObjectURL = function (b) { var u = create.call(URL, b); if (b instanceof Blob) blobs.set(u, b); return u; };
  URL.revokeObjectURL = function (u) { blobs.delete(u); revoke.call(URL, u); };
  var click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    var b = this.download && blobs.get(this.href), name = this.download;
    if (!b) return click.call(this);
    var r = new FileReader();
    r.onload = function () { post({ cmd: 'save', name: name, b64: String(r.result).split(',')[1] || '' }); };
    r.readAsDataURL(b);
  };
  try {
    Object.defineProperty(navigator, 'clipboard', { configurable: true,
      value: { writeText: function (t) { post({ cmd: 'copy', text: String(t) }); return Promise.resolve(); } } });
  } catch (e) {}

  document.addEventListener('DOMContentLoaded', function () {
    // flashing stays on the computer
    var st = document.createElement('style');
    st.textContent = '#tabFw { display: none !important; }';
    document.head.appendChild(st);
    // the app keeps the zoom of each view
    var tabs = ['tabEditor', 'tabOver', 'tabConfig', 'tabLib'].map(function (id) { return document.getElementById(id); }).filter(Boolean), shown = '';
    function view() {
      var on = tabs.find(function (t) { return t.classList.contains('on'); });
      if (!on || on.id === shown) return;
      var first = !shown;
      if (!first) scales[shown] = scale() > 1.01 ? scale() : 1;
      var name = shown = on.id; asked = 0; sure = '';
      post({ cmd: 'view', name: name });
      if (first) return;
      // The view changes at once, its zoom a little later: out of sight until both fit. Not needed where both are at normal size.
      if (scales[name] !== 1 || scale() > 1.01) {
        document.body.style.opacity = '0';
        covered(name, ++cover, 90);
      }
      requestAnimationFrame(function () { requestAnimationFrame(function () { if (shown === name) post({ cmd: 'settle' }); }); });
    }
    var scales = {}, cover = 0, asked = 0, sure = '';
    function scale() { return window.visualViewport ? visualViewport.scale : 1; }
    function uncover() { cover++; document.body.style.opacity = ''; }
    // In case the app never answers. Counted in pictures: after a standstill a clock would show the view too early.
    function covered(name, mine, left) {
      if (cover !== mine || shown !== name) return;
      if (left) requestAnimationFrame(function () { covered(name, mine, left - 1); }); else uncover();
    }
    // The zoom has arrived in the page: ask the app once more. The question reaches it after every picture from before,
    // and those are what puts the old zoom back. Only if the zoom was still there then, it stays.
    zoomed = function (v, kept) {
      var name = shown, left = 24, fits = 0;
      scales[name] = v > 1.01 ? v : 1;
      if (sure === name && kept && Math.abs(scale() - v) < 0.02) { uncover(); return; }
      (function look() {
        if (shown !== name) return;
        fits = Math.abs(scale() - v) < 0.02 ? fits + 1 : 0;
        if (fits < 3 && --left > 0) { requestAnimationFrame(look); return; }
        if (++asked > 6) { uncover(); return; }
        sure = fits < 3 ? '' : name;
        post({ cmd: 'settle' });
      })();
    };
    tabs.forEach(function (t) { new MutationObserver(view).observe(t, { attributes: true, attributeFilter: ['class'] }); });
    view();
    // the page's port hints talk about browsers
    var h = document.getElementById('midiHint'), hint = 'No TD-3 found. Switch it on and connect it with the USB camera adapter.';
    if (h) new MutationObserver(function () { if (h.textContent && h.textContent !== hint) h.textContent = hint; })
      .observe(h, { childList: true, characterData: true, subtree: true });
  });
})();
