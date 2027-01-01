"""Build "TD-3 Sequencer.amxd": the TD-3 pattern editor as a MIDI effect in front of a synth (Live 12).

    python m4l/build_seq.py              builds m4l/dist/TD-3 Sequencer/ and copies it to the User Library
    python m4l/build_seq.py --no-copy    only builds
    python m4l/build_seq.py --test DIR   the same patch for Max alone, with a recorder instead of the MIDI output

The beat is made of Max objects, they run in Max's exact thread:
  [metro 20 ticks] on Live's transport (24 per quarter) -> place in the pattern -> [coll] -> [pipe] (swing, HOLD) -> Follow -> [makenote]
td3seq.js ([v8]) fills the [coll] and does everything that has no beat; seqpage.js joins the editor (web/v2) to it.
"""
import json, shutil, struct, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
WEB = HERE.parent / "web"
NAME = "TD-3 Sequencer"
TEMPLATE = Path(r"C:\ProgramData\Ableton\Live 12 Suite\Resources\Misc\Max Devices\Max MIDI Effect.amxd")
DEST = Path(r"E:\2014 Ableton\Ableton\User Library\Presets\MIDI Effects\Max MIDI Effect") / NAME
V2 = ["td3config", "td3fw", "td3scale", "td3random", "td3versions", "td3library", "td3sync"]


# All notes leave this many samples later, and the device tells Live so (latency): Live moves the other tracks along. In that time
# a key for the Harmony device (Follow) that came with the note, but from another track and a little later, still counts for it.
HOLD = 529                                              # 12 ms at 44.1 kHz


class Patch:
    def __init__(self):
        self.boxes, self.lines = [], []

    def box(self, id, maxclass, rect, show=None, **kw):
        b = {"id": id, "maxclass": maxclass, "patching_rect": rect}
        if show:
            b["presentation"], b["presentation_rect"] = 1, show
        b.update(kw)
        self.boxes.append({"box": b})

    def obj(self, id, text, ins, outs, **kw):
        n = len(self.boxes)
        self.box(id, "newobj", [20 + (n % 6) * 190, 220 + n // 6 * 40, 180, 22], text=text, numinlets=ins, numoutlets=outs, outlettype=[""] * outs, **kw)

    def msg(self, id, text):
        n = len(self.boxes)
        self.box(id, "message", [20 + (n % 6) * 190, 220 + n // 6 * 40, 100, 22], text=text, numinlets=2, numoutlets=1, outlettype=[""])

    def wire(self, *chain):
        """wire("a", "b:1", ...) or ("a>2", "b"): a's outlet >n to b's inlet :n"""
        for a, b in zip(chain, chain[1:]):
            a, _, o = a.split(":")[0].partition(">")
            b, _, i = b.split(">")[0].partition(":")
            self.lines.append({"patchline": {"source": [a, int(o or 0)], "destination": [b, int(i or 0)]}})


def beat(p):
    """Everything with a beat. In: messages of [v8] outlet 1 (id 'path') and lines for the coll. Out: 'raw' (MIDI bytes)."""
    p.obj("path", "route live free quiet ticks swing channel noteclear late offset group ask degree keys lifts", 1, 15)
    # Live's transport, 24 times a quarter
    p.obj("met", "metro 20 ticks @quantize 20 ticks @active 1", 2, 1)
    p.obj("tr", "transport", 2, 9)
    p.obj("toTick", "expr int(floor($f1 / 20. + 0.5))", 1, 1)
    p.obj("chg", "change -999", 1, 3)
    p.obj("gate", "gate 1 1", 2, 1)
    p.obj("both", "t i i b", 1, 3)                     # Live's beat ends the free run
    p.msg("off", "0")
    p.wire("met", "tr"); p.wire("tr>7", "toTick", "chg", "both"); p.wire("both", "gate:1")
    p.wire("path", "gate:0"); p.wire("both>2", "off", "free")
    # late start (Play while Live runs): on the next 1 the gate opens before that tick, and the pattern counts from there
    p.obj("lgate", "gate 1 0", 2, 1)
    p.obj("bar", "expr ($i1 % 96) * 1000000 + $i1", 1, 1)
    p.obj("one", "split 0 999999", 3, 2)
    p.obj("ltr", "t b b b i", 1, 4)
    p.msg("lopen", "1"); p.msg("loff", "0"); p.msg("lsay", "started")
    p.obj("ofs", "- 0", 2, 1)
    p.wire("both>1", "lgate:1"); p.wire("path>7", "lgate:0"); p.wire("lgate", "bar", "one", "ltr")
    p.wire("ltr>3", "ofs:1"); p.wire("ltr>2", "lopen", "gate"); p.wire("ltr>1", "loff", "lgate"); p.wire("ltr>0", "lsay", "js")
    p.wire("path>8", "ofs:1")
    # by itself, while Live stands still
    p.obj("freeSel", "t i i", 1, 2)
    p.obj("freeZero", "sel 1", 2, 2)
    p.msg("setM", "set -1")
    p.obj("free", "metro 20.8333", 2, 1)
    p.obj("cnt", "int -1", 2, 1)
    p.obj("inc", "+ 1", 2, 1)
    p.obj("incT", "t i i", 1, 2)
    p.wire("path>1", "freeSel"); p.wire("freeSel>1", "freeZero", "setM", "cnt"); p.wire("freeSel>0", "free")
    p.wire("free", "cnt", "inc", "incT"); p.wire("incT>1", "cnt:1")
    # one tick T: [f swing] [f ms per tick] are set beside it
    p.obj("T", "t i i i", 1, 3)
    p.wire("gate", "ofs", "T"); p.wire("incT>0", "T")
    p.obj("lastT", "int", 2, 1)
    p.wire("T>2", "lastT:1")
    p.obj("late", "expr min(abs($i1) % 12\\, 12 - abs($i1) % 12) * $f2 * $f3", 3, 1)      # swing, see warp in ios/seq.cpp
    p.obj("lenT", "int", 2, 1)
    p.obj("mod", "expr (($i1 % max($i2\\, 1)) + max($i2\\, 1)) % max($i2\\, 1)", 2, 1)      # Live can jump back before the late start
    p.obj("lat2", "t f f", 1, 2)
    p.wire("T>1", "tt2"); p.wire("T>0", "mod")
    p.obj("tt2", "t i i", 1, 2)
    p.wire("tt2>1", "late"); p.wire("late", "lat2"); p.wire("tt2>0", "lenT:1")
    p.wire("path>3", "mod:1")
    p.obj("coll", "coll ---td3seq", 1, 4)
    p.wire("mod", "coll")
    p.obj("rest", "route 0", 2, 2)
    p.obj("un", "unpack 0 0 0", 1, 3)
    p.wire("coll", "rest"); p.wire("rest>1", "un")
    # how long: in ms, with the swing at its end
    p.obj("bl", "t b i", 1, 2)
    p.obj("ms", "expr $i1 * $f5 + (min(abs($i1 + $i2) % 12\\, 12 - abs($i1 + $i2) % 12) - min(abs($i2) % 12\\, 12 - abs($i2) % 12)) * $f3 * $f5 + 0. * $f4", 5, 1)
    p.wire("un>2", "bl"); p.wire("bl>1", "dur:1"); p.wire("bl>0", "lenT")
    p.obj("dur", "int", 2, 1)
    p.obj("bd", "t b i", 1, 2)
    # T must reach [expr] before the length does
    p.wire("lenT", "bd"); p.wire("bd>1", "ms:1"); p.wire("bd>0", "dur"); p.wire("dur", "ms")
    p.obj("pipe", "pipe 0 0 0. 0.", 4, 3)
    # velocity: softest + 128 * loudest = a new one in between each time
    p.obj("vel", "expr $i1 % 128 + int(random(0\\, 30000)) % max($i1 / 128 - $i1 % 128 + 1\\, 1)", 1, 1)
    p.wire("ms", "pipe:2"); p.wire("un>1", "vel", "pipe:1"); p.wire("un>0", "pipe:0"); p.wire("lat2>0", "hold", "pipe:3")
    p.obj("dsp", "dspstate~", 1, 4); p.obj("holdms", f"expr {HOLD}000. / max($f1\\, 8000.)", 1, 1); p.obj("hold", "+ 12.", 2, 1)
    p.wire("dsp>1", "holdms", "hold:1")
    p.obj("mk", "makenote 80 100 @repeatmode 1", 3, 2)
    p.wire("pipe>2", "mk:2"); p.wire("pipe>1", "mk:1"); follow(p, "pipe>0", "mk:0")
    p.obj("pk", "pack 0 0", 2, 1)
    p.obj("raw", "midiformat", 7, 2)
    p.wire("mk>1", "pk:1"); p.wire("mk>0", "pk:0"); p.wire("pk", "raw"); p.wire("path>5", "raw:6")
    # swing and tempo
    p.obj("swt", "t f f", 1, 2)
    p.wire("path>4", "swt"); p.wire("swt>1", "late:1"); p.wire("swt>0", "ms:2")
    p.obj("poll", "metro 30 @active 1", 2, 1)
    p.obj("tr2", "transport", 2, 9)
    p.obj("mspt", "expr 2500. / max($f1\\, 1.)", 1, 1)
    p.obj("msT", "t f f f", 1, 3)
    p.wire("poll", "tr2"); p.wire("tr2>4", "mspt", "msT")
    p.wire("msT>0", "late:2"); p.wire("msT>1", "ms:4"); p.wire("msT>2", "free:1")
    # Live stops: at once, not by the script
    p.obj("on", "change", 1, 3)
    p.obj("stopped", "sel 0", 2, 2)
    p.obj("q", "t b b b", 1, 3)
    p.msg("again", "set -999"); p.msg("mstop", "stop"); p.msg("mclear", "clear")
    p.wire("tr2>6", "on", "stopped", "q"); p.wire("path>2", "qd", "q")
    p.obj("qd", "delay 0", 2, 1)                      # into the thread of the notes: a stop cannot overtake one
    p.wire("q>2", "mclear", "pipe"); p.wire("q>1", "mstop", "mk"); p.wire("q>0", "again", "chg")
    p.wire("path>3", "q0"); p.obj("q0", "t 0", 1, 1)
    # for the script: tempo, runs, ticks, last tick
    p.obj("pp", "pack poll 0. 0 0. 0", 5, 1)
    p.obj("go", "t b b", 1, 2)
    p.wire("tr2>7", "pp:3"); p.wire("tr2>6", "pp:2"); p.wire("tr2>4", "pp:1")
    p.wire("tr2>0", "go"); p.wire("go>1", "lastT"); p.wire("lastT", "pp:4"); p.wire("go>0", "pp:0")
    # notes the editor sends itself (songs, listening): status, note, velocity, delay in ms
    p.obj("np", "pipe 0 0 0 0.", 4, 3)
    p.obj("npk", "pack 0 0 0", 3, 1)
    p.obj("nit", "iter", 1, 1)
    p.obj("fl", "midiflush", 1, 1)
    p.obj("nc", "t b b", 1, 2)
    p.msg("nclear", "clear")
    p.wire("np>2", "npk:2"); p.wire("np>1", "npk:1"); p.wire("np>0", "npk:0"); p.wire("npk", "nit", "fl")
    p.wire("path>6", "nc"); p.wire("nc>1", "nclear", "np"); p.wire("nc>0", "fl")


def follow(p, src, dst):
    """Follow: the degree a Harmony device (Midi Mutator) has now moves each note right before it starts. [makenote] behind it
    ends a note with the pitch it began with. In: keys from [r mutator-harmony], the tables of td3seq.js (keys, lifts)."""
    p.obj("har", "r mutator-harmony", 0, 1); p.obj("harw", "route note scale", 1, 3)
    p.wire("har", "harw")
    p.obj("lead", "prepend lead", 1, 1); p.wire("harw>1", "lead", "js")
    p.obj("hask", "s mutator-harmony-ask", 1, 0); p.wire("path>10", "hask")
    p.obj("hkey", "expr ($i3 > 0 && $i1 == $i4) * ($i2 + 1) - 1", 4, 1)        # a key down of our group, else -1
    p.obj("hk", "split 0 127", 3, 2); p.obj("keys", "coll ---td3keys", 1, 4); p.obj("hin", "split 0 9999", 3, 2)
    p.wire("harw>0", "hkey", "hk", "keys", "hin", "deg"); p.wire("path>9", "hkey:3"); p.wire("path>12", "keys")
    p.obj("deg", "t i i", 1, 2); p.wire("path>11", "deg")                       # octave and place in one number, see code()
    p.obj("row", "expr ($i1 % 16) * 128", 1, 1); p.obj("octv", "expr ($i1 / 16 - 20) * 12", 1, 1)
    p.obj("at", "+ 0", 2, 1); p.obj("lifts", "coll ---td3lifts", 1, 4); p.obj("up", "+ 0", 2, 1)
    p.obj("fold", "expr $i1 - 12 * ($i1 > 127) + 12 * ((11 - $i1) / 12) * ($i1 < 0)", 1, 1)     # stay among the MIDI notes
    p.wire("deg>1", "octv", "up:1"); p.wire("deg>0", "row", "at:1"); p.wire("path>13", "lifts")
    p.wire(src, "at", "lifts", "up", "fold", dst)


def param(longname, type, **kw):
    v = {"parameter_longname": longname, "parameter_shortname": longname, "parameter_type": type}
    v.update({"parameter_" + k: x for k, x in kw.items()})
    return {"parameter_enable": 1, "varname": longname, "saved_attribute_attributes": {"valueof": v}}


# Colours after "APC Minimal" of audio-plugin-coder (MIT): teal plate, light ink, coral = lit or in use, cyan = the notes
def rgb(h, a=1.0): return [round(int(h[i:i + 2], 16) / 255, 4) for i in (0, 2, 4)] + [a]
PLATE, BODY, WELL, RULE, INK, DIM, CORAL = (rgb(h) for h in ("122935", "224A5A", "0E222C", "5A8492", "EAF2F3", "B9D0D7", "FB543D"))
NIGHT = rgb("1A0A08")                                   # text on coral
WIDTH = 372.0


def button(p, id, text, rect, lamp=0, name=None, **look):            # lamp: it can stay lit (on / off)
    saved = param(name or text, 2, enum=["off", "on"], mmax=1)
    colors = dict(activebgcolor=BODY, activebgoncolor=CORAL, bgcolor=PLATE, bgoncolor=BODY, activetextcolor=INK, activetextoncolor=NIGHT, textcolor=RULE,
                  textoffcolor=RULE, bordercolor=RULE, focusbordercolor=INK)
    colors.update(look.pop("colors", {}))
    look = {"fontsize": 12.0, "rounded": 8.0, **look}
    p.box(id, "live.text", [20 + rect[0], 40 + rect[1], rect[2], rect[3]], show=rect, text=text, texton=text, mode=lamp,
          numinlets=1, numoutlets=2, outlettype=["", ""], **saved, **colors, **look)


def device(test=None):
    p = Patch()
    # the small screen on top (a click opens the editor), then four columns
    X, W4 = [8, 99, 190, 281], 83
    p.box("face", "v8ui", [20, 400, 356, 54], show=[8, 8, 356, 54], filename="td3face.js", numinlets=1, numoutlets=1, outlettype=[""], parameter_enable=0, border=0,
          hint="The pattern. A click opens the editor")
    button(p, "bplay", "Play", [X[0], 69, W4, 27])
    button(p, "bopen", "Editor", [X[1], 69, 55, 27], name="Open editor")
    button(p, "bfl", "F", [X[1] + 59, 69, 24, 27], 1, name="Float", hint="Floating: the editor window stays in front of Live")
    button(p, "brnd", "Randomize", [X[2], 69, W4, 27])
    button(p, "bmut", "Mutate", [X[3], 69, W4, 27])
    button(p, "btake", "Home", [X[0], 102, W4, 27])                 # no lamp: Live draws it oval, as something you press
    button(p, "brest", "Restore", [X[1], 102, W4, 27])              # bright while there is something to bring back
    button(p, "bauto", "Auto", [X[2], 102, 174, 27], 1)
    p.box("dfo", "live.menu", [20, 137, 174, 18], show=[8, 141, 174, 18], fontsize=12.0, numinlets=1, numoutlets=3, outlettype=["", "", "float"],
          activebgcolor=WELL, bordercolor=RULE, focusbordercolor=INK, textcolor=INK, tricolor=DIM, hltcolor=CORAL, hlttextcolor=NIGHT,
          **param("Follow", 2, enum=["Follow off", "Harmony A", "Harmony B"], mmax=2))        # Live keeps it in the set
    # how much a Mutate changes, the same as Change in the editor
    p.box("fch", "v8ui", [200, 180, 174, 27], show=[X[2], 136, 174, 27], filename="td3fader.js", numinlets=1, numoutlets=0, parameter_enable=0, border=0, ignoreclick=1)   # only the look
    p.box("dch", "live.slider", [200, 137, 174, 34], show=[X[2], 136, 174, 27], orientation=1, showname=0, shownumber=0, fontsize=12.0, slidercolor=RULE, trioncolor=CORAL, tricolor=CORAL,
          tribordercolor=INK, textcolor=INK, focusbordercolor=INK, numinlets=1, numoutlets=2, outlettype=["", "float"],
          **param("Change", 1, mmin=0.0, mmax=16.0, unitstyle=0, initial=[2], initial_enable=1))
    p.box("plate", "panel", [400, 400, 100, 100], show=[0, 0, WIDTH, 170], background=1, bgfillcolor=PLATE, bgcolor=PLATE, border=0, rounded=0, mode=0, numinlets=1, numoutlets=0)
    p.box("lim", "comment", [0, 170, 133, 20], text="Device vertical limit", hidden=1, numinlets=1, numoutlets=0)

    p.obj("js", "v8 td3seq.js", 1, 5)
    beat(p)
    p.wire("pp", "js"); p.wire("js>0", "coll"); p.wire("js>1", "path"); p.wire("js>3", "np")
    p.obj("lab", "route play auto restore change view", 1, 6); p.wire("js>4", "lab", "bplay"); p.wire("lab>1", "bauto"); p.wire("lab>2", "brest"); p.wire("lab>3", "dch"); p.wire("lab>3", "fch"); p.wire("dch", "fch"); p.wire("lab>4", "face")
    p.obj("pch", "prepend change", 1, 1); p.wire("dch", "pch", "js")
    p.obj("pfo", "prepend follow", 1, 1); p.wire("dfo", "pfo", "js")
    p.obj("pauto", "prepend autob", 1, 1); p.wire("bauto", "pauto", "js")
    for b, m in (("bplay", "play"), ("brnd", "randomize"), ("bmut", "mutate"), ("btake", "taken"), ("brest", "restore")):
        p.msg("m" + b, m); p.obj("t" + b, "t b", 1, 1); p.wire(b, "t" + b, "m" + b, "js")
    # the set keeps the content of this [dict]
    p.obj("dict", "dict ---td3state", 2, 4, varname="td3state",
          saved_object_attributes={"embed": 0, "parameter_enable": 1, "parameter_mappable": 0},
          saved_attribute_attributes={"valueof": {"parameter_invisible": 1, "parameter_longname": "td3state", "parameter_shortname": "td3state", "parameter_type": 3}})
    p.wire("dict", "js")
    # the editor window
    ed = Patch()
    ed.box("in", "inlet", [10, 10, 30, 30], numinlets=0, numoutlets=1, outlettype=[""])
    ed.box("web", "jweb", [0, 0, 1240, 800], show=[0, 0, 1240, 800], numinlets=1, numoutlets=1, outlettype=[""], rendermode=0, varname="web")
    ed.box("size", "newobj", [60, 820, 90, 22], text="v8 edsize.js", numinlets=0, numoutlets=0)      # the page as big as the window
    ed.box("out", "outlet", [10, 820, 30, 30], numinlets=1, numoutlets=0)
    # F on the device: the window stays in front (float) or not. Everything else is for the page
    ed.box("rt", "newobj", [10, 45, 90, 22], text="route float", numinlets=1, numoutlets=2, outlettype=["", ""])
    ed.box("fs", "newobj", [200, 820, 60, 22], text="sel 1 0", numinlets=1, numoutlets=3, outlettype=["bang", "bang", ""])
    ed.box("f1", "message", [200, 850, 200, 22], text="window flags float, window exec", numinlets=2, numoutlets=1, outlettype=[""])
    ed.box("f0", "message", [420, 850, 200, 22], text="window flags nofloat, window exec", numinlets=2, numoutlets=1, outlettype=[""])
    ed.box("tp", "newobj", [200, 890, 90, 22], text="thispatcher", numinlets=1, numoutlets=2, outlettype=["", ""])
    ed.wire("in", "rt"); ed.wire("rt>1", "web", "out"); ed.wire("rt>0", "fs", "f1", "tp"); ed.wire("fs>1", "f0", "tp")
    p.obj("ed", "p editor", 1, 1, varname="ed")
    p.boxes[-1]["box"]["patcher"] = {"fileversion": 1, "appversion": {"major": 9, "minor": 0, "revision": 7, "architecture": "x64", "modernui": 1}, "classnamespace": "box",
                                     "rect": [100.0, 100.0, 1240.0, 800.0], "openinpresentation": 1, "title": NAME, "boxes": ed.boxes, "lines": ed.lines}
    p.wire("js>2", "ed", "js")
    p.obj("pfl", "prepend float", 1, 1); p.msg("mfl", "outputvalue"); p.wire("bfl", "pfl", "ed"); p.wire("mfl", "bfl")
    p.obj("tbopen", "t b", 1, 1); p.msg("mopen", "open"); p.obj("pc", "pcontrol", 1, 1)
    p.wire("bopen", "tbopen", "mopen", "pc", "ed"); p.wire("face", "tbopen")
    # start: where is the device, then what the set holds
    p.obj("start", "t b b b b", 1, 4); p.obj("td", "thispatcher" if test else "live.thisdevice", 1, 3 if not test else 2)
    p.msg("mpath", "path"); p.obj("tp", "thispatcher", 1, 2); p.obj("ppath", "prepend path", 1, 1)
    p.wire("start>1", "mpath", "tp"); p.wire("tp>1", "ppath", "js"); p.wire("start>0", "dict")
    p.wire("start>2", "dfo"); p.wire("start>2", "mfl"); p.wire("start>3", "dsp")     # Follow and F as the set has them, the sample rate for HOLD
    # what does not come from the beat waits as long: notes on the track, notes the editor sends itself
    p.obj("thru", "pipe 0 12.", 2, 1); p.wire("holdms", "thru:1"); p.wire("fl", "thru")
    if test:
        import test_seq
        test_seq.add(p)
    else:
        p.wire("td", "start")
        p.obj("min", "midiin", 1, 1); p.obj("mout", "midiout", 1, 0)
        p.wire("min", "thru", "mout"); p.wire("raw", "mout")
    return p


def script():
    """td3seq.js with the app's own logic in front, each part in a room of its own."""
    parts = [("TD3", WEB / "td3core.js"), ("TD3RANDOM", WEB / "v2/td3random.js"), ("TD3SCALE", WEB / "v2/td3scale.js"), ("TD3SYNC", WEB / "v2/td3sync.js")]
    s = "// built by build_seq.py from web/ and m4l/td3seq.js, do not edit\n"
    for name, f in parts:
        s += f"const {name} = (function () {{ const module = {{ exports: {{}} }}, window = {{}};\n{f.read_text('utf-8')}\nreturn module.exports; }})();\n"
    return s + (HERE / "td3seq.js").read_text("utf-8")


def folder(out):
    (out / "web/v2").mkdir(parents=True, exist_ok=True)
    (out / "Files").mkdir(exist_ok=True)
    (out / "td3seq.js").write_text(script(), "utf-8")
    for f in ("edsize.js", "td3face.js", "td3fader.js"):
        shutil.copy2(HERE / f, out / f)
    for f in ("td3core.js", "maxmidi.js"):
        shutil.copy2(WEB / f, out / "web" / f)
    for f in V2:
        shutil.copy2(WEB / f"v2/{f}.js", out / f"web/v2/{f}.js")
    shutil.copy2(HERE / "seqpage.js", out / "web/v2/seqpage.js")
    html = (WEB / "v2/index.html").read_text("utf-8")
    first = '<script src="../maxmidi.js"></script>'
    assert html.count(first) == 1
    (out / "web/v2/index.html").write_text(html.replace(first, '<script src="seqpage.js"></script>\n' + first), "utf-8")


def main():
    d = TEMPLATE.read_bytes()
    assert d[:4] == b"ampf" and d[8:12] == b"mmmm" and d[24:28] == b"ptch", "not a Max MIDI Effect template"
    patch = json.loads(d[32:32 + struct.unpack("<I", d[28:32])[0]].rstrip(b"\0").decode("utf-8"))
    test = Path(sys.argv[sys.argv.index("--test") + 1]) if "--test" in sys.argv else None
    p = device(test)
    ids = {b["box"]["id"] for b in p.boxes}
    assert len(ids) == len(p.boxes)
    for l in p.lines:
        l = l["patchline"]
        for end, n in ((l["source"], "numoutlets"), (l["destination"], "numinlets")):
            assert end[0] in ids, l
            b = next(b["box"] for b in p.boxes if b["box"]["id"] == end[0])
            assert end[1] < b[n], (l, b.get("text"))
    pt = patch["patcher"]
    pt.update(boxes=p.boxes, lines=p.lines, title=NAME, devicewidth=WIDTH, openinpresentation=1, latency=HOLD)
    pt.pop("parameters", None)
    out = test or HERE / "dist" / NAME
    folder(out)
    if test:
        (out / "test.maxpat").write_text(json.dumps(patch, indent=1).replace("---", "x1"), "utf-8")
    else:
        body = json.dumps(patch, indent="\t").encode("utf-8") + b"\n\0"
        (out / f"{NAME}.amxd").write_bytes(d[:24] + b"ptch" + struct.pack("<I", len(body)) + body)
    print("built", out)
    if not test and "--no-copy" not in sys.argv:
        shutil.copytree(out, DEST, dirs_exist_ok=True)
        print("copied to", DEST)


if __name__ == "__main__":
    main()
