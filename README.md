# Bürorechner

Installierbare Web-App (PWA) zur Berechnung des monatlichen Büroanteils – für diejenigen,
die vertraglich eine bestimmte Quote an Bürotagen bzw. Büro-Stunden einhalten müssen.

## Funktionen

- **Tageserfassung (Tab „Tag“):** Morgens das Zeitkonto scannen oder fotografieren
  (Kamerazugriff auf dem Handy) und die geplanten Büro- und Mobile-Stunden für den Tag eintragen.
  Die Stunden werden **automatisch aus dem Foto erkannt** (OCR direkt im Browser):
  Netto-Arbeitszeit, mobiles Arbeiten und „restliche gearbeitete Zeit“ (= Büro) werden
  vorausgefüllt und müssen nur noch geprüft werden. Ein Screenshot statt eines Abfotos
  liefert die besten Ergebnisse.
  Warnung, wenn die geplanten Stunden über dem Tages-Soll liegen (Wochenstunden ÷ Arbeitstage).
- **Monatsübersicht (Tab „Monat“):** Summen für Büro, Mobile und Gesamt, der errechnete
  Büroanteil in Prozent und der Vergleich mit der selbst festgelegten Grenze:
  **grün = über der Grenze, rot = darunter**. Zusätzlich Anzeige, wie viele Büro-Stunden fehlen.
  Jeder Eintrag ist einzeln bearbeitbar oder löschbar.
- **Einstellungen:** Stunden pro Woche, Arbeitstage pro Woche, Büro-Prozente laut Vertrag
  (Referenzwert) und die Grenze in Prozent, ab der die App grün anzeigt (z. B. 20 %).

## Technik

- Vanilla JS/HTML/CSS, **kein Build-Prozess** und keine Abhängigkeiten.
- Installierbar als PWA: Web-App-Manifest, Service Worker (Offline-Nutzung),
  Kamera-Aufnahme über `capture="environment"`.
- OCR über [Tesseract.js](https://github.com/naptha/tesseract.js) (WASM, läuft direkt im
  Browser). Beim ersten Erkennungsvorgang werden die Sprachdaten (~2 MB) einmalig aus dem
  Netz geladen und danach vom Service Worker zwischengespeichert.
- Daten bleiben **lokal auf dem Gerät**:
  - Einträge und Einstellungen in `localStorage`
  - Zeitkonto-Fotos (komprimiert, JPEG) in IndexedDB
- Berechnung: `Büroanteil % = Büro-Stunden ÷ (Büro-Stunden + Mobile-Stunden) × 100`
  pro Monat.

## Nutzung

Einen statischen Webserver im Projektordner starten, z. B.:

```bash
python3 -m http.server 8000
```

Danach im Browser (am besten auf dem Handy) `http://<host>:8000` öffnen und über die
Funktion „Zum Startbildschirm hinzufügen“ installieren. HTTPS ist Voraussetzung für die
Installation als App und den Kamerazugriff; `localhost` funktioniert ebenfalls.
