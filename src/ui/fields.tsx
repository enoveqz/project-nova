import { useEffect, useRef, useState, type ReactNode } from 'react';

/** Numeric input: type + Enter, arrow keys (Shift = ×10), or drag the label to scrub. */
export function NumberField({
  label,
  value,
  onChange,
  step = 1,
  min,
  max,
  suffix,
  precision = 1,
  title,
}: {
  label: ReactNode;
  value: number | null;
  onChange: (v: number, scrubbing?: boolean) => void;
  step?: number;
  min?: number;
  max?: number;
  suffix?: string;
  precision?: number;
  title?: string;
}) {
  const fmt = (v: number | null) => (v === null ? '' : String(Math.round(v * 10 ** precision) / 10 ** precision));
  const [text, setText] = useState(fmt(value));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(fmt(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const clamp = (v: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v));
  const commit = (raw: string) => {
    // Allow simple arithmetic such as "120+16" or "200/2".
    const v = evalArithmetic(raw);
    if (Number.isFinite(v)) onChange(clamp(v));
    else setText(fmt(value));
  };
  const onScrub = (e: React.PointerEvent) => {
    if (value === null) return;
    e.preventDefault();
    const startX = e.clientX;
    const start = value;
    const move = (ev: PointerEvent) => {
      const d = (ev.clientX - startX) * step * (ev.shiftKey ? 10 : 1);
      onChange(clamp(start + d), true);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  return (
    <label className="num-field" title={title}>
      <span className="num-label" onPointerDown={onScrub}>
        {label}
      </span>
      <input
        value={text}
        placeholder={value === null ? 'Gemischt' : ''}
        onFocus={(e) => {
          focused.current = true;
          e.target.select();
        }}
        onBlur={(e) => {
          focused.current = false;
          commit(e.target.value);
        }}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') {
            setText(fmt(value));
            (e.target as HTMLInputElement).blur();
          }
          if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && value !== null) {
            e.preventDefault();
            const v = clamp(value + (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1));
            onChange(v);
            setText(fmt(v));
          }
        }}
      />
      {suffix && <span className="num-suffix">{suffix}</span>}
    </label>
  );
}

export function ColorField({ value, onChange, label }: { value: string; onChange: (v: string) => void; label?: string }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const hex = toHex(value);
  return (
    <div className="color-field">
      <label className="swatch" style={{ background: value }} title="Farbe wählen">
        <input type="color" value={hex} onChange={(e) => onChange(e.target.value)} />
      </label>
      <input
        className="hex"
        value={text}
        aria-label={label ?? 'Farbe'}
        onChange={(e) => setText(e.target.value)}
        onBlur={(e) => {
          const v = e.target.value.trim();
          if (isColor(v)) onChange(v.startsWith('#') || !/^[0-9a-f]{3,8}$/i.test(v) ? v : '#' + v);
          else setText(value);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        }}
      />
    </div>
  );
}

export function isColor(v: string) {
  if (/^#?([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v)) return true;
  if (typeof CSS !== 'undefined' && CSS.supports) return CSS.supports('color', v);
  return false;
}

/** Best-effort conversion of any CSS colour to #rrggbb for <input type=color>. */
export function toHex(c: string): string {
  if (/^#[0-9a-f]{6}$/i.test(c)) return c;
  if (/^#[0-9a-f]{3}$/i.test(c)) return '#' + c.slice(1).split('').map((x) => x + x).join('');
  if (/^#[0-9a-f]{8}$/i.test(c)) return c.slice(0, 7);
  try {
    const ctx = document.createElement('canvas').getContext('2d');
    if (ctx) {
      ctx.fillStyle = c;
      const v = ctx.fillStyle;
      if (v.startsWith('#')) return v;
      const m = v.match(/\d+/g);
      if (m) return '#' + m.slice(0, 3).map((x) => Number(x).toString(16).padStart(2, '0')).join('');
    }
  } catch {
    /* ignore */
  }
  return '#000000';
}

export function Select<T extends string>({ value, options, onChange, title }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; title?: string }) {
  return (
    <select className="select" value={value} title={title} onChange={(e) => onChange(e.target.value as T)}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function Section({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="prop-section">
      <div className="section-head">
        <span className="section-title">{title}</span>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function Slider({ value, min, max, step, onChange, label }: { value: number; min: number; max: number; step: number; onChange: (v: number) => void; label: string }) {
  return (
    <label className="slider-row">
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(parseFloat(e.target.value))} />
      <span className="slider-val">{Math.round(value * 100) / 100}</span>
    </label>
  );
}

/** Evaluates + - * / and parentheses without eval (CSP-safe). Returns NaN on error. */
export function evalArithmetic(src: string): number {
  const t = src.replace(/,/g, '.').match(/\d*\.?\d+(?:e[-+]?\d+)?|[-+*/()]/gi);
  if (!t || t.join('') !== src.replace(/\s+/g, '').replace(/,/g, '.')) return NaN;
  let i = 0;
  const expr = (): number => {
    let v = term();
    while (t[i] === '+' || t[i] === '-') v = t[i++] === '+' ? v + term() : v - term();
    return v;
  };
  const term = (): number => {
    let v = factor();
    while (t[i] === '*' || t[i] === '/') v = t[i++] === '*' ? v * factor() : v / factor();
    return v;
  };
  const factor = (): number => {
    const tok = t[i++];
    if (tok === '-') return -factor();
    if (tok === '+') return factor();
    if (tok === '(') {
      const v = expr();
      if (t[i++] !== ')') return NaN;
      return v;
    }
    return parseFloat(tok);
  };
  const v = expr();
  return i === t.length ? v : NaN;
}
