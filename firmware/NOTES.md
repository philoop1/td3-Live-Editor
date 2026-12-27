# TD-3-n0nx0xed 30.3.0 – Analyse und Patch-Plan (Track-Dump / laufendes Pattern per SysEx)

Stand 2026-12-23. Nur für den privaten Gebrauch. Die Firmware (Behringer-Code + rv0s Änderungen, ohne
Lizenz) und alle daraus erzeugten Images/`.syx` werden **nicht** ins Repo eingecheckt und nicht
weitergegeben (`firmware/out/`, `*.bin`, `*.syx` stehen in `.gitignore`). Im Repo liegen nur eigene
Skripte und diese Notizen.

Grundregeln für diese Arbeit: Es wird nichts an den TD-3 gesendet (kein MIDI-Ausgang). Geflasht wird nur
vom Nutzer selbst. Keine unbekannten SysEx-Befehle am Gerät ausprobieren (0x7D setzt die Konfiguration
zurück, `03 30` startet den Updater).

## 1. Dateiformat und Werkzeuge

`td3fw.py` (in diesem Ordner) – Port von rv0s `parse/headerInfo/decode/encode` (core.js):

```
python firmware/td3fw.py check  I:/Downloads/td-3-n0nx0xed_30.3.0.syx    # Dekodieren + Re-Encode byte-genau
python firmware/td3fw.py decode IN.syx OUT.bin
python firmware/td3fw.py encode TEMPLATE.syx IN.bin OUT.syx                # Füllbits aus TEMPLATE
```

- Header-Frame `F0 00 20 32 00 01 0A 0A 00 <size le7×4> <sum le7×4> "P0DTD TD-3" 00 <01 03 07> F7`.
  Größe und Summe (Summe aller Image-Bytes mod 2^28) stehen nur hier; der Versionstext bleibt 1.3.7.
- Daten-Frames `… 0A 0B 00 <idx lo> <idx hi> 00 00 <512 Bytes> F7`, 256 Image-Bytes pro Frame, Byte =
  `((a>>2)&15)<<4 | ((b>>2)&15)`, die Bits 0x43 sind Füllbits (Zufall aus der Vorlage).
- Ergebnis 30.3.0: 55 128 Bytes, sha256 `5889e769…a9ea53` = rv0s Fingerabdruck `PATCHES.n0n.sha`.
  Re-Encode mit der Originaldatei als Vorlage ist **byte-genau** (geprüft).
- **Ladeadresse 0x08002800** (Bootloader darunter; rv0: „version reply const at 0x0800A06D“ = Offset
  0x786D). Image-Offset = Adresse − 0x08002800. Vektortabelle: SP 0x20001A20, Reset 0x08002A91.
- rv0s Flasher baut n0nx0xed aus dem offiziellen 1.3.7-Image: `runs` (298 Ersetzungen im Stock-Code)
  + `append` (9 364 Bytes). Rückwärts angewandt ergibt das exakt das Stock-1.3.7-Image
  (sha256 `c9c90f71…87c1cf` = `STOCK_SHA`, 45 764 Bytes, Ende 0x0800DAC4). Praktisch zum Vergleichen.

## 2. Chip, Speicher

- **Chip: GigaDevice GD32F350, sehr wahrscheinlich C8T6 (64 KB Flash, 8 KB RAM, Cortex-M4, LQFP48); 64 KB/8 KB von rv0 per Diagnose bestätigt.**
  Belege:
  - Platinenfoto (Sector101-Teardown): GigaDevice-Logo, Aufdruck „…F3?0“ (übermalt), zweite Zeile beginnt
    mit „8T“ → C**8**T6. Die 8 steht bei GD32 für 64 KB.
  - Firmware: USB-Register bei 0x50000800 (USBFS-Kern). Den hat in der GD32F3x0-Reihe nur der F350;
    STM32F0/F3 hätten USB bei 0x40005C00 (wird nicht benutzt). GPIO bei 0x48000000, FMC-Option-Bytes
    im GD32-Layout.
  - RAM wird bis über 0x20001A44 benutzt → mehr als 6 KB → Variante x8 (8 KB) oder xB (16 KB).
  - Sicher messen ließe sich die Flash-Größe nur mit rv0s Diagnose-Build 30.3.0d2 (Befehl 60 liest
    das Density-Register 0x1FFFF7E0).
  Mit 64 KB endet das Flash bei 0x08010000. Davon belegt der Bootloader 0x08000000–0x080027FF (10 KB).
- **n0nx0xed endet bei 0x0800FF58 → nur 168 Bytes frei** (0x0800FF58–0x0800FFFF). Kein Padding im Image,
  rv0 hat schon Stock-Code für seine Funktionen wiederverwendet. Max. Image-Größe 0xD800 = 55 296.
- Die App schreibt das interne Flash nicht (FMC-Routinen werden nur für die Option-Bytes 0x1FFFF804
  genutzt, vermutlich das Updater-Flag); die 168 Bytes am Ende sind also wirklich frei.
- RAM: Stack-Top 0x20001A20; rv0 legt seinen Zustand **oberhalb** davon ab (Struktur ab 0x20001A44).
- **Externes I²C-EEPROM** (Geräteadresse 0xA0, 32 KB, 24C256-artig). Zugriff nur über
  `ee_read(addr, buf, len)` 0x08003AE8 und `ee_write(addr, buf, len)` 0x08003B06 (beide von rv0 umgeleitet,
  s. u.).

### EEPROM-Layout (1.3.7, in n0nx0xed übernommen)

| Adresse | Inhalt |
|---|---|
| 0x0000–0x0FFF | 64 Patterns × 64 Bytes, Adresse = ((Gruppe·16 + AB·8 + Slot) << 6), 0x38 = 56 Bytes genutzt (= die 112 Nibbles von 77/78) |
| 0x1000–0x16FF | **7 Tracks × 0x100**, Adresse = 0x1000 + Track·0x100 |
| 0x3000 | Konfiguration (0x24 Bytes) |
| 0x3080 | 12 Bytes, Magic 0xA5 |
| 0x3100 / 0x3180 | je 12 Bytes, Magic 0x6A |
| 0x3FC0 | EEPROM-Selbsttest (0x13 Bytes) |

rv0s Wrapper (0x0800DC80/0x0800DC9C): Lesen mit addr < 0x1000 **und** len = 0x38 geht durch seinen
Pattern-Konverter (n0nx0x2-Format), alles andere direkt auf den Stock-Pfad. Schreiben addr < 0x1000 → rv0.

### Track-Format (n0nx0xed)

- Byte 0..249: ein Byte pro Takt = `Transpose<<4 | AB<<3 | Slot`. Die Gruppe steht nicht drin
  (aktuelle Gruppe, wie bei Stock). Belege: 0x0800E990 schreibt `(x & 0xF) | (state+0x54 << 4)`,
  state+0x54 = Transpose (0x08004F2C: state+0x0F auf 0..12 begrenzt → +0x54 und 0x200003CC);
  0x080094E4 liest Bit 3 = A/B, Bits 0–2 = Slot, Bits 4–7 = Transpose. Stock 1.3.7 wertete beim
  Pattern-Holen nur das untere Nibble aus (0x080042A4).
- Byte 0xFA: Länge. n0n speichert `Länge−1` (0x08003C80 klemmt auf 1..250 und schreibt −1). Noch am Gerät
  bzw. mit einem Dump gegenzuprüfen.
- Bytes 0xFB–0xFF: unbekannt/unbenutzt.
- RAM-Kopie des aktuellen Tracks: 0x20000D8C (256 Bytes). `track_set(track, idx, val)` 0x080094B4 schreibt
  sofort ins EEPROM (nur wenn sich das Byte ändert) → das EEPROM ist maßgeblich.

## 3. SysEx-Dispatcher und Senden

- Dispatcher 0x0800A148 (`r0` = Nachricht, `r1` = Quelle, 0 = USB). Rahmen: `push {r4–r11,lr}`,
  `sub sp,#0x12C`; Ausgang 0x0800A9B0 (`str r4,[r6]` mit r4 = 1, r6 = 0x20000504) → 0x0800A1B6 (`add sp; pop`).
- Belegte Befehlsbytes (Stock): 02 03 04 06 08 0D 0E 0F 11 12 14 19 1A 1B 1C 50 58 5C 70 75 77 78 79 7A 7B
  7C 7D 7E; Updater 0A/0B; rv0 (nur 30.3.0d2) 60 → 61. Unbekannte Bytes (z. B. 0x40, 0x42) werden vom
  Stock-Dispatcher **stillschweigend verworfen** (0x0800A1FE → 0x0800A1B6).
- 77 GG PP (0x0800A7D2): lädt das Pattern über 0x08003994 nach 0x20000EFA, baut die Antwort im Stack-Rahmen,
  Nibbles hi/lo, `usb_pack(src, dst, len)` 0x08006868 (SysEx → USB-MIDI-Pakete, gibt Byteanzahl zurück),
  dann `usb_send(buf, len)` 0x080099C0 (64-Byte-Stücke, Quelle muss 4-Byte-ausgerichtet sein).
  DIN-Ausgabe wäre 0x08009DD4 (USART1).
- **Einhängepunkt** (wie rv0 bei 30.3.0d2 für 0x60): 0x0800A1EC `ldr.w r8,[pc,#0x364]` (r8 = 0x200012FC),
  Image-Offset 0x79EC, Bytes `df f8 64 83`. Ersetzt durch `bl handler`; der Handler setzt r8 selbst und
  kehrt bei fremden Befehlen mit `bx lr` zurück. Dort gilt: r0 = Befehlsbyte, r7 = &msg[7], r5 = Quelle,
  r4 = 1, r6 = 0x20000504, sl = 0x0800D7A7 (Header `F0 00 20 32 00 01 0A`), sp = ungenutzter 0x12C-Rahmen.

## 4. RAM-Variablen (laufendes Pattern, Zustand)

Aus Stock-Code abgeleitet und in n0nx0xed noch benutzt (0x08003920 lädt damit den Abspielpuffer):

| Adresse | Größe | Bedeutung (Stand Analyse) |
|---|---|---|
| 0x200003F8 | u32 | aktuelle Gruppe 0..3 (0x200003F4+4) |
| 0x20000BF4 | u8 | A/B (0x20000BE4+0x10) |
| 0x20000BE8 | u32 | Slot 0..7 (0x20000BE4+4) |
| 0x20000404 | u16 | EEPROM-Adresse des Patterns im Abspielpuffer (>>6 = Pattern 0..63), 0xFFFF = neu laden |
| 0x20000D54 | 56 B | Abspielpuffer (aktuelles Pattern) |
| 0x20000428 | u32 | Sequencer läuft (≠ 0), vgl. Start/Stop-Interrupt 0x08003B20 |
| 0x200003D4 | u8 | Betriebsart (Pattern/Track, Play/Write) – Werte noch zu bestätigen |
| 0x200003F4 | u8 | aktueller Track 0..6 |
| 0x20000BEC | u32 | vermutlich vorgemerkter (nächster) Slot; n0n vergleicht ihn bei Schritt 0 mit 0x20000BE8 |
| **0x20000420** | u32 | **Schritt 0..15** im laufenden Pattern (Start setzt 0, 0x08009276; n0n-Step-Engine 0x08004424 liest ihn) |
| 0x2000042C | u32 | Index in die Tonhöhenliste (läuft nur bei Noten weiter; Start setzt 0) |
| 0x20000424 | u32 | beim Start = 1 (Bedeutung offen) |
| **0x20000444** | u32 | **wirksamer Transpose** in Halbtönen: Note = (Tonhöhe & 0x7F) + [0x20000444] (0x08008034, von n0n unverändert) |
| 0x200003CC | u32 | gewählter Transpose 0..12 (Tasten bzw. aus dem Track-Takt), wird beim Start/Pattern-Anfang nach 0x20000444 übernommen (0x08009288, 0x080064C4) |
| 0x20000448 | u32 | Ersatzwert für 0x20000444, wenn 0x200003CC = 0 (0x080064D8) |
| 0x20000418+0x4C / +0x50 | u32 | Clock-Ticks im Schritt / Ticks pro Schritt (TIMER13-Interrupt 0x08008BC0, 0x40002000) |
| 0x20000418 | u8 | Takt-Cursor (Stock) |
| 0x20001A44+0x20 | u16 | n0n: Takt-Position im Track (mod 250) |
| 0x20001A44+0x0D/+0x19 | u8 | n0n: A/B und Slot des aus dem Track geholten Patterns |
| 0x20001A44+0x0F/+0x54 | u8 | n0n: Transpose aus dem Track-Takt (0..12) |

Ob „0“ beim Transpose „C = unverändert“ heißt, ist aus dem Code allein nicht sicher (0x20000448 als
Ersatzwert) – das zeigt ein Live-Mitlesen mit Befehl 40 sofort.

Alle Einträge stammen aus statischer Analyse. Der RAM-Lesebefehl ist dafür da, sie live zu bestätigen
(Patterns wechseln, starten/stoppen, transponieren und mitlesen).

## 5. Vorgeschlagene Befehle (Phase 1, nur lesend)

Weil nur 168 Bytes frei sind, zwei kleine generische **Lese**befehle statt vieler Spezialbefehle.
Code: `patch/readcmds.s` (Entwurf, 164 Bytes, 0x0800FF58–0x0800FFFB, assembliert mit keystone).

```
F0 00 20 32 00 01 0A 40 lo hi n F7  →  F0 00 20 32 00 01 0A 41 lo hi n' <2·n' Nibbles> F7
    RAM lesen: 0x20000000 + (addr & 0x1FFF), addr = lo | hi<<7, n ≤ 32, nie über 0x20002000 hinaus
F0 00 20 32 00 01 0A 42 lo hi n F7  →  F0 00 20 32 00 01 0A 43 lo hi n' <2·n' Nibbles> F7
    EEPROM lesen: addr 0x0000..0x3FFF, n ≤ 32 (über ee_read, nie len 0x38 → kein Konverter)
```

- Nibbles hi zuerst (wie 77/78). Antwort über USB.
- **Laufendes Pattern**: `40` auf 0x03F4 (12 Bytes: Track, Gruppe, …), 0x0BE4 (0x14 Bytes: Slot,
  nächster Slot, A/B), 0x0404 (2: geladenes Pattern), 0x0420 (0x28 Bytes: Schritt, Lauf-Flag 0x0428,
  Tonhöhen-Index 0x042C, Transpose 0x0444) und 0x03CC (4: gewählter Transpose) – vier, fünf Anfragen pro
  Abfrage, je < 1 ms Rechenzeit.
- **Track-Dump**: `42` mit addr 0x1000 + t·0x100 + k·0x20, k = 0..7 (8 Blöcke à 32 Bytes = 256 Bytes pro
  Track, 56 Anfragen für alle 7 Tracks). Patterns roh: 0x0000 + p·0x40 (zwei Blöcke).
- Warum 0x40–0x43 sicher sind: von Stock und rv0 nicht belegt (Liste oben), weit weg von 0x7D (Reset) und
  `03 30` (Updater); auf unveränderter Firmware werden sie still ignoriert. Beide Befehle schreiben
  nichts (kein EEPROM, kein Flash, keine Peripherie-Register – RAM-Lesen ist auf SRAM begrenzt).
- Vorschlag: zusätzlich die Version auf `30.3.64` setzen (Byte 0x0800A06F, Offset 0x786F: 00 → 0x40), damit
  die Web-App per `08 00` sieht, dass die Lesebefehle da sind, ohne sie blind zu probieren.

### Patch-Schritte (Build, erst nach OK)

1. `n0n.bin` aus der Original-`.syx` dekodieren, sha256 prüfen (`5889e769…`).
2. `readcmds.s` bei 0x0800FF58 assemblieren und anhängen (Image 55 292 Bytes ≤ 55 296).
3. Offset 0x79EC: `df f8 64 83` → `bl 0x0800FF58` (vorher Bytes prüfen). Optional Offset 0x786F → 0x40.
4. Mit der Original-Datei als Vorlage encodieren (`td3fw.py encode`), neu dekodieren, Größe/Summe/sha
   prüfen, disassemblieren und den Handler gegenlesen. Ausgabe `firmware/out/td-3-n0nx0xed_30.3.0-read.syx`.
5. Flashen macht der Nutzer selbst: https://td-3-n0nx0xed.rv0.be/ → „Use a firmware file from your
   computer instead“ → Datei wählen (Seite meldet „Unknown TD-3 firmware … checksum OK“) → Flash.
   Pattern-Backup vorher über dieselbe Seite. Zurück: dieselbe Seite mit der offiziellen 1.3.7
   (archive.org) oder rv0s 30.3.0. Der Bootloader wird nie überschrieben.

### Risiken / offen

- Echte Flash-Größe nicht gemessen (64 KB angenommen). Wenn der Updater ein Image > 55 128 Bytes ablehnt,
  bleibt der TD-3 im Update-Modus und man flasht das Original neu.
- Startet die App nicht (sollte nicht passieren, der Handler läuft nur bei Befehl 40/42), muss der
  Update-Modus ohne App erreichbar sein. Eine Tastenkombination ist nicht dokumentiert (s. Abschnitt 6).
- Phase 2 (Track zurückschreiben, Befehl 44): über rv0s `track_set` 0x080094B4, ~25–30 B (Abschnitt 6).
  Passt nicht mehr in die 4 Rest-Bytes → toten Block 0x080035FC nutzen.

## 6. Update-Modus, Notausgang, Platz

### Wie die App in den Update-Modus wechselt (`03 30`)

- Dispatcher-Fall `03` (0x0800A288): Unterbefehl `30` schickt ein ACK und setzt
  `[0x200005CC+0xD4] = 2` (= 0x200006A0).
- Hauptschleife 0x0800881C → 0x08003CEC: Ist das Flag gesetzt, schreibt sie über den Funktionszeiger
  `[0x20000028]` = 0x08004A08 den Wert **0x0100 in die Option-Bytes DATA0/DATA1** (0x1FFFF804/0x1FFFF806).
  Die Routine liest alle 8 Option-Bytes, löscht sie (FMC OBER/START) und schreibt sie neu. Danach
  `cpsid`, Reset über AIRCR (0x0800ADF4).
- Lesen des Werts: `[0x20000024]` = 0x080049F4 (DATA0 | DATA1<<8). Beim App-Start prüft 0x080040B0
  diesen Wert (Bit 15 oder Bits 9/10 → schreibt 0xFF).
- **Das Flag liegt im Flash (Option-Bytes) und übersteht das Ausschalten.** Der Bootloader bleibt also
  im Update-Modus, bis ein Update vollständig durchgelaufen ist. Ein abgebrochenes oder abgelehntes
  Update führt deshalb nicht zum „Brick“: einfach das Original erneut senden.
- Der Bootloader (0x08000000–0x080027FF) steckt nicht in der Update-Datei und wird nie überschrieben.
  Seine Startlogik (z. B. Taste beim Einschalten, Prüfsummenprüfung der App) ist nicht einsehbar.
  Behringers Handbuch nennt keine Tastenkombination.
- 0x080077A0 (beim Start) setzt Ausleseschutz Stufe 1 (SPC = 0xBB), falls noch nicht aktiv.
  Den Schutz aufzuheben löscht das ganze Flash samt Bootloader, also **nie**; SPC = 0xCC sperrt SWD für immer.
- **SWD-Rettungsweg (rv0, https://rv0.be/articles/td3-swd-header/):** unbestückter 5-Pin-Header **X13**
  auf der Rückseite der Hauptplatine (1 = 3V3 nur Referenz, 2 = SWDIO, 3 = SWCLK, 4 = NRST, 5 = GND).
  Auch bei Schutzstufe 1 darf der Debugger die Option-Bytes schreiben. rv0s Skript
  `td3_set_update_flag.tcl` (OpenOCD, Target stm32f1x mit CHIPNAME gd32f350, ST-Link V2 oder Pi):
  - prüft, dass SPC = 0xBB ist, und bricht sonst ab;
  - löscht die Option-Bytes und schreibt SPC = 0xBB, USER und WP unverändert zurück, DATA0 = 0x00,
    DATA1 = 0x01, also dasselbe Flag 0x0100 wie bei `03 30`;
  - nach dem Aus- und Einschalten startet der TD-3 im Update-Modus.
  Das hilft genau im gefährlichen Fall, dass eine App beim Start hängt, solange der Bootloader intakt ist.
  Ein Update überschreibt den Bootloader nie.
- rv0 bestätigt per Diagnose: DBG-ID 0x17040410 (GD32, nicht STM32), Cortex-M4, 64 KB Flash, 8 KB RAM.
  Normalzustand der Option-Bytes laut rv0: DATA = 0x04FF (kein Update-Flag).

### Restrisiko des Patches

- Der Startpfad bleibt unverändert. Geändert wird nur eine Instruktion im SysEx-Dispatcher (0x0800A1EC);
  der neue Code läuft nur, wenn `40`/`42` ankommt. Alle anderen Befehle, auch `03 30`, gehen nach
  3 Instruktionen (and/cmp/bxne) unverändert weiter.
- Ein Hänger beim Start wäre also nur durch eine beschädigte Übertragung möglich. Die fängt der Updater
  über Größe und Prüfsumme ab (Flag bleibt dann gesetzt).

### Möglicher eingebauter Notausgang

- Beim Start eine Tastenkombination abfragen und dann `[0x20000028](0x0100)` + Reset aufrufen, also genau
  den Weg von `03 30`. Kosten: etwa 30–40 Bytes, plus die Tastenmatrix-Abfrage finden.
- Nachteil: Dieser Code läuft bei jedem Start, ist also selbst ein Eingriff in den Startpfad. Sinnvoll
  erst, wenn später größere Patches (Phase 2) folgen. Mit eingelötetem X13-Header und einem ST-Link
  (SWD-Rettungsweg oben) ist er unnötig.

### Platz gewinnen

- **Toter Stock-Code 0x080035FC–0x08003653 (88 B: 70 B Code, 2 B Füllung, 16 B Literal-Pool), geprüft.**
  In n0n gibt es keinen Aufruf, keinen Literal-Verweis und keine PC-relative Ladung von außen in diesen
  Bereich. Die nachfolgende Funktion 0x08003654 lebt (b.w von 0x08003684) und bleibt unangetastet.
  - Was er tat (Stock): Die Hauptschleife (Stock 0x080044BE, von rv0 neu geschrieben) rief ihn einmal
    pro Durchlauf auf.
  - War das Flag 0x2000056C gesetzt (0x08003654 setzt es aus Eingang PB15) und das LED-Abbild
    0x20000398 = 0x00FFFFFF (alle Panel-LEDs aus), zählte er 0x20000550 hoch. Bei 49 setzte er PB5 und
    löschte PB3, bei 99 umgekehrt, dann zurück auf 0.
  - PB5 = Gate, PB3 = Accent (aktiv low): siehe Notenausgabe 0x08008004, Pause löscht PB5, Accent
    löscht PB3.
  - Ohne das Flag setzte er nur PB5.
  - Also ein periodisches Gate/Accent-Pulsen im Leerlauf, vermutlich ein Werks-Test oder eine
    Kalibrierhilfe. Was PB15 ist, ist unklar.
  - rv0 hat den Aufruf beim Umbau der Hauptschleife entfernt; n0n macht das schon heute nicht mehr.
- **Korrektur:** 0x08009108 ist **nicht** tot. Es ist die Mitte einer rv0-Funktion ab 0x08009100
  (ohne push am Anfang), aufgerufen von 0x08004082 und 0x0800FC6A.
  - Sie berechnet den Pattern-Index g·16 + AB·8 + Slot und schreibt `r3` Blöcke zu 16 B aus
    0x20001B88 ins **EEPROM ab 0x6000 + Index·16**. Das läuft über den Stock-Schreibpfad 0x08003B0A.
  - Danach setzt sie 0x20000404 = 0xFFFF (Pattern neu laden) und lädt sofort neu, wenn der
    Sequencer steht.
  - Folge: Das EEPROM hat 32 KB, und rv0 benutzt 0x6000–0x63FF (16 B Zusatzdaten pro Pattern).
- Lesebefehle zusammenlegen (`40 bank lo hi n` statt 40/42) und die RAM-Begrenzung weglassen:
  etwa 20–30 B weniger.
- **Systematische Suche (Erreichbarkeitsanalyse).** Skript verfolgt alle Wege ab Vektortabelle, allen
  Funktionszeigern in Image und RW-Daten, Sprüngen, tbb/tbh-Tabellen und IT-Blöcken. Was danach weder
  Code noch Literal/Tabelle ist, wurde einzeln angesehen. Die meisten Lücken sind Daten (USB-Deskriptoren,
  SysEx-Antwort-Vorlagen, rv0-Tabellen ab 0x0800FE8C, Startup-Code). Zusätzlich wirklich tot:
  | Bereich | Größe | Herkunft |
  |---|---|---|
  | 0x080075BC–0x080075D3 | 24 B | rv0 hat `bls` bei 0x080075BA zu `b` gemacht; der Zweig ruft 0x080097A4/0x08004424 nicht mehr |
  | 0x080086A2–0x080086B3 | 18 B | rv0 hat `cbz r0` bei 0x080086A0 zu `b` gemacht (LED-Modus 1/2 aus 0x20000364 wird übergangen) |
  | 0x080086DA–0x080086E7 | 14 B | nur von 0x080086A4 angesprungen, also mit tot |
  | 0x08002A3E–0x08002A4B | 14 B | kleine Warteschleife ohne Verweis (Startup-Rest) |
  Je Bereich geprüft: kein Sprung, kein Literal, keine PC-relative Ladung von außen. Lücken unter 12 B
  lohnen nicht.
- **Neue Summe:** 168 B frei am Ende + 88 + 24 + 18 + 14 + 14 = **≈ 326 B**, verteilt auf 6 Stücke.
  Code lässt sich über `bl` auf die Stücke verteilen (je Stück eine kleine Funktion).
- **Bedarf:** Lesebefehl zusammengelegt (~140 B), RAM schreiben (40–60), Track schreiben (25–30),
  Program Change (50–60) = **255–290 B**. Passt ohne Overlay; das Overlay bleibt Reserve.

### Track schreiben (Befehl 44): fertige rv0-Funktion nutzen

- rv0 hat die Funktion schon: **`track_set(track, index, wert)` bei 0x080094B4**. Sie vergleicht mit der
  RAM-Kopie `[0x20000D8C+index]`; nur wenn der Wert anders ist, schreibt sie RAM-Kopie **und** genau
  dieses eine Byte ins EEPROM (`(0x10+track)<<8 + index`, über 0x0800DCA8). Das ist derselbe Weg wie
  beim Track-Editieren am Gerät (Aufrufer 0x08005978, 0x080059BC, 0x0800E9A0).
- Aktueller Track: `ldrb [0x20001A44+6]` (so übergeben ihn alle rv0-Aufrufer).
- Index 0..249 = Takte (`Transpose<<4 | AB<<3 | Slot`), 0xFA = Länge−1 (rv0 begrenzt auf 1..250,
  0x08003C84), 0xFB = weiteres rv0-Byte (0x0800E92C, Bedeutung offen; nicht anfassen).
- Vorschlag: `44 i1 i0 v1 v0` (Index und Wert als Nibbles, weil Werte bis 0xCF > 0x7F sind) →
  `track_set([0x20001A44+6], i, v)`. Teilt sich die Nibble-Dekodierung mit 40/42, ~25–30 B.
- Nur der **aktuell gewählte** Track (die RAM-Kopie gehört zu ihm). Index > 0xFA ablehnen.
- Wirkung sofort: Der Sequencer liest die RAM-Kopie, ein geänderter Takt gilt beim nächsten Erreichen.
- Pro Byte ein EEPROM-Schreibzyklus (~5 ms) im SysEx-Handler. Der Editor schickt nur geänderte Takte
  und wartet zwischen den Nachrichten (oder prüft per Befehl 42). 16 Takte ≈ 0,1–0,2 s.
- Unverändert geschriebene Bytes kosten nichts (Vergleich zuerst) → kein EEPROM-Verschleiß.

### Option Phase 2: Code aus dem EEPROM nachladen (Overlay)

Idee: Im Flash liegt nur ein kleiner Lader. Die eigentlichen Befehle (Track schreiben, Transpose setzen
usw.) liegen im externen EEPROM und werden bei Bedarf ins RAM geladen und dort ausgeführt
(Cortex-M4, SRAM ist ausführbar).

- **Lader im Flash (~30–40 B):** Bei einem eigenen SysEx-Befehl `ee_read(ee_addr, buf, n)` (0x08003AE8),
  dann `blx buf|1`. Register wie am Hook (r7 = &msg[7], r5 = Quelle, sl = Header-Zeiger).
- **Wo im RAM:** 8 KB sind fast voll. rv0 belegt auch Bereiche oberhalb des Stacks
  (Struktur ab 0x20001A44, außerdem 0x20001F00 mit Magic 0x7D3A0001 bei 0x08005E90). Ein sicher freier,
  fester Bereich ist noch nicht gefunden.
  → Den Code in den **0x12C-Byte-Stackrahmen des Dispatchers** laden. Der liegt bei jedem SysEx-Aufruf
  ohnehin brach. Pro Overlay grob 100–150 B Code, der Rest bleibt für Puffer.
- **Code positionsunabhängig schreiben** (PC-relativ, Aufrufe der Firmware über absolute Adressen
  per `blx rX`), weil die Stackadresse nicht fest ist.
- **EEPROM-Bereich:** einen freien Bereich festlegen und vorher prüfen. Belegt sind 0x0000–0x17FF
  (Patterns, Tracks), 0x3000–0x31FF (Config) und 0x6000–0x63FF (rv0-Zusatzdaten pro Pattern); bei
  0x3FC0 liegt der Selbsttest. Das EEPROM hat 32 KB (rv0 schreibt oberhalb von 0x4000). Weitere
  rv0-Bereiche vor der Wahl noch suchen (alle ee_read/ee_write-Adressen in n0n).
  Hineinschreiben braucht einmal einen EEPROM-Schreibbefehl im Flash; der wird für Tracks ohnehin
  gebraucht. Er sollte auf erlaubte Bereiche begrenzt sein (Tracks und Overlay, nie Config).
- **Overlay mit Prüfsumme/Magic** ablegen. Der Lader springt nur, wenn sie stimmt; sonst verwirft er
  den Befehl.
- **Eigenschaften:**
  - Der Code läuft nur auf Anforderung, nie beim Start. Ein defektes Overlay lässt höchstens diesen
    Befehl abstürzen; nach Aus- und Einschalten ist alles normal.
  - Laden über I²C dauert einige ms: gut für SysEx-Befehle, ungeeignet für zeitkritische Sequencer-Arbeit.
  - Der knappe Flash-Platz ist damit kaum noch die Grenze.

### SWD-Adapter für den Rettungsweg

Jeder von OpenOCD unterstützte SWD-Adapter geht, ein Raspberry Pi ist nicht nötig:
- ST-Link-V2-Klon (`interface/stlink.cfg`, laut rv0 die einfachste Variante);
- Raspberry Pi Pico mit Debugprobe-Firmware oder andere CMSIS-DAP-Adapter (`interface/cmsis-dap.cfg`);
- J-Link (braucht die 3V3-Referenz).

In rv0s `td3.cfg` nur die Adapter-Zeile tauschen. STM32CubeProgrammer verweigert GD32-Chips in der Regel,
daher OpenOCD benutzen. Nur 3,3-V-Signale; den TD-3 über das eigene Netzteil versorgen.

### Program Change empfangen (Idee, nicht gebaut)

- **Stand n0n:** Program Change wird empfangen, aber verworfen. Der MIDI-Ereignis-Handler 0x080061F0
  verzweigt über eine tbb-Tabelle bei 0x080062A0 nach USB-MIDI-CIN−4:
  | CIN | Ziel |
  |---|---|
  | 8 Note Off | 0x080062B4 |
  | 9 Note On | 0x0800630C |
  | B CC | 0x08006380 |
  | E Pitch Bend | 0x080063DC |
  | A, **C (Program Change)**, D | 0x080062AE = Rücksprung, nichts passiert |
  Kanal-Filter davor: `[0x200012FC+0xC]` (Config-RAM, MIDI-Kanal).
- **Einhängen:** wie beim SysEx-Hook ein `bl` auf 0x0800628E (dort `ldr r3,[pc,#0x268]; subs r0,#4`),
  neuer Code führt die zwei Befehle nach und prüft CIN == 0xC.
- **Zuordnung:** Programm 0–63 → Gruppe = p>>4, A/B = (p>>3)&1, Slot = p&7 (gleiche Reihenfolge wie die
  EEPROM-Adressen). 64–127 ignorieren.
- **Umschalten:** Gruppe `0x200003F8`, A/B `0x20000BF4`, vorgemerkter Slot `0x20000BEC` setzen; bei
  laufendem Sequencer wechselt n0n am Pattern-Ende (Vergleich bei Schritt 0), sonst Reload über
  `0x20000404 = 0xFFFF`. Offen: ob ein reiner Gruppen-/A/B-Wechsel ohne Slot-Änderung neu lädt, und ob
  die LEDs mitziehen. Sauberer wäre, die Funktion der Pattern-Tasten aufzurufen (noch nicht gefunden).
- **An/Aus als Einstellung:** Flag in einem freien Byte der Config (RAM 0x200012FC, 0x24 Bytes, beim
  Start aus EEPROM 0x3000 geladen, gespeichert über 0x08007218). Gesetzt vom Editor per RAM-Schreiben +
  Config speichern. Ein Menüpunkt am Gerät wäre zu groß. Offen: welches Config-Byte wirklich frei ist.
- **Größe:** ~50–60 B. Passt nach der Platzsuche (≈ 326 B, siehe „Platz gewinnen“).
- **Program Change senden:** nicht geplant.

### SynthTribe-Mitschnitt (USBPcap, Gerät mit Original-Firmware 1.3.7)

SynthTribe schickt beim Verbinden nur zwei SysEx-Anfragen:

| Anfrage | Antwort | Bedeutung |
|---|---|---|
| `F0 00 20 32 00 01 0A 08 00 F7` | `… 0A 09 00 01 03 07 F7` | Firmware-Version (n0nx0xed: `1E 03 00`) |
| `F0 00 20 32 00 01 0A 75 F7` | `… 0A 76 00 01 0C 02 02 00 01 00 03 60 F7` | globale Einstellungen, 10 Bytes aus RAM (0x08009E94) |

Der 0x75-Handler ist in 1.3.7 und n0nx0xed byte-gleich. Unterschied zwischen beiden
Firmwares aus Sicht von SynthTribe ist damit nur die Versionsnummer (Konstante bei
0x0800A06D). Option für den Patch: dort `01 03 07` melden (0 Byte Code), dann zeigt
rv0s Web-App aber „Original“. Ob SynthTribe Patterns danach korrekt schreibt, ist
ungeprüft (rv0-Zusatzdaten ab EEPROM 0x6000).

### Globale Einstellungen: Lesen (0x75) und Setzen (je ein Befehl pro Wert)

Gilt für 1.3.7 und n0nx0xed gleich (Code unverändert). Jeder Setz-Befehl prüft den
Bereich, schreibt sofort 1 Byte ins EEPROM (bleibt nach Aus/Ein erhalten) und
antwortet über 0x0800A000 (r0=0 ok, r0=1 Fehler; Antwortformat noch nicht geprüft).
Format: `F0 00 20 32 00 01 0A <cmd> <daten> F7`.

| Byte in 0x76 | RAM | Setzen | Bereich | EEPROM | SynthTribe-Name (abgeglichen mit Screenshot) | Wert im Mitschnitt |
|---|---|---|---|---|---|---|
| 0 | 0x200004BC | `0E 01 v0 v1` (setzt 0 und 1) | 0–15 | 0x3082 | MIDI OUT Channel (0 = Kanal 1) | 00 → 1 |
| 1 | 0x200004A8 | (mit 0E) | 0–16 | 0x3081 | MIDI IN Channel (16 = omni?) | 01 → 2 |
| 2 | 0x200004C0 | `0F v` | 0–24 | 0x3083 | MIDI In Transpose −12…+12 | 0C → 0 |
| 3 | 0x200004C1 | `11 v` | 0–12 | 0x3084 | Pitch Bend (Halbtöne) | 02 → 2 |
| 4 | 0x200004C4 | `12 v` | 0–2 | 0x3085 | Key Priority: Low / High / Last | 02 → Last |
| 5 | 0x200004D4 | `14 v` | 0–2 | 0x3087 | Multiple Trigger + Mode: 0 = Off, 1 = On/Slide, 2 = On/Legato (Mitschnitt 3) | 00 → Off |
| 6 | 0x20001420+0x47 | `19 v` | 0–1 | 0x3088 | Polarity: Fall / Rise | 01 → Rise |
| 7 | 0x20001420+0x45 | `1A v` | 0–3 | 0x308A | Rate: 1 PPS / 2 PPQ / 24 PPQ / 48 PPQ | 00 → 1 PPS |
| 8 | 0x20001420+0x44 | `1B v` | 0–3 | 0x308B | Clock Source: Internal / MIDI DIN / MIDI USB / TRIG | 03 → TRIG |
| 9 | 0x200004E8 | `1C v` | 0–127 (keine Prüfung) | 0x3089 | Accent Velocity threshold | 60 → 96 |

Alle Werte passen eindeutig zum SynthTribe-Screenshot. Offen: Kodierung
von Byte 5 (Multiple Trigger/Mode), das Füllbyte `xx` bei 0x0E und das Format der
Bestätigung. „Restore Factory Settings“ ist vermutlich 0x7D (setzt Config zurück, nie
testweise senden).

### Poly Chain (zweiter SynthTribe-Mitschnitt, synthtribepoly.pcapng)

Bestätigung der TD-3 auf jeden Setz-Befehl: `F0 00 20 32 00 01 0A 01 00 F7` (00 = ok).

| Befehl | gesendet | Antwort | Bedeutung (aus Ablauf + Screenshots) |
|---|---|---|---|
| `03 21` | Enable, Schritt 1 | ok | Poly Chain einrichten/vorbereiten? |
| `79 00` | | ok | Position dieses Geräts in der Kette? (0 = erstes) |
| `03 20` | | ok | Poly Chain an |
| `7A 02` | | ok | Total Device = 2 |
| `7C 03 01 02` | | ok | Voice Mode (03 = Mono?), Stimme 1, Priority 02 = Last |
| `02` | Abfrage | `03 20` | aktueller Modus: 20 = Poly Chain an |
| `7E` | Abfrage | `7E 00 02 03 01 02` | Poly-Einstellungen: Geräte 2, Mode 03, Stimme 1, Priority Last |
| `03 00` | Disable | ok | Poly Chain aus (Normalbetrieb) |
| `02` | Abfrage | `03 00` | Modus 00 = aus |

Ungeklärt: Unterschied 03 21 / 03 20, Bedeutung von 79, Kodierung der Voice-Mode-Werte
(Poly/Mono/…). Klärt ein Mitschnitt, in dem nur Voice Mode umgestellt wird.
`7D` (zwischen 7C und 7E) ist Restore Factory Settings: nie testweise senden.

Dritter Mitschnitt (synthtribemulti.pcapng) bestätigt: SynthTribe sendet Setz-Befehle als
`<cmd> <wert> 00`, z. B. `F0 00 20 32 00 01 0A 14 01 00 F7` (Multiple Trigger) und
`0A 11 03 00` (Pitch Bend 3). Korrektur: Pitch Bend wird mit `11` gesetzt, nicht `10`
(Tabelle beim Lesen um eins verrutscht; `10` ist unbelegt). Antwort jeweils `0A 01 00 F7`.

Vierter Mitschnitt (MIDI-Kanäle): `F0 00 20 32 00 01 0A 0E 01 <OUT> <IN> F7`, Kanal
0-basiert (00 = Kanal 1), das erste Byte ist immer 01, kein angehängtes 00. Beispiel
`0E 01 00 02` → 0x76 liefert `00 02` (OUT 1, IN 3). SynthTribe liest nach jeder Änderung
mit 0x75 zurück.

Poly-Chain-Code (Handler 0x7A bei 0x0800A420, 0x7C bei 0x0800A4AC):
- `7A n` und `7C …` werden nur im Zustand 1 angenommen. `03 21` versetzt die TD-3 also
  in den Einrichtmodus, danach folgen 79/7A/7C, `03 20` schaltet ein.
- `7A n`: Total Device, 1–15 (0 oder ≥16 → Standardwert).
- `7C m …`: Voice Mode m = 1, 2, 3 oder 4 (anderes → 0). SynthTribe kennt Mono, Poly,
  Unisono. Aus Mitschnitt sicher: 3 = Mono. Nur Modus 3 liest zwei weitere Bytes:
  Stimmenzahl/Nummer (begrenzt auf Total Device) und Priority 0–2 (>2 → 0).
  Bestätigt (Mitschnitt poly.2, zweite Fassung): Poly = 1, Mono = 3, Unisono = 4.
  2 wird von SynthTribe nicht benutzt. SynthTribe sendet immer 3 Bytes: `7C 01 00 00`,
  `7C 03 <nr> <prio>`, `7C 04 00 00`.
- SynthTribe: Total Device mindestens 2. Das Mono-Zusatzfeld bietet 1 … Total Device an.
  Gesendet wurde einmal `01`, einmal `00` (Mitschnitte poly und poly.2); ob der Wert
  0- oder 1-basiert ist, ist offen. Die Firmware begrenzt ihn nur nach oben auf Total Device.
- SynthTribe sendet den Voice Mode nur bei Enable, nicht beim Umschalten im Auswahlfeld.
- 0x7E-Antwort `00 <total> <mode> <wert> <prio>`: <wert> ist die interne Größe aus
  Offset 0x10 (Poly → 01, Unisono → 02, Mono → gesendete Nummer), nicht nur die Mono-Nummer.
- Beim Unisono-Enable sendete SynthTribe `7A 01` (Total Device 1), bei Poly `7A 02`.

### CV-Kalibrierung (SynthTribe-Mitschnitt, Gerät auf 1.3.7)

| Befehl | Bedeutung |
|---|---|
| `03 10` | Kalibriermodus an (Handler 0x0800AB54: Sequencer stoppen, 5 Kalibrierwerte aus RAM 0x20000CE0 nach 0x20001478+0x10 kopieren, PWM-Wert nach TIMER1 CH0CV 0x40000034) |
| `0D c v a0 a1 a2 d` | Schritt (Handler 0x0800AB20, nur im Kalibriermodus): c = Kanal (00 = VCO, 01 = zweiter Kanal „LFO“, 40 beim Umschalten gesehen), v = Spannungspunkt 0–4 (1 V … 5 V; >4 → alles 0), a = Schrittweite 21 Bit in 7-Bit-Gruppen (Coarse 0x23 = 35, Fine 0x01), d = 01 Decrement, 02 Increment, 00 nur auswählen |
| `03 00` | Kalibriermodus aus (Exit) |

`0D` wird nicht bestätigt. Save und Default nicht mitgeschnitten (absichtlich).
Der Kalibrier-Code (03 10, 0D) ist in n0nx0xed unverändert; rv0s Änderungen betreffen
`50` Unterbefehl 06 (Werkstest) und `58` (bei Behringer: Chip-ID auslesen), nicht die Kalibrierung.

Kalibrier-Schritt im Detail (0x0800ABA8, in 1.3.7 und n0n gleich):
- Es gibt nur EINE Tabelle mit 5 PWM-Werten (Punkt 0–4 = 1–5 V) und einen Ausgang
  (TIMER1 CH0, 0x40000034). Kanal 00 (VCO) und 01 (LFO) werden NICHT unterschieden.
- Kanal 0x40 = Save: 5 Werte in die aktive Tabelle 0x20000CE0 und als 12 Byte
  (0x6A + 5 Halbworte) ins EEPROM 0x3100. Kanal 0x20 = Werte neu laden (Default/Verwerfen?).
- Richtung 01 = Wert + Schritt (max 0x419F), 02 = Wert − Schritt (≤ 35 → 0), 00 = nur ausgeben.
  SynthTribe „Increment“ schickt 02, d. h. kleinerer PWM-Wert = höhere Spannung (vermutlich).
- Nach jedem Schritt gibt die TD-3 den Wert des gesendeten Punkts aus.
- KORREKTUR: SynthTribe schickt den Punkt richtig. Mitschnitt mit 2 V/3 V zeigt `0D 00 01 …`
  und `0D 00 02 …`; im ersten Mitschnitt war offenbar 5 V gewählt (`04`).
- Im Mitschnitt kam einmal `0D 40 …` = Save (Werte waren unverändert).
- Nutzerbefund: Der Spannungspunkt, der beim Start angehakt ist, lässt sich verstellen;
  ein Wechsel des Kästchens nach Start kommt nicht an (SynthTribe-Fehler). Umweg: pro Punkt
  Exit → Punkt anhaken → Start → einstellen → Save. Start lädt die gespeicherte Tabelle,
  Save schreibt alle 5 Werte, früher gespeicherte Punkte bleiben also erhalten.

Kalibrierwerte und Notentabelle:
- EEPROM 0x3100 = Nutzer-Kalibrierung, 0x3180 = Werkswerte (Default `0D 20` lädt 0x3180 in
  den Arbeitsspeicher, gespeichert wird erst mit Save). Kennung 0x6A, Werte ≤ 0x419F.
- Ohne gültige Daten: Punkt i = (i+1)·0xBF4 → ca. 3060 PWM-Schritte pro Volt.
  Coarse (35) ≈ 11 mV pro Klick, Fine (1) ≈ 0,3 mV pro Klick.
- 0x080033E0 baut daraus 49 Notenwerte: pro Oktave 12 Schritte linear zwischen Punkt i und
  i+1, nur wenn Punkt i+1 > Punkt i (sonst ist die ganze Oktave flach).
- Richtung 01 erhöht den PWM-Wert (= höhere Spannung), 02 senkt ihn. SynthTribe „Increment“
  schickte 02 → senkt vermutlich die Spannung (am Gerät zu prüfen).
- Nach Start gibt die TD-3 Punkt 0 (1 V) aus, erst ein Klick schaltet auf den gewählten Punkt.
- Am Gerät bestätigt (Nutzer, 1.3.7): alle 5 Punkte über SynthTribe eingestellt und gespeichert,
  Stimmung danach korrekt. „Bewegt sich nicht“ lag an den kleinen Schritten (≈ 11 mV Coarse).

### Flash-Versuch über rv0s Flasher (flash.pcapng, misslungen, Gerät unbeschädigt)

- Normalbetrieb: USB VID 0x1397 PID 0x1226. Update-Modus: PID 0x1227 (neues USB-Gerät).
- Ablauf im Mitschnitt: Modus `02` → `03 00`, 64× Pattern lesen (`77 g p` → `78 …`, Backup),
  Version `08 00` → 1.3.7, dann `03 30` → Ack, TD-3 startet nach ~0,7 s als PID 0x1227 neu.
- Danach ging KEIN einziges Byte an das Update-Gerät (84 s lang). Der Browser hat das neue
  MIDI-Gerät nicht gefunden (Web-MIDI unter Windows sieht neu angesteckte Geräte oft erst nach
  Neuladen der Seite / Browser-Neustart). Nach Aus/Ein startete die TD-3 einmal erneut im
  Update-Modus, beim nächsten Mal normal mit 1.3.7, Patterns erhalten.
- 24.12.2026: Flash von n0nx0xed 30.3.0 erfolgreich. Funktionierender Ablauf: Flasher bricht nach
  `03 30` mit „did not come back in update mode“ ab → Chrome im Task-Manager ganz beenden,
  TD-3 aus/ein (bleibt im Update-Modus), Chrome neu, Ports wählen, Check TD-3, „No“, Flash,
  danach Patterns aus dem Flasher-Backup (.syx, 64 × 123 Byte) mit Restore zurück.

### Zufalls-Patterns (rv0) und Patch-Idee „nur aktives Pattern, Länge behalten“

- n0nx0x2-Pattern = 16 Byte ab EEPROM 0x6000 + Index·16, ein Byte pro Schritt
  (Decoder 0x080059D8): Low-Nibble 0–12 = Note, 0x0E = **Ende-Marke** (Länge = Index der ersten
  0x0E, sonst 16), 0x0D nur an Schritt 16 = Triolen-Flag, 0x0F/sonstige = Pause/kein Ton;
  Bit 7 → Accent, Bit 6 → Slide, Bits 4–5 vermutlich Oktave.
- Zufallsfunktion 0x08003B88 (start, anzahl): 16-Bit-Xorshift 0x08003060, einmal geseedet aus
  SysTick + RAM; pro Pattern 16 Zufallsbytes, Nibble > 12 → Flags weg, 0x0D → 0x0F außer
  Schritt 16; schreibt direkt ins EEPROM. Weil 0x0E zufällig vorkommt (1/16 je Schritt), entsteht
  eine **zufällige Länge**, und Schritt 16 kann zufällig Triolen einschalten.
- Aufrufer „alle 64“: 0x08003568 (`0, 0x40`), aufgerufen aus 0x0800DD10 (rv0-Init-Pfad) und
  0x0800DE94 (Bedingung: [0x20001A44+0x25C] ≤ 99 und zwei Zähler [r6+0xB28], [r6+0xB30] > 1,
  vermutlich Tastenhaltezeiten → die Start/Stop/Clear-Kombination; noch nicht sicher).
- Weiterer Aufrufer 0x0800FCFE: ab dem aktuellen Pattern [state+8] Stück (anderer Modus?).
- Patch-Idee (~50–60 B): bei 0x0800DE94 `bl 0x08003568` → `bl rand_current`. rand_current:
  idx = 0x0800E524() (aktuelles Pattern·16), alte 16 B lesen, L = Länge, T = Triolen-Flag;
  0x08003B88(idx, 1); zurücklesen; Schritte < L mit Nibble 0x0E → 0x0F, Schritt L = 0x0E,
  Schritt 16 = alter Triolen-Zustand; zurückschreiben; Pattern neu laden (0x20000404 = 0xFFFF).
- Klarstellung 0x0800DD10: kein normaler Startcode. rv0 ersetzt damit Behringers Funktion
  0x08006E98 „alle 64 Patterns neu erzeugen und speichern“ (Stock: Generatorfunktionen +
  Schreiben je Pattern). Aufrufer in beiden Firmwares: 0x0800AD12 beim Start NUR wenn der
  Einstellungsblock EEPROM 0x3080 keine Kennung 0xA5 hat (fabrikneu/gelöscht), und SysEx-Befehl
  `58` (0x0800A23A) → **`58` löscht/überschreibt alle Patterns, nie senden.**
- **Entscheidung Nutzer (24.12.2026):** Patch-Paket bekommt „Start+Clear würfelt nur das aktive
  Pattern, Länge und Triolen bleiben“ (~50–60 B). Kein „musikalischerer“ Generator.
- Platzsparende Variante (Vorschlag Nutzer): Behringers Generator 0x08006E98 ist in n0n schon weg
  (rv0 hat dort einen Sprung + eigene Funktion 0x08006E9C hineingeschrieben, die lebt). Stattdessen
  rv0s Würfel 0x08003B88–0x08003C70 (232 B) **an Ort und Stelle umschreiben**: vor dem Würfeln alte
  16 B lesen, L/Triolen merken, Nibble > 12 → 0x0F, Schritt L = 0x0E, Schritt 16 = alter
  Triolen-Zustand. Platz durch Straffen des Codes, notfalls LED-Blinken während des Würfelns
  (0x08003C4A–0x08003C68, ~32 B) weglassen. Für „nur aktives Pattern“ bei 0x0800DE94 einen
  ~12-B-Stub aufrufen: idx = 0x0800E524(), Anzahl 1, b.w 0x08003B88.
  Nebenwirkung: auch Init bei leerem EEPROM / `58` erzeugt dann 16-Schritt-Patterns (alte Daten
  0xFF → keine Ende-Marke). Netto ca. 12–20 B statt 50–60 B.
- Idee Nutzer: SysEx `58` umwidmen → „aktives Pattern würfeln“. Umsetzung: bei 0x0800A23A
  `bl 0x08006E98` → `bl rand_current_stub` (gleicher Stub wie Start+Clear, 0 B extra, nur die
  4 Byte des Aufrufs). `58` antwortet nicht (danach b 0x0800A9B0, kein Ack). Init bei leerem
  EEPROM (0x0800AD12) ruft weiter 0x08006E98 → alle 64, wie nötig.
  Editor: `58` NUR senden, wenn die gepatchte Firmware erkannt ist; auf Stock/n0n bleibt es gesperrt.

## 7. Build „plus“ (24.12.2026, gebaut, am Gerät noch nicht getestet)

Quelle `patch/n0nplus.s`, Bauen mit `patch/build.py` (keystone + capstone):
`python firmware/patch/build.py I:/Downloads/td-3-n0nx0xed_30.3.0.syx firmware/out/td-3-n0nx0xed_30.3.0-plus.syx`
Ausgabe (nicht im Repo): `firmware/out/td-3-n0nx0xed_30.3.0-plus.syx`, Image 55 284 Bytes,
Summe 0x5606EC, sha256 `496249e1a574…`, Re-Encode byte-genau. Version bleibt 30.3.0.

| Was | Wo | Größe |
|---|---|---|
| SysEx-Hook + 40/42 Lesen + 44 Track schreiben | 0x0800FF58 (Image-Ende, angehängt) | 156 / 168 B |
| Ende der Lesebefehle (Nibbles, USB-Senden) | 0x080035FC (toter Stock-Block) | 60 / 88 B |
| rand_fill neu (Länge + Triolen bleiben) + rnd_cur | 0x08003B88 (rv0s rand_fill, gleicher Einstieg) | 220 / 248 B |
| Hook `bl 0x0800FF58` | 0x0800A1EC (statt `ldr.w r8,[pc,#0x364]`) | 4 B |
| Start+Clear → `bl rnd_cur` | 0x0800DE94 (statt `bl 0x08003568`) | 4 B |
| SysEx `58` → `bl rnd_cur` | 0x0800A23A (statt `bl 0x08006E98`) | 4 B |

Befehle: `40 lo hi n` → `41 lo hi n' …` (RAM), `42 lo hi n` → `43 …` (EEPROM 0..0x3FFF), n ≤ 32;
`44 i1 i0 v1 v0` → track_set(aktueller Track, i, v), i ≤ 0xFA, bei i = 0xFA v ≤ 0xF9, keine Antwort;
`58` würfelt das aktive Pattern (keine Antwort). Init bei leerem EEPROM würfelt weiter alle 64
(jetzt immer 16 Schritte). Build prüft vorher sha256 der Eingabe, die 4-Byte-Stellen und die
Hashes der überschriebenen Bereiche; Diff zum Original nur in den genannten Bereichen.

**Nicht enthalten (Stufe 2, nach Live-Prüfung mit 40):** RAM schreiben, Program Change. Grund:
Welche RAM-Variablen n0n für die Pattern-Auswahl wirklich nutzt (Stock-Variablen oder rv0s Kopien
in 0x20001A44+7/+0x0A/+0x18), ist ungeprüft; das zeigt der Lesebefehl am Gerät.

Flashen (macht der Nutzer): Pattern-Backup (.syx) vorhanden; rv0s Seite →
„Use a firmware file from your computer instead“ → die -plus.syx → „Unknown TD-3 firmware …
checksum OK“ → Flash (Ablauf wie in Abschnitt Flash-Versuch: ggf. Chrome neu, Check TD-3, „No“),
danach Patterns per Restore. Zurück: dieselbe Seite mit rv0s 30.3.0 (eingebaut) oder 1.3.7.
- 24.12.2026: plus am Gerät geflasht, läuft; Randomize (aktives Pattern) funktioniert.
- Idee für später (Nutzer, zurückgestellt): Zufalls-Generator in der App mit wählbarer Tonleiter und
  Reglern für Wahrscheinlichkeit von Slide, Accent, Tonumfang usw. (braucht keine Firmware).
- Stufe 2 Vorbereitung: RAM-Inspektor in web/v2 (40-Lesen von 0x200003C8–0x2000044F, 0x20000BE4–BFF,
  0x20001A44–AA3) → Nutzer macht Snapshots beim Pattern-/Gruppen-/A/B-Wechsel (gestoppt und laufend).

### RAM-Messung am Gerät (plus, 24.12.2026, Dumps in firmware/ramdumps/01–07)

| Bedeutung | Behringer-Variable | rv0-Kopien (0x20001A44 + …) |
|---|---|---|
| Gruppe am Schalter (nur vorgewählt) | 0x20000400 | – |
| aktive Gruppe (beim Laden gesetzt) | 0x200003F8 | +0x18, +0x56 |
| A/B | 0x20000BF4 | +0x0A, +0x0D |
| Slot | 0x20000BE8, BEC, BF0, BFC | +0x07, +0x19, +0x4D, +0x5B, +0x5C |
| geladenes Pattern (idx·64) | 0x20000404 (u16) | – |
| gewählter Transpose | 0x200003CC | +0x0F, +0x54 |
| wirksamer Transpose (beim Spielen) | 0x20000444 | – |
| läuft | 0x20000428 | – |
| Schritt | 0x20000420 | +0x1B (Schritt?), +0x11 |
| Schalterstellung (roh) | 0x200003FC, 0x200003E0, 0x200003EE | – |
| LED-Muster? | – | 0x20001A7C, 0x20001A80 |

n0n: Gruppenschalter wählt nur vor, geladen wird erst mit der Pattern-Taste (neu in n0n).
Transpose bleibt nach dem Loslassen gesetzt (0x3CC = 3 in Dump 06 und 07).
Folgerung für Stufe 2: Kein rohes RAM-Schreiben, sondern Pattern-Wahl über dieselbe Funktion wie
die Pattern-Taste (setzt alle Kopien selbst) und Transpose über die Funktion der Transpose-Taste.

## 8. Build „plus“ Stufe 2: Live-Editieren (24.12.2026, gebaut, am Gerät noch nicht getestet)

Ausgabe `firmware/out/td-3-n0nx0xed_30.3.0-plus.syx`, Image 55 292 B, Summe 0x560CCF,
sha256 `ed10fef334b6…`, Re-Encode byte-genau. Version weiter 30.3.0.

**Kernidee:** Der Stock-Befehl `78` (Pattern schreiben) kopiert die Daten schon heute sofort in den
Abspielpuffer 0x20000D54, aber nur bei gestopptem Sequencer (0x0800A8C2…). Bei laufendem setzte er nur
0x20000404 = 0xFFFF (Neuladen am Pattern-Anfang). Jetzt kopiert er in beiden Fällen sofort; das
0xFFFF-Setzen bleibt (Pattern-Anfang lädt wie bisher aus dem EEPROM, auch rv0s Zusatzdaten).
Danach wird der Notenindex 0x2000042C neu gezählt. **Der Editor braucht dafür keinen neuen Befehl:**
jedes normale Speichern des gerade geladenen Patterns ist sofort hörbar.

Abspielweg (0x08008004, je Schritt s = [0x20000420]): Bit s in +0x36 (Pause) → Gate aus;
sonst Bit s in +0x34 (Note) → Tonhöhe/Accent/Slide aus Puffer +1/+0x11/+0x21 [Index 0x2000042C],
Index + 1; sonst (Tie) nichts. Note = (Tonhöhe & 0x7F) + [0x20000444]. Also Index vor Schritt s
= popcount((+0x34 & ~+0x36) & ((1 << s) − 1)) – genau das rechnet RC aus, mit gesperrten IRQs
(cpsid/cpsie), damit kein Schritt-Interrupt dazwischenfunkt.

| Teil | Ort | Größe |
|---|---|---|
| LV: Kopierschleife + Sprung nach RC | 0x0800A8D4 (im 0x78-Handler, statt „laufend → später“ + Kopierschleife) | 20 / 20 B |
| RC: Index neu zählen | 0x08003C50 (Ende von rv0s rand_fill-Bereich) | 44 / 48 B |
| RF: rand_fill (Seed jetzt nur aus SysTick) | 0x08003B88 | 188 / 200 B |
| `48 t` Teil A | 0x080075BC (toter Zweig) | 24 / 24 B |
| `48 t` Teil B | 0x080086A2 (toter LED-Zweig) | 18 / 18 B |
| Hook (+ Verteiler für 48) | 0x0800FF58 | 164 / 168 B |

`48 t` (keine Antwort): Transpose sofort, t = 0..12 (> 12 zählt als 0). Setzt 0x200003CC (gewählt),
0x20000444 (wirksam, sofort hörbar), rv0s 0x20001A44+0x0F (Quelle, wird im Stopp nach 0x3CC kopiert)
und +0x54 (LED-Anzeige, Track-Aufnahme).

Keystone-Falle: bedingtes `b.w` auf absolute Adressen wird falsch codiert (Ziel 0x0801751E statt
0x080075BC). build.py prüft jetzt alle Sprungziele der Patch-Bereiche (müssen im Image liegen).

Offen am Gerät: (1) Note im laufenden Pattern ändern → sofort hörbar? (2) Pause↔Note vor dem
aktuellen Schritt → Tonhöhen danach richtig? (mit `40` 0x20000420/0x2000042C mitlesen: Index muss
der Zahl der Noten vor dem Schritt entsprechen) (3) `48` hörbar sofort, bleibt nach Stopp/Start.
- 24.12.2026 am Gerät bestätigt (Nutzer): Stufe 2 läuft. Transpose `48` geht, Live-Editieren geht
  (Editor schreibt per 78 in den laufenden Slot, Änderung sofort hörbar). Wichtig: Der Flasher
  verliert nach Neuladen der Seite die Dateiauswahl und flasht dann rv0s eingebaute 30.3.0 –
  vor dem Flash muss „Unknown TD-3 firmware (sha256 …)“ dastehen.

### Pattern-Kette (verlinkte Patterns), aus dem Code (Stock, von n0n unverändert)

Aktiv (Basis 0x20000BE4): 0xBE8 aktueller Slot, 0xBEC erster, 0xBF0 letzter (je 0–7, u32),
0xBF4 A/B (u8, gilt für die ganze Kette), Gruppe 0x3F8. Vorgemerkt (Basis 0x20000BF8): 0xBF8 Flag,
0xBFC aktueller, 0xC00 erster, 0xC04 letzter, 0xC08 A/B. Pattern-Ende (0x0800814A → 0x080077D0):
aktueller < letzter → +1; sonst vorgemerkt? → Block übernehmen, Flag löschen; sonst aktueller = erster.
n0n: Kettenlänge = letzter + 1 − erster (0x0800E012). Am Gerät mit echter Kette noch zu prüfen.
Korrektur zu §4: 0x20000BEC ist der Kettenanfang, nicht „nächster Slot“.
- Kettenlänge max. 4 in n0n: 0x080096C0 klemmt rv0-Zustand +8 (Anzahl) auf 1..4. Grund: rv0 lädt die
  16-B-Zusatzdaten aller Kettenpatterns beim Wählen in den Puffer 0x20001B88 (= Zustand+0x144, 4×16 B,
  0x08002DA4); Zugriff ((aktueller−erster) & 3)·16 (0x08004500). Auf 8: 64 B freies RAM nötig (keins
  bekannt), Puffer verlegen, 17 Literal- + ≥5 „+0x144“-Zugriffe und alle `& 3` ändern → nicht empfohlen.
- Puffer 0x20001B88 (rv0-Zusatzdaten der Kette): gefüllt beim Wählen (0x08002DA4), am Gerät bearbeitet
  (z. B. 0x08004DD4 setzt Bit 6 = Slide), Blockkopien über 0x08005398 (aus 0x0800EBC2/0x0800FDB0/
  0x0800FE16), gespeichert über 0x08009100 nach EEPROM 0x6000. Der Stock-Befehl 78 (0x08003A24) schreibt
  nur das 56-B-Behringer-Format und 0x20000D54, nicht die 16 B → App-Live-Edit und rv0-Gerät-Edit können
  auseinanderlaufen (Länge/Triolen). Welche Länge beim Abspielen gilt (+0x32 im Stock-Puffer oder 0xE im
  16-B-Block), ist noch zu prüfen.

### RAM-Aufteilung (Startcode 0x08002AAC, __user_setup_stackheap 0x08002B76)

| Bereich | Inhalt |
|---|---|
| 0x20000000–0x2000157F | Stock-Variablen (.data/.bss), darin rand()-Zustand 0x2000149C–0x2000157F |
| 0x20001580–0x200015DF | __user_libspace (96 B, C-Bibliothek) |
| 0x200015E0–0x2000161F | **Heap 64 B – ungenutzt**: Die Init-Kette (0x08002A10) ruft nach dem Setup nur srand(1) (0x08002AFA) und main; kein _init_alloc, keine weiteren Verweise auf den Bereich |
| 0x20001620–0x20001A1F | Stack 1 KB (Tiefe unbekannt → Messung mit „Stack dump“ in web/v2: zwei Dumps vergleichen, niedrigste geänderte Adresse) |
| 0x20001A44–0x20001FFF | rv0-Zustand (Kettenpuffer 0x20001B88 = +0x144, 64 B) |

Ketten auf 8: braucht 128 B am Stück (Heap 64 + untere 64 B Stack, nur wenn der Stack nie unter
0x20001660 reicht) oder zwei Hälften (1–4 alt, 5–8 im Heap, ~40 B Flash für die Umrechnung).
- Transpose-Skala (Track-Nibble, Taste, 48 t): 0 = ±0, 1..12 = +1..+12 Halbtöne (nur aufwärts), >12 → 0.
  Track-Takt 0x080094E4 → state+0xF → 0x08004F22 → +0x54 / 0x3CC → 0x080064C4 → 0x444 → Notenausgabe.
  Nach dem Einschalten 0 (Dump 01). Aufnahme 0x0800E992 schreibt den eingestellten Transpose ins Nibble.
- **Stack gemessen (25.12.2026, firmware/ramdumps/stack-2026-12-25.txt):** tiefster benutzter Punkt
  0x200017B4 → max. ~620 B von 1024 genutzt, darunter 404 B unberührt (0x20001620–0x200017B3).
  Ein Puffer für 8 Patterns, 128 B am Stück in 0x200015E0–0x2000165F (Heap + untere 64 B Stack), lässt
  danach noch ~340 B Abstand. Der Stack-Weg ist damit machbar.

### Plan „Ketten auf 8“ – Ergebnis: braucht ~450 B RAM, nicht 64

Die Grenze 4 hängt nicht an einem Puffer, sondern an mehreren gleich großen Arrays (alle Größe = 4 Patterns):
| Adresse | Größe | Inhalt (aus dem Code) |
|---|---|---|
| state+0x44 (0x20001A88) | 4 B | Länge je Kettenpattern (Nibble+1), z. B. 0x080043F6, 0x08004D38, 0x08005032 |
| state+0x84 (0x20001AC8) | 64 B | ganze Kette als Schrittfolge, 4×16 Schritte (0x08005058, 0x080050A6) |
| state+0xC4 (0x20001B08) | 64 B | Schritt-Flags dazu (0x08005048) |
| state+0x104 (0x20001B48) | 64 B | weitere Schrittdaten (0x080050AA) |
| state+0x144 (0x20001B88) | 64 B | Arbeitskopie der 16-B-Daten je Pattern (Laden 0x08002DA4/0x080093E0, Index (aktueller−erster)&3: 0x08004504, 0x080054D8, 0x08005504, 0x08009400) |
| 0x20001BC9 | 64 B | Zwischenablage: Kopieren 0x0800FD3E, Einfügen 0x0800FDFE |
| 0x20001C09 | 64 B | Stand beim Laden zum Zurücknehmen: Schnappschuss 0x08006944, Zurück 0x0800EBAC |
| 0x20001DC5 | 64 B | Zwischenspeicher zum Tauschen zweier Ketten (0x0800FD9A) |
Daraus folgt rv0s Grenze „64 Schritte pro Kette“. Für 8 Patterns müsste jedes Array doppelt so groß werden:
7×64 + 4 = 452 B zusätzlich. Frei sind Heap 64 + Stack-Reserve 404 = 468 B → praktisch kein Stack-Abstand
mehr. Dazu kommen: alle Arrays verlegen (die meisten werden über state+Offset adressiert, also keine
einfachen Literal-Tausche), Klemme 0x080096C0, &3 → &7 an 4 Stellen, die Tastenauswertung 1–4/5–8
(nicht gefunden). **Nicht empfohlen.** Längere Folgen: Song-Modus der App oder Track.

### „8 nur zum Abspielen“ – Prüfung (25.12.2026, nur Code)

- Die Stock-Kette (0xBEC erster, 0xBF0 letzter, Fortschalten 0x080077D0) kann 8. Die Tasten setzt Stock;
  rv0 übernimmt erster/Anzahl in 0x0800E0D6 (r7 = 0xBEC, r6 = 0xBF0+1−0xBEC) und klemmt in 0x080096C0 auf
  4. Danach schreibt rv0 den letzten Slot zurück: erster+Anzahl−1 (0x08002E16; Pending 0x08004F0E,
  0x08005588). Eine Aufteilung 1–4/5–8 steht dort nicht im Code → 2–5 müsste schon gehen (am Gerät testen).
- Wer die Schritt-Arrays (state+0x84/0xC4/0x104) liest: 0x080042A4, 0x08004D10 (Slide setzen),
  0x08006E38 (Edit-Einstieg mit Schnappschuss 0x0800692C), 0x0800FA86 – alles Bearbeiten/Anzeige,
  erreichbar aus rv0s Modus-Code 0x0800F8xx–FCxx, auch während die TD-3 läuft (Live-Edit am Gerät).
  Aufbau 0x08004FFC mit Anzahl = state+8 (aus 0x08002DDA nur gestoppt, 0x08007B48, 0x0800E094, 0x0800FC40).
- LED-Anzeige der Kette 0x08004200 läuft schon über alle 8 Tasten.
- Machbarer Weg: state+8 bleibt ≤4 (alle rv0-Puffer sicher), die echte Anzahl (≤8) kommt in ein freies
  Byte (Heap 0x200015E0); 0x08002E16/0x08004F0E/0x08005588 rechnen den letzten Slot mit der echten
  Anzahl; beim Pattern-Wechsel (0x08004500, 0x080054D2/FE, 0x08008466) bei echter Anzahl >4 den
  16-B-Block des aktuellen Patterns aus EEPROM 0x6000+Index·16 in den Slot (akt−erster)&3 nachladen;
  Bearbeiten am Gerät sperren, solange die echte Anzahl >4 ist. Sonst schreibt Speichern (0x08009100)
  Daten von Pattern 5–8 auf die Plätze 1–4.
- Schätzung ~90–110 B Code; frei ~76 B → vorher 40/42 zusammenlegen (~20–30 B). Risiko mittel: eine
  übersehene Bearbeitungs- oder Speicherstelle kann Zusatzdaten falscher Patterns im EEPROM speichern.
- Am Gerät bestätigt (Nutzer, 25.12.2026): Kette 2–5 geht, 8er-Kette im Play-Modus nicht → keine feste
  Aufteilung 1–4/5–8, nur die Klemme auf 4 (0x080096C0), wie aus dem Code erwartet.

### Bauplan „8 zum Abspielen“ (Stand 25.12.2026, noch nicht gebaut)

- Erkenntnis: rv0 dekodiert beim Pattern-Wechsel die 16 B des Patterns in den Abspielpuffer
  (0x08005514: 0x080059D8(B88-Slot → 0x20000D54)). Die 16-B-Blöcke sind also die eigentliche Abspielquelle.
- Bausteine: cw (Klemme-Wrapper, merkt erster/Ende in RAM 0x200015F0, ~26 B), eff (Fortschalten
  0x0800814C: letzter = max(0xBF0, gemerktes Ende−1), nur wenn 0xBEC = gemerkter erster und 0xBF0−0xBEC = 3,
  ~38 B), cp (Zeiger auf die 16 B: B88-Slot für k = akt−(+7) < 4, sonst EEPROM → 0x200015E0, ~36 B), Stellen
  A 0x080054D0, B 0x080054FC, C 0x08004500, D 0x080093FC in place; Literale ~8 B. Zusammen ~110 B.
- Nutzerwunsch Write-Modus: Beim Umschalten auf Write die 4er-Fenster-Gruppe mit dem laufenden Pattern
  bearbeiten (+7 = max(erster, akt−3), B88 über 0x080093E0 neu laden), Wiedergabe bleibt 8 lang. ~30 B,
  Einstiegsstelle vermutlich 0x0800F8D2 (bl 0x08007B44 / 0x08006E38) – noch zu bestätigen.
- Nutzer-Bug: Clear+Start im Write-Modus würfelt (0x0800DE94, Zähler 0xB28/0xB30, Flag +0x24B), aber Start
  schaltet zusätzlich Stopp. Start-Handler noch zu finden; er soll bei gesetztem +0x24B nichts tun.
- Platz: frei ~76 B verstreut. Zusätzlich möglich: unbenutzte (Null-)Einträge der Vektortabelle,
  0x08002910–0x08002947 (56 B), 0x080028D4–E7 (20), 0x080028EC–FF (20). Risiko: Würde je ein solcher
  Interrupt aktiviert, stürzt das Gerät ab – das tut es mit Eintrag 0 aber heute schon.

## 9. Stufe 3 gebaut (25.12.2026): Ketten bis 8 beim Abspielen, Clear+Start ohne Start/Stopp

Datei `firmware/out/td-3-n0nx0xed_30.3.0-plus.syx` (= `-plus-stage3.syx`), Image 55292 B, Summe 0x564137,
Image-sha256 2bc84669f0c5. Neue/geänderte Bereiche (alle per Disassembly geprüft):
- CW 0x08003638 (im toten Block, D1 auf 60 B gekürzt): Wrapper der Klemme, merkt erster/Ende in 0x200015F0/F1.
  Aufrufer 0x0800E0D6/E3AC/E430 → CW.
- VEC 0x080028D4–0x0800294B: unbenutzte Vektor-Einträge; die 3 benutzten Einträge dazwischen bleiben
  (build.py prüft das). cp 0x080028D4 (16 B aus B88 oder EEPROM → 0x200015E0), eff 0x08002910.
- SE 0x0800814C: Stock-Fortschalten ruft eff (letzter = gemerktes Ende−1, wenn 0xBF0 = 0xBEC+3 und
  0xBEC = gemerkter erster).
- SA/SB 0x080054D0/0x080054FC, SC 0x08004500, SD 0x080093FC: B88-Slot → cp.
- SF 0x0800DF14: Tastenmaske +0x268 wird auch während des Würfel-Flags aktualisiert (kein Start-Ereignis
  mehr nach Clear+Start).
Bekannt: Bearbeiten am Gerät während einer 8er-Kette wirkt auf die ersten 4 Patterns der Kette; das
Write-Fenster „Gruppe des laufenden Patterns“ ist noch nicht drin (Einstieg/Speicherzeitpunkt unklar).
LEDs zeigen bei 8er-Ketten nur die ersten 4.

## 10. Eigenes Flash-Skript `firmware/flash.py` (25.12.2026)

Windows, keine Zusatzpakete (winmm über ctypes). Protokoll wie rv0s Flasher: 02 → 03 Modus (00 läuft,
31 Update), 03 30 → 01 (Neustart bzw. Start), danach jeder Block der Datei → 01 00 00.
- `python firmware\flash.py DATEI.syx`: prüft Datei (Größe, Prüfsumme, sha256), sichert alle 64 Patterns
  (77/78) in `TD-3_patterns_backup_….syx` im aktuellen Ordner, fragt nach, flasht. Bricht es ab: noch einmal
  starten, es macht im Update-Modus weiter.
- `--no-backup`, `--yes`, `--port NAME` (Standard „TD-3“), `--list`, `--selftest [DATEI]` (simulierte TD-3).
- Getestet: nur gegen die Simulation und `--list` (liest nur Portnamen). Echte MIDI-Übertragung über winmm
  noch nicht am Gerät geprüft – wenn es hakt, bleibt die TD-3 im Update-Modus, dann rv0s Flasher nehmen.

## 11. Stufe 3b: Ketten-Tasten bis 8 (25.12.2026)

Befund am Gerät mit Stufe 3: Kette > 4 wird verworfen, es bleibt ein einzelnes Pattern. Ursache: rv0s
Tastenauswertung 0x08005164 nimmt die Kette nur bei Tastenabstand ≤ 3 an (`cmp r3, #3` bei 0x080051EA,
neue Taste tiefer, und 0x08005304, neue Taste höher). Die Klemme 0x080096C0 sieht nie mehr als 4.
Die Länge geht von +0xE über 0x080098C4 direkt nach +8 (8 Leser, u. a. Undo-Kopie 0x08006934 und
Builder 0x08007B46, beide nur für 4 Pattern) – also darf dort nie mehr als 4 stehen.

Umsetzung:
- KA/KC: Grenze 3 → 7. KB/KD: `add.w r8, r8, #1` → `bl k1f`/`bl k1r`.
- K1 (0x08002A3E, tote Warteschleife) → K2 (0x080086DA, toter LED-Rest) → k3/k4 (freie Vektor-Slots):
  merkt erstes Pattern (0x200015F2) und letztes (0x200015F3), gibt rv0 die Anzahl min(Abstand+1, 4).
  Erstes Pattern: neue Taste tiefer → r7, sonst +0x5B (r2 ist nach `bl 0x08009570` zerstört).
- CW: Anzahl ≠ 4 → 0x200015F2 = 0xF0 (passt zu keinem Pattern, lange Kette vergessen).
- EFF liest jetzt 0x200015F2/3 (erstes, letztes) statt 0x15F0/1 (erstes, Ende).
- Datei `out/td-3-n0nx0xed_30.3.0-plus-stage3b.syx`, Image-sha256 53a0fa1ae287…, Prüfsumme 0x564A47.
  Per Disassembly geprüft (CW, VEC, K1, K2, beide Tastenstellen), nicht am Gerät.
- Rest unverändert: LEDs zeigen 4, Editieren wirkt auf die ersten 4. Randfall: 8er-Kette, dann eine
  4er-Kette mit gleichem ersten Pattern auf anderem Weg als die Tasten (z. B. SynthTribe) → spielt 8.

## 12. Stufe 3c: LEDs zeigen die ganze Kette (25.12.2026)

- Nutzer: Editieren in 8er-Ketten wird nicht gebraucht, nur Abspielen; die LEDs sollen alle zeigen.
- LED-Routine 0x08004200 leuchtet r6 = erstes … r1 = erstes + Anzahl (−1). Bei 0x0800420C
  (`add r1, r6; uxtb r1, r1`) → `bl led` (Region CW 0x08003638, 28 B): ist es rv0s 4er-Kette und passt
  das erste Pattern zu 0x200015F2, dann r1 = gemerktes Ende 0x200015F3.
- 0x200015F3 hält jetzt Ende = letztes + 1 (k3 `adds r3, #1`, EFF `subs r3, #1`).
- Dafür CW-Wrapper entfernt: die drei Klemmen-Aufrufe 0x0800E0D6/E3AC/E430 sind wieder original.
  Folge: der Randfall aus 3b (4er-Kette mit gleichem ersten Pattern auf anderem Weg als die Tasten
  nach einer 8er-Kette spielt 8) bleibt; über die Tasten wird die Kette immer neu gesetzt.
- Datei `out/td-3-n0nx0xed_30.3.0-plus-stage3c.syx`, Image-sha256 e55b97901d2a…, Prüfsumme 0x564891.
  Per Disassembly geprüft (led, EFF, k3, Aufrufstellen), nicht am Gerät.

## 13. Stufe 4: Program Change empfangen (25.12.2026)

- Nutzerentscheidung: die Erstbefüllung „alle 64 Patterns würfeln“ bei leerem EEPROM (Start 0x0800AD12,
  Kennung 0xA5 bei 0x3080 fehlt) wird nicht gebraucht → `bl 0x08006E98` durch `nop.w` ersetzt.
  Frei dadurch: rv0-Wrapper 0x0800DD10 (32 B) und Stub 0x08003568 (8 B). 0x08006E98 (4 B) ist jetzt
  ebenfalls unbenutzt. Leeres EEPROM hieße jetzt: Patterns bleiben 0xFF (16 Pausen).
- MIDI-Ereignis-Handler 0x080061F0: bei 0x08006290 `subs r0,#4; add.w ip,sp,#8` → `bl pc1; nop`.
  Kanal ist vorher geprüft. Bei CIN 0xC bleibt r0 = 8, die tbb-Tabelle 0x080062A0 beendet den Handler
  wie vorher. r3 (0x200012FC) darf im PC-Fall überschrieben werden (nur noch für einen Ladebefehl).
- Program 0–63 → Gruppe p>>4 (+0x56), A/B (p>>3)&1 (+0x0D), Pattern p&7 (+0x19), Anzahl 1 (+0x0E):
  dieselben Felder wie ein Pattern-Tastendruck in rv0s Tastenroutine 0x08005164; rv0 übernimmt sie
  über 0x08004EC0 → 0x080098C4. 64–127 ignoriert. Kein An/Aus-Schalter (Platz).
- Code: pc1 0x0800DD10 → pc2 0x08003C6C (im zusammengelegten Bereich RF+RC, RC liegt jetzt bei
  0x08003C40, LV springt dorthin) → pc3 0x08003568.
- Keystone-Falle: nach `.align` werden absolute `b.w`-Ziele um die Füllbytes verschoben. `.align` nur
  nach dem letzten absoluten Sprung einer Region, sonst `nop` als Füllung.
- Datei `out/td-3-n0nx0xed_30.3.0-plus-stage4.syx`, Datei-sha256 3c4aa71c5648…, Prüfsumme 0x564B6C.
  Per Disassembly geprüft, nicht am Gerät. Offen: ob das Vormerken allein umschaltet (gestoppt/laufend),
  ob die LEDs mitziehen.

## 14. Stufe 4b: Program Change lädt bei gestoppter TD-3 sofort (25.12.2026)

- Test Stufe 4 (Nutzer): Program Change über DIN, gestoppt, Kanal 1 → kein Wechsel; Noten gehen.
  RAM danach: +0x0D = 0, +0x0E = 0, +0x19 = 0. Deutung: die Vormerkung wird nie angewendet, weil
  rv0 bei gestopptem Sequencer nach einem Tastendruck selbst `bl 0x08008440` aufruft (0x0800535C);
  ohne diesen Aufruf gleicht rv0 den Zustand wieder auf die Stock-Werte ab (Klemme 0x080096C0).
  DIN wird wie USB in 0x080061F0 verarbeitet (DIN-Parser 0x08009B00 → bl 0x080061F0).
- Gesperrt bleibt: bei laufendem Sequencer lässt 0x08006238 nur CIN 0xB (CC) durch – Program Change
  geht also nur im Stopp. Lockern bräuchte weitere Bytes.
- pc3 → pcl (END 0x0800FFE0): Anzahl = 1, und wenn [0x20000428] = 0: push {r0,r1,r3,lr};
  bl 0x08008440; pop (r0 = 8 und r3 für den Aufrufer erhalten).
- Platz dafür (Nutzer-OK): Prüfung i/v im Befehl 44 und die RAM-Ende-Begrenzung im Befehl 40 entfernt.
  Start + Anzahl muss jetzt unter 0x2000 bleiben, sonst HardFault (Web-App muss das begrenzen).
- Image jetzt 55 296 B = Maximum 0xD800. Datei `out/td-3-n0nx0xed_30.3.0-plus-stage4b.syx`,
  Datei-sha256 siehe unten, Prüfsumme 0x564DC4. Per Disassembly geprüft, nicht am Gerät.
- Am Gerät bestätigt (Nutzer, 26.12.2026): Stufe 4b, Program Change schaltet im Stopp sofort um. Läuft der Sequencer, passiert nichts: Die Sperre bei 0x08006238 lässt dann nur CIN 0xB (CC) durch.
- Idee für Stufe 4c (0 Byte): 0x0800623A `bne 0x080062AE` (38 D1) → `blo 0x080062AE` (38 D3). Im Lauf kommen dann CIN 0xB–0xE durch: CC wie bisher, Program Change (pc1 setzt das Pending, umgeschaltet wird am Pattern-Ende wie bei einer Taste), Channel Pressure (tbb → Epilog, ignoriert), Pitch Bend (Handler 0x080063DC, wirkt dann auch im Lauf). Noten (8/9) bleiben im Lauf gesperrt.

## 15. Stufe 4c: Program Change auch im Lauf

- Region RUN 0x0800623A (2 Byte): `bne` → `blo` (38 D1 → 38 D3). Gegenüber 4b ändert sich genau ein Byte im Image (0x0800623B).
- Im Lauf kommen dann CC, Program Change, Channel Pressure und Pitch Bend durch. Noten bleiben im Lauf gesperrt.
- Program Change im Lauf: pc1/pc2/PC3 setzen das Pending, pcl ruft 0x08008440 nicht auf (läuft). Umgeschaltet wird am Pattern-Ende über 0x080098C4, wie bei einem Tastendruck im Lauf.
- Datei: `out/td-3-n0nx0xed_30.3.0-plus-stage4c.syx`, Image 55296 Byte, Prüfsumme 0x564DC6, Image-sha256 3fcc390a039b. Am Gerät noch nicht getestet.
- 26.12.2026 am Gerät bestätigt (Nutzer): Stufe 4c läuft, Program Change schaltet jetzt auch im Lauf.
- Platz nach 4c: praktisch keiner. Reste: 0x08006E98 (4 B, `b.w` ohne Aufrufer seit BOOT), VEC-Lücke 4 B bei 0x080028E4, K1 2 B. 0x08003568 war im Original nur ein 8-Byte-Wrapper (rand_fill-Aufruf), da ist nichts mehr zu holen; 0x0800DD10 (0x30 B inkl. Literal) belegt PC1 komplett.

## 16. Ideen für später (Stand 26.12.2026, noch nichts gebaut)

Voraussetzung für alles: Platz. Plan: Poly Chain (7A/7C ab 0x0800A420 plus Notenverteilung) ausmessen und sauber stilllegen (immer „aus“), geschätzt einige hundert Byte.

1. **Random-Ablauf:** Beim Step-Weiterzählen zufälliger Step innerhalb der Pattern-Länge.
2. **Probability fürs ganze Pattern:** Pro Step würfeln, mit Wahrscheinlichkeit p wird der Step zur Pause. Offen: Slides, eigene Wahrscheinlichkeit für Akzente?
3. **Transpose per Note im Lauf (Nutzer, 26.12.):** Eingehende Note im Lauf nicht sperren, sondern als Transpose nehmen: Note mod 12 → 0…11 Halbtöne (C = keine Transposition, immer C bis C, egal welche Oktave). Setzt die gleiche Variable wie `48`. Dafür braucht der Lauf-Filter bei 0x08006238 einen Weg für CIN 9 (Note On), der nicht in Behringers Notenverarbeitung läuft.

Bedienung von 1 und 2 am billigsten über ein freies RAM-Byte, das die Web-App mit `44` schreibt (kein Tastencode, nach dem Ausschalten weg). Tastenkombinationen nur, wenn danach noch Platz ist.

## 17. Poly Chain ausgemessen (26.12.2026, nichts geändert)

- Poly-Zustand liegt in der globalen Config 0x200012FC (r8 im SysEx-Handler): +0 Zustand (0 aus, 1/2 Einrichtschritte, 3 nach 7C, 4 aktiv), +1 Voice Mode, +4 Total Device, +8, +0xC Stimme/Kanal, +0x10, +0x14 Priority, +0x18, +0x1C (≠0 → Noten an MIDI Out weiterreichen), +0x20, ab +0x24 Stimmentabelle (16 B je Eintrag).
- Diese Config wird an 26 Stellen gelesen, auch im normalen Notenweg: Note On/Off 0x080072A0 / 0x080073B8 (aufgerufen aus dem MIDI-Handler 0x080062E2 / 0x08006342), Stimmenvergabe 0x08003098, Weiterreichen 0x08007130 und 0x08009DD4. 0x08003570 (Notenstapel, Priority) läuft auch im Normalbetrieb. **Die Notenverteilung ist kein abtrennbarer Block**; Ausbauen hieße, den normalen Notenweg umzubauen. Lohnt nicht.
- **Sauber abtrennbar sind die SysEx-Einstellungsbefehle:**
  - 7A 0x0800A420–A447, 79 0x0800A448–A4AB, 7C 0x0800A4AC–A53D und A56C–A593 (dazwischen bei A53E–A56B ein Literal-Pool, den anderer Code mitbenutzt: **nicht überschreiben**).
  - 7B 0x0800A796 (Reset) und 7E 0x0800A7BA (Abfrage, ruft 0x08009F40) sind kurz und bleiben am besten.
  - Zusammen etwa **320 Byte** in zwei Stücken (286 + 40).
- Dafür müssen die Einsprünge (Sprungtabelle bei 0x0800A43A ff., Befehlsvergleich 0x0800A172 ff.) auf „ablehnen“ zeigen, und auch die Modusbefehle `03 20`/`03 21` sollten blockiert werden, sonst kann Poly mit alten Werten an gehen. Alles, was nur bei Config+0 ≠ 0 oder +0x1C ≠ 0 läuft, bleibt dann einfach ungenutzt (nicht überschreiben, nur nie erreicht).
- Folge: Die Poly-Chain-Seite in SynthTribe funktioniert nicht mehr (Befehle werden abgelehnt). Mit einer TD-3 egal.

### Idee: Schalter für Program Change (Nutzer, 26.12.)

Billigste Variante: pc1 (0x0800DD10) liest zuerst ein freies RAM-Byte, das die Web-App mit `44` setzt, und bricht bei 0 ab (etwa 6–8 Byte). Nach dem Ausschalten wäre es wieder an bzw. aus, je nach Startwert. Dauerhaft über EEPROM wäre deutlich teurer.
- 26.12.2026 (Nutzer): SynthTribe verbindet sich mit Stufe 4c problemlos und öffnet den Editor. Für 5a heißt das: Abfrage-/Einstellbefehle, die SynthTribe beim Verbinden schickt (02, 08, 75–78, 7E, 7B), unbedingt behalten.

## 18. Stufe 5a: Poly Chain stillgelegt (26.12.2026, gebaut, am Gerät noch nicht getestet)

- Korrektur zu §17: Die SysEx-Sprungtabelle bei 0x0800A258 (tbb, Befehl − 0x79) zeigt auf 79 → 0x0800A3B8 (Position in der Kette, reicht `79 n+1` weiter), 7A → 0x0800A420, **7B → 0x0800A448**, 7C → 0x0800A4AC, **7D → 0x0800A796** (Config-Reset), 7E → 0x0800A7BA (Abfrage). In §17 war 7B/7D vertauscht bzw. 79 falsch zugeordnet.
- Änderungen (8 Byte):
  - TBB 0x0800A25C: Tabelleneinträge für 79/7A/7B/7C → 0xA9 = 0x0800A3AE (gemeinsamer „ok“-Antwortweg). Die Befehle werden bestätigt, tun aber nichts.
  - P20 0x0800A28C, P21 0x0800A2A6: `beq` → `nop`. `03 20` und `03 21` laufen damit in die Fehlerantwort (0x0800A19C). `03 00` (Poly aus), `03 10`, `03 30` unverändert.
  - 7D und 7E bleiben.
- Freigewordener Code (noch nicht überschrieben, vor Wiederverwendung jede Adresse auf Sprungziele prüfen): 79 0x0800A3B8–A3EB, 7A 0x0800A420–A439 und A442–A447, 7B 0x0800A448–A4AB, 7C 0x0800A4AC–A53D und A56C–A58B. **Nicht anfassen:** Trampoline A3EC–A3F1 und A43A–A441, gemeinsamer Code A3F2–A41F, Literal-Pool A53E–A56B, Antwortweg A58C–A593.
- Annahme: Die gespeicherte Config hat Poly aus (Zustand 0). Wäre Poly beim Start schon an, ließe es sich nur noch über `03 00` ausschalten (bleibt erlaubt).
- Datei: `out/td-3-n0nx0xed_30.3.0-plus-stage5a.syx`, Image 55296 Byte, Prüfsumme 0x564C97, Image-sha256 70fc90498730. Gegenüber 4c genau 8 Byte anders.
- 26.12.2026 am Gerät bestätigt (Nutzer): Stufe 5a läuft, alles wie vorher.

## 19. Stufe 5b: Transpose per Note im Lauf + Program-Change-Schalter (26.12.2026, gebaut, am Gerät noch nicht getestet)

- **Einstellungs-Byte 0x200015F1** (liegt im Zero-Init-Bereich 0x200005CC–0x20001A1F der Scatter-Tabelle, also nach jedem Start 0; bisher unbenutzt). Die Web-App schreibt es mit `44`:
  - Bit 0 = Transpose per Note im Lauf an (Standard aus).
  - Bit 1 = Program Change ignorieren (Standard 0 = Program Change an).
  - Bits 2–7 frei (Random, Probability …).
- RUN2 0x08006238: Lauf-Sperre `cmp r0,#0xB` → `cmp r0,#8`. Im Lauf kommen CIN 8–E durch die Sperre zur Kanalprüfung; Noten fängt danach nh ab.
- PCH 0x08006290: `bl 0x0800A448` (nh) statt `bl 0x0800DD10`; nh springt für alles Übrige nach pc1.
- NH 0x0800A448 (126 von 246 B, im frei gewordenen 7B/7C-Code):
  - CIN 0xC: Bit 1 gesetzt → verwerfen, sonst pc1.
  - CIN 8/9 und (läuft [0x20000428] ≠ 0 oder [0x20000364] == 2): Note On mit Velocity > 0 und Bit 0 gesetzt → Transpose = Note mod 12, geschrieben wie `48` (0x3CC, 0x444 als Wort, state+0xF, state+0x54). Die Note wird in jedem Fall verworfen (wie bisher im Lauf).
  - Sonst pc1 (normaler Weg, r1/r3 unverändert).
  - Verwerfen = Rücksprung nach 0x080062AF (Handler-Epilog).
- Keystone kennt kein `udiv`: von Hand kodiert (`.hword 0xFBB1, 0xF0F3` = udiv r0, r1, r3).
- Datei: `out/td-3-n0nx0xed_30.3.0-plus-stage5b.syx`, Image 55296 Byte, Prüfsumme 0x564790, Image-sha256 28641d074c85.
- **Fehler in 5b:** Es gibt keinen RAM-Schreibbefehl; `44` ist Track-Schreiben (track_set ins EEPROM, i ≤ 0xFA), damit lässt sich 0x15F1 nicht erreichen. Gemerkt von der Web-App-Sitzung. 5b ist deshalb nicht bedienbar → Stufe 5c.

## 20. Stufe 5c: Befehl `4A v` für das Einstellungs-Byte (26.12.2026, gebaut, am Gerät noch nicht getestet)

- **`F0 00 20 32 00 01 0A 4A v F7`**: 0x200015F1 = v (0…0x7F, ganzes Byte; Bit 0 Transpose per Note, Bit 1 Program Change aus). Antwort wie bei `44`/`48` (Weg 0x0800A9B0). Lesen mit `40` (Adresse 0x15F1, 1 Byte).
- END-Hook 0x0800FF5C: `cmp #0x48; bne; b.w t48` (8 B) → `b.w 0x0800A4C6` + 2 × nop. ext bei 0x0800A4C6 (in NH): 48 → 0x080075BC, 4A → Byte schreiben, sonst zurück nach not48 0x0800FF64.
- NH jetzt 158 von 246 B. Rest 88 B (0x0800A4E6–A53D) für Random/Probability.
- Datei: `out/td-3-n0nx0xed_30.3.0-plus-stage5c.syx`, Image 55296 Byte, Prüfsumme 0x564BB4, Image-sha256 4e3267124cfd. Enthält alles aus 5b.
- 26.12.2026 am Gerät bestätigt (Nutzer): Stufe 5c mit den Live-input-Schaltern der Web-App (ef5e28a) läuft.

## 21. Idee Probability über Tasten (Nutzer, 26.12.2026) – Untersuchung läuft

- Wunsch: Im Write-Modus Triolen-Taste → Probability-Modus, dann wählen die 8 Pattern-Tasten die Stufe. Entscheidungen: Step fällt aus (Pause); Skala linear, Stufe k = k/8 Chance, dass ein Step spielt (8 = 100 %); eine Stufe für alles, im RAM (nach dem Einschalten 100 %).
- Speicher-Idee: 0x200015F0 (Zero-Init, frei) = 8 − k, also 0 = immer spielen; ein Step fällt aus, wenn (Zufall & 7) < Wert.
- Tasten (rv0, 0x0800DEC2 ff.): 24 Tasten, Zustand je Taste bei 0x20000B24 + 8·i (Zähler bei +4 = 0xB28 + 8·i, > 1 = gedrückt). Gedrückt-Maske nach Index in state+0x268 (0x20001CAC), Vorgänger in r6 → neu gedrückte Tasten. Index→Bit-Tabelle 0x0800FF14: 3 1 8 0 4 9 5 10 6 7 11 17 12 18 13 16 19 14 15 20 23 21 24 22. Index 0 und 1 = Clear und Start (Clear+Start-Erkennung 0x0800DE7A). Welcher Index Triolen und die Pattern-Tasten sind: noch offen (am Gerät 0x20001CAC lesen, während die Taste gedrückt ist).
- Code-Suche (26.12.2026): rv0s Tastenroutine 0x0800DE6A ff. baut aus den 24 Tastenzählern (0xB28 + 8·i, i < 24) zwei Masken: r8 = nach Index (→ state+0x268), sl = nach „Tastennummer“ über die Tabelle 0x0800FF14. Daraus 0x0800E5A4(mask): state+0x34 = gehalten, +0x30 = neu gedrückt, +0x40 = losgelassen (alle nach Tastennummer). Abfragen: 0x0800E4B8(n) = +0x30, 0x0800E4E0(n) = +0x34, 0x0800E4CC(n) = +0x40.
- Tastennummern: 0x14 = A, 0x15 = B (0x080051A2/B2). 0x080092C4 rechnet n − 9 → Tabelle 0x0800FEA2: wahrscheinlich sind 9…16 die 8 Pattern-Tasten (nicht bestätigt).
- **Tastennummer 2 kommt in der Tabelle nicht vor** → die Taste läuft nicht über rv0s Tastenroutine. Vermutlich ist das die Triolen-Taste; das passt zur Beobachtung am Gerät (Triolen taucht in 0x1CAC nie auf). Sie wird also nur in Behringers eigenem Code behandelt; wo, ist noch offen.
- Entscheidung Nutzer: Probability-Modus über eine Taste aus rv0s Maske (nicht Triolen). Tastenzuordnung soll ein Tasten-Monitor in der Web-App liefern (liest 0x1A78 = state+0x34 und 0x1CAC laufend).
- Stelle „Step auslösen“ noch nicht gefunden. Keine Treffer bisher: 0x080064C4 (MIDI-Start), 0x08006B3C (Transpose-LEDs), 0x08008294, 0x080082DC/0x08007620 (Tonhöhen-/Timer-Ausgabe, GPIOA Pin 3). Nächste Spur: Leser der Pause-Kennung (`cmp rX,#0xF` bei 0x080045B4, 0x08004622, 0x08005A30 ff.) und der Schrittzähler 0x20000420 (Schreiber 0x08008D9A ff., 0x08009216, 0x08009276).
- Tasten-Monitor am Gerät (Nutzer): **Triolen = Tastennummer 15 (state+0x34), Index 16 (state+0x268)**. Triolen läuft also doch durch rv0s Maske; die Vermutung „Nummer 2 = Triolen“ war falsch. (Passt nicht zu meiner Lesart der Tabelle 0x0800FF14, dort Index 16 → 19, Index 18 → 15. Tabelle neu prüfen.)
- Tasten-Monitor (Nutzer): Pattern 1 = Nr. 4 / Index 4, Pattern 2 = Nr. 5 / Index 6, Pattern 8 = Nr. 19 / Index 16. Passt zur Tabelle 0x0800FF14 (Index 16 → 19). Die Triolen-Angabe „Index 16“ war vermutlich ein stehengebliebener Wert; laut Tabelle gehört Nr. 15 zu Index 18.
- **Pattern-Tasten 1–8 = Tastennummern 4, 5, 6, 7, 17, 18, 16, 19**: Tabelle 0x0800FE9A (= 0x0800FE8C + 0xE), deckt sich mit den drei gemessenen. **Triolen = Nr. 15.**
- Weitere Spuren (keine Abspielstelle): 0x08007CA4 (Stock) springt nach rv0 0x0800DCB2 → rv0-Step-Routine 0x08004424 (Rückgabe ≠ 0 überspringt den Stock-Rest 0x08007CA8). 0x08004424 behandelt Aufnahme/Live-Record (ruft 0x08005B00 = Schritt ins Pattern schreiben, Puffer 0x20000D54 ff., Masken 0x20000D88/8A). 0x08007CE4 → rv0 0x0800DCC6 (bl 0x080053EC). Taktverteiler 0x08008D8E ff. ruft 0x08007CA4/0x08007CE4/0x08007D40 je Clock. Gate-/Noten-Ausgabe beim Abspielen bleibt zu finden (Kandidat: 0x08007D40, 0x08006170, Leser des Pattern-Puffers 0x20000D54).
- **Abspielstelle gefunden: 0x08008004** (Stock, aus 0x08007CE4 → rv0 0x0800DCC6 → 0x08008004 je Step). r4 = 0x20000418, r5 = 0x20000D54 (aktuelles Pattern), Step = [r4+8].
  - Pausen-Maske D54+0x36: Bit gesetzt → Gate aus (GPIOB BRR 0x48000428 = 0x20, PB5), Slide-Merker [r4+0x28] = 0.
  - Noten-Maske D54+0x34: Bit gesetzt → Note spielen ab 0x08008034: Notenzeiger [r4+0x14] (zählt nur gespielte Noten), Tonhöhe D55+i & 0x7F + Transpose [r4+0x2C] → 0x0800767C, Akzent D65+i (GPIOB Pin 3), Gate an (BSRR 0x48000418), Slide D75+i → [r4+0x28], dann [r4+0x14]++.
  - Sonst (Tie): nichts. Danach 0x0800809A: bl 0x08006170, Step weiter.
- Plan Probability: Hook bei 0x08008034 (`ldr r0,[r4,#0x14]; ldr r1,[r4,#0x2c]` → `bl ph`). ph würfelt (xorshift, Seed 0x200015F4); bei „aus“: Gate aus, Slide 0, Notenzeiger trotzdem +1 (sonst verrutschen die folgenden Tonhöhen), weiter bei 0x0800809A. Stufe in 0x200015F0 (Bits 0–2 = 8 − k, 0 = immer spielen; Bit 7 = Probability-Modus aktiv).
- Tasten-Hook: 0x0800E43E `bl 0x0800E5A4` → `bl km`. km: nur im Write-Modus (Modus-Byte 0x200003D4, Wert noch prüfen), neu gedrückt = r0 & ~[state+0x34]. Triolen (Nr. 15) schaltet den Modus um, Pattern-Taste k (Tabelle 0x0800FE9A) setzt Stufe k und beendet ihn. Verschluckte Tasten bleiben bis zum Loslassen ausgeblendet (Maske 0x200015F8), sonst sieht rv0 beim Loslassen-Ende einen neuen Druck.
- Platz: 79-Bereich 0x0800A3B8–A3EB frei (52 B, keine Sprünge hinein; tbb 0x0800A206 zielt nur auf ≥ A3EC), NH-Rest 0x0800A4E6–A53D (88 B), 7A 0x0800A420–A439 (26 B). Schätzung ph ~56 B, km ~80 B.
- Tasten-Monitor (Nutzer): **Step = Nr. 14 / Index 17** (passt zur Tabelle).
- **rv0s Mod-Seite = 0x08005614** (Seitenzustand state+0x10, 3 = Mod-Seite offen). Öffnen: Step (14) neu gedrückt, wenn +0x10 = 0 und +0x13 = 0 (0x0800578E ff.: +0x10 = 3, LEDs 0x080095E8(3), 0x08009824(9), +0x50/+0x70/+0x83 = 0). Auf der Seite: weiße Taste k (Tabelle 0x0800FE9A) gedrückt → 0x08009058(k) (Loop k+1 Steps) und LED 0x08007BAC(LED-Nr. aus 0x0800FEB6 = FE8C+0x2A, 3); losgelassen → 0x0800611C(k). Schwarze/andere Tasten: 0xC → +0xB Bit 1, 0xD → +0x50, 0xB → +0x57, 9 → +0x62 (gehalten), 0xA → +0x61 (gehalten), 0x16 gehalten → +0x60. Step losgelassen → Seite zu (0x08005740 ff.). Rückgabe r0 = (+0x10 == 3).
- rv0 nutzt Triolen (15) selbst: 0x0800FBD4 (neu gedrückt), 0x0800FA02 (gehalten) – vermutlich Triolen umschalten im Write-Modus. Eine Probability-Seite auf Triolen muss das unterdrücken.
- Nutzer zu den n0n-Mods: **A# = Latch** (Seite bleibt offen, ohne Step zu halten), **G# = Sustain** (Mods bleiben nach dem Loslassen). Passt zum Code: Taste 0xD schaltet +0x50 um, und +0x50 verhindert das Schließen beim Loslassen von Step (0x08005746) → **A# = Nr. 13, Latch = +0x50**. G# vermutlich Nr. 12 → +0xB Bit 1 = Sustain (nicht bestätigt).
- **LED-System (rv0):** zwei 32-Bit-Masken state+0x38 (A) und +0x3C (B), Bit = LED-Nummer 0–22. Ausgabe jeden Tick 0x08005E28 (aus 0x0800E128): nur A = an, A+B = gedimmt (1/3-Takt, Zähler +0x25C), nur B = blinkt (+0x11 Bit 1). Helfer: 0x08007BAC(n, Modus Bit0→A, Bit1→B), 0x08009824(n) an, 0x080095E8(n) aus, 0x08004E04(n) A+B, 0x08008498 alles aus.
  - LED-Nummern weiße Tasten 1–8 (Tabelle 0x0800FEB6): 22 20 18 17 15 13 11 10. Liste 0x0800FEC8 (12 LEDs): 8 22 20 18 17 15 13 11 10 9 6 5. 0x080098A4 löscht die 8 weißen LEDs.
  - Neuzeichnen ereignisgesteuert: Flag +0x4F. In 0x0800E5C4: wenn +0x4F und Seite +0x10 == 3 (Mod-Seite) → weiße LEDs aus, LED der aktiven Loop-Länge (+0x6D) an (Modus 3 wenn +0x60, sonst 1), LED 0x1F; sonst normale Anzeige ab 0x0800E6FA.
  - Tastenverteiler laufender Write-Modus: 0x0800E632 `cmp r7,#4` → 0x0800E636 `bl 0x08005614` (Mod-Seite, r0 = verbraucht) → sonst `bl 0x08005164` (normale Write-Tasten). **Bester Hook für die Probability-Seite: 0x0800E636** (eigene Seite zuerst, sonst weiter an 0x08005614). Zweiter Hook fürs Neuzeichnen bei 0x0800E5CA.
  - Offen: LED-Nummer der Triolen-Taste; ob rv0s Triolen-Umschaltung (0x0800FBD4) im Pfad 0x08005164 liegt (dann reicht „verbraucht“ zum Unterdrücken); ob das Lauflicht die weißen LEDs bei offener Seite überschreibt.
  - Schätzung gesamt ~175 B (Abspielen ~56, Tasten+LEDs ~100, Neuzeichnen ~20) gegen ~166 B frei → knapp, evtl. weiteren Platz freiräumen.
- Nutzer: Im laufenden Write-Modus gibt es vermutlich keine Triolen-Umschaltung, und die TD-3 hat kein Lauflicht auf den weißen Tasten → beide offenen Punkte entschärft. Bleiben: LED-Nummer der Triolen-Taste, Platz.
- **Triolen-LED = 8** (0x0800FA00: Taste 15 gehalten → LED 8; Step 14 → LED 9, A 0x14 → LED 6).
- **Mehr freier Platz:** seit Stufe 5a sind die Handler von 03 20 (0x0800A2C4–A2E5, 34 B) und 03 21 (0x0800A2EA–A323, 58 B; plus 0x0800A330–A33D, 14 B) tot – keine Referenz mehr (inref geprüft; die Sprungstummel A2E6/A2E8 und A324–A32F bleiben, Literal-Pool A53E ff. unberührt). Zusammen mit 79 (0x0800A3B8–A3EB, 52 B), NH-Rest (88 B) und 7A-Rest (26 B) jetzt ~270 B frei.
- Tastenverteiler 0x0800E636 läuft nur im Write-Modus bei laufendem Sequencer (Modus [state+2] = 4; 0x0800E64A setzt ihn beim Stoppen auf 1). Darum keine eigene Laufprüfung nötig.
- **Entwurf Stufe 6a (Probability), ausgemessen** in `firmware/patch/prob-draft.s` (noch nicht in n0nplus.s), 194 B:
  - PB 0x08008034 (4 B): `bl ph` statt `ldr r0,[r4,#0x14]; ldr r1,[r4,#0x2c]`.
  - PR 0x0800A2EA ph (56/58): Stufe v = [0x200015F0] & 7 (0 = immer spielen). Zufall: LCG x = x·0x05050505 + 1 in 0x200015F4, oberste 3 Bits r; r < v → Step fällt aus (Gate aus, Slide 0, Notenzeiger +1, weiter bei 0x0800809A). Ausfall-Chance v/8, Stufe k = 8 − v.
  - PKH 0x0800E636 (4 B): `bl pk` statt `bl 0x08005614`.
  - PK 0x0800A4E6 (64/88): Triolen neu gedrückt → Bit 7 von 0x15F0 umschalten; beim Schließen weiße LEDs aus, LED 8 aus, Neuzeichnen-Flag state+0x4F, verbraucht. Seite zu → weiter an rv0 0x08005614.
  - PL 0x0800A3B8 (36/52): weiße Taste k (Tabelle 0x0800FE9A) → 0x15F0 = 0x80 | (7 − k).
  - PD 0x0800A2C4 (30/34): weiße LEDs aus, LED der Stufe (0x0800FEB6) an, LED 8 an, r0 = 1 (verbraucht, rv0 sieht die Tasten nicht).
- Wunsch Nutzer: von der Probability-Seite mit **Step** direkt auf die n0n-Mod-Seite. Entwurf angepasst (PK 86/88, gesamt 216 B): Step bei offener Probability-Seite schließt sie und reicht denselben Tastendruck an rv0 0x08005614 weiter, rv0 öffnet seine Seite. Umgekehrt öffnet Triolen auf der n0n-Seite die Probability-Seite; rv0s Seite bleibt intern offen (Step-Loslassen sieht rv0 dann nicht), Step bringt zurück.

## 22. Stufe 6a: Probability-Seite (gebaut 26.12.2026)

- Regionen PB, PKH, PR, PK, PL, PD in `n0nplus.s` (Entwurf `prob-draft.s` aufgelöst), NH auf 158 B verkleinert (PK liegt im alten NH-Rest). REGION_SHA ergänzt.
- `out/td-3-n0nx0xed_30.3.0-plus-stage6a.syx`: Image 55296 B, Checksumme 0x564A3C, sha256 8a034ab77944. Gegenüber 5c nur geändert: 0x08008034 (4), 0x0800A2C4–A323, 0x0800A3B8–A3EB, 0x0800A4E6–A53D, 0x0800E636 (4); Sprungstummel A2E6/A2E8, A324–A32F, Trampoline A3EC ff. und Literal-Pool A53E ff. unverändert (verglichen). `flash.py --selftest` ok.
- Am Gerät zu prüfen: Triolen öffnet/schließt (LED 8), Stufen 1–8, Ausfälle hörbar, Tonhöhen verrutschen nicht, Step → n0n-Seite, Rückkehr der normalen Anzeige.
- 26.12.2026 am Gerät bestätigt (Nutzer): Stufe 6a läuft, Probability „funktioniert super“.

## 23. Suche nach totem Code (26.12.2026)

- Werkzeuge (Scratchpad): `dead2.py` (Funktionen mit `push` ohne Sprung-/bl-/Literal-Referenz), `deadcall.py` (Funktionen, deren Aufrufer alle in stillgelegtem Code liegen).
- **Sicher tot durch unsere Stilllegungen** (einzige Aufrufer in den toten 03-20/21-, 79-, 7A-Handlern, keine Literal-Referenz):
  - 0x08002E48–0x08002E6F (40 B inkl. Literal): „All Notes Off“ auf 16 Kanälen, nur von 03 21 aufgerufen.
  - 0x0800722C–0x08007237 (12 B inkl. Literal): Poly-Timeout setzen (0x20000514 = 0x14), nur von 03 20/21, 79, 7A.
- Kleine Reste: 0x0800A330–A33D (14 B), 7A 0x0800A420–A439 (26 B) und A442–A447 (6 B), Regionsreste PL 16, PD 4, PR 2, PK 2, SC 4, K1 2. Zusammen mit oben ≈ 128 B, verstreut.
- **Option 7E** (Poly-Status-Abfrage): Handler 0x0800A7BA → 0x08009F40–0x08009FA7 (104 B, einziger Aufrufer), antwortet mit Poly-Einstellungen aus 0x200012FC. Wird frei, wenn 7E stillgelegt wird – Risiko: SynthTribe könnte 7E beim Verbinden abfragen (unbekannt, nur am Gerät prüfbar).
- 7D (Einstellungen zurücksetzen): nur ~30 B Handler, 0x080071F0 wird auch von lebendem Code (0x0800A572) gerufen → lohnt nicht.
- **Nicht anfassen** (in Stock 1.3.7 ohne direkte Referenz, aber wohl indirekt über Tabellen im komprimierten RW-Init oder USB-Strukturen benutzt): 0x0800602C/6080/6098/60B4 und 0x0800C988/D040/D084/D0F0 (USB-Request-Handler), 0x08004A08 (184 B, liest 0x1FFFF800 – vermutlich USB-Seriennummer), 0x0800B09C (Flash-Steuerung), 0x08004B4A (memcpy-Variante, 22 B). 0x08006E98 ist nur rv0s 4-B-Stummel nach 0x0800DD10.
- Packen der eigenen Patches noch nicht ausgemessen (Schätzung 20–40 B, v. a. RF-Seeding, END, VEC).

## 24. Stufe 6b (gebaut 26.12.2026)

- PL (52/52): beim Öffnen der Probability-Seite wird rv0s Mod-Seite (state+0x10 == 3) geschlossen wie bei rv0 (+0x10 = 0, 0x08009706 löscht Step-, Triolen-, A-, LED 5 und die 13 Tastatur-LEDs über 0x0800E4F4/Tabelle 0x0800FEA9). Sonst gegenüber 6a unverändert (Vergleich: nur 0x0800A3B8–A3EA).
- `out/td-3-n0nx0xed_30.3.0-plus-stage6b.syx`: Checksumme 0x564B6C, sha256 e7d1e9bfb44d, Selbsttest ok.
- Nutzer: Mit Sustain eingerastete Loops laufen dabei vermutlich weiter (gewollt).

## 25. Idee Random Step (26.12.2026, Analyse)

- Wunsch Nutzer: zweite Funktion auf der Triolen-Seite, **A# = Probability, G# = Random Step**, weiße Tasten 1–8 = Wahrscheinlichkeit k/8, dass ein Step durch einen zufälligen Step des Patterns ersetzt wird; Anzeige über die LEDs von A#/G#.
- Tastatur-LEDs C..C (Tabelle 0x0800FEA9): 22 21 20 19 18 17 16 15 14 13 12 11 10 → **G# = LED 14, A# = LED 12**. Tastennummern C..C (0x0800FE8D): 4 9 5 10 6 7 11 17 12 18 13 16 19 → **G# = 12, A# = 13**.
- Keine rv0-Funktion gefunden, die Step und Notenzeiger zusammen umsetzt; der Loop arbeitet über die Liste state+0x7B (0x08009058).
- Plan: Hook am Anfang der Abspielroutine 0x0800800E (`ldrb r3,[r4,#8]; ldrh r2,[r5,#0x36]`, r1 = 1 muss erhalten bleiben). Ist Random Step aktiv: mit Chance k/8 j = Zufall · Länge (D54+0x32), sonst j = Position; r3 = j; Notenzeiger [r4+0x14] = Anzahl Noten-Bits (D54+0x34) unter j, bei aktiver Funktion für **jeden** Step neu berechnet (sonst stimmt er nach einem Zufallsstep nicht mehr). Position [r4+8] bleibt unverändert → taktfest, Ketten/Pattern-Wechsel bleiben im Takt.
- Speicher: 0x15F0 Bits 0–2 Probability, Bit 3 gewählte Funktion, Bits 4–6 Random Step, Bit 7 Seite offen.
- Schätzung: Abspiel-Hook ~70 B, Seite (A#/G# wählen, Stufe je Funktion, LEDs) ~40 B. Frei ~128 B verstreut (+104 B mit 7E-Stilllegung).
- **Entwurf Stufe 7a (Random Step), ausgemessen** in `firmware/patch/rstep-draft.s`, 244 B (davon 98 B im 7E-Bereich):
  - Braucht die Stilllegung von **7E**: T7E 0x0800A43A `b 0x0800A3AE` (7E antwortet nur noch „ok“), dadurch 0x08009F40–A7 (104 B) frei.
  - RSH 0x0800800E `bl rs`; RS rs: Stufe Random Step in Byte **0x200015F8** (0 = aus); bei aktiver Funktion pro Step mit Chance v/8 j = Zufall·Länge, r3 = j, Notenzeiger = Anzahl Noten-Bits unter j (jeder Step neu). Position bleibt → taktfest.
  - Seite: 0x15F0 Bit 3 = gewählte Funktion (A# 13 → Probability, G# 12 → Random Step); PL-Schleife → ps (im RS-Bereich) schreibt die Stufe ins gewählte Feld; PG (0x08002E48, toter All-Notes-Off-Code) wertet G#/A# aus; PD/PD2 (PD2 im toten 7A-Rest 0x0800A420) löschen über 0x08009706 alle Tastatur-LEDs und zeigen Stufe, LED 8 und LED 14 (G#) bzw. 12 (A#).
  - Beim Bauen zusätzlich: PK-Schließen ruft 0x08009706 statt 0x080098A4 (sonst bliebe die A#/G#-LED an).

## 26. Stufe 7a: Random Step (gebaut 26.12.2026)

- Entwurf `rstep-draft.s` in `n0nplus.s` übernommen (Regionen T7E, RSH, RS, PG, PD2; PL und PD ersetzt; PK-Schließen ruft 0x08009706). **7E antwortet nur noch „ok“** (Poly-Status-Abfrage aus).
- `out/td-3-n0nx0xed_30.3.0-plus-stage7a.syx`: Checksumme 0x564F82, sha256 6fac0a762e31. Gegenüber 6b geändert: 0x08002E48 (40), 0x0800800E (4), 0x08009F40 (104), PD, PL, PD2 + 0x0800A43A, 0x0800A522 (2). Selbsttest ok.
- Am Gerät zu prüfen: SynthTribe verbindet noch (7E); A#/G#-Auswahl und LEDs; Random Step Stufen; Tonhöhen bei Random Step stimmen; Probability weiterhin; 6b (n0n-Seite verschwindet beim Wechsel).
- Frei danach: RS 6, PR 2, PK 2, PL 2, PD 4, PG 4, PD2 2, 0x0800A330 (14), 0x0800722C (12), SC 4.

## 27. Stufe 7b: gepackt + Laufrichtung (F#) (gebaut 26.12.2026)

- **Gemeinsamer Zufallsgenerator rng** (in RF, 0x08003C1E): x = 5x + SysTick-VAL in 0x200015F4, Rückgabe x >> 16. Ersetzt Behringers PRNG samt Seeding in rf (−32 B) und die eigenen LCGs in ph und rs. rc bleibt bei 0x08003C40, pc2 bei 0x08003C6C (geprüft), rnd_cur jetzt 0x08003C10 (build setzt die bl-Ziele).
- **Fehler in 7a behoben (nie am Gerät):** rs zählte für den Notenzeiger alle Bits von D54+0x34; richtig ist 0x34 & ~0x36 wie in rc (Pause gewinnt).
- **Neue Speicheraufteilung:** 0x15F0 Bit 7 = Seite offen, Bits 0–1 = gewählte Funktion (0 Probability, 1 Random Step, 2 Richtung); Stufen je Byte 0x15F8 (Probability), 0x15F9 (Random Step), 0x15FA (Richtung), alle v = 8 − k, 0 = aus/Taste 8.
- **Laufrichtung (F#, Taste 11, LED 16):** Taste 1 vorwärts, 2 rückwärts (j = Länge − 1 − Position), 3 jeder Step zufällig; Tasten 4–8 = vorwärts (nach dem Einschalten leuchtet Taste 8). Taktfest, Notenzeiger wird bei Rückwärts/Zufall pro Step neu gezählt. Random Step wirkt zusätzlich.
- Seite: PG-Schleife über F#/G#/A# (Funktion = 13 − Taste), PD liest die Stufe aus 0x15F8 + Funktion, PD2 zeigt LED (Funktion + 6) · 2 = 12/14/16. ps jetzt in PSA (0x0800A330, Rest von 03 21) + PSB (0x0800722C, toter Poly-Timeout).
- `out/td-3-n0nx0xed_30.3.0-plus-stage7b.syx`: Checksumme 0x56556E, sha256 e0d0df17c3bd. Selbsttest ok. Frei danach: PR 8, RS 8, PG 8, PD 6, PSB 4, PL/PD2/PK je 2, SC 4.
- 26.12.2026 am Gerät bestätigt (Nutzer): Stufe 7b läuft, „das funktioniert alles“ (Probability, Random Step, Laufrichtung, Seitenwechsel).

## 28. Stufe 7c: Random-Step-Skala „Medium“ (gebaut 26.12.2026)

- Nutzer: Random Step unten feiner. Neue Skala (Taste → Anteil gewürfelter Steps): 1 = 100 %, 2 = 60 %, 3 = 40 %, 4 = 25 %, 5 = 15 %, 6 = 10 %, 7 = 5 %, 8 = aus. Probability bleibt linear.
- rs: Tabelle rstab (8 B, Schwelle T von 256, Index = Stufe v) am Ende von RS; gewürfelt, wenn Zufallsbits 8–15 ≤ T. Position aus Bits 0–7 (unabhängig von der Entscheidung). Richtung „zufällig“ setzt v = 7 (= 100 %). Rückwärts ohne Random Step zählt nur den Notenzeiger neu (cbz). Basis 0x15F4 kommt aus rng in r1 (movw/movt gespart).
- `out/td-3-n0nx0xed_30.3.0-plus-stage7c.syx`: Checksumme 0x565421, sha256 6df92b97e8d9. Gegenüber 7b nur 0x08009F4A–0x08009FA7 geändert. RS jetzt 104/104. Selbsttest ok.

## 29. Stufe 7d: Clear setzt die Extra-Seite zurück (gebaut 26.12.2026)

- Nutzer: Clear + Triolen soll Probability, Random Step und Richtung auf Standard setzen. Clear = Tastennummer 3 (Tasten-Monitor, Index 0).
- Umsetzung: Bei offener Seite prüft PD in jedem Tick „Clear gehalten“ (0x0800E4E0, zerstört nur r0/r3) und setzt dann das Wort 0x15F8–0x15FB auf 0. Dafür sind `bl 0x08009706` (LEDs löschen) und `movs r0,#3` ans Ende von PG gewandert. Clear halten + Triolen öffnet die Seite also gleich zurückgesetzt. Bei offener Seite bekommt rv0 Clear nicht zu sehen (PK gibt „verbraucht“ zurück).
- `out/td-3-n0nx0xed_30.3.0-plus-stage7d.syx`: Checksumme 0x5652C5, sha256 7a06f365bc88. Gegenüber 7c nur 0x08002E64–0x08002E6D und 0x0800A2C4–0x0800A2E5 geändert; Stummel A2E6/A2E8 intakt. Selbsttest ok. PD 34/34, PG 38/40.
- Am Gerät zu prüfen: Clear allein im laufenden Write-Modus (Seite zu) darf nichts löschen.

## 30. Patch-Datei für den Firmware-Tab (26.12.2026)

- `patch/mkpatch.py make RV0.syx PLUS.syx OUT.json`: Patch nur aus unseren Bytes (Stellen, die sich vom rv0-Image unterscheiden, plus angehängtes Ende; kein fremdes Byte in einem Lauf). `apply` ist die Referenz für den Browser.
- `patches/plus-stage7d.json`: 94 Läufe, 1398 Byte (168 angehängt). base sha256 5889e769… (rv0 30.3.0, 55128 B), result 7a06f365bc88…; `apply` ergibt die .syx byte-gleich zum Build (sha256 Datei e05bcc47e827).
- Spezifikation für den Tab (Format, Flash-Ablauf, UI) im gemeinsamen Notizordner: `firmware-tab-spec.md`. Umsetzung durch die Web-App-Sitzung.
- Bei jeder neuen Stufe: build.py, dann mkpatch.py make → neue JSON.

### Sync-Seite (BACK + WRITE/NEXT)

- LED-Maske in 0x080084A8, unverändert seit Stock 1.3.7 (gleiche Bytes an gleicher Adresse in Stock, rv0 und plus).
- Clock Source (0x20001420+0x44) → Bits 0x400000 / 0x100000 / 0x40000 / 0x20000 (Internal / MIDI DIN / MIDI USB / TRIG).
- Rate (0x20001420+0x45) → Bits 0x8000 / 0x2000 / 0x800 / 0x400 (1 PPS / 2 PPQ / 24 PPQ / 48 PPQ).
- Beide LEDs blinken (Zähler +0x38, aus ab 25, Periode 50).
- Nutzer 27.12.2026: Weiße Tasten 4 und 5 leuchten. Das passt zu TRIG + 1 PPS (so auch im SynthTribe-Mitschnitt), also Tasten 1–4 = Quelle, 5–8 = Rate (Zuordnung Bit → Taste daraus geschlossen).

## 31. Stufe 7e (gebaut 27.12.2026): MIDI-Sync-Fehler + Start ohne MIDI Start

- **Fehler seit 5b:** nh (0x0800A448) setzte r2 = 0x20000000. r2 ist aber der MIDI-Port (0 USB, 1 DIN) von 0x080061F0. Die Realtime-Prüfung 0x08004C6C (`mov r0, r2` bei 0x0800641A) verwarf darum Clock/Start/Stop bei Quelle DIN und USB, auch die SysEx-Antwort (0x080085B4, sb = r2) bekam einen falschen Port. Nutzer: TD-3 startet mit MIDI-Sync nicht, Start-Status state+0x48 bleibt 0.
- Fix: nh sichert r2 mit push/pop (Paketbytes jetzt sp+12…, Velocity [sp,#15], Note [sp,#14]); Abweisen springt direkt nach 0x080062AE. Platz aus: Einstellungsbyte über r3 = 0x200012FC (+0x2F5), Transpose-Speicher 0x1A53/0x1A98 über r3 (+0x757/+0x79C), 4A über r8 (+0x2F5), Bereichsprüfung 8..9 ohne sub. ext liegt jetzt bei 0x0800A4B8 (Sprung im END-Hook angepasst).
- Start-Taste bei Quelle MIDI (rv0 0x0800DAC4 ff.): rv0 schärft (0x20001F08 = 1) und startet beim nächsten Durchlauf seines Clock-Zählers 0x20001F04 (0..95, durch MIDI Start auf 0). Neu: Flag 0x20001F0A = 1 bei MIDI Start (FAS 0x0800DB5E, rv0s Magic-Prüfung entfällt). STK 0x0800DADC: ohne Flag oder wenn die TD-3 nicht läuft → Zähler 0, Flag 0 → Start beim nächsten Clock-Tick, jedes weitere Drücken startet neu auf Step 1. Mit MIDI Start und laufend bleibt rv0s Taktsync. Rest von rv0s Block (0x20000368 = 1, [r8+8] = 4, Sprung 0x0800515E) als sx am Ende von NH.
- 0x20001F0A: von rv0 sonst nicht benutzt (nur +0/+4/+8/+9), durch rv0s Wortschreiben auf +8 beim Init 0.
- Vergleich gegen 7d: nur 0x0800A448–A4E5, 0x0800DADD–DAF5, 0x0800DB5F–DB6D und der Sprung bei 0x0800FF5C. Selbsttest ok.
- `out/td-3-n0nx0xed_30.3.0-plus-stage7e.syx`: Checksumme 0x5656F2, Image-sha256 48e47dcb6089, Datei-sha256 d9ac37bdb465. Patch `patches/plus-stage7e.json` (97 Läufe), Rundlauf byte-gleich; Web-Tab lädt jetzt 7e (Tests angepasst, alle grün).
- Am Gerät noch nicht getestet.
- 27.12.2026 am Gerät bestätigt (Nutzer): Stufe 7e läuft. MIDI-Sync geht wieder, Start ohne MIDI Start auf Step 1 funktioniert.

## 32. Stufe 7f (gebaut 27.12.2026)

- Nutzer zu 7e: rv0s Live-Delay-Start fehlte (Ableton läuft, TD-3 gestoppt, Start → sollte zum nächsten Takt einsteigen, startete aber sofort, weil 7e zusätzlich „läuft“ verlangte).
- Jetzt: Flag 0x20001F0A (MIDI Start gekommen) allein entscheidet. MIDI Stop löscht es: FCH 0x08006460 (`strb.w r5,[r7,#0x48]` → `bl fcx`), fcx im STK-Rest 0x0800DAEC: `strb.w r5,[r7,#0x48]; strb.w r5,[r7,#0xAEA]; bx lr` (r5 = 0, r7 = 0x20001420).
- Vergleich gegen 7e: nur 0x08006460–63 und 0x0800DADC–DAF5. Selbsttest ok.
- `out/td-3-n0nx0xed_30.3.0-plus-stage7f.syx`: Checksumme 0x5659A5, Image-sha256 46cb2be5b118, Datei-sha256 71e74e971962. Patch `patches/plus-stage7f.json` (99 Läufe), Rundlauf byte-gleich, Web-Tab lädt 7f, Tests grün. Am Gerät noch nicht getestet.

## 33. Stufe 7g (gebaut 27.12.2026): Triolen-LED gedimmt

- LED-Zustände (Render 0x08005E78 ff.): Maske state+0x38 allein = an, +0x3C allein = Blinken (Phase state+0x11 Bit 1), beide = gedimmt (an, wenn Zähler % 3 == 0). Setzen mit 0x08007BAC(LED, Modus): Bit 0 → 0x38, Bit 1 → 0x3C; Modus 3 = gedimmt, 0 = aus. rv0 nutzt gedimmt für F#/G#/A# auf seiner Mod-Seite (0x08006690).
- PK beim Schließen der Extras-Seite: statt LED 8 aus jetzt `ldr r1,[r4,#8]` (Wort 0x15F8–0x15FB), ≠ 0 → Modus 3, sonst 0. Platz: `orr #0x80`/`and #0x7F` durch `adds/subs #0x80` ersetzt (Bit 7 ist dort bekannt).
- Nur beim Schließen gesetzt, nicht laufend. Offen: ob Stock/rv0 LED 8 später selbst neu setzen (Write-Modus verlassen, rv0-Mod-Seite).
- Vergleich gegen 7f: nur 0x0800A4FC–A53D. Selbsttest ok. `out/…-plus-stage7g.syx`: Checksumme 0x5658F9, Image-sha256 c2b476b419fc, Datei-sha256 e49cb7aed679. Patch `patches/plus-stage7g.json`, Rundlauf byte-gleich, Web-Tab lädt 7g, Tests grün. Am Gerät noch nicht getestet.
- 27.12.2026: rv0s Loop springt nicht zurück. Die Position läuft normal weiter, und rv0s Step-Engine (0x08004424 → 0x08004BAC, Ziel 0x08005B00) kopiert die Daten des Loop-Steps an die aktuelle Position des Abspielpuffers 0x20000D54. Unsere Extras wirken danach beim Abspielen. Nutzer wollte erst „Extras im Loop-Fenster“ und meldete dann: falscher Alarm, die Parameter werden mit Loop angewendet. Keine Änderung.

## 34. Stufe 7h (gebaut 27.12.2026): Continue zählt wie Start

- MIDI Continue (0x080064BC ff.: Modus 0 → state+0x48 = 2, läuft = 1) setzt jetzt auch das Flag 0x20001F0A: FBH 0x080064CA (`str.w r6,[fp]` → `bl fbx`), fbx am Ende von PR (0x0800A316): `str.w r6,[fp]; strb.w r6,[r7,#0xAEA]; bx lr` (r6 = 1).
- Platz: ph liest die Probability-Stufe jetzt über r5 = 0x20000D54 (`ldrb.w r2,[r5,#0x8A4]`) statt movw/movt (6 B gespart). PR 54/58.
- Bei Quelle TRIG verwirft das Gate 0x08004C6C alle Realtime-Nachrichten; Start/Stop dann über den Sync-Eingang (0x08003B20, nur Quelle 3). SPP (CIN 3) wird nicht ausgewertet.
- Vergleich gegen 7g: nur 0x080064CA–CD und 0x0800A2EC–A31F. Selbsttest ok. `out/…-plus-stage7h.syx`: Checksumme 0x565AB3, Image-sha256 e32181c277e8, Datei-sha256 5a981e5484ff. Patch `patches/plus-stage7h.json` (100 Läufe), Rundlauf byte-gleich, Web-Tab lädt 7h, Tests grün. Am Gerät noch nicht getestet.

## 35. Stufe 7i (gebaut 27.12.2026): Richtung auf der Extras-Seite immer sichtbar

- Wunsch (Nutzer): auf der Triolen-Seite neben Funktion (schwarze Taste) und Stufe auch die Spielrichtung als weiße Taste zeigen; vorwärts = Taste 1.
- Neuer Platz VR 0x0800281C (16 B): reservierte Cortex-M-Vektoren 7–10, waren 0, kein Leser (litref leer). pdir: Richtung 0x200015FA, 5/6 bleiben, sonst 7 (= Taste 1); pdraw: LED [r6 − v], r6 = 0x0800FE94 + 0x29 (PD setzt `adds r6,#0x29`, pop stellt r6 wieder her).
- PD (34/34): Clear-Reset wie 7d, r5 = sel (Byte 0x15F0 − 0x80, Bit 7 ist beim Zeichnen gesetzt, Bits 2–6 nie benutzt), Richtung immer, Stufe nur bei sel ≠ 2, dann `b` PD2. PD2 (18/26) nutzt r5 für die schwarze LED (8 B frei).
- Nebeneffekt: auf der F#-Seite leuchtet bei vorwärts jetzt Taste 1 statt 8 bzw. 4–7.
- Vergleich gegen 7h: nur 0x0800281C–2B, 0x0800A2C4–A2E5, 0x0800A420–A43x. Selbsttest ok. `out/…-plus-stage7i.syx`: Checksumme 0x5663AE, Image-sha256 a25fe943566c, Datei-sha256 98446c0480b8. Patch `patches/plus-stage7i.json` (103 Läufe), Rundlauf byte-gleich, Web-Tab lädt 7i, Tests grün. Am Gerät noch nicht getestet.

## 36. Bug in rv0s 30.3.0 (untersucht 27.12.2026, nicht gebaut): Echtzeit-Pitch bleibt nach Write → Play an

- Meldung (Nutzer): Wechselt man im Lauf aus dem Echtzeit-Pitch-Modus (Handbuch 6.9) mit dem Modus-Knopf zurück auf Play, bleibt Pitch Mode an und Noten lassen sich weiter schreiben.
- state 0x20001A44 +0x1D = Echtzeit-Untermodus (0 aus, 2/3 Pitch/Time; gesetzt über 0x08006EFC aus 0x08008F8C ff. und 0x0800587E/96). Gelöscht wird es nur beim Verlassen mit FUNCTION bzw. START/STOP (0x0800594E, 0x08009050; davor ggf. Speichern 0x080080E8 und 0x08009844, danach [state] = 1).
- Moduswechsel 0x0800E372 ff.: +0x53 = Knopfstellung, +0x10 = 0, +2 = 4 (läuft) bzw. 1, +4 = 1. Nur wenn **nicht** nach +0x53 = 3 (PATTERN PLAY) gewechselt wird, setzt rv0 auch +0x16/+0x1C/+0x0C/+0x22/+0x71 zurück und ruft 0x080098E4. **+0x1D wird nie zurückgesetzt.** Im Play-Pfad (0x0800E61C ff., +0x53 = 3) zeichnet 0x0800E650 bei +0x1D ∈ {2,3} weiter die Echtzeit-LEDs, und die Tasten laufen weiter in die Schreibroutine.
- Der Bereich 0x0800E300–E700 ist bis auf unseren Hook PKH (0x0800E636) byte-gleich mit rv0s 30.3.0, auch 0x080055C0–5960. Der Fehler steckt also in rv0s Original, nicht in plus.
- Fix-Idee: beim Moduswechsel +0x1D = 0 setzen, z. B. 0x0800E3CA `cmp.w sb,#3` → `bl fix`, fix: `strb.w r8,[r4,#0x1D]` (r8 = 0), `cmp.w sb,#3`, `bx lr` (10 B, Flags bleiben für das folgende beq.w). Ob zusätzlich wie bei START/STOP gespeichert werden muss, ist offen (Echtzeit-Änderungen werden ohnehin pro Durchlauf gespeichert). Größter freier Block zurzeit 8 B (PD2) → 2 B fehlen, vorher Platz schaffen.
