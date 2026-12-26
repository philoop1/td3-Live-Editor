#!/usr/bin/env python3
"""Make or apply a plus patch file (JSON) that holds ONLY our own bytes.

    mkpatch.py make  RV0.syx PLUS.syx OUT.json [--name NAME]   diff rv0's image against the plus image
    mkpatch.py apply RV0.syx PATCH.json OUT.syx                 reference for the web app: same steps

The JSON never contains Behringer's or rv0's code: only the bytes where the plus image differs
from rv0's image, plus the bytes appended after rv0's image end. Everyone brings rv0's file.

Format (version 1):
  {"format": "td3-plus-patch", "version": 1, "name": "...",
   "base":   {"sha256": <sha256 of rv0's decoded image>, "size": <bytes>},
   "result": {"sha256": <sha256 of the patched image>, "size": <bytes>, "sum": <checksum>},
   "runs":   [[<image offset>, "<hex bytes>"], ...]}          offsets from 0x08002800
Apply: decode rv0's .syx (td3fw.decode), check base.sha256, extend the image to result.size
(new bytes 0x00, every one of them is covered by a run), write each run, check result.sha256,
encode with rv0's .syx as template (td3fw.encode). Any mismatch: stop, flash nothing.
"""
import hashlib
import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import td3fw  # noqa: E402

GAP = 0   # no foreign byte inside a run: runs hold only bytes that differ from rv0 (or are appended)


def make(base, plus, name):
    runs, i, n = [], 0, len(plus)
    while i < n:
        if i < len(base) and base[i] == plus[i]:
            i += 1
            continue
        s, e = i, i + 1
        while e < n:
            if e >= len(base) or base[e] != plus[e]:
                e += 1
                continue
            k = e
            while k < n and k < len(base) and base[k] == plus[k] and k - e < GAP:
                k += 1
            if k < n and k - e < GAP:
                e = k
            else:
                break
        runs.append([s, plus[s:e].hex()])
        i = e
    return {"format": "td3-plus-patch", "version": 1, "name": name,
            "base": {"sha256": hashlib.sha256(base).hexdigest(), "size": len(base)},
            "result": {"sha256": hashlib.sha256(plus).hexdigest(), "size": len(plus),
                       "sum": sum(plus) % (1 << 28)},
            "runs": runs}


def apply(base, patch):
    if patch.get("format") != "td3-plus-patch" or patch.get("version") != 1:
        raise ValueError("unknown patch format")
    if hashlib.sha256(base).hexdigest() != patch["base"]["sha256"]:
        raise ValueError("this is not the firmware file the patch was made for")
    img = bytearray(base) + bytes(max(0, patch["result"]["size"] - len(base)))
    del img[patch["result"]["size"]:]
    for off, hx in patch["runs"]:
        b = bytes.fromhex(hx)
        img[off:off + len(b)] = b
    if hashlib.sha256(img).hexdigest() != patch["result"]["sha256"]:
        raise ValueError("patched image does not match")
    return bytes(img)


def main(a):
    if len(a) >= 5 and a[1] == "make":
        base, _ = td3fw.decode(open(a[2], "rb").read())
        plus, _ = td3fw.decode(open(a[3], "rb").read())
        name = a[a.index("--name") + 1] if "--name" in a else os.path.splitext(os.path.basename(a[3]))[0]
        p = make(base, plus, name)
        assert apply(base, p) == plus
        tail = max(0, len(plus) - len(base))
        ours = sum(len(h) // 2 for _, h in p["runs"])
        open(a[4], "w").write(json.dumps(p, indent=1) + "\n")
        print("wrote", a[4], len(p["runs"]), "runs,", ours, "bytes (", tail, "appended ); base",
              len(base), "-> result", len(plus))
        return 0
    if len(a) >= 5 and a[1] == "apply":
        raw = open(a[2], "rb").read()
        base, _ = td3fw.decode(raw)
        img = apply(base, json.load(open(a[3])))
        syx = td3fw.encode(raw, img)
        assert td3fw.decode(syx)[0] == img
        open(a[4], "wb").write(syx)
        print("wrote", a[4], len(syx), "bytes, sha256(file)", hashlib.sha256(syx).hexdigest()[:12])
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
