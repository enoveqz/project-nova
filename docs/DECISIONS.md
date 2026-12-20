# Entscheidungen

| # | Entscheidung | Begründung | Alternativen |
|---|---|---|---|
| D1 | **Electron** statt Tauri | Gleiche Chromium-Engine auf allen Systemen (wichtig für SVG-/WebGL-Treue), reifes Ökosystem (electron-builder, safeStorage, printToPDF), kein Rust-Toolchain-Zwang. | Tauri (kleiner, aber WebView unterscheidet sich je OS) |
| D2 | **Eigener SVG-Renderer** für 2D | Volle Kontrolle über Datenmodell, Export = Bildschirm, KI-Tools arbeiten direkt auf dem Modell. | tldraw (Lizenzschlüssel nötig, nicht frei), Excalidraw (Skizzenstil, schwer erweiterbar), Konva/Fabric (Canvas-basiert, Export und Barrierefreiheit aufwendiger) |
| D3 | **zustand + immer** | Unveränderliche Schnappschüsse machen Undo/Redo trivial und robust. | Redux Toolkit, Yjs (später für Kollaboration) |
| D4 | **three.js / React Three Fiber / drei** für 3D | Standard im Web, MIT, große Community, GLB-Unterstützung. | Babylon.js |
| D5 | **paper.js** für Booleans | Bewährte Pfad-Booleans, MIT, nur `paper-core` ohne DOM-Abhängigkeit. | Clipper (nur Polygone, keine Kurven) |
| D6 | **Tool-Protokoll als JSON im Text** statt natives Function Calling | Funktioniert identisch mit kleinen lokalen Modellen, OpenAI-kompatiblen Servern und Claude; mehrere Aktionen mit Verweisen in einer Antwort. | Natives Tool-Calling pro Anbieter (später optional) |
| D7 | **zod** als einzige Quelle für Tool-Schemas | Validierung und JSON-Schema für den Prompt aus derselben Definition. | Handgeschriebene Schemas |
| D8 | Schlüssel nur im **Hauptprozess** mit `safeStorage` | Vorgabe: keine Geheimnisse im Frontend. | .env-Dateien (unsicher für Endnutzer) |
| D9 | Keine Subagenten beim Bau | Nutzer hat ein begrenztes Kontingent; direkte Arbeit war effizienter. | – |
| D10 | Bilder als Data-URL in der Projektdatei | Eine Datei = ein Projekt, einfach zu teilen. Nachteil: große Dateien (siehe KNOWN_ISSUES). | Projektordner mit Asset-Dateien |
