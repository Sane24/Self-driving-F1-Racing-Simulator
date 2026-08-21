// Core math utilities. All units SI: meters, seconds, radians, kilograms.

export const TAU = Math.PI * 2;

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Wrap value into [0, m). */
export function wrap(v: number, m: number): number {
  const r = v % m;
  return r < 0 ? r + m : r;
}

/** Signed smallest difference a-b wrapped to (-m/2, m/2]. Useful for circular arc-length deltas. */
export function wrapDelta(a: number, b: number, m: number): number {
  let d = (a - b) % m;
  if (d > m / 2) d -= m;
  if (d < -m / 2) d += m;
  return d;
}

/** Smallest signed angle difference a-b in (-PI, PI]. */
export function angleDelta(a: number, b: number): number {
  let d = (a - b) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d <= -Math.PI) d += TAU;
  return d;
}

/** Exponential smoothing factor that is framerate independent. */
export function damp(current: number, target: number, lambda: number, dt: number): number {
  return lerp(current, target, 1 - Math.exp(-lambda * dt));
}

export function dist2(ax: number, az: number, bx: number, bz: number): number {
  const dx = ax - bx;
  const dz = az - bz;
  return dx * dx + dz * dz;
}

/** Deterministic seeded RNG (mulberry32). */
export function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randRange(rng: () => number, lo: number, hi: number): number {
  return lo + (hi - lo) * rng();
}

/** Smooth 1D value noise in [-1,1] driven by time; deterministic per seed. */
export class SlowNoise {
  private rng: () => number;
  private t = 0;
  private v0 = 0;
  private v1 = 0;
  private period: number;
  constructor(seed: number, period = 2.5) {
    this.rng = makeRng(seed);
    this.period = period;
    this.v0 = this.rng() * 2 - 1;
    this.v1 = this.rng() * 2 - 1;
  }
  sample(dt: number): number {
    this.t += dt / this.period;
    while (this.t >= 1) {
      this.t -= 1;
      this.v0 = this.v1;
      this.v1 = this.rng() * 2 - 1;
    }
    const u = this.t * this.t * (3 - 2 * this.t);
    return this.v0 + (this.v1 - this.v0) * u;
  }
}

/** Circular moving average smoothing of a Float64Array (window = 2*half+1). */
export function smoothCircular(arr: Float64Array, half: number): Float64Array {
  const n = arr.length;
  const out = new Float64Array(n);
  if (half <= 0 || n < 3) {
    out.set(arr);
    return out;
  }
  const w = 2 * half + 1;
  let sum = 0;
  for (let k = -half; k <= half; k++) sum += arr[wrapIndex(k, n)];
  for (let i = 0; i < n; i++) {
    out[i] = sum / w;
    sum -= arr[wrapIndex(i - half, n)];
    sum += arr[wrapIndex(i + half + 1, n)];
  }
  return out;
}

export function wrapIndex(i: number, n: number): number {
  const r = i % n;
  return r < 0 ? r + n : r;
}

/** Format seconds as m:ss.mmm */
export function formatTime(t: number | null | undefined): string {
  if (t == null || !isFinite(t) || t <= 0) return '--:--.---';
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  const sStr = s.toFixed(3).padStart(6, '0');
  return `${m}:${sStr}`;
}

export function formatGap(t: number): string {
  if (!isFinite(t)) return '';
  return `+${t.toFixed(3)}`;
}
