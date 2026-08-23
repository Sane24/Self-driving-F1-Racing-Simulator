// World: steps all cars, resolves surfaces, walls, and car-car collisions.

import { localize, inCurb } from '../track/builder';
import type { FrenetPose, TrackModel } from '../track/types';
import { type CarParams, type CarState, makeCarState, stepVehicle } from './vehicle';

export const SURFACES = {
  tarmac: { mu: 1.0, name: 'tarmac' },
  curb: { mu: 0.93, name: 'curb' },
  grass: { mu: 0.68, name: 'grass' },
} as const;
export type SurfaceName = keyof typeof SURFACES;

export interface Controller {
  update(dt: number, car: Car, world: World): void;
}

export interface Car {
  id: number;
  name: string;
  short: string; // 3-letter tag
  color: string;
  accent: string;
  isPlayer: boolean;
  params: CarParams;
  st: CarState;
  frenet: FrenetPose;
  controller: Controller | null;
  // track status
  surface: SurfaceName;
  offTrack: boolean; // fully outside track limits
  offTrackTime: number; // continuous time off track
  onCurb: boolean;
  wrongWay: boolean;
  // lap bookkeeping (managed by session)
  lap: number; // -1 until first line crossing
  lapDist: number; // continuous progress metric = lap*L + s
  finished: boolean;
  // collision cooldowns
  lastCollisionT: number;
  lastWallT: number;
}

export interface WorldEvent {
  type: 'collision' | 'wall' | 'offtrack';
  carId: number;
  otherId?: number;
  speed?: number;
}

const SUBSTEPS = 2;

export class World {
  track: TrackModel;
  cars: Car[] = [];
  time = 0;
  gripScale: number; // 1 = dry, <1 damp
  onEvent: (e: WorldEvent) => void = () => {};

  constructor(track: TrackModel, gripScale = 1) {
    this.track = track;
    this.gripScale = gripScale;
  }

  addCar(opts: {
    id: number;
    name: string;
    short: string;
    color: string;
    accent: string;
    isPlayer: boolean;
    params: CarParams;
    x: number;
    z: number;
    psi: number;
    controller: Controller | null;
  }): Car {
    const st = makeCarState(opts.x, opts.z, opts.psi);
    const frenet = localize(this.track, opts.x, opts.z, -1);
    const car: Car = {
      id: opts.id,
      name: opts.name,
      short: opts.short,
      color: opts.color,
      accent: opts.accent,
      isPlayer: opts.isPlayer,
      params: opts.params,
      st,
      frenet,
      controller: opts.controller,
      surface: 'tarmac',
      offTrack: false,
      offTrackTime: 0,
      onCurb: false,
      wrongWay: false,
      lap: -1,
      lapDist: 0,
      finished: false,
      lastCollisionT: -10,
      lastWallT: -10,
    };
    this.cars.push(car);
    return car;
  }

  /** One fixed step (1/120 s). Controllers already ran for this tick. */
  step(dt: number): void {
    this.time += dt;
    for (const car of this.cars) {
      this.applyEnvironment(car, dt);
      const sub = dt / SUBSTEPS;
      for (let i = 0; i < SUBSTEPS; i++) stepVehicle(car.st, car.params, sub);
      car.frenet = localize(this.track, car.st.x, car.st.z, car.frenet.idx);
      this.resolveWalls(car);
    }
    this.resolveCarCollisions();
  }

  private applyEnvironment(car: Car, dt: number): void {
    const f = car.frenet;
    const st = car.st;
    const edge = f.d >= 0 ? f.wl : f.wr;
    const absD = Math.abs(f.d);
    const side: 1 | -1 = f.d >= 0 ? 1 : -1;

    // Surface classification.
    let surface: SurfaceName = 'tarmac';
    if (absD > edge - 0.35) {
      if (absD < edge + 1.6 && inCurb(this.track, f.s, side)) surface = 'curb';
      else if (absD > edge + 0.15) surface = 'grass';
    }
    car.surface = surface;
    car.onCurb = surface === 'curb';
    st.surfaceMu = SURFACES[surface].mu * this.gripScale;

    // Grass scrubs speed, but the penalty must be quadratic rather than a flat
    // offset: a constant term still applies several m/s^2 at walking pace, which
    // fights the engine and strands the car. This punishes arriving fast while
    // leaving enough headroom to drive back onto the circuit.
    if (surface === 'grass') {
      const drag = 0.4 + 0.011 * st.vx * st.vx;
      st.vx -= Math.sign(st.vx) * Math.min(Math.abs(st.vx), drag * dt);
    }

    // Curb rumble: small speed-dependent excitation (cosmetic via bumpPhase).
    if (surface === 'curb') st.bumpPhase += dt * Math.max(10, st.vx * 1.6);

    // Slope along the car's heading + banking lateral gravity.
    const headErr = angleDiff(st.psi, f.heading);
    const cosHE = Math.cos(headErr);
    st.gradeAlong = f.grade * cosHE;
    st.bankLat = 9.81 * Math.sin(f.bank) * cosHE;

    // Track-limit state (all four wheels beyond the edge ~ center > edge + half car width).
    const fullyOff = absD > edge + car.params.width * 0.5;
    if (fullyOff && !car.offTrack && st.vx > 5) {
      this.onEvent({ type: 'offtrack', carId: car.id, speed: st.vx });
    }
    car.offTrack = fullyOff;
    car.offTrackTime = fullyOff ? car.offTrackTime + dt : 0;
    car.wrongWay = Math.abs(headErr) > 2.1 && st.vx > 4;
  }

  private resolveWalls(car: Car): void {
    const f = car.frenet;
    const st = car.st;
    const halfCar = car.params.width * 0.45;
    // Barrier distance: at the track edge for street circuits, far catch fence otherwise.
    const margin = this.track.walls ? 0.25 : 14;
    const limit = (f.d >= 0 ? f.wl : f.wr) + margin - halfCar;
    const absD = Math.abs(f.d);
    if (absD <= limit) return;

    const side = f.d >= 0 ? 1 : -1;
    // Push back inside.
    const push = absD - limit;
    st.x -= side * push * f.nx;
    st.z -= side * push * f.nz;

    // Reflect outward velocity. Response scales with how square the impact is,
    // so a glancing graze along the barrier costs a little speed, not control.
    const vd = st.vWorldX * f.nx + st.vWorldZ * f.nz; // velocity along +n
    const outward = vd * side;
    if (outward > 0) {
      const e = 0.25;
      const impact = outward;
      const newVd = vd - (1 + e) * vd;
      const dvx = (newVd - vd) * f.nx;
      const dvz = (newVd - vd) * f.nz;
      const wx = st.vWorldX + dvx;
      const wz = st.vWorldZ + dvz;
      const cosP = Math.cos(st.psi);
      const sinP = Math.sin(st.psi);
      let vx = wx * cosP + wz * sinP;
      let vn = -wx * sinP + wz * cosP;
      const severity = Math.min(1, impact / 8);
      vx *= Math.max(0.8, 1 - impact * 0.015);
      st.vx = vx;
      st.vn = vn * (1 - 0.55 * severity);
      st.r *= 1 - 0.5 * severity;
      if (impact > 4 && this.time - car.lastWallT > 1) {
        car.lastWallT = this.time;
        this.onEvent({ type: 'wall', carId: car.id, speed: impact });
      }
    }
  }

  private resolveCarCollisions(): void {
    const cars = this.cars;
    const R = 0.98; // collision circle radius
    const OFFSET = 1.4; // circle centers at +-OFFSET along forward
    for (let i = 0; i < cars.length; i++) {
      for (let j = i + 1; j < cars.length; j++) {
        const A = cars[i];
        const B = cars[j];
        const dx = B.st.x - A.st.x;
        const dz = B.st.z - A.st.z;
        if (dx * dx + dz * dz > 64) continue; // broad phase (8 m)
        for (let ca = -1; ca <= 1; ca += 2) {
          for (let cb = -1; cb <= 1; cb += 2) {
            this.circlePair(A, B, ca * OFFSET, cb * OFFSET, R);
          }
        }
      }
    }
  }

  private circlePair(A: Car, B: Car, offA: number, offB: number, R: number): void {
    const ax = A.st.x + Math.cos(A.st.psi) * offA;
    const az = A.st.z + Math.sin(A.st.psi) * offA;
    const bx = B.st.x + Math.cos(B.st.psi) * offB;
    const bz = B.st.z + Math.sin(B.st.psi) * offB;
    let nx = bx - ax;
    let nz = bz - az;
    const dist = Math.hypot(nx, nz);
    const minDist = R * 2;
    if (dist >= minDist || dist < 1e-6) return;
    nx /= dist;
    nz /= dist;
    const overlap = minDist - dist;

    // Positional separation.
    A.st.x -= nx * overlap * 0.5;
    A.st.z -= nz * overlap * 0.5;
    B.st.x += nx * overlap * 0.5;
    B.st.z += nz * overlap * 0.5;

    // Impulse with yaw coupling.
    const rAx = ax - A.st.x;
    const rAz = az - A.st.z;
    const rBx = bx - B.st.x;
    const rBz = bz - B.st.z;

    const velA = contactVel(A, rAx, rAz);
    const velB = contactVel(B, rBx, rBz);
    const rvx = velB.x - velA.x;
    const rvz = velB.z - velA.z;
    const relN = rvx * nx + rvz * nz;
    if (relN >= 0) return;

    const e = 0.2;
    const rAn = rAx * nz - rAz * nx;
    const rBn = rBx * nz - rBz * nx;
    const invMass =
      1 / A.params.m + 1 / B.params.m + (rAn * rAn) / A.params.iz + (rBn * rBn) / B.params.iz;
    const jN = (-(1 + e) * relN) / invMass;

    // Tangential (friction) impulse, clamped.
    let tx = -nz;
    let tz = nx;
    const relT = rvx * tx + rvz * tz;
    let jT = -relT / invMass;
    const maxT = Math.abs(jN) * 0.35;
    jT = Math.max(-maxT, Math.min(maxT, jT));

    applyImpulse(A, -(jN * nx + jT * tx), -(jN * nz + jT * tz), rAx, rAz);
    applyImpulse(B, jN * nx + jT * tx, jN * nz + jT * tz, rBx, rBz);

    const impactSpeed = -relN;
    if (impactSpeed > 3 && this.time - A.lastCollisionT > 1 && this.time - B.lastCollisionT > 1) {
      A.lastCollisionT = this.time;
      B.lastCollisionT = this.time;
      this.onEvent({ type: 'collision', carId: A.id, otherId: B.id, speed: impactSpeed });
    }
  }
}

function contactVel(car: Car, rx: number, rz: number): { x: number; z: number } {
  // v + omega x r (omega about +y in (x,z) plane: cross gives (-r*rz, r*rx)... derive:
  // omega = r about y-up; velocity of point = v + omega x r_vec.
  // omega x r = r * (up x r_vec) = r * (rz, -rx) in (x,z).
  return { x: car.st.vWorldX + car.st.r * rz, z: car.st.vWorldZ - car.st.r * rx };
}

function applyImpulse(car: Car, jx: number, jz: number, rx: number, rz: number): void {
  const st = car.st;
  const m = car.params.m;
  const wx = st.vWorldX + jx / m;
  const wz = st.vWorldZ + jz / m;
  const cosP = Math.cos(st.psi);
  const sinP = Math.sin(st.psi);
  st.vx = wx * cosP + wz * sinP;
  st.vn = -wx * sinP + wz * cosP;
  st.vWorldX = wx;
  st.vWorldZ = wz;
  // Torque impulse: r x J (y component) = rx*jz - rz*jx.
  st.r += (rx * jz - rz * jx) / car.params.iz;
}

function angleDiff(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}
