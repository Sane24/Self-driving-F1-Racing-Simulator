// Validation metrics: quantifies whether the autonomous stack drives safely,
// efficiently, and consistently. Used by the Simulation Lab dashboard and the
// validation report.

import { wrapDelta } from '../core/math';
import type { Car } from '../physics/world';
import { racingOffsetAtS } from '../track/builder';
import type { TrackModel } from '../track/types';

export interface LapRecord {
  lap: number; // 1-based display lap number
  time: number;
  sectors: (number | null)[];
  valid: boolean;
  offTracks: number;
  collisions: number;
  avgSpeed: number;
  topSpeed: number;
  deviationRms: number; // meters from racing line
  apexRatio: number | null; // actual apex speed / profile apex speed
  brakeDelta: number | null; // meters vs ideal braking point (positive = later)
}

export interface CarMetricsSnapshot {
  carId: number;
  lapsDone: number;
  best: number | null;
  mean: number | null;
  stdPct: number | null; // lap time std as % of best
  offTracks: number;
  collisions: number;
  walls: number;
  resets: number;
  interventions: number;
  overtakesAttempted: number;
  overtakesDone: number;
  deviationRms: number | null;
  apexRatio: number | null;
  brakeDelta: number | null;
  topSpeed: number;
  verdict: 'PASS' | 'WARN' | 'FAIL' | 'N/A';
  notes: string[];
}

interface LiveLap {
  startT: number;
  sectorStartT: number;
  nextSector: number; // 1, 2, then finish
  sectors: (number | null)[];
  offTracks: number;
  collisions: number;
  speedSum: number;
  speedN: number;
  topSpeed: number;
  devSqSum: number;
  devN: number;
  apexSum: number;
  apexN: number;
  brakeDeltaSum: number;
  brakeDeltaN: number;
  valid: boolean;
}

export class CarMetrics {
  carId: number;
  laps: LapRecord[] = [];
  offTracksTotal = 0;
  collisionsTotal = 0;
  wallsTotal = 0;
  resets = 0;
  interventions = 0;
  overtakesAttempted = 0;
  overtakesDone = 0;
  topSpeed = 0;
  live: LiveLap | null = null;
  private brakeArmedApex = new Set<number>();

  constructor(carId: number) {
    this.carId = carId;
  }

  startLap(t: number): void {
    this.live = {
      startT: t,
      sectorStartT: t,
      nextSector: 1,
      sectors: [null, null, null],
      offTracks: 0,
      collisions: 0,
      speedSum: 0,
      speedN: 0,
      topSpeed: 0,
      devSqSum: 0,
      devN: 0,
      apexSum: 0,
      apexN: 0,
      brakeDeltaSum: 0,
      brakeDeltaN: 0,
      valid: true,
    };
    this.brakeArmedApex.clear();
  }

  /** Called at ~20 Hz with the car's current state. */
  sample(car: Car, track: TrackModel, t: number): void {
    this.topSpeed = Math.max(this.topSpeed, car.st.vx);
    const lv = this.live;
    if (!lv) return;
    lv.speedSum += car.st.vx;
    lv.speedN++;
    lv.topSpeed = Math.max(lv.topSpeed, car.st.vx);
    const dev = car.frenet.d - racingOffsetAtS(track, car.frenet.s);
    lv.devSqSum += dev * dev;
    lv.devN++;

    // Apex speed ratio + braking point vs the ideal profile.
    const L = track.length;
    for (let i = 0; i < track.racingLine.apexes.length; i++) {
      const apex = track.racingLine.apexes[i];
      const dToApex = wrapDelta(apex.s, car.frenet.s, L);
      if (Math.abs(dToApex) < 4 && !this.brakeArmedApex.has(i + 1000)) {
        this.brakeArmedApex.add(i + 1000);
        if (apex.v < 80) {
          lv.apexSum += car.st.vx / Math.max(1, apex.v);
          lv.apexN++;
        }
      }
    }
    for (const zone of track.racingLine.brakingZones) {
      const zi = Math.round(zone.sStart);
      const toStart = wrapDelta(zone.sStart, car.frenet.s, L);
      // Within the approach window and braking hard: record where braking began.
      if (toStart < 60 && toStart > -160 && car.st.brake > 0.45 && !this.brakeArmedApex.has(zi)) {
        this.brakeArmedApex.add(zi);
        lv.brakeDeltaSum += -toStart; // positive = braked after the ideal point
        lv.brakeDeltaN++;
      }
    }
  }

  sectorCross(which: 1 | 2, t: number): void {
    const lv = this.live;
    if (!lv || lv.nextSector !== which) {
      if (lv) lv.nextSector = which + 1;
      return;
    }
    lv.sectors[which - 1] = t - lv.sectorStartT;
    lv.sectorStartT = t;
    lv.nextSector = which + 1;
  }

  finishLap(t: number, displayLap: number): LapRecord | null {
    const lv = this.live;
    if (!lv) return null;
    const time = t - lv.startT;
    lv.sectors[2] = t - lv.sectorStartT;
    const rec: LapRecord = {
      lap: displayLap,
      time,
      sectors: lv.sectors,
      valid: lv.valid && time > 20,
      offTracks: lv.offTracks,
      collisions: lv.collisions,
      avgSpeed: lv.speedN ? lv.speedSum / lv.speedN : 0,
      topSpeed: lv.topSpeed,
      deviationRms: lv.devN ? Math.sqrt(lv.devSqSum / lv.devN) : 0,
      apexRatio: lv.apexN ? lv.apexSum / lv.apexN : null,
      brakeDelta: lv.brakeDeltaN ? lv.brakeDeltaSum / lv.brakeDeltaN : null,
    };
    this.laps.push(rec);
    return rec;
  }

  noteOffTrack(): void {
    this.offTracksTotal++;
    if (this.live) this.live.offTracks++;
  }
  noteCollision(): void {
    this.collisionsTotal++;
    if (this.live) this.live.collisions++;
  }
  noteWall(): void {
    this.wallsTotal++;
    if (this.live) this.live.collisions++;
  }
  noteReset(): void {
    this.resets++;
    if (this.live) this.live.valid = false;
  }

  bestLap(): number | null {
    let best: number | null = null;
    for (const l of this.laps) {
      if (l.valid && (best === null || l.time < best)) best = l.time;
    }
    return best;
  }

  snapshot(): CarMetricsSnapshot {
    const valid = this.laps.filter((l) => l.valid);
    const best = this.bestLap();
    const mean = valid.length ? valid.reduce((a, l) => a + l.time, 0) / valid.length : null;
    let stdPct: number | null = null;
    if (valid.length >= 2 && mean) {
      const varSum = valid.reduce((a, l) => a + (l.time - mean) ** 2, 0) / valid.length;
      stdPct = (Math.sqrt(varSum) / (best ?? mean)) * 100;
    }
    const devVals = valid.map((l) => l.deviationRms).filter((v) => v > 0);
    const deviationRms = devVals.length ? devVals.reduce((a, b) => a + b, 0) / devVals.length : null;
    const apexVals = valid.map((l) => l.apexRatio).filter((v): v is number => v != null);
    const apexRatio = apexVals.length ? apexVals.reduce((a, b) => a + b, 0) / apexVals.length : null;
    const brakeVals = valid.map((l) => l.brakeDelta).filter((v): v is number => v != null);
    const brakeDelta = brakeVals.length ? brakeVals.reduce((a, b) => a + b, 0) / brakeVals.length : null;

    const notes: string[] = [];
    let verdict: CarMetricsSnapshot['verdict'] = 'N/A';
    if (valid.length >= 2) {
      verdict = 'PASS';
      const lapsN = Math.max(1, this.laps.length);
      if (this.collisionsTotal > 0 || this.wallsTotal > 2) {
        verdict = 'WARN';
        notes.push(`${this.collisionsTotal + this.wallsTotal} contact event(s)`);
      }
      if (this.offTracksTotal / lapsN > 1.5) {
        verdict = 'WARN';
        notes.push('frequent track-limit violations');
      }
      if (deviationRms != null && deviationRms > 1.8) {
        verdict = 'WARN';
        notes.push('large racing-line deviation');
      }
      if (stdPct != null && stdPct > 2.5) {
        verdict = 'WARN';
        notes.push('inconsistent lap times');
      }
      if (this.resets > 0) {
        verdict = 'FAIL';
        notes.push(`${this.resets} reset(s): stack could not recover`);
      }
      if (this.offTracksTotal / lapsN > 4) {
        verdict = 'FAIL';
        notes.push('track limits not respected');
      }
      if (notes.length === 0) notes.push('all validation gates green');
    }

    return {
      carId: this.carId,
      lapsDone: valid.length,
      best,
      mean,
      stdPct,
      offTracks: this.offTracksTotal,
      collisions: this.collisionsTotal,
      walls: this.wallsTotal,
      resets: this.resets,
      interventions: this.interventions,
      overtakesAttempted: this.overtakesAttempted,
      overtakesDone: this.overtakesDone,
      deviationRms,
      apexRatio,
      brakeDelta,
      topSpeed: this.topSpeed,
      verdict,
      notes,
    };
  }
}
