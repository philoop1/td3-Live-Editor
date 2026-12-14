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

Not there yet: clock from Live / MIDI clock to the page (Live keeps clock away from devices; use
Trigger (notes) for the Song, or let Live send clock to the TD-3), song changes on Live's bars.

`build_probe.py` / `td3probe.js`: the feasibility probe (one SysEx request through Live).
Do not use the imp.midi externals: sending SysEx through imp.midiout took Live down.
