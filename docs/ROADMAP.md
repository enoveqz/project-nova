# Roadmap

## 0.1 – MVP (erledigt)
2D-Editor, 3D-Viewport mit Extrusion, KI-Assistent mit validierten Tools, lokale Projekte, Export.

## 0.2 – Stabilisierung
- Live-Tests mit Ollama (qwen2.5:7b, llama3.2:3b) und Claude; Prompt und Tools anhand echter Antworten verbessern
- Windows-Installer bauen und testen, Code-Signing klären
- Text mit festem Umbruch, Pfad-Punktbearbeitung, Gruppen-Transformationen
- Komponenten/Instanzen und Auto-Layout (Flex) für Frames

## 0.3 – Bild & KI-Generierung
- Bildbearbeitung (Zuschneiden, Filter, Masken, Ebenenmasken)
- Bildgenerierung (lokal via ComfyUI/Stable Diffusion API, optional Cloud), Hintergrund entfernen
- KI „Sehen“: Screenshot der Auswahl an multimodale Modelle schicken

## 0.4 – Bewegung
- Zeitleiste mit Keyframes für 2D-Eigenschaften und 3D-Objekte (After-Effects-Grundlagen)
- Export als Video (WebCodecs/ffmpeg) und Lottie

## 0.5 – Cloud & Zusammenarbeit
- Konto, Cloud-Sync (z. B. Supabase), Versionsverlauf
- Echtzeit-Kollaboration mit Yjs (CRDT)

## 1.0 – Plattform
- Plugin-System mit expliziten Berechtigungen und Sandbox (iframe/Worker, kein Node-Zugriff)
- 3D-Modellierung (Mesh-Editing), Material-Bibliothek, Pfadtracing-Render
