// Session: owns the world, the autonomous stacks, timing, standings, events,
// metrics, and the replay buffer. Drives both the Simulation Lab and Race mode.

import { DrivingStack, type StackDebug } from '../ai/stack';
import { VehicleOS } from '../ai/vehicleOS';
import { AI_DRIVERS, type DriverProfile } from '../ai/profiles';
import { clamp, makeRng, wrapDelta } from '../core/math';
import { type Car, type Controller, World } from '../physics/world';
import { makeF1Params, steerLimit } from '../physics/vehicle';
import { atS, buildTrackModel, racingOffsetAtS, profileSpeedAtS } from '../track/builder';
import type { TrackModel, TrackSource } from '../track/types';
import { CarMetrics, type CarMetricsSnapshot, type LapRecord } from './metrics';

export type SessionMode = 'sim' | 'race';
export type SessionPhase = 'lights' | 'racing' | 'finished' | 'free';

export interface PlayerAssists {
  tc: boolean;
  abs: boolean;
  stability: boolean;
  drift: boolean; // arcade drift mode: loose rear past the peak, handbrake-friendly
}

export interface PlayerInput {
  steer: number; // -1..1 (+ = toward +n / right)
  throttle: number; // 0..1
  brake: number; // 0..1
  handbrake: number; // 0..1 (Space)
  reverse: boolean;
}

export interface SessionConfig {
  mode: SessionMode;
  track: TrackSource;
  aiCount: number;
  laps: number; // race distance, or validation lap target in sim mode
  seed: number;
  grip: number; // 1 = dry, ~0.85 = damp
  difficulty: number; // 0..1 scales AI pace
  aggression: number; // 0..1.5 scales AI aggression
  player: { name: string; color: string; accent: string; assists: PlayerAssists } | null;
  rollingStart: boolean;
  validation: boolean; // sim: stop + report after `laps` valid laps per car
}

export interface SessionEvent {
  t: number;
  type: string;
  text: string;
  carId?: number;
  otherId?: number;
}

export interface Standing {
  carId: number;
  pos: number;
  name: string;
  short: string;
  color: string;
  isPlayer: boolean;
  lapDisplay: number;
  lastLap: number | null;
  bestLap: number | null;
  gapLeader: number | null;
  interval: number | null;
  finished: boolean;
  state: string;
  speed: number;
  offTrack: boolean;
  progress: number;
}

export interface TracePoint {
  s: number;
  v: number;
  throttle: number;
  brake: number;
}

export interface LightsState {
  count: number;
  go: boolean;
}

const DT = 1 / 120;

class PlayerController implements Controller {
  input: PlayerInput = { steer: 0, throttle: 0, brake: 0, handbrake: 0, reverse: false };
  assists: PlayerAssists;
  locked = true;
  private hbGrace = 0; // seconds of assist bypass after releasing the handbrake

  constructor(assists: PlayerAssists) {
    this.assists = assists;
  }

  update(dt: number, car: Car, _world: World): void {
    const st = car.st;
    const p = car.params;
    if (this.locked) {
      st.throttle = 0;
      st.brake = 1;
      st.steerCmd = 0;
      st.handbrake = 0;
      st.reversing = false;
      return;
    }

    // Countersteer slack: let the player point the wheels along the car's
    // actual velocity direction during a slide, which the pure grip-based
    // steering limit would otherwise forbid (and which makes catching a
    // sliding car possible at all on a keyboard).
    const velAng = Math.atan2(st.vn + p.a * st.r, Math.max(Math.abs(st.vx), 4));
    st.steerSlack = Math.min(0.4, Math.abs(velAng));
    st.driftTuned = this.assists.drift;

    const lim = steerLimit(p, st.vx) + st.steerSlack;
    let steer = this.input.steer * lim;
    let throttle = this.input.throttle;
    let brake = this.input.brake;

    const hb = this.input.handbrake;
    st.handbrake = hb;
    if (hb > 0.1) this.hbGrace = 0.5;
    else this.hbGrace = Math.max(0, this.hbGrace - dt);

    // While the handbrake is in (or just released) the driver is asking for a
    // slide: TC and stability stand down so they don't fight it. In drift mode
    // they stand down permanently.
    const slideRequested = this.assists.drift || this.hbGrace > 0;

    if (!slideRequested) {
      if (this.assists.stability && Math.abs(st.slipR) > 0.12) {
        // Blend toward the countersteer angle instead of just numbing the input.
        steer = steer * 0.55 + clamp(velAng, -lim, lim) * 0.6;
        throttle *= 0.72;
      }
      if (this.assists.tc) {
        if (Math.abs(st.slipR) > 0.1) throttle *= 0.55;
        if (Math.abs(st.slipR) > 0.16) throttle *= 0.3;
      }
    } else if (this.assists.drift) {
      // Gentle keyboard helper: lean the wheel a little toward the slide.
      steer = steer * 0.85 + clamp(velAng, -lim, lim) * 0.25;
    }
    if (this.assists.abs && Math.abs(st.slipF) > 0.13 && brake > 0) {
      brake = Math.max(0.3, brake * 0.55);
    }
    st.reversing = this.input.reverse && st.vx < 1.5;
    st.steerCmd = steer;
    st.throttle = throttle;
    st.brake = brake;
  }
}

interface CarBook {
  prevS: number;
  cpTimes: Map<number, number>; // global checkpoint index -> time
  cpPassed: number; // count within current lap
  lapStartT: number;
  lastLap: number | null;
  bestLap: number | null;
  traceCur: TracePoint[];
  traceLast: TracePoint[];
}

export class Session {
  cfg: SessionConfig;
  model: TrackModel;
  world: World;
  mode: SessionMode;
  phase: SessionPhase;
  stacks = new Map<number, DrivingStack>();
  os = new Map<number, VehicleOS>();
  metrics = new Map<number, CarMetrics>();
  books = new Map<number, CarBook>();
  events: SessionEvent[] = [];
  standings: Standing[] = [];
  playerCarId: number | null = null;
  playerController: PlayerController | null = null;
  timeScale = 1;
  paused = false;
  lights: LightsState = { count: 0, go: false };
  sessionBest: { carId: number; time: number } | null = null;
  validationComplete = false;
  raceResults: Standing[] | null = null;
  replay: Replay;
  uiTick = 0; // bumped when UI-relevant things change

  private acc = 0;
  private tick = 0;
  private rng: () => number;
  private lightsHold: number;
  private goTime = -1;
  private leaderFinishT = -1;
  private finishOrder: number[] = [];
  private passCooldown = new Map<string, number>();

  constructor(cfg: SessionConfig) {
    this.cfg = cfg;
    this.mode = cfg.mode;
    this.rng = makeRng(cfg.seed);
    this.model = buildTrackModel(cfg.track, cfg.grip);
    this.world = new World(this.model, cfg.grip);
    this.lightsHold = 0.4 + this.rng() * 1.0;
    this.replay = new Replay();

    this.world.onEvent = (e) => {
      const car = this.world.cars[e.carId];
      const m = this.metrics.get(e.carId);
      if (e.type === 'offtrack') {
        m?.noteOffTrack();
        this.pushEvent('offtrack', `${car.short} exceeded track limits`, e.carId);
      } else if (e.type === 'collision') {
        m?.noteCollision();
        this.os.get(e.carId)?.noteImpact(car, e.speed ?? 0, 'car');
        if (e.otherId != null) {
          this.metrics.get(e.otherId)?.noteCollision();
          this.os.get(e.otherId)?.noteImpact(this.world.cars[e.otherId], e.speed ?? 0, 'car');
        }
        const other = e.otherId != null ? this.world.cars[e.otherId] : null;
        this.pushEvent(
          'collision',
          `contact: ${car.short}${other ? ' and ' + other.short : ''} (${(e.speed ?? 0).toFixed(1)} m/s)`,
          e.carId,
          e.otherId
        );
      } else if (e.type === 'wall') {
        m?.noteWall();
        this.os.get(e.carId)?.noteImpact(car, e.speed ?? 0, 'wall');
        this.pushEvent('wall', `${car.short} hit the barrier (${(e.speed ?? 0).toFixed(1)} m/s)`, e.carId);
      }
    };

    this.spawnCars();
    this.phase = cfg.mode === 'race' ? 'lights' : 'free';
    if (cfg.mode !== 'race') {
      for (const [, stack] of this.stacks) stack.activate(true);
    }
  }

  // ------------------------------------------------------------- setup

  private spawnCars(): void {
    const cfg = this.cfg;
    const L = this.model.length;
    const perf = 0.88 + cfg.difficulty * 0.14;
    const drivers = AI_DRIVERS.slice(0, clamp(cfg.aiCount, 0, AI_DRIVERS.length));

    // Player starts at the back of the grid: cleaner launches and a field to chase.
    const entries: { profile: DriverProfile | null }[] = drivers.map((d) => ({ profile: d }));
    if (cfg.player) entries.push({ profile: null });

    const stagger = this.model.walls ? 1.7 : 2.5;
    entries.forEach((entry, i) => {
      const isPlayer = entry.profile === null;
      let x: number, z: number, psi: number, d = 0, s = 0;
      if (cfg.rollingStart) {
        s = (i * L) / entries.length + 30;
        d = racingOffsetAtS(this.model, s);
      } else {
        s = L - 14 - i * 8.5;
        d = (i % 2 === 0 ? 1 : -1) * stagger;
      }
      const at = atS(this.model, s);
      x = at.x + d * at.nx;
      z = at.z + d * at.nz;
      psi = at.heading;

      const params = makeF1Params(isPlayer ? 1 : perf * (0.985 + 0.03 * (entry.profile!.skill)));
      const id = this.world.cars.length;
      const profile = entry.profile;
      const car = this.world.addCar({
        id,
        name: isPlayer ? cfg.player!.name : profile!.name,
        short: isPlayer ? 'YOU' : profile!.short,
        color: isPlayer ? cfg.player!.color : profile!.color,
        accent: isPlayer ? cfg.player!.accent : profile!.accent,
        isPlayer,
        params,
        x,
        z,
        psi,
        controller: null,
      });

      if (isPlayer) {
        this.playerCarId = id;
        this.playerController = new PlayerController(cfg.player!.assists);
        this.playerController.locked = cfg.mode === 'race';
        const osLayer = new VehicleOS(this.playerController);
        this.os.set(id, osLayer);
        car.controller = osLayer;
      } else {
        const prof: DriverProfile = {
          ...profile!,
          aggression: clamp(profile!.aggression * cfg.aggression, 0, 1),
        };
        const stack = new DrivingStack(this.model, prof, cfg.seed * 1000 + id * 17 + 3);
        this.stacks.set(id, stack);
        const osLayer = new VehicleOS(stack);
        this.os.set(id, osLayer);
        car.controller = osLayer;
      }

      if (cfg.rollingStart) {
        car.st.vx = profileSpeedAtS(this.model, s) * 0.55;
      }
      this.metrics.set(id, new CarMetrics(id));
      this.books.set(id, {
        prevS: s,
        cpTimes: new Map(),
        cpPassed: 0,
        lapStartT: 0,
        lastLap: null,
        bestLap: null,
        traceCur: [],
        traceLast: [],
      });
    });
    this.computeStandings();
  }

  // ------------------------------------------------------------- stepping

  /** Advance by wall-clock dt (applies time scale, fixed internal steps). */
  advance(realDt: number): void {
    if (this.paused) return;
    this.acc += Math.min(realDt, 0.25) * this.timeScale;
    let steps = 0;
    const maxSteps = 8 + Math.ceil(this.timeScale * 8);
    while (this.acc >= DT && steps < maxSteps) {
      this.step();
      this.acc -= DT;
      steps++;
    }
    if (steps >= maxSteps) this.acc = 0;
  }

  private step(): void {
    this.tick++;
    const t = this.world.time;

    // Race start lights.
    if (this.phase === 'lights') {
      const tl = t;
      const count = Math.min(5, Math.floor(tl) + 1);
      this.lights = { count, go: false };
      if (tl >= 5 + this.lightsHold) {
        this.lights = { count: 0, go: true };
        this.phase = 'racing';
        this.goTime = t;
        for (const [, stack] of this.stacks) stack.activate(false);
        if (this.playerController) this.playerController.locked = false;
        this.pushEvent('go', 'lights out and away we go');
      } else if (this.playerController && this.playerController.input.throttle > 0.3 && tl > 1) {
        // noted, no penalty applied
      }
    }

    // Controllers (via each car's Vehicle OS): SDS at 60 Hz, human at 120 Hz.
    for (const car of this.world.cars) {
      const osLayer = this.os.get(car.id);
      if (!osLayer) continue;
      if (osLayer.sds) {
        if ((this.tick + car.id) % 2 === 0) osLayer.update(DT * 2, car, this.world);
      } else {
        osLayer.update(DT, car, this.world);
      }
    }

    this.world.step(DT);
    this.bookkeeping(t);

    // Stack events -> session events/metrics.
    for (const [id, stack] of this.stacks) {
      const evs = stack.drainEvents();
      if (evs.length) {
        const m = this.metrics.get(id)!;
        const car = this.world.cars[id];
        for (const ev of evs) {
          if (ev.type === 'overtake_attempt') {
            m.overtakesAttempted++;
            const other = ev.otherId != null ? this.world.cars[ev.otherId] : null;
            this.pushEvent('overtake', `${car.short} attacks ${other?.short ?? ''}`, id, ev.otherId);
          } else if (ev.type === 'overtake_done') {
            m.overtakesDone++;
            const other = ev.otherId != null ? this.world.cars[ev.otherId] : null;
            this.pushEvent('overtake', `${car.short} completes the pass on ${other?.short ?? ''}`, id, ev.otherId);
          } else if (ev.type === 'overtake_abort') {
            this.pushEvent('overtake', `${car.short} aborts the move`, id, ev.otherId);
          } else if (ev.type === 'reset') {
            m.noteReset();
            this.pushEvent('reset', `${car.short} recovered by reset`, id);
          } else if (ev.type === 'recovery') {
            this.pushEvent('recovery', `${car.short} recovery mode: ${ev.detail}`, id);
          } else if (ev.type === 'intervention') {
            this.pushEvent('safety', `${car.short} safety: ${ev.detail}`, id);
          }
        }
      }
      this.metrics.get(id)!.interventions = stack.debug.safety.interventions;
    }

    // Sampling cadences.
    if (this.tick % 6 === 0) {
      for (const car of this.world.cars) {
        this.metrics.get(car.id)!.sample(car, this.model, t);
        const book = this.books.get(car.id)!;
        if (car.lap >= 0 && book.traceCur.length < 9000) {
          book.traceCur.push({
            s: car.frenet.s,
            v: car.st.vx,
            throttle: car.st.throttle,
            brake: car.st.brake,
          });
        }
      }
    }
    if (this.tick % 4 === 0 && this.phase !== 'finished') {
      this.replay.record(t, this.world.cars);
    }
    if (this.tick % 30 === 0) {
      this.computeStandings();
      this.detectPasses(t);
      this.checkCompletion(t);
      this.uiTick++;
    }
  }

  private bookkeeping(t: number): void {
    const L = this.model.length;
    const cps = this.model.checkpoints;
    const [s0, s1, s2] = this.model.sectors;
    for (const car of this.world.cars) {
      const book = this.books.get(car.id)!;
      const m = this.metrics.get(car.id)!;
      const s = car.frenet.s;
      const prev = book.prevS;
      if (s === prev) continue;

      // Directional forward progress only: reversing or localization jumps must
      // never register crossings (prevents phantom laps when a car jitters on the line).
      const delta = wrapDelta(s, prev, L);
      if (delta <= 0 || delta > 60) {
        book.prevS = s;
        car.lapDist = car.lap * L + s;
        continue;
      }
      const crossed = (b: number): boolean => {
        let db = (b - prev) % L;
        if (db < 0) db += L;
        return db > 0 && db <= delta;
      };

      // Checkpoints (gap timing + cut detection).
      for (let i = 0; i < cps.length; i++) {
        if (crossed(cps[i])) {
          book.cpPassed++;
          const globalIdx = Math.max(0, car.lap) * (cps.length + 1) + (i + 1);
          book.cpTimes.set(globalIdx, t);
        }
      }
      // Sector lines.
      if (s1 !== s0 && crossed(s1)) m.sectorCross(1, t);
      if (s2 !== s0 && crossed(s2)) m.sectorCross(2, t);

      // Start/finish line.
      if (crossed(L)) {
        const wasOut = car.lap < 0;
        const enough = book.cpPassed >= cps.length - 3;
        if (wasOut || enough) {
          if (!wasOut) {
            const rec = m.finishLap(t, car.lap + 1);
            if (rec) {
              book.lastLap = rec.time;
              if (rec.valid && (book.bestLap === null || rec.time < book.bestLap)) {
                book.bestLap = rec.time;
                if (!this.sessionBest || rec.time < this.sessionBest.time) {
                  this.sessionBest = { carId: car.id, time: rec.time };
                  this.pushEvent(
                    'fastlap',
                    `${car.short} fastest lap ${formatLap(rec.time)}`,
                    car.id
                  );
                }
              }
              this.pushEvent(
                'lap',
                `${car.short} lap ${rec.lap}: ${formatLap(rec.time)}${rec.valid ? '' : ' (invalid)'}`,
                car.id
              );
              book.traceLast = book.traceCur;
              book.traceCur = [];
            }
          }
          car.lap++;
          book.cpPassed = 0;
          book.lapStartT = t;
          m.startLap(t);

          // Race finish.
          if (this.mode === 'race' && this.phase === 'racing' && !car.finished) {
            if (car.lap >= this.cfg.laps) {
              car.finished = true;
              this.finishOrder.push(car.id);
              if (this.leaderFinishT < 0) {
                this.leaderFinishT = t;
                this.pushEvent('finish', `${car.short} takes the win`, car.id);
              } else {
                this.pushEvent('finish', `${car.short} finishes`, car.id);
              }
            } else if (this.leaderFinishT >= 0) {
              car.finished = true;
              this.finishOrder.push(car.id);
              this.pushEvent('finish', `${car.short} finishes`, car.id);
            }
          }
        }
      }
      // Continuous progress metric for standings.
      car.lapDist = car.lap * L + s;
      book.prevS = s;
      // Prune checkpoint history.
      if (book.cpTimes.size > 120) {
        const cutoff = Math.max(0, car.lap - 2) * (cps.length + 1);
        for (const k of book.cpTimes.keys()) if (k < cutoff) book.cpTimes.delete(k);
      }
    }
  }

  private computeStandings(): void {
    const cars = [...this.world.cars];
    cars.sort((a, b) => {
      if (a.finished !== b.finished) return a.finished ? -1 : 1;
      if (a.finished && b.finished) {
        const ia = this.finishOrder.indexOf(a.id);
        const ib = this.finishOrder.indexOf(b.id);
        return (ia < 0 ? 1e9 : ia) - (ib < 0 ? 1e9 : ib);
      }
      return b.lapDist - a.lapDist;
    });
    const standings: Standing[] = cars.map((car, i) => {
      const book = this.books.get(car.id)!;
      const stack = this.stacks.get(car.id);
      return {
        carId: car.id,
        pos: i + 1,
        name: car.name,
        short: car.short,
        color: car.color,
        isPlayer: car.isPlayer,
        lapDisplay: Math.max(1, car.lap + 1),
        lastLap: book.lastLap,
        bestLap: book.bestLap,
        gapLeader: null,
        interval: null,
        finished: car.finished,
        state: car.isPlayer ? 'driver' : stack ? stack.debug.planning.state : '-',
        speed: car.st.vx,
        offTrack: car.offTrack,
        progress: car.lapDist,
      };
    });
    // Gaps from checkpoint times.
    for (let i = 1; i < standings.length; i++) {
      standings[i].interval = this.gapBetween(standings[i - 1].carId, standings[i].carId);
      const prevGap = standings[i - 1].gapLeader ?? 0;
      standings[i].gapLeader =
        standings[i].interval != null ? prevGap + standings[i].interval! : null;
    }
    standings[0] && (standings[0].gapLeader = 0);
    this.standings = standings;
  }

  /** Time gap: how long after `ahead` did `behind` reach the same checkpoint. */
  private gapBetween(aheadId: number, behindId: number): number | null {
    const a = this.books.get(aheadId)!;
    const b = this.books.get(behindId)!;
    for (let k = 0; k < 40; k++) {
      // Latest checkpoint the behind car has recorded.
      let latest = -1;
      for (const key of b.cpTimes.keys()) if (key > latest) latest = key;
      const idx = latest - k;
      if (idx < 0) break;
      const tb = b.cpTimes.get(idx);
      const ta = a.cpTimes.get(idx);
      if (tb != null && ta != null) return Math.max(0, tb - ta);
    }
    return null;
  }

  private detectPasses(t: number): void {
    if (this.phase !== 'racing' && this.phase !== 'free') return;
    // Position swaps between updates are detected via progress ordering changes,
    // announced only for close racing (not crashes/laps apart).
    const prev = this.lastOrder;
    const order = this.standings.filter((s) => !s.finished).map((s) => s.carId);
    if (prev) {
      for (let i = 0; i < order.length; i++) {
        const id = order[i];
        const prevIdx = prev.indexOf(id);
        if (prevIdx > i && prevIdx - i === 1) {
          const otherId = prev[i];
          const key = `${id}-${otherId}`;
          const last = this.passCooldown.get(key) ?? -10;
          if (t - last > 4) {
            this.passCooldown.set(key, t);
            const a = this.world.cars[id];
            const b = this.world.cars[otherId];
            if (a && b && Math.abs(a.lapDist - b.lapDist) < 60 && t - this.goTime > 6) {
              this.pushEvent('pass', `${a.short} moves ahead of ${b.short}`, id, otherId);
            }
          }
        }
      }
    }
    this.lastOrder = order;
  }
  private lastOrder: number[] | null = null;

  private checkCompletion(t: number): void {
    if (this.mode === 'race' && this.phase === 'racing' && this.leaderFinishT >= 0) {
      const allDone = this.world.cars.every((c) => c.finished);
      if (allDone || t > this.leaderFinishT + 45) {
        // Classify stragglers by current progress so they finish behind everyone
        // who actually crossed the line.
        const remaining = this.world.cars
          .filter((c) => !c.finished)
          .sort((a, b) => b.lapDist - a.lapDist);
        for (const c of remaining) {
          c.finished = true;
          this.finishOrder.push(c.id);
        }
        this.computeStandings();
        this.phase = 'finished';
        this.raceResults = this.standings;
        this.pushEvent('finish', 'session complete');
      }
    }
    if (this.mode === 'sim' && this.cfg.validation && !this.validationComplete) {
      let done = true;
      for (const [id] of this.stacks) {
        const m = this.metrics.get(id)!;
        if (m.laps.filter((l) => l.valid).length < this.cfg.laps) {
          done = false;
          break;
        }
      }
      const timeout = t > this.cfg.laps * 4 * (this.cfg.track.referenceLap ?? 100) + 120;
      if ((done && this.stacks.size > 0) || timeout) {
        this.validationComplete = true;
        this.paused = true;
        this.pushEvent('validation', 'validation run complete');
      }
    }
  }

  // ------------------------------------------------------------- queries

  pushEvent(type: string, text: string, carId?: number, otherId?: number): void {
    this.events.push({ t: this.world.time, type, text, carId, otherId });
    if (this.events.length > 500) this.events.splice(0, 100);
    // Mirror into the car's onboard Vehicle OS log (impacts logged by noteImpact).
    if (carId != null && type !== 'collision' && type !== 'wall') {
      this.os.get(carId)?.log(type, text);
    }
    this.uiTick++;
  }

  setPlayerInput(input: PlayerInput): void {
    if (this.playerController) this.playerController.input = input;
  }

  stackDebug(carId: number): StackDebug | null {
    return this.stacks.get(carId)?.debug ?? null;
  }

  metricsSnapshots(): CarMetricsSnapshot[] {
    return [...this.metrics.entries()]
      .filter(([id]) => !this.world.cars[id].isPlayer)
      .map(([, m]) => m.snapshot());
  }

  lapTable(): { car: Car; laps: LapRecord[]; best: number | null }[] {
    return this.world.cars.map((car) => {
      const m = this.metrics.get(car.id)!;
      return { car, laps: m.laps, best: m.bestLap() };
    });
  }

  traces(carId: number): { cur: TracePoint[]; last: TracePoint[] } {
    const b = this.books.get(carId)!;
    return { cur: b.traceCur, last: b.traceLast };
  }

  playerCar(): Car | null {
    return this.playerCarId != null ? this.world.cars[this.playerCarId] : null;
  }

  /** Delta of the focus car's current lap vs its best lap at the same s (for HUD). */
  lapDelta(carId: number): number | null {
    const book = this.books.get(carId)!;
    if (!book.traceLast.length || !book.traceCur.length) return null;
    const cur = book.traceCur[book.traceCur.length - 1];
    // Find the closest s in the last lap trace and compare elapsed times via index ratio.
    // Approximation: use distance-indexed interpolation over the stored profile.
    let lo = 0;
    let hi = book.traceLast.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (book.traceLast[mid].s < cur.s) lo = mid + 1;
      else hi = mid;
    }
    const tCur = book.traceCur.length / 20;
    const tLast = lo / 20;
    return tCur - tLast;
  }
}

// ------------------------------------------------------------- replay

export interface ReplayFrame {
  t: number;
  cars: { x: number; z: number; psi: number; steer: number; v: number; brake: number }[];
}

export class Replay {
  times: number[] = [];
  data: Float32Array[] = [];
  private maxFrames = 24000; // ~13 minutes at 30 Hz

  record(t: number, cars: Car[]): void {
    const f = new Float32Array(cars.length * 6);
    for (let i = 0; i < cars.length; i++) {
      const st = cars[i].st;
      f[i * 6] = st.x;
      f[i * 6 + 1] = st.z;
      f[i * 6 + 2] = st.psi;
      f[i * 6 + 3] = st.steer;
      f[i * 6 + 4] = st.vx;
      f[i * 6 + 5] = st.brake;
    }
    this.times.push(t);
    this.data.push(f);
    if (this.times.length > this.maxFrames) {
      this.times.splice(0, 2000);
      this.data.splice(0, 2000);
    }
  }

  get duration(): { start: number; end: number } {
    if (!this.times.length) return { start: 0, end: 0 };
    return { start: this.times[0], end: this.times[this.times.length - 1] };
  }

  frameAt(t: number): ReplayFrame | null {
    const n = this.times.length;
    if (n === 0) return null;
    const tt = clamp(t, this.times[0], this.times[n - 1]);
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.times[mid] < tt) lo = mid + 1;
      else hi = mid;
    }
    const i1 = lo;
    const i0 = Math.max(0, lo - 1);
    const t0 = this.times[i0];
    const t1 = this.times[i1];
    const u = t1 > t0 ? (tt - t0) / (t1 - t0) : 0;
    const a = this.data[i0];
    const b = this.data[i1];
    const count = Math.floor(a.length / 6);
    const cars = [];
    for (let i = 0; i < count; i++) {
      const psi0 = a[i * 6 + 2];
      let psi1 = b[i * 6 + 2];
      let dPsi = psi1 - psi0;
      if (dPsi > Math.PI) dPsi -= Math.PI * 2;
      if (dPsi < -Math.PI) dPsi += Math.PI * 2;
      cars.push({
        x: a[i * 6] + (b[i * 6] - a[i * 6]) * u,
        z: a[i * 6 + 1] + (b[i * 6 + 1] - a[i * 6 + 1]) * u,
        psi: psi0 + dPsi * u,
        steer: a[i * 6 + 3],
        v: a[i * 6 + 4] + (b[i * 6 + 4] - a[i * 6 + 4]) * u,
        brake: b[i * 6 + 5],
      });
    }
    return { t: tt, cars };
  }
}

function formatLap(t: number): string {
  const m = Math.floor(t / 60);
  const s = (t - m * 60).toFixed(3).padStart(6, '0');
  return `${m}:${s}`;
}
