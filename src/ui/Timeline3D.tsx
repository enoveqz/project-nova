// Keyframe timeline docked under the 3D viewport.
// Playhead/playback/selection are UI state (store/anim); keyframe edits go
// through the undoable editor store.

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CAMERA_ID,
  EASINGS,
  EASING_LABELS,
  PROP_LABELS,
  TIME_EPS,
  animatedTargets,
  ensureAnimation,
  findKeyframe,
  moveKeyframes,
  removeKeyframes,
  sameKey,
  setKeyframe,
  setKeyframeEasing,
  snapTime,
  targetName,
  type KeyRef,
} from '../core/animation';
import type { AnimProperty, Easing, Keyframe, Scene3D } from '../core/types';
import { cameraProbe, useAnim } from '../store/anim';
import { useEditor } from '../store/editor';
import { NumberField } from './fields';
import { Icon } from './icons';

// Which part of the 3D workspace received the last pointer-down (for Space/Delete).
let focusZone: 'stage' | 'timeline' | null = 'stage';

const pct = (t: number, duration: number) => `${(Math.min(duration, Math.max(0, t)) / (duration || 1)) * 100}%`;

/** The first lane: all lanes share its geometry. Resolve once per gesture (diamonds re-mount while dragging). */
const laneOf = (el: Element | null) => el?.closest('.tl-content')?.querySelector('.tl-lane-inner') ?? null;

/** Converts a pointer x to a time using the lane geometry. */
function timeFromX(clientX: number, lane: Element | null, duration: number, fps: number) {
  if (!lane) return 0;
  const r = lane.getBoundingClientRect();
  const t = ((clientX - r.left) / Math.max(1, r.width)) * duration;
  return Math.min(duration, Math.max(0, snapTime(t, fps)));
}

export function Timeline3D({ onExport }: { onExport?: () => void }) {
  const open = useAnim((s) => s.timelineOpen);
  const autoKey = useAnim((s) => s.autoKey);
  const scene = useEditor((s) => s.doc.scene3d);
  const sel = useEditor((s) => s.selection3d);
  const anim = scene.animation;
  const duration = anim?.duration ?? 5;
  const fps = anim?.fps ?? 30;
  const loop = anim?.loop ?? true;
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  // Keyboard: Space = play/pause, Delete = remove selected keys, ←/→ = frame step.
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const el = e.target as HTMLElement | null;
      focusZone = el?.closest?.('.timeline3d') ? 'timeline' : el?.closest?.('.viewport3d-stage') ? 'stage' : null;
    };
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.('input,textarea,select,[contenteditable=true]')) return;
      if (useEditor.getState().mode !== '3d' || !focusZone) return;
      const a = useAnim.getState();
      if (e.code === 'Space' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        e.stopImmediatePropagation();
        a.togglePlay();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && focusZone === 'timeline' && a.selectedKeys.length) {
        e.preventDefault();
        e.stopImmediatePropagation();
        const keys = a.selectedKeys;
        useEditor.getState().apply('Keyframes löschen', (d) => removeKeyframes(d.scene3d, keys));
        a.setSelectedKeys([]);
      } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && focusZone === 'timeline') {
        e.preventDefault();
        e.stopImmediatePropagation();
        const f = useEditor.getState().doc.scene3d.animation?.fps ?? 30;
        a.pause();
        a.setTime(snapTime(a.time + (e.key === 'ArrowRight' ? 1 : -1) / f, f));
      }
    };
    focusZone = 'stage';
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
      useAnim.getState().pause();
    };
  }, []);

  const setAnim = (label: string, fn: (a: NonNullable<Scene3D['animation']>) => void, key: string) =>
    useEditor.getState().apply(label, (d) => fn(ensureAnimation(d.scene3d)), key);

  const keyCamera = () => {
    const live = cameraProbe.get?.();
    if (!live) return;
    const t = useAnim.getState().time;
    useEditor.getState().apply('Kamera-Keyframe', (d) => {
      setKeyframe(d.scene3d, CAMERA_ID, 'position', t, live.position);
      setKeyframe(d.scene3d, CAMERA_ID, 'target', t, live.target);
    });
  };

  // Rows: camera (if animated), animated + selected objects in scene order, animated lights.
  const rows = useMemo(() => {
    const animated = new Set(animatedTargets(scene));
    const ids: string[] = [];
    if (animated.has(CAMERA_ID)) ids.push(CAMERA_ID);
    for (const id of scene.order) if (animated.has(id) || sel.includes(id)) ids.push(id);
    for (const l of scene.lights) if (animated.has(l.id)) ids.push(l.id);
    return ids;
  }, [scene, sel]);

  const selectedKeys = useAnim((s) => s.selectedKeys);
  const ticks = useMemo(() => {
    const step = duration <= 2 ? 0.25 : duration <= 12 ? 1 : duration <= 40 ? 5 : 10;
    const out: number[] = [];
    for (let t = 0; t <= duration + 1e-9; t += step) out.push(Math.round(t * 1000) / 1000);
    return out;
  }, [duration]);

  const scrub = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const lane = laneOf(e.currentTarget as HTMLElement);
    const a = useAnim.getState();
    a.pause();
    if (!e.shiftKey) a.setSelectedKeys([]);
    a.setTime(timeFromX(e.clientX, lane, duration, fps));
    const move = (ev: PointerEvent) => useAnim.getState().setTime(timeFromX(ev.clientX, lane, duration, fps));
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const onKeyDown = (e: React.PointerEvent, refs: KeyRef[]) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const a = useAnim.getState();
    let selection = a.selectedKeys;
    const isSel = refs.every((r) => selection.some((s) => sameKey(s, r)));
    if (e.shiftKey) selection = isSel ? selection.filter((s) => !refs.some((r) => sameKey(s, r))) : [...selection, ...refs];
    else if (!isSel) selection = refs;
    a.setSelectedKeys(selection);
    if (e.shiftKey) return;
    const lane = laneOf(e.currentTarget as HTMLElement);
    const startT = timeFromX(e.clientX, lane, duration, fps);
    let started = false;
    let result = selection;
    const ed = useEditor.getState();
    const move = (ev: PointerEvent) => {
      const dt = timeFromX(ev.clientX, lane, duration, fps) - startT;
      if (!started) {
        if (Math.abs(dt) < 1e-6) return;
        started = true;
        ed.begin();
      }
      useEditor.getState().previewFromBase((d) => {
        result = moveKeyframes(d.scene3d, selection, dt);
      });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (started) {
        useEditor.getState().commit('Keyframes verschieben');
        useAnim.getState().setSelectedKeys(result);
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const onKeyContext = (e: React.MouseEvent, refs: KeyRef[]) => {
    e.preventDefault();
    e.stopPropagation();
    const a = useAnim.getState();
    if (!refs.every((r) => a.selectedKeys.some((s) => sameKey(s, r)))) a.setSelectedKeys(refs);
    setMenu({ x: e.clientX, y: e.clientY });
  };

  const setEasing = (easing: Easing) => {
    const keys = useAnim.getState().selectedKeys;
    useEditor.getState().apply('Easing ändern', (d) => setKeyframeEasing(d.scene3d, keys, easing));
    setMenu(null);
  };
  const deleteSelected = () => {
    const keys = useAnim.getState().selectedKeys;
    useEditor.getState().apply('Keyframes löschen', (d) => removeKeyframes(d.scene3d, keys));
    useAnim.getState().setSelectedKeys([]);
    setMenu(null);
  };
  const menuEasing = selectedKeys.length ? findKeyframe(scene, selectedKeys[0])?.easing : undefined;

  const toggleRow = (id: string) => {
    const next = new Set(collapsed);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setCollapsed(next);
  };

  return (
    <div className={`timeline3d glass ${open ? '' : 'collapsed'}`} data-testid="timeline3d">
      <div className="tl-bar">
        <button className="tl-btn" onClick={() => useAnim.getState().setTimelineOpen(!open)} title={open ? 'Zeitleiste einklappen' : 'Zeitleiste ausklappen'}>
          <Icon name={open ? 'chevronDown' : 'chevron'} size={14} />
        </button>
        <PlayButton />
        <button className="tl-btn" data-testid="tl-stop" onClick={() => useAnim.getState().stop()} title="Stopp (zurück auf 0)">
          <svg width={12} height={12} viewBox="0 0 12 12"><rect x={2} y={2} width={8} height={8} rx={1.5} fill="currentColor" /></svg>
        </button>
        <TimeDisplay duration={duration} fps={fps} />
        <span className="tl-sep" />
        <button
          className={`tl-btn text ${autoKey ? 'rec' : ''}`}
          data-testid="tl-autokey"
          onClick={() => useAnim.getState().setAutoKey(!autoKey)}
          title="Auto-Key: Änderungen im Inspektor oder per Gizmo setzen automatisch Keyframes"
        >
          <span className="rec-dot" /> Auto-Key
        </button>
        <button className="tl-btn text" onClick={keyCamera} title="Aktuelle Kameraansicht als Keyframe setzen">
          ◆ Kamera
        </button>
        <span className="grow" />
        {open && (
          <>
            <div className="tl-field">
              <NumberField label="Dauer" value={duration} step={0.1} precision={2} min={0.1} max={600} suffix="s" onChange={(v) => setAnim('Animationsdauer', (a) => { a.duration = v; }, 'anim-dur')} />
            </div>
            <div className="tl-field">
              <NumberField label="FPS" value={fps} step={1} precision={0} min={1} max={120} onChange={(v) => setAnim('Bildrate', (a) => { a.fps = Math.round(v); }, 'anim-fps')} />
            </div>
            <button className={`tl-btn text ${loop ? 'active' : ''}`} onClick={() => setAnim('Schleife', (a) => { a.loop = !loop; }, 'anim-loop')} title="Endlosschleife">
              ⟲ Schleife
            </button>
            {onExport && (
              <button className="tl-btn text" onClick={onExport} title="Alle Frames als PNG-Sequenz (ZIP) exportieren">
                <Icon name="download" size={14} /> PNG-Sequenz
              </button>
            )}
          </>
        )}
      </div>
      {open && (
        <div className="tl-body">
          <div className="tl-content">
            <div className="tl-row tl-ruler-row">
              <div className="tl-label tl-muted">{rows.length ? 'Ebenen' : ''}</div>
              <div className="tl-lane tl-ruler" onPointerDown={scrub} data-testid="tl-ruler">
                <div className="tl-lane-inner">
                  {ticks.map((t) => (
                    <span key={t} className={`tl-tick ${t > duration * 0.97 ? 'end' : ''}`} style={{ left: pct(t, duration) }}>
                      {Number.isInteger(t) ? `${t}s` : ''}
                    </span>
                  ))}
                </div>
              </div>
            </div>
            {!rows.length && (
              <div className="tl-empty">Wähle ein 3D-Objekt und klicke im Inspektor auf ◆, um einen Keyframe zu setzen – oder schalte Auto-Key ein.</div>
            )}
            {rows.map((id) => {
              const tracks = scene.animation?.tracks[id] ?? {};
              const props = Object.keys(tracks) as AnimProperty[];
              const isOpen = !collapsed.has(id);
              const times = uniqueTimes(props.flatMap((p) => tracks[p] ?? []));
              const isSelObj = sel.includes(id);
              return (
                <div key={id} className="tl-group">
                  <div className={`tl-row tl-target ${isSelObj ? 'selected' : ''}`}>
                    <div className="tl-label" onClick={() => scene.objects[id] && useEditor.getState().setSelection3d([id])}>
                      <button className="tl-caret" onClick={(e) => { e.stopPropagation(); toggleRow(id); }} disabled={!props.length}>
                        <Icon name={isOpen && props.length ? 'chevronDown' : 'chevron'} size={12} />
                      </button>
                      <span className="tl-name">{targetName(scene, id)}</span>
                    </div>
                    <div className="tl-lane" onPointerDown={scrub}>
                      <div className="tl-lane-inner">
                        {times.map((t, i) => {
                          const refs = props.flatMap((p) => (tracks[p]?.some((k) => Math.abs(k.t - t) < TIME_EPS) ? [{ id, prop: p, t }] : []));
                          const on = refs.every((r) => selectedKeys.some((s) => sameKey(s, r)));
                          return (
                            <Diamond
                              key={i}
                              t={t}
                              duration={duration}
                              summary
                              selected={on}
                              onPointerDown={(e) => onKeyDown(e, refs)}
                              onContextMenu={(e) => onKeyContext(e, refs)}
                              onDoubleClick={() => useAnim.getState().setTime(t)}
                            />
                          );
                        })}
                      </div>
                    </div>
                  </div>
                  {isOpen &&
                    props.map((p) => (
                      <div key={p} className="tl-row tl-prop">
                        <div className="tl-label tl-muted">{PROP_LABELS[p]}</div>
                        <div className="tl-lane" onPointerDown={scrub}>
                          <div className="tl-lane-inner">
                            {(tracks[p] ?? []).map((k: Keyframe, i) => {
                              const ref = { id, prop: p, t: k.t };
                              return (
                                <Diamond
                                  key={i}
                                  t={k.t}
                                  duration={duration}
                                  easing={k.easing}
                                  selected={selectedKeys.some((s) => sameKey(s, ref))}
                                  testId={`kf-${id}-${p}`}
                                  onPointerDown={(e) => onKeyDown(e, [ref])}
                                  onContextMenu={(e) => onKeyContext(e, [ref])}
                                  onDoubleClick={() => useAnim.getState().setTime(k.t)}
                                />
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    ))}
                </div>
              );
            })}
            <Playhead duration={duration} />
          </div>
        </div>
      )}
      {menu && (
        <>
          <div className="ctx-backdrop" onPointerDown={() => setMenu(null)} onContextMenu={(e) => { e.preventDefault(); setMenu(null); }} />
          <div className="ctx-menu glass tl-menu" style={{ left: menu.x, top: Math.min(menu.y, window.innerHeight - 260) }}>
            <div className="tl-menu-title">Easing bis zum nächsten Keyframe</div>
            {EASINGS.map((e) => (
              <button key={e} className={menuEasing === e ? 'active' : ''} onClick={() => setEasing(e)}>
                <EaseCurve e={e} /> {EASING_LABELS[e]}
              </button>
            ))}
            <div className="tl-menu-sep" />
            <button onClick={() => { const k = useAnim.getState().selectedKeys[0]; if (k) useAnim.getState().setTime(k.t); setMenu(null); }}>
              Zum Keyframe springen
            </button>
            <button className="danger" onClick={deleteSelected}>
              Löschen <kbd>Entf</kbd>
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function uniqueTimes(keys: Keyframe[]) {
  const out: number[] = [];
  for (const k of [...keys].sort((a, b) => a.t - b.t)) if (!out.length || Math.abs(out[out.length - 1] - k.t) >= TIME_EPS) out.push(k.t);
  return out;
}

function Diamond(props: {
  t: number;
  duration: number;
  selected: boolean;
  summary?: boolean;
  easing?: Easing;
  testId?: string;
  onPointerDown: (e: React.PointerEvent) => void;
  onContextMenu: (e: React.MouseEvent) => void;
  onDoubleClick: () => void;
}) {
  return (
    <span
      className={`tl-key ${props.selected ? 'selected' : ''} ${props.summary ? 'summary' : ''} ${props.easing === 'step' ? 'step' : ''}`}
      style={{ left: pct(props.t, props.duration) }}
      data-testid={props.testId}
      title={`${props.t.toFixed(2)} s${props.easing ? ' · ' + EASING_LABELS[props.easing] : ''}`}
      onPointerDown={props.onPointerDown}
      onContextMenu={props.onContextMenu}
      onDoubleClick={props.onDoubleClick}
    />
  );
}

function PlayButton() {
  const playing = useAnim((s) => s.playing);
  return (
    <button className={`tl-btn ${playing ? 'active' : ''}`} data-testid="tl-play" onClick={() => useAnim.getState().togglePlay()} title={playing ? 'Pause (Leertaste)' : 'Abspielen (Leertaste)'}>
      {playing ? (
        <svg width={12} height={12} viewBox="0 0 12 12"><rect x={2} y={1.5} width={3} height={9} rx={1} fill="currentColor" /><rect x={7} y={1.5} width={3} height={9} rx={1} fill="currentColor" /></svg>
      ) : (
        <svg width={12} height={12} viewBox="0 0 12 12"><path d="M3 1.8v8.4a.6.6 0 00.9.5l7-4.2a.6.6 0 000-1L3.9 1.3a.6.6 0 00-.9.5z" fill="currentColor" /></svg>
      )}
    </button>
  );
}

function TimeDisplay({ duration, fps }: { duration: number; fps: number }) {
  const time = useAnim((s) => s.time);
  return (
    <span className="tl-time" data-testid="tl-time">
      {time.toFixed(2)} s <span className="tl-muted">/ {duration.toFixed(2)} s · F {Math.round(time * fps)}</span>
    </span>
  );
}

function Playhead({ duration }: { duration: number }) {
  const time = useAnim((s) => s.time);
  return <div className="tl-playhead" style={{ ['--p' as any]: Math.min(1, Math.max(0, time / (duration || 1))) }} />;
}

function EaseCurve({ e }: { e: Easing }) {
  const d: Record<Easing, string> = {
    linear: 'M2 12L12 2',
    easeIn: 'M2 12C8 12 11 7 12 2',
    easeOut: 'M2 12C3 7 6 2 12 2',
    easeInOut: 'M2 12C7 12 7 2 12 2',
    step: 'M2 12H12V2',
  };
  return (
    <svg width={14} height={14} viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round">
      <path d={d[e]} />
    </svg>
  );
}
