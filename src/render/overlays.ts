// Simulation visualization overlays: racing line, centerline, boundaries,
// checkpoints, braking zones, apexes, corner labels, car trails, planned paths,
// perception visualization. All individually togglable.

import * as THREE from 'three';
import type { Session } from '../sim/session';
import type { TrackModel } from '../track/types';
import { surfaceY } from './trackMesh';
import { textSprite } from './textures';

export type LayerName =
  | 'racingLine'
  | 'centerline'
  | 'boundaries'
  | 'checkpoints'
  | 'brakingZones'
  | 'apexes'
  | 'corners'
  | 'trails'
  | 'plannedPath'
  | 'prediction'
  | 'perception'
  | 'tags';

export const DEFAULT_LAYERS: Record<LayerName, boolean> = {
  racingLine: true,
  centerline: false,
  boundaries: false,
  checkpoints: false,
  brakingZones: true,
  apexes: true,
  corners: true,
  trails: false,
  plannedPath: true,
  prediction: true,
  perception: false,
  tags: true,
};

const TRAIL_LEN = 900;

export class Overlays {
  group = new THREE.Group();
  layers: Record<LayerName, boolean> = { ...DEFAULT_LAYERS };
  private model: TrackModel;
  private objs: Partial<Record<LayerName, THREE.Object3D>> = {};
  private trailLines: THREE.Line[] = [];
  private trailPos: Float32Array[] = [];
  private trailCount: number[] = [];
  private trailTick = 0;
  private pathLines: THREE.Line[] = [];
  private predictionLines: THREE.Line[] = [];
  private predictionDots: THREE.Mesh[] = [];
  private perceptionRing: THREE.Object3D | null = null;
  private perceptionLinks: THREE.LineSegments | null = null;

  constructor(scene: THREE.Scene, model: TrackModel, carColors: string[]) {
    this.model = model;
    scene.add(this.group);
    this.buildStatic();
    this.buildDynamic(carColors);
    this.apply();
  }

  private ribbonAlongOffsets(
    offsets: (i: number) => number,
    width: number,
    yLift: number,
    colorFn: ((i: number) => THREE.Color) | null,
    opacity: number
  ): THREE.Mesh {
    const m = this.model;
    const count = m.n + 1;
    const pos = new Float32Array(count * 2 * 3);
    const col = colorFn ? new Float32Array(count * 2 * 3) : null;
    const idx: number[] = [];
    for (let k = 0; k < count; k++) {
      const i = k % m.n;
      const off = offsets(i);
      // Direction perpendicular to track at offset point ~ track normal.
      const l = off + width / 2;
      const r = off - width / 2;
      pos[k * 6] = m.x[i] + m.nx[i] * l;
      pos[k * 6 + 1] = surfaceY(m, i, l) + yLift;
      pos[k * 6 + 2] = m.z[i] + m.nz[i] * l;
      pos[k * 6 + 3] = m.x[i] + m.nx[i] * r;
      pos[k * 6 + 4] = surfaceY(m, i, r) + yLift;
      pos[k * 6 + 5] = m.z[i] + m.nz[i] * r;
      if (col && colorFn) {
        const c = colorFn(i);
        for (const vi of [k * 2, k * 2 + 1]) {
          col[vi * 3] = c.r;
          col[vi * 3 + 1] = c.g;
          col[vi * 3 + 2] = c.b;
        }
      }
      if (k < count - 1) {
        const a = k * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    if (col) g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setIndex(idx);
    const mat = new THREE.MeshBasicMaterial({
      vertexColors: !!col,
      color: col ? 0xffffff : 0x30d5ff,
      transparent: opacity < 1,
      opacity,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(g, mat);
    mesh.renderOrder = 3;
    return mesh;
  }

  private buildStatic(): void {
    const m = this.model;

    // Racing line colored by speed profile.
    const vMin = Math.min(...m.racingLine.vProfile);
    const vMax = Math.max(...m.racingLine.vProfile);
    const lineMesh = this.ribbonAlongOffsets(
      (i) => m.racingLine.offset[i],
      0.55,
      0.07,
      (i) => {
        const t = (m.racingLine.vProfile[i] - vMin) / Math.max(1, vMax - vMin);
        return new THREE.Color().setHSL(0.66 - t * 0.66, 0.95, 0.5);
      },
      0.92
    );
    this.objs.racingLine = lineMesh;
    this.group.add(lineMesh);

    // Centerline (dashed).
    {
      const pts: number[] = [];
      for (let i = 0; i < m.n; i += 4) {
        if ((i / 4) % 2 === 0) {
          const i2 = Math.min(i + 3, m.n - 1);
          pts.push(m.x[i], surfaceY(m, i, 0) + 0.06, m.z[i]);
          pts.push(m.x[i2], surfaceY(m, i2, 0) + 0.06, m.z[i2]);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pts), 3));
      const obj = new THREE.LineSegments(
        g,
        new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5 })
      );
      this.objs.centerline = obj;
      this.group.add(obj);
    }

    // Boundaries.
    {
      const mk = (sign: 1 | -1) => {
        const pts: number[] = [];
        for (let i = 0; i <= m.n; i++) {
          const ii = i % m.n;
          const off = sign > 0 ? m.wl[ii] : -m.wr[ii];
          pts.push(m.x[ii] + m.nx[ii] * off, surfaceY(m, ii, off) + 0.08, m.z[ii] + m.nz[ii] * off);
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pts), 3));
        return new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0x27c8f0, transparent: true, opacity: 0.75 }));
      };
      const grp = new THREE.Group();
      grp.add(mk(1), mk(-1));
      this.objs.boundaries = grp;
      this.group.add(grp);
    }

    // Checkpoint gates.
    {
      const grp = new THREE.Group();
      const mat = new THREE.MeshBasicMaterial({
        color: 0x27f0c8,
        transparent: true,
        opacity: 0.14,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      for (const cp of m.checkpoints) {
        const i = Math.floor(cp / m.ds) % m.n;
        const w = m.wl[i] + m.wr[i];
        const gate = new THREE.Mesh(new THREE.PlaneGeometry(w, 2.6), mat);
        const midD = (m.wl[i] - m.wr[i]) / 2;
        gate.position.set(
          m.x[i] + m.nx[i] * midD,
          surfaceY(m, i, midD) + 1.3,
          m.z[i] + m.nz[i] * midD
        );
        gate.rotation.y = -Math.atan2(m.tz[i], m.tx[i]);
        grp.add(gate);
      }
      // Sector lines (colored).
      const sMat1 = new THREE.MeshBasicMaterial({ color: 0x3f6de8, transparent: true, opacity: 0.4, side: THREE.DoubleSide });
      const sMat2 = new THREE.MeshBasicMaterial({ color: 0xe8d23f, transparent: true, opacity: 0.4, side: THREE.DoubleSide });
      [m.sectors[1], m.sectors[2]].forEach((ss, k) => {
        const i = Math.floor(ss / m.ds) % m.n;
        const w = m.wl[i] + m.wr[i];
        const gate = new THREE.Mesh(new THREE.PlaneGeometry(w, 3.4), k === 0 ? sMat1 : sMat2);
        const midD = (m.wl[i] - m.wr[i]) / 2;
        gate.position.set(m.x[i] + m.nx[i] * midD, surfaceY(m, i, midD) + 1.7, m.z[i] + m.nz[i] * midD);
        gate.rotation.y = -Math.atan2(m.tz[i], m.tx[i]);
        grp.add(gate);
      });
      this.objs.checkpoints = grp;
      this.group.add(grp);
    }

    // Braking zones.
    {
      const grp = new THREE.Group();
      for (const z of m.racingLine.brakingZones) {
        const idxs: number[] = [];
        const L = m.length;
        let sCur = ((z.sStart % L) + L) % L;
        const sEnd = ((z.sEnd % L) + L) % L;
        let guard = 0;
        let i = Math.floor(sCur / m.ds) % m.n;
        const iEnd = Math.floor(sEnd / m.ds) % m.n;
        while (guard++ < m.n) {
          idxs.push(i);
          if (i === iEnd) break;
          i = (i + 1) % m.n;
        }
        if (idxs.length < 2) continue;
        const count = idxs.length;
        const pos = new Float32Array(count * 2 * 3);
        const col = new Float32Array(count * 2 * 3);
        const indices: number[] = [];
        idxs.forEach((ii, k) => {
          const l = m.wl[ii] - 0.4;
          const r = -m.wr[ii] + 0.4;
          pos[k * 6] = m.x[ii] + m.nx[ii] * l;
          pos[k * 6 + 1] = surfaceY(m, ii, l) + 0.05;
          pos[k * 6 + 2] = m.z[ii] + m.nz[ii] * l;
          pos[k * 6 + 3] = m.x[ii] + m.nx[ii] * r;
          pos[k * 6 + 4] = surfaceY(m, ii, r) + 0.05;
          pos[k * 6 + 5] = m.z[ii] + m.nz[ii] * r;
          const t = k / count;
          const c = new THREE.Color().setHSL(0.0, 0.9, 0.28 + 0.22 * t);
          for (const vi of [k * 2, k * 2 + 1]) {
            col[vi * 3] = c.r;
            col[vi * 3 + 1] = c.g;
            col[vi * 3 + 2] = c.b;
          }
          if (k < count - 1) {
            const a = k * 2;
            indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
          }
        });
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        g.setAttribute('color', new THREE.BufferAttribute(col, 3));
        g.setIndex(indices);
        const mesh = new THREE.Mesh(
          g,
          new THREE.MeshBasicMaterial({
            vertexColors: true,
            transparent: true,
            opacity: 0.3,
            depthWrite: false,
            side: THREE.DoubleSide,
          })
        );
        mesh.renderOrder = 3;
        grp.add(mesh);
      }
      this.objs.brakingZones = grp;
      this.group.add(grp);
    }

    // Apex markers.
    {
      const grp = new THREE.Group();
      const geo = new THREE.OctahedronGeometry(0.42);
      const mat = new THREE.MeshBasicMaterial({ color: 0xffe14d });
      for (const a of m.racingLine.apexes) {
        const mk = new THREE.Mesh(geo, mat);
        const i = Math.floor(a.s / m.ds) % m.n;
        mk.position.set(a.x, surfaceY(m, i, 0) + 1.1, a.z);
        grp.add(mk);
      }
      this.objs.apexes = grp;
      this.group.add(grp);
    }

    // Corner labels.
    {
      const grp = new THREE.Group();
      for (const c of m.corners) {
        const i = Math.floor(c.sApex / m.ds) % m.n;
        const inSide = c.dir > 0 ? m.wl[i] + 4 : -(m.wr[i] + 4);
        const sp = textSprite(`${c.name}`, '#ffffff', 'rgba(20,24,32,0.8)');
        sp.position.set(
          m.x[i] + m.nx[i] * inSide,
          surfaceY(m, i, 0) + 5,
          m.z[i] + m.nz[i] * inSide
        );
        sp.scale.multiplyScalar(1.9);
        grp.add(sp);
      }
      this.objs.corners = grp;
      this.group.add(grp);
    }
  }

  private buildDynamic(carColors: string[]): void {
    // Trails.
    const trails = new THREE.Group();
    carColors.forEach((color) => {
      const pos = new Float32Array(TRAIL_LEN * 3);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setDrawRange(0, 0);
      const line = new THREE.Line(
        g,
        new THREE.LineBasicMaterial({ color: new THREE.Color(color), transparent: true, opacity: 0.85 })
      );
      line.frustumCulled = false;
      trails.add(line);
      this.trailLines.push(line);
      this.trailPos.push(pos);
      this.trailCount.push(0);
    });
    this.objs.trails = trails;
    this.group.add(trails);

    // Planned paths.
    const paths = new THREE.Group();
    carColors.forEach(() => {
      const pos = new Float32Array(10 * 3);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const line = new THREE.Line(
        g,
        new THREE.LineBasicMaterial({ color: 0x4dff88, transparent: true, opacity: 0.95 })
      );
      line.frustumCulled = false;
      paths.add(line);
      this.pathLines.push(line);
    });
    this.objs.plannedPath = paths;
    this.group.add(paths);

    // Prediction rollouts: for the selected car's SDS, the forecast motion of
    // nearby vehicles over the next ~3 s (amber lines with endpoint markers).
    const predGroup = new THREE.Group();
    const predMat = new THREE.LineBasicMaterial({ color: 0xffb02e, transparent: true, opacity: 0.9 });
    const dotGeo = new THREE.SphereGeometry(0.38, 8, 6);
    const dotMat = new THREE.MeshBasicMaterial({ color: 0xffb02e, transparent: true, opacity: 0.85 });
    for (let i = 0; i < 5; i++) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6 * 3), 3));
      g.setDrawRange(0, 0);
      const line = new THREE.Line(g, predMat);
      line.frustumCulled = false;
      predGroup.add(line);
      this.predictionLines.push(line);
      const dot = new THREE.Mesh(dotGeo, dotMat);
      dot.visible = false;
      predGroup.add(dot);
      this.predictionDots.push(dot);
    }
    this.objs.prediction = predGroup;
    this.group.add(predGroup);

    // Perception ring + links for selected car.
    const ringGeo = new THREE.RingGeometry(59.4, 60, 48);
    ringGeo.rotateX(-Math.PI / 2);
    this.perceptionRing = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({ color: 0x27c8f0, transparent: true, opacity: 0.5, side: THREE.DoubleSide })
    );
    const linkGeo = new THREE.BufferGeometry();
    linkGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(12 * 2 * 3), 3));
    linkGeo.setDrawRange(0, 0);
    this.perceptionLinks = new THREE.LineSegments(
      linkGeo,
      new THREE.LineBasicMaterial({ color: 0x27c8f0, transparent: true, opacity: 0.85 })
    );
    this.perceptionLinks.frustumCulled = false;
    const grp = new THREE.Group();
    grp.add(this.perceptionRing, this.perceptionLinks);
    this.objs.perception = grp;
    this.group.add(grp);
  }

  setLayer(name: LayerName, on: boolean): void {
    this.layers[name] = on;
    this.apply();
  }

  private apply(): void {
    for (const [name, obj] of Object.entries(this.objs)) {
      if (obj) obj.visible = this.layers[name as LayerName];
    }
  }

  /** Called every rendered frame. */
  update(session: Session, selectedId: number, dtTicks: number): void {
    const m = this.model;
    // Trails at ~12 Hz of sim time.
    this.trailTick += dtTicks;
    if (this.layers.trails && this.trailTick > 0.08) {
      this.trailTick = 0;
      session.world.cars.forEach((car, i) => {
        const pos = this.trailPos[i];
        const count = this.trailCount[i];
        const idx = count % TRAIL_LEN;
        pos[idx * 3] = car.st.x;
        pos[idx * 3 + 1] = car.frenet.elev - car.frenet.d * Math.sin(car.frenet.bank) + 0.5;
        pos[idx * 3 + 2] = car.st.z;
        this.trailCount[i] = count + 1;
        const line = this.trailLines[i];
        (line.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
        line.geometry.setDrawRange(0, Math.min(this.trailCount[i], TRAIL_LEN));
      });
    }
    // Planned paths.
    if (this.layers.plannedPath) {
      session.world.cars.forEach((car, i) => {
        const stack = session.stacks.get(car.id);
        const line = this.pathLines[i];
        if (!stack) {
          line.visible = false;
          return;
        }
        const showAll = selectedId < 0;
        line.visible = showAll || car.id === selectedId;
        if (!line.visible) return;
        const path = stack.debug.path;
        const attr = line.geometry.attributes.position as THREE.BufferAttribute;
        for (let k = 0; k < Math.min(10, path.length); k++) {
          attr.setXYZ(k, path[k].x, car.frenet.elev + 0.4, path[k].z);
        }
        attr.needsUpdate = true;
        line.geometry.setDrawRange(0, Math.min(10, path.length));
      });
    }
    // Prediction rollouts (selected car's SDS).
    if (this.layers.prediction && selectedId >= 0) {
      const stack = session.stacks.get(selectedId);
      const self = session.world.cars[selectedId];
      const tracks = stack?.debug.prediction.tracks ?? [];
      for (let i = 0; i < this.predictionLines.length; i++) {
        const line = this.predictionLines[i];
        const dot = this.predictionDots[i];
        const tr = tracks[i];
        if (!tr || !self) {
          line.geometry.setDrawRange(0, 0);
          dot.visible = false;
          continue;
        }
        const other = session.world.cars[tr.id];
        const attr = line.geometry.attributes.position as THREE.BufferAttribute;
        const y = (other?.frenet.elev ?? 0) + 0.55;
        attr.setXYZ(0, other?.st.x ?? tr.pts[0].x, y, other?.st.z ?? tr.pts[0].z);
        tr.pts.forEach((pt, k) => attr.setXYZ(k + 1, pt.x, y, pt.z));
        attr.needsUpdate = true;
        line.geometry.setDrawRange(0, tr.pts.length + 1);
        const last = tr.pts[tr.pts.length - 1];
        dot.visible = true;
        dot.position.set(last.x, y, last.z);
      }
    } else {
      for (let i = 0; i < this.predictionLines.length; i++) {
        this.predictionLines[i].geometry.setDrawRange(0, 0);
        this.predictionDots[i].visible = false;
      }
    }

    // Perception.
    if (this.layers.perception && selectedId >= 0) {
      const car = session.world.cars[selectedId];
      const stack = session.stacks.get(selectedId);
      if (car && this.perceptionRing && this.perceptionLinks) {
        this.perceptionRing.visible = true;
        this.perceptionRing.position.set(car.st.x, car.frenet.elev + 0.35, car.st.z);
        const attr = this.perceptionLinks.geometry.attributes.position as THREE.BufferAttribute;
        let n = 0;
        if (stack) {
          for (const pc of stack.debug.perception.detected.slice(0, 12)) {
            const other = session.world.cars[pc.id];
            if (!other) continue;
            attr.setXYZ(n * 2, car.st.x, car.frenet.elev + 0.8, car.st.z);
            attr.setXYZ(n * 2 + 1, other.st.x, other.frenet.elev + 0.8, other.st.z);
            n++;
          }
        }
        attr.needsUpdate = true;
        this.perceptionLinks.geometry.setDrawRange(0, n * 2);
      }
    } else if (this.perceptionRing && this.perceptionLinks) {
      this.perceptionRing.visible = false;
      this.perceptionLinks.geometry.setDrawRange(0, 0);
    }
  }

  clearTrails(): void {
    this.trailCount.fill(0);
    for (const l of this.trailLines) l.geometry.setDrawRange(0, 0);
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(this.group);
  }
}
