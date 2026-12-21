// "◆" keyframe toggle used next to animatable 3D properties in the inspector.
// Filled = keyframe at the playhead, outlined accent = property is animated.

import { CAMERA_ID, TIME_EPS, removeKeyframes, setKeyframe, valueAt } from '../core/animation';
import type { AnimProperty, KeyValue } from '../core/types';
import { cameraProbe, useAnim } from '../store/anim';
import { useEditor } from '../store/editor';

/** Playhead time for inspector display (frozen while playing to avoid re-rendering every frame). */
export const useInspectorTime = () => useAnim((s) => (s.playing ? s.playStart : s.time));

export function KeyButton({ ids, prop, props, title }: { ids: string[]; prop?: AnimProperty; props?: AnimProperty[]; title?: string }) {
  const list = props ?? (prop ? [prop] : []);
  const t = useInspectorTime();
  const tracks = useEditor((s) => s.doc.scene3d.animation?.tracks);
  const first = ids[0];
  const keys = list.map((p) => tracks?.[first]?.[p]);
  const animated = keys.some((k) => k && k.length);
  const onKey = keys.some((k) => k?.some((x) => Math.abs(x.t - t) < TIME_EPS));
  const click = () => {
    const time = useAnim.getState().time;
    const s = useEditor.getState();
    const scene = s.doc.scene3d;
    const exists = list.some((p) => scene.animation?.tracks[first]?.[p]?.some((x) => Math.abs(x.t - time) < TIME_EPS));
    if (exists) {
      s.apply('Keyframe entfernen', (d) => removeKeyframes(d.scene3d, ids.flatMap((id) => list.map((p) => ({ id, prop: p, t: time })))));
      return;
    }
    const live = ids.includes(CAMERA_ID) ? cameraProbe.get?.() : null;
    s.apply('Keyframe setzen', (d) => {
      for (const id of ids)
        for (const p of list) {
          const v: KeyValue | undefined = id === CAMERA_ID && live && p in live ? (live as any)[p] : valueAt(d.scene3d, id, p, time);
          if (v !== undefined) setKeyframe(d.scene3d, id, p, time, v);
        }
    });
  };
  return (
    <button
      type="button"
      className={`key-btn ${onKey ? 'on' : animated ? 'animated' : ''}`}
      data-testid={`key-${list.join('-')}`}
      title={title ?? (onKey ? 'Keyframe entfernen' : 'Keyframe an der aktuellen Zeit setzen')}
      onClick={click}
    >
      ◆
    </button>
  );
}
