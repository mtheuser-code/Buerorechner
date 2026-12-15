# Bürorechner

Installierbare Web-App (PWA) zur Berechnung des monatlichen Büroanteils – für diejenigen,
die vertraglich eine bestimmte Quote an Bürotagen bzw. Büro-Stunden einhalten müssen.

## So funktioniert es

1. **Morgens Zeitkonto auslesen (Tab „Tag“):** Per **„📷 Foto aufnehmen“** (Kamera direkt
   in der App mit Auslöser) oder per **„🖼️ Screenshot wählen“** (Foto/Screenshot aus der
   Galerie). Die App erkennt automatisch (OCR direkt im Browser):
   - **Zeitguthaben / Netto-Arbeitszeit** (z. B. `030:25:07` oder `30,42`)
   - **Büro-Anteil bisher (%)**
   - **Mobile-Anteil bisher (%)**
   Diese Werte beschreiben, **was im Monat bereits gearbeitet wurde**, und werden als
   „Zeitkonto-Stand“ gespeichert – natürlich auch von Hand eintragbar. Pro Tag kann ein
   Eintrag mit Foto gespeichert und später wieder gelöscht werden.
2. **Heutige Planung:** Frei eintragen, wie viel Büro und Mobile heute geplant sind.
3. **Prognose nach heute:** Der Büroanteil wird live neu berechnet –
   letzter Zeitkonto-Stand + alle Planungen danach – und **grün (über der Grenze)** bzw.
   **rot (darunter)** angezeigt.

Die App hat nur zwei Reiter: **Tag** (Zeitkonto + Planung + Prognose) und
**Einstellungen**.

## Gratis & Pro

- **Gratis:** Berechnung, Tagesplanung, Prognose, Einstellungen – alles Nötige.
- **Pro (monatlich kündbares Abo, Zahlung via Stripe):** automatische
  Zeitkonto-Erkennung per Foto (OCR). Freischalten über „⭐ Pro freischalten“ in den
  Einstellungen oder per Pro-Code. Der Stripe-Zahlungslink wird in `app.js` unter
  `PRO_CONFIG.checkoutUrl` hinterlegt.

## Einstellungen

Stunden pro Woche, Arbeitstage pro Woche, Büro-Prozente laut Vertrag (Referenzwert) und
die Grenze in Prozent, ab der die App grün anzeigt (z. B. 20 %).

## Technik

- Vanilla JS/HTML/CSS, **kein Build-Prozess** und keine Abhängigkeiten.
- Installierbar als PWA: Web-App-Manifest, Service Worker (Offline-Nutzung),
  In-App-Kamera (falls verfügbar, sonst System-Kamera) und Galerie-/Screenshot-Auswahl.
- OCR über [Tesseract.js](https://github.com/naptha/tesseract.js) (WASM, läuft direkt im
  Browser). Beim ersten Erkennungsvorgang werden die Sprachdaten (~2 MB) einmalig aus dem
  Netz geladen und danach vom Service Worker zwischengespeichert.
- Daten bleiben **lokal auf dem Gerät**:
  - Einträge und Einstellungen in `localStorage`
  - Zeitkonto-Fotos (komprimiert, JPEG) in IndexedDB
- Berechnung:
  `Büroanteil % = Büro-Stunden ÷ (Büro-Stunden + Mobile-Stunden) × 100`
  mit `Büro-Stunden = Zeitkonto-Stand (Büro) + geplante Büro-Stunden` usw.

## Nutzung

Einen statischen Webserver im Projektordner starten, z. B.:

```bash
python3 -m http.server 8000
```

Danach im Browser (am besten auf dem Handy) `http://<host>:8000` öffnen und über die
Funktion „Zum Startbildschirm hinzufügen“ installieren. HTTPS ist Voraussetzung für die
Installation als App und den Kamerazugriff; `localhost` funktioniert ebenfalls.
Alternativ läuft die App auch direkt über GitHub Pages.
