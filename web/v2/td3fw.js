// TD-3 firmware tab (web/v2): checks an update .syx, applies the plus patch and flashes over
// Web MIDI. Ports of firmware/td3fw.py (decode/encode), firmware/patch/mkpatch.py (apply) and
// firmware/flash.py (the protocol, same as rv0's flasher).
//
// Hard rules: flash only after the user confirmed; never send 7D, 50, 5C (or 58); 03 30 only inside
// the flash flow; flash only files whose size and checksum are right; the plus patch is applied only
// to rv0's exact image (base sha256) and the result is checked (result sha256). Behringer's and rv0's
// firmware are never shipped: the user loads rv0's file, the patch JSON holds only our bytes.
(function (root) {
  'use strict';
  const PREFIX = [0xF0, 0x00, 0x20, 0x32, 0x00, 0x01, 0x0A];
  const BASE = 0x08002800;
  const hx = a => Array.from(a, x => x.toString(16).padStart(2, '0').toUpperCase()).join(' ');

  // ---------------------------------------------------------------- .syx <-> image (td3fw.py)
  function frames(data) {
    const out = []; let at = 0;
    for (;;) {
      const s = data.indexOf(0xF0, at); if (s < 0) return out;
      const e = data.indexOf(0xF7, s); if (e < 0) throw new Error('unterminated SysEx');
      out.push(data.subarray(s, e + 1)); at = e + 1;
    }
  }
  const le7 = (f, o) => f[o] | (f[o + 1] << 7) | (f[o + 2] << 14) | (f[o + 3] << 21);
  const isTd3 = f => f.length > 8 && PREFIX.every((b, i) => f[i] === b);
  function parse(data) {
    const fr = frames(data);
    if (!fr.length || !fr.every(isTd3)) throw new Error('not a TD-3 SysEx file');
    const hdr = fr.filter(f => f[7] === 0x0A), blocks = fr.filter(f => f[7] === 0x0B);
    if (hdr.length !== 1 || hdr.length + blocks.length !== fr.length) throw new Error('not a TD-3 firmware update file');
    blocks.forEach((f, i) => { if ((f[9] | (f[10] << 7)) !== i) throw new Error(`frame ${i} out of order`); });
    return { hdr: hdr[0], blocks, all: fr };
  }
  function headerInfo(h) {
    let text = ''; for (let i = 17; i < h.length - 4; i++) text += String.fromCharCode(h[i] || 32);
    return { size: le7(h, 9), sum: le7(h, 13), text: text.trim(),
      version: Array.from(h.subarray(h.length - 4, h.length - 1)).join('.') };
  }
  function decode(data) {
    const { hdr, blocks } = parse(data);
    const info = headerInfo(hdr);
    let n = 0; for (const f of blocks) n += (f.length - 14) >> 1;
    const img = new Uint8Array(n); let k = 0;
    for (const f of blocks) for (let i = 13; i < f.length - 1; i += 2) img[k++] = (((f[i] >> 2) & 15) << 4) | ((f[i + 1] >> 2) & 15);
    if (img.length !== info.size) throw new Error(`size mismatch: header ${info.size}, data ${img.length}`);
    if (checksum(img) !== info.sum) throw new Error('checksum mismatch');
    return { img, info };
  }
  function checksum(img) { let s = 0; for (const b of img) s = (s + b) % 0x10000000; return s; }
  // rv0's encode(): header + frames from the template, payload bits replaced, filler bits (0x43) kept
  function encode(template, img) {
    const { hdr, blocks } = parse(template);
    const per = (blocks[0].length - 14) >> 1;
    const nfr = Math.ceil(img.length / per);
    const total = checksum(img);
    const nh = Uint8Array.from(hdr);
    for (let k = 0; k < 4; k++) { nh[9 + k] = (img.length >> (7 * k)) & 0x7F; nh[13 + k] = (total >> (7 * k)) & 0x7F; }
    const out = [nh];
    for (let k = 0; k < nfr; k++) {
      const n = Math.min(per, img.length - k * per);
      const alt = blocks[k % (blocks.length - 1)];
      const tpl = k < blocks.length ? blocks[k] : alt;
      const g = new Uint8Array(13 + 2 * n + 1);
      g.set(tpl.subarray(0, 13));
      g[9] = k & 0x7F; g[10] = k >> 7;
      for (let i = 0; i < 2 * n; i++) g[13 + i] = 13 + i < tpl.length - 1 ? tpl[13 + i] : alt[13 + i];
      for (let i = 0; i < n; i++) {
        const b = img[k * per + i];
        g[13 + 2 * i] = (g[13 + 2 * i] & 0x43) | ((b >> 4) << 2);
        g[14 + 2 * i] = (g[14 + 2 * i] & 0x43) | ((b & 15) << 2);
      }
      g[g.length - 1] = 0xF7;
      out.push(g);
    }
    const res = new Uint8Array(out.reduce((a, f) => a + f.length, 0)); let at = 0;
    for (const f of out) { res.set(f, at); at += f.length; }
    return res;
  }
  async function sha256(bytes) {
    if (!(root.crypto && root.crypto.subtle)) throw new Error('this page needs https (or 127.0.0.1) for the sha256 check');
    const d = await root.crypto.subtle.digest('SHA-256', bytes);
    return hx(new Uint8Array(d)).replace(/ /g, '').toLowerCase();
  }
  // ---------------------------------------------------------------- plus patch (mkpatch.apply)
  async function applyPatch(base, patch) {
    if (!patch || patch.format !== 'td3-plus-patch' || patch.version !== 1) throw new Error('unknown patch format');
    if (await sha256(base) !== patch.base.sha256) throw new Error('this is not the firmware file the patch was made for (rv0\'s n0nx0xed 30.3.0)');
    const img = new Uint8Array(patch.result.size);
    img.set(base.subarray(0, Math.min(base.length, img.length)));
    for (const [off, h] of patch.runs) {
      if (off < 0 || off + h.length / 2 > img.length) throw new Error('patch run outside the image');
      for (let i = 0; i < h.length; i += 2) img[off + i / 2] = parseInt(h.slice(i, i + 2), 16);
    }
    if (await sha256(img) !== patch.result.sha256) throw new Error('patched image does not match the patch\'s result');
    return img;
  }
  // a loaded file: decoded and checked (size + checksum), its sha256s and frames
  async function describe(data, name) {
    const { img, info } = decode(data);
    return { name, data, img, info, frames: parse(data).all, shaFile: await sha256(data), shaImg: await sha256(img) };
  }
  // rv0's file + patch -> the plus .syx, re-decoded as a check
  async function buildPlus(rv0Data, patch) {
    const { img: base } = decode(rv0Data);
    const img = await applyPatch(base, patch);
    const syx = encode(rv0Data, img);
    const back = decode(syx).img;
    if (back.length !== img.length || back.some((b, i) => b !== img[i])) throw new Error('round trip failed');
    return syx;
  }

  // ---------------------------------------------------------------- protocol (flash.py)
  // The flasher builds its own messages. 7D, 50, 5C, 58 are never sent; 03 30 only by flashRun.
  function fwMsg(body) {
    const c = body[0];
    if (c === 0x7D || c === 0x50 || c === 0x5C || c === 0x58) throw new Error('refused: command ' + hx([c]));
    return [...PREFIX, ...body, 0xF7];
  }
  const UPDATE = Object.freeze([...PREFIX, 0x03, 0x30, 0xF7]);
  class Fail extends Error {}
  // io: { connect(): Promise<bool>, close(), send(bytes), recv(ms): Promise<bytes|null>, sleep(ms) }
  async function request(io, bytes, reply, ms) {
    io.send(bytes);
    const end = Date.now() + ms;
    for (;;) {
      const r = await io.recv(Math.max(0, end - Date.now()));
      if (!r) return null;
      if (isTd3(r) && r[7] === reply) return r;
    }
  }
  async function mode(io, ms = 1000) { const r = await request(io, fwMsg([0x02]), 0x03, ms); return r ? r[8] : null; }
  async function version(io) { const r = await request(io, fwMsg([0x08, 0x00]), 0x09, 1000); return r ? Array.from(r.subarray(9, 12)) : null; }
  // all 64 patterns (77 g p -> 78 g p …), 3 tries each; the replies as they came (same as the app's backup)
  async function backupRun(io, say) {
    const out = [];
    for (let g = 0; g < 4; g++) {
      for (let p = 0; p < 16; p++) {
        let r = null;
        for (let t = 0; t < 3 && !r; t++) {
          r = await request(io, fwMsg([0x77, g, p]), 0x78, 2000);
          if (r && (r[8] !== g || r[9] !== p)) r = null;
        }
        if (!r) throw new Fail(`no reply while backing up group ${g + 1} pattern ${p + 1}`);
        out.push(Array.from(r)); await io.sleep(20);
      }
      say(`  group ${['I', 'II', 'III', 'IV'][g]} backed up`);
    }
    return out;
  }
  // wait until the TD-3 is back on USB in the wanted mode (00 firmware, 31 update mode)
  async function reconnect(io, want, o) {
    io.close();
    await io.sleep(o.rebootWait);
    const end = Date.now() + o.reconnectMs;
    for (;;) {
      try { if (await io.connect() && await mode(io, 800) === want) return true; } catch (e) { if (e instanceof Fail) throw e; /* port not ready */ }
      if (Date.now() > end) return false;
      await io.sleep(700);
    }
  }
  const FLASH_DEFAULTS = { rebootWait: 1500, reconnectMs: 60000, gap: 100, ackMs: 5000 };
  async function flashRun(io, frames, say, progress, opts) {
    const o = Object.assign({}, FLASH_DEFAULTS, opts);
    const m = await mode(io, 2000);
    if (m == null) throw new Fail('The TD-3 does not answer. Is it switched on and connected by USB?');
    if (m === 0x00) {
      say('The TD-3 restarts into update mode …');
      if (!await request(io, UPDATE, 0x01, 2000)) throw new Fail('The TD-3 did not confirm the restart.');
      if (!await reconnect(io, 0x31, o)) throw new Fail('The TD-3 did not come back in update mode. Unplug and replug USB, then press Flash again – it continues in update mode.');
    } else if (m !== 0x31) throw new Fail('Unexpected reply to the mode request: 0x' + m.toString(16));
    say('The TD-3 is in update mode.');
    if (!await request(io, UPDATE, 0x01, 2000)) throw new Fail('The TD-3 did not confirm the start in update mode. Press Flash again.');
    await io.sleep(o.gap);
    const n = frames.length;
    for (let i = 0; i < n; i++) {
      const f = frames[i];
      if (!isTd3(f) || (f[7] !== 0x0A && f[7] !== 0x0B)) throw new Fail(`block ${i + 1} is not a firmware block`);
      const r = await request(io, f, 0x01, o.ackMs);
      if (!r) throw new Fail(`No reply to block ${i + 1} of ${n}. The TD-3 stays in update mode: press Flash again.`);
      if (r[8] !== 0 || r[9] !== 0) throw new Fail(`The TD-3 rejected block ${i + 1} (reply ${hx(r.subarray(7, r.length - 1))}).`);
      if (progress) progress(i + 1, n);
      await io.sleep(o.gap);
    }
    say(`Done: all ${n} blocks sent and confirmed. The TD-3 starts the new firmware now.`);
  }
  // after the flash: wait for the new firmware, then write the backed-up patterns back (78 -> 01)
  async function writeBack(io, dumps, say, opts) {
    const o = Object.assign({}, FLASH_DEFAULTS, opts);
    if (!await reconnect(io, 0x00, o)) throw new Fail('The TD-3 did not come back after the flash – patterns not written back (the backup file has them).');
    let k = 0;
    for (const d of dumps) {
      const r = await request(io, Uint8Array.from(d), 0x01, 2000);
      if (!r || r[8] !== 0) throw new Fail(`writing pattern ${k + 1} back failed – the backup file has them all`);
      k++; await io.sleep(20);
    }
    say(`  ${k} patterns written back`);
  }

  const api = { PREFIX, BASE, hx, frames, parse, headerInfo, decode, encode, checksum, sha256, applyPatch, describe, buildPlus,
    fwMsg, Fail, request, mode, version, backupRun, flashRun, writeBack, FLASH_DEFAULTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.TD3FW = Object.assign(root.TD3FW || {}, api);

  // ---------------------------------------------------------------- the tab (browser only)
  if (typeof document === 'undefined') return;
  const RV0_PAGE = 'https://td-3-n0nx0xed.rv0.be/';
  const MANUAL = 'https://github.com/philoop1/td3-Live-Editor/blob/main/firmware/MANUAL.md';
  const PATCH_URL = 'patches/plus-stage7i.json';
  let env = null;            // from index.html: midi(), hold(on), download(name, bytes), status()
  const F = { rv0: null, other: null, patch: null, busy: false, inbox: [], wake: null, port: null };
  const $ = id => document.getElementById(id);

  // Web MIDI io for the flash protocol: the TD-3's ports found by name (they come back with new
  // objects after the reboot into update mode)
  const io = {
    async connect() {
      const m = env.midi(); if (!m) return false;
      const ins = [...m.inputs.values()].filter(p => /td-?3/i.test(p.name) && p.state === 'connected');
      const outs = [...m.outputs.values()].filter(p => /td-?3/i.test(p.name) && p.state === 'connected');
      // two TD-3s on USB: which one would be flashed is a guess – refuse
      if (outs.length > 1 || ins.length > 1) throw new Fail('More than one TD-3 is connected. Unplug all but the one to flash, then press Flash again.');
      const inp = ins[0], out = outs[0];
      if (!inp || !out) return false;
      if (F.port && F.port.inp !== inp) io.close();
      if (!F.port) {
        await inp.open();
        const h = e => { if (e.data[0] === 0xF0) { F.inbox.push(e.data); if (F.wake) F.wake(); } };
        inp.addEventListener('midimessage', h);
        F.port = { inp, out, h };
      } else F.port.out = out;
      return true;
    },
    close() { if (F.port) { try { F.port.inp.removeEventListener('midimessage', F.port.h); } catch (e) {} F.port = null; } F.inbox = []; },
    send(b) { if (!F.port) throw new Fail('no TD-3 port'); F.port.out.send(Array.from(b)); },
    recv(ms) {
      if (F.inbox.length) return Promise.resolve(F.inbox.shift());
      return new Promise(res => {
        const t = setTimeout(() => { F.wake = null; res(null); }, ms);
        F.wake = () => { clearTimeout(t); F.wake = null; res(F.inbox.shift() || null); };
      });
    },
    sleep: ms => new Promise(r => setTimeout(r, ms)),
  };
  function say(t, cls) {
    const l = $('fwLog'); if (!l) return;
    const d = document.createElement('div'); d.textContent = t; if (cls) d.className = cls;
    l.appendChild(d); l.scrollTop = l.scrollHeight;
  }
  const short = s => s.slice(0, 12) + '…';
  function isStock(v) { return v && v[0] === 1; }
  function target() {                       // what would be flashed: {name, data, frames, sha, version}
    if ($('fwSrcOther').checked) return F.other && { name: F.other.name, data: F.other.data, frames: F.other.frames, sha: F.other.shaFile, version: F.other.info.version };
    if (!F.rv0) return null;
    if ($('fwPlus').checked && F.plus) return { name: F.rv0.name.replace(/\.syx$/i, '') + '-plus.syx', data: F.plus.data, frames: F.plus.frames, sha: F.plus.shaFile, version: '30.3.0', plus: true };
    return { name: F.rv0.name, data: F.rv0.data, frames: F.rv0.frames, sha: F.rv0.shaFile, version: '30.3.0' };   // rv0 kept Behringer's header text ("TD-3 1.3.7")
  }
  function render() {
    const s = env.status();
    $('fwTabState').textContent = 'TD-3: ' + (s.version ? s.version + (s.plus ? ' plus' : '') : 'no reply');
    $('fwRv0State').textContent = F.rv0 ? `checked: rv0's n0nx0xed 30.3.0, image ${F.rv0.img.length} bytes, sha256 ${short(F.rv0.shaImg)}` : 'not loaded';
    $('fwOtherState').textContent = F.other ? `checked: ${F.other.name} – ${F.other.info.text} ${F.other.info.version}, image ${F.other.img.length} bytes, sha256 ${short(F.other.shaFile)} (flashed unchanged)` : 'not loaded';
    $('fwPlus').disabled = !F.plus; $('fwUnchanged').disabled = !F.rv0;
    $('fwPlusName').textContent = F.patch ? F.patch.name.replace(/^n0nx0xed 30\.3\.0 /, '') : 'patch not loaded';
    $('fwSrcRv0').disabled = !F.rv0; $('fwSrcOther').disabled = !F.other;
    const t = target();
    $('fwGo').disabled = F.busy || !t;
    $('fwTarget').textContent = t ? `${t.name} · ${t.frames.length} blocks · sha256 ${short(t.sha)}` : 'load a firmware file first';
    for (const id of ['fwRv0Btn', 'fwOtherBtn', 'fwBackup', 'fwWriteBack', 'fwPlus', 'fwUnchanged', 'fwSrcRv0', 'fwSrcOther']) if (F.busy) $(id).disabled = true;
    if (!F.busy) { $('fwRv0Btn').disabled = $('fwOtherBtn').disabled = $('fwBackup').disabled = $('fwWriteBack').disabled = false; }
  }
  function suggestWriteBack() {             // stock 1.3.7 -> n0nx0xed / plus: n0nx0xed converts the patterns itself
    const s = env.status(), t = target();
    $('fwWriteBack').checked = !!(t && isStock(s.ver) && !/^1\./.test(t.version));
  }
  async function loadPatch() {
    try { const r = await fetch(PATCH_URL, { cache: 'no-store' }); F.patch = await r.json(); }
    catch (e) { F.patch = null; say('plus patch could not be loaded (' + e.message + ')', 'bad'); }
  }
  async function readFile(input) {
    const f = input.files[0]; input.value = '';
    return f ? { name: f.name, data: new Uint8Array(await f.arrayBuffer()) } : null;
  }
  async function onRv0() {
    const f = await readFile($('fwRv0File')); if (!f) return;
    try {
      const d = await describe(f.data, f.name);
      if (!F.patch) await loadPatch();
      if (!F.patch || d.shaImg !== F.patch.base.sha256) {
        say(`${f.name}: valid firmware file, but not rv0's n0nx0xed 30.3.0 (image sha256 ${short(d.shaImg)}). Load it with "other .syx" to flash it unchanged.`, 'bad');
        return;
      }
      F.rv0 = d; F.plus = await describe(await buildPlus(f.data, F.patch), 'plus');
      say(`${f.name}: rv0's n0nx0xed 30.3.0, checked. Plus build: ${F.plus.frames.length} blocks, sha256 ${short(F.plus.shaFile)}.`, 'ok');
      $('fwSrcRv0').checked = true; $('fwPlus').checked = true;
    } catch (e) { say(`${f.name}: ${e.message} – not flashed`, 'bad'); }
    suggestWriteBack(); render();
  }
  async function onOther() {
    const f = await readFile($('fwOtherFile')); if (!f) return;
    try {
      F.other = await describe(f.data, f.name);
      say(`${f.name}: ${F.other.info.text} ${F.other.info.version}, size and checksum right, sha256 ${short(F.other.shaFile)}.`, 'ok');
      $('fwSrcOther').checked = true;
    } catch (e) { say(`${f.name}: ${e.message} – not flashed`, 'bad'); }
    suggestWriteBack(); render();
  }
  async function go() {
    const t = target(); if (!t || F.busy) return;
    const backup = $('fwBackup').checked, back = $('fwWriteBack').checked && backup;
    if (!confirm(`Flash ${t.name} to the TD-3?\n\n${t.frames.length} blocks, sha256 ${t.sha.slice(0, 16)}…` +
      (backup ? '\nAll 64 patterns are backed up first (download).' : '\nNo pattern backup.') +
      (back ? '\nThe patterns are written back after the flash.' : '') +
      '\n\nFlash at your own risk.\nDo not unplug the TD-3 while it flashes. If it stops halfway, press Flash again: update mode stays reachable.')) return;
    F.busy = true; env.hold(true); render();
    $('fwBar').style.width = '0%'; $('fwProg').textContent = '';
    let dumps = null;
    try {
      if (!await io.connect()) throw new Fail('No TD-3 among the MIDI ports. Is it plugged in? Another program may hold it.');
      F.inbox = [];
      const m = await mode(io, 2000);
      if (m == null) throw new Fail('The TD-3 does not answer. Is it switched on and connected by USB?');
      if (m === 0x00) {
        const v = await version(io); say('TD-3 runs firmware ' + (v ? v.join('.') : '?'));
        if (backup) {
          say('Backing up all 64 patterns …');
          dumps = await backupRun(io, say);
          const n = new Date(), p = x => String(x).padStart(2, '0');
          env.download(`TD-3_patterns_backup_${n.getFullYear()}-${p(n.getMonth() + 1)}-${p(n.getDate())}-${p(n.getHours())}-${p(n.getMinutes())}-${p(n.getSeconds())}.syx`, Uint8Array.from(dumps.flat()));
          say('Backup saved (download).', 'ok');
        }
      } else say('The TD-3 is already in update mode (patterns cannot be backed up there).');
      await flashRun(io, t.frames, say, (i, n) => { $('fwBar').style.width = (100 * i / n).toFixed(1) + '%'; $('fwProg').textContent = `${i} / ${n}`; });
      say('Flash done.', 'ok');
      if (back && !dumps) say('Patterns not written back: there is no backup from this run (the TD-3 was in update mode).');
      if (back && dumps) { say('Waiting for the new firmware, then writing the patterns back …'); await writeBack(io, dumps, say); say('Patterns written back.', 'ok'); }
    } catch (e) { say('ERROR: ' + e.message, 'bad'); }
    io.close(); F.busy = false; env.hold(false); render();
  }
  function init(e) {
    env = e;
    const v = $('fwView'); if (!v) return;
    v.innerHTML = `
    <style>
      #fwView .fwBox { border: 1px solid var(--line, #3a4456); border-radius: 8px; padding: 10px 14px; margin: 10px 0; }
      #fwView h3 { margin: 0 0 8px; font-size: 15px; }
      #fwView .row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin: 6px 0; }
      #fwView .note { color: var(--text); opacity: .85; font-size: 13px; }
      #fwView #fwLog { font: 13px/1.5 ui-monospace, Consolas, monospace; max-height: 260px; overflow: auto; background: rgba(0,0,0,.25); padding: 8px; border-radius: 6px; white-space: pre-wrap; }
      #fwView #fwLog .ok { color: var(--good, #7ddc8b); } #fwView #fwLog .bad { color: var(--bad, #ff8080); }
      #fwView .fwTrack { width: 320px; height: 14px; border: 1px solid #c8ced8; border-radius: 7px; background: #c8ced8; overflow: hidden; }
      #fwView #fwBar { height: 100%; width: 0%; background: var(--good, #7ddc8b); transition: width .1s; }
      #fwView .fwFeat ul { margin: 4px 0 6px; padding-left: 20px; } #fwView .fwFeat li { margin: 2px 0; }
      #fwView a { color: var(--accent, #8fc3ff); }
    </style>
    <div class="row"><b id="fwTabState">TD-3: –</b>
      <span class="note">Manual of the plus features: <a href="${MANUAL}" target="_blank" rel="noopener">firmware/MANUAL.md</a></span></div>
    <div class="fwBox"><h3>1 · Firmware file</h3>
      <div class="row"><label><input type="radio" name="fwSrc" id="fwSrcRv0" checked disabled></label>
        <button id="fwRv0Btn">Load rv0's n0nx0xed 30.3.0 …</button><input id="fwRv0File" type="file" accept=".syx" hidden>
        <span id="fwRv0State">not loaded</span></div>
      <div class="row" style="margin-left:28px">
        <label><input type="radio" name="fwVar" id="fwUnchanged" disabled> unchanged (n0nx0xed 30.3.0)</label>
        <label><input type="radio" name="fwVar" id="fwPlus" checked disabled> with plus patch (<span id="fwPlusName">–</span>)</label></div>
      <div class="note fwFeat" style="margin-left:28px"><b>What plus adds to n0nx0xed 30.3.0:</b>
        <ul>
          <li><b>Pattern chains of up to 8</b> in play mode – link patterns as usual (hold the first pattern key, press the last, e.g. 1 + 8). n0nx0xed limits chains to 4 – plus brings 8 back.</li>
          <li><b>Random pattern:</b> hold Clear, press Start – new notes, accents and slides; length and triplets stay, the sequencer does not start.</li>
          <li><b>Extras page</b> (write mode while running, Triplet key): probability, random step, play direction (forward / reverse / random).</li>
          <li><b>Program Change 0–63</b> selects group, A/B and pattern, over USB and DIN, also while running (switches at the pattern end), on by default – switch in Config.</li>
          <li><b>Transpose by MIDI note</b> while running (C = 0 … B = +11), off by default – switch in Config.</li>
          <li><b>Live editing from this app:</b> a written pattern is heard at once, transpose 0…+12 from the editor, the playing step and pattern are read back.</li>
        </ul>
        <b>Removed to make room:</b> Poly Chain (SynthTribe still connects), and filling all 64 patterns with random data on a blank EEPROM.<br>
        Get rv0's file from <a href="${RV0_PAGE}" target="_blank" rel="noopener">rv0's page</a> – this app ships only the plus bytes, never the firmware.
        Details: <a href="${MANUAL}" target="_blank" rel="noopener">manual</a>.</div>
      <div class="row"><label><input type="radio" name="fwSrc" id="fwSrcOther" disabled></label>
        <button id="fwOtherBtn">Load other .syx …</button><input id="fwOtherFile" type="file" accept=".syx" hidden>
        <span id="fwOtherState">not loaded</span></div>
      <div class="note" style="margin-left:28px">e.g. Behringer 1.3.7 – flashed unchanged after the size and checksum check.</div>
    </div>
    <div class="fwBox"><h3>2 · Patterns</h3>
      <div class="row"><label><input type="checkbox" id="fwBackup" checked> back up all 64 patterns first (download)</label></div>
      <div class="note" style="margin-left:24px">The backup is saved like any download, as <code>TD-3_patterns_backup_&lt;date-time&gt;.syx</code> in your browser's download folder.
        Tip: make a folder for your TD-3 backups (e.g. Documents\\TD-3 backups) and either move the file there or let the browser ask where to save
        (browser settings → Downloads → "Ask where to save each file"). To restore: Patterns tab → Load all.</div>
      <div class="row"><label><input type="checkbox" id="fwWriteBack"> write them back after the flash</label>
        <span class="note">(ticked when coming from 1.3.7: n0nx0xed converts them to its own format)</span></div>
    </div>
    <div class="fwBox"><h3>3 · Flash</h3>
      <div class="row"><button id="fwGo" disabled>⬆ Flash</button><span id="fwTarget"></span></div>
      <div class="row"><div class="fwTrack"><div id="fwBar"></div></div><span id="fwProg"></span></div>
      <div class="note" style="color:var(--warn, #ffcf6b)"><b>Flash at your own risk.</b> n0nx0xed and plus are unofficial firmware, not from Behringer. Back up your patterns first.</div>
      <div class="note">While it flashes the other tabs send nothing. If it stops halfway, press Flash again: the bootloader is never touched, update mode stays reachable.</div>
      <div id="fwLog"></div>
    </div>`;
    $('fwRv0Btn').onclick = () => $('fwRv0File').click(); $('fwRv0File').onchange = onRv0;
    $('fwOtherBtn').onclick = () => $('fwOtherFile').click(); $('fwOtherFile').onchange = onOther;
    for (const id of ['fwSrcRv0', 'fwSrcOther', 'fwPlus', 'fwUnchanged']) $(id).onchange = () => { suggestWriteBack(); render(); };
    $('fwGo').onclick = go;
    loadPatch().then(render);
    render();
  }
  function shown() { if (env) { render(); } }
  Object.assign(root.TD3FW, { init, shown, busy: () => F.busy, io });
})(typeof globalThis !== 'undefined' ? globalThis : this);
