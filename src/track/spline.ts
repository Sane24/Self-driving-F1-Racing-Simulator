// Closed centripetal Catmull-Rom spline sampling with attribute interpolation.

import { wrapIndex } from '../core/math';

export interface SplineInput {
  x: number;
  z: number;
  attrs: number[]; // per-point scalar attributes (wl, wr, elev, bank, ...)
}

export interface SplineSamples {
  x: Float64Array;
  z: Float64Array;
  attrs: Float64Array[]; // one array per attribute channel
  n: number;
}

/**
 * Sample a closed centripetal Catmull-Rom curve through `pts` at roughly `ds` spacing.
 * Attributes are interpolated linearly along each segment and can be smoothed later.
 */
export function sampleClosedSpline(pts: SplineInput[], ds: number): SplineSamples {
  const np = pts.length;
  if (np < 3) throw new Error('Track needs at least 3 control points');
  const nAttrs = pts[0].attrs.length;

  // Dense polyline pass: adaptive subdivision per segment.
  const dense: { x: number; z: number; attrs: number[] }[] = [];
  for (let i = 0; i < np; i++) {
    const p0 = pts[wrapIndex(i - 1, np)];
    const p1 = pts[i];
    const p2 = pts[wrapIndex(i + 1, np)];
    const p3 = pts[wrapIndex(i + 2, np)];
    const chord = Math.hypot(p2.x - p1.x, p2.z - p1.z);
    const k = Math.max(4, Math.ceil(chord / Math.max(0.5, ds * 0.4)));
    for (let j = 0; j < k; j++) {
      const t = j / k;
      const pt = centripetalCR(p0, p1, p2, p3, t);
      const attrs: number[] = new Array(nAttrs);
      for (let a = 0; a < nAttrs; a++) attrs[a] = p1.attrs[a] + (p2.attrs[a] - p1.attrs[a]) * t;
      dense.push({ x: pt.x, z: pt.z, attrs });
    }
  }

  // Cumulative length of the dense closed polyline.
  const m = dense.length;
  const cum = new Float64Array(m + 1);
  for (let i = 0; i < m; i++) {
    const a = dense[i];
    const b = dense[(i + 1) % m];
    cum[i + 1] = cum[i] + Math.hypot(b.x - a.x, b.z - a.z);
  }
  const total = cum[m];
  const n = Math.max(32, Math.round(total / ds));
  const step = total / n;

  // Uniform arc-length resampling.
  const outX = new Float64Array(n);
  const outZ = new Float64Array(n);
  const outAttrs: Float64Array[] = [];
  for (let a = 0; a < nAttrs; a++) outAttrs.push(new Float64Array(n));

  let seg = 0;
  for (let i = 0; i < n; i++) {
    const target = i * step;
    while (seg < m - 1 && cum[seg + 1] < target) seg++;
    const a = dense[seg];
    const b = dense[(seg + 1) % m];
    const segLen = cum[seg + 1] - cum[seg];
    const u = segLen > 1e-9 ? (target - cum[seg]) / segLen : 0;
    outX[i] = a.x + (b.x - a.x) * u;
    outZ[i] = a.z + (b.z - a.z) * u;
    for (let c = 0; c < nAttrs; c++) outAttrs[c][i] = a.attrs[c] + (b.attrs[c] - a.attrs[c]) * u;
  }

  return { x: outX, z: outZ, attrs: outAttrs, n };
}

function centripetalCR(
  p0: { x: number; z: number },
  p1: { x: number; z: number },
  p2: { x: number; z: number },
  p3: { x: number; z: number },
  t: number
): { x: number; z: number } {
  // Centripetal parameterization (alpha = 0.5) avoids loops and cusps.
  const t0 = 0;
  const t1 = t0 + Math.sqrt(Math.hypot(p1.x - p0.x, p1.z - p0.z)) || t0 + 1e-4;
  const t2 = t1 + Math.sqrt(Math.hypot(p2.x - p1.x, p2.z - p1.z)) || t1 + 1e-4;
  const t3 = t2 + Math.sqrt(Math.hypot(p3.x - p2.x, p3.z - p2.z)) || t2 + 1e-4;
  const tt = t1 + (t2 - t1) * t;

  const a1x = lerpT(p0.x, p1.x, t0, t1, tt);
  const a1z = lerpT(p0.z, p1.z, t0, t1, tt);
  const a2x = lerpT(p1.x, p2.x, t1, t2, tt);
  const a2z = lerpT(p1.z, p2.z, t1, t2, tt);
  const a3x = lerpT(p2.x, p3.x, t2, t3, tt);
  const a3z = lerpT(p2.z, p3.z, t2, t3, tt);

  const b1x = lerpT(a1x, a2x, t0, t2, tt);
  const b1z = lerpT(a1z, a2z, t0, t2, tt);
  const b2x = lerpT(a2x, a3x, t1, t3, tt);
  const b2z = lerpT(a2z, a3z, t1, t3, tt);

  return { x: lerpT(b1x, b2x, t1, t2, tt), z: lerpT(b1z, b2z, t1, t2, tt) };
}

function lerpT(a: number, b: number, ta: number, tb: number, t: number): number {
  if (Math.abs(tb - ta) < 1e-9) return a;
  const u = (t - ta) / (tb - ta);
  return a + (b - a) * u;
}
