# TD-3 Live Pattern als VST3 – Plan (noch nichts gebaut)

Ziel: **ein** Plugin auf **einer** Live-Spur, das die vorhandene Web-App (`web/index.html` +
`web/td3core.js`) als Oberfläche zeigt und selbst mit dem TD-3 spricht (SysEx lesen/schreiben,
Clock/Noten empfangen, Noten/CCs aus Live weitergeben). Web-App, GitHub-Pages-Version und
M4L-Geräte bleiben unverändert lauffähig; neuer Code nur unter `vst3/` (Ausnahme siehe 3.4).

## 1. Framework und Toolchain

| Was | Stand auf diesem Rechner |
|---|---|
| JUCE | **da**: 9.0.4 unter `C:/Users/Philoop/Desktop/JUCE` (dieselbe Kopie, mit der LXR Drum 0.2 gebaut wurde) |
| C++-Compiler | **da**: Visual Studio Community 2022 (MSVC) |
| CMake | **da**, aber nicht im PATH: das CMake aus VS 2022 (`C:\Program Files\Microsoft Visual Studio\2022\Community\Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin\cmake.exe`) oder eine „Developer PowerShell for VS 2022“ |
| WebView2-Runtime | **da**: 158.0.4370.61 |
| **WebView2-SDK** (NuGet-Paket `Microsoft.Web.WebView2`, liefert `WebView2.h` + `WebView2LoaderStatic.lib`) | **fehlt**. JUCEs `FindWebView2.cmake` sucht es in `%USERPROFILE%\AppData\Local\PackageManagement\NuGet\Packages`. Installation (Download von nuget.org, braucht dein OK): `Register-PackageSource -provider NuGet -name nugetRepository -location https://www.nuget.org/api/v2` und `Install-Package Microsoft.Web.WebView2 -Scope CurrentUser -RequiredVersion 1.0.3485.44 -Source nugetRepository` |

Aufbau wie bei LXR Drum (`lxr2-Mutador/.claude/worktrees/admiring-bohr-c7d036/vst/CMakeLists.txt`):
`vst3/CMakeLists.txt`, `add_subdirectory(${JUCE_DIR})`, statische MSVC-Runtime, Generator
„Visual Studio 17 2022“ x64, `COPY_PLUGIN_AFTER_BUILD FALSE`.

```
cmake -S vst3 -B vst3/build -G "Visual Studio 17 2022" -A x64 -DJUCE_DIR=C:/Users/Philoop/Desktop/JUCE
cmake --build vst3/build --config Release --target TD3LivePattern_VST3 plugin_smoke
```

Plugin-Typ: **Instrument** (`IS_SYNTH TRUE`, `NEEDS_MIDI_INPUT TRUE`, Stereo-Ausgang mit Stille).
Live nimmt VST3-MIDI-Effekte nicht als MIDI-Effekt an; als Instrument sitzt das Plugin am Ende
einer MIDI-Spur und bekommt deren Noten/CCs. Eigener `PLUGIN_CODE` (z. B. `Td3L`), Hersteller wie
gewünscht. Formate: VST3 (+ Standalone zum Testen ohne Live).

UI: `juce::WebBrowserComponent` mit `Backend::webview2`, statisch gelinkt
(`NEEDS_WEBVIEW2 TRUE`, `JUCE_USE_WIN_WEBVIEW2_WITH_STATIC_LINKING=1`) – keine
`WebView2Loader.dll` neben dem Plugin nötig. Optionen:
- `withNativeIntegrationEnabled()` (Brücke `window.__JUCE__.backend`),
- `withResourceProvider(...)`: liefert die Web-Dateien aus `juce_add_binary_data` (zur Bauzeit aus
  `web/` eingebettet) unter `https://juce.backend/…` → Plugin ist eine einzige `.vst3`, ohne
  Dateien daneben. Für die Entwicklung: liegt `TD3VST_WEB_DIR` (Umgebungsvariable) vor, werden die
  Dateien live von dort gelesen (Neu laden ohne Neubau).
- `WinWebView2::withUserDataFolder(%APPDATA%\TD3LivePattern\WebView2)` – **wichtig**: ohne das legt
  WebView2 seinen Ordner neben `Ableton Live.exe` an (Program Files, nicht schreibbar → leere Seite).
- `withKeepPageLoadedWhenBrowserIsHidden()`, Statusleiste aus, dunkler Hintergrund.

Nicht verwendet: Windows MIDI Services (gibt es auf Windows 10 nicht) – JUCE nimmt WinMM/MME.
Keine imp.midi-Externals, kein Max.

## 2. MIDI: das Plugin besitzt den TD-3-Port

Live reicht kein SysEx an Plugins durch, und Windows 10 (MME) ist single-client. Daher:
- **In Live: TD-3 unter Einstellungen → Link/Tempo/MIDI bei Eingang *und* Ausgang ganz aus**
  (Track, Sync, Remote). Sonst ist der Port belegt. Live kann den TD-3 dann auch nicht mehr selbst
  takten oder bespielen – das übernimmt das Plugin (Abschnitt 4).
- `TD3Port` (eigene Klasse, Message-Thread): sucht in `MidiInput::getAvailableDevices()` /
  `MidiOutput::getAvailableDevices()` den ersten Namen mit `TD-3` (ohne Groß/Klein, wie `pick()` in
  der Web-App), öffnet beide über `identifier`.
- **Belegt / nicht da**: `openDevice` liefert `nullptr` (WinMM `MMSYSERR_ALLOCATED`) → kein Absturz,
  Status setzen, alle 2 s neu versuchen. `MidiDeviceListConnection` meldet An-/Abstecken → sofort neu
  suchen; ein verschwundener Port wird geschlossen und der Status zeigt es.
- Status (Text + Farbe), sichtbar an zwei Stellen: schmale native Leiste unten im Editor (geht auch,
  wenn die Seite nicht lädt) und in der Seite über den Web-MIDI-Ersatz (Port „TD-3 (VST)“ mit
  `state: connected/disconnected`, `onstatechange` → `fillPorts()` der App). Texte z. B.
  „TD-3 verbunden“, „TD-3 nicht gefunden (USB?)“, „TD-3 belegt – in Live unter MIDI ausschalten oder
  Chrome/Web-App schließen“, „von anderer Instanz benutzt“.
- Eingang: `MidiInputCallback` (MIDI-Thread) → lock-freier FIFO (`AbstractFifo`) → Message-Thread
  leert ihn alle ~5 ms und schickt **gebündelt** an die Seite (ein Event mit mehreren Nachrichten,
  jede mit Zeitstempel in Millisekunden). SysEx kommt bei JUCE als ganze Nachricht.
- Ausgang: ein eigener Sende-Thread (hohe Priorität) mit Zeit-Warteschlange; alles, was an den
  TD-3 geht (Seite, Live-Noten, Live-Clock), läuft da durch → nie aus dem Audio-Thread blockierend
  in WinMM.

## 3. Brücke Web-App ↔ C++

### 3.1 Muster wie `web/maxmidi.js`
Neue Datei `vst3/ui/vstmidi.js`, aktiv nur mit `?vst` in der URL. Sie ersetzt
`navigator.requestMIDIAccess` durch einen Ersatz mit **einem** Ein- und Ausgang „TD-3 (VST)“,
`sysexEnabled: true`, setzt `window.TD3_IN_VST = true`. Die App läuft damit unverändert
(`pick()` findet „TD-3“ im Namen und wählt ihn selbst).

### 3.2 Protokoll
| Richtung | Weg | Inhalt |
|---|---|---|
| Seite → Plugin | `__JUCE__.backend.emitEvent('midi', {d:[…], t})` | ein MIDI-Paket; `t` = Zeitstempel aus `output.send(data, t)` (performance.now()-Basis). Anders als bei Max wird der Zeitstempel **beachtet**: Verzögerung `t − performance.now()` wird mitgeschickt, der Sende-Thread wartet so lange (Wiedergabe der App plant 0,25 s im Voraus, inkl. F8-Clock). |
| Seite → Plugin | `emitEvent('ready')`, `emitEvent('target', {g,p})` | Seite geladen; welcher Slot gerade läuft (Take/Auto, `S.target`) – für 12/16 bei geschlossenem Editor (4.3) |
| Seite → Plugin | `emitEvent('cfg', {...})` | Einstellungen aus einem kleinen Plugin-Feld in der Seite (CC-Nummer, Learn, Triolen-Flag, Clock aus Live) |
| Plugin → Seite | `emitEventIfBrowserIsVisible('rx', [[t, b0, b1…], …])` | alles vom TD-3: SysEx-Dumps (cmd 0x78, 123 Bytes), F8/FA/FB/FC, Noten |
| Plugin → Seite | `'setlen', {len, trip}` | ruft `window.td3SetLength(len, trip)` (gibt es schon, `web/index.html` Z. 1060) |
| Plugin → Seite | `'port', {state, text}` | Port-Status → Ersatz-Port `state` + `onstatechange` |

Vor `ready` gesendete Bytes puffert der Ersatz (wie `queue` in maxmidi.js). `rx` kommt mit
`timeStamp` = `performance.now()` beim Eintreffen in der Seite (die App vergleicht nur Abstände;
die echte TD-3-Clock bleibt dabei genau genug, die Bündelung verschiebt um ≤ 5 ms).

### 3.3 Laden
Editor öffnet `https://juce.backend/index.html?vst`. Ob `withUserScript` den Ersatz früh genug
einspielt (vor dem `requestMIDIAccess` der App), wird in M1 geprüft. **Ergebnis M1: ja** (WebView2
`AddScriptToExecuteOnDocumentCreated`; die App ruft den Ersatz genau einmal) → `web/` bleibt unverändert.

### 3.4 Einzige Änderung an `web/`
Falls `withUserScript` zu spät läuft: `web/vstmidi.js` + **eine** Zeile
`<script src="vstmidi.js"></script>` neben der für `maxmidi.js` in `index.html`. Ohne `?vst` tut
die Datei nichts → GitHub-Pages-Version und M4L bleiben gleich. Außerdem ggf. ein kleines,
nur mit `TD3_IN_VST` sichtbares Feld für die Plugin-Einstellungen (CC, Learn, Triolen-Flag, Clock).

## 4. MIDI aus Live → TD-3

### 4.1 Weitergabe
`processBlock`: jede Note/CC/Pitchbend/AllNotesOff aus dem Host-`MidiBuffer` kommt mit Ziel-Zeit
`jetzt + sampleOffset / sampleRate` in den lock-freien FIFO zum Sende-Thread (kein Lock, keine
Allokation im Audio-Thread). Jitter: 1–2 ms (Thread mit 1-ms-Takt, `timeBeginPeriod(1)`); dazu die
Audio-Puffer-Latenz von Live, auszugleichen mit Lives Spur-Verzögerung (negativ). Kanal wird
durchgereicht (TD-3-Kanal einstellen wie gehabt). Transport-Stopp / Plugin aus → All Notes Off.
Die CC fürs Umschalten (4.2) wird **nicht** an den TD-3 weitergegeben.

### 4.2 12 / 16 Schritte per CC (wie `m4l/td3bridge.js`)
CC 85 auf beliebigem Kanal (Learn: nächste CC übernehmen), Wert ≥ 64 → 12, < 64 → 16, Option
„+ Triolen-Flag“ (Bytes 108–109). Nur bei Wertwechsel auslösen (nicht bei jeder Wiederholung).
Groove Lines schickt CC 85 auf Kanal 1: Plugin-Spur auf MIDI From = Groove-Lines-Spur, Post FX.

### 4.3 Editor offen / geschlossen
- Offen: Plugin schickt `setlen` an die Seite → `setLength()` der App (frischer Dump, nur Bytes
  110–111 / 108–109 ändern, schreiben, Cache + Anzeige aktualisieren, „nicht während Song läuft“).
- Geschlossen: die Seite gibt es dann evtl. nicht (Fensterinhalt weg). Darum macht das Plugin es
  **selbst in C++** mit dem zuletzt gemeldeten Slot (`target`): Dump anfordern
  (`F0 00 20 32 00 01 0A 77 gg pp F7`), auf die 0x78-Antwort warten (Timeout 1 s, 1 Wiederholung),
  Bytes 110–111 (16 = `01 00`, 12 = `00 0C`) und ggf. 108–109 setzen, zurückschreiben. Beim
  nächsten Öffnen holt die Seite den Slot ohnehin frisch.
  Zu entscheiden (M5): Seite auch bei geschlossenem Editor am Leben halten (Browser gehört dem
  Prozessor statt dem Editor) – dann liefen auch Auto/Song-Folgen weiter. Erst messen, ob WebView2
  ohne sichtbares Fenster seine Timer drosselt.

### 4.4 Clock aus Live (optional, Schalter „Clock aus Live“)
Aus `getPlayHead()->getPosition()` (ppq, isPlaying) pro Block: jede überquerte 1/24-Viertel-Grenze
→ F8 mit Sample-Offset; Start → FA (bei ppq ≠ 0 vorher Song Position Pointer), Stopp → FC.
Zwei Ziele, einzeln schaltbar: **an die Seite** (wie „clock from Live“ im M4L-Gerät) und **an den
TD-3** (Ersatz für Lives eigenen Sync-Ausgang, den es jetzt nicht mehr gibt, weil Live den Port
nicht hat).

## 5. Clock vom TD-3

Läuft der TD-3 selbst (interne Clock) oder an einer externen Clock und schickt F8/FA/FC über USB,
kommt das jetzt **direkt** vom Port in die Seite → `S.lastClockT` wird gesetzt, die App nimmt die
echte Clock. `NoteClock` (Clock aus den Noten) bleibt nur Rückfall, z. B. bei Trigger-In-Betrieb.
In M2 prüfen, was der TD-3 im jeweiligen Sync-Modus wirklich auf USB sendet (nur mitlesen, nichts
senden außer der bekannten Dump-Anfrage 0x77).

## 6. Speichern, Einzelinstanz, Installation

- **Web-App-Daten** (localStorage: Patterns, Songs, Cache, Einstellungen): im WebView2-Ordner
  `%APPDATA%\TD3LivePattern\WebView2`, für alle Projekte gemeinsam (wie im Browser). Herkunft ist
  `https://juce.backend` → **nicht** dieselben Daten wie GitHub Pages/Chrome; Übernahme über den
  vorhandenen Export/Import (JSON/.syx) der App.
- **Plugin-Zustand** im Live-Projekt (`getStateInformation`, kleines XML): CC-Nummer, Triolen-Flag,
  Clock-aus-Live-Schalter (Seite / TD-3), Editor-Größe, zuletzt laufender Slot. Optional später:
  ein JSON-Blob, den die Seite über `cfg` liefert.
- **Einzelinstanz**: Live lädt alle Plugins in einen Prozess → prozessweites statisches
  „Port-Besitzer“-Feld (atomar, plus benannter Windows-Mutex `Local\TD3LivePatternPort` für den
  Fall eines zweiten Prozesses/Standalone). Die zweite Instanz öffnet den Port **nicht**, zeigt
  „TD-3 wird von einer anderen Instanz benutzt“ und einen Knopf „übernehmen“ (erste Instanz gibt
  frei). Wird die Besitzer-Instanz gelöscht, darf die nächste übernehmen.
- **Installation**: `C:\Program Files\Common Files\VST3` braucht Admin – ich erhöhe nichts selbst.
  Befehl für dich (PowerShell **als Administrator**):
  ```
  Copy-Item -Recurse -Force "I:\Github\td3-pattern-vst\vst3\build\TD3LivePattern_artefacts\Release\VST3\TD-3 Live Pattern.vst3" "C:\Program Files\Common Files\VST3\"
  ```
  Danach in Live: Plug-ins neu scannen.
- `vst3/build/` kommt in `.gitignore`.

## 7. Meilensteine (je mit Test)

Vor jedem Bauen frage ich. Commits nur lokal (du pushst mit GitHub Desktop).

| # | Inhalt | Test |
|---|---|---|
| **M0** ✔ | WebView2-SDK per NuGet (dein OK), `vst3/CMakeLists.txt`, leeres Instrument mit Editor | Build läuft; `plugin_smoke` (aus LXR übernommen: lädt die .vst3 wie ein Host, 44,1/48 kHz, Blockgrößen, State, Editor) → ALL OK |
| **M1** (gebaut, in Live noch ungetestet) | Seite im Editor (Resource Provider, `?vst`, Ersatz), Port-Suche + Status, Seite → TD-3 und TD-3 → Seite für SysEx | **In Live 12**: TD-3 in Live aus, Plugin auf MIDI-Spur, Editor zeigt die Web-App, Status „TD-3 verbunden“, „Read“ auf einen Slot liefert den 123-Byte-Dump (cmd 0x78) und zeigt das Pattern. Zusätzlich ein Konsolen-Tool `td3_read gg pp` (nur Anfrage 0x77, liest einen Slot) zum Prüfen ohne Live. |
| **M2** (fertig: Treiber-Zeitstempel, Puffer, Verkehrs-Log, eigener WinMM-Eingang, Port-Wahl pro Instanz, Sperre pro Port, Port-Thread) | Schreiben, Zeitstempel beim Senden, Clock/Noten vom TD-3 in die Seite, Belegt/Nicht-da/An-Abstecken mit Retry, Einzelinstanz | Pattern ändern + schreiben, gegenlesen gleich; TD-3 läuft intern → App zeigt laufenden Schritt, Take/Auto findet den Slot; USB ab/an → Status wechselt, kommt allein zurück; Port in Live einschalten → „belegt“, kein Absturz; zweite Instanz → Hinweis, kein Portkampf |
| **M3** (gebaut, in Live noch ungetestet) | Live-Noten/CCs → TD-3 (Sende-Thread), CC 85 + Learn + Triolen-Flag, Plugin-Zustand | Clip auf der Spur spielt den TD-3 (Jitter am Ohr / Mitschnitt ≤ ein paar ms); Groove Lines CC 85 127/0 → Slot wird 12/16 (Gegenlesen Bytes 110–111, ggf. 108–109); Projekt speichern/laden behält CC + Schalter |
| **M4** (gebaut, in Live noch ungetestet) | Clock aus Live → Seite und/oder TD-3 (F8 24 ppq, FA/FC, SPP) | TD-3 auf MIDI-Sync folgt Lives Tempo; App zählt Schritte mit Live-Transport |
| **M5** (gebaut, in Live noch ungetestet; Entscheidung: Seite nicht am Leben halten – WebView2 drosselt versteckte Seiten, Port/Weiterleitung/Clock/12-16 liegen ohnehin im Plugin) | 12/16 bei geschlossenem Editor in C++, Entscheidung „Seite am Leben halten“, README `vst3/README.md`, Installationsbefehl | Editor zu, CC 85 schalten → Slot geändert; Editor auf → Anzeige stimmt |

Immer mit: `node tests/test_core.js` grün, M4L-Geräte und GitHub-Pages-Version unverändert
(ohne `?vst` greift `vstmidi.js` nicht).

## 8. Grenzen / Regeln

- Kein Firmware-`.syx` an den TD-3, keine unbekannten SysEx-Befehle (0x7D setzt die Konfiguration
  zurück, `03 30` ist DFU). Das Plugin selbst sendet nur 0x77 (Anfrage) und 0x78 (Pattern
  schreiben, exakt wie die Web-App). Alles andere kommt nur von der Seite, wie bisher.
- TD-3 hat kein Program Change – Slot-Wechsel/Song-Folgen bleiben wie in der Web-App.
- Live und Chrome dürfen den TD-3-Port nicht gleichzeitig offen haben.
- Offen: Songwechsel auf Lives Takt (wie im M4L-README „not there yet“) – später.
