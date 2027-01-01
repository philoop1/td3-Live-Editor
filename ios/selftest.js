// Only with the launch argument -selftest (GitHub's simulator, with a made-up TD-3 in App.swift).
(function () {
  var errors = [];
  addEventListener('error', function (e) { errors.push(String(e.message) + ' @' + e.lineno); });
  addEventListener('unhandledrejection', function (e) { errors.push('promise: ' + (e.reason && e.reason.message || e.reason)); });
  var wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  addEventListener('load', async function () {
    var r = { errors: errors, at: 'start' };      // at: how far it came, for the report of an error
    try {
      await wait(4000);
      // the first start on a cold simulator takes longer: wait for the TD-3, not for a fixed time
      for (var k = 0; k < 120 && !(S.input && S.output); k++) await wait(250);
      r.waited = 4000 + k * 250;
      r.at = 'patterns';
      r.input = S.input ? S.input.name : null; r.output = S.output ? S.output.name : null;
      r.firmware = document.getElementById('fwState').textContent;
      var n = 0, t0 = performance.now();
      for (var p = 0; p < 16; p++) { var d = await fetchSlot(0, p); if (d.length === 123 && d[9] === p) n++; }
      r.dumps = n; r.msPerDump = Math.round((performance.now() - t0) / 16);
      r.at = 'page';
      localStorage.setItem('selftest', 'x'); r.storage = localStorage.getItem('selftest') === 'x';
      r.firmwareTabHidden = getComputedStyle(document.getElementById('tabFw')).display === 'none';
      r.long = LEN_MAX === 128 && !document.getElementById('partBox').hidden;
      r.width = innerWidth; r.overflow = document.documentElement.scrollWidth - innerWidth;
      r.dialogs = confirm('test') === true && prompt('test', 'abc') === 'abc';
      // another app sends its clock to "TD-3 Editor", the page takes it as Sync in
      var pick = function (id) {
        var s = document.getElementById(id), o = Array.from(s.options).find(function (x) { return x.textContent === 'Other iPad apps'; });
        if (o) { s.value = o.value; s.dispatchEvent(new Event('change')); } return !!o;
      };
      r.at = 'sync';
      r.syncPorts = pick('syncSel') && pick('syncOutSel');
      r.syncOnly = Array.from(document.getElementById('clockOutSel').options).some(function (x) { return x.textContent === 'Other iPad apps: sync'; });
      window.webkit.messageHandlers.td3.postMessage({ cmd: 'testclock' });
      await wait(3000);
      r.bpm = S.sync ? S.sync.tempo.bpm(performance.now()) : null; r.running = !!(S.sync && S.sync.in.run);
      r.clockIn = document.getElementById('syncState').textContent;
      await wait(1500);
      // Ableton Link with a second one in the same app: they find each other, share the tempo, and Play starts on the 1
      var tell = function (o) { window.webkit.messageHandlers.td3.postMessage(o); };
      r.at = 'link';
      tell({ cmd: 'testlink', bpm: 111 });
      document.getElementById('tempoLink').click();
      for (var w = 0; w < 60 && !(LK && LK.peers); w++) await wait(250);
      r.linkPeers = LK && LK.peers;
      tell({ cmd: 'testlink', bpm: 133 }); await wait(1500);
      r.linkBpm = Number(document.getElementById('bpm').value);
      if (LK) {
        document.getElementById('playBtn').click(); await wait(4500);
        r.linkOff = player && player.loops.length ? Math.max.apply(null, player.loops.map(function (l) { var b = LK.at(l.t0) / 4; return Math.abs(b - Math.round(b)) * 4 * 60000 / LK.bpm; })) : null;   // ms beside the 1
        r.linkText = document.getElementById('syncState').textContent;
        if (player) document.getElementById('playBtn').click();
      }
      tell({ cmd: 'testlink', bpm: 0 });
      document.getElementById('tempoExt').click();
      download('selftest.syx', new Uint8Array([0xF0, 1, 2, 0xF7]));
      await wait(1000);
      r.at = 'zoom';
      // each view keeps its own zoom
      var zoom = async function (v) { window.webkit.messageHandlers.td3.postMessage(v ? { cmd: 'testzoom', v: v } : { cmd: 'testzoom' }); await wait(v ? 2500 : 300); return Math.round(window.__zoom * 100) / 100; };
      // Frame by frame: once the new view can be seen, its zoom must no longer change. A busy test machine can stop
      // everything for seconds. Then the round is repeated; the report shows whether the page alone stood or the app too.
      var stood = false;
      var go = async function (id) {
        await zoom();               // the app's longest standstill counts from here
        var seen = [], t0 = performance.now(), last = t0, gap = 0, dark = 0;
        document.getElementById(id).click();
        while (performance.now() - t0 < 1500) {
          await new Promise(requestAnimationFrame);
          var now = performance.now(); gap = Math.max(gap, now - last); last = now;
          if (document.body.style.opacity === '0') dark = now - t0; else seen.push(visualViewport.scale);
        }
        var jump = Math.max.apply(null, seen) - Math.min.apply(null, seen);
        var z = await zoom();
        if (gap > 400 || window.__stood > 1.4) { stood = true; r.jumpStood = Math.max(r.jumpStood || 0, jump); r.stood.push(id + ': page ' + Math.round(gap) + ' ms, app ' + Math.round(window.__stood * 1000) + ' ms'); }
        else { r.jump = Math.max(r.jump || 0, jump); r.dark = Math.max(r.dark || 0, Math.round(dark)); }
        return z;
      };
      r.stood = [];
      for (r.rounds = 1; r.rounds <= 6; r.rounds++) {
        stood = false; r.dark = 0;
        r.zooms = [await go('tabEditor')]; await zoom(1.2);
        r.zooms.push(await go('tabOver')); await zoom(1.4);
        r.zooms.push(await go('tabEditor'), await go('tabConfig'), await go('tabOver'), await go('tabEditor'));
        // dark: back in sight well before go() stops looking (1500 ms). GitHub's simulator needs 1100 to 1250
        // later rounds and runs start with what the one before left; a round that stood may have left the first two otherwise
        r.zoomOk = !stood && r.jump < 0.02 && r.dark > 0 && r.dark < 1400 && r.zooms.slice(2).join() === '1.2,1,1.4,1.2'
          && [1, 1.2].indexOf(r.zooms[0]) >= 0 && [1, 1.4].indexOf(r.zooms[1]) >= 0;
        if (r.zoomOk) break;      // the machine can stand still while a zoom is kept, too; a jump counts from every change without a standstill
      }
      r.at = 'end';
    } catch (e) { errors.push('test (' + r.at + '): ' + e.message); }
    window.webkit.messageHandlers.td3.postMessage({ cmd: 'selftest', json: JSON.stringify(r) });
    if (window.__play) {                    // the page's own Play: 8 notes a second, for keeper.js
      var x = document.getElementById('syncSel'); x.value = ''; x.dispatchEvent(new Event('change'));
      S.edit = TD3.emptyPattern(16);
      S.edit.steps.forEach(function (s, i) { s.mode = 'note'; s.note = 36 + i; });
      document.getElementById('bpm').value = 120;
      if (!player) startPlay();
      return;
    }
    // ten notes a second from now on: selftest.sh counts them while another app is in front
    var out = Array.from((await navigator.requestMIDIAccess()).outputs.values()).find(function (o) { return o.name === 'Other iPad apps'; });
    if (out) setInterval(function () { out.send([0x90, 36, 1], performance.now() + 50); out.send([0x80, 36, 0], performance.now() + 80); }, 100);
  });
})();
