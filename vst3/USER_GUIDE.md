# TD-3 Live Pattern – VST3 / AU plugin (Windows, macOS)

The TD-3 Live Pattern editor as a VST3 plugin for Ableton Live (and other hosts on Windows).
It reads the pattern your Behringer TD-3 is playing, finds its slot, and lets you edit it with
every change written straight back by SysEx – right next to your Live set. It is also a sequencer
of its own: the pattern in the editor plays other instruments in Live, with or without a TD-3.

Unofficial, not affiliated with Behringer. Use at your own risk: keep a backup of your patterns
("Backup all" in the Patterns tab).

## Requirements

- Windows 10 or 11, 64-bit, a VST3 host (tested with Ableton Live 12).
- The Microsoft Edge WebView2 Runtime (already installed on almost every Windows 10/11 PC; if the
  plugin window says it is missing, install it from Microsoft).
- A Behringer TD-3 connected by USB – or none, if you only want the sequencer.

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
3. Start Live and rescan plug-ins. In Live take the **VST3**: Live gets no MIDI out of Audio Units, so the AU
   cannot play other tracks there. On the Mac the TD-3 port can be shared, but switch it off in
   Live's MIDI preferences anyway, so nothing arrives twice.

Files go to `~/Documents/TD-3 Live Pattern/`, the log to
`~/Library/Application Support/TD3LivePattern/log.txt`. On the Mac all projects share the page's
own data (overview copies, song, settings); the folders are separate as on Windows.

## Set up in Live

1. **Switch the TD-3 off in Live's MIDI preferences** (Track, Sync and Remote off for both the
   TD-3 input and output). Windows lets only one program use a MIDI port – the plugin needs it.
2. Put **TD-3 Live Pattern** on a MIDI track (it is a silent instrument). Notes and CCs on that
   track go to the TD-3.
3. Open the plugin window, **Config**, and press **Search for TD-3**. The button turns blue and says **TD-3 connected** once
   it is found; until then the plugin keeps looking. Press it again to switch the TD-3 off: the port is free for other programs.

A new plugin starts with the TD-3 off, as a sequencer only. Everything that needs a TD-3 is hidden while none is connected.
The switch is saved in the Live set; sets from older versions start with it on.

Two TD-3s: one plugin instance per TD-3, each on its own track; pick the port in **Config**.

## Play other instruments in Live (sequencer)

1. **TD-3 Live Pattern** is on a MIDI track. Put the synth on a second MIDI track.
2. On the second track, under **MIDI From**, choose the track of the plugin, and in the box below it
   **TD-3 Live Pattern**. Set **Monitor** to **In**.
3. Start Live: the pattern plays in Live's beat, also with the plugin window closed. **Play** in the
   editor plays it while Live stands still; while Live runs, the button silences it and lets it in again.

The pattern, the swing and the velocities (**Config**: normal and accent) are saved in the Live set.

## Use

- **Editor:** play the TD-3 and press **↓ Take** (or switch **Auto** on): the plugin listens, finds
  the slot and loads it. With **Auto-write** on, every edit is written to the TD-3. **Restore**
  brings earlier versions of the slot back.
  **Scale**, **Randomize** and **Mutate** (also by itself every bar: **Auto**) make new patterns.
  Under each step **M** mutes its note and **L** keeps Randomize and Mutate away from it. **Change** in Mutate:
  how many steps of a bar change at once, 0 to 16.
- **Patterns:** all 64 slots. **Read all**, **Backup all**, **Load all …**,
  drag a slot onto another to copy / swap / move.
- **Librarian:** two whole sets side by side; drag patterns, sides or banks from one to the other,
  listen to them, save and load sets, banks and single patterns.
- **Song** (in Patterns): a list of patterns played one after another through one slot; save / load as a file.
- **Config:** TD-3 port, MIDI channels, timing, and the 12 / 16 step switch by CC.
- **?** (top right): help mode – point at anything to see what it does.

### Timing (Config)

- **Clock from Live** (new instances start with it) – the TD-3 starts and stops with Live and with
  **Play** in the editor. It starts on the next 1. Set the TD-3's clock source to MIDI USB.
- **Trigger input** – the TD-3 runs from its trigger input; the app follows its notes.
- **Its own clock** – the TD-3 runs on its own; the app follows its clock.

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
