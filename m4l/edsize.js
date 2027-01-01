// In the editor's window: [jweb] fills the window at every size, full screen too (seqpage.js then scales the page).
// Max tells nobody that a window was resized, so this looks while the window is open.
inlets = 0; outlets = 0;
let size = '';
const look = new Task(() => {
  const w = this.patcher.wind, web = this.patcher.getnamed('web');
  if (!w || !w.visible || !web) return;
  const [x, y] = w.size;
  if (x < 100 || y < 100 || size === x + ' ' + y) return;      // minimised
  size = x + ' ' + y;
  web.setboxattr('patching_rect', [0, 0, x, y]); web.setboxattr('presentation_rect', [0, 0, x, y]);
}, this);
look.interval = 200; look.repeat(-1);
function notifydeleted() { look.cancel(); }
