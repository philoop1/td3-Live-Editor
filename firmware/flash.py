#!/usr/bin/env python3
"""Flash a TD-3 firmware update file (.syx) over USB MIDI. Windows only, no extra packages.

    python firmware\\flash.py FILE.syx           check the file, back up all patterns, ask, flash
    python firmware\\flash.py FILE.syx --no-backup
    python firmware\\flash.py --list             show the MIDI ports
    python firmware\\flash.py --selftest         run everything against a simulated TD-3 (no MIDI)

Same protocol as rv0's flasher (td-3-n0nx0xed.rv0.be, core.js, function flash):
  02            -> 03 m        m = 00 firmware running, 31 update mode
  08 00         -> 09 00 a b c firmware version
  03 30         -> 01 ..       running: reboot into update mode; update mode: start
  each frame of the file -> 01 00 00 (anything else = rejected)
  77 g p        -> 78 g p ...  pattern backup (stock)
The TD-3 bootloader (below 0x08002800) is never touched, so update mode is always reachable:
if anything stops halfway, run the script again, it continues in update mode.

Only one program at a time can use the TD-3's MIDI port on Windows: close the web app,
SynthTribe, MIDI-OX and the DAW first.
"""
import argparse
import ctypes
import hashlib
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import td3fw  # noqa: E402

PREFIX = bytes([0xF0, 0x00, 0x20, 0x32, 0x00, 0x01, 0x0A])


def msg(body):
    return PREFIX + bytes(body) + b"\xF7"


class Fail(Exception):
    pass


# ---------------------------------------------------------------- Windows MIDI (winmm)

class WinMidi:
    """One TD-3 connection: an input and an output port with the same name part."""
    MHDR_DONE = 1
    BUFS, BUFSZ = 8, 1024

    class MIDIHDR(ctypes.Structure):
        _fields_ = [("lpData", ctypes.c_void_p), ("dwBufferLength", ctypes.c_uint32),
                    ("dwBytesRecorded", ctypes.c_uint32), ("dwUser", ctypes.c_void_p),
                    ("dwFlags", ctypes.c_uint32), ("lpNext", ctypes.c_void_p),
                    ("reserved", ctypes.c_void_p), ("dwOffset", ctypes.c_uint32),
                    ("dwReserved", ctypes.c_void_p * 8)]

    class INCAPS(ctypes.Structure):
        _fields_ = [("wMid", ctypes.c_uint16), ("wPid", ctypes.c_uint16), ("vDriverVersion", ctypes.c_uint32),
                    ("szPname", ctypes.c_wchar * 32), ("dwSupport", ctypes.c_uint32)]

    class OUTCAPS(ctypes.Structure):
        _fields_ = [("wMid", ctypes.c_uint16), ("wPid", ctypes.c_uint16), ("vDriverVersion", ctypes.c_uint32),
                    ("szPname", ctypes.c_wchar * 32), ("wTechnology", ctypes.c_uint16),
                    ("wVoices", ctypes.c_uint16), ("wNotes", ctypes.c_uint16),
                    ("wChannelMask", ctypes.c_uint16), ("dwSupport", ctypes.c_uint32)]

    def __init__(self):
        if os.name != "nt":
            raise Fail("Dieses Skript läuft nur unter Windows.")
        self.mm = ctypes.WinDLL("winmm")
        self.hin = self.hout = None
        self.hdrs = []

    def ports(self):
        ins, outs = [], []
        for i in range(self.mm.midiInGetNumDevs()):
            c = self.INCAPS()
            if self.mm.midiInGetDevCapsW(i, ctypes.byref(c), ctypes.sizeof(c)) == 0:
                ins.append(c.szPname)
        for i in range(self.mm.midiOutGetNumDevs()):
            c = self.OUTCAPS()
            if self.mm.midiOutGetDevCapsW(i, ctypes.byref(c), ctypes.sizeof(c)) == 0:
                outs.append(c.szPname)
        return ins, outs

    def open(self, name):
        """Open the first in/out port whose name contains name. Returns False if not there."""
        self.close()
        ins, outs = self.ports()
        ii = next((i for i, n in enumerate(ins) if name.lower() in n.lower()), None)
        oi = next((i for i, n in enumerate(outs) if name.lower() in n.lower()), None)
        if ii is None or oi is None:
            return False
        hin, hout = ctypes.c_void_p(), ctypes.c_void_p()
        r = self.mm.midiInOpen(ctypes.byref(hin), ii, None, None, 0)
        if r:
            raise Fail("Der MIDI-Eingang \"%s\" ist belegt (Fehler %d). Ist noch ein anderes Programm mit der "
                       "TD-3 verbunden (Web-App, SynthTribe, MIDI-OX, DAW)? Schließen, dann neu starten." % (ins[ii], r))
        r = self.mm.midiOutOpen(ctypes.byref(hout), oi, None, None, 0)
        if r:
            self.mm.midiInClose(hin)
            raise Fail("Der MIDI-Ausgang \"%s\" ist belegt (Fehler %d). Ist noch ein anderes Programm mit der "
                       "TD-3 verbunden (Web-App, SynthTribe, MIDI-OX, DAW)? Schließen, dann neu starten." % (outs[oi], r))
        self.hin, self.hout = hin, hout
        self.hdrs = []
        for _ in range(self.BUFS):
            buf = ctypes.create_string_buffer(self.BUFSZ)
            h = self.MIDIHDR()
            h.lpData = ctypes.cast(buf, ctypes.c_void_p)
            h.dwBufferLength = self.BUFSZ
            self.mm.midiInPrepareHeader(hin, ctypes.byref(h), ctypes.sizeof(h))
            self.mm.midiInAddBuffer(hin, ctypes.byref(h), ctypes.sizeof(h))
            self.hdrs.append((h, buf))
        self.mm.midiInStart(hin)
        self.pending = bytearray()
        self.queue = []
        return True

    def close(self):
        if self.hin:
            self.mm.midiInStop(self.hin)
            self.mm.midiInReset(self.hin)
            for h, _ in self.hdrs:
                self.mm.midiInUnprepareHeader(self.hin, ctypes.byref(h), ctypes.sizeof(h))
            self.mm.midiInClose(self.hin)
        if self.hout:
            self.mm.midiOutReset(self.hout)
            self.mm.midiOutClose(self.hout)
        self.hin = self.hout = None
        self.hdrs = []

    def send(self, data):
        buf = ctypes.create_string_buffer(bytes(data), len(data))
        h = self.MIDIHDR()
        h.lpData = ctypes.cast(buf, ctypes.c_void_p)
        h.dwBufferLength = len(data)
        self.mm.midiOutPrepareHeader(self.hout, ctypes.byref(h), ctypes.sizeof(h))
        r = self.mm.midiOutLongMsg(self.hout, ctypes.byref(h), ctypes.sizeof(h))
        if r:
            raise Fail("Senden fehlgeschlagen (Fehler %d). Ist die TD-3 noch verbunden?" % r)
        t = time.time() + 5
        while not (h.dwFlags & self.MHDR_DONE):
            if time.time() > t:
                raise Fail("Senden hängt. Ist die TD-3 noch verbunden?")
            time.sleep(0.001)
        self.mm.midiOutUnprepareHeader(self.hout, ctypes.byref(h), ctypes.sizeof(h))

    def recv(self, timeout):
        """Next complete SysEx message or None."""
        end = time.time() + timeout
        while True:
            for h, buf in self.hdrs:
                if h.dwFlags & self.MHDR_DONE:
                    self.pending += buf.raw[:h.dwBytesRecorded]
                    self.mm.midiInUnprepareHeader(self.hin, ctypes.byref(h), ctypes.sizeof(h))
                    h.dwFlags = 0
                    h.dwBytesRecorded = 0
                    self.mm.midiInPrepareHeader(self.hin, ctypes.byref(h), ctypes.sizeof(h))
                    self.mm.midiInAddBuffer(self.hin, ctypes.byref(h), ctypes.sizeof(h))
            while True:
                s = self.pending.find(0xF0)
                if s < 0:
                    self.pending.clear()
                    break
                e = self.pending.find(0xF7, s)
                if e < 0:
                    del self.pending[:s]
                    break
                self.queue.append(bytes(self.pending[s:e + 1]))
                del self.pending[:e + 1]
            if self.queue:
                return self.queue.pop(0)
            if time.time() > end:
                return None
            time.sleep(0.002)


# ---------------------------------------------------------------- simulated TD-3 (for --selftest)

class SimMidi:
    def __init__(self, drop_after=-1):
        self.mode, self.online, self.queue, self.received = 0x00, True, [], []
        self.reboot_at = None
        self.drop_after = drop_after
        self.pat = [bytes([g, p]) + bytes(112) for g in range(4) for p in range(16)]

    def ports(self):
        return (["TD-3"], ["TD-3"]) if self.online else ([], [])

    def open(self, name):
        if self.reboot_at and time.time() > self.reboot_at:
            self.online, self.mode, self.reboot_at = True, 0x31, None
        return self.online

    def close(self):
        pass

    def _reply(self, body):
        self.queue.append(msg(body))

    def send(self, d):
        if not self.online:
            raise Fail("Senden fehlgeschlagen")
        c = d[7]
        if c == 0x02:
            self._reply([0x03, self.mode])
        elif c == 0x08 and self.mode == 0:
            self._reply([0x09, 0x00, 30, 3, 0])
        elif c == 0x77 and self.mode == 0:
            self._reply([0x78] + list(self.pat[d[8] * 16 + d[9]]))
        elif c == 0x03 and d[8] == 0x30:
            self._reply([0x01, 0, 0])
            if self.mode == 0:
                self.online, self.reboot_at = False, time.time() + 0.3
        elif self.mode == 0x31 and c in (0x0A, 0x0B):
            self.received.append(d)
            if len(self.received) == self.drop_after:
                return
            self._reply([0x01, 0, 0])

    def recv(self, timeout):
        return self.queue.pop(0) if self.queue else None


# ---------------------------------------------------------------- protocol

class Link:
    def __init__(self, midi, name):
        self.m, self.name = midi, name

    def connect(self):
        return self.m.open(self.name)

    def request(self, body, reply, timeout):
        self.m.send(body if isinstance(body, (bytes, bytearray)) else msg(body))
        end = time.time() + timeout
        while True:
            r = self.m.recv(max(0.0, end - time.time()))
            if r is None:
                return None
            if r.startswith(PREFIX) and len(r) > 8 and r[7] == reply:
                return r

    def drain(self):
        while self.m.recv(0.05) is not None:
            pass

    def mode(self, timeout=1.0):
        r = self.request([0x02], 0x03, timeout)
        return None if r is None else r[8]


def backup(link, path, say):
    out = bytearray()
    for g in range(4):
        for p in range(16):
            r = None
            for _ in range(3):
                r = link.request([0x77, g, p], 0x78, 2.0)
                if r:
                    break
            if not r or r[8] != g or r[9] != p:
                raise Fail("Keine Antwort beim Sichern von Gruppe %d Pattern %d." % (g + 1, p + 1))
            out += r
            time.sleep(0.02)
        say("  Gruppe %d gesichert" % (g + 1))
    with open(path, "wb") as f:
        f.write(out)


def flash(link, frames, say, reboot_wait=1.5, reconnect_s=60, gap=0.1, ack_s=5.0):
    m = link.mode(2.0)
    if m is None:
        raise Fail("Die TD-3 antwortet nicht. Ist sie eingeschaltet und per USB verbunden?")
    if m == 0x00:
        say("Die TD-3 startet in den Update-Modus neu …")
        if link.request([0x03, 0x30], 0x01, 2.0) is None:
            raise Fail("Die TD-3 hat den Neustart nicht bestätigt.")
        link.m.close()
        time.sleep(reboot_wait)
        end = time.time() + reconnect_s
        while True:
            try:
                if link.connect() and link.mode(0.8) == 0x31:
                    break
            except Fail:
                pass
            if time.time() > end:
                raise Fail("Die TD-3 ist nicht im Update-Modus zurückgekommen. USB ab- und anstecken und das "
                           "Skript noch einmal starten: Es macht im Update-Modus weiter.")
            time.sleep(0.7)
    elif m != 0x31:
        raise Fail("Unerwartete Antwort der TD-3 auf die Modus-Abfrage: 0x%02X" % m)
    say("Die TD-3 ist im Update-Modus.")
    if link.request([0x03, 0x30], 0x01, 2.0) is None:
        raise Fail("Die TD-3 hat den Start im Update-Modus nicht bestätigt. Skript noch einmal starten.")
    time.sleep(gap)
    n = len(frames)
    for i, f in enumerate(frames):
        r = link.request(f, 0x01, ack_s)
        if r is None:
            raise Fail("Keine Antwort auf Block %d von %d. Die TD-3 bleibt im Update-Modus; Skript einfach "
                       "noch einmal starten." % (i + 1, n))
        if r[8] != 0 or r[9] != 0:
            raise Fail("Die TD-3 hat Block %d abgelehnt (Antwort %s)." % (i + 1, r[7:-1].hex(" ")))
        if (i + 1) % 25 == 0 or i + 1 == n:
            say("  %d / %d Blöcke" % (i + 1, n))
        time.sleep(gap)
    say("Fertig: alle %d Blöcke gesendet und bestätigt. Die TD-3 startet jetzt die neue Firmware." % n)


def describe(path):
    data = open(path, "rb").read()
    img, info = td3fw.decode(data)       # checks size and checksum
    return data, {
        "file": os.path.abspath(path), "bytes": len(data),
        "sha_file": hashlib.sha256(data).hexdigest(), "sha_img": hashlib.sha256(img).hexdigest(),
        "img": len(img), "sum": info["sum"], "text": info["text"], "version": info["version"],
        "frames": td3fw.frames(data)}


# ---------------------------------------------------------------- main

def main(argv=None):
    ap = argparse.ArgumentParser(description="TD-3 Firmware flashen (USB-MIDI, Windows).")
    ap.add_argument("file", nargs="?", help="Firmware-Datei .syx")
    ap.add_argument("--port", default="TD-3", help="Teil des MIDI-Portnamens (Standard: TD-3)")
    ap.add_argument("--no-backup", action="store_true", help="Patterns vorher nicht sichern")
    ap.add_argument("--yes", action="store_true", help="nicht nachfragen")
    ap.add_argument("--list", action="store_true", help="MIDI-Ports anzeigen")
    ap.add_argument("--selftest", action="store_true", help="gegen eine simulierte TD-3 testen")
    a = ap.parse_args(argv)
    say = print

    try:
        if a.selftest:
            return selftest(a.file)
        if a.list:
            ins, outs = WinMidi().ports()
            say("MIDI-Eingänge: " + (", ".join(ins) or "keine"))
            say("MIDI-Ausgänge: " + (", ".join(outs) or "keine"))
            return 0
        if not a.file:
            ap.error("Firmware-Datei fehlt")

        data, d = describe(a.file)
        say("Datei:      %s" % d["file"])
        say("Inhalt:     %s, Version-Bytes %s, Image %d Bytes, Prüfsumme 0x%X (stimmt)" %
            (d["text"], d["version"], d["img"], d["sum"]))
        say("sha256:     Datei %s…, Image %s…" % (d["sha_file"][:12], d["sha_img"][:12]))
        say("Blöcke:     %d" % len(d["frames"]))

        midi = WinMidi()
        link = Link(midi, a.port)
        if not link.connect():
            ins, outs = midi.ports()
            raise Fail("Keine TD-3 gefunden (gesucht: \"%s\"). Gefunden: Eingänge %s, Ausgänge %s. "
                       "Ist sie per USB verbunden und eingeschaltet?" % (a.port, ins or "keine", outs or "keine"))
        try:
            link.drain()
            m = link.mode(2.0)
            if m is None:
                raise Fail("Die TD-3 antwortet nicht auf die Modus-Abfrage.")
            if m == 0x00:
                r = link.request([0x08, 0x00], 0x09, 1.0)
                say("TD-3:       Firmware %s läuft" % (".".join(str(x) for x in r[9:12]) if r else "?"))
                if not a.no_backup:
                    path = time.strftime("TD-3_patterns_backup_%Y-%m-%d-%H-%M-%S.syx")
                    say("Sichere alle 64 Patterns nach %s …" % os.path.abspath(path))
                    backup(link, path, say)
                    say("Sicherung fertig.")
            else:
                say("TD-3:       ist schon im Update-Modus (Patterns können dort nicht gesichert werden)")
            if not a.yes:
                ans = input("Diese Datei jetzt auf die TD-3 flashen? (j/n) ").strip().lower()
                if ans not in ("j", "ja", "y", "yes"):
                    say("Abgebrochen, nichts gesendet.")
                    return 1
            flash(link, d["frames"], say)
        finally:
            midi.close()
        return 0
    except Fail as e:
        say("FEHLER: " + str(e))
        return 2
    except ValueError as e:
        say("FEHLER: Datei ungültig: " + str(e))
        return 2


def selftest(path):
    if path:
        frames = describe(path)[1]["frames"]
    else:
        frames = [msg([0x0A, 0x00] + [0] * 8), msg([0x0B, 0x00, 0, 0])]
    log = []
    sim = SimMidi()
    link = Link(sim, "TD-3")
    assert link.connect()
    backup(link, os.devnull, log.append)
    flash(link, frames, log.append, reboot_wait=0.4, reconnect_s=5, gap=0)
    assert sim.received == [bytes(f) for f in frames], "frames differ"
    sim2 = SimMidi()
    sim2.mode = 0x31                     # second run continues in update mode
    flash(Link(sim2, "TD-3"), frames, log.append, gap=0)
    assert sim2.received == [bytes(f) for f in frames]
    sim3 = SimMidi(drop_after=2)         # missing ack -> clear error
    sim3.mode = 0x31
    try:
        flash(Link(sim3, "TD-3"), frames, log.append, gap=0, ack_s=0.2)
        raise AssertionError("no error on missing ack")
    except Fail as e:
        assert "Block 2" in str(e)
    print("selftest ok: %d frames, reboot, continue in update mode, missing ack" % len(frames))
    return 0


if __name__ == "__main__":
    sys.exit(main())
