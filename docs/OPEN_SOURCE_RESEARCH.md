# Open-Source-Recherche

Lizenzen wurden über die Metadaten der npm-Registry geprüft (Stand 20.12.2026). Die GitHub-API für Fremd-Repositories war in der Build-Umgebung gesperrt; die Angaben bitte vor einer kommerziellen Veröffentlichung noch einmal im jeweiligen Repository bestätigen.

## Verwendet

| Paket | Lizenz | Zweck |
|---|---|---|
| electron, electron-builder | MIT | Desktop-Shell, Installer |
| react, react-dom | MIT | UI |
| zustand, immer | MIT | Zustand, Undo/Redo |
| three, @react-three/fiber, @react-three/drei | MIT | 3D |
| paper | MIT | Boolesche Pfad-Operationen |
| zod | MIT | Validierung der KI-Aktionen und Dateien |
| @anthropic-ai/sdk | MIT | Claude-Anbindung |
| vite, vitest, typescript, esbuild | MIT / Apache-2.0 | Build und Tests |
| playwright-core | Apache-2.0 | E2E-Test |

## Geprüft, aber nicht verwendet

| Projekt | Lizenz | Grund |
|---|---|---|
| tldraw | eigene Lizenz, Produktion nur mit Lizenzschlüssel | nicht frei nutzbar |
| Excalidraw | MIT | Handzeichnungs-Stil, Datenmodell passt nicht zu präzisem Design |
| Konva / react-konva | MIT | Canvas-Rendering; SVG war für Export-Treue einfacher |
| Fabric.js | MIT | wie Konva |
| PixiJS | MIT | WebGL-2D, für spätere Performance bei sehr vielen Objekten interessant |
| Penpot | MPL-2.0, Clojure + Server | nicht einbettbar in eine Electron-App |
| Tauri | Apache-2.0 / MIT | siehe DECISIONS D1 |
| Yjs | MIT | vorgemerkt für Kollaboration/Cloud-Sync |
| supabase-js | MIT | vorgemerkt für Cloud-Sync |
| ollama (JS) | MIT | eigener schlanker Adapter reicht (kein Extra-Paket nötig) |

Kein Code wurde aus proprietären oder geleakten Quellen übernommen. Icons und Design sind eigene Arbeit.
