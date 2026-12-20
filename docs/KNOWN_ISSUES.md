# Bekannte Probleme und Grenzen

## Nicht verifiziert
- **Echte LLM-Antworten** wurden noch nie live getestet (kein Modell in der Build-Umgebung). Kleine Modelle (3B) halten das JSON-Format eventuell nicht zuverlässig ein; die Reparatur-Runde fängt nur einen Teil davon ab.
- **Windows/macOS**: App und Installer wurden nur unter Linux gestartet bzw. gar nicht gebaut.

## 2D
- Drehen von **Gruppen** dreht die Kinder nicht als Einheit (Gruppen haben keine eigene Transformationsmatrix); Skalieren gedrehter Objekte arbeitet auf der ungedrehten Box.
- Text hat **keinen automatischen Zeilenumbruch** in fester Breite; Zeilenumbrüche nur manuell (Enter). Textmessung nutzt Canvas-Metriken, Web-Fonts außer Systemschriften sind nicht eingebunden.
- Pfade lassen sich nach dem Zeichnen nicht punktweise bearbeiten (nur als Ganzes verschieben/skalieren).
- SVG-Import: keine Masken, Muster, `use`/Symbole, CSS-Stylesheets; Bögen (A) werden in Linien angenähert.
- Boolesche Operationen erzeugen Pfade mit dem Stil des untersten Objekts; Verläufe/Effekte der anderen gehen verloren.
- Sehr viele Objekte (> einige Tausend) werden langsam, da alles SVG-DOM ist.

## 3D
- Keine Bearbeitung von Meshes (nur Primitive, Extrusionen, importierte GLB-Modelle).
- Texturen nur als Farb-Map; keine Normal-/Roughness-Maps.
- Render-Export ist ein Screenshot des Viewports (kein Pfadtracer).

## Dateien / Export
- Bilder werden als Data-URL in der `.nova`-Datei gespeichert → große Dateien bei vielen Fotos.
- PDF-Export im Browser-Modus (ohne Electron) fällt auf den Druckdialog zurück.

## UI
- Das KI-Chatfenster kann Teile der Leinwand verdecken (verschieb- und minimierbar).
- Kein Hell-Modus, keine Übersetzung außer Deutsch.
