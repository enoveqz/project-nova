// Non-undoable UI state of the 3D timeline: playhead, playback, auto-key and
// keyframe selection. Keyframe *edits* go through the editor store (undoable).

import { create } from 'zustand';
import { toolHooks } from '../ai/tools';
import type { KeyRef } from '../core/animation';
import { useEditor } from './editor';

export interface AnimState {
  time: number;
  playing: boolean;
  /** Time at which playback started (inspector shows this while playing). */
  playStart: number;
  autoKey: boolean;
  timelineOpen: boolean;
  selectedKeys: KeyRef[];
  /** True while a gizmo drag is in progress (driver must not override). */
  dragging: boolean;
  play: () => void;
  pause: () => void;
  togglePlay: () => void;
  stop: () => void;
  setTime: (t: number) => void;
  setAutoKey: (v: boolean) => void;
  setTimelineOpen: (v: boolean) => void;
  setSelectedKeys: (k: KeyRef[]) => void;
  setDragging: (v: boolean) => void;
}

/** Live camera access, registered by the 3D viewport (for "key camera"). */
export const cameraProbe: { get: (() => { position: [number, number, number]; target: [number, number, number]; fov: number }) | null } = { get: null };

const anim = () => {
  const a = useEditor.getState().doc.scene3d.animation;
  return { duration: a?.duration ?? 5, loop: a?.loop ?? true };
};

let raf = 0;
let last = 0;

function tick(now: number) {
  const s = useAnim.getState();
  if (!s.playing) return;
  const dt = Math.min(0.25, (now - last) / 1000); // clamp after stalls (hidden window)
  last = now;
  const { duration, loop } = anim();
  let t = s.time + dt;
  if (t >= duration) {
    if (loop && duration > 0) t = t % duration;
    else {
      useAnim.setState({ time: duration, playing: false });
      return;
    }
  }
  useAnim.setState({ time: t });
  raf = requestAnimationFrame(tick);
}

export const useAnim = create<AnimState>((set, get) => ({
  time: 0,
  playing: false,
  playStart: 0,
  autoKey: false,
  timelineOpen: true,
  selectedKeys: [],
  dragging: false,
  play: () => {
    if (get().playing) return;
    const { duration } = anim();
    const start = get().time >= duration - 1e-6 ? 0 : get().time;
    set({ playing: true, time: start, playStart: start });
    last = performance.now();
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(tick);
  },
  pause: () => {
    cancelAnimationFrame(raf);
    set({ playing: false });
  },
  togglePlay: () => (get().playing ? get().pause() : get().play()),
  stop: () => {
    cancelAnimationFrame(raf);
    set({ playing: false, time: 0 });
  },
  setTime: (t) => set({ time: Math.max(0, Math.min(anim().duration, t)) }),
  setAutoKey: (autoKey) => set({ autoKey }),
  setTimelineOpen: (timelineOpen) => set({ timelineOpen }),
  setSelectedKeys: (selectedKeys) => set({ selectedKeys }),
  setDragging: (dragging) => set({ dragging }),
}));

// Reset the playhead when another document is loaded.
useEditor.subscribe((s, prev) => {
  if (s.doc.id !== prev.doc.id) {
    useAnim.getState().stop();
    useAnim.setState({ selectedKeys: [] });
  }
});

// The AI tool "play_animation" switches to 3D and starts playback.
toolHooks.playAnimation = () => {
  useEditor.getState().setMode('3d');
  useAnim.getState().play();
};
