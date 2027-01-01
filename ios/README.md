# TD-3 Editor for the iPad

The web app `web/v2` as an iPad app that works offline, with its own MIDI connection (iPadOS browsers have
no Web MIDI). iPadOS 15.4 or newer. Not in the App Store. The Firmware tab is hidden: flash from a computer.

- **Get it:** GitHub > Actions > ios-build > newest green run > Artifacts > `TD-3-Editor-iPad`; unzip once,
  inside is `TD-3-Editor-<version>.ipa`.
- **Install:** with [Sideloadly](https://sideloadly.io) and an Apple ID. With a free Apple ID the app runs for
  7 days, then install it again over the old one with the same Apple ID (patterns and settings stay).
  On the iPad: trust the Apple ID (Settings > General > VPN & Device Management) and switch on
  Developer Mode (Settings > Privacy & Security, iPadOS 16+).
- **Connect:** Lightning iPads need Apple's USB camera adapter. The app picks the TD-3 by itself (Config tab).
- **Ableton over Wi-Fi:** with the app *Link to MIDI* on the same iPad. Open TD-3 Editor first, then Link to MIDI:
  switch Link on there and choose *TD-3 Editor* as the MIDI device. In TD-3 Editor: Config > Tempo > External sync, From = *Other
  iPad apps*, and *Clock source* = MIDI USB. If only the clock comes and no start, press Play in the editor.
  Keep TD-3 Editor in front while it only waits for the start.
- **Ableton Link:** Config > Tempo > Link. Tempo and beat are shared with other apps that have Link; Play starts on
  the 1 they all have. Start and stop are not shared. A new tempo counts from the next round of the pattern. Songs take the
  tempo, not the 1. Apple may block Link for apps installed this way: the app checks that and shows it next to the button.
  Then use *Link to MIDI*, see above.
- **Background:** while it sends notes or a clock the app goes on behind other apps. 30 seconds after the last one
  iPadOS may stop it. Then open it once.
- **Other apps** (Config > MIDI): *Other iPad apps* under Notes = apps that listen to the MIDI input "TD-3 Editor" get the
  notes (and the clock). *Other iPad apps: sync* under Sync = a drum machine app that listens to "TD-3 Editor Sync" gets
  start, stop and clock, no notes.
- **As a plug-in (AUv3), since 0.4.0:** in hosts like Audiobus, AUM or Loopy Pro the editor is a MIDI plug-in (type `aumi`),
  listed under MIDI and not under instruments or effects. It makes no sound: put it in front of a synth or send its MIDI there. It plays
  when the host plays, to the host's tempo and beat, also with its window closed. Play alone works too while the host stands
  still. The host's project keeps the pattern. Settings, Librarian and saved sets are apart from those of the app. A TD-3 can be
  read and written from there, but gets no clock from the plug-in. When installing with Sideloadly keep the app's extensions.
- **Long patterns, since 0.5.0:** up to 8 patterns in a row, 128 steps = 8 bars (the number behind Length, or ×2), also in the plug-in.
  They play on the Notes output. The TD-3 has 16 steps: a longer pattern is never written to it.
- **Zoom:** with two fingers. Editor, Patterns, Config and Librarian each keep their own, also after a change of apps.
- **Files:** saved to Files > On My iPad > TD-3 Editor.

Source: `App.swift` (web view, CoreMIDI, files), `bridge.js` (Web MIDI for the page), `build.sh` (no Xcode
project needed). `selftest.*` run the app in GitHub's simulator against a made-up TD-3.

`Plugin.swift`, `Plugin.plist`: the plug-in. `seq.cpp`, `seq.h`: its sequencer, checked against the page's own player with
`node ios/seq.test.js` and the compiled `seq.test.cpp`. `PluginTest.swift`: the self-test as a host.

`link.cpp`, `link.h`: Ableton Link 3.1.3 (https://github.com/Ableton/link, Copyright Ableton AG, GPL v2 or later) with
asio (Boost Software License). `build.sh` fetches both.

Since 0.3.2 the app also calls into its page 50 times a second while it plays behind another app, because iPadOS
puts the page to sleep there even though the app itself goes on. The self-test counts the notes that still arrive.

Since 0.3.4 the app no longer depends on that: `keeper.js` runs in the app itself, remembers the round of the pattern
that plays and repeats it in time while the page is asleep (`node ios/keeper.test.js`). It holds for Play in the editor.
Auto Mutate then waits, and songs and External sync still need the page. `background.txt` in the app's folder says for each
time behind another app whether the page or the app itself paused.
The self-test also runs once with nothing that wakes the page (`-sleepy`) and compares the notes behind another app
with those in front.
