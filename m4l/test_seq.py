"""Test of the sequencer in Max alone (no Live, no MIDI output): python m4l/test_seq.py [DIR]
Starts Max, lets td3seqtest.js play through Max's own transport and compares what came out with the pattern."""
import json, os, subprocess, sys, time
from pathlib import Path

HERE = Path(__file__).resolve().parent
MAX = r"C:\ProgramData\Ableton\Live 12 Beta\Resources\Max\Max.exe"


def add(p):
    p.obj("tjs", "v8 td3seqtest.js", 1, 5)          # 0 transport · 1 js · 2 start · 3 the editor window · 4 jweb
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


def main():
    d = Path(sys.argv[1] if len(sys.argv) > 1 else os.environ["TEMP"] + "/td3seqtest").resolve()
    subprocess.run([sys.executable, str(HERE / "build_seq.py"), "--test", str(d)], check=True)
    (d / "td3seqtest.js").write_text((HERE / "td3seqtest.js").read_text("utf-8"), "utf-8")
    res = d / "result.json"; res.unlink(missing_ok=True)
    m = subprocess.Popen([MAX, str(d / "test.maxpat")])
    t0 = time.time()
    while not res.exists() and time.time() - t0 < 85 and m.poll() is None: time.sleep(.5)
    time.sleep(1)
    if m.poll() is None: m.terminate()
    if not res.exists(): sys.exit("no result from Max")
    r = json.loads(res.read_text("utf-8")); bad = 0
    def check(ok, t):
        nonlocal bad; bad += not ok; print("ok   " if ok else "FAIL ", t)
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
