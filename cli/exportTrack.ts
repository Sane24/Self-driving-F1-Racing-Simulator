// Track export CLI: builds the full TrackModel for a circuit and writes the
// structured environment as autodrome.track/1 JSON, including the geometry
// validation report. This is the contract the Python layer consumes.
//
//   npm run export-track -- --track monza --output monza.track.json

import { writeFileSync, readFileSync } from 'node:fs';
import { buildTrackModel } from '../src/track/builder';
import { validateTrackGeometry, idealLapSeconds } from '../src/track/validation';
import { BUILTIN_TRACKS } from '../src/track/tracks';
import type { TrackSource } from '../src/track/types';

function arg(name: string, fallback: string | null = null): string | null {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

const trackId = arg('--track', 'monza')!;
const output = arg('--output', `${trackId}.track.json`)!;

let source: TrackSource | undefined = BUILTIN_TRACKS.find((t) => t.id === trackId);
if (!source) {
  source = JSON.parse(readFileSync(trackId, 'utf8')) as TrackSource;
}

const model = buildTrackModel(source, 1);
const geometry = validateTrackGeometry(model);

const arr = (a: Float64Array, p = 3) => Array.from(a, (v) => Math.round(v * 10 ** p) / 10 ** p);

const out = {
  schema: 'autodrome.track/1',
  id: source.id,
  name: source.name,
  length: Math.round(model.length * 100) / 100,
  ds: model.ds,
  walls: model.walls,
  referenceLap: source.referenceLap ?? null,
  samples: {
    s: arr(model.s, 2),
    x: arr(model.x, 2),
    z: arr(model.z, 2),
    elev: arr(model.elev, 2),
    bank: arr(model.bank, 4),
    kappa: arr(model.kappa, 5),
    wl: arr(model.wl, 2),
    wr: arr(model.wr, 2),
  },
  racingLine: {
    offset: arr(model.racingLine.offset, 3),
    kappa: arr(model.racingLine.kappa, 5),
    vProfile: arr(model.racingLine.vProfile, 2),
    idealLap: Math.round(idealLapSeconds(model) * 100) / 100,
  },
  corners: model.corners,
  sectors: model.sectors,
  checkpoints: model.checkpoints,
  brakingZones: model.racingLine.brakingZones,
  apexes: model.racingLine.apexes.map((a) => ({ s: a.s, v: a.v })),
  geometryValidation: geometry.gates,
  geometryVerdict: geometry.verdict,
};

writeFileSync(output, JSON.stringify(out));
console.log(
  `${source.name}: ${(model.length / 1000).toFixed(3)} km, ${model.corners.length} corners, ` +
  `ideal ${out.racingLine.idealLap}s, geometry ${geometry.verdict.toUpperCase()} -> ${output}`
);
