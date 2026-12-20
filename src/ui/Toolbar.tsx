import { useEditor, type Tool } from '../store/editor';
import { Icon, type IconName } from './icons';
import { pickAndImportImage } from './actions';

const TOOLS: { tool: Tool; icon: IconName; label: string; key: string }[] = [
  { tool: 'select', icon: 'select', label: 'Auswählen', key: 'V' },
  { tool: 'hand', icon: 'hand', label: 'Hand', key: 'H' },
  { tool: 'frame', icon: 'frame', label: 'Frame', key: 'F' },
  { tool: 'rect', icon: 'rect', label: 'Rechteck', key: 'R' },
  { tool: 'ellipse', icon: 'ellipse', label: 'Ellipse', key: 'O' },
  { tool: 'polygon', icon: 'polygon', label: 'Polygon', key: 'Y' },
  { tool: 'star', icon: 'star', label: 'Stern', key: 'S' },
  { tool: 'line', icon: 'line', label: 'Linie', key: 'L' },
  { tool: 'pen', icon: 'pen', label: 'Zeichenstift', key: 'P' },
  { tool: 'text', icon: 'text', label: 'Text', key: 'T' },
];

export const TOOL_KEYS: Record<string, Tool> = Object.fromEntries(TOOLS.map((t) => [t.key.toLowerCase(), t.tool]));

export function Toolbar() {
  const tool = useEditor((s) => s.tool);
  const setTool = useEditor((s) => s.setTool);
  return (
    <div className="toolbar glass" role="toolbar" aria-label="Werkzeuge">
      {TOOLS.map((t, i) => (
        <span key={t.tool} style={{ display: 'contents' }}>
          {(i === 2 || i === 8) && <span className="toolbar-sep" />}
          <button className={`tool-btn ${tool === t.tool ? 'active' : ''}`} onClick={() => setTool(t.tool)} title={`${t.label} (${t.key})`} aria-pressed={tool === t.tool}>
            <Icon name={t.icon} size={18} />
          </button>
        </span>
      ))}
      <span className="toolbar-sep" />
      <button className="tool-btn" onClick={pickAndImportImage} title="Bild oder SVG importieren (Strg+Umschalt+K)">
        <Icon name="image" size={18} />
      </button>
    </div>
  );
}
