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

## 2026-12-21: .fig-Import und Leinwand-Sperre
- **Leinwand-Sperre im Code** (`src/ai/intent.ts`): Leinwand-Aktionen laufen nur, wenn die Anfrage einen Bau-/Änderungswunsch enthält (deutsche/englische Verben wie bauen, erstellen, ändern, löschen, „mach …“). `set_ui`/`update_profile` nur, wenn der Nutzer NOVA anpassen will. Websuche, MCP (mit Freigabe) und `remember` bleiben frei. Blockierte Aktionen werden nicht ausgeführt; zusätzlich bekommt das Modell den Hinweis „nur Text“. Tests: `tests/intent.test.ts`.
- **Figma-Datei (.fig) importieren** (Datei-Menü): nutzt FigCraft (`figcraft-cli`, MIT/Apache-2.0, unabhängige Open-Source-Implementierung). NOVA lädt FigCraft nach Rückfrage einmalig von GitHub (~146 MB) nach `userData/tools/figcraft` oder findet es unter `FIGCRAFT_CLI` bzw. `<NOVA-Ordner>/tools/figcraft`. Jede Seite wird ein eigener Chat in einem neuen Projekt mit dem Dateinamen; jede oberste Ebene behält ihre Position, Texte bleiben editierbar. Auch .sketch, .xd, .penpot. Getestet: `tests/e2e/fig.mjs` mit einer von FigCraft erzeugten Test-.fig. Mit echten Figma-Dateien noch nicht getestet (FigCraft nennt .fig „best effort“).

## 2026-12-21: Wissens-Bibliothek und „Über mich“
- **Wissen** (Einstellungen): lokale Bibliothek aus Ordnern/Dateien des Nutzers (Text, Markdown, Code). BM25-Stichwortsuche (`src/ai/knowledge.ts`, `electron/knowledge.ts`), kein Embedding-Modell, kein Download. Die NOVA-Doku (`docs/*.md`) liegt der App bei (`resources/knowledge`) und ist immer drin. Vor jeder Antwort werden bis zu 3 passende Stellen (Mindest-Score) in die Anfrage gelegt; das Modell kann zusätzlich `search_knowledge(query)` nutzen. Es kann keine Quellen hinzufügen oder löschen.
- **Über mich** (`profile.about`): Zusammenfassung des Nutzers, Teil des System-Prompts, in den Einstellungen editierbar. Alte Profile bekommen den Standardtext automatisch.
- Leinwand-Sperre: „Wie/Wo/Warum … ich …“-Fragen gelten nicht als Bau-Auftrag.
- Tests: `tests/knowledge.test.ts`, `tests/e2e/knowledge.mjs`.

## 2026-12-21: Vorlesen (Stimme)
- Antworten vorlesen über **edge-tts** (Python-Paket des Nutzers, `python -m edge_tts`, LGPL-3.0/MIT; NOVA startet es nur als eigenes Programm mit festen Argumenten, Text per Temp-Datei). Der Text geht an Microsofts Sprachdienst. Ohne edge-tts: Windows-Stimmen (speechSynthesis, offline).
- Einstellungen → Stimme: Engine, Stimme (u. a. en-US-AndrewNeural aus seinem Skript), Tempo, „Jede Antwort automatisch vorlesen“. Lautsprecher-Knopf unter jeder Antwort. `set_ui` kann voiceAuto/voice/voiceRate setzen.
- Tests: `tests/voice.test.ts`, `tests/e2e/voice.mjs` (mit `NOVA_PYTHON` auf ein Skript, das `tests/fixtures/fake-edge-tts.mjs` startet). Mit echtem edge-tts nicht getestet (Container erreicht Microsofts Dienst nicht).

## 2026-12-21: Sprachmodus (reden wie mit ChatGPT)
- Mikrofon-Knopf im Chat startet den **Gesprächsmodus**: zuhören (Sprachpausen-Erkennung, `src/ui/listen.ts`) → lokale Spracherkennung mit **whisper.cpp** (`electron/stt.ts`, MIT, `whisper-cli.exe` v1.8.4 liegt der Windows-Version bei, `vendor/whisper/win-x64`) → Antwort → vorlesen (edge-tts/Windows) → wieder zuhören. Nur an, wenn der Nutzer den Knopf drückt; „Beenden“ stoppt alles.
- Sprachmodell (Whisper small, 488 MB) lädt NOVA beim ersten Start nach Rückfrage von Hugging Face nach `userData/models/whisper`. Danach läuft die Erkennung offline. Braucht die Visual C++ Runtime (sonst klare Fehlermeldung mit Link).
- Tests: `tests/listen.test.ts`, `tests/e2e/talk.mjs` (Fake-Mikrofon, Fake-whisper, Fake-edge-tts). Echt getestet (Linux-Build von whisper-cli v1.8.4 + ggml-small): `tests/e2e/stt-real.mjs` erkennt das JFK-Beispiel korrekt in ca. 6 s; Modell-Download in der App (net.fetch) funktioniert. Deutsch und die Windows-exe auf dem PC des Nutzers noch nicht getestet.

## Chat zuerst, Subagents und Skills (2026-12-21)
Vorbild: die Agent-Workspace-Idee von odysseus-dev/odysseus. Das Projekt steht unter AGPL-3.0, darum wurden nur Ideen übernommen, kein Code. Das verlinkte YouTube-Video war aus der Build-Umgebung nicht abrufbar.
- **Chat zuerst:** NOVA startet als reiner Chat. Das Studio (Leinwand, Design, 3D) öffnet sich über den Button „Studio“ oben rechts oder von selbst, sobald die KI auf Wunsch etwas baut bzw. eine .fig importiert wird. Einmalige Migration: bestehende Installationen starten auch im Chat (`layoutV: 2`).
- **Subagents** (`src/ai/subagents.ts`): research (Web + Bibliothek, mit Quellen), writer (fertige Texte), critic (ehrliches Review), designer (Gestaltungsplan). Jeder hat einen eigenen Prompt und nur Lese-Werkzeuge: keiner darf die Leinwand oder Einstellungen ändern. Der Haupt-Agent ruft sie mit `delegate(agent, task)` auf; das Ergebnis fließt in die nächste Runde. Sie laufen nacheinander (8-GB-GPU).
- **Skills** (`src/ai/skills.ts`): Slash-Befehle im Chat. `/recherche` (Alias `/research`, `/deep`): Deep Research mit bis zu 8 Runden und Bericht mit Quellen. `/text`, `/kritik` (`/feedback`, ohne Text: das aktuelle Design), `/plan`. Beim Tippen von „/“ erscheint ein Menü, Tab vervollständigt.
- **Chat-Komfort:** Antworten kopieren und neu erzeugen, letzte eigene Nachricht bearbeiten und neu senden (die Modell-History wird dabei zurückgespult), „Nochmal versuchen“ bei Fehlern.
- Tests: `tests/subagents.test.ts`, E2E `tests/e2e/subagents.mjs` (Fake-Ollama + Fake-Suche). Nicht getestet: echtes qwen3.5 mit delegate.
