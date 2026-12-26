# Konzept: Randomizer + Mutator für den Editor (web/v2)

Stand 26.12.2026 · noch nichts gebaut

## Idee

Drei Werkzeuge nebeneinander, die dieselben Regler teilen:

- **Generate (Randomizer):** würfelt ein neues Pattern nach den Reglern.
- **Mutate (Mutator):** verändert das Pattern im Editor, nur so stark wie der Regler „Stärke“ sagt.
  Mehrmals drücken lässt ein Pattern Schritt für Schritt wandern.
- **Turing (Turing Machine):** ein umlaufendes Schieberegister wie beim Eurorack-Modul von Music
  Thing Modular. Das Pattern wiederholt sich und verändert sich dabei nur langsam, Durchlauf für
  Durchlauf (Abschnitt unten).

Beide laufen nur in der App, ohne Firmware-Befehl. Das Ergebnis landet im Editor wie jede andere
Änderung: ein Undo-Schritt, mit Live/Auto-write geht es sofort auf die TD-3 (78).
Der bestehende 🎲-Knopf (Firmware-Befehl 58, nur plus) bleibt daneben: Er würfelt auf dem Gerät
und kennt keine Skala.

## Regler

| Regler | Bereich | Wirkt in Generate | Wirkt in Mutate |
|---|---|---|---|
| **Stärke** („wie doll“) | 0–100 % | – | Anteil der Steps, die sich ändern dürfen |
| **Skala** + **Stufe** + **Grundton (Root)** | Liste, 1–7, C–B | alle Töne aus der Skala | Tonhöhen-Änderungen bleiben in der Skala |
| **Oktavbereich** | 1–3 Oktaven, ab Oktave 1/2/3 | Tonumfang | Grenze für Verschiebungen |
| **Pitch** (Sprungweite) | eng … weit | eng = kleine Schritte, Grundton häufig; weit = große Sprünge | wie weit ein Ton verschoben wird (±1 Stufe … Oktave) |
| **Pausen** (Dichte) | 0–80 % | Anteil Pausen | Note ↔ Pause umschalten |
| **Akzent** | 0–100 % | Anteil Akzente | Akzente setzen/wegnehmen |
| **Slide** | 0–100 % | Anteil Slides (nur Note vor Note) | Slides setzen/wegnehmen |
| **Tie** | 0–50 % | Anteil gehaltener Steps | Ties setzen/wegnehmen |

Bei Mutate gilt pro Step: Er ändert sich mit Wahrscheinlichkeit = Stärke. Welche Eigenschaft sich
ändert, gewichten die anderen Regler (Akzent 0 % = Akzente bleiben, wie sie sind).

**Sperren** (Schlösser neben den Reglern): Rhythmus, Tonhöhen, Akzente, Slides einzeln festhalten.
Beispiel: Rhythmus gesperrt + Mutate = neue Töne auf demselben Groove.

**Auswahl:** Sind Steps im Editor ausgewählt, wirken beide nur dort. Sonst auf das ganze Pattern.

## Skalen

**Grundskalen:** Dur · Moll (natürlich) · Harmonisch Moll · Pentatonik · Blues · Phrygian Dominant ·
Double Harmonic · Chromatisch · Eigene (12 Tasten an/aus, wird gespeichert).

**Stufe (Modus):** Jede Skala kann auf einer anderen Stufe beginnen – gleiche Töne, anderer Grundton,
anderer Charakter. Der Grundton-Regler bleibt der Ton, auf dem die gewählte Stufe liegt.

| Grundskala | Stufen (Beispiele) |
|---|---|
| Dur | 1 Ionisch (Dur) · 2 Dorisch · 3 Phrygisch · 4 Lydisch · 5 Mixolydisch · 6 Äolisch (= Moll) · 7 Lokrisch |
| Harmonisch Moll | 1 Harmonisch Moll · … · **5 Phrygian Dominant** (= Harmonisch Moll ab der 5. Stufe) |
| Pentatonik | 1 Dur-Pentatonik · 2 · 3 · 4 · **5 Moll-Pentatonik** |
| Double Harmonic | 1 Double Harmonic (Byzantinisch) · weitere Stufen, z. B. 4 Ungarisch Moll |

Phrygian Dominant steht trotzdem direkt in der Liste, damit man es nicht über die Stufe suchen muss.

Dazu der Schalter **„Auf Skala ziehen“**: rückt alle Töne des aktuellen Patterns auf den nächsten
Ton der Skala (für fertige Patterns, die man in eine Tonart bringen will).

## Wie gewürfelt wird

**Generate**, Step für Step:
1. Pause? (Regler Pausen). Optional: Step 1 ist immer eine Note (Schalter „Start auf Note“).
2. Ton: Zufallsweg durch die Skala. Pitch eng = meist ±1–2 Stufen, Grundton und Oktave bevorzugt;
   weit = gleichmäßig über den Oktavbereich.
3. Akzent, Slide, Tie nach ihren Reglern. Slide nur, wenn der nächste Step eine Note ist; ein Slide
   auf denselben Ton wird wie bisher zum Tie (die Regeln aus `TD3.normalize`).

**Mutate**, für jeden Step, der „dran“ ist (Stärke):
- Ton um ±1…n Skalenstufen verschieben (n aus Pitch), selten Oktavsprung
- Note ↔ Pause, Akzent an/aus, Slide an/aus, Tie an/aus (je nach Regler)
- selten: zwei Steps tauschen (bringt Bewegung in den Rhythmus, abschaltbar)

Immer: Tonumfang der TD-3 (C1–C4, MIDI 24–60), Länge und Triolen bleiben unverändert.

**Seed:** Jeder Wurf hat eine Nummer. Gleiche Nummer + gleiche Regler = gleiches Ergebnis.
Die Nummer steht neben dem Knopf; man kann sie eintippen, um einen Wurf wiederzuholen.

## Bedienung (Skizze)

```
┌ Random ───────────────────────────────────────────────────────────────────┐
│ [🎲 Generate]  [🧬 Mutate]  Strength ▬▬▬▬○──── 35 %     Seed 48213 [↻]    │
│ Scale [Pentatonic ▾]  Mode [5 · minor pent. ▾]  Root [A ▾]  ☐ Snap to scale│
│ Octaves [2 ▾] from [1 ▾]                                                   │
│ Pitch   close ▬▬○────── wide  🔓     Rests  ▬▬○────── 25 %  🔓             │
│ Accent  ▬▬▬○───── 30 %        🔓     Slide  ▬○─────── 15 %  🔓             │
│ Tie     ○──────── 0 %                ☑ Start on a note                     │
└────────────────────────────────────────────────────────────────────────────┘
```

In der App heißen die Regler englisch wie alles andere: Scale, Mode, Root, Octaves, Strength, Pitch,
Rests, Accent, Slide, Tie (Turing: Change, Length, Every N loops, Keep, Back).

- Aufklappbar unter der Editor-Leiste (wie die CV-Kalibrierung: Dreieck „Random“), damit der Editor
  nicht voller wird. Der Würfel-Knopf oben in der Leiste bleibt der Firmware-Würfel.
- Alle Reglerstände werden gespeichert (localStorage), dazu 3–4 Speicherplätze für Einstellungen.
- Tastatur: G = Generate, M = Mutate (nur wenn der Editor den Fokus hat).

## Turing Machine

**Vorbild:** Das Modul „Turing Machine“ (Music Thing Modular, Tom Whitwell) hat ein Schieberegister
aus 16 Bits, das im Takt im Kreis läuft. Ein großer Regler entscheidet, was mit dem Bit passiert,
das hinten herausfällt und vorne wieder hineingeht:
- **ganz rechts (gesperrt):** es kommt unverändert zurück → eine feste Schleife, die sich nie ändert,
- **Mitte:** es wird mit 50 % umgedreht → reiner Zufall,
- **dazwischen:** es wird nur selten umgedreht → die Schleife bleibt erkennbar und wandert langsam,
- **ganz links:** es wird immer umgedreht → die Schleife ist doppelt so lang (zweite Hälfte invertiert).
Aus 8 Bits des Registers wird eine Spannung, die über einen Quantisierer zu Tönen wird.
**Länge** (2–16) bestimmt, nach wie vielen Schritten sich die Schleife wiederholt.

**Auf die TD-3 übertragen**

- Das Register läuft in der App im Takt der TD-3 mit: ein Bit pro Step. Jeder Durchlauf des
  Patterns ist ein Umlauf; dabei würfelt die App für jeden Step, ob sein Bit umklappt.
- **Ton:** die 8 Bits ab diesem Step als Zahl 0–255 → auf den Oktavbereich skaliert → auf die Skala
  gezogen. Weil sich pro Umlauf nur wenige Bits ändern, ändern sich auch nur wenige Töne, und oft nur
  um eine Stufe: genau das langsame Wandern des Moduls.
- **Rhythmus, Akzent, Slide** aus anderen Bits, wie beim Pulses-Expander des Moduls: z. B. Pause, wenn
  Bit 1 und Bit 3 beide 0 sind; Akzent, wenn Bit 2 = 1; Slide, wenn Bit 4 und 5 = 1. Die Dichte-,
  Akzent- und Slide-Regler wählen, welche Bit-Kombination zählt (seltener oder häufiger).
- **Länge** = Pattern-Länge (1–16), Triolen bleiben.
- Nach jedem Umlauf schreibt die App das neue Pattern in den Slot, der gerade spielt. Mit plus
  (Live, 78 klingt sofort) hört man die Änderung im nächsten Durchlauf; ohne plus erst nach dem
  Neuladen des Patterns – Turing ist darum eine plus-Funktion.

**Regler im Turing-Modus**

| Regler | Wirkung |
|---|---|
| **Wandel** (der große Regler) | gesperrt … langsam … Zufall … doppelte Länge |
| **Länge** | Schleifenlänge 1–16 |
| **Skala, Grundton, Oktavbereich** | wie oben |
| **Pausen, Akzent, Slide** | welche Bit-Kombination eine Pause / einen Akzent / ein Slide macht |
| **Alle N Durchläufe** | nur jeden 1./2./4. Durchlauf ändern (noch langsamer) |
| **Merken** | den aktuellen Stand als Pattern behalten (in den Editor, Undo-fähig) |
| **Zurück** | zum Pattern, mit dem Turing gestartet wurde |

- Start: aus dem Pattern im Editor (die Töne werden in Bits zurückgerechnet, so gut es geht) oder
  aus einem frischen Zufallsregister.
- Der Wandel-Regler wirkt sofort, auch während es läuft: auf „gesperrt“ drehen friert eine gute
  Schleife ein, dann „Merken“.
- Anzeige: die 16 Bits als Lämpchenreihe über der Pianorolle; ein umgeklapptes Bit blinkt kurz.

**Unterschied zu Mutate:** Mutate ändert auf Knopfdruck beliebige Eigenschaften. Turing läuft von
selbst mit der Musik, und alle Eigenschaften hängen am selben Register: Ein umgeklapptes Bit
ändert den Ton dieses Steps und der 7 davor ein wenig mit – das klingt zusammenhängender als
unabhängiger Zufall.

## Später (Phase 3)

- **Evolve:** Mutate automatisch alle N Durchläufe, während die TD-3 spielt (braucht plus/Live).
  Überschneidet sich mit Turing – evtl. reicht Turing.
- **Auf Gruppe anwenden:** im Patterns-Tab eine Gruppe mit 16 Varianten aus einem Pattern füllen
  (je eine Mutation mehr), gut für Tracks.

## Phasen

1. Generate + Mutate mit Skala, Grundton, Oktaven, Stärke, Pitch, Pausen, Akzent, Slide; Undo; Seed.
2. Sperren, Auswahl, Tie, „Auf Skala ziehen“, eigene Skala, Einstellungs-Speicherplätze.
3. Turing Machine (plus): Register, Wandel-Regler, Bit-Anzeige, Merken/Zurück.
4. Evolve (falls neben Turing noch nötig), Gruppe füllen.

## Technik

- Neue Datei `web/v2/td3random.js` (rein, ohne DOM): `generate(opts, seed)`, `mutate(pattern, opts, seed)`,
  `snapToScale(pattern, scale, root)`, `turing.step(reg, opts, rng)` / `turing.toPattern(reg, opts)`. Zufall aus einem kleinen Seed-Generator (mulberry32),
  nicht `Math.random`, damit Seeds funktionieren.
- Ergebnis geht durch `TD3.normalize` und dann über `changed()` in Undo und Schreiben.
- Tests `tests/test_random.js`: Töne immer in Skala und Umfang, Stärke 0 % ändert nichts, Sperren
  halten, gleicher Seed = gleiches Pattern, Dichte/Akzent-Anteile im Mittel nahe am Regler.

## Offene Fragen an dich

1. Nebeneinander (zwei Knöpfe, ein Reglersatz) wie oben – oder getrennte Reglersätze?
2. Aufklappbar unter dem Editor oder als eigenes kleines Fenster neben der Pianorolle?
3. Soll Mutate auch die Länge ändern dürfen (z. B. 16 → 12), oder bleibt die immer fest?
4. Welche Skalen brauchst du wirklich – reicht die Liste oben?
5. Turing: soll es auch ohne plus gehen (dann ändert sich das Pattern nur, wenn die TD-3 es neu lädt,
   z. B. am Pattern-Wechsel) oder nur mit plus?
