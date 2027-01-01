# TD-3 Live Pattern VST3 0.3.0

- Under every step: **M** mutes the note, **L** locks it against Randomize and Mutate.
- Mutate: **Change** counts steps, 0 to 16 in every bar. Above 50 the other faders add more and more; Notes at 100 fills every step.
- Shift marks several parts of the pattern: Mutate and Auto then change only those.
- More scales (Blues, Bebop, Purvi, Todi, Manaranjani), and **Fold**: only the notes of the scale, in higher rows.
- New look: slides stand upright between the steps, as thick as the notes, from blue to green; accents purple.
- Held notes, slides and the notes behind them follow when something is dragged.
- Librarian: sets to and from the 303 emulator ro-mono-303.
- Config: Swing and the velocities in a box of their own; **RND** = every note gets a velocity of its own between two points.

# TD-3 Live Pattern VST3 0.2.0

- The new editor (web app v2): Play button, Scale, Randomize, Mutate, Librarian, swing, velocities.
- A sequencer for Live: the pattern goes out as MIDI for other tracks, in Live's beat, also with the
  window closed. It is saved in the Live set. Works without a TD-3.
- Clock from Live is the timing of new instances; the TD-3 starts on the next 1.

# TD-3 Live Pattern VST3 0.1.0 (Windows + macOS beta, first release)

The TD-3 Live Pattern editor as a plugin for Ableton Live: VST3 on Windows, VST3 + AU on macOS.

**Windows:** `TD-3-Live-Pattern-VST3-0.1.0-win64.zip` below. Unzip, copy `TD-3 Live Pattern.vst3`
to `C:\Program Files\Common Files\VST3\`, switch the TD-3 off in Live's MIDI preferences and put
the plugin on a MIDI track. Full guide: README.txt in the zip.

**macOS (beta, untested):** `TD-3-Live-Pattern-0.1.0-mac.zip` below, VST3 + AU for Apple Silicon
and Intel, macOS 11+. Unzip, copy `TD-3 Live Pattern.vst3` to `/Library/Audio/Plug-Ins/VST3/` and
`TD-3 Live Pattern.component` to `/Library/Audio/Plug-Ins/Components/`. The plugin is not notarized,
so run this once in Terminal:
`xattr -dr com.apple.quarantine "/Library/Audio/Plug-Ins/VST3/TD-3 Live Pattern.vst3" "/Library/Audio/Plug-Ins/Components/TD-3 Live Pattern.component"`
Nobody has tried the Mac build in Live with a TD-3 yet – reports welcome.

What it does:
- Reads the pattern the TD-3 plays (Take / Auto), finds its slot, edits it with every change
  written back by SysEx (Auto-write, Backup, Restore).
- All 64 patterns: read, back up into a project folder, load, copy / swap / move.
- Banks saved and loaded.
- Song mode, saved as a file.
- Notes and CCs of the Live track go to the TD-3; timing by trigger, clock from Live or clock
  from the TD-3; 12 / 16 steps switched by a CC (also with the window closed).
- Projects (one folder per machine), two TD-3s with two instances, help mode (?).

Requirements: Windows 10 / 11 64-bit with the Microsoft Edge WebView2 Runtime, or macOS 11+;
a TD-3 by USB.
Unofficial, not affiliated with Behringer – keep a backup of your patterns. Not code-signed:
some virus scanners may warn.

Licence: GNU AGPL v3; source in this repository (`vst3/`).
