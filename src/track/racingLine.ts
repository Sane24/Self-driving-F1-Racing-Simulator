// Racing line computation:
//  1. Minimum-curvature path optimization inside the track corridor
//     (damped Newton descent on the discrete bending energy sum ||p[i-1] - 2p[i] + p[i+1]||^2).
//  2. Three-pass speed profile on the resulting line:
//     corner-limited speed -> backward braking pass -> forward traction/power pass.
// This mirrors how real lap-time simulation and autonomous racing planners work.

import { angleDelta, clamp, smoothCircular, wrapIndex } from '../core/math';
import type { ApexPoint, BrakingZone, Corner, RacingLine, TrackModel } from './types';

/** Reference single-seater used for the speed profile (SI units). */
export const PROFILE_CAR = {
  m: 850, // mass incl. driver/fuel, kg
  muLat: 1.75, // tire-road friction available for the profile
  muSafety: 0.92, // planner keeps a grip reserve
  rho: 1.22,
  cdA: 1.45, // drag area
  clA: 4.1, // downforce area
  pMax: 640_000, // W
  brakeFrac: 0.7, // grip fraction usable while braking (reserve for turning)
  tractionFrac: 0.62, // driven-axle share of grip for the forward pass
  vMax: 96, // m/s hard cap (~345 km/h)
  g: 9.81,
};

export interface RacingLineOpts {
  iterations?: number;
  margin?: number; // distance kept from track edge, meters
  muScale?: number; // grip condition scale (damp track < 1)
}

const DEFAULT_ITERATIONS = 700;

interface ModelArrays {
  n: number;
  x: Float64Array;
  z: Float64Array;
  nx: Float64Array;
  nz: Float64Array;
  kappa: Float64Array;
  wl: Float64Array;
  wr: Float64Array;
  s: Float64Array;
  length: number;
}

/** Optimize lateral offsets (per centerline sample) for minimum curvature. */
export function computeRacingOffsets(m: ModelArrays, opts: RacingLineOpts = {}): Float64Array {
  const iterations = opts.iterations ?? DEFAULT_ITERATIONS;
  const margin = opts.margin ?? 1.7;

  // Optimize on a coarse grid for speed, then upsample.
  const stride = 3;
  const nc = Math.floor(m.n / stride);
  const cx = new Float64Array(nc);
  const cz = new Float64Array(nc);
  const cnx = new Float64Array(nc);
  const cnz = new Float64Array(nc);
  const lo = new Float64Array(nc);
  const hi = new Float64Array(nc);
  for (let i = 0; i < nc; i++) {
    const j = i * stride;
    cx[i] = m.x[j];
    cz[i] = m.z[j];
    cnx[i] = m.nx[j];
    cnz[i] = m.nz[j];
    // Corridor, keeping a margin from the boundary and avoiding fold-over on the inner side.
    const k = m.kappa[j];
    const foldLimit = Math.abs(k) > 1e-6 ? 0.85 / Math.abs(k) : Infinity;
    let hiV = Math.max(0.2, m.wl[j] - margin);
    let loV = -Math.max(0.2, m.wr[j] - margin);
    if (k > 1e-6) hiV = Math.min(hiV, foldLimit);
    if (k < -1e-6) loV = Math.max(loV, -foldLimit);
    lo[i] = loV;
    hi[i] = hiV;
  }

  const alpha = new Float64Array(nc);
  const px = new Float64Array(nc);
  const pz = new Float64Array(nc);

  const updatePos = () => {
    for (let i = 0; i < nc; i++) {
      px[i] = cx[i] + alpha[i] * cnx[i];
      pz[i] = cz[i] + alpha[i] * cnz[i];
    }
  };
  updatePos();

  // Phase 1: taut string. Pull each point toward the chord midpoint of its
  // neighbors, projected onto the lateral corridor. This converges quickly to
  // the shortest path through the corridor, which already exhibits the
  // out-in-out racing geometry (wide entry, apex clip, wide exit).
  const p1Iters = Math.max(250, Math.floor(iterations * 0.75));
  for (let it = 0; it < p1Iters; it++) {
    const step = 0.42;
    for (let i = 0; i < nc; i++) {
      const im1 = wrapIndex(i - 1, nc);
      const ip1 = wrapIndex(i + 1, nc);
      const midx = (px[im1] + px[ip1]) / 2;
      const midz = (pz[im1] + pz[ip1]) / 2;
      const g = (midx - px[i]) * cnx[i] + (midz - pz[i]) * cnz[i];
      const a = clamp(alpha[i] + step * g, lo[i], hi[i]);
      alpha[i] = a;
      px[i] = cx[i] + a * cnx[i];
      pz[i] = cz[i] + a * cnz[i];
    }
  }

  // Phase 2: min-curvature relaxation. The taut string corners tighter than
  // ideal (through long corners it hugs the inner boundary, RAISING curvature
  // above the centerline's); the bending-energy descent (1,-4,6,-4,1 stencil,
  // exact coordinate steps) bows the arc back out. Gauss-Seidel information
  // travels about one sample per sweep, so long corners need many sweeps.
  const p2Iters = Math.max(120, Math.floor(iterations * 0.35));
  for (let it = 0; it < p2Iters; it++) {
    for (let i = 0; i < nc; i++) {
      const im2 = wrapIndex(i - 2, nc);
      const im1 = wrapIndex(i - 1, nc);
      const ip1 = wrapIndex(i + 1, nc);
      const ip2 = wrapIndex(i + 2, nc);
      const gx = px[im2] - 4 * px[im1] + 6 * px[i] - 4 * px[ip1] + px[ip2];
      const gz = pz[im2] - 4 * pz[im1] + 6 * pz[i] - 4 * pz[ip1] + pz[ip2];
      const g = gx * cnx[i] + gz * cnz[i];
      const a = clamp(alpha[i] - g / 7, lo[i], hi[i]);
      alpha[i] = a;
      px[i] = cx[i] + a * cnx[i];
      pz[i] = cz[i] + a * cnz[i];
    }
    if (it % 12 === 11) {
      for (let i = 0; i < nc; i++) {
        const a =
          0.25 * alpha[wrapIndex(i - 1, nc)] + 0.5 * alpha[i] + 0.25 * alpha[wrapIndex(i + 1, nc)];
        alpha[i] = clamp(a, lo[i], hi[i]);
      }
      updatePos();
    }
  }

  // Upsample to full resolution (linear in coarse index) and lightly smooth.
  const out = new Float64Array(m.n);
  for (let j = 0; j < m.n; j++) {
    const f = j / stride;
    const i0 = Math.floor(f) % nc;
    const i1 = (i0 + 1) % nc;
    const u = f - Math.floor(f);
    out[j] = alpha[i0] * (1 - u) + alpha[i1] * u;
  }
  const smoothed = smoothCircular(out, 2);
  for (let j = 0; j < m.n; j++) {
    const marginJ = Math.min(margin, Math.max(0.4, Math.min(m.wl[j], m.wr[j]) - 0.4));
    smoothed[j] = clamp(smoothed[j], -(m.wr[j] - marginJ), m.wl[j] - marginJ);
  }
  return smoothed;
}

/** Build the full racing line (positions, curvature, speed profile, braking zones, apexes). */
export function buildRacingLine(
  model: ModelArrays & { corners: Corner[] },
  opts: RacingLineOpts = {}
): RacingLine {
  const n = model.n;
  const offset = computeRacingOffsets(model, opts);

  const x = new Float64Array(n);
  const z = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    x[i] = model.x[i] + offset[i] * model.nx[i];
    z[i] = model.z[i] + offset[i] * model.nz[i];
  }

  // Arc length along the racing line.
  const sRl = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    sRl[i] = sRl[i - 1] + Math.hypot(x[i] - x[i - 1], z[i] - z[i - 1]);
  }
  const lengthRl = sRl[n - 1] + Math.hypot(x[0] - x[n - 1], z[0] - z[n - 1]);

  // Curvature via heading differences.
  const heading = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const ip = (i + 1) % n;
    heading[i] = Math.atan2(z[ip] - z[i], x[ip] - x[i]);
  }
  let kappa = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const im = wrapIndex(i - 1, n);
    const ip = (i + 1) % n;
    let ds = sRl[ip] - sRl[im];
    if (ds <= 0) ds += lengthRl;
    kappa[i] = ds > 1e-6 ? angleDelta(heading[ip], heading[im]) / ds : 0;
  }
  kappa = smoothCircular(kappa, 2);

  const vProfile = computeSpeedProfile(kappa, sRl, lengthRl, opts.muScale ?? 1);

  // Apexes: minimum-speed point within each corner window.
  const apexes: ApexPoint[] = [];
  for (const c of model.corners) {
    let best = -1;
    let bestV = Infinity;
    for (let i = 0; i < n; i++) {
      const s = model.s[i];
      const inWin = inRangeCircular(s, c.sEntry - 15, c.sExit + 15, model.length);
      if (inWin && vProfile[i] < bestV) {
        bestV = vProfile[i];
        best = i;
      }
    }
    if (best >= 0) apexes.push({ s: model.s[best], v: bestV, x: x[best], z: z[best] });
  }

  // Braking zones: sustained decel in the profile ending at a local minimum.
  const brakingZones: BrakingZone[] = [];
  const aLong = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const ip = (i + 1) % n;
    let ds = sRl[ip] - sRl[i];
    if (ds <= 0) ds += lengthRl;
    aLong[i] = (vProfile[ip] * vProfile[ip] - vProfile[i] * vProfile[i]) / (2 * Math.max(ds, 0.5));
  }
  let zoneStart = -1;
  for (let i = 0; i <= n; i++) {
    const idx = i % n;
    const braking = aLong[idx] < -6;
    if (braking && zoneStart < 0) zoneStart = idx;
    if (!braking && zoneStart >= 0) {
      const start = zoneStart;
      const end = idx;
      zoneStart = -1;
      const sStart = model.s[start];
      const sEnd = model.s[end];
      let len = sEnd - sStart;
      if (len < 0) len += model.length;
      if (len < 15) continue; // ignore tiny lifts
      const vEntry = vProfile[start];
      const vApex = vProfile[end];
      // Attach to the nearest corner by apex proximity.
      let cornerName = '';
      let bestD = Infinity;
      for (const c of model.corners) {
        const d = Math.abs(circDelta(c.sApex, sEnd, model.length));
        if (d < bestD) {
          bestD = d;
          cornerName = c.name;
        }
      }
      if (bestD > 200) cornerName = '';
      brakingZones.push({ sStart, sEnd, vEntry, vApex, cornerName });
    }
  }

  return { offset, x, z, kappa, sRl, lengthRl, vProfile, brakingZones, apexes };
}

/** Three-pass quasi-static speed profile over a closed loop. */
export function computeSpeedProfile(
  kappa: Float64Array,
  sArr: Float64Array,
  length: number,
  muScale: number
): Float64Array {
  const P = PROFILE_CAR;
  const n = kappa.length;
  const mu = P.muLat * P.muSafety * muScale;
  const q = 0.5 * P.rho * P.clA; // downforce = q * v^2
  const qd = 0.5 * P.rho * P.cdA; // drag = qd * v^2

  const v = new Float64Array(n);
  // Pass 1: corner-limited speed. Solve v^2*k = mu*(g + q v^2 / m).
  for (let i = 0; i < n; i++) {
    const k = Math.abs(kappa[i]);
    const denom = k - (mu * q) / P.m;
    if (k < 1e-5 || denom <= 1e-7) {
      v[i] = P.vMax;
    } else {
      v[i] = Math.min(P.vMax, Math.sqrt((mu * P.g) / denom));
    }
  }

  const dsAt = (i: number) => {
    const ip = (i + 1) % n;
    let ds = sArr[ip] - sArr[i];
    if (ds <= 0) ds += length;
    return Math.max(ds, 0.25);
  };

  // Passes 2 and 3 share a friction-ellipse budget: the longitudinal grip at
  // any point is what the local lateral demand leaves over. Straight braking
  // zones get nearly full grip; braking that overlaps corner entry gets much
  // less. This is what makes speeds through long tightening entries feasible.
  const longBudget = (idx: number, vRef: number): number => {
    const load = P.g + (q * vRef * vRef) / P.m; // per-mass load
    const aLatCap = mu * load;
    const aLatNeed = vRef * vRef * Math.abs(kappa[idx]);
    const latFrac = Math.min(0.95, aLatNeed / Math.max(1, aLatCap));
    return Math.sqrt(Math.max(0.08, 1 - latFrac * latFrac));
  };

  // Pass 2: backward braking limit (two wraps to converge on the closed loop).
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 2 * n - 1; i >= 0; i--) {
      const idx = i % n;
      const next = (idx + 1) % n;
      const ds = dsAt(idx);
      const vn = v[next];
      const load = P.m * P.g + q * vn * vn;
      const budget = longBudget(next, vn) * 0.92;
      const aBrake = (mu * budget * load + qd * vn * vn) / P.m;
      const vAllow = Math.sqrt(vn * vn + 2 * aBrake * ds);
      if (v[idx] > vAllow) v[idx] = vAllow;
    }
  }

  // Pass 3: forward acceleration limit.
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < 2 * n; i++) {
      const idx = i % n;
      const prev = wrapIndex(idx - 1, n);
      const ds = dsAt(prev);
      const vp = v[prev];
      const load = P.m * P.g + q * vp * vp;
      const budget = longBudget(prev, vp);
      const aTraction = (mu * P.tractionFrac * budget * load) / P.m;
      const aPower = P.pMax / (P.m * Math.max(vp, 8));
      const a = Math.max(0.5, Math.min(aTraction, aPower) - (qd * vp * vp) / P.m);
      const vAllow = Math.sqrt(vp * vp + 2 * a * ds);
      if (v[idx] > vAllow) v[idx] = vAllow;
    }
  }

  return v;
}

function inRangeCircular(s: number, a: number, b: number, L: number): boolean {
  const sa = ((a % L) + L) % L;
  const sb = ((b % L) + L) % L;
  const ss = ((s % L) + L) % L;
  if (sa <= sb) return ss >= sa && ss <= sb;
  return ss >= sa || ss <= sb;
}

function circDelta(a: number, b: number, L: number): number {
  let d = (a - b) % L;
  if (d > L / 2) d -= L;
  if (d < -L / 2) d += L;
  return d;
}
