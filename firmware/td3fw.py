#!/usr/bin/env python3
"""TD-3 firmware SysEx file <-> flat image (decoder/encoder).

Same format and rules as rv0's flasher (https://td-3-n0nx0xed.rv0.be/core.js,
functions parse/headerInfo/decode/encode):

  header frame  F0 00 20 32 00 01 0A 0A 00 <size le7 x4> <sum le7 x4> <text..> <v1 v2 v3> F7
  data frames   F0 00 20 32 00 01 0A 0B 00 <idx lo> <idx hi> 00 00 <2 bytes per image byte> F7
                image byte = ((b0>>2)&15)<<4 | ((b1>>2)&15); bits 0x43 of each byte are
                filler, copied from a template file when encoding.
  checksum      sum of all image bytes mod 2**28
  load address  image offset 0 = 0x08002800 (the TD-3 bootloader sits below)

Usage:
  td3fw.py decode  IN.syx OUT.bin        decode, check size + checksum
  td3fw.py encode  TEMPLATE.syx IN.bin OUT.syx   encode IN.bin, filler bits from TEMPLATE
  td3fw.py check   IN.syx                decode -> encode with itself -> must be byte-exact
  td3fw.py info    IN.syx

This script only reads and writes files. It never talks to MIDI.
"""
import hashlib
import sys

PREFIX = bytes([0xF0, 0x00, 0x20, 0x32, 0x00, 0x01, 0x0A])
BASE = 0x08002800


def frames(data):
    out, at = [], 0
    while True:
        s = data.find(0xF0, at)
        if s < 0:
            return out
        e = data.find(0xF7, s)
        if e < 0:
            raise ValueError("unterminated SysEx")
        out.append(data[s:e + 1])
        at = e + 1


def le7(f, o):
    return f[o] | (f[o + 1] << 7) | (f[o + 2] << 14) | (f[o + 3] << 21)


def parse(data):
    fr = frames(data)
    if not fr or not all(f.startswith(PREFIX) for f in fr):
        raise ValueError("not a TD-3 SysEx file")
    hdr = [f for f in fr if f[7] == 0x0A]
    blocks = [f for f in fr if f[7] == 0x0B]
    if len(hdr) != 1 or len(hdr) + len(blocks) != len(fr):
        raise ValueError("not a TD-3 firmware update file")
    for i, f in enumerate(blocks):
        if (f[9] | (f[10] << 7)) != i:
            raise ValueError("frame %d out of order" % i)
    return hdr[0], blocks


def header_info(h):
    text = bytes(h[17:len(h) - 4]).replace(b"\0", b" ").decode("latin-1").strip()
    return {"size": le7(h, 9), "sum": le7(h, 13), "text": text,
            "version": ".".join(str(x) for x in h[len(h) - 4:len(h) - 1])}


def decode(data):
    hdr, blocks = parse(data)
    info = header_info(hdr)
    img = bytearray()
    for f in blocks:
        for i in range(13, len(f) - 1, 2):
            img.append((((f[i] >> 2) & 15) << 4) | ((f[i + 1] >> 2) & 15))
    if len(img) != info["size"]:
        raise ValueError("size mismatch: header %d, data %d" % (info["size"], len(img)))
    if sum(img) % (1 << 28) != info["sum"]:
        raise ValueError("checksum mismatch")
    return bytes(img), info


def encode(template, img):
    """Port of rv0's encode(): header + frames from the template, payload bits replaced."""
    hdr, blocks = parse(template)
    per = (len(blocks[0]) - 14) // 2
    nfr = -(-len(img) // per)
    total = sum(img)
    nh = bytearray(hdr)
    for k in range(4):
        nh[9 + k] = (len(img) >> (7 * k)) & 0x7F
        nh[13 + k] = (total >> (7 * k)) & 0x7F
    out = [bytes(nh)]
    for k in range(nfr):
        n = min(per, len(img) - k * per)
        alt = blocks[k % (len(blocks) - 1)]
        tpl = blocks[k] if k < len(blocks) else alt
        g = bytearray(13 + 2 * n + 1)
        g[0:13] = tpl[0:13]
        g[9] = k & 0x7F
        g[10] = k >> 7
        for i in range(2 * n):
            g[13 + i] = tpl[13 + i] if 13 + i < len(tpl) - 1 else alt[13 + i]
        for i in range(n):
            b = img[k * per + i]
            g[13 + 2 * i] = (g[13 + 2 * i] & 0x43) | ((b >> 4) << 2)
            g[14 + 2 * i] = (g[14 + 2 * i] & 0x43) | ((b & 15) << 2)
        g[-1] = 0xF7
        out.append(bytes(g))
    return b"".join(out)


def main(argv):
    if len(argv) < 3:
        print(__doc__)
        return 2
    cmd = argv[1]
    if cmd == "decode":
        img, info = decode(open(argv[2], "rb").read())
        open(argv[3], "wb").write(img)
        print(info, "sha256", hashlib.sha256(img).hexdigest())
    elif cmd == "encode":
        tpl = open(argv[2], "rb").read()
        img = open(argv[3], "rb").read()
        syx = encode(tpl, img)
        back, info = decode(syx)
        assert back == img, "round trip failed"
        open(argv[4], "wb").write(syx)
        print("wrote", argv[4], len(syx), "bytes;", info, "sha256(img)", hashlib.sha256(img).hexdigest())
    elif cmd == "check":
        data = open(argv[2], "rb").read()
        img, info = decode(data)
        again = encode(data, img)
        print(info)
        print("image", len(img), "bytes, ends at 0x%08X" % (BASE + len(img)),
              "sha256", hashlib.sha256(img).hexdigest())
        print("re-encode byte-exact:", again == data)
        return 0 if again == data else 1
    elif cmd == "info":
        hdr, blocks = parse(open(argv[2], "rb").read())
        print(header_info(hdr), len(blocks), "data frames")
    else:
        print(__doc__)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
