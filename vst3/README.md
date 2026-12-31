# TD-3 Live Pattern – VST3 (in Arbeit)

Ein Plugin auf einer Live-Spur: die Web-App in WebView2, das Plugin besitzt den TD-3-Port.
Plan und Meilensteine: [PLAN.md](PLAN.md). Stand: **M1** – stummes Instrument; der Editor zeigt die
Web-App (`web/`, beim Bauen eingebettet, aufgerufen mit `?vst`); das Plugin öffnet den TD-3-Port
selbst (sucht „TD-3“ im Namen, neuer Versuch alle 2 s und beim An-/Abstecken) und reicht SysEx,
Clock und Noten zur Seite und zurück. `ui/vstmidi.js` (Web-MIDI-Ersatz, wie `web/maxmidi.js`)
wird vor den Skripten der Seite eingespielt – `web/` bleibt unverändert.
Eingang: eigene WinMM-Anbindung (`src/WinMidiIn.cpp`, midiInOpen + SysEx-Puffer), nicht JUCEs
MidiInput – mit dem lief in Live vom TD-3 nichts ein. Geöffnet wird immer auf dem Message-Thread;
das Log nennt Thread, Gerät, WinMM-Fehler und die erste empfangene Nachricht.
M2 Teil 1: jede Nachricht vom TD-3 trägt die Ankunftszeit des MIDI-Treibers, die Seite rechnet sie
auf ihre Uhr um (`timeStamp` wie in Chrome – nötig für NoteClock / Take / Auto). Bei
geschlossenem oder verstecktem Fenster bewahrt das Plugin die letzten 10 s auf und gibt sie beim
Öffnen an die Seite. Alle 10 s steht im Log, was vom TD-3 kam (Noten, Clock, Start/Stop, SysEx).
**Zwei (oder mehr) TD-3:** eine Instanz pro TD-3, jede auf ihrer Spur. In der Seite unter „Config“
wählt man den Port („TD-3 port“ ; „Auto“ = erster freier TD-3; die Wahl steht im Live-Projekt). Ein Port gehört
immer nur einer Instanz; eine Instanz auf Auto gibt einen Port frei, den eine andere ausdrücklich
gewählt hat. Öffnen/Schließen/Prüfen des Ports läuft auf einem eigenen Thread – ein hängender
TD-3-Treiber friert Live nicht ein.
**Live → TD-3 (M3):** Noten, CCs, Pitchbend usw. auf der Plugin-Spur gehen an den TD-3, jede zu
ihrer Zeit im Block (eigener Sende-Thread, Schwankung ~2 ms; Lives Audio-Latenz bleibt – mit der
Spur-Verzögerung ausgleichen). Transport-Stopp: Note-offs für hängende Noten. Auch die zeitversetzten
Sendungen der App (Wiedergabe mit Clock) laufen über diesen Thread.
**12 / 16 per CC:** in „Config“ unter „Length 12 / 16 by CC“ (Vorgabe 85, „Learn“ nimmt die nächste CC
der Spur), Wert ≥ 64 → 12 Schritte, < 64 → 16; nur ein Wechsel zählt. Das Triplet-Flag des
Patterns stellt man im Editor („tripl“ hinter Length). Die CC geht nicht an den TD-3. Umgeschaltet wird über die Seite (frischer Dump, nur die
Längen-Bytes). Ist das Fenster zu, macht das Plugin dasselbe selbst – am Slot, den die App
zuletzt als laufend kannte (steht auch im Projekt). Groove Lines: Plugin-Spur auf MIDI From =
Groove-Lines-Spur, Post FX.
**Timing (in „Config“):** „Trigger“ (Vorgabe) – der TD-3 läuft über seine Trigger, die App folgt
seinen Noten, Lives Tempo ist ihr Starttempo. „Clock from Live“ – Lives Transport als MIDI-Clock
an den TD-3 (auf MIDI-Sync stellen) und an die App: 24 Ticks pro Viertel, Start ab Takt 1, sonst
Song Position (nächste 16tel) + Continue, Stop; Loop-Sprünge laufen weiter; die Clock des TD-3
geht dann nicht an die App. Das Menü stellt „Timing“ / „BPM“ des Song-Ablaufs in der App ein, beide
sind im Plugin ausgeblendet. Versatz zum Live-Audio: Spur-Verzögerung.
**Versatz-Anzeige:** Läuft Live und hat die App den Slot gefunden (Take/Auto), zeigt die untere
Zeile, wo Schritt 1 des TD-3 in Lives Takt liegt („TD-3 Schritt 1 = Live 1.1 (auf der Eins)“ oder
„… Live 2.3 (versetzt um 6 16tel)“; Zählzeit.16tel). Im Trigger-Betrieb kann der TD-3 versetzt
laufen – vor dem Kürzen auf 8 prüfen. **Schreib-Log:** Jeder Dump an den TD-3 steht mit Slot und
Länge im Log („write 03 05 from the app: length 8 …“).
**Seite:** Reiter Editor, Patterns, Config; daneben die Verbindungsanzeige. Die Leiste unten
hat nur noch Project, die Statuszeile und Folder.
**Projekte und Dateien:** Unten links wählt jede Instanz ihr Projekt („Project: Default“,
„New project …“), z. B. eines pro Maschine / TD-3. Ein Projekt ist ein Ordner
`Dokumente\TD-3 Live Pattern\<Projekt>` mit `All 64`, `Groups`, `Patterns`, `Songs`, `Import`
und `Backups`, und es hat eigene App-Daten (Slot-Kopien der Übersicht, Song, Einstellungen), damit
sich zwei TD-3 nicht vermischen. Die Wahl steht im Live-Set; ein Wechsel lädt die Seite neu.
Was die App speichert, landet im Ordner des Projekts, nach Namen sortiert, nie über eine
vorhandene Datei; „Folder“ unten rechts öffnet ihn. Dateien früherer Versionen werden einmal nach
`Default` verschoben. Die App-Daten liegen in `%APPDATA%\TD3LivePattern\WebView2` (Default) bzw.
`%APPDATA%\TD3LivePattern\Projects\<Projekt>\WebView2`.
**Backup all (Plugin):** fragt nach dem Projekt (vorhandenes oder neuer Name), liest alle 64
frisch und legt dort ab: `All 64\TD-3 All 64 <Datum Zeit>.syx` und `.sqs`, die 64 einzeln in
`Patterns\<Datum Zeit>\`, den Song in `Songs\`. Bei einem anderen Projekt wechselt die Instanz
danach dorthin; dessen Übersicht startet mit den eben gelesenen Patterns.
**Song speichern / laden:** „Save song“ / „Load song …“ in der Song-Ansicht (auch in der Web-App):
eine .json mit jedem Schritt samt komplettem Pattern-Dump.
**Fenster zu:** Die App selbst läuft nur bei offenem Fenster (Take/Auto, Song-Ablauf). Das Plugin
hält Port, Weiterleitung, Clock und 12/16 aber auch ohne Fenster; was der TD-3 in der Zeit
schickt, bekommt die App beim Öffnen (letzte 10 s). Im Log steht beim Laden die Build-Zeit.

**In Live:** Einstellungen → Link/Tempo/MIDI: TD-3 bei Eingang und Ausgang ganz aus (Track,
Sync, Remote), sonst meldet das Plugin „TD-3 belegt“. Chrome mit der Web-App schließen.
Die Statuszeile unten im Plugin und die Pille oben in der App zeigen den Port-Zustand.

Entwicklung: Umgebungsvariable `TD3VST_WEB_DIR=I:\Github\td3-pattern-vst\web` (vor dem Start von
Live gesetzt) → die Seite kommt von dort statt aus dem Plugin (F5 lädt neu, kein Neubau).

## Seit 0.2.0

Eingebettet ist die Web-App **v2** (`web/v2/`), ohne den Reiter Firmware. Was oben anders steht, gilt so:
- **Sequencer:** Die Seite läuft im „Host“-Modus wie im iPad-Plugin. Sie schickt das Pattern des Editors
  als Noten (`host`), `ios/seq.cpp` spielt es im Audio-Teil zu Lives Beat und gibt es als MIDI aus
  (`producesMidi`), auch bei geschlossenem Fenster. In Live: zweite Spur, „MIDI From“ = Plugin-Spur,
  darunter „TD-3 Live Pattern“, Monitor „In“. Pattern, Skala, Swing und Velocity stehen im Live-Set (`page`).
- **Play:** Steht Live, läuft das Pattern frei; läuft Live, schaltet Play es stumm oder wieder ein.
- **Clock an den TD-3** (jetzt die Vorgabe für neue Instanzen): folgt Live oder Play, mit Swing, Start immer
  auf der nächsten 1 (kein Song Position / Continue mehr). Die Blockzeiten sind geglättet.
- **Backup all** fragt nicht mehr nach dem Projekt; Dateien landen im gewählten Projekt.
- Tests: `TD3VST_DATA_DIR` legt App-Daten und Log in einen eigenen Ordner.

## Bauen

Voraussetzungen: Visual Studio 2022, JUCE unter `C:/Users/Philoop/Desktop/JUCE`
(anderer Ort: `-DJUCE_DIR=...`), NuGet-Paket `Microsoft.Web.WebView2` (1.0.3485.44) unter
`%USERPROFILE%\AppData\Local\PackageManagement\NuGet\Packages\Microsoft.Web.WebView2.1.0.3485.44`.
CMake: das aus Visual Studio (Developer PowerShell for VS 2022).

```
cmake -S vst3 -B vst3/build -G "Visual Studio 17 2022" -A x64
cmake --build vst3/build --config Release --parallel --target TD3LivePattern_VST3 TD3LivePattern_Standalone plugin_smoke td3_read
```

Ohne Live einen Slot lesen (sendet nur die Dump-Anfrage 0x77, schreibt nichts) und danach ein
paar Sekunden zählen, was der TD-3 schickt (Noten/Clock, wenn er spielt). Eingang wie im Plugin
über WinMM direkt; `--juce` nimmt zum Vergleich JUCEs MidiInput. Bricht nach einer Zeitgrenze ab:

```
& "vst3\build\td3_read_artefacts\Release\td3_read.exe" 0 0 --listen 5
& "vst3\build\td3_read_artefacts\Release\td3_read.exe" 0 0 --listen 5 --juce
```

Test (lädt die .vst3 wie ein Host, öffnet den Editor, wartet auf die Seite):

```
& "vst3\build\plugin_smoke_artefacts\Release\plugin_smoke.exe" "vst3\build\TD3LivePattern_artefacts\Release\VST3\TD-3 Live Pattern.vst3"
```

Mit loopMIDI-Ports als Ersatz für zwei TD-3 prüft der Test auch die Port-Wahl zweier Instanzen
und den Empfang samt Treiber-Zeitstempeln (`TD3VST_PORT` / `TD3VST_PORT_OUT`, je eine
`;`-Liste, setzen Ports statt der TD-3). Gebraucht werden die loopMIDI-Ports „loopMIDI Port“,
„loopMIDI Port 1“ und „loopMIDI Port 2“ (andere Namen: als 3. und 4. Argument). Ohne Argument
fasst der Test keinen echten TD-3 an:

```
& "vst3\build\plugin_smoke_artefacts\Release\plugin_smoke.exe" "vst3\build\TD3LivePattern_artefacts\Release\VST3\TD-3 Live Pattern.vst3" "loopMIDI Port 2"
```

Log aller Instanzen: `%APPDATA%\TD3LivePattern\log.txt` (aus der Claude-App heraus:
`\\localhost\C$\Users\<name>\AppData\Roaming\TD3LivePattern\log.txt`, weil sie %APPDATA% umleitet); WebView2-Daten (localStorage):
`%APPDATA%\TD3LivePattern\WebView2`.

## Installieren

`C:\Program Files\Common Files\VST3` braucht Admin. In einer PowerShell **als Administrator**:

```
Copy-Item -Recurse -Force "I:\Github\td3-pattern-vst\vst3\build\TD3LivePattern_artefacts\Release\VST3\TD-3 Live Pattern.vst3" "C:\Program Files\Common Files\VST3\"
```

Danach in Live die Plug-ins neu scannen.
