// Single-track (dynamic bicycle) vehicle model with:
//  - saturating lateral tire forces (tanh Pacejka-lite) per axle
//  - friction ellipse coupling of longitudinal and lateral grip
//  - aerodynamic drag and downforce, longitudinal weight transfer
//  - power-limited drive force, brake force, rolling resistance
//  - grade (slope) and banking gravity components
//
// Body frame: x forward (vx), lateral axis toward +n = right of travel (vn),
// yaw rate r = d(psi)/dt with psi = atan2(forwardZ, forwardX). Steering
// delta > 0 steers toward +n. All SI units.

import { clamp } from '../core/math';

export interface CarParams {
  m: number; // mass, kg
  iz: number; // yaw inertia, kg m^2
  a: number; // CG -> front axle, m
  b: number; // CG -> rear axle, m
  hCg: number; // CG height, m
  rho: number;
  cdA: number; // drag area
  clA: number; // downforce area
  aeroBalF: number; // downforce share on front axle
  mu: number; // base tire friction
  cf: number; // front cornering stiffness factor (per rad, x Fz)
  cr: number; // rear cornering stiffness factor
  pMax: number; // engine power, W
  fBrakeMax: number; // max total brake force, N
  brakeBalF: number; // front brake share
  crr: number; // rolling resistance coeff
  steerMax: number; // max steering angle at standstill, rad
  steerRateUp: number; // steering slew rate, rad/s
  width: number; // for collisions/visuals
  length: number;
  gears: number;
}

export function makeF1Params(perf = 1): CarParams {
  return {
    m: 850,
    iz: 1150,
    a: 1.72,
    b: 1.88,
    hCg: 0.29,
    rho: 1.22,
    cdA: 1.45,
    clA: 4.1 * perf,
    aeroBalF: 0.44,
    mu: 1.75 * (0.94 + 0.06 * perf),
    cf: 24,
    cr: 30,
    pMax: 640_000 * perf,
    fBrakeMax: 46_000,
    brakeBalF: 0.58,
    crr: 0.015,
    steerMax: 0.42,
    steerRateUp: 3.2,
    width: 2.0,
    length: 5.6,
    gears: 8,
  };
}

export interface CarState {
  x: number;
  z: number;
  psi: number; // heading
  vx: number; // forward speed (body)
  vn: number; // lateral speed toward +n side (body)
  r: number; // yaw rate
  steer: number; // current steering angle, rad
  // driver commands
  steerCmd: number; // desired steering angle, rad (already speed-limited by caller or assist)
  throttle: number; // 0..1
  brake: number; // 0..1
  handbrake: number; // 0..1, locks the rear axle (player control)
  steerSlack: number; // extra steering allowance beyond the grip limit, rad (player countersteer)
  driftTuned: boolean; // player drift mode: rear grip falls off past the peak so slides sustain
  // environment (filled by world each tick)
  surfaceMu: number; // grip multiplier of current surface
  gradeAlong: number; // slope along car forward direction
  bankLat: number; // lateral gravity accel toward +n (m/s^2)
  bumpPhase: number;
  // derived / cosmetic
  gear: number;
  rpm: number; // 0..1
  axSmooth: number;
  aySmooth: number;
  slipF: number;
  slipR: number;
  drifting: boolean;
  locked: boolean; // brake lockup
  vWorldX: number;
  vWorldZ: number;
  reversing: boolean;
}

export function makeCarState(x: number, z: number, psi: number): CarState {
  return {
    x,
    z,
    psi,
    vx: 0,
    vn: 0,
    r: 0,
    steer: 0,
    steerCmd: 0,
    throttle: 0,
    brake: 0,
    handbrake: 0,
    steerSlack: 0,
    driftTuned: false,
    surfaceMu: 1,
    gradeAlong: 0,
    bankLat: 0,
    bumpPhase: 0,
    gear: 1,
    rpm: 0,
    axSmooth: 0,
    aySmooth: 0,
    slipF: 0,
    slipR: 0,
    drifting: false,
    locked: false,
    vWorldX: 0,
    vWorldZ: 0,
    reversing: false,
  };
}

const G = 9.81;

/** Max feasible steering angle at speed (keeps high-speed control sane for keyboard + AI). */
export function steerLimit(p: CarParams, v: number): number {
  const L = p.a + p.b;
  // Allow some slip beyond the pure lateral-grip steering angle.
  const aLat = p.mu * (G + (0.5 * p.rho * p.clA * v * v) / p.m) * 1.35;
  const byGrip = Math.atan((L * aLat) / Math.max(v * v, 20)) + 0.045;
  return Math.min(p.steerMax, byGrip);
}

/** Advance the vehicle one substep. dt should be <= 1/240 for stability at speed. */
export function stepVehicle(st: CarState, p: CarParams, dt: number): void {
  const mu = p.mu * st.surfaceMu;

  // Steering actuator: slew toward command, clamped by speed-sensitive limit.
  // steerSlack widens the clamp for the player so countersteer can point the
  // wheels along the velocity vector during a slide (AI leaves it at 0).
  const lim = steerLimit(p, Math.abs(st.vx)) + st.steerSlack;
  const target = clamp(st.steerCmd, -lim, lim);
  const dMax = p.steerRateUp * dt * (1 + 6 / (1 + Math.abs(st.vx) * 0.1)) * (st.driftTuned ? 1.5 : 1);
  st.steer += clamp(target - st.steer, -dMax, dMax);

  const vx = st.vx;
  const absVx = Math.abs(vx);
  const L = p.a + p.b;

  // Aero.
  const df = 0.5 * p.rho * p.clA * vx * vx;
  const drag = 0.5 * p.rho * p.cdA * vx * absVx;

  // Axle loads with smoothed longitudinal transfer.
  const fzF = Math.max(600, (p.m * G * p.b) / L + df * p.aeroBalF - (p.m * st.axSmooth * p.hCg) / L);
  const fzR = Math.max(600, (p.m * G * p.a) / L + df * (1 - p.aeroBalF) + (p.m * st.axSmooth * p.hCg) / L);

  // Longitudinal demands. Brake force uses per-axle EBD: each axle's brake torque
  // is capped near its own instantaneous grip so weight transfer cannot lock the
  // unloaded rear axle (which would erase all rear lateral grip and spin the car).
  const fxFMax = mu * fzF;
  const fxRMax = mu * fzR;
  const fDrive = st.throttle > 0 ? Math.min(st.throttle * (p.pMax / Math.max(absVx, 6.5)), fxRMax * 0.985) : 0;
  const fBrakeTot = st.brake * p.fBrakeMax + p.crr * p.m * G * (absVx > 0.5 ? 1 : 0);
  const sgn = vx >= 0 ? 1 : -1;

  const brakeF = Math.min(p.brakeBalF * fBrakeTot, fxFMax * 0.95);
  const brakeR = Math.min((1 - p.brakeBalF) * fBrakeTot, fxRMax * 0.88);
  let fxF = -brakeF * sgn;
  let fxR = fDrive - brakeR * sgn;

  // Handbrake: drop the drive and drag the rear axle near its grip limit.
  const hb = st.handbrake;
  if (hb > 0) {
    fxR = fxR * (1 - 0.85 * hb) - hb * fxRMax * 0.9 * sgn;
  }

  st.locked = (st.brake > 0.5 && brakeF >= fxFMax * 0.94) || (hb > 0.5 && absVx > 5);
  fxF = clamp(fxF, -fxFMax, fxFMax);
  fxR = clamp(fxR, -fxRMax, fxRMax);

  // Slip angles (guard low speed).
  const vRef = Math.max(absVx, 1.2);
  const alphaF = Math.atan2(st.vn + p.a * st.r, vRef) * sgn - st.steer;
  const alphaR = Math.atan2(st.vn - p.b * st.r, vRef) * sgn;
  st.slipF = alphaF;
  st.slipR = alphaR;

  // Lateral forces with tanh saturation, capped by the friction ellipse.
  const fyFCap = Math.sqrt(Math.max(0.02, 1 - (fxF / fxFMax) ** 2)) * mu * fzF;
  let fyRCap = Math.sqrt(Math.max(0.02, 1 - (fxR / fxRMax) ** 2)) * mu * fzR;
  // A locked rear axle is a sliding tire: reduced lateral authority.
  if (hb > 0) fyRCap *= 1 - 0.55 * hb;
  let fyF = -fyFCap * Math.tanh((p.cf * alphaF) / mu);
  let fyR = -fyRCap * Math.tanh((p.cr * alphaR) / mu);
  // Drift mode: past the slip peak the rear gradually lets go instead of
  // holding full grip, so a slide sustains rather than snapping straight.
  if (st.driftTuned) {
    const past = Math.max(0, Math.abs(alphaR) - 0.16);
    fyR *= 1 / (1 + 2.2 * past);
  }

  st.drifting = (Math.abs(alphaR) > 0.09 || hb > 0.3) && absVx > 8;

  // Equations of motion (body frame).
  const cosD = Math.cos(st.steer);
  const sinD = Math.sin(st.steer);
  const fx = fxR + fxF * cosD - fyF * sinD - drag - p.m * G * st.gradeAlong;
  const fn = fyR + fyF * cosD + fxF * sinD + p.m * st.bankLat;
  let mz = p.a * (fyF * cosD + fxF * sinD) - p.b * fyR;
  // Drift mode: yaw damping that ramps in beyond ~15 deg of rear slip, so a
  // provoked slide settles into an angle instead of winding up into a spin.
  if (st.driftTuned) {
    mz -= st.r * 1600 * Math.min(1, Math.max(0, Math.abs(alphaR) - 0.26) * 3);
  }

  const ax = fx / p.m;
  const an = fn / p.m;

  st.vx += (ax + st.r * st.vn) * dt;
  st.vn += (an - st.r * st.vx) * dt;
  st.r += (mz / p.iz) * dt;

  // Low-speed regime: bleed lateral velocity and yaw, allow reverse crawl.
  if (absVx < 3) {
    const k = Math.exp(-6 * dt);
    st.vn *= k;
    st.r *= k * (0.7 + 0.3 * Math.exp(-2 * dt));
  }
  if (st.reversing) {
    st.vx = Math.max(st.vx - 8 * dt, -6);
    st.vn *= Math.exp(-4 * dt);
  } else if (st.vx < 0 && st.throttle === 0) {
    st.vx = Math.min(0, st.vx + 12 * dt);
  }

  // Integrate pose.
  const cosP = Math.cos(st.psi);
  const sinP = Math.sin(st.psi);
  // world = f*vx + n*vn with f=(cos,sin), n=(-sin,cos) in (x,z)
  st.vWorldX = cosP * st.vx - sinP * st.vn;
  st.vWorldZ = sinP * st.vx + cosP * st.vn;
  st.x += st.vWorldX * dt;
  st.z += st.vWorldZ * dt;
  st.psi += st.r * dt;
  if (st.psi > Math.PI) st.psi -= Math.PI * 2;
  if (st.psi < -Math.PI) st.psi += Math.PI * 2;

  // Smoothed accelerations for weight transfer and visuals.
  const kS = 1 - Math.exp(-8 * dt);
  st.axSmooth += (ax - st.axSmooth) * kS;
  st.aySmooth += (an - st.aySmooth) * kS;

  updateGear(st, p);
}

/** Cosmetic gearbox: gear + rpm fraction from speed. */
const GEAR_SPEEDS = [0, 22, 33, 45, 57, 69, 81, 92, 103]; // m/s upshift points
function updateGear(st: CarState, p: CarParams): void {
  const v = Math.max(0, st.vx);
  let g = 1;
  for (let i = 1; i < GEAR_SPEEDS.length - 1; i++) {
    if (v >= GEAR_SPEEDS[i]) g = i + 1;
  }
  st.gear = g;
  const lo = GEAR_SPEEDS[g - 1];
  const hi = GEAR_SPEEDS[Math.min(g, GEAR_SPEEDS.length - 1)];
  const f = clamp((v - lo) / Math.max(6, hi - lo), 0, 1);
  const idle = st.vx < 1 ? 0.12 + st.throttle * 0.55 : 0.35;
  st.rpm = Math.max(idle, 0.35 + 0.65 * f);
}

/** Corner points of the car's oriented bounding box (for wall checks / debug). */
export function carCorners(st: CarState, p: CarParams): number[] {
  const hw = p.width / 2;
  const hl = p.length / 2;
  const c = Math.cos(st.psi);
  const s = Math.sin(st.psi);
  const pts: number[] = [];
  for (const [lx, ln] of [
    [hl, hw],
    [hl, -hw],
    [-hl, -hw],
    [-hl, hw],
  ]) {
    pts.push(st.x + c * lx - s * ln, st.z + s * lx + c * ln);
  }
  return pts;
}
