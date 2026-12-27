# TD-3 n0nx0xed "plus" – Manual

"plus" is a personal extension of **rv0's TD-3-n0nx0xed 30.3.0** firmware for the Behringer TD-3.
Everything n0nx0xed does stays as it is (rv0's mod page, pattern loops, latch and sustain, the group
switch behaviour and so on). For those features, read rv0's own documentation on his flasher page.
This manual covers only what plus adds or changes.

> **Status:** personal use, unofficial, no warranty. Behringer and rv0 have nothing to do with it.
> The firmware file contains Behringer's and rv0's code, so it is not distributed here. Only the
> patch source (`firmware/patch/`) and the tools are in this repository.

---

## 1. What plus adds at a glance

| Feature | Where | Default after power on |
|---|---|---|
| Pattern chains of up to 8 patterns | pattern keys | – |
| Random pattern without starting the sequencer | Clear + Start | – |
| Program Change selects patterns (USB and DIN, also while running) | MIDI | on |
| Transpose by MIDI note while running | MIDI | off |
| Start on the beat with external MIDI clock but no MIDI Start | Start key | – |
| Live editing: a saved pattern is heard at once, even while it plays | editor / SysEx | – |
| Extras page: probability, random step, play direction | Triplet key in write mode | all off |
| Extra SysEx commands for editors (read RAM/EEPROM, transpose, settings …) | SysEx | – |

Removed to make room: **Poly Chain** (SysEx `79`, `7A`, `7C` and `03 2x` are rejected; `7E` only
answers "ok"), and the "fill all 64 patterns with random data" step on a blank EEPROM. SynthTribe
still connects and works.

---

## 2. On the device

### 2.1 Pattern chains of up to 8

The stock TD-3 (1.3.7) can chain 8 patterns; n0nx0xed limits chains to 4 (any 4 in a row, such as
2–5). plus brings back **up to 8 patterns in a row**.

- Hold the first pattern key and press the last one, as usual, e.g. 1 + 8 or 3 + 7.
- All pattern LEDs of the chain light up.
- The chain plays in order and loops, A or B for the whole chain as before.

Limit: chains longer than 4 are for **playing**. Editing on the device while an 8-chain runs works
on the first 4 patterns of the chain.

### 2.2 Random pattern (Clear + Start)

Hold **Clear** and press **Start**: this fills the active pattern with random notes, accents and slides.

- The pattern keeps its **length** and its **triplet** setting.
- No end marker is created by accident.
- It no longer starts or stops the sequencer.
- The random generator mixes in a hardware timer, so you get a new pattern every time, also right
  after power on.

The same is available as SysEx `58` (section 3).

### 2.3 Extras page: probability, random step, direction

The page opens from **write mode while the sequencer is running**, like rv0's mod page.

**Open and close**

| Action | Result |
|---|---|
| Press **Triplet** | opens the extras page; the Triplet LED lights |
| Press **Triplet** again | closes the page, normal display returns; the Triplet LED stays **dimmed** if any extra is set |
| Press **Step** | closes the page and opens rv0's mod page instead |
| Press or hold **Clear** while the page is open | resets all three to default: probability off, random step off, forward. Hold Clear and press Triplet to open the page already reset. |

Opening the extras page closes rv0's mod page. Loops you have locked in with sustain keep running.
The settings keep working in the background after you close the page.

**Choose a function with a black key**

| Black key | Function | LED |
|---|---|---|
| **A#** | Probability | A# lights |
| **G#** | Random step | G# lights |
| **F#** | Play direction | F# lights |

**Set the level with the 8 white keys.** The white key of the current level lights. The white key of
the play direction lights as well (key 1 forward, 2 reverse, 3 random), so on the A# and G# pages two
white keys can light; if both are the same key, one LED lights.

| White key | Probability (A#): chance that a step plays | Random step (G#): chance that a step is replaced by a random one |
|---|---|---|
| 1 | 12.5 % | **100 %** |
| 2 | 25 % | 60 % |
| 3 | 37.5 % | 40 % |
| 4 | 50 % | 25 % |
| 5 | 62.5 % | 15 % |
| 6 | 75 % | 10 % |
| 7 | 87.5 % | 5 % |
| 8 | **100 % = off** | **0 % = off** |

- **Probability:** every step rolls the dice. A step that loses becomes a rest; the note list
  stays in step, so the following notes keep their right pitches.
- **Random step:** every step rolls the dice. A step that wins plays a random step of the pattern
  (within its length) instead of the current one.

| White key | Play direction (F#) |
|---|---|
| 1 | forward |
| 2 | **reverse** |
| 3 | **random**: every step plays a random step of the pattern |
| 4 – 8 | forward (key 1 lights) |

All three work together (e.g. reverse with 25 % random steps and 75 % probability). The timing never
changes: pattern end, chains, pattern changes and Program Change come exactly as before.

All levels live in RAM: after power on everything is off again.

### 2.4 Transpose while editing and playing

Unchanged from n0nx0xed on the device. New are the remote ways: MIDI notes (section 2.6) and SysEx
`48` (section 3).

### 2.5 Program Change

The TD-3 receives Program Change on its MIDI channel, over **USB and DIN**.

| Program | Pattern |
|---|---|
| 0 – 7 | group 1, A, patterns 1–8 |
| 8 – 15 | group 1, B, patterns 1–8 |
| 16 – 31 | group 2, A then B |
| 32 – 47 | group 3, A then B |
| 48 – 63 | group 4, A then B |
| 64 – 127 | ignored |

Formula: group = program / 16 + 1, B = bit 3, pattern = program mod 8 + 1.

- **Stopped:** the pattern loads at once.
- **Running:** the pattern switches at the end of the current pattern, like pressing a pattern key.
- Can be switched off with settings bit 1 (section 3, command `4A`), e.g. when the DAW sends
  Program Changes you do not want.

### 2.6 Transpose by MIDI note (while running)

Off by default. Switch on with settings bit 0 (command `4A`; the web app has a switch for it).

While the sequencer runs, an incoming **Note On** on the TD-3's channel sets the transpose:
note mod 12, so **C = no transpose, C# = +1 … B = +11**, in any octave. The note itself is not
played. While stopped, notes behave as before.

---

### 2.7 Sync source: which clock the TD-3 follows

Open the sync page with **BACK + WRITE/NEXT**. White keys 1–4 choose the source (keys 5–8 choose the
TRIG rate). The TD-3 only listens to the source you chose, everything else is ignored:

| White key | Source | Use it for |
|---|---|---|
| 1 | **Int** | the TD-3's own tempo; MIDI clock, Start and Stop are ignored |
| 2 | **MIDI DIN** | a DAW or drum machine on the **MIDI IN cable**; clock and Start over USB are ignored |
| 3 | **USB** | a DAW or app on the **USB cable** (this web app, Ableton over USB, iPad); clock and Start over DIN are ignored |
| 4 | **TRIG** | the SYNC IN jack; all MIDI realtime messages are ignored |

With two TD-3s, each has its own setting.

**Web app Play button:** it sends MIDI Start (and with **Send clock** the clock, at the BPM next to
it) to the port chosen as **Out** in Config. Which sync source the TD-3 needs depends on that port:

| Out in the web app | TD-3 sync source |
|---|---|
| **TD-3** (the USB cable) | **USB** (white key 3) |
| a MIDI interface whose MIDI OUT goes to the TD-3's MIDI IN | **MIDI DIN** (white key 2) |

On any other source (also Int) the TD-3 ignores the app and does not start. Tick **Send clock**: with
only Start, the TD-3 waits for a clock that never comes.

### 2.8 Start with external MIDI clock (no MIDI Start)

Set the sync source to MIDI DIN or USB (section 2.7). If the clock runs but no
MIDI Start came (or a MIDI Stop came after it), **Start** starts the pattern on the very next clock tick
at step 1. Pressing Start again while it plays restarts at step 1, as often as you like. rv0's "wait for
the next bar" (live delay) is skipped in this case. After a MIDI Start (or MIDI Continue), Start keeps
rv0's bar sync, whether the TD-3 is running or stopped. MIDI Stop ends that again.

MIDI Start always begins at step 1. MIDI Continue resumes where the TD-3 stopped (Song Position
Pointer is not evaluated), so start the DAW from the song start if you want step 1.

With the sync source TRIG (white key 4), all MIDI realtime messages (clock, Start, Continue, Stop) are
ignored; clock and start/stop come from the SYNC IN jack, and the Start key works as in the stock
firmware.

Note: stages 5b–7d ignored MIDI clock, Start and Stop completely (a register bug); fixed in 7e.

## 3. SysEx commands (for editors and developers)

All messages use the TD-3 header `F0 00 20 32 00 01 0A` … `F7`. Addresses are 14 bit,
split into `lo` = bits 0–6 and `hi` = bits 7–13. Data in replies comes as nibbles, high nibble first.

| Command | Reply | Meaning |
|---|---|---|
| `40 lo hi n` | `41 lo hi n d…` | read n bytes (1–32) of RAM at 0x20000000 + address. **No bounds check:** address + n must stay below 0x2000. |
| `42 lo hi n` | `43 lo hi n d…` | read n bytes (1–32) of EEPROM, address 0–0x3FFF. |
| `44 i1 i0 v1 v0` | none | write bar i of the track selected on the TD-3 (nibbles). i 0–249 = bars (transpose << 4, A/B << 3, slot), i = 0xFA = length − 1 (≤ 0xF9). One EEPROM write: leave ~10 ms between messages. |
| `48 t` | none | transpose at once, t = 0–12 (> 12 counts as 0). Heard immediately, stays after stop/start. |
| `4A v` | like `48` | settings byte (v = 0–0x7F): **bit 0** transpose by note while running, **bit 1** ignore Program Change. Read back with `40` at address 0x15F1. After power on it is 0. |
| `58` | none | random pattern into the active pattern (like Clear + Start). |
| `78 …` (stock pattern write) | as stock | now also **while running**: writing the loaded pattern is heard at once, the note pointer is recounted so pitches stay right. |

Detecting plus: the version stays 30.3.0. Send `40` for 1 byte; only plus answers with `41`.

**Never send** `7D` (resets the configuration), `03 30` (enters update mode) or the factory commands
`50` and `5C` from an editor.

Useful RAM addresses for `40` (read only):

| Address | Meaning |
|---|---|
| 0x0404 (u16) | loaded pattern (index × 64), 0xFFFF = reload pending |
| 0x0420 | current step |
| 0x0428 | running (≠ 0) |
| 0x03CC | selected transpose |
| 0x0BE8 / 0x0BEC / 0x0BF0 | current / first / last slot of the chain |
| 0x15F0 – 0x15FA | extras page state and levels (plus) |
| 0x15F1 | settings byte (plus) |

---

## 4. Flashing

You need: the plus `.syx` file, the TD-3 on USB, Python 3 on Windows. Close the web app, SynthTribe,
Ableton and any other program that uses the TD-3's MIDI port first.

```powershell
python firmware\flash.py firmware\out\td-3-n0nx0xed_30.3.0-plus-stage7i.syx
```

The script:

1. checks the file (model, checksum) and shows its sha256,
2. backs up all 64 patterns to `TD-3_patterns_backup_<date>.syx` in the current folder,
3. asks `j/n`, then reboots the TD-3 into update mode and sends all blocks.

If anything stops halfway, run the same command again: the TD-3's bootloader is never touched, so
update mode is always reachable. Other options: `--list` shows the MIDI ports, `--no-backup`
skips the backup, `--selftest` runs everything against a simulated TD-3.

**Back to n0nx0xed or stock:** flash rv0's 30.3.0 or Behringer's 1.3.7 the same way, or use rv0's
flasher page. Restore your patterns afterwards from the backup file.

---

## 5. Building plus from source

The patch is applied to rv0's original file; you need that file yourself.

```powershell
pip install keystone-engine capstone
cd firmware
python patch\build.py <path>\td-3-n0nx0xed_30.3.0.syx out\td-3-n0nx0xed_30.3.0-plus.syx
```

`build.py` refuses any input other than rv0's 30.3.0 (sha256 check), checks every replaced code
region against its known hash, checks all branch targets, and writes the `.syx` plus a `.bin`
image next to it. The assembly source is `firmware/patch/n0nplus.s`; the technical notes (addresses,
reasons, test history, in German) are in `firmware/NOTES.md`.

---

## 6. Known limits

- Chains longer than 4: editing on the device works on the first 4 patterns of the chain.
- Extras page levels and the settings byte are not stored; they reset at power on.
- Notes received while running are only used as transpose (when bit 0 is on), never played.
- Poly Chain is gone (see section 1).
- A blank EEPROM now stays blank (16 rests per pattern) instead of being filled with random patterns.
- Free flash is almost used up (about 45 bytes left in small pieces).
