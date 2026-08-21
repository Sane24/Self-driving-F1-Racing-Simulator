// SessionView: binds a Session to the Three.js engine inside a React component.
// Owns the render loop; React never touches the hot path.

import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RenderEngine, type CameraMode } from '../render/engine';
import { buildTrackGroup } from '../render/trackMesh';
import { buildEnvironment } from '../render/environment';
import { Overlays, type LayerName } from '../render/overlays';
import { CarVisuals, SkidMarks } from '../render/carVisuals';
import { localize } from '../track/builder';
import type { Session } from '../sim/session';
import type { KeyInput } from './input';
import type { RaceAudio } from '../audio/sound';

export interface SessionViewProps {
  session: Session;
  cameraMode: CameraMode;
  focusId: number; // -1: none/leader
  layers?: Partial<Record<LayerName, boolean>>;
  demo?: boolean;
  replayT?: number | null;
  input?: KeyInput | null;
  audio?: RaceAudio | null;
  showPaths?: boolean; // planned path only for focus vs all
  onFrame?: (realDt: number) => void;
  onEngine?: (engine: RenderEngine) => void;
}

export function SessionView(props: SessionViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<RenderEngine | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const overlaysRef = useRef<Overlays | null>(null);
  const sessionIdRef = useRef<Session | null>(null);
  const visualsRef = useRef<CarVisuals | null>(null);
  const skidsRef = useRef<SkidMarks | null>(null);
  const rootRef = useRef<THREE.Group | null>(null);
  const replayHints = useRef<number[]>([]);

  // Engine lifecycle.
  useEffect(() => {
    const container = containerRef.current!;
    const engine = new RenderEngine(container);
    engineRef.current = engine;
    props.onEngine?.(engine);

    let raf = 0;
    let last = performance.now();
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const now = performance.now();
      const realDt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const p = propsRef.current;
      const session = p.session;
      if (!session || !visualsRef.current) return;

      const replaying = p.replayT != null;

      // Player input.
      if (!replaying && p.input && session.playerCarId != null) {
        const car = session.playerCar();
        session.setPlayerInput(p.input.update(realDt, car ? Math.abs(car.st.vx) : 0));
      }

      if (!replaying) session.advance(realDt);

      // Car visuals.
      const visuals = visualsRef.current;
      if (replaying) {
        const frame = session.replay.frameAt(p.replayT!);
        if (frame) {
          frame.cars.forEach((pose, i) => {
            const hint = replayHints.current[i] ?? -1;
            const f = localize(session.model, pose.x, pose.z, hint);
            replayHints.current[i] = f.idx;
            visuals.update(
              i,
              {
                x: pose.x,
                z: pose.z,
                psi: pose.psi,
                steer: pose.steer,
                v: pose.v,
                brake: pose.brake,
                elev: f.elev,
                bank: f.bank,
                grade: 0,
                d: f.d,
                slip: 0,
                onCurb: false,
                bumpPhase: 0,
              },
              realDt,
              0,
              0
            );
          });
        }
      } else {
        session.world.cars.forEach((car, i) => {
          visuals.updateFromCar(i, car, realDt * session.timeScale);
          skidsRef.current?.maybeEmit(car);
        });
      }

      // Overlays.
      overlaysRef.current?.update(session, p.showPaths === false ? p.focusId : p.focusId, realDt);

      // Camera.
      const engineNow = engineRef.current!;
      let followId = p.focusId;
      if (p.demo || (followId < 0 && p.cameraMode !== 'orbit')) {
        followId = session.standings[0]?.carId ?? 0;
      }
      engineNow.setCameraMode(p.demo ? 'tv' : p.cameraMode);
      let followPose = null;
      if (followId >= 0 && followId < session.world.cars.length) {
        if (replaying) {
          const frame = session.replay.frameAt(p.replayT!);
          const pose = frame?.cars[followId];
          if (pose) {
            const f = localize(session.model, pose.x, pose.z, replayHints.current[followId] ?? -1);
            followPose = { x: pose.x, y: f.elev, z: pose.z, psi: pose.psi, v: pose.v };
          }
        } else {
          const car = session.world.cars[followId];
          followPose = {
            x: car.st.x,
            y: car.frenet.elev - car.frenet.d * Math.sin(car.frenet.bank),
            z: car.st.z,
            psi: car.st.psi,
            v: car.st.vx,
          };
        }
      }
      engineNow.updateCamera(realDt, followPose, p.focusId >= 0);

      // Audio.
      if (p.audio && !replaying) {
        const car = session.playerCarId != null ? session.playerCar() : followId >= 0 ? session.world.cars[followId] : null;
        if (car) p.audio.update(realDt, car, session);
      }

      p.onFrame?.(realDt);
      engineNow.render();
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      engine.dispose();
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Session (track/cars) lifecycle.
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const session = props.session;
    sessionIdRef.current = session;

    const root = new THREE.Group();
    root.add(buildTrackGroup(session.model));
    root.add(buildEnvironment(session.model));
    engine.scene.add(root);
    rootRef.current = root;
    if (import.meta.env.DEV) {
      (window as unknown as { __session: Session }).__session = session;
    }

    const overlays = new Overlays(
      engine.scene,
      session.model,
      session.world.cars.map((c) => c.color)
    );
    if (props.layers) {
      for (const [k, v] of Object.entries(props.layers)) overlays.setLayer(k as LayerName, !!v);
    }
    overlaysRef.current = overlays;

    const visuals = new CarVisuals(
      engine.scene,
      session.world.cars.map((c) => ({ color: c.color, accent: c.accent, short: c.short, isPlayer: c.isPlayer }))
    );
    visuals.setTags(!!overlays.layers.tags && !props.demo);
    visualsRef.current = visuals;
    skidsRef.current = new SkidMarks(engine.scene);
    replayHints.current = session.world.cars.map(() => -1);

    engine.setTrack(session.model);

    return () => {
      overlays.dispose(engine.scene);
      visuals.dispose(engine.scene);
      if (skidsRef.current) engine.scene.remove(skidsRef.current.mesh);
      engine.scene.remove(root);
      root.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat?.dispose();
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.session]);

  // Layer toggles.
  useEffect(() => {
    const overlays = overlaysRef.current;
    if (!overlays || !props.layers) return;
    for (const [k, v] of Object.entries(props.layers)) overlays.setLayer(k as LayerName, !!v);
    visualsRef.current?.setTags(!!props.layers.tags && !props.demo);
  }, [props.layers, props.demo]);

  return <div ref={containerRef} className="viewport" />;
}
