// Track Studio: trace, edit, import and export circuits as structured
// simulation environments, then send them to the Simulation Lab or Race mode.

import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { RenderEngine } from '../render/engine';
import { buildTrackGroup } from '../render/trackMesh';
import { Overlays } from '../render/overlays';
import { buildTrackModel } from '../track/builder';
import { importTrackFile } from '../track/importers';
import { saveCustomTrack, exportTrackJson } from '../track/customTracks';
import type { TrackControlPoint, TrackModel, TrackSource } from '../track/types';
import { KV } from './components';

interface Props {
  onExit: (openSimWithTrackId?: string) => void;
}

type Tool = 'add' | 'edit';

const START_POINTS: TrackControlPoint[] = [
  { x: 0, y: -220 },
  { x: 260, y: -180 },
  { x: 330, y: 40 },
  { x: 180, y: 220 },
  { x: -120, y: 240 },
  { x: -300, y: 60 },
  { x: -240, y: -150 },
];

export function Editor({ onExit }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<RenderEngine | null>(null);
  const [points, setPoints] = useState<TrackControlPoint[]>(START_POINTS);
  const [tool, setTool] = useState<Tool>('edit');
  const [selected, setSelected] = useState(-1);
  const [name, setName] = useState('My Circuit');
  const [halfWidth, setHalfWidth] = useState(6.5);
  const [targetLength, setTargetLength] = useState<number | ''>('');
  const [walls, setWalls] = useState(false);
  const [stats, setStats] = useState<{ length: number; corners: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refImage, setRefImage] = useState<{ url: string; width: number; opacity: number } | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [savedId, setSavedId] = useState<string | null>(null);

  const pointsRef = useRef(points);
  pointsRef.current = points;
  const stateRef = useRef({ tool, selected });
  stateRef.current = { tool, selected };
  const markersRef = useRef<THREE.Mesh[]>([]);
  const markerGroupRef = useRef<THREE.Group | null>(null);
  const trackGroupRef = useRef<THREE.Object3D | null>(null);
  const overlayRef = useRef<Overlays | null>(null);
  const refPlaneRef = useRef<THREE.Mesh | null>(null);
  const draggingRef = useRef(-1);
  const rebuildTimer = useRef<number | null>(null);

  const source: TrackSource = useMemo(
    () => ({
      id: savedId ?? 'editor-preview',
      name,
      points,
      defaultHalfWidth: halfWidth,
      targetLength: targetLength === '' ? undefined : Number(targetLength),
      walls,
      custom: true,
      reference: 'Created in Track Studio.',
    }),
    [points, name, halfWidth, targetLength, walls, savedId]
  );
  const sourceRef = useRef(source);
  sourceRef.current = source;

  // Engine setup.
  useEffect(() => {
    const engine = new RenderEngine(containerRef.current!);
    engineRef.current = engine;
    // Blueprint look for the studio.
    engine.scene.background = new THREE.Color('#0e1116');
    engine.scene.fog = null;
    engine.orbit.enableRotate = false;
    engine.orbit.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    engine.orbit.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN };
    engine.camera.position.set(0, 620, 60);
    engine.orbit.target.set(0, 0, 0);
    engine.orbit.update();

    // Grid.
    const grid = new THREE.GridHelper(4000, 80, 0x2a2f38, 0x1b1f26);
    engine.scene.add(grid);
    const markerGroup = new THREE.Group();
    engine.scene.add(markerGroup);
    markerGroupRef.current = markerGroup;

    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      engine.orbit.update();
      engine.render();
    };
    raf = requestAnimationFrame(loop);

    // Pointer interactions.
    const ray = new THREE.Raycaster();
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const ndc = new THREE.Vector2();
    const hit3 = new THREE.Vector3();
    const dom = engine.renderer.domElement;

    const toPlane = (e: PointerEvent): THREE.Vector3 | null => {
      const rect = dom.getBoundingClientRect();
      ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      ray.setFromCamera(ndc, engine.camera);
      return ray.ray.intersectPlane(plane, hit3) ? hit3.clone() : null;
    };

    const pickMarker = (e: PointerEvent): number => {
      const rect = dom.getBoundingClientRect();
      ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      ray.setFromCamera(ndc, engine.camera);
      const hits = ray.intersectObjects(markersRef.current, false);
      if (hits.length) return hits[0].object.userData.index as number;
      return -1;
    };

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const { tool } = stateRef.current;
      const idx = pickMarker(e);
      if (idx >= 0) {
        draggingRef.current = idx;
        setSelected(idx);
        engine.orbit.enabled = false;
        return;
      }
      if (tool === 'add') {
        const p = toPlane(e);
        if (p) {
          setPoints((pts) => [...pts, { x: p.x, y: -p.z }]);
        }
      } else {
        setSelected(-1);
      }
    };
    const onMove = (e: PointerEvent) => {
      if (draggingRef.current < 0) return;
      const p = toPlane(e);
      if (!p) return;
      const idx = draggingRef.current;
      setPoints((pts) => pts.map((pt, i) => (i === idx ? { ...pt, x: p.x, y: -p.z } : pt)));
    };
    const onUp = () => {
      draggingRef.current = -1;
      engine.orbit.enabled = true;
    };
    dom.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);

    const onKey = (e: KeyboardEvent) => {
      if ((e.code === 'Delete' || e.code === 'Backspace') && stateRef.current.selected >= 0) {
        if (e.target instanceof HTMLInputElement) return;
        const idx = stateRef.current.selected;
        setSelected(-1);
        setPoints((pts) => (pts.length > 3 ? pts.filter((_, i) => i !== idx) : pts));
      }
    };
    window.addEventListener('keydown', onKey);

    return () => {
      cancelAnimationFrame(raf);
      dom.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('keydown', onKey);
      engine.dispose();
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Markers sync (instant) + preview rebuild (debounced).
  useEffect(() => {
    const engine = engineRef.current;
    const markerGroup = markerGroupRef.current;
    if (!engine || !markerGroup) return;

    // Sync marker meshes.
    while (markersRef.current.length < points.length) {
      const m = new THREE.Mesh(
        new THREE.SphereGeometry(4.5, 12, 10),
        new THREE.MeshBasicMaterial({ color: 0xffffff })
      );
      m.userData.index = markersRef.current.length;
      markerGroup.add(m);
      markersRef.current.push(m);
    }
    while (markersRef.current.length > points.length) {
      const m = markersRef.current.pop()!;
      markerGroup.remove(m);
    }
    points.forEach((p, i) => {
      const m = markersRef.current[i];
      m.position.set(p.x, 2, -p.y);
      (m.material as THREE.MeshBasicMaterial).color.set(
        i === selected ? 0xffd12e : i === 0 ? 0xe10600 : 0x9fdcf2
      );
      m.userData.index = i;
    });

    // Debounced full rebuild.
    if (rebuildTimer.current) window.clearTimeout(rebuildTimer.current);
    rebuildTimer.current = window.setTimeout(() => {
      try {
        const model: TrackModel = buildTrackModel(sourceRef.current, 1);
        setError(null);
        setStats({ length: model.length, corners: model.corners.length });
        if (trackGroupRef.current) {
          engine.scene.remove(trackGroupRef.current);
          trackGroupRef.current.traverse((o) => {
            const mesh = o as THREE.Mesh;
            mesh.geometry?.dispose();
          });
        }
        overlayRef.current?.dispose(engine.scene);
        const group = buildTrackGroup(model);
        engine.scene.add(group);
        trackGroupRef.current = group;
        const ov = new Overlays(engine.scene, model, []);
        ov.setLayer('racingLine', true);
        ov.setLayer('brakingZones', true);
        ov.setLayer('apexes', true);
        ov.setLayer('corners', true);
        ov.setLayer('plannedPath', false);
        ov.setLayer('tags', false);
        overlayRef.current = ov;
      } catch (e) {
        setError((e as Error).message);
      }
    }, 260);
  }, [points, halfWidth, targetLength, walls, selected]);

  // Reference image plane.
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (refPlaneRef.current) {
      engine.scene.remove(refPlaneRef.current);
      refPlaneRef.current = null;
    }
    if (!refImage) return;
    const tex = new THREE.TextureLoader().load(refImage.url, (t) => {
      const aspect = t.image.height / t.image.width;
      const plane = new THREE.Mesh(
        new THREE.PlaneGeometry(refImage.width, refImage.width * aspect),
        new THREE.MeshBasicMaterial({ map: t, transparent: true, opacity: refImage.opacity, depthWrite: false })
      );
      plane.rotation.x = -Math.PI / 2;
      plane.position.y = 0.4;
      engine.scene.add(plane);
      refPlaneRef.current = plane;
    });
    void tex;
  }, [refImage]);

  const save = (): string => {
    const id = savedId ?? `custom-${Date.now().toString(36)}`;
    saveCustomTrack({ ...sourceRef.current, id });
    setSavedId(id);
    return id;
  };

  return (
    <div className="app">
      <div ref={containerRef} className="viewport" style={{ background: '#0d0f14' }} />

      {/* Top bar */}
      <div className="sim-topbar panel">
        <button className="btn small" onClick={() => onExit()}>
          ← Menu
        </button>
        <span className="label">Name</span>
        <input type="text" value={name} style={{ width: 140 }} onChange={(e) => setName(e.target.value)} />
        <span className="label">Width</span>
        <input
          type="number"
          value={halfWidth * 2}
          min={6}
          max={26}
          step={1}
          style={{ width: 58 }}
          onChange={(e) => setHalfWidth(Math.max(3, Number(e.target.value) / 2))}
        />
        <span className="label">Length (m)</span>
        <input
          type="number"
          placeholder="auto"
          value={targetLength}
          style={{ width: 76 }}
          onChange={(e) => setTargetLength(e.target.value === '' ? '' : Number(e.target.value))}
        />
        <label className="layer-row" style={{ padding: 0 }}>
          <input type="checkbox" checked={walls} onChange={(e) => setWalls(e.target.checked)} />
          walls
        </label>
        <button className={`btn small ${tool === 'edit' ? 'active' : ''}`} onClick={() => setTool('edit')}>
          ✥ Edit
        </button>
        <button className={`btn small ${tool === 'add' ? 'active' : ''}`} onClick={() => setTool('add')}>
          ＋ Add points
        </button>
        <button className="btn small" onClick={() => setImportOpen(true)}>
          Import
        </button>
        <button
          className="btn small"
          onClick={() => {
            const blob = new Blob([exportTrackJson(sourceRef.current)], { type: 'application/json' });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = `${name.replace(/\s+/g, '-').toLowerCase()}.track.json`;
            a.click();
            URL.revokeObjectURL(a.href);
          }}
        >
          Export
        </button>
        <button className="btn small" onClick={save}>
          Save
        </button>
        <button
          className="btn small primary"
          onClick={() => {
            const id = save();
            onExit(id);
          }}
        >
          ▶ Validate in Sim Lab
        </button>
      </div>

      {/* Left panel: inspector */}
      <div className="layers-panel panel" style={{ width: 230 }}>
        <div className="section-title">Track</div>
        {stats && !error && (
          <>
            <KV k="length" v={`${(stats.length / 1000).toFixed(3)} km`} />
            <KV k="corners" v={stats.corners} />
            <KV k="points" v={points.length} />
          </>
        )}
        {error && <div style={{ color: '#ff6b66', fontSize: 12 }}>{error}</div>}

        <div className="section-title">Selected point</div>
        {selected >= 0 && points[selected] ? (
          <>
            <KV k="index" v={selected === 0 ? '0 (start line)' : selected} />
            <div className="kv">
              <span className="k">width here (m)</span>
              <input
                type="number"
                style={{ width: 62 }}
                value={points[selected].wl != null ? points[selected].wl! * 2 : ''}
                placeholder={(halfWidth * 2).toFixed(0)}
                onChange={(e) => {
                  const v = e.target.value === '' ? undefined : Math.max(3, Number(e.target.value) / 2);
                  setPoints((pts) => pts.map((p, i) => (i === selected ? { ...p, wl: v, wr: v } : p)));
                }}
              />
            </div>
            <div className="kv">
              <span className="k">elevation (m)</span>
              <input
                type="number"
                style={{ width: 62 }}
                value={points[selected].elev ?? 0}
                onChange={(e) => {
                  const v = Number(e.target.value) || 0;
                  setPoints((pts) => pts.map((p, i) => (i === selected ? { ...p, elev: v } : p)));
                }}
              />
            </div>
            <button
              className="btn small"
              style={{ marginTop: 6 }}
              onClick={() => {
                const idx = selected;
                setSelected(-1);
                setPoints((pts) => (pts.length > 3 ? pts.filter((_, i) => i !== idx) : pts));
              }}
            >
              Delete point
            </button>
            <button
              className="btn small"
              style={{ marginTop: 6 }}
              onClick={() => {
                const idx = selected;
                setPoints((pts) => {
                  const next = [...pts];
                  const a = pts[idx];
                  const b = pts[(idx + 1) % pts.length];
                  next.splice(idx + 1, 0, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
                  return next;
                });
              }}
            >
              Insert after
            </button>
          </>
        ) : (
          <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>
            Click a point to select. Drag to move. Red = start/finish. Delete key removes.
          </div>
        )}

        <div className="section-title">Reference image</div>
        <input
          type="file"
          accept="image/*"
          style={{ fontSize: 11, width: '100%' }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) setRefImage({ url: URL.createObjectURL(f), width: 800, opacity: 0.45 });
          }}
        />
        {refImage && (
          <>
            <div className="kv">
              <span className="k">image width (m)</span>
              <input
                type="number"
                style={{ width: 66 }}
                value={refImage.width}
                onChange={(e) => setRefImage({ ...refImage, width: Number(e.target.value) || 100 })}
              />
            </div>
            <input
              type="range"
              min={0.1}
              max={1}
              step={0.05}
              value={refImage.opacity}
              onChange={(e) => setRefImage({ ...refImage, opacity: Number(e.target.value) })}
              style={{ width: '100%' }}
            />
            <button className="btn small" onClick={() => setRefImage(null)}>
              Remove image
            </button>
          </>
        )}
        <div className="section-title">How it works</div>
        <div style={{ fontSize: 11.5, color: 'var(--text-dim)', lineHeight: 1.5 }}>
          The outline becomes a structured environment: centerline, boundaries, checkpoints, sectors, curbs,
          racing line, braking zones and apexes are generated automatically. Pan with right mouse or drag on
          empty space; zoom with the wheel.
        </div>
      </div>

      {importOpen && (
        <ImportDialog
          onClose={() => setImportOpen(false)}
          onImport={(src) => {
            setPoints(src.points);
            setName(src.name);
            setHalfWidth(src.defaultHalfWidth);
            setTargetLength(src.targetLength ?? '');
            setWalls(!!src.walls);
            setImportOpen(false);
            setSavedId(null);
          }}
        />
      )}
    </div>
  );
}

function ImportDialog({ onClose, onImport }: { onClose: () => void; onImport: (t: TrackSource) => void }) {
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState('pasted.json');
  const [length, setLength] = useState<number | ''>('');
  const [err, setErr] = useState<string | null>(null);

  const doImport = () => {
    try {
      const { source } = importTrackFile(fileName, text, length === '' ? undefined : Number(length));
      onImport(source);
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <div className="modal-overlay fade-in">
      <div className="modal-box panel">
        <div style={{ fontSize: 20, fontWeight: 900, fontStyle: 'italic', marginBottom: 8 }}>IMPORT TRACK DATA</div>
        <div style={{ fontSize: 12.5, color: 'var(--text-dim)', marginBottom: 12, lineHeight: 1.5 }}>
          Supported: GeoJSON LineString/Polygon (from OpenStreetMap exports), KML, SVG outlines, CSV centerlines
          (x_m, y_m[, w_tr_right_m, w_tr_left_m] as used by public racetrack databases), and AUTODROME track JSON.
          Geographic coordinates are projected to meters automatically.
        </div>
        <input
          type="file"
          accept=".json,.geojson,.kml,.svg,.csv,.txt"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            setFileName(f.name);
            setText(await f.text());
          }}
        />
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="...or paste data here"
          style={{
            width: '100%',
            height: 180,
            marginTop: 10,
            background: 'rgba(255,255,255,0.05)',
            border: '1px solid var(--border)',
            borderRadius: 8,
            color: 'var(--text)',
            padding: 10,
            fontFamily: 'var(--mono)',
            fontSize: 11.5,
          }}
        />
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 10 }}>
          <span className="label">Scale to length (m, optional)</span>
          <input
            type="number"
            placeholder="auto"
            value={length}
            style={{ width: 90 }}
            onChange={(e) => setLength(e.target.value === '' ? '' : Number(e.target.value))}
          />
          <div style={{ flex: 1 }} />
          {err && <span style={{ color: '#ff6b66', fontSize: 12 }}>{err}</span>}
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" onClick={doImport} disabled={!text.trim()}>
            Import
          </button>
        </div>
      </div>
    </div>
  );
}
