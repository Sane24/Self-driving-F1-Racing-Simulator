// Track geometry validation: determines whether a TrackModel is internally
// consistent and suitable for simulation, BEFORE any car drives it.
// Dynamic validation (can agents actually lap it cleanly) lives in the
// session/metrics layer; this file is purely geometric.

import { wrapIndex } from '../core/math';
import type { TrackModel } from './types';

export type GateStatus = 'pass' | 'warn' | 'fail';

export interface GeometryGate {
  id: string;
  label: string;
  status: GateStatus;
  value: string | number | null;
  detail: string;
}

export interface GeometryReport {
  gates: GeometryGate[];
  verdict: GateStatus;
}

export function validateTrackGeometry(model: TrackModel): GeometryReport {
  const gates: GeometryGate[] = [];
  const n = model.n;

  // ---- centerline closure -------------------------------------------------
  {
    const dx = model.x[0] - model.x[n - 1];
    const dz = model.z[0] - model.z[n - 1];
    const gap = Math.hypot(dx, dz);
    gates.push(gate('closure', 'Centerline closure', gap <= model.ds * 2 ? 'pass' : 'fail',
      `${gap.toFixed(2)} m`, `end-to-start gap vs sample spacing ${model.ds.toFixed(1)} m`));
  }

  // ---- sample spacing uniformity -------------------------------------------
  {
    let min = Infinity, max = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const d = Math.hypot(model.x[j] - model.x[i], model.z[j] - model.z[i]);
      if (d < min) min = d;
      if (d > max) max = d;
    }
    const ratio = max / Math.max(1e-6, min);
    gates.push(gate('spacing', 'Sample spacing', ratio < 1.6 ? 'pass' : ratio < 2.5 ? 'warn' : 'fail',
      `${min.toFixed(2)}-${max.toFixed(2)} m`, 'arc-length resampling should be near uniform'));
  }

  // ---- self-intersection (spatial hash over segments) ----------------------
  {
    const cell = 12;
    const buckets = new Map<string, number[]>();
    const key = (cx: number, cz: number) => `${cx},${cz}`;
    for (let i = 0; i < n; i += 1) {
      const j = (i + 1) % n;
      const minX = Math.min(model.x[i], model.x[j]), maxX = Math.max(model.x[i], model.x[j]);
      const minZ = Math.min(model.z[i], model.z[j]), maxZ = Math.max(model.z[i], model.z[j]);
      for (let cx = Math.floor(minX / cell); cx <= Math.floor(maxX / cell); cx++) {
        for (let cz = Math.floor(minZ / cell); cz <= Math.floor(maxZ / cell); cz++) {
          const k = key(cx, cz);
          let arr = buckets.get(k);
          if (!arr) buckets.set(k, (arr = []));
          arr.push(i);
        }
      }
    }
    let hits = 0;
    let hitS = -1;
    for (const arr of buckets.values()) {
      for (let a = 0; a < arr.length; a++) {
        for (let b = a + 1; b < arr.length; b++) {
          const i = arr[a], j = arr[b];
          const sep = Math.min(Math.abs(i - j), n - Math.abs(i - j));
          if (sep < 8) continue; // within ~16 m of arc: chords legitimately neighbor
          if (segIntersect(
            model.x[i], model.z[i], model.x[(i + 1) % n], model.z[(i + 1) % n],
            model.x[j], model.z[j], model.x[(j + 1) % n], model.z[(j + 1) % n]
          )) {
            hits++;
            if (hitS < 0) hitS = model.s[i];
          }
        }
      }
    }
    gates.push(gate('selfIntersect', 'Self-intersection',
      hits === 0 ? 'pass' : hits <= 4 ? 'warn' : 'fail',
      hits,
      hits === 0
        ? 'no crossings'
        : hits <= 4
          ? `centerline passes cross near s=${hitS.toFixed(0)} m: sections overlap slightly (simulable, since localization is arc-continuous, but the geometry should be refined)`
          : `centerline crosses itself extensively (first near s=${hitS.toFixed(0)} m); not a drivable closed loop`));
  }

  // ---- minimum radius -------------------------------------------------------
  {
    let kMax = 0, at = 0;
    for (let i = 0; i < n; i++) {
      const k = Math.abs(model.kappa[i]);
      if (k > kMax) { kMax = k; at = model.s[i]; }
    }
    const rMin = kMax > 1e-9 ? 1 / kMax : Infinity;
    gates.push(gate('minRadius', 'Minimum radius', rMin >= 7 ? 'pass' : rMin >= 4.5 ? 'warn' : 'fail',
      `${rMin.toFixed(1)} m`, `tightest curvature at s=${at.toFixed(0)} m; hairpins below ~5 m radius are undrivable`));
  }

  // ---- curvature continuity (spikes) ----------------------------------------
  {
    let worst = 0, at = 0;
    for (let i = 0; i < n; i++) {
      const dk = Math.abs(model.kappa[(i + 1) % n] - model.kappa[i]) / model.ds;
      if (dk > worst) { worst = dk; at = model.s[i]; }
    }
    gates.push(gate('kappaCont', 'Curvature continuity', worst < 0.004 ? 'pass' : worst < 0.012 ? 'warn' : 'fail',
      `${worst.toFixed(4)} 1/m²`, `max |dκ/ds| at s=${at.toFixed(0)} m; spikes mean kinked control points`));
  }

  // ---- width feasibility -----------------------------------------------------
  {
    let minW = Infinity, at = 0;
    for (let i = 0; i < n; i++) {
      const w = model.wl[i] + model.wr[i];
      if (w < minW) { minW = w; at = model.s[i]; }
    }
    gates.push(gate('width', 'Width constraints', minW >= 7 ? 'pass' : minW >= 5 ? 'warn' : 'fail',
      `${minW.toFixed(1)} m`, `narrowest point at s=${at.toFixed(0)} m; car is 2.0 m wide`));
  }

  // ---- boundary inversion (fold-clamping engaged) ----------------------------
  {
    let clamped = 0;
    for (let i = 0; i < n; i++) {
      if (model.bl[i] < model.wl[i] - 0.01 || model.br[i] < model.wr[i] - 0.01) clamped++;
    }
    const frac = clamped / n;
    gates.push(gate('fold', 'Boundary inversion', frac < 0.02 ? 'pass' : frac < 0.08 ? 'warn' : 'fail',
      `${(frac * 100).toFixed(1)}%`, 'samples where the inner boundary had to be clamped against fold-over'));
  }

  // ---- grade and banking bounds ----------------------------------------------
  {
    let gMax = 0;
    for (let i = 0; i < n; i++) gMax = Math.max(gMax, Math.abs(model.grade[i]));
    gates.push(gate('grade', 'Grade', gMax < 0.12 ? 'pass' : gMax < 0.2 ? 'warn' : 'fail',
      `${(gMax * 100).toFixed(1)}%`, 'steepest slope along the centerline'));
    let bMax = 0;
    for (let i = 0; i < n; i++) bMax = Math.max(bMax, Math.abs(model.bank[i]));
    gates.push(gate('banking', 'Banking', bMax < 0.25 ? 'pass' : bMax < 0.4 ? 'warn' : 'fail',
      `${((bMax * 180) / Math.PI).toFixed(1)}°`, 'maximum banking angle'));
  }

  // ---- checkpoint ordering -----------------------------------------------------
  {
    let ordered = true;
    for (let i = 1; i < model.checkpoints.length; i++) {
      if (model.checkpoints[i] <= model.checkpoints[i - 1]) ordered = false;
    }
    gates.push(gate('checkpoints', 'Checkpoint ordering',
      ordered && model.checkpoints.length >= 10 ? 'pass' : 'fail',
      model.checkpoints.length, 'monotonic lap-progress gates'));
  }

  // ---- sector placement ----------------------------------------------------------
  {
    let worstK = 0;
    for (const ss of [model.sectors[1], model.sectors[2]]) {
      const i = Math.floor(ss / model.ds) % n;
      worstK = Math.max(worstK, Math.abs(model.kappa[i]));
    }
    gates.push(gate('sectors', 'Sector placement', worstK < 1 / 200 ? 'pass' : 'warn',
      `κ=${worstK.toFixed(4)}`, 'sector lines should sit on straights'));
  }

  // ---- racing-line corridor -------------------------------------------------------
  {
    let violations = 0;
    let maxOver = 0;
    for (let i = 0; i < n; i++) {
      const off = model.racingLine.offset[i];
      const margin = 0.9; // absolute floor: half car width minus curb allowance
      const over = Math.max(off - (model.wl[i] - margin), -(off + (model.wr[i] - margin)));
      if (over > 0.01) { violations++; maxOver = Math.max(maxOver, over); }
    }
    gates.push(gate('corridor', 'Racing-line corridor', violations === 0 ? 'pass' : violations < n * 0.01 ? 'warn' : 'fail',
      violations, violations ? `line leaves the drivable corridor by up to ${maxOver.toFixed(2)} m` : 'line stays inside track limits'));
  }

  // ---- racing line sanity: profile-integrated lap ------------------------------------
  {
    let ideal = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      let ds = model.racingLine.sRl[j] - model.racingLine.sRl[i];
      if (ds <= 0) ds += model.racingLine.lengthRl;
      ideal += ds / Math.max(5, (model.racingLine.vProfile[i] + model.racingLine.vProfile[j]) / 2);
    }
    const ref = model.source.referenceLap;
    const dev = ref ? Math.abs(ideal - ref) / ref : 0;
    const status: GateStatus = !ref || dev < 0.06 ? 'pass' : 'warn';
    gates.push(gate('idealLap', 'Speed-profile lap', status,
      fmtLap(ideal), ref
        ? `ideal vs real-world reference ${fmtLap(ref)} (${(dev * 100).toFixed(1)}% off; geometry fidelity, not a simulation blocker)`
        : 'no reference lap supplied'));
  }

  const verdict: GateStatus = gates.some((g) => g.status === 'fail')
    ? 'fail'
    : gates.some((g) => g.status === 'warn')
      ? 'warn'
      : 'pass';
  return { gates, verdict };
}

/** Profile-integrated ideal lap time, seconds. */
export function idealLapSeconds(model: TrackModel): number {
  let ideal = 0;
  for (let i = 0; i < model.n; i++) {
    const j = (i + 1) % model.n;
    let ds = model.racingLine.sRl[j] - model.racingLine.sRl[i];
    if (ds <= 0) ds += model.racingLine.lengthRl;
    ideal += ds / Math.max(5, (model.racingLine.vProfile[i] + model.racingLine.vProfile[j]) / 2);
  }
  return ideal;
}

function gate(id: string, label: string, status: GateStatus, value: string | number | null, detail: string): GeometryGate {
  return { id, label, status, value, detail };
}

function fmtLap(t: number): string {
  const m = Math.floor(t / 60);
  return `${m}:${(t - m * 60).toFixed(1).padStart(4, '0')}`;
}

function segIntersect(
  ax: number, az: number, bx: number, bz: number,
  cx: number, cz: number, dx: number, dz: number
): boolean {
  const d1 = cross(cx, cz, dx, dz, ax, az);
  const d2 = cross(cx, cz, dx, dz, bx, bz);
  const d3 = cross(ax, az, bx, bz, cx, cz);
  const d4 = cross(ax, az, bx, bz, dx, dz);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

function cross(ax: number, az: number, bx: number, bz: number, px: number, pz: number): number {
  return (bx - ax) * (pz - az) - (bz - az) * (px - ax);
}

// keep wrapIndex referenced for future gates without an unused-import error
void wrapIndex;
