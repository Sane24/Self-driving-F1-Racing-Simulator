// Builds a TrackModel (structured simulation environment) from a TrackSource.

import { angleDelta, clamp, smoothCircular, wrapIndex } from '../core/math';
import { buildRacingLine } from './racingLine';
import { sampleClosedSpline, type SplineInput } from './spline';
import type { Corner, CurbZone, FrenetPose, TrackModel, TrackSource } from './types';

const SAMPLE_DS = 2.0;

export function buildTrackModel(source: TrackSource, muScale = 1): TrackModel {
  // Plan (x east, y north) -> world (x, z = -y).
  const inputs: SplineInput[] = source.points.map((p) => ({
    x: p.x,
    z: -p.y,
    attrs: [
      p.wl ?? source.defaultHalfWidth,
      p.wr ?? source.defaultHalfWidth,
      p.elev ?? 0,
      p.bank ?? 0,
    ],
  }));

  let samples = sampleClosedSpline(inputs, SAMPLE_DS);

  // Rescale plan coordinates so total length matches the real circuit.
  if (source.targetLength && source.targetLength > 0) {
    let len = 0;
    for (let i = 0; i < samples.n; i++) {
      const j = (i + 1) % samples.n;
      len += Math.hypot(samples.x[j] - samples.x[i], samples.z[j] - samples.z[i]);
    }
    const f = source.targetLength / len;
    for (let i = 0; i < samples.n; i++) {
      samples.x[i] *= f;
      samples.z[i] *= f;
    }
    // Re-sample at uniform ds in real meters.
    const pts: SplineInput[] = [];
    const stride = Math.max(1, Math.floor(samples.n / Math.min(samples.n, 1200)));
    for (let i = 0; i < samples.n; i += stride) {
      pts.push({
        x: samples.x[i],
        z: samples.z[i],
        attrs: samples.attrs.map((a) => a[i]),
      });
    }
    samples = sampleClosedSpline(pts, SAMPLE_DS);
  }

  const n = samples.n;
  const x = samples.x;
  const z = samples.z;
  let wl = samples.attrs[0];
  let wr = samples.attrs[1];
  let elev = samples.attrs[2];
  let bank = samples.attrs[3];

  wl = smoothCircular(wl, 6);
  wr = smoothCircular(wr, 6);
  elev = smoothCircular(elev, 20);
  bank = smoothCircular(bank, 12);

  // Arc length.
  const s = new Float64Array(n);
  for (let i = 1; i < n; i++) s[i] = s[i - 1] + Math.hypot(x[i] - x[i - 1], z[i] - z[i - 1]);
  const length = s[n - 1] + Math.hypot(x[0] - x[n - 1], z[0] - z[n - 1]);
  const ds = length / n;

  // Tangents, normals, curvature.
  const tx = new Float64Array(n);
  const tz = new Float64Array(n);
  const nx = new Float64Array(n);
  const nz = new Float64Array(n);
  const heading = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const im = wrapIndex(i - 1, n);
    const ip = (i + 1) % n;
    let dx = x[ip] - x[im];
    let dz = z[ip] - z[im];
    const l = Math.hypot(dx, dz) || 1;
    dx /= l;
    dz /= l;
    tx[i] = dx;
    tz[i] = dz;
    nx[i] = -dz;
    nz[i] = dx;
    heading[i] = Math.atan2(dz, dx);
  }
  let kappa = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const im = wrapIndex(i - 1, n);
    const ip = (i + 1) % n;
    kappa[i] = angleDelta(heading[ip], heading[im]) / (2 * ds);
  }
  kappa = smoothCircular(kappa, 3);

  // Grade from elevation.
  let grade = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const im = wrapIndex(i - 1, n);
    const ip = (i + 1) % n;
    grade[i] = (elev[ip] - elev[im]) / (2 * ds);
  }
  grade = smoothCircular(grade, 8);

  // Boundary offsets clamped against fold-over on the inner side of tight corners.
  const bl = new Float64Array(n);
  const br = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const k = kappa[i];
    const fold = Math.abs(k) > 1e-6 ? 0.92 / Math.abs(k) : Infinity;
    bl[i] = k > 1e-6 ? Math.min(wl[i], fold) : wl[i];
    br[i] = k < -1e-6 ? Math.min(wr[i], fold) : wr[i];
  }

  const corners = detectCorners(kappa, s, length);
  const curbs = buildCurbs(corners, length);
  const checkpoints = buildCheckpoints(length);
  const sectors = buildSectors(kappa, s, length);

  const base = { n, x, z, nx, nz, kappa, wl, wr, s, length, corners };
  // Street circuits keep a bigger margin from the barriers.
  const racingLine = buildRacingLine(base, { muScale, margin: source.walls ? 2.3 : 1.7 });

  return {
    source,
    n,
    length,
    ds,
    s,
    x,
    z,
    elev,
    bank,
    tx,
    tz,
    nx,
    nz,
    kappa,
    wl,
    wr,
    grade,
    bl,
    br,
    corners,
    curbs,
    checkpoints,
    sectors,
    walls: !!source.walls,
    racingLine,
  };
}

function detectCorners(kappa: Float64Array, s: Float64Array, length: number): Corner[] {
  const n = kappa.length;
  const thresh = 1 / 210; // radius under ~210 m counts as a corner
  const regions: { start: number; end: number }[] = [];
  let start = -1;
  // Scan with wrap: find contiguous |kappa| > thresh regions.
  const above = (i: number) => Math.abs(kappa[wrapIndex(i, n)]) > thresh;
  // Find a starting index that is on a straight to make wrap handling simple.
  let origin = 0;
  for (let i = 0; i < n; i++) {
    if (!above(i)) {
      origin = i;
      break;
    }
  }
  for (let off = 0; off <= n; off++) {
    const i = (origin + off) % n;
    if (off < n && above(i)) {
      if (start < 0) start = i;
    } else if (start >= 0) {
      regions.push({ start, end: wrapIndex(i - 1, n) });
      start = -1;
    }
  }
  // Merge regions separated by short gaps (chicane elements stay separate above ~25 m).
  const merged: { start: number; end: number }[] = [];
  for (const r of regions) {
    const last = merged[merged.length - 1];
    if (last) {
      let gap = s[r.start] - s[last.end];
      if (gap < 0) gap += length;
      const sameDir =
        Math.sign(kappa[Math.floor((r.start + r.end) / 2) % n]) ===
        Math.sign(kappa[Math.floor((last.start + last.end) / 2) % n]);
      if (gap < 22 && sameDir) {
        last.end = r.end;
        continue;
      }
    }
    merged.push({ ...r });
  }

  const corners: Corner[] = [];
  let id = 1;
  for (const r of merged) {
    // Length of region.
    let regLen = s[r.end] - s[r.start];
    if (regLen < 0) regLen += length;
    if (regLen < 8) continue;
    // Apex = max |kappa|.
    let apexIdx = r.start;
    let maxK = 0;
    let count = r.end - r.start;
    if (count < 0) count += n;
    let meanK = 0;
    for (let off = 0; off <= count; off++) {
      const i = (r.start + off) % n;
      meanK += kappa[i];
      if (Math.abs(kappa[i]) > maxK) {
        maxK = Math.abs(kappa[i]);
        apexIdx = i;
      }
    }
    meanK /= count + 1;
    corners.push({
      id,
      name: `T${id}`,
      sEntry: s[r.start],
      sApex: s[apexIdx],
      sExit: s[r.end],
      dir: meanK >= 0 ? 1 : -1,
      minRadius: maxK > 1e-6 ? 1 / maxK : 9999,
    });
    id++;
  }
  return corners;
}

function buildCurbs(corners: Corner[], length: number): CurbZone[] {
  const curbs: CurbZone[] = [];
  for (const c of corners) {
    let cornerLen = c.sExit - c.sEntry;
    if (cornerLen < 0) cornerLen += length;
    const apexHalf = Math.min(45, cornerLen * 0.6 + 12);
    // Inner curb around the apex.
    curbs.push({
      sStart: c.sApex - apexHalf * 0.55,
      sEnd: c.sApex + apexHalf * 0.45,
      side: c.dir,
    });
    // Outer curb at the exit.
    if (c.minRadius < 120) {
      curbs.push({
        sStart: c.sExit - 5,
        sEnd: c.sExit + Math.min(42, cornerLen * 0.5 + 15),
        side: -c.dir as 1 | -1,
      });
    }
  }
  // Normalize into [0, length).
  for (const c of curbs) {
    c.sStart = ((c.sStart % length) + length) % length;
    c.sEnd = ((c.sEnd % length) + length) % length;
  }
  return curbs;
}

function buildCheckpoints(length: number): number[] {
  const count = 20;
  const cps: number[] = [];
  for (let i = 1; i < count; i++) cps.push((length * i) / count);
  return cps;
}

function buildSectors(
  kappa: Float64Array,
  s: Float64Array,
  length: number
): [number, number, number] {
  // Split near L/3 and 2L/3, snapped to the straightest sample within +-250 m.
  const n = kappa.length;
  const pick = (target: number) => {
    let best = target;
    let bestK = Infinity;
    for (let i = 0; i < n; i++) {
      let d = Math.abs(s[i] - target);
      d = Math.min(d, length - d);
      if (d < 250) {
        const k = Math.abs(kappa[i]);
        if (k < bestK) {
          bestK = k;
          best = s[i];
        }
      }
    }
    return best;
  };
  return [0, pick(length / 3), pick((2 * length) / 3)];
}

// ---------------------------------------------------------------------------
// Frenet localization
// ---------------------------------------------------------------------------

/**
 * Locate a world position on the track. `hint` is the previous sample index for
 * fast local search; pass -1 to force a global search.
 */
export function localize(model: TrackModel, px: number, pz: number, hint: number): FrenetPose {
  const n = model.n;
  let idx: number;
  if (hint >= 0) {
    idx = hint;
    let bestD = sampleDist2(model, idx, px, pz);
    // Walk locally in both directions (cars move < 1 sample per physics tick).
    for (let dir = -1; dir <= 1; dir += 2) {
      let i = idx;
      for (let step = 0; step < 45; step++) {
        const j = wrapIndex(i + dir, n);
        const d = sampleDist2(model, j, px, pz);
        if (d < bestD) {
          bestD = d;
          idx = j;
          i = j;
        } else break;
      }
    }
    // If we drifted way off (teleport, reset), fall back to global.
    if (bestD > 150 * 150) idx = globalNearest(model, px, pz);
  } else {
    idx = globalNearest(model, px, pz);
  }

  // Project onto the segment idx -> idx+1 (or previous if behind).
  const ip = (idx + 1) % n;
  let ax = model.x[idx];
  let az = model.z[idx];
  let bx = model.x[ip];
  let bz = model.z[ip];
  let abx = bx - ax;
  let abz = bz - az;
  let ab2 = abx * abx + abz * abz;
  let u = ab2 > 1e-9 ? ((px - ax) * abx + (pz - az) * abz) / ab2 : 0;
  let i0 = idx;
  let i1 = ip;
  if (u < 0) {
    // Project onto previous segment.
    const im = wrapIndex(idx - 1, n);
    ax = model.x[im];
    az = model.z[im];
    bx = model.x[idx];
    bz = model.z[idx];
    abx = bx - ax;
    abz = bz - az;
    ab2 = abx * abx + abz * abz;
    u = ab2 > 1e-9 ? ((px - ax) * abx + (pz - az) * abz) / ab2 : 0;
    i0 = im;
    i1 = idx;
  }
  u = clamp(u, 0, 1);

  const segLen = Math.sqrt(ab2);
  let sVal = model.s[i0] + u * segLen;
  if (sVal >= model.length) sVal -= model.length;

  const lx = ax + abx * u;
  const lz = az + abz * u;

  const mix = (arr: Float64Array) => arr[i0] * (1 - u) + arr[i1] * u;
  const nxv = mix(model.nx);
  const nzv = mix(model.nz);
  const txv = mix(model.tx);
  const tzv = mix(model.tz);
  const d = (px - lx) * nxv + (pz - lz) * nzv;

  return {
    idx: i0,
    s: sVal,
    d,
    heading: Math.atan2(tzv, txv),
    kappa: mix(model.kappa),
    wl: mix(model.wl),
    wr: mix(model.wr),
    elev: mix(model.elev),
    grade: mix(model.grade),
    bank: mix(model.bank),
    nx: nxv,
    nz: nzv,
    tx: txv,
    tz: tzv,
  };
}

function sampleDist2(model: TrackModel, i: number, px: number, pz: number): number {
  const dx = model.x[i] - px;
  const dz = model.z[i] - pz;
  return dx * dx + dz * dz;
}

function globalNearest(model: TrackModel, px: number, pz: number): number {
  let best = 0;
  let bestD = Infinity;
  const stride = Math.max(1, Math.floor(model.n / 400));
  for (let i = 0; i < model.n; i += stride) {
    const d = sampleDist2(model, i, px, pz);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  // Refine around the coarse winner.
  for (let off = -stride; off <= stride; off++) {
    const i = wrapIndex(best + off, model.n);
    const d = sampleDist2(model, i, px, pz);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/** Interpolated model attribute lookup at arbitrary s. */
export function atS(
  model: TrackModel,
  sQuery: number
): { x: number; z: number; nx: number; nz: number; tx: number; tz: number; elev: number; kappa: number; wl: number; wr: number; heading: number } {
  const L = model.length;
  let sv = ((sQuery % L) + L) % L;
  const f = sv / model.ds;
  const i0 = Math.min(model.n - 1, Math.floor(f)) % model.n;
  const i1 = (i0 + 1) % model.n;
  const u = clamp(f - i0, 0, 1);
  const mix = (arr: Float64Array) => arr[i0] * (1 - u) + arr[i1] * u;
  return {
    x: mix(model.x),
    z: mix(model.z),
    nx: mix(model.nx),
    nz: mix(model.nz),
    tx: mix(model.tx),
    tz: mix(model.tz),
    elev: mix(model.elev),
    kappa: mix(model.kappa),
    wl: mix(model.wl),
    wr: mix(model.wr),
    heading: Math.atan2(mix(model.tz), mix(model.tx)),
  };
}

/** Racing line offset at arbitrary s. */
export function racingOffsetAtS(model: TrackModel, sQuery: number): number {
  const L = model.length;
  const sv = ((sQuery % L) + L) % L;
  const f = sv / model.ds;
  const i0 = Math.min(model.n - 1, Math.floor(f)) % model.n;
  const i1 = (i0 + 1) % model.n;
  const u = clamp(f - i0, 0, 1);
  return model.racingLine.offset[i0] * (1 - u) + model.racingLine.offset[i1] * u;
}

/** Profile speed at arbitrary s. */
export function profileSpeedAtS(model: TrackModel, sQuery: number): number {
  const L = model.length;
  const sv = ((sQuery % L) + L) % L;
  const f = sv / model.ds;
  const i0 = Math.min(model.n - 1, Math.floor(f)) % model.n;
  const i1 = (i0 + 1) % model.n;
  const u = clamp(f - i0, 0, 1);
  return model.racingLine.vProfile[i0] * (1 - u) + model.racingLine.vProfile[i1] * u;
}

/** Is s inside a curb zone on the given side? */
export function inCurb(model: TrackModel, sQuery: number, side: 1 | -1): boolean {
  const L = model.length;
  const sv = ((sQuery % L) + L) % L;
  for (const c of model.curbs) {
    if (c.side !== side) continue;
    if (c.sStart <= c.sEnd) {
      if (sv >= c.sStart && sv <= c.sEnd) return true;
    } else if (sv >= c.sStart || sv <= c.sEnd) return true;
  }
  return false;
}
