"""Test of the sequencer in Max alone (no Live, no MIDI output): python m4l/test_seq.py [DIR]
Starts Max, lets td3seqtest.js play through Max's own transport and compares what came out with the pattern.
python m4l/test_seq.py DIR --follow: Follow (25 s, td3followtest.js): a played Harmony device, keys right before, with and after the notes.
python m4l/test_seq.py DIR --float: F (20 s, td3floattest.js): the editor window in front of the others, looked at from Windows."""
import json, os, subprocess, sys, time
from pathlib import Path

HERE = Path(__file__).resolve().parent
MAX = r"C:\ProgramData\Ableton\Live 12 Beta\Resources\Max\Max.exe"


def add(p):
    fo = "--follow" in sys.argv
    p.obj("tjs", "v8 td3followtest.js" if fo else "v8 td3floattest.js" if "--float" in sys.argv else "v8 td3seqtest.js", 1, 8)      # 0 transport · 1 js · 2 start · 3 the editor window · 4 jweb · 5 keys · 6 the menu · 7 through
    if "--float" in sys.argv: p.wire("tjs>6", "bfl")
    if fo:
        # keys of the Harmony device in the thread of the notes: place in the pattern -> [coll] -> key, ms later
        p.obj("tk", "coll ---tkeys", 1, 4); p.obj("tkp", "pipe 0 0.", 2, 1); p.obj("tku", "unpack 0 0.", 1, 2); p.obj("tkn", "sprintf note %ld %ld 100", 2, 1)
        p.obj("tks", "s mutator-harmony", 1, 0); p.obj("tkg", "route group raw", 1, 3)
        p.wire("tjs>5", "tkg"); p.wire("tkg>0", "tkg1"); p.wire("tkg>1", "tks"); p.wire("tkg>2", "tk"); p.wire("mod", "tk", "tku")
        p.obj("tkg1", "int 1", 2, 1); p.obj("tkt", "t b i", 1, 2); p.wire("tku>1", "tkp:1"); p.wire("tku>0", "tkp", "tkt"); p.wire("tkt>1", "tkn:1"); p.wire("tkt>0", "tkg1", "tkn", "tks")
        p.obj("task", "r mutator-harmony-ask", 0, 1); p.obj("taskp", "prepend asked", 1, 1); p.wire("task", "taskp", "tjs")
        p.wire("tjs>6", "dfo")
        p.obj("tth", "t i i", 1, 2); p.wire("tjs>7", "tth"); p.obj("tt1", "cpuclock", 1, 1); p.obj("tt0", "cpuclock", 1, 1); p.obj("ttb", "t b", 1, 1); p.obj("ttc", "t b i", 1, 2)
        p.obj("tp1", "prepend through", 1, 1); p.obj("tp0", "prepend sent", 1, 1)
        p.wire("tth>1", "ttb", "tt0", "tp0", "tjs"); p.wire("tth>0", "thru", "ttc"); p.wire("ttc>0", "tt1", "tp1", "tjs")
    p.obj("ttr", "transport", 2, 9)
    p.obj("tl", "t l b", 1, 2); p.obj("tcpu", "cpuclock", 1, 1); p.obj("tj", "pack 0 0 0.", 3, 1); p.obj("tu", "unpack 0 0", 1, 2)
    p.obj("tb2", "t i b", 1, 2)
    p.wire("pk", "tl"); p.wire("tl>1", "tcpu", "tj:2"); p.wire("tl>0", "tu"); p.wire("tu>1", "tj:1"); p.wire("tu>0", "tj:0")
    p.obj("trec", "prepend rec", 1, 1); p.wire("tj", "trec", "tjs")
    p.wire("tjs>0", "ttr"); p.wire("tjs>1", "js"); p.wire("tjs>2", "start"); p.wire("tjs>3", "pc"); p.wire("tjs>4", "ed"); p.wire("ed", "tjs")
    p.obj("tlab", "prepend lab", 1, 1); p.wire("js>4", "tlab", "tjs")
    p.obj("tdict", "prepend tdict", 1, 1); p.wire("dict", "tdict", "tjs")
    p.obj("tpt", "prepend tpath", 1, 1); p.wire("tp>1", "tpt", "tjs")


def fit(ons, per):
    """times against the beat: the straight line through them, and how far they are off"""
    n = len(ons); xs = [o[1] for o in ons]; ys = [o[0] for o in ons]
    mx, my = sum(xs) / n, sum(ys) / n
    a = sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / sum((x - mx) ** 2 for x in xs)
    e = [y - my - a * (x - mx) for x, y in zip(xs, ys)]
    return a, min(e), max(e)


class Window:
    """what Windows says about the editor window of our own Max, once per phase of td3floattest.js"""
    def __init__(self, pid, phase):
        import ctypes, ctypes.wintypes as w
        self.u, self.w, self.c, self.pid, self.phase, self.seen, self.did = ctypes.windll.user32, w, ctypes, pid, phase, {}, set()
        ctypes.windll.user32.SetProcessDPIAware(); phase.unlink(missing_ok=True)

    def find(self):
        u, w, c, hit = self.u, self.w, self.c, []
        def each(h, _):
            p = w.DWORD(); u.GetWindowThreadProcessId(h, c.byref(p)); t = c.create_unicode_buffer(200); u.GetWindowTextW(h, t, 200)
            if p.value == self.pid and u.IsWindowVisible(h) and "TD-3 Sequencer" in t.value: hit.append(h)
            return True
        u.EnumWindows(c.WINFUNCTYPE(c.c_bool, w.HWND, w.LPARAM)(each), 0)
        size = lambda h: (lambda r: (u.GetWindowRect(h, c.byref(r)), (r.right - r.left) * (r.bottom - r.top))[1])(w.RECT())
        return sorted((h for h in hit if size(h) > 600000), key=size)           # the device's own small window has the same title

    def active(self):
        p = self.w.DWORD(); self.u.GetWindowThreadProcessId(self.u.GetForegroundWindow(), self.c.byref(p)); return p.value == self.pid

    def __call__(self):
        try: k = self.phase.read_text().strip()
        except OSError: return
        hs = self.find(); u = self.u
        if k in ("", "-"): return
        if k in ("max", "back") and k not in self.did and hs: self.did.add(k); u.ShowWindow(hs[0], 3 if k == "max" else 9)
        if not hs: self.seen[k] = {"there": False}; return
        r = self.w.RECT(); u.GetWindowRect(hs[0], self.c.byref(r)); ex = u.GetWindowLongW(hs[0], -20)
        # in front: always on top, or owned by another window
        self.seen[k] = {"there": True, "n": len(hs), "front": bool(ex & 8) or bool(u.GetWindow(hs[0], 4)), "active": self.active(), "w": r.right - r.left, "h": r.bottom - r.top}


def follow_results(r, check):
    import itertools
    for name, run in r["runs"].items():
        ev = sorted(run["ev"], key=lambda e: e[2]); ons = [e for e in ev if e[1]]; want = run["want"]; n = len(want)
        off = next((o for o in range(n) if all(e[0] == want[(o + i) % n] for i, e in enumerate(ons))), None)
        good = max(sum(e[0] == want[(o + i) % n] for i, e in enumerate(ons)) for o in range(n))
        check(len(ons) >= 20 and off is not None, f"{name}: {good} of {len(ons)} notes with the right pitch")
        on = {}; bad = 0
        for p, v, _ in ev:
            on[p] = on.get(p, 0) + (1 if v else -1); bad += on[p] < 0
        check(not any(on.values()) and not bad, f"{name}: every note ends, with the pitch it began with")


def main():
    d = Path(sys.argv[1] if len(sys.argv) > 1 else os.environ["TEMP"] + "/td3seqtest").resolve()
    subprocess.run([sys.executable, str(HERE / "build_seq.py"), "--test", str(d), *[a for a in sys.argv if a in ("--follow", "--float")]], check=True)
    (d / "td3floattest.js").write_text((HERE / "td3floattest.js").read_text("utf-8"), "utf-8")
    (d / "td3followtest.js").write_text((HERE / "td3followtest.js").read_text("utf-8"), "utf-8")
    (d / "td3seqtest.js").write_text((HERE / "td3seqtest.js").read_text("utf-8"), "utf-8")
    res = d / "result.json"; res.unlink(missing_ok=True)
    m = subprocess.Popen([MAX, str(d / "test.maxpat")])
    t0 = time.time()
    look = Window(m.pid, d / "phase.txt") if "--float" in sys.argv else None
    while not res.exists() and time.time() - t0 < 92 and m.poll() is None:
        if look: look()
        time.sleep(.05 if look else .5)
    time.sleep(1)
    ended = m.poll()
    if ended is None: m.terminate()
    if not res.exists(): sys.exit(f"no result from Max after {time.time() - t0:.0f} s, it {'was still running' if ended is None else f'had ended by itself, code {ended:#x}'}")
    r = json.loads(res.read_text("utf-8")); bad = 0
    def check(ok, t):
        nonlocal bad; bad += not ok; print("ok   " if ok else "FAIL ", t)
    if look:
        s = look.seen; f = lambda k: s.get(k, {})
        check(f("closed").get("there") is False, "a set with F on: the window does not open by itself")
        for k, on in (("saved", 1), ("off", 0), ("on", 1), ("big", 1), ("max", 1), ("back", 1), ("closedopen", 1), ("offclosed", 0)):
            check(f(k).get("there") and bool(f(k)["front"]) == bool(on), f"{k}: window there, {'in front' if on else 'normal'} {f(k)}")
        check(f("max").get("w", 0) > f("on").get("w", 9999), f"full screen with F on: {f('on').get('w')} -> {f('max').get('w')} wide")
    if "--follow" in sys.argv or look:
        if look: r["runs"] = {}
        follow_results(r, check)
        for k, v in r["checks"].items(): check(v is True, k if v is True else f"{k}: {v}")
        print("info:", json.dumps(r["info"])[:1500]); print("ALL OK" if not bad else "FAILURES"); sys.exit(bool(bad))
    notes = {0: (36, 127), 2: (48, 80), 4: (43, 80), 8: (36, 127), 11: (39, 80)}       # as in td3seqtest.js
    ms = 125.0                                                                            # a 16th at 120 bpm
    for k in ("straight", "swing", "silent", "again", "free"): r[k].sort(key=lambda e: e[2])      # they come to the script from two threads
    for name, sw in (("straight", .5), ("swing", .62), ("again", .62), ("free", .62)):
        ev = r[name]; ons = [e for e in ev if e[1] > 0]
        want = sorted(notes); seq = [k for k in want]
        i0 = next((i for i, k in enumerate(want) if ons and notes[k] == (ons[0][0], ons[0][1])), 0) if ons else 0
        if len(ons) >= 2 and notes[want[i0]][0] == 36 and ons[1][0] == 39: i0 = 3
        exp = []
        for j in range(len(ons)):
            q, k = divmod(i0 + j, len(want)); s = want[k] + (12 if name == "again" else 16) * q
            exp.append((notes[want[k]], (s if s % 2 == 0 else s - 1 + 2 * sw) * ms))
        check(len(ons) > 8 and all((o[0], o[1]) == e[0] for o, e in zip(ons, exp)), f"{name}: the notes of the pattern in order, with velocity ({len(ons)})")
        if len(ons) > 8:
            a, lo, hi = fit([(o[2], e[1]) for o, e in zip(ons, exp)], ms)
            check(abs(a - 1) < .002, f"{name}: tempo {120 / a:.2f} bpm")
            check(hi - lo < 4, f"{name}: off the beat {lo:.2f} .. {hi:.2f} ms")
        on = set()
        for p, v, _ in ev: (on.add if v else on.discard)(p)
        check(not on, f"{name}: every note ends")
    on0 = lambda k: [e for e in r[k] if e[1] > 0][0]            # Play while Live runs, with 12 steps: step 1 on a 1
    d = (on0("again")[2] - on0("straight")[2]) % (16 * ms); d = min(d, 16 * ms - d)
    check(on0("again")[:2] == [36, 127] and d < 4, f"late start: step 1 on the next 1 ({d:.2f} ms beside it)")
    check(not [e for e in r["silent"] if e[1] > 0], "Play while Live runs: silent")
    check(not r["stopped"], "nothing after Stop")
    v = [e[1] for e in r["random"] if e[1] > 0]
    check(len(v) > 15 and all(20 <= x <= 40 or 90 <= x <= 100 for x in v) and len(set(v)) > 6, f"random velocity inside its ranges ({len(v)} notes, {len(set(v))} values: {min(v, default=0)} .. {max(v, default=0)})")
    # Auto of Mutate, a bar a second: with the editor open, closed, open again
    def bars(k): t = [x[0] for x in r[k]]; return len(t), [round(b - a) for a, b in zip(t, t[1:])]
    for k, lo in (("auto open", 3), ("auto closed", 5), ("auto asleep", 4)):
        n, d = bars(k); check(lo <= n <= lo + 3 and all((750 if k == "auto asleep" else 850) < x < 1250 for x in d), f"{k}: a mutation every bar ({n}, ms between {d})")
    print("info: window closed for 6 s: timer (300), frames, steps of the play head (96), hidden:", r["info"].get("closed"), "| answers at", r["info"].get("answered"))
    for k, v in r["checks"].items(): check(v is True, k if v is True else f"{k}: {v}")
    print("info:", json.dumps(r["info"])[:1500])
    print("ALL OK" if not bad else "FAILURES"); sys.exit(bool(bad))


if __name__ == "__main__":
    main()
