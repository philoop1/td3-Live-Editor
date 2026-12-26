# Konzept: Randomizer + Mutator für den Editor (web/v2)

Stand 26.12.2026 · noch nichts gebaut

## Idee

Zwei Werkzeuge nebeneinander, die dieselben Regler teilen:

- **Generate (Randomizer):** würfelt ein neues Pattern nach den Reglern.
- **Mutate (Mutator):** verändert das Pattern im Editor, nur so stark wie der Regler „Stärke“ sagt.
  Mehrmals drücken lässt ein Pattern Schritt für Schritt wandern.

Beide laufen nur in der App, ohne Firmware-Befehl. Das Ergebnis landet im Editor wie jede andere
Änderung: ein Undo-Schritt, mit Live/Auto-write geht es sofort auf die TD-3 (78).
Der bestehende 🎲-Knopf (Firmware-Befehl 58, nur plus) bleibt daneben: Er würfelt auf dem Gerät
und kennt keine Skala.

## Regler

| Regler | Bereich | Wirkt in Generate | Wirkt in Mutate |
|---|---|---|---|
| **Stärke** („wie doll“) | 0–100 % | – | Anteil der Steps, die sich ändern dürfen |
| **Skala** + **Grundton** | Liste, C–B | alle Töne aus der Skala | Tonhöhen-Änderungen bleiben in der Skala |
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

Chromatisch · Dur · Moll (natürlich) · Harmonisch Moll · Dorisch · Phrygisch · Mixolydisch ·
Pentatonik Moll · Pentatonik Dur · Blues · Acid (Moll-Pentatonik + b5 + b2) · Eigene (12 Tasten
an/aus, wird gespeichert).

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
┌ Random ───────────────────────────────────────────────────────────────┐
│ [🎲 Generate]  [🧬 Mutate]  Stärke ▬▬▬▬○──── 35 %     Seed 48213 [↻]  │
│ Skala [Moll ▾]  Grundton [A ▾]  Oktaven [2 ▾] ab [1 ▾]  ☐ Auf Skala   │
│ Pitch   eng ▬▬○────── weit    🔓      Pausen  ▬▬○────── 25 %  🔓      │
│ Akzent  ▬▬▬○───── 30 %        🔓      Slide   ▬○─────── 15 %  🔓      │
│ Tie     ○──────── 0 %                 ☑ Start auf Note                │
└───────────────────────────────────────────────────────────────────────┘
```

- Aufklappbar unter der Editor-Leiste (wie die CV-Kalibrierung: Dreieck „Random“), damit der Editor
  nicht voller wird. Der Würfel-Knopf oben in der Leiste bleibt der Firmware-Würfel.
- Alle Reglerstände werden gespeichert (localStorage), dazu 3–4 Speicherplätze für Einstellungen.
- Tastatur: G = Generate, M = Mutate (nur wenn der Editor den Fokus hat).

## Später (Phase 3)

- **Evolve:** Mutate automatisch alle N Durchläufe, während die TD-3 spielt (braucht plus/Live, damit
  jede Änderung sofort klingt). Mit „Zurück zum Start“ jederzeit.
- **Auf Gruppe anwenden:** im Patterns-Tab eine Gruppe mit 16 Varianten aus einem Pattern füllen
  (je eine Mutation mehr), gut für Tracks.

## Phasen

1. Generate + Mutate mit Skala, Grundton, Oktaven, Stärke, Pitch, Pausen, Akzent, Slide; Undo; Seed.
2. Sperren, Auswahl, Tie, „Auf Skala ziehen“, eigene Skala, Einstellungs-Speicherplätze.
3. Evolve, Gruppe füllen.

## Technik

- Neue Datei `web/v2/td3random.js` (rein, ohne DOM): `generate(opts, seed)`, `mutate(pattern, opts, seed)`,
  `snapToScale(pattern, scale, root)`. Zufall aus einem kleinen Seed-Generator (mulberry32),
  nicht `Math.random`, damit Seeds funktionieren.
- Ergebnis geht durch `TD3.normalize` und dann über `changed()` in Undo und Schreiben.
- Tests `tests/test_random.js`: Töne immer in Skala und Umfang, Stärke 0 % ändert nichts, Sperren
  halten, gleicher Seed = gleiches Pattern, Dichte/Akzent-Anteile im Mittel nahe am Regler.

## Offene Fragen an dich

1. Nebeneinander (zwei Knöpfe, ein Reglersatz) wie oben – oder getrennte Reglersätze?
2. Aufklappbar unter dem Editor oder als eigenes kleines Fenster neben der Pianorolle?
3. Soll Mutate auch die Länge ändern dürfen (z. B. 16 → 12), oder bleibt die immer fest?
4. Welche Skalen brauchst du wirklich – reicht die Liste oben?
