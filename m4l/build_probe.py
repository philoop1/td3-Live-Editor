"""Build the 'TD-3 Probe' Max MIDI Effect (.amxd) from Live 12's own Max MIDI Effect template.

.amxd = b'ampf' u32(4) b'mmmm' b'meta' u32(4) u32(0) b'ptch' u32(len) + patcher JSON + b'\\0'
(read off Live's template). Writes m4l/TD-3 Probe.amxd and copies it with td3probe.js into
the User Library folder Presets/MIDI Effects/Max MIDI Effect/TD-3 Live Pattern.

    python m4l/build_probe.py
"""
import json, shutil, struct, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
TEMPLATE = Path(r"C:\ProgramData\Ableton\Live 12 Suite\Resources\Misc\Max Devices\Max MIDI Effect.amxd")
DEST = Path(r"E:\2014 Ableton\Ableton\User Library\Presets\MIDI Effects\Max MIDI Effect\TD-3 Live Pattern")
NAME = "TD-3 Probe"
IMP = Path(r"E:\2014 Ableton\Max\impmidi")


def read_amxd(p):
    d = p.read_bytes()
    assert d[:4] == b"ampf" and d[24:28] == b"ptch", "unexpected .amxd layout"
    n = struct.unpack("<I", d[28:32])[0]
    return d[:24], json.loads(d[32:32 + n].rstrip(b"\0").decode("utf-8"))


def write_amxd(p, head, patch):
    body = json.dumps(patch, indent="\t").encode("utf-8") + b"\n\0"
    p.write_bytes(head + b"ptch" + struct.pack("<I", len(body)) + body)


boxes, lines = [], []


def box(id, maxclass, rect, show=False, **kw):
    b = {"id": id, "maxclass": maxclass, "patching_rect": rect, "fontname": "Arial Bold", "fontsize": 10.0}
    if show:   # part of the device's face (presentation mode)
        b["presentation"] = 1
        b["presentation_rect"] = rect
    b.update(kw)
    boxes.append({"box": b})


def obj(id, text, rect, ins, outs, types=None, **kw):
    box(id, "newobj", rect, text=text, numinlets=ins, numoutlets=outs, outlettype=types or [""] * outs, **kw)


def wire(a, ao, b, bi):
    lines.append({"patchline": {"source": [a, ao], "destination": [b, bi]}})


# ---- visible part (the device shows y < 169) ----
box("title", "comment", [8, 4, 360, 18], show=True, text="TD-3 Probe – SysEx straight to the port (imp.midi)", numinlets=1, numoutlets=0)
box("co", "comment", [8, 26, 30, 18], show=True, text="out", numinlets=1, numoutlets=0)
box("om", "umenu", [36, 26, 200, 20], show=True, numinlets=1, numoutlets=3, outlettype=["int", "", ""], items=[], parameter_enable=0)
box("ci", "comment", [248, 26, 20, 18], show=True, text="in", numinlets=1, numoutlets=0)
box("im", "umenu", [268, 26, 200, 20], show=True, numinlets=1, numoutlets=3, outlettype=["int", "", ""], items=[], parameter_enable=0)
box("cg", "comment", [8, 52, 60, 18], show=True, text="group 0-3", numinlets=1, numoutlets=0)
box("ng", "number", [62, 52, 40, 20], show=True, minimum=0, maximum=3, numinlets=1, numoutlets=2, outlettype=["", "bang"], parameter_enable=0)
box("cp", "comment", [110, 52, 70, 18], show=True, text="pattern 0-15", numinlets=1, numoutlets=0)
box("np", "number", [178, 52, 40, 20], show=True, minimum=0, maximum=15, numinlets=1, numoutlets=2, outlettype=["", "bang"], parameter_enable=0)
box("bs", "message", [230, 52, 40, 20], show=True, text="send", numinlets=2, numoutlets=1, outlettype=[""])
box("st", "textedit", [8, 78, 560, 86], show=True, text="loading …", readonly=1, lines=0, wordwrap=1,
    numinlets=1, numoutlets=4, outlettype=["", "int", "", ""], fontsize=11.0)
box("lim", "comment", [0, 170, 133, 20], text="Device vertical limit", hidden=1, numinlets=1, numoutlets=0)

# ---- plumbing (below the device's visible area) ----
obj("min", "midiin", [8, 210, 40, 20], 1, 1, ["int"])
obj("mout", "midiout", [8, 250, 47, 20], 1, 0)                      # Live's own MIDI passes straight through
obj("lb", "loadbang", [400, 200, 60, 20], 1, 1, ["bang"])
obj("tb", "t b b", [400, 225, 40, 20], 1, 2, ["bang", "bang"])
box("mc", "message", [450, 250, 70, 20], text="controllers", numinlets=2, numoutlets=1, outlettype=[""])
obj("infoO", "imp.midiinfo", [400, 280, 80, 20], 1, 2)
obj("infoI", "imp.midiinfo", [490, 280, 80, 20], 1, 2)
obj("po", "prepend outport", [300, 210, 90, 20], 1, 1)
obj("pi", "prepend inport", [300, 235, 85, 20], 1, 1)
obj("pg", "prepend group", [62, 210, 80, 20], 1, 1)
obj("pp", "prepend pattern", [150, 210, 90, 20], 1, 1)
obj("js", "js td3probe.js", [62, 270, 240, 20], 1, 5, varname="td3js")
obj("pol", "prepend outlist", [400, 310, 90, 20], 1, 1)
obj("pil", "prepend inlist", [500, 310, 85, 20], 1, 1)
# imp.midiout / imp.sysexin are NOT in the patch: the script creates them only once a
# port is picked in the menus (an imp object without a port opens the first port it finds)
obj("ook", "prepend outok", [62, 340, 80, 20], 1, 1, varname="ook")
obj("iok", "prepend inok", [180, 340, 75, 20], 1, 1, varname="iok")
obj("set", "prepend set", [300, 310, 70, 20], 1, 1)

wire("min", 0, "mout", 0)
wire("lb", 0, "tb", 0); wire("tb", 1, "infoO", 0); wire("tb", 0, "mc", 0); wire("mc", 0, "infoI", 0)
wire("infoO", 0, "om", 0); wire("infoI", 0, "im", 0)
wire("infoO", 0, "pol", 0); wire("infoI", 0, "pil", 0)   # the script sees the port lists too
wire("pol", 0, "js", 0); wire("pil", 0, "js", 0)
wire("js", 3, "om", 0); wire("js", 4, "im", 0)          # show the auto pick in the menus
wire("om", 1, "po", 0); wire("im", 1, "pi", 0)
wire("po", 0, "js", 0); wire("pi", 0, "js", 0)
wire("ng", 0, "pg", 0); wire("np", 0, "pp", 0)
wire("pg", 0, "js", 0); wire("pp", 0, "js", 0)
wire("bs", 0, "js", 0)
wire("ook", 0, "js", 0); wire("iok", 0, "js", 0)
wire("js", 2, "set", 0); wire("set", 0, "st", 0)

head, patch = read_amxd(TEMPLATE)
assert head[8:12] == b"mmmm", "template is not a MIDI effect"
pt = patch["patcher"]
pt["boxes"], pt["lines"] = boxes, lines
pt["title"] = NAME
pt["devicewidth"] = 580.0
pt["rect"] = [65.0, 120.0, 640.0, 420.0]
pt["openinpresentation"] = 1

out = HERE / f"{NAME}.amxd"
write_amxd(out, head, patch)
# check: it reads back
h2, p2 = read_amxd(out)
assert h2 == head and len(p2["patcher"]["boxes"]) == len(boxes)
print("built", out, out.stat().st_size, "bytes")

if "--no-copy" not in sys.argv:
    DEST.mkdir(parents=True, exist_ok=True)
    shutil.copy2(out, DEST / out.name)
    shutil.copy2(HERE / "td3probe.js", DEST / "td3probe.js")
    # imp.midi externals (CC BY-SA 4.0, David Butler / The Impersonal Stereo) next to the device
    for x in ("imp.midiout", "imp.sysexin", "imp.midiinfo"):
        src, dst = IMP / f"{x}.mxe64", DEST / f"{x}.mxe64"
        if not dst.exists() or dst.stat().st_size != src.stat().st_size:   # Live may hold it open
            shutil.copy2(src, dst)
    print("copied to", DEST)
