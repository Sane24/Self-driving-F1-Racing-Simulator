// Shared UI components: minimap, speed chart, small widgets.

import { useEffect, useMemo, useRef, useState } from 'react';
import { formatTime } from '../core/math';
import type { Session } from '../sim/session';
import type { TrackModel, TrackSource } from '../track/types';
import { buildTrackModel } from '../track/builder';

/** Re-render pulse for HUD panels (keeps React out of the render loop). */
export function useUiTick(hz = 8): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 1000 / hz);
    return () => clearInterval(id);
  }, [hz]);
  return tick;
}

// ---------------------------------------------------------------- minimap

interface MinimapProps {
  session: Session;
  focusId: number;
  size?: number;
  tick: number;
  onPickCar?: (id: number) => void;
}

export function Minimap({ session, focusId, size = 190, tick, onPickCar }: MinimapProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const transform = useMemo(() => fitTransform(session.model, size, 14), [session, size]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const g = canvas.getContext('2d')!;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== size * dpr) {
      canvas.width = size * dpr;
      canvas.height = size * dpr;
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, size, size);
    const m = session.model;
    const t = transform;

    // Track outline.
    g.beginPath();
    for (let i = 0; i <= m.n; i += 3) {
      const ii = i % m.n;
      const [x, y] = t(m.x[ii], m.z[ii]);
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.closePath();
    g.lineWidth = 5;
    g.strokeStyle = 'rgba(255,255,255,0.22)';
    g.stroke();
    g.lineWidth = 3;
    g.strokeStyle = 'rgba(255,255,255,0.55)';
    g.stroke();

    // Start line.
    {
      const [x, y] = t(m.x[0], m.z[0]);
      g.fillStyle = '#ffffff';
      g.fillRect(x - 3, y - 3, 6, 6);
    }

    // Cars.
    for (const car of session.world.cars) {
      const [x, y] = t(car.st.x, car.st.z);
      g.beginPath();
      g.arc(x, y, car.id === focusId ? 5 : 3.6, 0, Math.PI * 2);
      g.fillStyle = car.color;
      g.fill();
      if (car.id === focusId) {
        g.lineWidth = 1.6;
        g.strokeStyle = '#ffffff';
        g.stroke();
      }
      if (car.isPlayer) {
        g.lineWidth = 1.4;
        g.strokeStyle = '#ffd12e';
        g.stroke();
      }
    }
  }, [session, tick, focusId, size, transform]);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: size, height: size, cursor: onPickCar ? 'pointer' : 'default' }}
      onClick={(e) => {
        if (!onPickCar) return;
        const rect = (e.target as HTMLCanvasElement).getBoundingClientRect();
        const px = e.clientX - rect.left;
        const py = e.clientY - rect.top;
        let best = -1;
        let bestD = 12 * 12;
        for (const car of session.world.cars) {
          const [x, y] = transform(car.st.x, car.st.z);
          const d = (x - px) ** 2 + (y - py) ** 2;
          if (d < bestD) {
            bestD = d;
            best = car.id;
          }
        }
        if (best >= 0) onPickCar(best);
      }}
    />
  );
}

function fitTransform(model: TrackModel, size: number, pad: number): (x: number, z: number) => [number, number] {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < model.n; i += 4) {
    minX = Math.min(minX, model.x[i]);
    maxX = Math.max(maxX, model.x[i]);
    minZ = Math.min(minZ, model.z[i]);
    maxZ = Math.max(maxZ, model.z[i]);
  }
  const scale = Math.min((size - pad * 2) / (maxX - minX || 1), (size - pad * 2) / (maxZ - minZ || 1));
  const ox = (size - (maxX - minX) * scale) / 2;
  const oz = (size - (maxZ - minZ) * scale) / 2;
  return (x, z) => [(x - minX) * scale + ox, (z - minZ) * scale + oz];
}

// ------------------------------------------------------------- track thumb

const thumbCache = new Map<string, TrackModel>();

export function TrackThumb({ source, width = 180, height = 110, color = 'rgba(255,255,255,0.85)' }: { source: TrackSource; width?: number; height?: number; color?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let model = thumbCache.get(source.id + source.points.length);
    if (!model) {
      try {
        model = buildTrackModel(source, 1);
        thumbCache.set(source.id + source.points.length, model);
      } catch {
        return;
      }
    }
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    const g = canvas.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, width, height);
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < model.n; i += 4) {
      minX = Math.min(minX, model.x[i]);
      maxX = Math.max(maxX, model.x[i]);
      minZ = Math.min(minZ, model.z[i]);
      maxZ = Math.max(maxZ, model.z[i]);
    }
    const pad = 10;
    const scale = Math.min((width - pad * 2) / (maxX - minX || 1), (height - pad * 2) / (maxZ - minZ || 1));
    const ox = (width - (maxX - minX) * scale) / 2;
    const oz = (height - (maxZ - minZ) * scale) / 2;
    g.beginPath();
    for (let i = 0; i <= model.n; i += 3) {
      const ii = i % model.n;
      const x = (model.x[ii] - minX) * scale + ox;
      const y = (model.z[ii] - minZ) * scale + oz;
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.closePath();
    g.lineWidth = 4;
    g.strokeStyle = color;
    g.lineJoin = 'round';
    g.stroke();
    // Start marker.
    const sx = (model.x[0] - minX) * scale + ox;
    const sy = (model.z[0] - minZ) * scale + oz;
    g.fillStyle = '#e10600';
    g.fillRect(sx - 2.5, sy - 2.5, 5, 5);
  }, [source, width, height, color]);
  return <canvas ref={canvasRef} style={{ width, height }} />;
}

export function getTrackModelCached(source: TrackSource): TrackModel | null {
  let model = thumbCache.get(source.id + source.points.length);
  if (!model) {
    try {
      model = buildTrackModel(source, 1);
      thumbCache.set(source.id + source.points.length, model);
    } catch {
      return null;
    }
  }
  return model;
}

/** Tiny engineering sparkline: |curvature| or target speed along the lap. */
export function TrackSparkline({
  source,
  kind,
  width = 190,
  height = 30,
  color = '#16181a',
}: {
  source: TrackSource;
  kind: 'kappa' | 'speed';
  width?: number;
  height?: number;
  color?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    const model = getTrackModelCached(source);
    if (!canvas || !model) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    const g = canvas.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, width, height);
    const data =
      kind === 'kappa'
        ? Array.from(model.kappa, (k) => Math.abs(k))
        : Array.from(model.racingLine.vProfile);
    const max = Math.max(...data) || 1;
    g.beginPath();
    for (let i = 0; i < data.length; i += 3) {
      const x = (i / data.length) * width;
      const y = height - 2 - (data[i] / max) * (height - 5);
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.strokeStyle = color;
    g.lineWidth = 1;
    g.stroke();
  }, [source, kind, width, height, color]);
  return <canvas ref={canvasRef} style={{ width, height, display: 'block' }} />;
}

// ------------------------------------------------------------- speed chart

interface SpeedChartProps {
  session: Session;
  carId: number;
  width: number;
  height: number;
  tick: number;
}

export function SpeedChart({ session, carId, width, height, tick }: SpeedChartProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    const g = canvas.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, width, height);
    const m = session.model;
    const L = m.length;
    const vMax = Math.max(...m.racingLine.vProfile) * 3.6 * 1.06;
    const X = (s: number) => (s / L) * (width - 44) + 38;
    const Y = (v: number) => height - 18 - (v / vMax) * (height - 30);

    // Axes.
    g.strokeStyle = 'rgba(255,255,255,0.12)';
    g.fillStyle = 'rgba(255,255,255,0.45)';
    g.font = '9px system-ui';
    g.lineWidth = 1;
    for (let v = 0; v <= vMax; v += 100) {
      g.beginPath();
      g.moveTo(38, Y(v));
      g.lineTo(width - 6, Y(v));
      g.stroke();
      g.fillText(`${v}`, 8, Y(v) + 3);
    }
    // Sector shading.
    g.fillStyle = 'rgba(255,255,255,0.03)';
    g.fillRect(X(m.sectors[1]), 8, X(m.sectors[2]) - X(m.sectors[1]), height - 26);

    // Ideal profile.
    g.beginPath();
    for (let i = 0; i < m.n; i += 4) {
      const x = X(m.s[i]);
      const y = Y(m.racingLine.vProfile[i] * 3.6);
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.strokeStyle = 'rgba(39,200,240,0.6)';
    g.lineWidth = 1.4;
    g.stroke();

    // Last lap + current lap.
    const traces = session.traces(carId);
    const draw = (pts: { s: number; v: number }[], color: string, lw: number) => {
      if (pts.length < 2) return;
      g.beginPath();
      let started = false;
      let prevS = -1;
      for (const p of pts) {
        const x = X(p.s);
        const y = Y(p.v * 3.6);
        if (!started || p.s < prevS - 50) {
          g.moveTo(x, y);
          started = true;
        } else {
          g.lineTo(x, y);
        }
        prevS = p.s;
      }
      g.strokeStyle = color;
      g.lineWidth = lw;
      g.stroke();
    };
    draw(traces.last, 'rgba(255,255,255,0.38)', 1.2);
    draw(traces.cur, '#ffd12e', 1.8);

    // Control-input strips (current lap): throttle above brake, bottom band.
    const strip = (accessor: (p: { throttle: number; brake: number }) => number, color: string, baseY: number, amp: number) => {
      if (traces.cur.length < 2) return;
      g.beginPath();
      let started = false;
      let prevS = -1;
      for (const p of traces.cur) {
        const x = X(p.s);
        const y = baseY - accessor(p) * amp;
        if (!started || p.s < prevS - 50) {
          g.moveTo(x, y);
          started = true;
        } else {
          g.lineTo(x, y);
        }
        prevS = p.s;
      }
      g.strokeStyle = color;
      g.lineWidth = 1;
      g.stroke();
    };
    strip((p) => p.throttle, 'rgba(47,214,108,0.8)', height - 3, 13);
    strip((p) => p.brake, 'rgba(255,60,60,0.85)', height - 3, 13);

    // Legend.
    g.font = '10px system-ui';
    g.fillStyle = 'rgba(39,200,240,0.9)';
    g.fillText('ideal profile', 44, 14);
    g.fillStyle = '#ffd12e';
    g.fillText('current lap', 118, 14);
    g.fillStyle = 'rgba(255,255,255,0.55)';
    g.fillText('last lap', 186, 14);
    g.fillText('km/h vs track position', width - 122, 14);
  }, [session, carId, width, height, tick]);
  return <canvas ref={canvasRef} style={{ width, height }} />;
}

// ------------------------------------------------------------- widgets

export function Bar({ label, value, color, format }: { label: string; value: number; color: string; format?: string }) {
  return (
    <div className="bar-row">
      <span style={{ width: 52, color: 'var(--text-dim)' }}>{label}</span>
      <div className="bar-track">
        <div
          className="bar-fill"
          style={{
            width: `${Math.round(Math.min(1, Math.abs(value)) * 100)}%`,
            background: color,
            left: undefined,
          }}
        />
      </div>
      <span className="mono" style={{ width: 44, textAlign: 'right' }}>
        {format ?? `${Math.round(value * 100)}%`}
      </span>
    </div>
  );
}

export function KV({ k, v }: { k: string; v: string | number }) {
  return (
    <div className="kv">
      <span className="k">{k}</span>
      <span className="v">{v}</span>
    </div>
  );
}

export function VerdictChip({ verdict }: { verdict: 'PASS' | 'WARN' | 'FAIL' | 'N/A' }) {
  const cls = verdict === 'PASS' ? 'pass' : verdict === 'WARN' ? 'warn' : verdict === 'FAIL' ? 'fail' : 'na';
  return <span className={`chip ${cls}`}>{verdict}</span>;
}

export function lapStr(t: number | null | undefined): string {
  return formatTime(t);
}
