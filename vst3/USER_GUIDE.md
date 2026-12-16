# TD-3 Live Pattern – VST3 / AU plugin (Windows, macOS)

The TD-3 Live Pattern editor as a VST3 plugin for Ableton Live (and other hosts on Windows).
It reads the pattern your Behringer TD-3 is playing, finds its slot, and lets you edit it with
every change written straight back by SysEx – right next to your Live set.

Unofficial, not affiliated with Behringer. Use at your own risk: keep a backup of your patterns
("Backup all" in the Patterns tab).

## Requirements

- Windows 10 or 11, 64-bit, a VST3 host (tested with Ableton Live 12).
- The Microsoft Edge WebView2 Runtime (already installed on almost every Windows 10/11 PC; if the
  plugin window says it is missing, install it from Microsoft).
- A Behringer TD-3 connected by USB.

## Install

1. Close Live.
2. Copy the folder `TD-3 Live Pattern.vst3` to `C:\Program Files\Common Files\VST3\`
   (needs administrator rights).
3. Start Live; if it does not show up, rescan plug-ins (Preferences → Plug-Ins).

## macOS (beta – not tested yet)

The Mac build (VST3 + AU, Apple Silicon and Intel, macOS 11 or newer) is made automatically on
GitHub and has not been tried with a TD-3 yet – feedback welcome.

1. Unzip, copy `TD-3 Live Pattern.vst3` to `/Library/Audio/Plug-Ins/VST3/` and
   `TD-3 Live Pattern.component` to `/Library/Audio/Plug-Ins/Components/`.
2. The plugin is not signed with an Apple Developer ID, so macOS blocks it at first. Allow it once
   in Terminal:
   `xattr -dr com.apple.quarantine "/Library/Audio/Plug-Ins/VST3/TD-3 Live Pattern.vst3" "/Library/Audio/Plug-Ins/Components/TD-3 Live Pattern.component"`
3. Start Live and rescan plug-ins. On the Mac the TD-3 port can be shared, but switch it off in
   Live's MIDI preferences anyway, so nothing arrives twice.

Files go to `~/Documents/TD-3 Live Pattern/`, the log to
`~/Library/Application Support/TD3LivePattern/log.txt`. On the Mac all projects share the page's
own data (overview copies, song, settings); the folders are separate as on Windows.

## Set up in Live

1. **Switch the TD-3 off in Live's MIDI preferences** (Track, Sync and Remote off for both the
   TD-3 input and output). Windows lets only one program use a MIDI port – the plugin needs it.
2. Put **TD-3 Live Pattern** on a MIDI track (it is a silent instrument). Notes and CCs on that
   track go to the TD-3.
3. Open the plugin window. The header shows **TD-3 connected** once it found the TD-3.

Two TD-3s: one plugin instance per TD-3, each on its own track; pick the port in **Config**.

## Use

- **Editor:** play the TD-3 and press **↓ Take** (or switch **Auto** on): the plugin listens, finds
  the slot and loads it. With **Auto-write** on, every edit is written to the TD-3. **Backup**
  saves the slot before the first write; **Restore** writes it back as it was when you fetched it.
- **Patterns:** all 64 slots. **Read all**, **Backup all …** (asks for a project), **Load all …**,
  drag a slot onto another to copy / swap / move.
- **Song:** a list of patterns played one after another through one slot; save / load as a file.
- **Config:** TD-3 port, MIDI channels, timing, and the 12 / 16 step switch by CC.
- **?** (top right): help mode – point at anything to see what it does.

### Timing (Config)

- **Trigger** – the TD-3 runs from its trigger input; the app follows its notes.
- **Clock from Live** – Live's transport goes to the TD-3 as MIDI clock (set the TD-3 to MIDI sync).
- **Clock from the TD-3** – the TD-3 runs on its own; the app follows its clock.

### Length 12 / 16 by CC (Config)

A CC on the plugin's track (default 85, or **Learn**) switches the running slot between 12 steps
(value ≥ 64) and 16 steps – e.g. from a groove device. Works with the window closed, too.

## Files

Everything the plugin saves goes to `Documents\TD-3 Live Pattern\<project>\` (All 64, Groups,
Patterns, Songs, Import, Backups). **Folder** (bottom left) opens it; **Project** next to it
switches projects (e.g. one per machine). A log for troubleshooting is in
`%APPDATA%\TD3LivePattern\log.txt`.

## Source and licence

Source: https://github.com/philoop1/td3-Live-Editor (folder `vst3`). The plugin is free software
under the GNU AGPL v3 (see `LICENSE.txt`); it is built with JUCE (AGPLv3), the Steinberg VST3 SDK
(MIT) and the Microsoft WebView2 SDK – see `THIRD_PARTY_NOTICES.txt`.
VST is a registered trademark of Steinberg Media Technologies GmbH. TD-3 is a trademark of
Behringer / Music Tribe; this project is not affiliated with them.
