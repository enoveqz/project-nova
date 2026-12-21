# Architektur

```
┌──────────────── Electron-Hauptprozess (electron/main.ts) ────────────────┐
│ Fenster, Menü, Dateien (atomar speichern), Autosave, PDF-Export,         │
│ Einstellungen + API-Schlüssel (safeStorage), KI-Requests (Streaming),    │
│ Hardware-Info, Ollama-Modell-Download                                     │
└───────────────▲──────────────────────────────────────────────────────────┘
                │ IPC (nur über contextBridge: window.nova, electron/preload.ts)
┌───────────────┴──── Renderer (React 19, sandbox, CSP) ───────────────────┐
│ src/ui/*        Oberfläche: Canvas2D, Viewport3D, Panels, AIChat, Dialoge│
│ src/store       zustand + immer: Dokument, Verlauf, Auswahl, Ansicht     │
│ src/core        reines Datenmodell + Operationen (ohne React)            │
│ src/render      SVG-Renderer (Bildschirm und Export teilen denselben Code)│
│ src/ai          Tool-Schemas, Agent-Schleife, Anbieter-Adapter           │
│ src/platform.ts Brücke zu window.nova (Browser-Fallback für Entwicklung) │
└──────────────────────────────────────────────────────────────────────────┘
```

## Datenmodell (`src/core/types.ts`)

`NovaDocument` (Format `nova`, Version 1) enthält Seiten, Assets (Bilder/3D-Modelle als Data-URL), Farbstile und eine 3D-Szene.

- Eine **Seite** hält `nodes` (flache Map id → Knoten) und `rootIds` (Zeichenreihenfolge unten → oben). Container (`group`, `frame`) haben `children`.
- Knotentypen: `rect`, `ellipse`, `polygon`, `star`, `line`, `path` (Bézier-Punkte, optional mehrere Konturen mit Even-Odd), `text`, `image`, `group`, `frame`.
- Koordinaten sind absolut (Seitenkoordinaten); Gruppen passen ihre Box automatisch an.
- **3D-Szene**: Objekte vom Typ `primitive`, `extrude` (2D-Kontur + Löcher, Tiefe, Fase, Verweis auf Quellknoten) oder `model` (GLB-Asset), plus Lichter, Kamera, Hintergrund.
- `serialize.ts` validiert beim Laden mit zod, ergänzt Standardwerte, entfernt verwaiste Verweise und lehnt neuere Formatversionen ab.

## 3D-Animation (`src/core/animation.ts`, `src/store/anim.ts`, `src/ui/Timeline3D.tsx`)

- `scene3d.animation` (optional): `duration`, `fps`, `loop`, `tracks[zielId][eigenschaft] = Keyframe[]` mit `{ t, value, easing }`. Ziel ist eine 3D-Objekt-id, eine Licht-id oder `__camera`. Das Easing eines Keys gilt bis zum nächsten Key.
- `animation.ts` ist rein: `sample` (Vektoren/Drehung pro Achse, Farben in linearem RGB, Booleans gestuft), `evaluateScene`, Keyframe-Bearbeitung, `applyAnimatedEdit` (Inspektor/Gizmo: animierte Eigenschaften und Auto-Key schreiben Keyframes an der Abspielposition).
- Abspielposition, Wiedergabe, Auto-Key und Key-Auswahl liegen in `store/anim.ts` (nicht im Undo-Verlauf). Keyframe-Änderungen laufen über `apply` und sind rückgängig machbar.
- Der `AnimationDriver` im Viewport setzt die Werte per `useFrame` direkt auf die three.js-Objekte – ohne React-Re-Render. PNG-Sequenz-Export bündelt alle Frames als ZIP (`core/zip.ts`).

## Zustand und Verlauf (`src/store/editor.ts`)

Jede Änderung läuft über `apply(label, fn)`. Dank immer ist jeder Schritt ein unveränderlicher Schnappschuss; Undo/Redo tauscht nur Referenzen (max. 200 Schritte). Gesten (Ziehen, Skalieren) nutzen `begin → preview → commit`, damit eine Geste genau ein Undo-Schritt ist. Gleichartige Änderungen innerhalb einer Sekunde (z. B. Pfeiltasten) werden zusammengefasst.

## Rendering

2D wird als SVG gerendert (`NodeView`, memoisiert pro Knoten). Der Export nutzt dieselben Komponenten über `renderToStaticMarkup`, daher sieht der Export genau wie der Bildschirm aus. PNG/JPEG entstehen aus dem SVG über ein Canvas. 3D nutzt three.js via React Three Fiber und wird erst beim Wechsel in den 3D-Modus nachgeladen.

## KI-Protokoll (`src/ai`)

1. `systemPrompt` beschreibt Rolle, Gestaltungsregeln und den Tool-Katalog (JSON-Schema aus den zod-Schemas erzeugt).
2. Jede Nutzeranfrage bekommt einen kompakten **Kontext** (Seite, Auswahl, Frames, Objekte, 3D-Szene).
3. Das Modell antwortet mit Text plus genau einem Block:
   ````
   ```nova
   {"actions":[{"tool":"create_frame","ref":"hero","args":{...}},
               {"tool":"create_text","args":{"parentId":"$hero",...}}]}
   ```
   ````
4. `executeActions` löst `$ref`-Verweise auf, validiert jede Aktion einzeln und führt alle Aktionen als **einen** Undo-Schritt aus. Ungültige Aktionen werden übersprungen und gemeldet.
5. Bei Fehlern bekommt das Modell eine Reparatur-Runde mit den Fehlermeldungen.

Anbieter (`providers.ts`): Ollama (NDJSON-Streaming), OpenAI-kompatibel (SSE), Anthropic (offizielles SDK, `claude-opus-5-5`, Fallback-Beta, Behandlung von `refusal`). In Electron laufen alle Requests im Hauptprozess, damit Schlüssel nie im Renderer liegen.

## Sicherheit

- `contextIsolation`, `sandbox`, keine `nodeIntegration`, strikte CSP, Navigation blockiert, externe Links nur `https` im Systembrowser.
- Die KI kann nur die 25 typisierten Tools aufrufen; kein `eval`, keine Dateisystem- oder Netzwerkzugriffe.
- SVG-Import parst nur Geometrie und Text; Skripte und externe Ressourcen werden ignoriert.
