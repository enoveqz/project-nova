# Projektvision – NOVA

NOVA soll ein KI-natives Kreativstudio werden, das die Kernideen von Figma (Layout/UI), Illustrator (Vektoren), Photoshop (Bilder), Blender (3D) und After Effects (Animation) in **einer** Arbeitsumgebung zusammenführt, mit einem KI-Assistenten als gleichberechtigtem Werkzeug.

## Leitprinzipien

1. **KI erzeugt echte Objekte.** Jede KI-Aktion wird zu normalen, editierbaren Ebenen/3D-Objekten. Keine Screenshots, kein Blackbox-Output.
2. **Kein Code von der KI.** Das Modell beschreibt Aktionen in einem kleinen, typisierten Tool-Vokabular; jede Aktion wird mit zod validiert und als ein Undo-Schritt ausgeführt.
3. **Lokal zuerst.** Ollama/OpenAI-kompatible lokale Server sind Standard; Cloud-Modelle sind optional. Projekte liegen als Datei auf der Festplatte.
4. **Geheimnisse bleiben im Hauptprozess.** API-Schlüssel werden mit dem Betriebssystem-Schlüsselbund (`safeStorage`) verschlüsselt und nie an den Renderer gegeben.
5. **Ehrlichkeit.** Keine Schein-Buttons. Was nicht funktioniert, ist nicht sichtbar oder klar als „bald“ dokumentiert.
6. **Offene Bausteine.** Bewährte Open-Source-Bibliotheken mit permissiver Lizenz nutzen, statt alles neu zu bauen.

## Zielgruppe

Designer:innen, Indie-Entwickler:innen und Content-Creator, die schnell von einer Idee zu einem editierbaren Entwurf (2D und 3D) kommen wollen.
