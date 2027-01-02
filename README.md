# TD-3 Live Pattern

A browser tool (Web MIDI, Chrome/Edge, also Chrome on Android) for the Behringer TD-3.
It reads the pattern the TD-3 is playing, finds its slot, and lets you edit it with every
change written straight back by SysEx. Unofficial, not affiliated with Behringer, use at
your own risk.

**Open it:** https://philoop1.github.io/td3-Live-Editor/ — connect the TD-3 by USB, allow
MIDI + SysEx when the browser asks, pick the TD-3 as In and Out.

**v2 (beta):** https://philoop1.github.io/td3-Live-Editor/web/v2/ (source `web/v2/`) – the same
editor plus a **🎛 TD-3 Config** tab instead of SynthTribe: global settings, poly chain, CV
calibration and firmware version, with a log of every SysEx message. Byte details:
`firmware/NOTES.md`. Functions for a patched firmware unlock only when a 1-byte read probe
answers; it is sent only to n0nx0xed 30.3.x, never to stock 1.3.7. Locally: `python serve.py`, then http://127.0.0.1:8303/v2/.

**Plugin for Ableton Live (Windows VST3; macOS VST3 + AU, beta):** the same editor inside Ableton Live, with Live's tempo, clock, the
12 / 16 switch by CC and projects per machine. Download it from
[Releases](https://github.com/philoop1/td3-Live-Editor/releases) – see
[vst3/USER_GUIDE.md](vst3/USER_GUIDE.md).

## How it works

1. Press Play on the TD-3 and click **↓ Take** (or switch **Auto** on).
2. The tool reads the TD-3's MIDI OUT for two loops (notes + clock) and rebuilds the pattern.
   The TD-3 does not have to be started by MIDI: the capture may start anywhere in the
   pattern, the slot search finds the rotation.
3. It asks the TD-3 for its slots by SysEx and compares them with what it heard. At 100 %
   the slot is known and **Auto-write** switches on.
4. Every edit is now written to that slot. Before the first write a `.syx` backup of the
   slot is downloaded (switchable).

**Linked patterns** (several adjacent pattern buttons pressed together, same group and
side) are heard as one long loop of up to 4 × 16 steps. The search splits it into adjacent
slots whose lengths add up to the loop (16 + 8 + 8, 8 + 16 …) and the editor shows them side by side, each with
its slot name. Every edit is written to the pattern it touches.

A remembered copy of every slot makes the search fast; it is checked fresh against the TD-3
every time.

## Editing

- **Mouse:** drag a note's bar = pitch · click beside a bar = the step's note at that pitch ·
  click on a note = mark it, click on a marked note = delete it (Delete key: all marked) ·
  right-drag = mark notes · Shift + drag = mark more, Shift + click = one note more or less (Mutate and its Auto
  change only what is marked; Escape = nothing marked) · drag a marked note = move all marked notes (pitch and step).
- **Hold a note** for a second (mouse or finger, without moving) = accent on; hold again = off.
- **Note end:** the mouse shows a bracket **]** there. Drag the end to the right = tie (the note
  is held longer), back to the left = shorter, onto the next note = slide into it (same pitch: one
  long note). Just before the next note it stays a tie. Click a slide = slide off; drag it sideways = it moves.
- **Finger:** the same; drag sideways from a free spot = mark notes.
- **Space bar** = Play / Stop, in the editor, the Song and the Librarian.
- **▲ ▼** (or arrow keys): marked notes, or all, a semitone up/down; Shift = an octave.
- **Length**, **×2** (steps 1–8 copied to 9–16), **/2** and **Auto-write** above the graph.
- **◀ Rotate / Rotate ▶**, **Clear**, **M** / **L** under every step.
- **M** = mute: the note is silent but stays in the pattern (drawn hollow). The TD-3 and the Librarian have no mute and get a
  rest. **L** = lock: Randomize, Mutate and Auto leave the note (or rest) as it is. Both go along when the note is moved.
- **Undo / Redo** (Ctrl+Z / Ctrl+Y), one history per slot, never into the previous pattern.
- **⛶** in the editor: only the editor (tool bar, graph, steps) fills the screen – all on one line, handy on a
  phone held sideways. **✕ ⛶** (or Back) leaves it. In the overview ⛶ shows the whole page.

## Start and stop from Ableton (v2)

Make a port in loopMIDI. In Live (Settings → Link, Tempo & MIDI) switch **Sync** on for it under *Output
Ports*. In the app: Config → Tempo → **External sync**, **From** = that port, and *Clock source* = MIDI USB. Live's start,
stop and tempo now go through the app to the TD-3. Started in the middle of a bar, the TD-3 comes in at
the next one. The app evens the clock out and sends it on 20 ms later; *MIDI Clock Sync Delay* = −20 ms for this port in
Live corrects it. Next to the port: how uneven the clock comes in, and how long the page kept it waiting
(above 20 ms ticks are late) and how late they left. Keep the app visible and open in one tab only.

**Internal** beside it goes back to the app's own BPM; with External sync the real tempo is shown there.
While Live runs, the Stop button stops only the TD-3, and Play starts it again on the next 1.

**Velocity normal / accent** (Config → Swing and velocity): how hard the app plays the notes on the Notes output, without and with
accent (at first 80 and 127). The TD-3 itself is not changed; *Accent from velocity (in)* there is the TD-3's own
threshold for notes that come in.

**RND** beside them: every note gets a velocity of its own, a new one each time, between the two points of the slider
(drag a point, or the band between them). It goes on behind another app and with a plug-in's window closed.

**Search for TD-3** (Config → TD-3; web app and iPad, like the switch of the PC plug-in): off = the app is a sequencer only.
Its port stays free for other programs, and everything that needs a TD-3 (Auto-write, Read, Write, the firmware …) is hidden.

**Swing** (Config → Swing and velocity, and beside Play in Song and Librarian; one value): every second 16th comes later,
50 % = straight, 66 % = like triplets. The TD-3 swings because the app shifts its clock ticks, so it needs *Clock source* =
MIDI USB; this works with External sync too. On the Notes output the notes swing; the clock there and on Sync stays straight. Triplet patterns stay straight.

Config → **MIDI** has two more ports beside the TD-3:

- **Notes** for another synth or program: the app plays the editor's pattern there, on the channel beside it, with or
  without a TD-3. When the TD-3 runs on its own clock or plays a song, the TD-3's own notes go out instead. With **Clock**
  ticked it gets start, stop and clock too.
- **Sync** for a drum machine: the same start, stop and clock as the TD-3, no notes.

## Librarian (v2)

Two full sets of 64 patterns side by side, each from the TD-3, a .syx / .sqs file or a set saved in the
app. **Save set as …** and **Saved sets …** follow the marking: with one pattern, a side or a bank marked they
save and load just that, each kind with its own list; a saved bank fits into any bank. Drag a pattern, a side (A / B), a whole bank (I – IV) or everything marked onto another place:
copy, swap or move. Nothing reaches the TD-3 before **↑ Write to TD-3**: it compares with the connected
TD-3, asks, writes only the patterns that differ and reads them back.

**▶** on a pattern plays it over and over, **▶ Play** (or the space bar) the marked ones one after another; another ▶ meanwhile
changes over when the bar is done. It sounds on the **Notes** output (Config), and with **TD-3, slot** ticked on the TD-3: the
app writes the pattern into that slot and puts the old one back on Stop. The TD-3 must play that slot, clock source MIDI USB.

**.303** saves a set for the 303 emulator ro-mono-303 (there: Load a saved state); **File …** opens its files. The knob
settings of the last one opened go into the next .303. On a 303 triplet patterns have at most 15 steps.

**→ Patterns** in the Librarian (only without a TD-3: in Max, or with "Search for TD-3" off) puts a whole set, or what is marked in it,
onto the same places of the Patterns page, for songs. Undo is on the Patterns page. What lies there without a TD-3 is kept apart
from the remembered copy of the TD-3's slots. **▶** on a pattern of that page plays it on the Notes output.

**→ Librarian** in the editor (beside Take) copies the pattern into the right set, into the first empty
place; nothing there is overwritten. **→ Editor** in the Librarian opens the one marked pattern in the editor
(Undo there brings the old one back; with Auto-write it also goes to the TD-3, into the slot open in the editor).

## Pattern overview

**▦ Patterns** (top) switches to all 64 patterns as small pictures (4 groups × A 1–8 |
B 1–8) with the song below; **✎ Editor** goes back.

- **↻ Read all** fetches all 64 fresh; faded tiles are remembered copies not read yet.
- **Click** a tile = open it in the editor (fetched fresh).
- **Drag** a tile onto another (finger: hold, then drag) = **Copy**, **Swap** or **Move**
  (Move leaves the source empty). Each asks first.
- **Backup all (.syx)** or **(.sqs)** = all 64 in one file (.sqs opens in SynthTribe); **Load all …** writes every pattern of a .syx or SynthTribe .sqs file
  back to its own slot.
- **↶ Undo last change** writes back what the last copy / swap / move / load overwrote. The
  old patterns also stay as versions in the browser (**Restore** in the editor, up to 30 per pattern).

## Song (below the overview)

The TD-3's own tracks cannot be read or written over SysEx, so the song lives in the app and
the TD-3 loops a single pattern (the **slot**). Each loop the app overwrites that slot with the
next song step; the TD-3 reloads the slot at the loop point, so the arrangement plays on from
one slot. (A two-slot chain does not work: the TD-3 caches both linked patterns and ignores a
live rewrite — confirmed on hardware.)

1. Drag patterns from the overview into the **Song** box (finger: hold, then drag) – an orange
   mark shows where they go – or add them from a .syx / .sqs file (**Patterns from file …**,
   nothing is written). Drag a song tile to move it; ✕ removes it.
2. Pick the slot and the **Timing** mode (see below), press **▶ Play**: the slot's content is
   saved, song step 1 is written into it.
3. On the TD-3, play that one slot looping and start it. The app tracks where the TD-3 is and
   overwrites the slot each loop with the next step. The playing song step is green, with a play
   head, a progress bar and its step number.
4. Without **Loop song** the song ends with an empty pattern. What the slot held before Play is written
   back by itself: at once with the same button (**■ Stop**), after the end of the song as soon as the TD-3 stops.

The song can be edited **while it runs**: drag a pattern from the overview onto a song tile to
swap it, into a gap to insert between two, or past the end to append; drag a song tile to move
it, ✕ removes it. The change is picked up on the next loop (tracked by a stable id, so inserts
and moves don't derail the playing step).

**Timing** – how the app knows the TD-3's position:
- **TD-3 clock**: follows the MIDI clock the TD-3 sends. Start the TD-3 so it sends clock.
- **Trigger (notes)**: for a trigger setup where the TD-3 sends no clock. The app follows the
  notes alone and works out the tempo from them (set the **BPM** roughly as a start value).
- **App clock**: the app sends MIDI clock at the BPM to the TD-3 and starts it, so it knows the
  position exactly. Set the TD-3 to external / MIDI clock.

**Without a TD-3** (none chosen, or it does not answer) the app is the sequencer: **▶ Play** plays the song on
the **Notes** output (Config), at the BPM or, with **External sync**, from the next 1 of the other
program. Nothing is written to any slot.

A fresh start (clock after a pause, or the app's own start) begins at the first step. Every song
step is checked against what the TD-3 played; the log says when it played the old content of the
slot (= it did not reload) or when sync was lost. Straight and triplet patterns (the
small 3 on a tile) can be mixed in a song. With **TD-3 clock** and **App clock** the TD-3 divides the MIDI clock
itself: 6 clocks per straight step, 4 per triplet step, and the app counts the same way. With
**Trigger** every pulse is one step, so the triplet flag changes nothing there and the app ignores it. Play asks in the page (not a browser dialog), so a phone stays in full screen.

## Display

- A note ends a bit before its step end; without a slide there is a clear gap.
- Slide (v2) = the line goes on upright into the next note. Notes that slide into each other run from blue to green, an accent
  is purple; a slide into a rest = a thin stub. Tie = the note runs on.
- In v1 a slide is an orange glide and a tie has a dashed line under the held steps.

## TD-3 details found on hardware

- MIDI OUT: velocity 80 = normal, 112 = accent; slide = overlapping notes; the TD-3 sends no
  Program Change, Start or clock-start information about the pattern that plays.
- A slide into a rest is held through the rest step (sounds like a tie).
- A slide into the same pitch comes as a new note-on while the note still sounds; the slide
  stored on that second note is not sent.
- SysEx: request `F0 00 20 32 00 01 0A 77 gg pp F7` (gg = group 0–3, pp = 0–15, A = 0–7,
  B = 8–15), reply = 123-byte dump `… 78 gg pp 00 00 …`, write acked with `01 00 00`.
  Pitch, accent and slide are lists with one entry per note (ties and rests skip an entry).

## Run it locally

Web MIDI needs a secure page: `https://` or this computer itself.

```powershell
.\start.ps1
```

starts a small no-cache server on http://127.0.0.1:8303 (needs Python) and opens the browser.

## Tests

```powershell
node tests/test_core.js
```

Simulated MIDI streams plus real dumps and captures from a TD-3.

## Open

- Triplet mode during capture (4 instead of 6 clocks per step) is not handled.
- The browser's own playback (▶ Play) still treats a same-pitch slide as one held note.

## Licence

GNU AGPL v3 (see [LICENSE](LICENSE)). The VST3 plugin is built with JUCE (AGPLv3), the Steinberg
VST3 SDK (MIT) and the Microsoft WebView2 SDK. VST is a registered trademark of Steinberg Media
Technologies GmbH. TD-3 is a trademark of Behringer / Music Tribe; this project is not affiliated
with them.
