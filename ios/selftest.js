// Only with the launch argument -selftest (GitHub's simulator, with a made-up TD-3 in App.swift).
(function () {
  var errors = [];
  addEventListener('error', function (e) { errors.push(String(e.message) + ' @' + e.lineno); });
  addEventListener('unhandledrejection', function (e) { errors.push('promise: ' + (e.reason && e.reason.message || e.reason)); });
  var wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  addEventListener('load', async function () {
    var r = { errors: errors };
    try {
      await wait(4000);
      r.input = S.input ? S.input.name : null; r.output = S.output ? S.output.name : null;
      r.firmware = document.getElementById('fwState').textContent;
      var n = 0, t0 = performance.now();
      for (var p = 0; p < 16; p++) { var d = await fetchSlot(0, p); if (d.length === 123 && d[9] === p) n++; }
      r.dumps = n; r.msPerDump = Math.round((performance.now() - t0) / 16);
      localStorage.setItem('selftest', 'x'); r.storage = localStorage.getItem('selftest') === 'x';
      r.firmwareTabHidden = getComputedStyle(document.getElementById('tabFw')).display === 'none';
      r.width = innerWidth; r.overflow = document.documentElement.scrollWidth - innerWidth;
      r.dialogs = confirm('test') === true && prompt('test', 'abc') === 'abc';
      // another app sends its clock to "TD-3 Editor", the page takes it as Sync in
      var pick = function (id) {
        var s = document.getElementById(id), o = Array.from(s.options).find(function (x) { return x.textContent === 'Other iPad apps'; });
        if (o) { s.value = o.value; s.dispatchEvent(new Event('change')); } return !!o;
      };
      r.syncPorts = pick('syncSel') && pick('syncOutSel');
      window.webkit.messageHandlers.td3.postMessage({ cmd: 'testclock' });
      await wait(3000);
      r.bpm = S.sync ? S.sync.tempo.bpm(performance.now()) : null; r.running = !!(S.sync && S.sync.in.run);
      r.clockIn = document.getElementById('syncState').textContent;
      await wait(1500);
      download('selftest.syx', new Uint8Array([0xF0, 1, 2, 0xF7]));
      await wait(1000);
      // each view keeps its own zoom
      var zoom = async function (v) { window.webkit.messageHandlers.td3.postMessage(v ? { cmd: 'testzoom', v: v } : { cmd: 'testzoom' }); await wait(v ? 2500 : 300); return Math.round(window.__zoom * 100) / 100; };
      var go = async function (id) { 
        // frame by frame: once the new view can be seen, its zoom must no longer change
        var seen = [], t0 = performance.now(), dark = 0;
        document.getElementById(id).click();
        while (performance.now() - t0 < 1500) {
          await new Promise(requestAnimationFrame);
          if (document.body.style.opacity === '0') dark = performance.now() - t0; else seen.push(visualViewport.scale);
        }
        r.jump = Math.max(r.jump || 0, Math.max.apply(null, seen) - Math.min.apply(null, seen));
        r.dark = Math.max(r.dark || 0, Math.round(dark));
        return zoom();
      };
      r.zooms = [await go('tabEditor')]; await zoom(1.2);
      r.zooms.push(await go('tabOver')); await zoom(1.4);
      r.zooms.push(await go('tabEditor'), await go('tabConfig'), await go('tabOver'), await go('tabEditor'));
      r.zoomOk = r.jump < 0.02 && r.dark > 0 && r.dark < 450 && r.zooms.join() === (r.zooms[0] === 1 ? '1,1,1.2,1,1.4,1.2' : '1.2,1.4,1.2,1,1.4,1.2');     // later runs start with what the first one left
    } catch (e) { errors.push('test: ' + e.message); }
    window.webkit.messageHandlers.td3.postMessage({ cmd: 'selftest', json: JSON.stringify(r) });
    if (window.__play) {                    // the page's own Play: 8 notes a second, for keeper.js
      var x = document.getElementById('syncSel'); x.value = ''; x.dispatchEvent(new Event('change'));
      S.edit = TD3.emptyPattern(16);
      S.edit.steps.forEach(function (s, i) { s.mode = 'note'; s.note = 36 + i; });
      document.getElementById('syncOutNotes').checked = true; document.getElementById('bpm').value = 120;
      if (!player) startPlay();
      return;
    }
    // ten notes a second from now on: selftest.sh counts them while another app is in front
    var out = Array.from((await navigator.requestMIDIAccess()).outputs.values()).find(function (o) { return o.name === 'Other iPad apps'; });
    if (out) setInterval(function () { out.send([0x90, 36, 1], performance.now() + 50); out.send([0x80, 36, 0], performance.now() + 80); }, 100);
  });
})();
