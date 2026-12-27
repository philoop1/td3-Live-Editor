# Konzept: Librarian (neuer Tab in web/v2)

Stand 28.12.2026. Phase 1 ist gebaut (Tab „Librarian“, `td3library.js`), Phase 2 und 3 noch nicht.

## Idee

Zwei Sets nebeneinander, links A und rechts B. Patterns und ganze Bänke hin und her ziehen,
erst am Ende auf den TD-3 schreiben.

## Begriffe

- **Set** = alle 64 Patterns eines TD-3.
- **Bank** = eine Gruppe des TD-3 (I–IV): 16 Patterns, 1–8 auf Seite A und 1–8 auf Seite B.
- Die 7 Tracks sind keine Bänke. Sie verweisen nur auf Pattern-Plätze.

## Woher ein Set kommt

- ein angeschlossener TD-3 (liest alle 64)
- eine Datei: .syx oder SynthTribe .sqs
- die Bibliothek im Browser: gespeicherte Sets mit Namen, z. B. „Maschine 1“
- leer

## Verschieben

- Ziehen: ein Pattern, mehrere markierte, eine Seite (8) oder eine ganze Bank (16).
- Beim Loslassen: Copy, Swap oder Move, wie auf der Patterns-Seite.
- Geht innerhalb eines Sets und zwischen A und B.

## Erst planen, dann schreiben

- Alles passiert zuerst nur in der App. Geänderte Plätze sind farbig.
- „Write changes“ schreibt nur die geänderten Plätze, nach einer Rückfrage mit Anzahl und Gerät.
- Vor dem Schreiben jeden Platz frisch lesen. Hat er sich am Gerät geändert: melden, nicht überschreiben.
- Undo / Redo im Librarian. Überschriebene Patterns landen zusätzlich in den Versionen (Restore).

## Werkzeuge für Bank, Seite oder Auswahl

- **Randomize**: jedes Pattern neu, mit den Reglern und Presets des Editors.
- **Mutate**: jedes Pattern nur ein wenig ändern.
- **Transpose**, **in Skala setzen**, **Clear**.
- **Schloss** pro Pattern: bleibt bei allen Werkzeugen und beim Schreiben unberührt.
- Option „nur leere Plätze füllen“.

## Speichern

- ganzes Set als .syx / .sqs, eine Bank als .syx
- Set in der Bibliothek im Browser (Datei bleibt die sichere Kopie)

## Zwei TD-3 gleichzeitig

A und B bekommen je einen eigenen MIDI-Eingang und -Ausgang. Die App kennt heute nur ein Gerät;
fetchSlot / sysWrite / slotCache müssen dafür das Gerät mitbekommen. Offen, bis es mit zwei Geräten
getestet ist: ob beide sauber unterscheidbar sind (gleicher Name, gleiche Geräte-ID).
Mit einem Gerät geht es immer: Maschine 1 lesen und als Set speichern, umstecken, Maschine 2 lesen.

## Zu beachten

- Tracks spielen Plätze. Wird ein Pattern verschoben, spielt der Track dort das neue.
- Während des Schreibens keine anderen Abfragen (Follow, RAM) an dasselbe Gerät.
- Am Handy stehen A und B untereinander: markieren, dann „nach B kopieren“ statt weit ziehen.

## Phasen

1. Tab mit zwei Sets (Gerät, Datei, Bibliothek), Ziehen von Pattern / Seite / Bank, Undo, Write changes
2. Werkzeuge: Randomize, Mutate, Transpose, Skala, Clear, Schloss
3. Zwei TD-3 gleichzeitig

## Technik

- Neu: `td3library.js` ohne DOM (Set, Kopieren / Tauschen / Verschieben, Änderungsliste) mit Tests.
- Vorhanden: `TD3.parseSqs` / `buildSqs`, `splitSyx`, `ovWrite`, `verPut`, `miniSvg`, `TD3RANDOM.roll` / `mutate`, `TD3SCALE`.
