// drives the sequencer patch in Max alone: F, the editor window in front. See test_seq.py --float
inlets = 1; outlets = 8;
const res = { checks: {}, info: {} };
let dir = '';
const keepT = [], at = (s, f) => { const t = new Task(() => { try { f(); } catch (e) { res.info.error = String(e) + e.stack; post(res.info.error); } }, this); t.schedule(s * 1000); keepT.push(t); };
const phase = k => { const w = new File(dir + 'phase.txt', 'write', 'TEXT'); w.eof = 0; w.writestring(k); w.close(); };
const js = s => outlet(4, 'executejavascript', s), F = v => outlet(6, v);
const seen = k => js(`window.max.outlet('testout','${k}',[innerWidth,innerHeight,document.documentElement.style.zoom,window.__mark||0,document.getElementById('grid').children.length].join(' '))`);
function testout(k, v) { res.info[k] = v; }
function anything() { }
function loadbang() {
  const win = (w, h) => { this.patcher.getnamed('ed').subpatcher().wind.size = [w, h]; };
  // a set saved with F on: the button is lit before the device starts
  at(0.3, () => { dir = this.patcher.filepath.replace(/\\/g, '/').replace(/[^/]*$/, ''); outlet(6, 'set', 1); outlet(2, 'bang'); });
  at(0.9, () => phase('closed'));
  at(1.6, () => { phase('-'); outlet(3, 'open'); });
  at(3.6, () => { phase('saved'); js('window.__mark=7'); });
  at(4.3, () => { phase('-'); F(0); }); at(4.7, () => phase('off')); at(5.1, () => seen('off'));
  at(5.5, () => { phase('-'); F(1); }); at(5.9, () => phase('on')); at(6.3, () => seen('on'));
  at(6.7, () => { phase('-'); win(1500, 940); }); at(7.2, () => phase('big')); at(7.9, () => seen('big'));
  at(8.3, () => phase('max')); at(9.6, () => seen('max'));
  at(10, () => phase('back')); at(10.9, () => win(1240, 800)); at(11.6, () => seen('back'));
  at(12, () => { phase('-'); outlet(3, 'close'); }); at(12.7, () => outlet(3, 'open')); at(13.4, () => phase('closedopen')); at(13.9, () => seen('closedopen'));
  at(14.3, () => { phase('-'); outlet(3, 'close'); }); at(14.8, () => F(0)); at(15.1, () => outlet(3, 'open')); at(15.8, () => phase('offclosed')); at(16.3, () => seen('offclosed'));
  at(16.9, () => {
    phase('end');
    const g = k => String(res.info[k]).split(' ');
    for (const k of ['off', 'on', 'big', 'max', 'back', 'closedopen', 'offclosed']) res.checks[k + ': the page is still the same one, not loaded again'] = g(k)[3] === '7' && g(k)[4] === '16' || res.info[k];
    res.checks['bigger with F on: the page fills the window'] = g('big').slice(0, 2).join() === '1500,940' || res.info.big;
    res.checks['full screen with F on: the page fills it'] = Number(g('max')[0]) > 1700 || res.info.max;
    res.checks['usual size again'] = g('back').slice(0, 3).join() === '1240,800,1' || res.info.back;
    const w = new File(dir + 'result.json', 'write', 'TEXT'), j = JSON.stringify(res);
    for (let i = 0; i < j.length; i += 1000) w.writestring(j.slice(i, i + 1000));
    w.close();
  });
}
