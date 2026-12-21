# NOVA 2 – Spezifikation (aufgewerteter Auftrag)

> Quelle: Enis' Auftrag vom 21.12.2026, geschärft. Diese Datei ist die Grundlage für alle Arbeitspakete.

## Quintessenz

NOVA ist **Enis' persönlicher Kreativ-Hub**: ein lokaler KI-Partner, der sich anfühlt wie Claude, aber mit einer Figma-artigen Leinwand und einer animierbaren 3D-Szene direkt im Gespräch. Er ersetzt den Wechsel zwischen Chat-KI, Figma und Blender für den Großteil der Arbeit und **fördert Enis als Designer**: Er gestaltet mit, erklärt Entscheidungen, nimmt Änderungen von Hand ernst und arbeitet von dort weiter.

Enis ist Produkt-/UX-Designer (Portfolio: OR3, SOMNIA, Festool, Bosch, Smart Fridge, Sightguide u. a.), arbeitet in Figma, Blender und FL Studio, mag Bauhaus-Klarheit, minimalistische Glas-Oberflächen (eigenes Portfolio enoveqz.github.io) und die Ruhe von augen.pro. Lila/Violett-Verläufe empfindet er als „AI slop“.

## 1. Gestaltung

- Vorbild: **augen.pro** (Struktur, Ruhe, Typo) + **enoveqz.github.io** (Glas).
- **Light & Dark Mode**, umschaltbar, Standard folgt dem System.
  - Light: Fläche `#efefef` / `#f8f8f8` / `#fdfdfd`, Text `#0f1012`.
  - Dark: Fläche `#0f1012` / `#16171a` / `#1d1e20`, Text `#f2f2f4`.
  - Akzent: **`#0071e3`** (klares Blau, kein Violett). Zweitakzent sparsam: `#ff5102` (Orange) für Warnungen/Aufnahme.
  - Glas: `rgba(120,120,120,0.10)` + `blur(20px)`, keine Ränder, kein Glow, keine Verläufe in der UI.
  - Radius 10 px, Pills 999 px, runde Icon-Buttons (50 %).
  - Schrift: Inter Variable (freie Alternative zu PP Neue Montreal), Gewicht 350–450, leicht negatives Tracking (−0.02em), kleine Größen (12–14 px UI, 27 px Überschriften).
- Weniger ist mehr: Werkzeuge erscheinen, wenn sie gebraucht werden. Keine doppelten Funktionen.

## 2. Struktur (Claude + Figma)

- **Linke Seitenleiste wie Claude:** Projekte (Ordner) → Chats. Neuer Chat, Suche, Umbenennen, Löschen (mit Rückfrage), Verschieben.
- **Jeder Chat ist ein eigenes Dokument mit eigener Leinwand** (2D-Seiten + 3D-Szene) und eigenem Gesprächsverlauf. Gespeichert lokal (Electron userData `library/`), Autosave.
- Hauptbereich: Chat und Leinwand nebeneinander, Breite verschiebbar; Chat kann eingeklappt werden (dann volle Leinwand), Leinwand kann eingeklappt werden (dann reiner Chat wie Claude).
- Ebenen/Eigenschaften nur im Leinwand-Bereich, kompakt.

## 3. Die KI

- **Erst normaler Chat.** Sie baut nur, wenn Enis etwas gestalten/ändern will. Sie fragt **nicht** nach jeder Antwort „Soll ich das bauen?“.
- **Mega-Prompt:** Sagt Enis „mach einen Mega-Prompt“ (oder ähnlich), schreibt sie einen ausführlichen, strukturierten Prompt für das Thema (Ziel, Kontext, Rolle, Anforderungen, Stil, Ausgabeformat, Qualitätskriterien) als Markdown.
- **Status quo:** Ändert Enis etwas von Hand, sieht die KI beim nächsten Schritt eine kurze Liste der Änderungen seit ihrer letzten Antwort und arbeitet von diesem Stand weiter, ohne seine Änderungen zurückzudrehen.
- **Internet:** Werkzeuge `web_search` und `web_fetch` (im Hauptprozess, nur lesend, Text gekürzt). Ein Schalter in den Einstellungen.
- **Selbst verbessern:** Ein validiertes **Agenten-Profil** (`agent-profile.json`: Persönlichkeit, Regeln, Stil-Vorlieben, Modell-Parameter wie temperature/num_ctx, Werkzeug-Schalter). Die KI darf es über `update_profile` ändern (zod-geprüft, Versionsverlauf, Rückgängig in den Einstellungen). Sie darf **keinen Programmcode** ändern oder ausführen.
- Läuft lokal mit Ollama (Standard `qwen3.5:9b`), optional Cloud.

## 4. Figma-Funktionen (wichtigste)

Komponenten & Instanzen (mit Overrides), Auto-Layout (Richtung, Abstand, Innenabstand, Ausrichtung, Hug/Fill/Fixed), Constraints, Farb- und Textstile, Raster/Layout-Grids, Boolesche Operationen (vorhanden), Export (vorhanden), Kommentare optional. Alles auch per KI-Werkzeug nutzbar.

## 5. 3D mit Keyframes

Zeitleiste unter der 3D-Ansicht: Abspielen/Pause, Scrubben, Dauer/FPS, Keyframes pro Objekt für Position, Rotation, Skalierung, Farbe/Material, Licht-Intensität und Kamera; Easing (linear, ease-in/out). Keyframes setzen per Klick („◆“) oder automatisch bei Änderungen im Aufnahmemodus. KI-Werkzeuge `add_keyframe` / `animate`. Speichern im Dokument. Export als Videosequenz optional (später).

## 6. Modular

Werkzeuge der KI, Panels und MCP-Server als Module mit klaren Schnittstellen. Neue Fähigkeiten = neues Modul, kein Umbau.

## Sicherheit (bleibt)

Keine Schlüssel im Renderer, keine Codeausführung durch das Modell, MCP-Aufrufe mit Bestätigung, Downloads großer Modelle nur nach Hinweis auf Hardware.
