import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import {
  CAMERA_ID,
  applyAnimatedEdit,
  clearAnimation,
  describeAnimation,
  ease,
  evaluateScene,
  lerpColor,
  moveKeyframes,
  normalizeValue,
  parseColor,
  removeKeyframes,
  sample,
  sanitizeAnimation,
  setKeyframe,
  setKeyframeEasing,
  snapTime,
  valueAt,
} from '../src/core/animation';
import { createDocument, createPrimitive } from '../src/core/factory';
import { add3D, delete3D } from '../src/core/ops';
import { parseDocument, serializeDocument } from '../src/core/serialize';
import type { Keyframe, Object3D, Scene3D } from '../src/core/types';

const k = (t: number, value: Keyframe['value'], easing: Keyframe['easing'] = 'linear'): Keyframe => ({ t, value, easing });

function sceneWithBox() {
  const doc = createDocument();
  const o = createPrimitive('box');
  o.position = [0, 0, 0];
  add3D(doc, o);
  return { doc, scene: doc.scene3d, id: o.id };
}

describe('easing', () => {
  it('fixes endpoints and orders curves', () => {
    for (const e of ['linear', 'easeIn', 'easeOut', 'easeInOut'] as const) {
      expect(ease(e, 0)).toBeCloseTo(0);
      expect(ease(e, 1)).toBeCloseTo(1);
    }
    expect(ease('linear', 0.25)).toBeCloseTo(0.25);
    expect(ease('easeIn', 0.5)).toBeLessThan(0.5);
    expect(ease('easeOut', 0.5)).toBeGreaterThan(0.5);
    expect(ease('easeInOut', 0.5)).toBeCloseTo(0.5);
    expect(ease('easeInOut', 0.25)).toBeLessThan(0.25);
    expect(ease('step', 0.99)).toBe(0);
    expect(ease('linear', 2)).toBe(1);
    expect(ease('linear', -1)).toBe(0);
  });
});

describe('colour', () => {
  it('parses hex and rgb', () => {
    expect(parseColor('#fff')).toEqual([255, 255, 255]);
    expect(parseColor('#ff000080')).toEqual([255, 0, 0]);
    expect(parseColor('rgb(10, 20, 30)')).toEqual([10, 20, 30]);
    expect(parseColor('banana')).toBeNull();
  });
  it('lerps in linear RGB', () => {
    expect(lerpColor('#000000', '#ffffff', 0)).toBe('#000000');
    expect(lerpColor('#000000', '#ffffff', 1)).toBe('#ffffff');
    // Linear midpoint 0.5 → sRGB ≈ 188 (0xbc), not 128.
    expect(lerpColor('#000000', '#ffffff', 0.5)).toBe('#bcbcbc');
    expect(lerpColor('#ff0000', '#0000ff', 0.5)).toBe('#bc00bc');
  });
  it('steps unparseable colours', () => {
    expect(lerpColor('red', '#000', 0.5)).toBe('red');
    expect(lerpColor('red', '#000', 1)).toBe('#000');
  });
});

describe('sample', () => {
  it('handles empty, clamping and single keys', () => {
    expect(sample(undefined, 1)).toBeUndefined();
    expect(sample([], 1)).toBeUndefined();
    expect(sample([k(1, 5)], 0)).toBe(5);
    expect(sample([k(1, 5)], 9)).toBe(5);
  });
  it('interpolates numbers with easing of the left key', () => {
    const tr = [k(0, 0, 'linear'), k(2, 10, 'easeIn'), k(4, 0)];
    expect(sample(tr, 1)).toBeCloseTo(5);
    expect(sample(tr, 2)).toBe(10);
    expect(sample(tr, 3)).toBeCloseTo(10 - 10 * 0.125);
    expect(sample(tr, 10)).toBe(0);
  });
  it('interpolates vectors and rotations per axis', () => {
    const tr = [k(0, [0, 0, 0]), k(1, [2, -4, Math.PI])];
    expect(sample(tr, 0.5)).toEqual([1, -2, Math.PI / 2]);
  });
  it('lerps colours and steps booleans', () => {
    expect(sample([k(0, '#000000'), k(1, '#ffffff')], 0.5)).toBe('#bcbcbc');
    const vis = [k(0, true), k(1, false)];
    expect(sample(vis, 0.99)).toBe(true);
    expect(sample(vis, 1)).toBe(false);
  });
  it('respects step easing', () => {
    const tr = [k(0, 0, 'step'), k(1, 10)];
    expect(sample(tr, 0.999)).toBe(0);
    expect(sample(tr, 1)).toBe(10);
  });
});

describe('keyframe editing', () => {
  it('adds sorted keys and replaces at the same time', () => {
    const { scene, id } = sceneWithBox();
    setKeyframe(scene, id, 'position', 2, [0, 2, 0]);
    setKeyframe(scene, id, 'position', 0, [0, 0, 0], 'linear');
    setKeyframe(scene, id, 'position', 2, [0, 3, 0]);
    const keys = scene.animation!.tracks[id]!.position!;
    expect(keys.map((x) => x.t)).toEqual([0, 2]);
    expect(keys[1].value).toEqual([0, 3, 0]);
    expect(scene.animation!.duration).toBe(5);
    setKeyframe(scene, id, 'opacity', 7.5, 0.5);
    expect(scene.animation!.duration).toBe(7.5);
  });
  it('moves keys with snapping, clamping and clash replacement', () => {
    const { scene, id } = sceneWithBox();
    setKeyframe(scene, id, 'opacity', 0, 1);
    setKeyframe(scene, id, 'opacity', 1, 0.5);
    setKeyframe(scene, id, 'opacity', 2, 0);
    const out = moveKeyframes(scene, [{ id, prop: 'opacity', t: 1 }], 0.51);
    expect(out[0].t).toBeCloseTo(snapTime(1.51, 30));
    const back = moveKeyframes(scene, out, 10);
    expect(back[0].t).toBe(5);
    const clash = moveKeyframes(scene, back, -3);
    expect(clash[0].t).toBeCloseTo(2);
    const keys = scene.animation!.tracks[id]!.opacity!;
    expect(keys.length).toBe(2);
    expect(keys[1].value).toBe(0.5);
  });
  it('removes keys, cleans empty tracks and sets easing', () => {
    const { scene, id } = sceneWithBox();
    setKeyframe(scene, id, 'metalness', 0, 0);
    setKeyframe(scene, id, 'metalness', 1, 1);
    setKeyframeEasing(scene, [{ id, prop: 'metalness', t: 0 }], 'step');
    expect(scene.animation!.tracks[id]!.metalness![0].easing).toBe('step');
    removeKeyframes(scene, [{ id, prop: 'metalness', t: 0 }, { id, prop: 'metalness', t: 1 }]);
    expect(scene.animation!.tracks[id]).toBeUndefined();
  });
  it('clears per property, per object and all', () => {
    const { scene, id } = sceneWithBox();
    setKeyframe(scene, id, 'position', 0, [0, 0, 0]);
    setKeyframe(scene, id, 'scale', 0, [1, 1, 1]);
    setKeyframe(scene, CAMERA_ID, 'fov', 0, 40);
    clearAnimation(scene, id, 'scale');
    expect(Object.keys(scene.animation!.tracks[id]!)).toEqual(['position']);
    clearAnimation(scene, id);
    expect(scene.animation!.tracks[id]).toBeUndefined();
    clearAnimation(scene);
    expect(scene.animation!.tracks).toEqual({});
  });
  it('normalises values', () => {
    expect(normalizeValue('position', [1, 2, 3])).toEqual([1, 2, 3]);
    expect(normalizeValue('position', [1, 2])).toBeNull();
    expect(normalizeValue('opacity', 3)).toBe(1);
    expect(normalizeValue('visible', 'yes')).toBeNull();
    expect(normalizeValue('color', '#fff')).toBe('#fff');
    expect(normalizeValue('fov', 500)).toBe(170);
  });
});

describe('evaluateScene', () => {
  it('evaluates objects, lights and camera and skips deleted targets', () => {
    const { doc, scene, id } = sceneWithBox();
    const light = scene.lights[0];
    setKeyframe(scene, id, 'position', 0, [0, 0, 0], 'linear');
    setKeyframe(scene, id, 'position', 2, [4, 0, 0]);
    setKeyframe(scene, id, 'color', 0, '#000000', 'linear');
    setKeyframe(scene, id, 'color', 2, '#ffffff');
    setKeyframe(scene, light.id, 'intensity', 0, 0, 'linear');
    setKeyframe(scene, light.id, 'intensity', 1, 2);
    setKeyframe(scene, CAMERA_ID, 'position', 0, [0, 1, 5], 'linear');
    setKeyframe(scene, CAMERA_ID, 'position', 2, [0, 1, 1]);
    const ov = evaluateScene(scene, 1);
    expect(ov[id].position).toEqual([2, 0, 0]);
    expect(ov[id].color).toBe('#bcbcbc');
    expect(ov[light.id].intensity).toBeCloseTo(2);
    expect(ov[CAMERA_ID].position).toEqual([0, 1, 3]);
    delete3D(doc, [id]);
    expect(evaluateScene(doc.scene3d, 1)[id]).toBeUndefined();
  });
  it('returns nothing without animation', () => {
    const { scene } = sceneWithBox();
    expect(evaluateScene(scene, 1)).toEqual({});
    expect(describeAnimation(scene)).toBe('');
  });
  it('valueAt falls back to the static value', () => {
    const { scene, id } = sceneWithBox();
    expect(valueAt(scene, id, 'opacity', 3)).toBe(1);
    expect(valueAt(scene, id, 'emissiveIntensity', 0)).toBe(0);
  });
  it('describes animation compactly', () => {
    const { scene, id } = sceneWithBox();
    setKeyframe(scene, id, 'position', 0, [0, 0, 0]);
    setKeyframe(scene, id, 'position', 1, [0, 1, 0]);
    setKeyframe(scene, CAMERA_ID, 'target', 0, [0, 0, 0]);
    const d = describeAnimation(scene);
    expect(d).toContain('5s @30fps');
    expect(d).toContain(`${id} (position×2)`);
    expect(d).toContain('camera (target×1)');
  });
});

describe('applyAnimatedEdit', () => {
  const getObj = (s: Scene3D, i: string) => s.objects[i];
  it('changes the static value when not animated and auto-key is off', () => {
    const { scene, id } = sceneWithBox();
    applyAnimatedEdit<Object3D>(scene, [id], 1, false, (o) => { o.material.opacity = 0.4; }, getObj);
    expect(scene.objects[id].material.opacity).toBe(0.4);
    expect(scene.animation).toBeUndefined();
  });
  it('auto-key writes a keyframe for the changed property only', () => {
    const { scene, id } = sceneWithBox();
    applyAnimatedEdit<Object3D>(scene, [id], 1.5, true, (o) => { o.position = [1, 2, 3]; }, getObj);
    expect(scene.animation!.tracks[id]!.position).toEqual([{ t: 1.5, value: [1, 2, 3], easing: 'easeInOut' }]);
    expect(Object.keys(scene.animation!.tracks[id]!)).toEqual(['position']);
  });
  it('edits of animated properties start from the animated value and key it', () => {
    const { scene, id } = sceneWithBox();
    setKeyframe(scene, id, 'position', 0, [0, 0, 0], 'linear');
    setKeyframe(scene, id, 'position', 2, [2, 2, 2], 'linear');
    // Change only X at t=1: Y/Z must come from the animated value (1,1).
    applyAnimatedEdit<Object3D>(scene, [id], 1, false, (o) => { const p = [...o.position] as [number, number, number]; p[0] = 5; o.position = p; }, getObj);
    const keys = scene.animation!.tracks[id]!.position!;
    expect(keys.map((x) => x.t)).toEqual([0, 1, 2]);
    expect(keys[1].value).toEqual([5, 1, 1]);
    // Static value is untouched.
    expect(scene.objects[id].position).toEqual([0, 0, 0]);
  });
  it('is a no-op for the document when nothing changes (immer)', () => {
    const { doc, id } = sceneWithBox();
    const next = produce(doc, (d) => applyAnimatedEdit<Object3D>(d.scene3d, [id], 1, true, () => {}, getObj));
    expect(next).toBe(doc);
  });
});

describe('serialization', () => {
  it('round-trips animation', () => {
    const { doc, id } = sceneWithBox();
    setKeyframe(doc.scene3d, id, 'position', 0, [0, 0, 0], 'easeOut');
    setKeyframe(doc.scene3d, id, 'visible', 1, false, 'step');
    setKeyframe(doc.scene3d, CAMERA_ID, 'fov', 2, 30);
    doc.scene3d.animation!.loop = false;
    const back = parseDocument(serializeDocument(doc));
    expect(back.scene3d.animation).toEqual(doc.scene3d.animation);
  });
  it('loads old files without animation and drops broken tracks', () => {
    const { doc, id } = sceneWithBox();
    const raw = JSON.parse(serializeDocument(doc));
    expect(parseDocument(JSON.stringify(raw)).scene3d.animation).toBeUndefined();
    raw.scene3d.animation = {
      duration: -1,
      fps: 'x',
      tracks: {
        ghost: { position: [{ t: 0, value: [0, 0, 0] }] },
        [id]: { position: [{ t: 1, value: [1, 1, 1], easing: 'bogus' }, { t: 0, value: 'nope' }], fov: [{ t: 0, value: 3 }] },
      },
    };
    const a = parseDocument(JSON.stringify(raw)).scene3d.animation!;
    expect(a.duration).toBe(5);
    expect(a.fps).toBe(30);
    expect(Object.keys(a.tracks)).toEqual([id]);
    expect(a.tracks[id]).toEqual({ position: [{ t: 1, value: [1, 1, 1], easing: 'linear' }] });
  });
  it('sanitize tolerates garbage', () => {
    const s = { ...sceneWithBox().scene, animation: 'x' as any };
    sanitizeAnimation(s);
    expect(s.animation).toBeUndefined();
  });
});

import { describeContext, executeActions, toolHooks } from '../src/ai/tools';

describe('AI animation tools', () => {
  it('animate, add_keyframe, set_animation, clear_animation', () => {
    const { doc, id } = sceneWithBox();
    const light = doc.scene3d.lights[0].id;
    const res = executeActions(doc, [
      { tool: 'animate', args: { id, property: 'position', keyframes: [{ t: 0, value: [0, 0, 0] }, { t: 2, value: [0, 3, 0], easing: 'easeOut' }] } },
      { tool: 'add_keyframe', args: { id, property: 'rotation', t: 1, value: [0, 90, 0] } },
      { tool: 'add_keyframe', args: { id: 'camera', property: 'fov', t: 1, value: 30 } },
      { tool: 'add_keyframe', args: { id: light, property: 'intensity', t: 0, value: 3 } },
      { tool: 'set_animation', args: { duration: 8, fps: 24, loop: false } },
      { tool: 'add_keyframe', args: { id, property: 'intensity', t: 0, value: 1 } },
      { tool: 'add_keyframe', args: { id, property: 'position', t: 0, value: 'x' } },
      { tool: 'add_keyframe', args: { id: 'nope', property: 'position', t: 0, value: [0, 0, 0] } },
    ]);
    expect(res.results.map((r) => r.ok)).toEqual([true, true, true, true, true, false, false, false]);
    const a = doc.scene3d.animation!;
    expect(a).toMatchObject({ duration: 8, fps: 24, loop: false });
    expect((a.tracks[id]!.rotation![0].value as number[])[1]).toBeCloseTo(Math.PI / 2);
    expect(a.tracks[CAMERA_ID]!.fov![0].value).toBe(30);
    const ctx = describeContext(doc, []);
    expect(ctx).toContain('Animation: 8s @24fps');
    expect(ctx).toContain('Kamera-id: camera');
    executeActions(doc, [{ tool: 'clear_animation', args: { id, property: 'rotation' } }]);
    expect(a.tracks[id]!.rotation).toBeUndefined();
    executeActions(doc, [{ tool: 'clear_animation', args: {} }]);
    expect(a.tracks).toEqual({});
  });
  it('play_animation calls the registered hook', async () => {
    const { doc } = sceneWithBox();
    let played = 0;
    toolHooks.playAnimation = () => played++;
    const res = executeActions(doc, [{ tool: 'play_animation', args: {} }]);
    expect(res.results[0].ok).toBe(true);
    await new Promise((r) => setTimeout(r, 5));
    expect(played).toBe(1);
    toolHooks.playAnimation = undefined;
  });
});
