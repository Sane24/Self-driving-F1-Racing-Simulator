// Track data model.
//
// Coordinate conventions:
//  - Authoring / import coordinates are map-plan: x = east, y = north (meters).
//  - World coordinates are three.js: X = east, Y = up (elevation), Z = south (-north).
//    The builder converts plan (x, y) -> world (x, z = -y).
//  - Along the track, tangent t = (tx, tz). The lateral normal is n = (-tz, tx).
//    Lateral offsets d are measured along +n. Signed curvature kappa > 0 means the
//    track is turning toward +n. The inner side of a corner is sign(kappa).

export interface TrackControlPoint {
  x: number; // plan east, meters (or arbitrary units if targetLength set)
  y: number; // plan north
  /** halfwidth on +n side, meters (optional override) */
  wl?: number;
  /** halfwidth on -n side, meters (optional override) */
  wr?: number;
  /** elevation, meters */
  elev?: number;
  /** banking, radians; positive raises the -n side (helps +n turns) */
  bank?: number;
}

export interface TrackSource {
  id: string;
  name: string;
  location?: string;
  flag?: string; // emoji
  /** closed-loop control points, in driving order; first point should sit on the start/finish straight */
  points: TrackControlPoint[];
  /** default halfwidth (track width / 2), meters */
  defaultHalfWidth: number;
  /** if set, plan coordinates are uniformly rescaled so total length matches (meters) */
  targetLength?: number;
  /** street circuit: hard barriers at the track edge instead of runoff */
  walls?: boolean;
  /** rotate samples so the lap starts on the longest straight (used for imports) */
  autoStart?: boolean;
  description?: string;
  /** provenance note, e.g. "recreated from public map references" */
  reference?: string;
  custom?: boolean;
  /** approx real-world lap record, seconds (display only) */
  referenceLap?: number;
}

export interface Corner {
  id: number;
  name: string; // "T1", "T2", ...
  sEntry: number;
  sApex: number;
  sExit: number;
  dir: 1 | -1; // sign of kappa
  minRadius: number;
}

export interface CurbZone {
  sStart: number;
  sEnd: number;
  side: 1 | -1; // +1 = +n side
}

export interface BrakingZone {
  sStart: number; // centerline s where braking begins
  sEnd: number; // apex (min speed point)
  vEntry: number;
  vApex: number;
  cornerName: string;
}

export interface ApexPoint {
  s: number; // centerline s
  v: number; // profile speed at apex
  x: number;
  z: number;
}

export interface RacingLine {
  /** lateral offset from centerline per sample (along +n) */
  offset: Float64Array;
  /** racing line world positions per sample */
  x: Float64Array;
  z: Float64Array;
  /** racing line curvature per sample */
  kappa: Float64Array;
  /** arc length along the racing line per sample */
  sRl: Float64Array;
  lengthRl: number;
  /** target speed (m/s) per sample, from the three-pass profile */
  vProfile: Float64Array;
  brakingZones: BrakingZone[];
  apexes: ApexPoint[];
}

export interface TrackModel {
  source: TrackSource;
  n: number;
  length: number;
  /** sample spacing (approx, meters) */
  ds: number;
  s: Float64Array;
  x: Float64Array;
  z: Float64Array;
  elev: Float64Array;
  bank: Float64Array;
  tx: Float64Array;
  tz: Float64Array;
  /** left-ish normal n = (-tz, tx); offsets measured along this */
  nx: Float64Array;
  nz: Float64Array;
  kappa: Float64Array;
  /** halfwidth toward +n / -n */
  wl: Float64Array;
  wr: Float64Array;
  /** d(elev)/ds */
  grade: Float64Array;
  /** clamped boundary offsets used for meshes and walls (avoid fold-over on tight corners) */
  bl: Float64Array;
  br: Float64Array;
  corners: Corner[];
  curbs: CurbZone[];
  /** checkpoint s positions (excluding start line at s=0) */
  checkpoints: number[];
  /** sector boundary s positions: [0, s1, s2] */
  sectors: [number, number, number];
  walls: boolean;
  racingLine: RacingLine;
}

export interface FrenetPose {
  idx: number;
  s: number;
  /** lateral offset along +n */
  d: number;
  /** track heading (atan2 of tangent) at s */
  heading: number;
  kappa: number;
  wl: number;
  wr: number;
  elev: number;
  grade: number;
  bank: number;
  nx: number;
  nz: number;
  tx: number;
  tz: number;
}
