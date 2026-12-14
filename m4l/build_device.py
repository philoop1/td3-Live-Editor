"""Build the Max for Live devices of TD-3 Live Pattern from Live 12's own Max MIDI Effect template.

  TD-3 Live Pattern.amxd     main device, on a track with MIDI To TD-3. "open editor" shows the
                             web app (web/index.html?max) in a [jweb] window; td3bridge.js
                             sends its MIDI through Live (SysEx via [sxformat]).
  TD-3 Live Pattern In.amxd  on a track with MIDI From TD-3 (Monitor In): forwards what the TD-3
                             sends (SysEx replies, notes) to the main device. Live passes SysEx
                             in only on another track than it goes out.

Writes both into m4l/ and copies them with td3bridge.js and web/ into the User Library folder.

    python m4l/build_device.py [--no-copy]
"""
import json, shutil, struct, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
WEB = HERE.parent / "web"
TEMPLATE = Path(r"C:\ProgramData\Ableton\Live 12 Suite\Resources\Misc\Max Devices\Max MIDI Effect.amxd")
DEST = Path(r"E:\2014 Ableton\Ableton\User Library\Presets\MIDI Effects\Max MIDI Effect\TD-3 Live Pattern")
WEB_FILES = ["index.html", "td3core.js", "maxmidi.js"]


def read_amxd(p):
    d = p.read_bytes()
    assert d[:4] == b"ampf" and d[24:28] == b"ptch", "unexpected .amxd layout"
    n = struct.unpack("<I", d[28:32])[0]
    return d[:24], json.loads(d[32:32 + n].rstrip(b"\0").decode("utf-8"))


def write_amxd(p, head, patch):
    body = json.dumps(patch, indent="\t").encode("utf-8") + b"\n\0"
    p.write_bytes(head + b"ptch" + struct.pack("<I", len(body)) + body)


class Patch:
    def __init__(self):
        self.boxes, self.lines = [], []

    def box(self, id, maxclass, rect, show=False, **kw):
        b = {"id": id, "maxclass": maxclass, "patching_rect": rect, "fontname": "Arial Bold", "fontsize": 10.0}
        if show:
            b["presentation"] = 1
            b["presentation_rect"] = rect
        b.update(kw)
        self.boxes.append({"box": b})

    def obj(self, id, text, rect, ins, outs, types=None, **kw):
        self.box(id, "newobj", rect, text=text, numinlets=ins, numoutlets=outs,
                 outlettype=types or [""] * outs, **kw)

    def msg(self, id, text, rect, show=False):
        self.box(id, "message", rect, show=show, text=text, numinlets=2, numoutlets=1, outlettype=[""])

    def wire(self, a, ao, b, bi):
        self.lines.append({"patchline": {"source": [a, ao], "destination": [b, bi]}})


def device(name, p, width):
    head, patch = read_amxd(TEMPLATE)
    assert head[8:12] == b"mmmm", "template is not a MIDI effect"
    pt = patch["patcher"]
    pt["boxes"], pt["lines"] = p.boxes, p.lines
    pt["title"] = name
    pt["devicewidth"] = float(width)
    pt["openinpresentation"] = 1
    out = HERE / f"{name}.amxd"
    write_amxd(out, head, patch)
    h2, p2 = read_amxd(out)
    assert h2 == head and len(p2["patcher"]["boxes"]) == len(p.boxes)
    print("built", out, out.stat().st_size, "bytes")
    return out, pt.get("appversion")


# ---------------- main device ----------------
m = Patch()
m.box("title", "comment", [8, 4, 300, 18], show=True, text="TD-3 Live Pattern", numinlets=1, numoutlets=0, fontsize=12.0)
m.msg("bopen", "open editor", [8, 28, 80, 22], show=True)
m.msg("breload", "reload", [96, 28, 50, 22], show=True)
m.box("tg", "toggle", [160, 30, 18, 18], show=True, numinlets=1, numoutlets=1, outlettype=["int"], parameter_enable=0)
m.box("ctg", "comment", [180, 30, 230, 18], show=True, text="clock from Live (Live clocks the TD-3)", numinlets=1, numoutlets=0)
m.box("clen", "comment", [8, 56, 58, 18], show=True, text="length CC", numinlets=1, numoutlets=0)
m.box("ncc", "number", [64, 56, 40, 20], show=True, minimum=0, maximum=127, numinlets=1, numoutlets=2, outlettype=["", "bang"], parameter_enable=0)
m.msg("blearn", "learn", [110, 56, 44, 22], show=True)
m.box("ttr", "toggle", [160, 58, 18, 18], show=True, numinlets=1, numoutlets=1, outlettype=["int"], parameter_enable=0)
m.box("cttr", "comment", [180, 58, 230, 18], show=True, text="+ triplet flag (when MIDI clock drives the TD-3)", numinlets=1, numoutlets=0)
m.box("st", "textedit", [8, 84, 400, 78], show=True, text="loading …", readonly=1, lines=0, wordwrap=1,
      numinlets=1, numoutlets=4, outlettype=["", "int", "", ""], fontsize=11.0)
m.box("lim", "comment", [0, 170, 133, 20], text="Device vertical limit", hidden=1, numinlets=1, numoutlets=0)

m.obj("min", "midiin", [8, 210, 40, 20], 1, 1, ["int"])
m.obj("mpass", "midiout", [8, 240, 47, 20], 1, 0)                    # the track's own MIDI passes on
m.obj("ltd", "live.thisdevice", [200, 200, 90, 20], 1, 3, ["bang", "int", "int"])
m.obj("js", "js td3bridge.js", [100, 280, 200, 20], 1, 4, varname="td3b")
m.obj("ptin", "prepend tin", [60, 210, 70, 20], 1, 1)
m.obj("pcc", "prepend ccnum", [480, 380, 90, 20], 1, 1)
m.obj("ptf", "prepend tripflag", [480, 410, 95, 20], 1, 1)
m.obj("lm", "loadmess 85", [480, 350, 75, 20], 1, 1)
m.obj("mo", "midiout", [100, 330, 47, 20], 1, 0, varname="mo")      # also gets the [sxformat]s
m.obj("pc", "pcontrol", [8, 280, 60, 20], 1, 1)
# the editor window: [p editor] holds the [jweb]
ed = Patch()
ed.obj("in", "inlet", [10, 10, 30, 20], 0, 1)
ed.box("web", "jweb", [10, 40, 1180, 760], numinlets=1, numoutlets=1, outlettype=[""], rendermode=1)
ed.obj("out", "outlet", [10, 810, 30, 20], 1, 0)
ed.wire("in", 0, "web", 0)
ed.wire("web", 0, "out", 0)
m.obj("ed", "p editor", [100, 310, 70, 20], 1, 1)
m.obj("rmi", "receive td3lp_mi", [320, 210, 100, 20], 0, 1)
m.obj("rsx", "receive td3lp_sx", [320, 240, 100, 20], 0, 1)
m.obj("pmi", "prepend mi", [320, 270, 70, 20], 1, 1)
m.obj("psx", "prepend sx", [400, 270, 70, 20], 1, 1)
m.obj("set", "prepend set", [200, 330, 70, 20], 1, 1)
m.msg("mopen", "open", [8, 250, 40, 20])
m.obj("plc", "prepend liveclock", [160, 380, 100, 20], 1, 1)
m.obj("met", "metro 20 ticks @active 1", [300, 380, 150, 20], 2, 1, ["bang"])
m.msg("mtick", "tick", [300, 410, 40, 20])

m.wire("min", 0, "mpass", 0)
m.wire("bopen", 0, "mopen", 0); m.wire("mopen", 0, "pc", 0); m.wire("pc", 0, "ed", 0)
m.wire("breload", 0, "js", 0); m.wire("ltd", 0, "breload", 0)
m.wire("js", 0, "mo", 0)
m.wire("js", 1, "ed", 0); m.wire("ed", 0, "js", 0)
m.wire("rmi", 0, "pmi", 0); m.wire("pmi", 0, "js", 0)
m.wire("rsx", 0, "psx", 0); m.wire("psx", 0, "js", 0)
m.wire("js", 2, "set", 0); m.wire("set", 0, "st", 0)
m.wire("tg", 0, "plc", 0); m.wire("plc", 0, "js", 0)
m.wire("min", 0, "ptin", 0); m.wire("ptin", 0, "js", 0)        # the track input: CC for 12 / 16
m.wire("blearn", 0, "js", 0)
m.wire("lm", 0, "ncc", 0); m.wire("ncc", 0, "pcc", 0); m.wire("pcc", 0, "js", 0)
m.wire("js", 3, "ncc", 0)                                       # learned number, shown without output
m.wire("ttr", 0, "ptf", 0); m.wire("ptf", 0, "js", 0)
m.wire("met", 0, "mtick", 0); m.wire("mtick", 0, "js", 0)

# ---------------- in device ----------------
r = Patch()
r.box("title", "comment", [8, 4, 300, 18], show=True, text="TD-3 Live Pattern In", numinlets=1, numoutlets=0, fontsize=12.0)
r.box("hint", "comment", [8, 28, 300, 60], show=True, linecount=4, numinlets=1, numoutlets=0,
      text="Put this on a track with MIDI From TD-3 and Monitor In. It passes what the TD-3 sends to the TD-3 Live Pattern device.")
r.box("lim", "comment", [0, 170, 133, 20], text="Device vertical limit", hidden=1, numinlets=1, numoutlets=0)
r.obj("min", "midiin", [8, 210, 40, 20], 1, 1, ["int"])
r.obj("mpass", "midiout", [8, 250, 47, 20], 1, 0)
r.obj("smi", "send td3lp_mi", [80, 250, 90, 20], 1, 0)
r.obj("sx", "sysexin", [200, 210, 47, 20], 1, 1, ["int"])
r.obj("ssx", "send td3lp_sx", [200, 250, 90, 20], 1, 0)
r.wire("min", 0, "mpass", 0); r.wire("min", 0, "smi", 0)
r.wire("sx", 0, "ssx", 0)

main_out, appv = device("TD-3 Live Pattern", m, 420)
# fill in the subpatcher now that the app version is known
for b in m.boxes:
    if b["box"]["id"] == "ed":
        b["box"]["patcher"] = {"fileversion": 1, "appversion": appv, "classnamespace": "box",
                               "rect": [80.0, 80.0, 1200.0, 820.0], "openinpresentation": 0,
                               "boxes": ed.boxes, "lines": ed.lines}
main_out, _ = device("TD-3 Live Pattern", m, 420)
in_out, _ = device("TD-3 Live Pattern In", r, 320)

if "--no-copy" not in sys.argv:
    (DEST / "web").mkdir(parents=True, exist_ok=True)
    for f in (main_out, in_out, HERE / "td3bridge.js"):
        shutil.copy2(f, DEST / f.name)
    for f in WEB_FILES:
        shutil.copy2(WEB / f, DEST / "web" / f)
    print("copied to", DEST)
