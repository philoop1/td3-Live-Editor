# TD-3 Sequencer for Max for Live (Live 12.2 or newer, Max 9)

The TD-3 pattern editor as a **MIDI effect**: put it before a synth, on the same track. No second track, no "MIDI From".

- **Play / Stop:** the pattern runs in Live's beat and starts and stops with Live. While Live runs, the button silences it at
  once and lets it in again **on the next 1**, from step 1 (the button says "Wait ..." until then; a second click calls it off).
  While Live stands still, it plays the pattern by itself.
- **Long patterns**: **Length** is the length of one pattern (1 to 16 steps), the number behind it says how many of them play in a row (up to 8,
  so up to 128 steps); beside it stand all steps together. 7 steps × 3 loops after 21 steps. More patterns repeat what is there, ×2 and /2 double and halve their number. All of them stand side by side in the
  graph; from 5 bars on the M and L fields below have no letters. Auto then mutates once per round: 2 bars every 2 bars, 8 bars every 8.
  **→ Librarian** makes one TD-3 pattern out of each (the TD-3 has 16 steps).
- The **screen** on the device shows the pattern and where it plays; a click opens the editor.
- **Change** (fader, 0 to 16 steps): how many steps of every bar one Mutate (or Auto) changes, 0 = none; with other lengths than 16: of every pattern. The same setting as Change in the editor. Can be automated and mapped.
- **Randomize**, **Mutate** and **Auto** (one mutation per bar, or per round of a longer pattern; lit = on) work with the editor closed, too, and can be mapped
  to MIDI controls.
- **Mute** and **Lock** under the steps (hold and go left or right: several steps at once, one step for Undo): Mute silences a note (it stays in the pattern, drawn hollow), Lock holds it: Randomize, Mutate and Auto, also
  those on the device, leave it alone.
- **Home** (the house in the editor) makes the pattern as it is now the home: Mutate
  comes back to it as often as its setting "Back home" says, **Restore** brings it back at once and is
  bright while there is something to bring back. Without a home set, home is the
  pattern it all started from.
- **Follow** (off / Harmony A / Harmony B, kept in the Live set): the device **Midi Mutator Harmony** on another track says root and
  scale, and the notes on its track choose the degree; everything this device plays moves along by that many notes of the scale.
  The pattern stays as written; the editor shows Harmony's scale meanwhile ("A: C Minor"). A note that already sounds ends with its own pitch. Randomize and Mutate take
  Harmony's scale, too. Notes you listen to in the Librarian and songs of the editor are not moved.
- **Swing** and the velocities are in the editor: Config. **RND** = every note gets a velocity of its own between two points.
- All notes leave 12 ms later, and the device tells Live (latency), so Live keeps the tracks together. In that time a
  Harmony key from another track still counts for the note it came with.
- **Editor:** the whole editor with Scale, Librarian, songs and settings (velocities, channel), without Firmware.
  Its window can have any size, full screen too: everything grows with it. The button with the three bars behind the scale
  (Fold) shows only the notes of the scale in higher rows; it comes on by itself when the editor opens and when a scale is chosen after Chromatic.
- **F** (beside Editor, off from the start, kept in the Live set): the editor window floats, it stays in front of Live.
- Pattern and settings are saved in the Live set. Files saved in the editor go to the folder `Files` beside the device.
- **→ Patterns** in the Librarian puts a whole set, or what is marked in it, onto the Patterns page, for songs. ▶ there = listen.
- **.303** in the Librarian saves a set for the 303 emulator ro-mono-303 (there: Load a saved state). **File …** opens the emulator's own files:
  their patterns, and their knob settings for the next .303.
- Notes on the track pass through. The device does not talk to a TD-3: use the VST plug-in for that.

Build and install: `python m4l/build_seq.py` (makes `m4l/dist/TD-3 Sequencer` and copies it to the User Library, `Presets/MIDI
Effects/Max MIDI Effect/TD-3 Sequencer`; the `.amxd` needs the files beside it). The beat is made of Max objects (`beat()` in
`build_seq.py`), `td3seq.js` does the rest, `td3face.js` and `td3fader.js` draw the screen and the fader (colours after "APC Minimal" of
audio-plugin-coder, MIT), `seqpage.js` joins the editor to it. Test in Max alone, without Live and without a
MIDI output: `python m4l/test_seq.py`; Follow: the same with `--follow`, F: with `--float`; without Max: `node m4l/td3seq.test.js`.

---

# TD-3 Live Pattern for Max for Live (Live 12)

Two Max MIDI Effects, built by `build_device.py` from Live's own Max MIDI Effect template and
copied to the User Library (`Presets/MIDI Effects/Max MIDI Effect/TD-3 Live Pattern`):

| Device | Track | What it does |
|---|---|---|
| **TD-3 Live Pattern** | MIDI To: TD-3 | "open editor" shows the web app in a window ([jweb]). Its MIDI goes out through Live: SysEx via [sxformat], everything else via [midiout]. |
| **TD-3 Live Pattern In** | MIDI From: TD-3, Monitor In | passes what the TD-3 sends (SysEx replies, notes) to the main device. |

Live passes SysEx in only on another track than it goes out, hence two devices.
`web/maxmidi.js` gives the page a Web MIDI stand-in (port "TD-3 (Live)") when it is opened with
`?max`, so the web app runs unchanged. Chrome must not have the TD-3 open at the same time.

Clock: Live keeps MIDI clock away from devices, so the TD-3's clock never reaches the page.
By default the page makes its clock from the TD-3's notes (NoteClock in td3core.js: the shortest
gap between note-ons is one step), which fits a TD-3 run by its Trigger In. Tick "clock from
Live" when Live clocks the TD-3 (Sync on for its output): the device then sends the page Start,
24 clocks per quarter and Stop from Live's transport.

Length 12 / 16 by CC: a CC on the main device's track input (default CC 85, any channel;
"learn" takes the next CC) switches the running slot (the one found by Take / Auto): value >= 64
-> 12 steps, < 64 -> 16 steps. Only the length bytes are rewritten (fresh fetch, steps 13-16
stay); "+ triplet flag" also sets/clears the triplet flag (for a TD-3 on MIDI clock). Not while a
song runs. The Groove Lines device sends CC 85 on channel 1 (127 = triplet, 0 = sixteenths):
set the TD-3 Live Pattern track to MIDI From = the Groove Lines track, Post FX.

Not there yet: song changes on Live's bars.

`build_probe.py` / `td3probe.js`: the feasibility probe (one SysEx request through Live).
Do not use the imp.midi externals: sending SysEx through imp.midiout took Live down.
