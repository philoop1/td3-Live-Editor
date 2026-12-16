# TD-3 Live Pattern VST3 0.1.0 (Windows, first release)

The TD-3 Live Pattern editor as a VST3 plugin for Ableton Live on Windows.

**Download:** `TD-3-Live-Pattern-VST3-0.1.0-win64.zip` below. Unzip, copy `TD-3 Live Pattern.vst3`
to `C:\Program Files\Common Files\VST3\`, switch the TD-3 off in Live's MIDI preferences and put
the plugin on a MIDI track. Full guide: README.txt in the zip.

What it does:
- Reads the pattern the TD-3 plays (Take / Auto), finds its slot, edits it with every change
  written back by SysEx (Auto-write, Backup, Restore).
- All 64 patterns: read, back up into a project folder, load, copy / swap / move.
- Song mode, saved as a file.
- Notes and CCs of the Live track go to the TD-3; timing by trigger, clock from Live or clock
  from the TD-3; 12 / 16 steps switched by a CC (also with the window closed).
- Projects (one folder per machine), two TD-3s with two instances, help mode (?).

Requirements: Windows 10 / 11 64-bit, Microsoft Edge WebView2 Runtime, a TD-3 by USB.
macOS (beta, untested): `TD-3-Live-Pattern-<version>-mac.zip` with VST3 + AU for Apple Silicon and
Intel, macOS 11+; not notarized – see README.txt for the one-time `xattr` step.
Unofficial, not affiliated with Behringer – keep a backup of your patterns. Not code-signed:
some virus scanners may warn.

Licence: GNU AGPL v3; source in this repository (`vst3/`).
