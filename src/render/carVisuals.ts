// Binds simulation car states (or replay poses) to 3D car meshes,
// plus a global skid mark system.

import * as THREE from 'three';
import { damp } from '../core/math';
import type { Car } from '../physics/world';
import type { TrackModel } from '../track/types';
import { createCarMesh, type CarMeshRefs } from './carMesh';
import { textSprite } from './textures';

export interface PoseLike {
  x: number;
  z: number;
  psi: number;
  steer: number;
  v: number;
  brake: number;
  elev: number;
  bank: number;
  grade: number;
  d: number;
  slip: number;
  onCurb: boolean;
  bumpPhase: number;
}

export class CarVisuals {
  refs: CarMeshRefs[] = [];
  private roll: number[] = [];
  private pitch: number[] = [];
  private tagsVisible = false;

  constructor(scene: THREE.Scene, cars: { color: string; accent: string; short: string; isPlayer: boolean }[]) {
    cars.forEach((c) => {
      const refs = createCarMesh(c.color, c.accent);
      const tag = textSprite(c.short, c.isPlayer ? '#ffd12e' : '#ffffff');
      tag.position.y = 2.6;
      tag.visible = false;
      refs.group.add(tag);
      refs.tag = tag;
      scene.add(refs.group);
      this.refs.push(refs);
      this.roll.push(0);
      this.pitch.push(0);
    });
  }

  setTags(on: boolean): void {
    this.tagsVisible = on;
    for (const r of this.refs) if (r.tag) r.tag.visible = on;
  }

  update(i: number, pose: PoseLike, dt: number, aySmooth: number, axSmooth: number): void {
    const r = this.refs[i];
    if (!r) return;
    const y = pose.elev - pose.d * Math.sin(pose.bank);
    let bump = 0;
    if (pose.onCurb) bump = Math.abs(Math.sin(pose.bumpPhase)) * 0.045;
    r.group.position.set(pose.x, y + bump, pose.z);
    r.group.rotation.order = 'YZX';
    r.group.rotation.y = -pose.psi;
    // Pitch: slope + braking dive. Roll: banking + lateral load.
    const targetPitch = Math.atan(pose.grade) * 1.0 + axSmooth * 0.0022;
    const targetRoll = pose.bank + aySmooth * -0.0035;
    this.pitch[i] = damp(this.pitch[i], targetPitch, 8, dt);
    this.roll[i] = damp(this.roll[i], targetRoll, 8, dt);
    r.group.rotation.z = this.pitch[i];
    r.group.rotation.x = this.roll[i];

    // Wheels.
    const spin = (pose.v / 0.34) * dt;
    for (const w of r.wheels) w.rotation.z -= spin;
    r.steerL.rotation.y = -pose.steer;
    r.steerR.rotation.y = -pose.steer;
    // Brake light.
    (r.brakeLight.material as THREE.MeshStandardMaterial).emissiveIntensity = pose.brake > 0.08 ? 2.2 : 0;
  }

  updateFromCar(i: number, car: Car, dt: number): void {
    this.update(
      i,
      {
        x: car.st.x,
        z: car.st.z,
        psi: car.st.psi,
        steer: car.st.steer,
        v: car.st.vx,
        brake: car.st.brake,
        elev: car.frenet.elev,
        bank: car.frenet.bank,
        grade: car.st.gradeAlong,
        d: car.frenet.d,
        slip: Math.abs(car.st.slipR),
        onCurb: car.onCurb,
        bumpPhase: car.st.bumpPhase,
      },
      dt,
      car.st.aySmooth,
      car.st.axSmooth
    );
  }

  dispose(scene: THREE.Scene): void {
    for (const r of this.refs) scene.remove(r.group);
    this.refs = [];
  }
}

// ---------------------------------------------------------------- skid marks

const MAX_MARKS = 2600;

export class SkidMarks {
  mesh: THREE.Mesh;
  private next = 0;
  private pos: Float32Array;
  private geo: THREE.BufferGeometry;

  constructor(scene: THREE.Scene) {
    this.geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(MAX_MARKS * 6 * 3);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setDrawRange(0, 0);
    const mat = new THREE.MeshBasicMaterial({
      color: 0x0c0d0f,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.renderOrder = 1;
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }

  /** Add a small quad (two triangles) at a wheel position. */
  add(x: number, y: number, z: number, psi: number, width = 0.32, len = 0.85): void {
    const i = this.next % MAX_MARKS;
    this.next++;
    const fx = Math.cos(psi) * len * 0.5;
    const fz = Math.sin(psi) * len * 0.5;
    const nx = -Math.sin(psi) * width * 0.5;
    const nz = Math.cos(psi) * width * 0.5;
    const yy = y + 0.03;
    const v = [
      x - fx - nx, yy, z - fz - nz,
      x + fx - nx, yy, z + fz - nz,
      x + fx + nx, yy, z + fz + nz,
      x - fx - nx, yy, z - fz - nz,
      x + fx + nx, yy, z + fz + nz,
      x - fx + nx, yy, z - fz + nz,
    ];
    this.pos.set(v, i * 18);
    this.geo.attributes.position.needsUpdate = true;
    this.geo.setDrawRange(0, Math.min(this.next, MAX_MARKS) * 6);
  }

  maybeEmit(car: Car): void {
    const slipping = Math.abs(car.st.slipR) > 0.13 || car.st.locked;
    if (!slipping || car.surface !== 'tarmac' || Math.abs(car.st.vx) < 6) return;
    const y = car.frenet.elev - car.frenet.d * Math.sin(car.frenet.bank);
    const c = Math.cos(car.st.psi);
    const s = Math.sin(car.st.psi);
    for (const side of [-0.8, 0.8]) {
      const lx = -1.8;
      const wx = car.st.x + c * lx - s * side;
      const wz = car.st.z + s * lx + c * side;
      this.add(wx, y, wz, car.st.psi);
    }
  }

  clear(): void {
    this.next = 0;
    this.geo.setDrawRange(0, 0);
  }
}
