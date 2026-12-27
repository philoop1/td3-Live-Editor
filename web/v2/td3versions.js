// Older versions of the patterns, kept in the browser (localStorage) instead of a download per change.
// One list per TD-3 slot, oldest first: [{ t: time, d: dump as hex }]. No DOM.
(function (root) {
  const MAX = 30, WAIT = 10 * 60000;   // per slot; while editing at most one new version every 10 minutes
  const toHex = d => Array.from(d, b => b.toString(16).padStart(2, '0')).join('');
  const fromHex = h => h.match(/../g).map(x => parseInt(x, 16));
  // store: { getItem, setItem }; same(a, b): do two dumps hold the same pattern?
  function Versions(store, name, same) {
    let all = {}, lastT = {};
    try { all = JSON.parse(store.getItem(name)) || {}; } catch (e) { all = {}; }
    const write = () => {
      for (;;) {
        try { store.setItem(name, JSON.stringify(all)); return true; } catch (e) {
          // storage full: the longest list gives up its second oldest version (the oldest stays)
          const k = Object.keys(all).sort((a, b) => all[b].length - all[a].length)[0];
          if (!k || all[k].length < 3) return false;
          all[k].splice(1, 1);
        }
      }
    };
    return {
      // keep d as the newest version. force: also when the last one is only minutes old.
      put(key, d, now, force) {
        const l = all[key] || (all[key] = []);
        if (!force && lastT[key] != null && now - lastT[key] < WAIT) return false;
        lastT[key] = now;
        const i = l.findIndex(v => same(fromHex(v.d), d));
        if (i === 0 || i >= 0 && i === l.length - 1) return false;   // the first and the newest one stay where they are
        if (i > 0) l.splice(i, 1);                                   // known already: it becomes the newest
        l.push({ t: now, d: toHex(d) });
        while (l.length > MAX) l.splice(1, 1);
        write();
        return true;
      },
      list(key) { return (all[key] || []).map(v => ({ t: v.t, d: fromHex(v.d) })); },
    };
  }
  root.TD3VERSIONS = { MAX, WAIT, Versions };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.TD3VERSIONS;
})(typeof window !== 'undefined' ? window : globalThis);
