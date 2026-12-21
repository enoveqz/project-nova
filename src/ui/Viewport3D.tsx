import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { ContactShadows, GizmoHelper, GizmoViewport, Grid, OrbitControls, TransformControls, useGLTF } from '@react-three/drei';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { CAMERA_ID, applyAnimatedEdit, evaluateScene, getBaseValue } from '../core/animation';
import { createPrimitive, uid } from '../core/factory';
import { add3D } from '../core/ops';
import type { AnimProperty, Asset, KeyValue, Light3D, Object3D, Primitive3D, Scene3D } from '../core/types';
import { base64ToBytes, bytesToBase64, createZip } from '../core/zip';
import { pickFile, readAsDataUrl, saveFile } from '../platform';
import { cameraProbe, useAnim } from '../store/anim';
import { useEditor } from '../store/editor';
import { Timeline3D } from './Timeline3D';
import { deleteSelection, duplicateSelection, placeRenderIn2D } from './actions';
import { Icon } from './icons';

type TMode = 'translate' | 'rotate' | 'scale';

// Shared handle to the live scene for exporters.
const sceneRef: {
  scene: THREE.Scene | null;
  gl: THREE.WebGLRenderer | null;
  camera: THREE.Camera | null;
  objects: Map<string, THREE.Object3D>;
  lights: Map<string, THREE.Light>;
  /** Bumped whenever an object/light registers, so the animation driver re-applies. */
  version: number;
  /** Applies the animation state at time t to the live scene (set by the driver). */
  applyAt: ((t: number) => void) | null;
  /** Forces the driver to re-apply on the next frame. */
  invalidate: (() => void) | null;
} = {
  scene: null,
  gl: null,
  camera: null,
  objects: new Map(),
  lights: new Map(),
  version: 0,
  applyAt: null,
  invalidate: null,
};

if (typeof window !== 'undefined') (window as any).__nova3d = sceneRef; // dev/E2E hook

/** Renders every frame of the animation and saves them as a ZIP of PNGs. */
export async function exportFrameSequence() {
  const { gl, scene: sc, camera, applyAt } = sceneRef;
  const st = useEditor.getState();
  const anim = st.doc.scene3d.animation;
  if (!gl || !sc || !camera || !applyAt) return;
  if (!anim || !Object.keys(anim.tracks).length) return st.notify('Keine Animation vorhanden – setze zuerst Keyframes.', 'error');
  useAnim.getState().pause();
  const count = Math.max(1, Math.round(anim.duration * anim.fps));
  if (count > 1800) return st.notify('Zu viele Frames (max. 1800). Verringere Dauer oder FPS.', 'error');
  const hidden: THREE.Object3D[] = [];
  sc.traverse((o) => {
    // Editor helpers incl. the transform gizmo (added to the scene by three.js itself).
    if ((o.userData.helper || (o as any).isTransformControls || (o as any).isTransformControlsRoot) && o.visible) {
      o.visible = false;
      hidden.push(o);
    }
  });
  const files: { name: string; data: Uint8Array }[] = [];
  try {
    for (let i = 0; i < count; i++) {
      applyAt(i / anim.fps);
      gl.render(sc, camera);
      files.push({ name: `frame_${String(i).padStart(4, '0')}.png`, data: base64ToBytes(gl.domElement.toDataURL('image/png').split(',')[1]) });
      if (i % 10 === 9) {
        st.notify(`Rendere Frames … ${i + 1}/${count}`);
        await new Promise((r) => setTimeout(r, 0));
      }
    }
  } finally {
    hidden.forEach((o) => (o.visible = true));
    sceneRef.invalidate?.();
  }
  const zip = createZip(files);
  const saved = await saveFile(bytesToBase64(zip), 'NOVA-Animation.zip', 'base64', 'application/zip');
  if (saved !== null) useEditor.getState().notify(`${count} Frames als PNG-Sequenz (ZIP) exportiert.`);
}

export function Viewport3D() {
  const scene = useEditor((s) => s.doc.scene3d);
  const [tmode, setTmode] = useState<TMode>('translate');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input,textarea,select')) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'w') setTmode('translate');
      if (e.key === 'e') setTmode('rotate');
      if (e.key === 'r') setTmode('scale');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const addPrimitive = (p: Primitive3D) => {
    const s = useEditor.getState();
    const o = createPrimitive(p);
    // Spread new objects so they don't stack exactly on top of each other.
    const n = s.doc.scene3d.order.length;
    if (p !== 'plane') o.position = [((n % 5) - 2) * 1.4, o.position[1], Math.floor(n / 5) * -1.4];
    if (p === 'plane') o.scale = [6, 6, 1];
    s.apply('3D-Objekt hinzufügen', (d) => add3D(d, o));
    s.setSelection3d([o.id]);
  };

  const renderImage = async (place: boolean) => {
    const { gl, scene: sc, camera } = sceneRef;
    if (!gl || !sc || !camera) return;
    setBusy(true);
    try {
      // Hide editor helpers (grid, gizmos) for the final render.
      const hidden: THREE.Object3D[] = [];
      sc.traverse((o) => {
        if ((o.userData.helper || (o as any).isTransformControls || (o as any).isTransformControlsRoot) && o.visible) {
          o.visible = false;
          hidden.push(o);
        }
      });
      gl.render(sc, camera);
      const url = gl.domElement.toDataURL('image/png');
      hidden.forEach((o) => (o.visible = true));
      const { width, height } = gl.domElement;
      if (place) placeRenderIn2D(url, width, height);
      else await saveFile(url.split(',')[1], 'NOVA-3D-Render.png', 'base64', 'image/png');
    } finally {
      setBusy(false);
    }
  };

  const exportGlb = async () => {
    const { scene: sc } = sceneRef;
    if (!sc) return;
    const root = new THREE.Group();
    for (const id of useEditor.getState().doc.scene3d.order) {
      const o = sceneRef.objects.get(id);
      if (o) root.add(o.clone(true));
    }
    const res = await new GLTFExporter().parseAsync(root, { binary: true });
    const bytes = new Uint8Array(res as ArrayBuffer);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    await saveFile(btoa(bin), 'NOVA-Szene.glb', 'base64', 'model/gltf-binary');
    useEditor.getState().notify('Szene als GLB exportiert.');
  };

  const importModel = async () => {
    const f = await pickFile('.glb,.gltf,model/gltf-binary');
    if (!f) return;
    if (f.name.toLowerCase().endsWith('.gltf')) return useEditor.getState().notify('Bitte .glb verwenden (eine Datei mit eingebetteten Texturen).', 'error');
    const dataUrl = await readAsDataUrl(new Blob([await f.arrayBuffer()], { type: 'model/gltf-binary' }));
    const asset: Asset = { id: uid('asset'), name: f.name, kind: 'model', mime: 'model/gltf-binary', dataUrl };
    const s = useEditor.getState();
    const o: Object3D = { ...createPrimitive('box'), kind: 'model', assetId: asset.id, name: f.name.replace(/\.glb$/i, ''), position: [0, 0, 0] } as any;
    delete (o as any).primitive;
    s.apply('GLB importieren', (d) => {
      d.assets[asset.id] = asset;
      add3D(d, o);
    });
    s.setSelection3d([o.id]);
  };

  const prims: { p: Primitive3D; label: string }[] = [
    { p: 'box', label: 'Würfel' },
    { p: 'sphere', label: 'Kugel' },
    { p: 'cylinder', label: 'Zylinder' },
    { p: 'cone', label: 'Kegel' },
    { p: 'torus', label: 'Torus' },
    { p: 'plane', label: 'Ebene' },
  ];

  return (
    <div className="viewport3d anim-layout" data-testid="viewport3d">
      <div className="viewport3d-stage">
      <div className="toolbar glass toolbar-3d">
        {prims.map((x) => (
          <button key={x.p} className="tool-btn text" onClick={() => addPrimitive(x.p)} title={`${x.label} hinzufügen`}>
            <PrimIcon p={x.p} /> <span>{x.label}</span>
          </button>
        ))}
        <span className="toolbar-sep" />
        {(['translate', 'rotate', 'scale'] as TMode[]).map((m) => (
          <button key={m} className={`tool-btn text ${tmode === m ? 'active' : ''}`} onClick={() => setTmode(m)} title={{ translate: 'Bewegen (W)', rotate: 'Drehen (E)', scale: 'Skalieren (R)' }[m]}>
            {{ translate: 'Bewegen', rotate: 'Drehen', scale: 'Skalieren' }[m]}
          </button>
        ))}
      </div>
      <div className="viewport3d-actions glass">
        <button onClick={importModel} title="GLB-Modell importieren"><Icon name="upload" /> GLB</button>
        <button onClick={exportGlb} title="Szene als GLB exportieren"><Icon name="download" /> GLB</button>
        <button onClick={() => renderImage(false)} disabled={busy} title="Aktuelle Ansicht als PNG speichern"><Icon name="camera" /> Rendern</button>
        <button className="primary" onClick={() => renderImage(true)} disabled={busy} title="Render als Bild in die 2D-Komposition einfügen"><Icon name="image" /> In 2D einfügen</button>
      </div>
      <Canvas
        shadows
        dpr={[1, 2]}
        gl={{ preserveDrawingBuffer: true, antialias: true }}
        camera={{ position: scene.camera.position, fov: scene.camera.fov, near: 0.05, far: 500 }}
        onPointerMissed={(e) => e.button === 0 && useEditor.getState().setSelection3d([])}
      >
        <SceneContents tmode={tmode} />
      </Canvas>
      {!scene.order.length && (
        <div className="viewport-empty">
          <Icon name="cube" size={28} />
          <p>Füge oben einen Grundkörper hinzu, importiere ein GLB-Modell<br />oder wähle in 2D eine Form und nutze „In 3D umwandeln“ (Strg+E).</p>
        </div>
      )}
      </div>
      <Timeline3D onExport={exportFrameSequence} />
    </div>
  );
}

function PrimIcon({ p }: { p: Primitive3D }) {
  const d: Record<Primitive3D, string> = {
    box: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12v9M20 7.5L12 12 4 7.5',
    sphere: 'M12 3a9 9 0 100 18 9 9 0 000-18zM3 12c3 3 15 3 18 0',
    cylinder: 'M5 6c0-1.7 3.1-3 7-3s7 1.3 7 3-3.1 3-7 3-7-1.3-7-3zM5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6',
    cone: 'M12 3L5 18c0 1.7 3.1 3 7 3s7-1.3 7-3z',
    torus: 'M12 6c5 0 9 2.7 9 6s-4 6-9 6-9-2.7-9-6 4-6 9-6zM9 12c0-.8 1.3-1.5 3-1.5s3 .7 3 1.5-1.3 1.5-3 1.5-3-.7-3-1.5z',
    plane: 'M3 15l6-6h12l-6 6z',
  };
  return (
    <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinejoin="round">
      <path d={d[p]} />
    </svg>
  );
}

function SceneContents({ tmode }: { tmode: TMode }) {
  const scene = useEditor((s) => s.doc.scene3d);
  const assets = useEditor((s) => s.doc.assets);
  const sel = useEditor((s) => s.selection3d);
  const { scene: three, gl, camera } = useThree();
  const orbit = useRef<any>(null);
  useEffect(() => {
    sceneRef.scene = three;
    sceneRef.gl = gl;
    sceneRef.camera = camera;
    gl.toneMapping = THREE.ACESFilmicToneMapping;
    gl.outputColorSpace = THREE.SRGBColorSpace;
  }, [three, gl, camera]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input,textarea,select')) return;
      if (e.key === 'Delete' || e.key === 'Backspace') deleteSelection();
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        duplicateSelection();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const selected = sel.length === 1 ? sel[0] : null;
  const [target, setTarget] = useState<THREE.Object3D | null>(null);
  useEffect(() => {
    setTarget(selected ? sceneRef.objects.get(selected) ?? null : null);
  }, [selected, scene]);

  return (
    <>
      <color attach="background" args={[scene.background]} />
      <fog attach="fog" args={[scene.background, 25, 80]} />
      {scene.lights.map((l) => (
        <LightView key={l.id} light={l} />
      ))}
      <hemisphereLight args={['#e9ecff', '#121317', 0.25]} />
      <Suspense fallback={null}>
        {scene.order.map((id) => {
          const o = scene.objects[id];
          return o ? <ObjectView key={id} obj={o} selected={sel.includes(id)} asset={o.kind === 'model' ? assets[o.assetId] : o.material.textureAssetId ? assets[o.material.textureAssetId] : undefined} /> : null;
        })}
      </Suspense>
      <Grid
        userData={{ helper: true }}
        position={[0, -0.001, 0]}
        args={[40, 40]}
        cellSize={0.5}
        cellThickness={0.6}
        cellColor="#23252b"
        sectionSize={2.5}
        sectionThickness={1}
        sectionColor="#363943"
        fadeDistance={35}
        infiniteGrid
      />
      <ContactShadows position={[0, 0, 0]} opacity={0.55} scale={30} blur={2.4} far={8} resolution={1024} />
      {target && (
        <TransformControls
          object={target}
          mode={tmode}
          userData={{ helper: true }}
          onMouseDown={() => {
            if (orbit.current) orbit.current.enabled = false;
            useAnim.getState().setDragging(true);
          }}
          onMouseUp={() => {
            if (orbit.current) orbit.current.enabled = true;
            const o = target;
            const id = selected!;
            const { time, autoKey } = useAnim.getState();
            // Animated properties (or all, with Auto-Key) get a keyframe at the playhead.
            useEditor.getState().apply('3D transformieren', (d) =>
              applyAnimatedEdit<Object3D>(d.scene3d, [id], time, autoKey, (x) => {
                x.position = [o.position.x, o.position.y, o.position.z];
                x.rotation = [o.rotation.x, o.rotation.y, o.rotation.z];
                x.scale = [o.scale.x, o.scale.y, o.scale.z];
              }, (sc, i) => sc.objects[i]),
            );
            useAnim.getState().setDragging(false);
          }}
        />
      )}
      <OrbitControls ref={orbit} makeDefault target={scene.camera.target} enableDamping dampingFactor={0.12} />
      <AnimationDriver orbit={orbit} />
      <GizmoHelper alignment="bottom-right" margin={[72, 72]}>
        <GizmoViewport axisColors={['#ff5102', '#00b982', '#0071e3']} labelColor="#0f1013" />
      </GizmoHelper>
    </>
  );
}

function LightView({ light }: { light: Light3D }) {
  const ref = useRef<THREE.Light>(null);
  useEffect(() => {
    if (ref.current) sceneRef.lights.set(light.id, ref.current);
    sceneRef.version++;
    return () => {
      sceneRef.lights.delete(light.id);
    };
  });
  if (light.kind === 'ambient') return <ambientLight ref={ref as any} color={light.color} intensity={light.intensity} />;
  if (light.kind === 'directional')
    return (
      <directionalLight
        ref={ref as any}
        color={light.color}
        intensity={light.intensity}
        position={light.position}
        castShadow={light.castShadow}
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-12}
        shadow-camera-right={12}
        shadow-camera-top={12}
        shadow-camera-bottom={-12}
        shadow-bias={-0.0004}
      />
    );
  return <pointLight ref={ref as any} color={light.color} intensity={light.intensity} position={light.position} distance={30} decay={2} />;
}

function useTexture(asset?: Asset) {
  return useMemo(() => {
    if (!asset || asset.kind !== 'image') return null;
    const t = new THREE.TextureLoader().load(asset.dataUrl);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
  }, [asset]);
}

function ObjectView({ obj, selected, asset }: { obj: Object3D; selected: boolean; asset?: Asset }) {
  const ref = useRef<THREE.Object3D>(null);
  useEffect(() => {
    if (ref.current) sceneRef.objects.set(obj.id, ref.current);
    sceneRef.version++;
    return () => {
      sceneRef.objects.delete(obj.id);
    };
  });
  const onClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    const s = useEditor.getState();
    s.setSelection3d(e.shiftKey ? (s.selection3d.includes(obj.id) ? s.selection3d.filter((i) => i !== obj.id) : [...s.selection3d, obj.id]) : [obj.id]);
  };
  const tex = useTexture(obj.kind !== 'model' ? asset : undefined);
  const m = obj.material;
  const material = (
    <meshStandardMaterial
      color={m.color}
      metalness={m.metalness}
      roughness={m.roughness}
      emissive={m.emissive}
      emissiveIntensity={m.emissiveIntensity ?? (m.emissive === '#000000' ? 0 : 1)}
      transparent={m.opacity < 1}
      opacity={m.opacity}
      wireframe={m.wireframe}
      map={tex}
      side={obj.kind === 'primitive' && obj.primitive === 'plane' ? THREE.DoubleSide : THREE.FrontSide}
    />
  );
  const common = {
    ref: ref as any,
    name: obj.name,
    position: obj.position,
    rotation: obj.rotation,
    scale: obj.scale,
    visible: obj.visible,
    onClick,
  };
  if (obj.kind === 'model') {
    return (
      <group {...common}>
        {asset && <Model url={asset.dataUrl} castShadow={obj.castShadow} />}
        {selected && <SelectionBox />}
      </group>
    );
  }
  return (
    <mesh {...common} castShadow={obj.castShadow} receiveShadow>
      {obj.kind === 'primitive' ? <PrimitiveGeometry p={obj.primitive} /> : <ExtrudeGeo shape={obj.shape} holes={obj.holes} depth={obj.depth} bevel={obj.bevel} />}
      {material}
      {selected && <SelectionOutline />}
    </mesh>
  );
}

function PrimitiveGeometry({ p }: { p: Primitive3D }) {
  switch (p) {
    case 'box':
      return <boxGeometry args={[1, 1, 1]} />;
    case 'sphere':
      return <sphereGeometry args={[0.5, 48, 32]} />;
    case 'cylinder':
      return <cylinderGeometry args={[0.5, 0.5, 1, 48]} />;
    case 'cone':
      return <coneGeometry args={[0.5, 1, 48]} />;
    case 'torus':
      return <torusGeometry args={[0.4, 0.15, 24, 64]} />;
    case 'plane':
      return <planeGeometry args={[1, 1]} />;
  }
}

function ExtrudeGeo({ shape, holes, depth, bevel }: { shape: { x: number; y: number }[]; holes?: { x: number; y: number }[][]; depth: number; bevel: number }) {
  const geo = useMemo(() => {
    const s = new THREE.Shape(shape.map((p) => new THREE.Vector2(p.x, p.y)));
    for (const h of holes ?? []) s.holes.push(new THREE.Path(h.map((p) => new THREE.Vector2(p.x, p.y))));
    const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3, curveSegments: 24 });
    g.translate(0, 0, -depth / 2);
    g.computeVertexNormals();
    return g;
  }, [shape, holes, depth, bevel]);
  useEffect(() => () => geo.dispose(), [geo]);
  return <primitive object={geo} attach="geometry" />;
}

function Model({ url, castShadow }: { url: string; castShadow: boolean }) {
  const gltf = useGLTF(url);
  const clone = useMemo(() => {
    const c = gltf.scene.clone(true);
    c.traverse((o: any) => {
      if (o.isMesh) {
        o.castShadow = castShadow;
        o.receiveShadow = true;
      }
    });
    return c;
  }, [gltf, castShadow]);
  return <primitive object={clone} />;
}

function SelectionOutline() {
  // A slightly enlarged back-face shell reads as an outline without post-processing.
  const parentRef = useRef<THREE.Mesh>(null);
  const [geo, setGeo] = useState<THREE.BufferGeometry | null>(null);
  useEffect(() => {
    const parent = parentRef.current?.parent as THREE.Mesh | undefined;
    if (parent?.geometry) setGeo(parent.geometry);
  });
  return (
    <mesh ref={parentRef} geometry={geo ?? undefined} scale={1.03} userData={{ helper: true }} raycast={() => null}>
      <meshBasicMaterial color="#0071e3" side={THREE.BackSide} transparent opacity={0.9} />
    </mesh>
  );
}

function SelectionBox() {
  const ref = useRef<THREE.Box3Helper | null>(null);
  const group = useRef<THREE.Group>(null);
  useEffect(() => {
    const parent = group.current?.parent;
    if (!parent) return;
    const box = new THREE.Box3().setFromObject(parent);
    const inv = new THREE.Matrix4().copy(parent.matrixWorld).invert();
    box.applyMatrix4(inv);
    const helper = new THREE.Box3Helper(box, new THREE.Color('#0071e3'));
    helper.userData.helper = true;
    group.current!.add(helper);
    ref.current = helper;
    return () => {
      group.current?.remove(helper);
    };
  });
  return <group ref={group} />;
}

// ---------- Animation playback ----------

/** Writes one animated property value onto the live three.js scene. */
function applyProp(id: string, prop: AnimProperty, v: KeyValue, camera: THREE.Camera, controls: any) {
  if (id === CAMERA_ID) {
    if (prop === 'position' && Array.isArray(v)) camera.position.set(v[0], v[1], v[2]);
    else if (prop === 'target' && Array.isArray(v) && controls) controls.target.set(v[0], v[1], v[2]);
    else if (prop === 'fov' && typeof v === 'number' && (camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
      (camera as THREE.PerspectiveCamera).fov = v;
      (camera as THREE.PerspectiveCamera).updateProjectionMatrix();
    }
    if (controls) controls.update();
    else if (prop !== 'fov') camera.lookAt(0, 0, 0);
    return;
  }
  const light = sceneRef.lights.get(id);
  if (light) {
    if (prop === 'intensity' && typeof v === 'number') light.intensity = v;
    else if (prop === 'color' && typeof v === 'string') light.color.set(v);
    else if (prop === 'position' && Array.isArray(v)) light.position.set(v[0], v[1], v[2]);
    return;
  }
  const o = sceneRef.objects.get(id);
  if (!o) return;
  switch (prop) {
    case 'position':
    case 'rotation':
    case 'scale':
      if (Array.isArray(v)) o[prop].set(v[0], v[1], v[2]);
      return;
    case 'visible':
      o.visible = v === true;
      return;
  }
  const mat = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
  if (!mat || Array.isArray(mat) || !(mat as any).isMeshStandardMaterial) return;
  if (prop === 'color' && typeof v === 'string') mat.color.set(v);
  else if (prop === 'emissive' && typeof v === 'string') mat.emissive.set(v);
  else if (typeof v === 'number') {
    if (prop === 'opacity') {
      mat.opacity = v;
      const transparent = v < 1;
      if (mat.transparent !== transparent) {
        mat.transparent = transparent;
        mat.needsUpdate = true;
      }
    } else if (prop === 'metalness') mat.metalness = v;
    else if (prop === 'roughness') mat.roughness = v;
    else if (prop === 'emissiveIntensity') mat.emissiveIntensity = v;
  }
}

/**
 * Applies the animation to the live scene by mutating three.js objects
 * directly (no React re-render, no undo history). Re-applies only when the
 * playhead, the document or the set of mounted objects changes, so orbiting
 * the camera while paused isn't fought.
 */
function AnimationDriver({ orbit }: { orbit: React.RefObject<any> }) {
  const { camera } = useThree();
  const st = useRef({ t: NaN, scene: null as Scene3D | null, version: -1, touched: new Map<string, Set<AnimProperty>>() });
  useEffect(() => {
    const applyAt = (t: number) => {
      const scene = useEditor.getState().doc.scene3d;
      const ov = evaluateScene(scene, t);
      const next = new Map<string, Set<AnimProperty>>();
      for (const id of Object.keys(ov)) {
        const props = ov[id]!;
        const set = new Set<AnimProperty>();
        for (const p of Object.keys(props) as AnimProperty[]) {
          applyProp(id, p, props[p]!, camera, orbit.current);
          set.add(p);
        }
        next.set(id, set);
      }
      // Properties that lost their track fall back to the static value (camera stays where it is).
      for (const [id, props] of st.current.touched) {
        if (id === CAMERA_ID) continue;
        for (const p of props) {
          if (next.get(id)?.has(p)) continue;
          const base = getBaseValue(scene, id, p);
          if (base !== undefined) applyProp(id, p, base, camera, orbit.current);
        }
      }
      st.current.touched = next;
    };
    sceneRef.applyAt = applyAt;
    sceneRef.invalidate = () => {
      st.current.t = NaN;
    };
    cameraProbe.get = () => {
      const tg = orbit.current?.target as THREE.Vector3 | undefined;
      return {
        position: [camera.position.x, camera.position.y, camera.position.z],
        target: tg ? [tg.x, tg.y, tg.z] : [0, 0, 0],
        fov: (camera as THREE.PerspectiveCamera).fov ?? 45,
      };
    };
    return () => {
      sceneRef.applyAt = null;
      sceneRef.invalidate = null;
      cameraProbe.get = null;
    };
  }, [camera, orbit]);
  useFrame(() => {
    const { time, dragging } = useAnim.getState();
    const s = st.current;
    if (dragging) {
      s.t = NaN; // re-apply after the drag
      return;
    }
    const scene = useEditor.getState().doc.scene3d;
    if (time === s.t && scene === s.scene && sceneRef.version === s.version) return;
    s.t = time;
    s.scene = scene;
    s.version = sceneRef.version;
    sceneRef.applyAt?.(time);
  });
  return null;
}
