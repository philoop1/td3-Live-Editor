// drives the sequencer patch in Max alone, see test_seq.py
inlets = 1; outlets = 5;
const res = { checks: {}, info: {} };
let cur = null, dir = '', dict = null;
const step = (note, accent) => ({ mode: note ? 'note' : 'rest', note: note || null, accent: !!accent, slide: false });
const steps = Array.from({ length: 16 }, () => step());
steps[0] = step(36, 1); steps[2] = step(48); steps[4] = step(43); steps[5] = { mode: 'tie', note: null, accent: false, slide: false }; steps[8] = step(36, 1); steps[11] = step(39);
const page = { 'td3.edit': JSON.stringify({ length: 16, triplet: false, steps }), 'td3.swing': '50', 'td3.vel': '{"a":127,"n":80}' };
function rec(p, v, t) { if (cur) res[cur].push([p, v, t]); }
const part = n => { cur = n; if (n) res[n] = []; };
const at = (s, f) => { const t = new Task(() => { try { f(); } catch (e) { res.info.error = String(e) + e.stack; post(res.info.error); } }, this); t.schedule(s * 1000); keepT.push(t); };
const keepT = [];
const unpack = s => {                                      // as in td3seq.js
  if (!s || s[0] !== '~') return s;
  const [h, ...q] = s.slice(1).split('|');
  return JSON.stringify({ length: parseInt(h, 10), triplet: /t/.test(h), steps: q.map(x => ({ mode: { n: 'note', t: 'tie', r: 'rest' }[x[0]], note: /\d/.test(x) ? parseInt(x.slice(1), 10) : null, accent: /a/.test(x), slide: /s/.test(x) })) });
};
const state = () => { const o = JSON.parse(decodeURIComponent(dict.get('state') || '{}')); for (const k of ['td3.edit', 'td3.first']) o[k] = unpack(o[k]); return o; };
const js = s => outlet(4, 'executejavascript', s);
function tdict(a, name) { dict = new Dict(name || a); }
function tpath() { }
function testout(k, v) { res.info[k] = v; }
function pageready() { res.info.ready = true; }
function here() { res.info.answers = (res.info.answers || 0) + 1; (res.info.answered = res.info.answered || []).push(Math.round((Date.now() - begun) / 100) / 10); }
const begun = Date.now();
const labs = {}; let wait = 0;
function lab(k, a, v) { labs[k] = v; if (v === 'Wait ...') wait++; }
function anything() { }
const check = (k, f) => { try { res.checks[k] = f(); } catch (e) { res.checks[k] = String(e); } };
function loadbang() {
  at(0.3, () => { const d = new Dict('x1td3state'); d.set('state', encodeURIComponent(JSON.stringify(page))); dir = this.patcher.filepath.replace(/\\/g, '/').replace(/[^/]*$/, ''); outlet(2, 'bang'); });
  at(0.6, () => { outlet(0, 'tempo', 120); outlet(0, 0); outlet(3, 'open'); });
  at(2.5, () => { part('straight'); outlet(0, 1); });
  at(8, () => { part(null); outlet(1, 'page', 'host', 0, 1, 'x' + encodeURIComponent(JSON.stringify({ mute: false, page: { 'td3.swing': '62' } }))); });
  at(8.4, () => part('swing'));
  at(13, () => { check('swing is kept for the set', () => state()['td3.swing'] === '62'); outlet(1, 'play'); });
  at(13.3, () => part('silent'));
  // as if the editor had changed the pattern to 12 steps: it no longer fits Live's bars
  const edit = e => outlet(1, 'page', 'host', 0, 1, 'x' + encodeURIComponent(JSON.stringify({ mute: false, page: { 'td3.edit': JSON.stringify(e) } })));
  at(14, () => edit({ length: 12, triplet: false, steps: steps.slice(0, 12) }));
  at(14.4, () => { part('again'); outlet(1, 'play'); });
  at(19, () => outlet(0, 0));
  at(19.3, () => edit({ length: 16, triplet: false, steps }));
  at(19.5, () => part('stopped'));
  at(20.2, () => { part('free'); outlet(1, 'play'); });
  at(25, () => outlet(1, 'play'));
  at(25.4, () => {
    part(null);
    check('Mutate and Randomize change the pattern, kept for the set', () => {
      const a = state()['td3.edit']; res.info.start = a; outlet(1, 'mutate'); const b = state()['td3.edit']; outlet(1, 'randomize'); const c = state()['td3.edit'];
      res.info.rolled = c; return a !== b && b !== c;
    });
  });
  at(25.4, () => js("var i=document.querySelector('.swg input');i.value=57;i.oninput();i.onchange()"));       // Swing moved in the editor
  at(26, () => check('Swing of the editor comes to the set', () => state()['td3.swing'] === '57' || state()['td3.swing']));
  at(25.9, () => outlet(1, 'change', 7));
  at(26.1, () => js("window.max.outlet('testout','change',RN.set.mutate.change);setTimeout(function(){RN.mode='mutate';rnUse(Object.assign({},RN.set.mutate,{change:5}))},500)"));
  at(27.15, () => check('Change: the fader comes to the editor, the editor comes to the fader', () => [res.info.change, labs.change, JSON.parse(state()['td3.rnd']).mutate.change].join() === '7,5,5' || [res.info.change, labs.change, state()['td3.rnd']].join()));
  at(26.2, () => js(`(function(){var o=function(k,v){window.max.outlet('testout',k,v)};try{o('page',encodeURIComponent(JSON.stringify(S.edit)));o('undo',H().undo.length);o('out',S.syncOut&&S.syncOut.name);
    Object.assign(S.edit.steps[1],{mode:'note',note:40});changed();download('Test.syx',new Uint8Array([240,1,2,247]));}catch(e){o('jserr',String(e))}})()`));
  at(27.2, () => {
    const n = x => JSON.stringify(JSON.parse(x).steps.map(s => [s.mode, s.mode === 'note' ? s.note : 0, !!s.accent, !!s.slide]));
    check('the editor shows what the device rolled', () => n(decodeURIComponent(res.info.page)) === n(res.info.rolled));
    check('an edit in the editor comes to the set', () => JSON.parse(state()['td3.edit']).steps[1].note === 40);
    check('files are saved, bytes right', () => { const f = new File(dir + 'Files/Test.syx', 'read'); if (!f.isopen) return 'no file'; const b = f.readbytes(4), n = f.eof; f.close(); return n === 4 && Array.from(b).join() === '240,1,2,247' || n + ': ' + b; });
      const e = () => JSON.stringify(state()['td3.edit']);
      check('Restore brings the first pattern back', () => { outlet(1, 'restore'); const x = n(state()['td3.edit']), y = n(res.info.start); return x === y || x + ' instead of ' + y; });
      check('Take: Restore brings the taken pattern back', () => { outlet(1, 'mutate'); const t = e(); outlet(1, 'taken'); outlet(1, 'mutate'); outlet(1, 'mutate'); outlet(1, 'restore'); return e() === t; });
  });
  // Auto of Mutate at 240 bpm (a bar a second): the window open, closed, open again
  let was = '', auto = null;
  const watch = new Task(() => { const e = state()['td3.edit']; if (auto && was && e !== was) res[auto].push([Date.now() - t0]); was = e; }, this);
  const t0 = Date.now(), autoPart = n => { auto = n; res[n] = []; };
  at(27.5, () => { outlet(0, 'tempo', 240); outlet(1, 'autob', 1); });
  at(27.7, () => js("window.max.outlet('testout','pageauto',MA.key!=null?1:0)"));
  at(27.4, () => js("Object.assign(VEL,{rn:true,nr:[20,40],ra:true,ar:[90,100]});save('td3.vel',VEL);velShow()"));      // RND in the editor
  at(27.85, () => part('random')); at(32.2, () => part(null));
  at(27.9, () => { outlet(1, 'play'); watch.interval = 20; watch.repeat(-1); autoPart('auto open'); });
  at(32.3, () => { auto = null; outlet(3, 'close'); });
  at(33.4, () => js("window.__n=0;window.__m=0;window.__p=0;setInterval(function(){__n++;if(S.playPos!==window.__q){__q=S.playPos;__p++}},20);(function f(){__m++;requestAnimationFrame(f)})()"));
  at(39.4, () => js("window.max.outlet('testout','closed',[__n,__m,__p].join(' ')+' '+document.hidden)"));     // in 6 s: timer (300), frames, steps of the play head (96)
  at(33.4, () => autoPart('auto closed'));
  at(39.5, () => { auto = null; outlet(3, 'open'); });
  at(40.4, () => autoPart('auto again'));
  // a page that does not answer for 5 s: the device goes on by itself
  at(42.5, () => { autoPart('auto asleep'); js("var t=Date.now();while(Date.now()-t<5000);window.max.outlet('testout','stuck',1)"); });
  at(47.4, () => { auto = null; });
  at(49.6, () => { auto = null; watch.cancel(); outlet(1, 'play'); });
  at(49.9, () => js("(function(){window.max.outlet('testout','back',encodeURIComponent(JSON.stringify(S.edit)))})()"));
  at(50, () => js("$('mutAuto').click()"));
  at(50.4, () => {
    check('Auto on the device switches it on in the editor', () => res.info.pageauto === 1);
    check('Auto off in the editor: the lamp on the device goes out', () => labs.auto === 0 && state()['td3.mutAuto'] === 'false');
    check('Restore is active only away from home', () => { const a = labs.restore; outlet(1, 'taken'); const b = labs.restore; for (let k = 0; k < 20 && !labs.restore; k++) outlet(1, 'mutate'); const c = labs.restore; outlet(1, 'restore'); return [a, b, c, labs.restore].join() === '1,0,1,0' || [a, b, c, labs.restore].join(); });
    check('Play waits for the 1', () => wait === 1);
    const n = x => JSON.stringify(JSON.parse(x).steps.map(s => [s.mode, s.mode === 'note' ? s.note : 0, !!s.accent, !!s.slide]));
    check('opened again, the editor shows what Auto made', () => n(decodeURIComponent(res.info.back)) === n(state()['td3.edit']));
    was = state()['td3.edit'];
    js("for(var i=0;i<3;i++)$('dblBtn').click();$('dblBtn').disabled&&window.max.outlet('testout','full',1)");
  });
  at(51.2, () => { res.info.long = state()['td3.edit']; res.info.ready = false; outlet(2, 'bang'); });      // the editor starts again with it
  at(51.5, () => js('localStorage.clear();location.reload()'));      // the new address differs only behind the #: that alone starts nothing
  at(54, () => js("window.max.outlet('testout','again',encodeURIComponent(JSON.stringify(S.edit)));window.max.outlet('testout','pages',$('grid').children.length)"));
  // the editor's window made bigger and smaller again: the page fills it
  const win = (w, h) => { const d = this.patcher.getnamed('ed').subpatcher().wind; d.size = [w, h]; };
  const seen = k => js(`window.max.outlet('testout','${k}',[innerWidth,innerHeight,document.documentElement.style.zoom].join(' '))`);
  at(51.6, () => { try { win(1600, 1000); } catch (e) { res.info.win = String(e); } });
  at(54.1, () => seen('big'));
  at(54.2, () => { try { win(1240, 800); } catch (e) { } });
  at(55.2, () => seen('usual'));
  at(55.5, () => {
    check('a bigger window: the editor fills it and grows, and goes back', () => { const s = [res.info.big, res.info.usual].join(', '); return s === '1600 1000 1.25, 1240 800 1' || s; });
    const n = x => JSON.stringify(JSON.parse(x).steps.map(s => [s.mode, s.mode === 'note' ? s.note : 0, !!s.accent, !!s.slide])), L = JSON.parse(res.info.long);
    check('x2 three times: 128 steps, the pattern eight times', () => res.info.full === 1 && L.length === 128 && n(res.info.long) === JSON.stringify([].concat(...Array(8).fill(JSON.parse(n(was))))));
    check('the set and the editor find 128 steps again', () => res.info.ready && res.info.pages === 128 && n(decodeURIComponent(res.info.again)) === n(res.info.long) && n(state()['td3.edit']) === n(res.info.long));
    const w = new File(dir + 'result.json', 'write', 'TEXT'), t = JSON.stringify(res);
    if (!w.isopen) { post('cannot write ' + dir); return; }
    for (let i = 0; i < t.length; i += 1000) w.writestring(t.slice(i, i + 1000));
    w.close();
  });
}
