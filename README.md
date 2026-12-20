# NOVA – KI-native Creative Studio (MVP 0.1)

NOVA ist eine Desktop-App (Electron + React + TypeScript), die eine unendliche 2D-Leinwand, einen 3D-Viewport und einen KI-Assistenten kombiniert. Die KI erzeugt **echte, editierbare Objekte** über ein validiertes Tool-System – sie führt niemals beliebigen Code aus.

> Status: frühe, funktionierende MVP-Version. Was genau getestet ist und was nicht, steht ehrlich in [docs/CURRENT_STATE.md](docs/CURRENT_STATE.md) und [docs/KNOWN_ISSUES.md](docs/KNOWN_ISSUES.md).

## Funktionen (MVP)

- **2D-Leinwand**: Frames (Artboards), Rechteck, Ellipse, Polygon, Stern, Linie, Pfad (Pen-Tool mit Bézier), Text, Bilder, SVG-Import
- Auswahl, Rahmenauswahl, Verschieben mit Snapping/Hilfslinien, Skalieren, Drehen, Gruppieren, Ausrichten/Verteilen, Boolesche Operationen (paper.js)
- Ebenenbaum mit Drag & Drop, Sperren, Ausblenden; mehrere Seiten
- Füllung (Farbe/Verlauf), Kontur, Schatten, Weichzeichner, Mischmodi, Deckkraft, Typografie
- Undo/Redo (200 Schritte), Kopieren/Einfügen, Autosave, Projektdatei `.nova`
- Export: SVG, PNG, JPEG, PDF, `.nova` (Seite oder Auswahl)
- **3D**: Würfel, Kugel, Zylinder, Kegel, Torus, Ebene; Gizmo (Bewegen/Drehen/Skalieren), Materialien (PBR), Lichter, Schatten, GLB-Import/-Export, Render als PNG, **2D-Form → 3D-Extrusion**, Render zurück in die 2D-Komposition
- **KI-Assistent** (verschiebbares Fenster): Ollama (lokal), OpenAI-kompatible Server (LM Studio, llama.cpp, vLLM …) und Anthropic (Claude). API-Schlüssel liegen verschlüsselt im Electron-Hauptprozess (`safeStorage`), nie im Frontend.

## Schnellstart (Windows, macOS, Linux)

Voraussetzung: [Node.js 20+](https://nodejs.org).

```bash
git clone https://github.com/enoveqz/project-nova.git
cd project-nova
npm install
npm run dev:desktop      # startet Vite + Electron
```

Installierbares Paket bauen:

```bash
npm run package:win      # Windows-Installer (NSIS) nach release/
npm run package:mac
npm run package:linux
```

### Lokale KI mit Ollama

1. [Ollama](https://ollama.com/download) installieren und starten.
2. In NOVA: **Einstellungen (Zahnrad) → KI-Anbieter → Lokal (Ollama)**. Dort werden empfohlene Modelle mit Download-Größe und RAM-Bedarf angezeigt und können direkt geladen werden (z. B. `qwen2.5:7b`, ~4,7 GB, ab 16 GB RAM empfohlen).
3. Verbindung testen, dann im Chat z. B. „Erstelle eine Landingpage für ein Architekturstudio“.

Für Claude: Anbieter „Anthropic“ wählen und einen eigenen API-Schlüssel eintragen.

## Entwicklung

```bash
npm run typecheck   # TypeScript
npm test            # Unit-Tests (Vitest)
npm run build       # Produktions-Build
# E2E-Smoke-Test in echtem Electron (Linux mit Xvfb):
xvfb-run -a node tests/e2e/smoke.mjs ./e2e-output
```

## Dokumentation

| Datei | Inhalt |
|---|---|
| [PROJECT_VISION](docs/PROJECT_VISION.md) | Ziel und Leitprinzipien |
| [CURRENT_STATE](docs/CURRENT_STATE.md) | Was existiert und was getestet ist |
| [ARCHITECTURE](docs/ARCHITECTURE.md) | Aufbau, Datenmodell, KI-Protokoll |
| [DECISIONS](docs/DECISIONS.md) | Technische Entscheidungen mit Begründung |
| [OPEN_SOURCE_RESEARCH](docs/OPEN_SOURCE_RESEARCH.md) | Geprüfte Bibliotheken und Lizenzen |
| [ROADMAP](docs/ROADMAP.md) · [TASKS](docs/TASKS.md) · [NEXT_STEPS](docs/NEXT_STEPS.md) | Planung |
| [KNOWN_ISSUES](docs/KNOWN_ISSUES.md) | Bekannte Grenzen und Fehler |

## Lizenz

Noch nicht festgelegt (siehe NEXT_STEPS). Alle verwendeten Abhängigkeiten sind unter permissiven Lizenzen (MIT/Apache-2.0/ISC/BSD); Details in OPEN_SOURCE_RESEARCH.
