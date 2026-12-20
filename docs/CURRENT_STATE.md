# Aktueller Stand – Version 0.1.0 (20.12.2026)

## Was existiert

| Bereich | Umfang |
|---|---|
| Desktop-Shell | Electron 45, sandboxed Renderer, contextBridge, natives deutsches Menü, `.nova`-Dateizuordnung, Autosave, zuletzt geöffnete Dateien |
| 2D-Editor | Eigenes SVG-Rendering, unendliche Leinwand, 10 Werkzeuge, Snapping, Lineale, Ebenen, Seiten, Boolesche Operationen, SVG-/Bild-Import, Undo/Redo |
| Eigenschaften | Position/Größe/Drehung, Radius, Füllung (Farbe/Verlauf), Kontur, Schatten, Blur, Mischmodus, Typografie, Frame-Clipping |
| Export | SVG, PNG, JPEG (Skalierung), PDF (Electron `printToPDF`), `.nova` |
| 3D | R3F-Viewport, 6 Primitive, Extrusion aus 2D-Formen (inkl. Löcher), Gizmo, PBR-Materialien, Lichter, GLB Import/Export, Render → 2D |
| KI | Chat-Fenster, 3 Anbieter, Streaming, 25 Tools, Reparatur-Runde bei ungültigen Aktionen, Anhänge, Hardware-Info und Modell-Download mit RAM-Hinweis |

## Was tatsächlich getestet wurde

- `npm run typecheck`: fehlerfrei.
- `npm test`: **39/39 Unit-Tests grün** (Dokument-Operationen, Serialisierung/Migration, SVG-Import, Booleans, KI-Tool-Ausführung, Antwort-Parsing, Agent-Reparaturschleife, Ollama- und OpenAI-Streaming mit gemocktem HTTP, Export).
- `npm run build`: erfolgreich.
- **E2E-Smoke-Test in echtem Electron** (Linux, Xvfb, Playwright): Formen zeichnen, automatisches Einsortieren in Frames, Text tippen, Verschieben per Maus, Undo/Redo, Farbe ändern, 5 KI-Aktionen ausführen (ohne echtes LLM, direkt über das Tool-System), Kontextmenü, 3 3D-Objekte inkl. Extrusion, 3D-Render in 2D einfügen, Einstellungsdialog, Chat-Fehlermeldung bei nicht laufendem Ollama, Speichern/Laden-Roundtrip. Keine Laufzeitfehler.

## Was NICHT getestet wurde

- **Kein echtes LLM.** In der Build-Umgebung lief kein Ollama und es gab keinen API-Schlüssel. Die Anbindung ist nur gegen nachgebaute HTTP-Antworten getestet; die Anthropic-Anbindung gar nicht live. Wie gut ein bestimmtes Modell das Tool-Protokoll befolgt, ist offen.
- **Nicht auf Windows/macOS gestartet.** Getestet wurde nur unter Linux. Die Installer (`npm run package:win`) wurden nicht gebaut.
- Kein Test mit GPU; 3D lief per Software-Rendering.
- PDF-Export, GLB-Import und Drag & Drop von Dateien nur manuell im Code geprüft, nicht im E2E-Test.
