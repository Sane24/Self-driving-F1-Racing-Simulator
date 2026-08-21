// Track importers: GeoJSON, KML, SVG paths, CSV centerlines (x,y[,w_r,w_l]),
// and the native TrackSource JSON. All produce a TrackSource.

import type { TrackControlPoint, TrackSource } from './types';

export interface ImportResult {
  source: TrackSource;
  note: string;
}

export function importTrackFile(name: string, text: string, targetLength?: number): ImportResult {
  const lower = name.toLowerCase();
  if (lower.endsWith('.geojson') || looksLikeGeoJson(text)) return fromGeoJson(text, targetLength);
  if (lower.endsWith('.kml') || text.includes('<kml')) return fromKml(text, targetLength);
  if (lower.endsWith('.svg') || text.includes('<svg')) return fromSvg(text, targetLength);
  if (lower.endsWith('.csv') || /^[#\w]/.test(text.trim())) {
    try {
      return fromCsv(text, targetLength);
    } catch (e) {
      // fall through to JSON attempt
    }
  }
  return fromNativeJson(text);
}

function looksLikeGeoJson(text: string): boolean {
  return /"type"\s*:\s*"(Feature|FeatureCollection|LineString|Polygon)"/.test(text);
}

function finalize(
  pts: { x: number; y: number; elev?: number; w?: [number, number] }[],
  name: string,
  note: string,
  targetLength?: number,
  defaultHalfWidth = 6.5
): ImportResult {
  if (pts.length < 3) throw new Error('Need at least 3 points');
  // Drop a duplicated closing point.
  const first = pts[0];
  const last = pts[pts.length - 1];
  if (Math.hypot(first.x - last.x, first.y - last.y) < 1e-6) pts.pop();
  // Downsample very dense imports to a manageable control polygon.
  const maxPts = 420;
  let out = pts;
  if (pts.length > maxPts) {
    const stride = Math.ceil(pts.length / maxPts);
    out = pts.filter((_, i) => i % stride === 0);
  }
  // Center coordinates.
  let cx = 0;
  let cy = 0;
  for (const p of out) {
    cx += p.x;
    cy += p.y;
  }
  cx /= out.length;
  cy /= out.length;
  const points: TrackControlPoint[] = out.map((p) => ({
    x: p.x - cx,
    y: p.y - cy,
    elev: p.elev,
    wl: p.w?.[1],
    wr: p.w?.[0],
  }));
  const source: TrackSource = {
    id: `import-${Date.now().toString(36)}`,
    name,
    points,
    defaultHalfWidth,
    targetLength,
    autoStart: true,
    custom: true,
    reference: note,
  };
  return { source, note };
}

// ------------------------------------------------------------------ GeoJSON

function fromGeoJson(text: string, targetLength?: number): ImportResult {
  const data = JSON.parse(text);
  let coords: number[][] | null = null;
  let name = 'GeoJSON track';

  const grab = (geom: { type?: string; coordinates?: unknown }): number[][] | null => {
    if (!geom) return null;
    if (geom.type === 'LineString') return geom.coordinates as number[][];
    if (geom.type === 'Polygon') return (geom.coordinates as number[][][])[0];
    if (geom.type === 'MultiLineString') {
      const lines = geom.coordinates as number[][][];
      return lines.reduce((a, b) => (b.length > a.length ? b : a), lines[0]);
    }
    return null;
  };

  if (data.type === 'FeatureCollection') {
    for (const f of data.features ?? []) {
      const c = grab(f.geometry);
      if (c && c.length > 8) {
        coords = c;
        name = f.properties?.name ?? name;
        break;
      }
    }
  } else if (data.type === 'Feature') {
    coords = grab(data.geometry);
    name = data.properties?.name ?? name;
  } else {
    coords = grab(data);
  }
  if (!coords) throw new Error('No LineString/Polygon found in GeoJSON');

  // Interpret as lon/lat when values are in geographic range, else planar.
  const isLonLat = coords.every((c) => Math.abs(c[0]) <= 180 && Math.abs(c[1]) <= 90);
  let pts: { x: number; y: number; elev?: number }[];
  if (isLonLat) {
    const lat0 = (coords.reduce((a, c) => a + c[1], 0) / coords.length) * (Math.PI / 180);
    const mPerLon = 111320 * Math.cos(lat0);
    const mPerLat = 110540;
    pts = coords.map((c) => ({ x: c[0] * mPerLon, y: c[1] * mPerLat, elev: c[2] }));
  } else {
    pts = coords.map((c) => ({ x: c[0], y: c[1], elev: c[2] }));
  }
  return finalize(pts, name, 'Imported from GeoJSON (WGS84 equirectangular projection).', targetLength);
}

// ---------------------------------------------------------------------- KML

function fromKml(text: string, targetLength?: number): ImportResult {
  const doc = new DOMParser().parseFromString(text, 'text/xml');
  const coordNodes = doc.getElementsByTagName('coordinates');
  if (!coordNodes.length) throw new Error('No <coordinates> in KML');
  let best = '';
  for (const node of Array.from(coordNodes)) {
    const t = node.textContent ?? '';
    if (t.length > best.length) best = t;
  }
  const coords = best
    .trim()
    .split(/\s+/)
    .map((triple) => triple.split(',').map(Number))
    .filter((c) => c.length >= 2 && c.every((v) => isFinite(v)));
  if (coords.length < 3) throw new Error('KML coordinates too short');
  const lat0 = (coords.reduce((a, c) => a + c[1], 0) / coords.length) * (Math.PI / 180);
  const mPerLon = 111320 * Math.cos(lat0);
  const pts = coords.map((c) => ({ x: c[0] * mPerLon, y: c[1] * 110540, elev: c[2] }));
  const nameNode = doc.getElementsByTagName('name')[0];
  return finalize(pts, nameNode?.textContent ?? 'KML track', 'Imported from KML.', targetLength);
}

// ---------------------------------------------------------------------- SVG

function fromSvg(text: string, targetLength?: number): ImportResult {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  // Prefer polygons/polylines, else sample the longest path via DOM API.
  const poly = doc.querySelector('polygon, polyline');
  let pts: { x: number; y: number }[] = [];
  if (poly) {
    const raw = (poly.getAttribute('points') ?? '').trim().split(/[\s,]+/).map(Number);
    for (let i = 0; i + 1 < raw.length; i += 2) pts.push({ x: raw[i], y: -raw[i + 1] });
  } else {
    const path = doc.querySelector('path');
    if (!path) throw new Error('No path/polygon in SVG');
    // Sample with the browser's geometry API on a live element.
    const holder = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const p2 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p2.setAttribute('d', path.getAttribute('d') ?? '');
    holder.appendChild(p2);
    holder.style.position = 'absolute';
    holder.style.opacity = '0';
    document.body.appendChild(holder);
    try {
      const len = p2.getTotalLength();
      const n = 320;
      for (let i = 0; i < n; i++) {
        const pt = p2.getPointAtLength((len * i) / n);
        pts.push({ x: pt.x, y: -pt.y });
      }
    } finally {
      holder.remove();
    }
  }
  if (pts.length < 3) throw new Error('SVG outline too short');
  return finalize(
    pts,
    'SVG traced track',
    'Traced from SVG outline (unitless; scaled to target length).',
    targetLength ?? 5000
  );
}

// ---------------------------------------------------------------------- CSV

/**
 * CSV centerline: `x_m,y_m[,w_tr_right_m,w_tr_left_m]` per row (the format used
 * by public racetrack databases). Header row optional, # comments ignored.
 */
function fromCsv(text: string, targetLength?: number): ImportResult {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#'));
  const pts: { x: number; y: number; w?: [number, number] }[] = [];
  for (const line of lines) {
    const parts = line.split(/[,;\t]/).map((s) => Number(s.trim()));
    if (parts.length < 2 || !isFinite(parts[0]) || !isFinite(parts[1])) continue;
    const p: { x: number; y: number; w?: [number, number] } = { x: parts[0], y: parts[1] };
    if (parts.length >= 4 && isFinite(parts[2]) && isFinite(parts[3])) {
      p.w = [parts[2], parts[3]];
    }
    pts.push(p);
  }
  if (pts.length < 3) throw new Error('CSV needs x,y rows');
  return finalize(pts, 'CSV centerline', 'Imported from CSV centerline data.', targetLength);
}

// -------------------------------------------------------------- native JSON

function fromNativeJson(text: string): ImportResult {
  const data = JSON.parse(text) as TrackSource;
  if (!Array.isArray(data.points) || data.points.length < 3) {
    throw new Error('JSON is not a track (needs points[])');
  }
  const source: TrackSource = {
    ...data,
    id: data.id?.startsWith('import') ? data.id : `import-${Date.now().toString(36)}`,
    custom: true,
    defaultHalfWidth: data.defaultHalfWidth || 6,
  };
  return { source, note: 'Imported native track JSON.' };
}
