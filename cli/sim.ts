// Headless simulation CLI: runs a deterministic scenario without a renderer
// and writes a complete run export (schema autodrome.run/1).
//
//   npm run sim -- --track monza --agents 6 --seed 42 --laps 5 --output run.json
//
// The same Session that powers the browser Simulation Lab is stepped here at
// full speed under Node; identical config + seed reproduces identical output.

import { writeFileSync, readFileSync } from 'node:fs';
import { Session } from '../src/sim/session';
import { BUILTIN_TRACKS } from '../src/track/tracks';
import type { TrackSource } from '../src/track/types';

interface Args {
  track: string;
  agents: number;
  seed: number;
  laps: number;
  start: 'rolling' | 'grid';
  grip: number;
  difficulty: number;
  aggression: number;
  durationS: number | null;
  hz: number;
  output: string | null;
  quiet: boolean;
}

function parseArgs(argv: string[]): Args {
  const a: Args = {
    track: 'monza', agents: 6, seed: 42, laps: 3, start: 'rolling',
    grip: 1, difficulty: 0.7, aggression: 1, durationS: null, hz: 20,
    output: null, quiet: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const v = () => argv[++i];
    if (k === '--track') a.track = v();
    else if (k === '--agents') a.agents = Number(v());
    else if (k === '--seed') a.seed = Number(v());
    else if (k === '--laps') a.laps = Number(v());
    else if (k === '--start') a.start = v() === 'grid' ? 'grid' : 'rolling';
    else if (k === '--grip') { const g = v(); a.grip = g === 'damp' ? 0.86 : g === 'dry' ? 1 : Number(g); }
    else if (k === '--difficulty') a.difficulty = Number(v());
    else if (k === '--aggression') a.aggression = Number(v());
    else if (k === '--duration') a.durationS = Number(v());
    else if (k === '--hz') a.hz = Number(v());
    else if (k === '--output' || k === '-o') a.output = v();
    else if (k === '--quiet' || k === '-q') a.quiet = true;
    else if (k === '--help' || k === '-h') { printHelp(); process.exit(0); }
  }
  return a;
}

function printHelp(): void {
  console.log(`autodrome headless simulator
  --track <id|path.json>   built-in id (${BUILTIN_TRACKS.map((t) => t.id).join(', ')}) or TrackSource JSON
  --agents N               autonomous agents (1-12), default 6
  --seed N                 deterministic seed, default 42
  --laps N                 valid laps per agent before the run ends, default 3
  --start rolling|grid     rolling (spread, clean pace) or grid (standing start, traffic)
  --grip dry|damp|0..1     surface grip condition
  --difficulty 0..1        agent pace scaling
  --aggression 0..1.5      overtake/defense appetite
  --duration S             stop after S simulated seconds instead of a lap target
  --hz N                   telemetry sample rate, default 20
  --output FILE            write autodrome.run/1 JSON
  --quiet                  suppress the summary table`);
}

function resolveTrack(idOrPath: string): TrackSource {
  const builtin = BUILTIN_TRACKS.find((t) => t.id === idOrPath);
  if (builtin) return builtin;
  const raw = JSON.parse(readFileSync(idOrPath, 'utf8'));
  if (!Array.isArray(raw.points)) throw new Error(`${idOrPath} is not a TrackSource (needs points[])`);
  return raw as TrackSource;
}

function menger(ax: number, az: number, bx: number, bz: number, cx: number, cz: number): number {
  const abx = bx - ax, abz = bz - az, bcx = cx - bx, bcz = cz - bz;
  const cross = abx * bcz - abz * bcx;
  const la = Math.hypot(abx, abz), lb = Math.hypot(bcx, bcz), lc = Math.hypot(cx - ax, cz - az);
  const d = la * lb * lc;
  return d < 1e-6 ? 0 : (2 * cross) / d;
}

const FIELDS = [
  't', 'car_id', 'x', 'z', 'yaw', 'yaw_rate', 'speed', 'track_s', 'track_d',
  'steer', 'throttle', 'brake', 'target_speed', 'path_curvature',
  'surface', 'planning_state', 'nearest_gap', 'ttc', 'off_track',
] as const;
const SURFACES = ['tarmac', 'curb', 'grass'];
const STATES = ['grid', 'race', 'follow', 'overtake', 'merge', 'recovery', 'pit'];

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const trackSource = resolveTrack(args.track);
  const DT = 1 / 120;
  const every = Math.max(1, Math.round(120 / args.hz));

  const session = new Session({
    mode: 'sim',
    track: trackSource,
    aiCount: args.agents,
    laps: args.laps,
    seed: args.seed,
    grip: args.grip,
    difficulty: args.difficulty,
    aggression: args.aggression,
    player: null,
    rollingStart: args.start === 'rolling',
    validation: args.durationS === null,
  });
  session.timeScale = 1;

  const rows: (number | null)[][] = [];
  const t0 = performance.now();
  const hardCapS = args.durationS ?? args.laps * 6 * (trackSource.referenceLap ?? 100) + 240;

  let tick = 0;
  for (;;) {
    session.advance(DT);
    tick++;
    if (tick % every === 0) {
      const t = session.world.time;
      for (const car of session.world.cars) {
        const stack = session.stacks.get(car.id);
        const d = stack?.debug;
        let kPath = 0;
        if (d && d.path.length >= 3) {
          kPath = menger(d.path[0].x, d.path[0].z, d.path[1].x, d.path[1].z, d.path[2].x, d.path[2].z);
        }
        const ahead = d?.perception.ahead ?? null;
        const ttc = ahead && ahead.closing > 0.2 ? (ahead.gap - 4.2) / ahead.closing : null;
        rows.push([
          round(t, 3), car.id,
          round(car.st.x, 2), round(car.st.z, 2),
          round(car.st.psi, 4), round(car.st.r, 4), round(car.st.vx, 2),
          round(car.frenet.s, 2), round(car.frenet.d, 3),
          round(car.st.steer, 4), round(car.st.throttle, 3), round(car.st.brake, 3),
          d ? round(d.speed.vTarget, 2) : null, round(kPath, 5),
          SURFACES.indexOf(car.surface), d ? STATES.indexOf(d.planning.state) : null,
          ahead ? round(ahead.gap, 2) : null, ttc !== null ? round(Math.max(0, ttc), 2) : null,
          car.offTrack ? 1 : 0,
        ]);
      }
    }
    if (session.validationComplete) break;
    if (session.world.time >= hardCapS) break;
  }
  const wallMs = performance.now() - t0;
  const simTimeS = session.world.time;

  const agents = session.world.cars.map((car) => {
    const stack = session.stacks.get(car.id);
    const table = session.lapTable().find((r) => r.car.id === car.id);
    return {
      id: car.id,
      name: car.name,
      short: car.short,
      skill: stack?.profile.skill ?? null,
      laps: table?.laps ?? [],
      metrics: session.metrics.get(car.id)?.snapshot() ?? null,
    };
  });

  const out = {
    schema: 'autodrome.run/1',
    scenario: {
      schema: 'autodrome.scenario/1',
      track: args.track, agents: args.agents, seed: args.seed, laps: args.laps,
      start: args.start, grip: args.grip, difficulty: args.difficulty,
      aggression: args.aggression, durationS: args.durationS, telemetryHz: args.hz,
    },
    track: { id: trackSource.id, name: trackSource.name, length: session.model.length },
    result: {
      simTimeS: round(simTimeS, 2),
      wallMs: round(wallMs, 0),
      completed: session.validationComplete && simTimeS < hardCapS,
      realtimeFactor: round(simTimeS / (wallMs / 1000), 1),
    },
    events: session.events,
    agents,
    telemetry: { hz: args.hz, fields: FIELDS as unknown as string[], rows, surfaces: SURFACES, states: STATES },
  };

  if (args.output) writeFileSync(args.output, JSON.stringify(out));

  if (!args.quiet) {
    const fmtLap = (x: number | null) => x == null ? '   --  ' : `${Math.floor(x / 60)}:${(x - Math.floor(x / 60) * 60).toFixed(2).padStart(5, '0')}`;
    console.log(`\n${trackSource.name} · ${args.agents} agents · seed ${args.seed} · ${args.start} start`);
    console.log(`sim ${simTimeS.toFixed(0)} s in ${(wallMs / 1000).toFixed(1)} s wall (${out.result.realtimeFactor}x realtime) · ${rows.length} telemetry rows\n`);
    console.log('agent  laps  best     off  coll  walls  resets  verdict');
    for (const a of agents) {
      const m = a.metrics as { lapsDone: number; best: number | null; offTracks: number; collisions: number; walls: number; resets: number; verdict: string } | null;
      if (!m) continue;
      console.log(
        `${a.short.padEnd(6)} ${String(m.lapsDone).padStart(3)}  ${fmtLap(m.best)}  ${String(m.offTracks).padStart(3)}  ${String(m.collisions).padStart(4)}  ${String(m.walls).padStart(5)}  ${String(m.resets).padStart(6)}  ${m.verdict}`
      );
    }
    if (args.output) console.log(`\nwrote ${args.output}`);
  }
}

function round(x: number, p: number): number {
  const f = 10 ** p;
  return Math.round(x * f) / f;
}

main().catch((e) => {
  console.error('sim failed:', (e as Error).message);
  process.exit(1);
});
