"""Build TD-3-n0nx0xed 30.3.0 "plus" (personal use only, never distribute the output).

python firmware/patch/build.py I:/Downloads/td-3-n0nx0xed_30.3.0.syx firmware/out/td-3-n0nx0xed_30.3.0-plus.syx

Needs keystone-engine and capstone. Writes nothing but the output file (and a .bin next to it).
"""
import hashlib, os, re, sys
from keystone import Ks, KS_ARCH_ARM, KS_MODE_THUMB
from capstone import Cs, CS_ARCH_ARM, CS_MODE_THUMB

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import td3fw  # noqa: E402

BASE = 0x08002800
N0N_SHA = "5889e7694146"           # prefix of rv0's fingerprint for 30.3.0
MAX_IMG = 0xD800

# original bytes that must be found before patching (address: hex)
EXPECT = {
    0x0800A1EC: "dff86483",          # ldr.w r8, [pc, #0x364]        -> bl hook
    0x0800DE94: "f5f768fb",          # bl 0x08003568 (Start+Clear)   -> bl rnd_cur
    0x0800A23A: "fcf72dfe",          # bl 0x08006E98 (SysEx 58)      -> bl rnd_cur
}
REGION_SHA = {                       # sha256 prefix of the original bytes of in-image areas
    (0x080035FC, 88): "9e5d154c33809602",    # dead stock block (gate/accent test pulse)       -> D1
    (0x08003B88, 248): "f84530dd2e6fb13c",   # rv0 rand_fill + its literal pool                -> RF, RC
    (0x080075BC, 24): "0d9e274ab95c772b",    # dead branch (rv0 made bls at 0x080075BA a b)    -> T48A
    (0x080086A2, 18): "fdbac46fde63b735",    # dead LED-mode branch (rv0 cbz->b at 0x080086A0) -> T48B
    (0x0800A8D4, 20): "90be9ac6322dad45",    # 0x78 pattern write: "running -> reload later" + copy loop -> LV
    (0x080028D4, 120): "f2e82250bc74d504",   # vector table, zero (unused) slots + 3 kept entries  -> VEC
    (0x080054D0, 16): "2162c3ad16596872",    # rv0 pattern change: B88 slot for 0x080095C4         -> SA
    (0x080054FC, 16): "09667b770d124e2a",    # rv0 pattern change: B88 slot for decoder 0x080059D8 -> SB
    (0x08004500, 12): "5bfa526f03a40972",    # B88 slot for 0x080093A8                              -> SC
    (0x080093FC, 18): "66fe75cfde54103b",    # end of 0x080093E0: B88 slot                          -> SD
    (0x0800814C, 4): "42308e6f16b858d2",     # stock chain advance: load last/current              -> SE
    (0x0800DF14, 14): "a21fadb52f302d19",    # key scan: skip while randomize flag = 1             -> SF
    (0x08002A3E, 14): "d03cc38283f2d7d7",    # dead stock delay loop (no reference)                 -> K1
    (0x080086DA, 14): "5f5e6c6e8225cccb",    # dead LED-mode tail                                   -> K2
    (0x080051EA, 2): "e5b05d8f4b55456f",     # chain keys: cmp r3, #3 (later key)                   -> KA
    (0x080051FA, 4): "d8650a31574c2a8e",     # chain keys: add.w r8, r8, #1                         -> KB
    (0x08005304, 2): "e5b05d8f4b55456f",     # chain keys: cmp r3, #3 (earlier key)                 -> KC
    (0x08005314, 4): "d8650a31574c2a8e",     # chain keys: add.w r8, r8, #1                         -> KD
    (0x0800DD10, 32): "86cde63b0c0e4956",    # rv0 wrapper "all 64 patterns" (blank EEPROM only)    -> PC1
    (0x08003568, 8): "0471e481d424ecb4",     # rv0 stub rand_fill(0, 64)                            -> PC3
    (0x08006290, 6): "8d317346cf31a9a4",     # MIDI event handler: subs r0, #4; add.w ip, sp, #8    -> PCH
    (0x0800AD12, 4): "697c28664e23ca29",     # start, blank EEPROM: bl 0x08006E98                   -> BOOT
    (0x0800623A, 2): "c52d66417e7a6efd",     # MIDI handler running gate: bne 0x080062AE            -> RUN
    (0x0800A25C, 4): "db1395f24af3187f",     # SysEx tbb 79/7A/7B/7C targets                        -> TBB
    (0x0800A28C, 2): "98f6f01892bf8e04",     # 03 sub 0x20: beq 0x0800A2C4                          -> P20
    (0x0800A2A6, 2): "83d392866c1e6486",     # 03 sub 0x21: beq 0x0800A2EA                          -> P21
    (0x08006238, 2): "b89f6c155ea697da",     # MIDI handler running gate: cmp r0, #0xB              -> RUN2
    (0x0800A448, 246): "12431812ddd4b94d",   # freed poly chain 7B/7C handlers (5a)                -> NH
    (0x0800DADC, 26): "c38f601be904adaa",    # rv0 START with external clock: arm + tail (7e)       -> STK
    (0x0800DB5E, 16): "867b9dc70b7cb9b9",    # rv0 MIDI Start: counter reset (7e)                    -> FAS
    (0x08006460, 4): "d9a0ff68cefd8e0c",      # MIDI Stop: strb.w r5, [r7, #0x48] (7f)                -> FCH
    (0x080064CA, 4): "a03893c583eae49e",      # MIDI Continue: str.w r6, [fp] (7h)                     -> FBH
    (0x0800281C, 16): "374708fff7719dd5",     # reserved vector slots 7-10, all zero (7i)               -> VR
    (0x0800420C, 4): "644341c0858328aa",     # chain LEDs: add r1, r6; uxtb r1, r1                    -> LD
    (0x08008034, 4): "16b7158ab5a09d64",     # step playback: ldr r0,[r4,#0x14]; ldr r1,[r4,#0x2c]     -> PB
    (0x0800E636, 4): "9f18475f37b9c0c9",     # write-mode key dispatch: bl 0x08005614 (rv0 mod page)  -> PKH
    (0x0800A2EA, 58): "a893911857d5c054",    # dead 03 21 handler (5a)                                -> PR
    (0x0800A3B8, 52): "699dd664fe2f1f63",    # dead 79 handler (5a)                                   -> PL
    (0x0800A2C4, 34): "1bb07bc2fda2c7ba",    # dead 03 20 handler (5a)                                -> PD
    (0x0800A43A, 2): "82e3cc3ddc3d2871",     # 7E trampoline: b 0x0800A7BA (poly status query)          -> T7E
    (0x0800800E, 4): "89b173ab6e2a5baa",     # step playback: ldrb r3,[r4,#8]; ldrh r2,[r5,#0x36]        -> RSH
    (0x08009F40, 104): "825f581644dabbf1",   # 7E reply builder, dead once 7E is off                    -> RS
    (0x08002E48, 40): "c687cec2827f43bc",    # dead all-notes-off (only caller was 03 21)              -> PG
    (0x0800A420, 26): "44a051f4b100044a",    # dead 7A handler                                          -> PD2
    (0x0800A330, 14): "de0ea1918c739baa",            # dead 03 21 tail                                          -> PSA
    (0x0800722C, 12): "67fda48a7895826a",            # dead poly timeout setter (callers 03 20/21, 79, 7A)       -> PSB
}


def bl(src, dst):
    off = dst - (src + 4)
    assert -(1 << 24) <= off < (1 << 24) and off % 2 == 0
    s = 1 if off < 0 else 0
    imm = off & 0x1FFFFFF
    i1, i2 = (imm >> 23) & 1, (imm >> 22) & 1
    j1, j2 = (1 - i1) ^ s, (1 - i2) ^ s
    hi = 0xF000 | (s << 10) | ((imm >> 12) & 0x3FF)
    lo = 0xD000 | (j1 << 13) | (j2 << 11) | ((imm >> 1) & 0x7FF)
    return bytes([hi & 0xFF, hi >> 8, lo & 0xFF, lo >> 8])


def regions(path):
    src = open(path, encoding="utf-8").read()
    out = []
    for r in re.split(r"^@@ region ", src, flags=re.M)[1:]:
        head, body = r.split("\n", 1)
        name, addr, size = head.split()[:3]
        lines = [l.split("@")[0].rstrip() for l in body.splitlines()]
        code = "\n".join(l for l in lines if l.strip())
        enc, _ = Ks(KS_ARCH_ARM, KS_MODE_THUMB).asm(code, int(addr, 16))
        out.append((name, int(addr, 16), int(size), bytes(enc)))
    return out


def main(src_syx, out_syx):
    tpl = open(src_syx, "rb").read()
    img, info = td3fw.decode(tpl)
    sha = hashlib.sha256(img).hexdigest()
    assert sha.startswith(N0N_SHA), "not rv0's TD-3-n0nx0xed 30.3.0: " + sha
    img = bytearray(img)
    print("input ok:", len(img), "bytes, sha256", sha[:12])

    for a, h in EXPECT.items():
        if h:
            got = img[a - BASE:a - BASE + 4].hex()
            assert got == h, "unexpected bytes at %08X: %s" % (a, got)

    for (a, n), h in REGION_SHA.items():
        got = hashlib.sha256(bytes(img[a - BASE:a - BASE + n])).hexdigest()
        assert got.startswith(h), "unexpected region at %08X" % a

    regs = regions(os.path.join(HERE, "n0nplus.s"))
    addr = {}
    for name, a, size, code in regs:
        assert len(code) <= size, "%s too big: %d > %d" % (name, len(code), size)
        addr[name] = (a, code)
        print("region %-3s %08X %3d / %3d bytes" % (name, a, len(code), size))

    # in-image regions: must lie inside a checked area; fill with code, pad with nops (00 BF)
    for name, a, size, code in regs:
        if name == "END":
            continue
        assert any(x <= a and a + size <= x + n for (x, n) in REGION_SHA), name + " outside checked areas"
        assert size % 2 == 0 or len(code) == size
        pad = bytes(code) + b"\x00\xbf" * ((size - len(code)) // 2)
        img[a - BASE:a - BASE + size] = pad
    # END region: append
    a, code = addr["END"]
    assert a - BASE == len(img), "END region must start at image end"
    img += code
    assert len(img) <= MAX_IMG

    # VEC: the used vector entries inside the region must be unchanged, every other word was zero
    va, vcode = addr["VEC"]
    orig = td3fw.decode(tpl)[0]
    for k in range(0, 120, 4):
        o = orig[va - BASE + k:va - BASE + k + 4]
        if o != b"\0\0\0\0":
            assert img[va - BASE + k:va - BASE + k + 4] == o, "VEC: vector entry moved at %08X" % (va + k)

    # rnd_cur = the "push {r3, lr}" inside RF
    rf_a, rf_code = addr["RF"]
    k = rf_code.rfind(b"\x08\xb5")
    assert k > 0
    rnd_cur = rf_a + k
    hook = addr["END"][0]
    for src, dst in ((0x0800A1EC, hook), (0x0800DE94, rnd_cur), (0x0800A23A, rnd_cur)):
        img[src - BASE:src - BASE + 4] = bl(src, dst)
    print("hook %08X, rnd_cur %08X" % (hook, rnd_cur))

    syx = td3fw.encode(tpl, bytes(img))
    back, info2 = td3fw.decode(syx)
    assert back == bytes(img), "round trip failed"
    os.makedirs(os.path.dirname(os.path.abspath(out_syx)), exist_ok=True)
    open(out_syx, "wb").write(syx)
    open(os.path.splitext(out_syx)[0] + ".bin", "wb").write(img)
    print("wrote", out_syx, len(syx), "bytes; image", len(img), "bytes, checksum",
          hex(info2["sum"]), "sha256", hashlib.sha256(img).hexdigest()[:12])

    md = Cs(CS_ARCH_ARM, CS_MODE_THUMB)
    # every branch target inside a patched region must stay inside the image (keystone once
    # mis-encoded conditional b.w to absolute targets)
    for name, a, size, code in regs:
        for i in md.disasm(bytes(img[a - BASE:a - BASE + len(code)]), a):
            if i.mnemonic.startswith("b") and i.op_str.startswith("#"):
                t = int(i.op_str[1:], 16)
                assert BASE <= t < BASE + len(img), "%s: bad branch %08X -> %08X" % (name, i.address, t)
    for src in (0x0800A1EC, 0x0800DE94, 0x0800A23A, 0x0800420C, 0x08006290, 0x0800AD12, 0x08006238, 0x0800A288, 0x0800A2A4, 0x08008034, 0x0800E636, 0x0800800E, 0x0800A43A):  # region disassembly: see NOTES / tdis
        for i in md.disasm(bytes(img[src - BASE:src - BASE + 4]), src):
            print("  %08X: %s %s" % (i.address, i.mnemonic, i.op_str))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
