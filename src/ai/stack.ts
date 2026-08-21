// The Self-Driving System (SDS): the autonomy stack that drives each car.
// It runs inside a per-car Vehicle OS (src/ai/vehicleOS.ts) and is identical
// in the Simulation Lab and in Race mode.
//
// Modules, in decision-loop order:
//   Localization  - where am I on the track (Frenet frame s, d, heading error)
//   Perception    - world model: nearby vehicles, upcoming corners, surface
//   Prediction    - where will nearby vehicles be over the next ~3 seconds
//   Path planning - target lateral offset profile (racing line, overtakes, recovery)
//   Speed planning- target speed from the physics-based profile + traffic + prediction
//   Control       - curvature feedforward + Stanley steering, threshold braking, TC/ABS
//   Safety        - predicted-contact braking, track-limit governor, stuck recovery

import { clamp, makeRng, SlowNoise, wrapDelta } from '../core/math';
import type { Car, Controller, World } from '../physics/world';
import { steerLimit } from '../physics/vehicle';
import { atS, profileSpeedAtS, racingOffsetAtS } from '../track/builder';
import type { TrackModel } from '../track/types';
import type { DriverProfile } from './profiles';

export type PlanState = 'grid' | 'race' | 'follow' | 'overtake' | 'merge' | 'recovery' | 'pit';

export interface PerceivedCar {
  id: number;
  gap: number; // along-track distance, positive = ahead of us
  lateral: number; // their d minus ours
  speed: number;
  closing: number; // our speed minus theirs (positive = we are faster)
}

/** Predicted future motion of a nearby vehicle (Frenet-frame rollout). */
export interface PredictedTrack {
  id: number;
  /** future states at PREDICTION_STEPS horizons */
  pts: { t: number; s: number; d: number; v: number; x: number; z: number }[];
  /** minimum predicted along-track gap to us over the horizon (same-lane only) */
  minGap: number | null;
}

export interface StackDebug {
  localization: { s: number; d: number; headingErr: number; speed: number };
  perception: {
    detected: PerceivedCar[];
    ahead: PerceivedCar | null;
    nextCorner: { name: string; dist: number; vApex: number } | null;
    surface: string;
  };
  prediction: { tracks: PredictedTrack[]; horizon: number };
  planning: { state: PlanState; targetOffset: number; reason: string };
  speed: { vTarget: number; vProfile: number; mode: string };
  control: { steer: number; throttle: number; brake: number };
  safety: { intervention: string | null; interventions: number };
  path: { x: number; z: number }[];
}

/** Prediction rollout horizons, seconds. */
const PREDICTION_STEPS = [0.6, 1.2, 1.8, 2.4, 3.0];

export interface StackEvent {
  type: 'overtake_attempt' | 'overtake_done' | 'overtake_abort' | 'intervention' | 'reset' | 'recovery';
  detail?: string;
  otherId?: number;
}

const LOOKAHEAD_STEPS = 10;

export class DrivingStack implements Controller {
  profile: DriverProfile;
  raceActive = false; // false while on the grid
  /** Vehicle OS command: bring the car safely to a halt at the track edge. */
  pitRequested = false;
  events: StackEvent[] = [];
  debug: StackDebug;

  private track: TrackModel;
  private rng: () => number;
  private lineNoise: SlowNoise;
  private paceNoise: SlowNoise;

  private state: PlanState = 'grid';
  private stateTime = 0;
  private overtakeSide: 1 | -1 = 1;
  private overtakeTarget = -1;
  private overtakeStartGap = 0;
  private currentOffset = 0; // smoothed target lateral offset
  private defendUntil = -100;
  private defendCooldown = -100;
  private defendOffset = 0;
  private stuckTime = 0;
  private reverseUntil = -1;
  private recoverGraceUntil = 0;
  private time = 0;
  private launchTime = -1;
  private interventionCount = 0;
  private brakingPhase = false;
  private predictions: PredictedTrack[] = [];

  // Skill-derived constants.
  private speedFactor: number;
  private brakeSkill: number;
  private lookBase: number;

  constructor(track: TrackModel, profile: DriverProfile, seed: number) {
    this.track = track;
    this.profile = profile;
    this.rng = makeRng(seed);
    this.lineNoise = new SlowNoise(seed * 7 + 1, 3.5);
    this.paceNoise = new SlowNoise(seed * 13 + 2, 5);
    this.speedFactor = (0.958 + 0.05 * profile.skill) * (track.walls ? 0.965 : 1);
    this.brakeSkill = 0.84 + 0.12 * profile.skill;
    this.lookBase = 0.5 + 0.1 * (1 - profile.skill);
    this.debug = {
      localization: { s: 0, d: 0, headingErr: 0, speed: 0 },
      perception: { detected: [], ahead: null, nextCorner: null, surface: 'tarmac' },
      prediction: { tracks: [], horizon: PREDICTION_STEPS[PREDICTION_STEPS.length - 1] },
      planning: { state: 'grid', targetOffset: 0, reason: 'waiting for lights' },
      speed: { vTarget: 0, vProfile: 0, mode: 'hold' },
      control: { steer: 0, throttle: 0, brake: 0 },
      safety: { intervention: null, interventions: 0 },
      path: [],
    };
  }

  update(dt: number, car: Car, world: World): void {
    this.time += dt;
    this.stateTime += dt;
    const st = car.st;
    const f = car.frenet;
    const L = this.track.length;

    // ------------------------------------------------------------ Localization
    const headingErr = angleDiff(st.psi, f.heading);
    this.debug.localization = { s: f.s, d: f.d, headingErr, speed: st.vx };

    // ------------------------------------------------------------ Perception
    const detected: PerceivedCar[] = [];
    let ahead: PerceivedCar | null = null;
    let aheadAnyLane: PerceivedCar | null = null;
    let attacker: PerceivedCar | null = null;
    for (const other of world.cars) {
      if (other.id === car.id) continue;
      const gap = wrapDelta(other.frenet.s, f.s, L);
      if (gap < -40 || gap > 120) continue;
      const pc: PerceivedCar = {
        id: other.id,
        gap,
        lateral: other.frenet.d - f.d,
        speed: other.st.vx,
        closing: st.vx - other.st.vx,
      };
      detected.push(pc);
      const laneDist = Math.abs(pc.lateral);
      if (gap > 0.5 && gap < 90 && laneDist < 2.6) {
        if (!ahead || gap < ahead.gap) ahead = pc;
      }
      if (gap > 0.5 && gap < 55) {
        if (!aheadAnyLane || gap < aheadAnyLane.gap) aheadAnyLane = pc;
      }
      if (gap < -0.5 && gap > -16 && laneDist < 3.5) {
        if (!attacker || gap > attacker.gap) attacker = pc;
      }
    }
    detected.sort((a, b) => Math.abs(a.gap) - Math.abs(b.gap));

    let nextCorner: { name: string; dist: number; vApex: number } | null = null;
    for (const c of this.track.corners) {
      let dist = c.sApex - f.s;
      if (dist < 0) dist += L;
      if (dist < 600 && (!nextCorner || dist < nextCorner.dist)) {
        nextCorner = { name: c.name, dist, vApex: profileSpeedAtS(this.track, c.sApex) };
      }
    }
    this.debug.perception = { detected: detected.slice(0, 6), ahead, nextCorner, surface: car.surface };

    // ------------------------------------------------------------ Prediction
    // Frenet-frame rollout for the nearest vehicles: speed relaxes toward the
    // profile speed at their future position (a competent driver assumption),
    // lateral offset converges toward the racing line. Planning and Safety
    // consume these tracks instead of instantaneous closing speeds alone.
    const predictions: PredictedTrack[] = [];
    for (const pc of detected.slice(0, 5)) {
      const other = world.cars[pc.id];
      if (!other) continue;
      let sP = other.frenet.s;
      let vP = Math.max(0, other.st.vx);
      const d0 = other.frenet.d;
      const pts: PredictedTrack['pts'] = [];
      let minGap: number | null = null;
      let tPrev = 0;
      for (const t of PREDICTION_STEPS) {
        const step = t - tPrev;
        tPrev = t;
        // Speed relaxes toward the local profile with bounded accel/decel.
        const vGoal = profileSpeedAtS(this.track, sP + vP * step * 0.5) * 0.97;
        vP = clamp(vGoal, vP - 22 * step, vP + 9 * step);
        sP += vP * step;
        const conv = 1 - Math.exp(-t / 1.4);
        const dP = d0 + (racingOffsetAtS(this.track, sP) - d0) * conv;
        const at = atS(this.track, sP);
        pts.push({ t, s: ((sP % L) + L) % L, d: dP, v: vP, x: at.x + dP * at.nx, z: at.z + dP * at.nz });
        // Our own naive rollout for gap evolution (hold current speed).
        if (Math.abs(pc.lateral) < 2.6) {
          const ourS = f.s + st.vx * t;
          const gapT = wrapDelta(sP, ourS, L);
          if (pc.gap > 0 && gapT >= -2) {
            minGap = minGap === null ? gapT : Math.min(minGap, gapT);
          }
        }
      }
      predictions.push({ id: pc.id, pts, minGap });
    }
    this.predictions = predictions;
    this.debug.prediction = { tracks: predictions, horizon: PREDICTION_STEPS[PREDICTION_STEPS.length - 1] };

    // ------------------------------------------------------------ Path planning
    let reason = 'on racing line';
    const rlHere = racingOffsetAtS(this.track, f.s);

    // State transitions.
    if (this.state === 'grid') {
      if (this.raceActive) {
        if (this.launchTime < 0) this.launchTime = this.time + 0.12 + (1 - this.profile.skill) * 0.35 * this.rng();
        if (this.time >= this.launchTime) this.setState('race');
      }
    }

    // Vehicle OS pit/debug command: halt at the track edge, resume on release.
    if (this.pitRequested && this.state !== 'pit' && this.state !== 'grid') {
      this.setState('pit');
    }
    if (!this.pitRequested && this.state === 'pit') {
      this.setState('race');
      this.recoverGraceUntil = this.time + 1.5;
    }

    // Recovery triggers (any driving state).
    const stuckNow = st.vx < 2 && this.state !== 'grid' && this.state !== 'pit' && this.raceActive;
    this.stuckTime = stuckNow ? this.stuckTime + dt : 0;
    const needRecovery =
      this.state !== 'grid' &&
      this.state !== 'recovery' &&
      this.state !== 'pit' &&
      this.time > this.recoverGraceUntil &&
      (car.offTrackTime > 0.5 || car.wrongWay || this.stuckTime > 2.5);
    if (needRecovery) {
      this.setState('recovery');
      this.events.push({ type: 'recovery', detail: car.wrongWay ? 'wrong way' : car.offTrack ? 'off track' : 'stuck' });
    }

    if (this.state === 'recovery') {
      reason = 'recovering to track';
      if (!car.offTrack && Math.abs(headingErr) < 0.45 && st.vx > 6 && !car.wrongWay) {
        this.setState('race');
        this.recoverGraceUntil = this.time + 1.5;
      }
      // Hard reset if hopelessly stuck or recovery is not converging.
      if (this.stuckTime > 10 || this.stateTime > 14) {
        this.hardReset(car);
        this.events.push({ type: 'reset', detail: 'teleport reset after failed recovery' });
        this.setState('race');
        this.recoverGraceUntil = this.time + 2;
      }
    }

    // Overtake decision.
    if (this.state === 'race' || this.state === 'follow') {
      if (ahead && ahead.gap < 60 && ahead.gap > 2) {
        this.state = 'follow';
      } else if (this.state === 'follow' && (!ahead || ahead.gap >= 65)) {
        this.setState('race');
      }
      const target = aheadAnyLane ?? ahead;
      const overtakeGate = this.track.walls ? 2.6 : 1.5; // hard to pass on streets
      if (
        target &&
        target.gap < 34 + this.profile.aggression * 14 &&
        target.gap > 3 &&
        (target.closing > 1.2 || this.speedAdvantage(target, world) > overtakeGate) &&
        this.stateTime > 1
      ) {
        const side = this.chooseOvertakeSide(car, target, world);
        if (side !== 0) {
          this.state = 'overtake';
          this.stateTime = 0;
          this.overtakeSide = side;
          this.overtakeTarget = target.id;
          this.overtakeStartGap = target.gap;
          this.events.push({ type: 'overtake_attempt', otherId: target.id });
        }
      }
    }

    let targetOffset = rlHere;
    if (this.state === 'overtake') {
      const opp = world.cars.find((c) => c.id === this.overtakeTarget);
      if (!opp) {
        this.setState('race');
      } else {
        const oppGap = wrapDelta(opp.frenet.s, f.s, L);
        targetOffset = clamp(
          opp.frenet.d + this.overtakeSide * 2.9,
          -(f.wr - 1.3),
          f.wl - 1.3
        );
        reason = `overtaking #${opp.id} on the ${this.overtakeSide > 0 ? 'right' : 'left'}`;
        if (oppGap < -7) {
          this.setState('merge');
          this.events.push({ type: 'overtake_done', otherId: opp.id });
        } else if (this.stateTime > 7 && oppGap > this.overtakeStartGap - 2) {
          this.setState('follow');
          this.events.push({ type: 'overtake_abort', otherId: opp.id });
        }
      }
    } else if (this.state === 'merge') {
      reason = 'merging back to the racing line';
      targetOffset = rlHere;
      if (this.stateTime > 1.6) this.setState('race');
    } else if (this.state === 'recovery') {
      targetOffset = 0; // aim for the centerline
    } else if (this.state === 'pit') {
      targetOffset = f.wl - 1.8; // pull off line to the edge and stop
      reason = 'Vehicle OS command: halt at track edge';
    } else if (this.state === 'grid') {
      targetOffset = f.d; // hold position
      reason = 'grid: waiting for lights';
    } else if (this.state === 'follow' && ahead) {
      reason = `following #${ahead.id}`;
    }

    // Defense: one move toward the attacker's side on straights.
    if (
      attacker &&
      this.state !== 'overtake' &&
      this.state !== 'recovery' &&
      this.state !== 'grid' &&
      Math.abs(f.kappa) < 1 / 350 &&
      attacker.closing < -0.5 &&
      this.time > this.defendCooldown &&
      this.profile.aggression > 0.45
    ) {
      this.defendOffset = clamp(f.d + Math.sign(attacker.lateral || 1) * 1.8, -(f.wr - 1.4), f.wl - 1.4);
      this.defendUntil = this.time + 2.2;
      this.defendCooldown = this.time + 8;
    }
    if (this.time < this.defendUntil && this.state !== 'overtake' && this.state !== 'recovery') {
      targetOffset = this.defendOffset;
      reason = 'defending the inside';
    }

    // Line noise: small human-like wander scaled by (1 - consistency).
    targetOffset += this.lineNoise.sample(dt) * (1 - this.profile.consistency) * 0.9;

    // Smooth the commanded offset (rate limited).
    const maxRate = (2.2 + st.vx * 0.03) * dt;
    this.currentOffset += clamp(targetOffset - this.currentOffset, -maxRate * 4, maxRate * 4);

    this.debug.planning = { state: this.state, targetOffset: this.currentOffset, reason };

    // Planned path for control + visualization: a receding-horizon rejoin
    // trajectory from the car's ACTUAL lateral position back to the strategic
    // line. Planning from the true state keeps the path kink-free, so its
    // curvature is a valid steering feedforward.
    const path: { x: number; z: number }[] = [];
    const stepLen = Math.max(3.5, st.vx * 0.28);
    const rejoinDist = clamp(st.vx * 1.2, 24, 95);
    for (let k = 1; k <= LOOKAHEAD_STEPS; k++) {
      const sAhead = f.s + k * stepLen;
      const at = atS(this.track, sAhead);
      const blend = Math.min(1, (k * stepLen) / rejoinDist);
      const strategic =
        this.state === 'overtake' ||
        this.state === 'recovery' ||
        this.state === 'pit' ||
        this.time < this.defendUntil
          ? targetOffset
          : racingOffsetAtS(this.track, sAhead) +
            (this.currentOffset - racingOffsetAtS(this.track, f.s));
      let off = f.d * (1 - blend) + strategic * blend;
      if (!(this.state === 'recovery' && car.offTrack)) {
        const pm = this.track.walls ? 1.6 : 1.05;
        off = clamp(off, -(at.wr - pm), at.wl - pm);
      }
      path.push({ x: at.x + off * at.nx, z: at.z + off * at.nz });
    }
    this.debug.path = path;

    // ------------------------------------------------------------ Speed planning
    const paceScale =
      this.speedFactor * (1 + this.paceNoise.sample(dt) * (1 - this.profile.consistency) * 0.02);
    const vProfileHere = profileSpeedAtS(this.track, f.s) * paceScale;
    let vTarget = vProfileHere;
    let mode = 'flat out';

    // Path-curvature governor: the offline profile assumes the ideal line, but
    // the car drives ITS OWN planned path (overtakes, rejoins, imperfect lines).
    // Never target more speed than the immediate path geometry supports.
    {
      const qA = 0.5 * 1.22 * 4.1;
      const mA = car.params.m;
      const muA = car.params.mu * st.surfaceMu * 0.97;
      let kPathMax = 1e-4;
      for (let k = 0; k + 2 < Math.min(5, LOOKAHEAD_STEPS); k++) {
        const kk = Math.abs(
          mengerCurvature(path[k].x, path[k].z, path[k + 1].x, path[k + 1].z, path[k + 2].x, path[k + 2].z)
        );
        if (kk > kPathMax) kPathMax = kk;
      }
      const denom = kPathMax - (muA * qA) / mA;
      // 1.12 tolerance: only intervene on gross profile/path mismatches, not on
      // the small extra curvature every rejoin blend carries.
      const vPathLim = denom > 1e-7 ? Math.sqrt((muA * 9.81) / denom) * 1.12 : 999;
      if (vPathLim < vTarget) {
        vTarget = vPathLim;
        mode = 'path curvature limit';
      }
    }

    // Deceleration capacity: grip (with downforce) or brake hardware, whichever binds.
    // Capacity fades as speed drops (downforce bleeds off), so a stop from high speed
    // must be planned against the average capacity over the stop, not today's grip.
    const q = 0.5 * 1.22 * 4.1;
    const qd = 0.5 * 1.22 * 1.45;
    const m = car.params.m;
    const muEff = car.params.mu * st.surfaceMu;
    const capAt = (v: number) =>
      Math.min(muEff * (9.81 + (q * v * v) / m) * 0.92, car.params.fBrakeMax / m);
    const dragAccelNow = (qd * st.vx * st.vx) / m;
    const aBrakeCap = capAt(st.vx) + dragAccelNow;

    // Braking horizon: find the binding future constraint as a demand/capacity
    // ratio, with honest distances (margins live in the engagement law, not here).
    let aNeedMax = 0;
    let bindRatio = 0;
    let bindingLabel = '';
    const horizonStep = Math.max(8, st.vx * this.lookBase * 0.55);
    for (let k = 1; k <= 18; k++) {
      const dAhead = k * horizonStep;
      const vK = profileSpeedAtS(this.track, f.s + dAhead) * paceScale;
      if (vK >= st.vx) continue;
      const aNeed = (st.vx * st.vx - vK * vK) / (2 * dAhead);
      // 0.82: braking overlaps corner entry, so only part of the ellipse is available.
      const effCap = ((capAt(st.vx) + capAt(vK)) / 2 + dragAccelNow * 0.4) * 0.82;
      const ratio = aNeed / effCap;
      if (ratio > bindRatio) {
        bindRatio = ratio;
        aNeedMax = aNeed;
        bindingLabel = nextCorner ? nextCorner.name : 'corner';
      }
    }

    // Off the ideal line: leave margin in corners.
    if (Math.abs(f.d - rlHere) > 1.6 && Math.abs(f.kappa) > 1 / 190) {
      vTarget *= 0.9;
    }
    if (car.surface === 'grass') vTarget = Math.min(vTarget, 13);

    // Traffic: follow-distance control when not committed to a pass.
    if (this.state === 'follow' && ahead) {
      const gapDes =
        Math.max(6.5, st.vx * (0.42 - this.profile.aggression * 0.14)) *
        (this.track.walls ? 1.3 : 1);
      const vFollow = Math.max(0, ahead.speed + (ahead.gap - gapDes) * 0.75);
      if (vFollow < vTarget) {
        vTarget = vFollow;
        mode = `following #${ahead.id}`;
      }
    }
    if (this.state === 'recovery') vTarget = Math.min(vTarget, car.offTrack ? 11 : 17);
    if (this.state === 'pit') {
      // Roll off the pace and come to a controlled stop at the edge.
      vTarget = Math.min(vTarget, Math.max(0, 16 - this.stateTime * 3.5));
      mode = 'halting (Vehicle OS)';
    }
    if (this.state === 'grid') vTarget = 0;

    // Launch: first seconds after the start, keep a cushion to the car ahead.
    if (this.launchTime >= 0 && this.time < this.launchTime + 5 && ahead && ahead.gap < 14) {
      vTarget = Math.min(vTarget, ahead.speed + Math.max(0, ahead.gap - 6) * 1.2);
    }

    // ------------------------------------------------------------ Safety supervisor
    let intervention: string | null = null;
    // Time-to-collision guard against the car directly ahead.
    for (const pc of detected) {
      if (pc.gap <= 0.3 || Math.abs(pc.lateral) > 2.4) continue;
      const closing = pc.closing;
      if (closing <= 0.2) continue;
      const ttc = (pc.gap - 4.2) / closing;
      // Street circuits: more caution, there is no runoff to save a misjudgment.
      const wallsFactor = this.track.walls ? 1.35 : 1;
      const limit = (this.state === 'overtake' ? 0.55 : 0.95) * wallsFactor;
      if (ttc < limit && pc.gap < 40) {
        vTarget = Math.min(vTarget, Math.max(0, pc.speed - 1.5));
        const aNeedTtc =
          (st.vx * st.vx - pc.speed * pc.speed) / (2 * Math.max(1.5, pc.gap - 4.5));
        if (aNeedTtc > aNeedMax) {
          aNeedMax = aNeedTtc;
          bindRatio = Math.max(bindRatio, aNeedTtc / Math.max(4, aBrakeCap));
          bindingLabel = `car #${pc.id}`;
        }
        intervention = `TTC brake (car #${pc.id})`;
        break;
      }
    }
    // Predicted-contact guard: the rollouts anticipate cars slowing ahead of us
    // (into braking zones) before any instantaneous closing speed shows it.
    if (!intervention && this.state !== 'pit') {
      for (const tr of this.predictions) {
        if (tr.minGap === null || tr.minGap > 4.2) continue;
        const pc = detected.find((p) => p.id === tr.id);
        if (!pc || pc.gap <= 0.5 || pc.gap > 50 || Math.abs(pc.lateral) > 2.4) continue;
        if (this.state === 'overtake' && pc.id === this.overtakeTarget) continue;
        const vSlowest = Math.min(...tr.pts.map((p) => p.v));
        const vCap = Math.max(0, vSlowest + Math.max(0, tr.minGap - 4) * 0.8);
        if (vCap < vTarget) {
          vTarget = vCap;
          const aNeedPred = (st.vx * st.vx - vSlowest * vSlowest) / (2 * Math.max(1.5, pc.gap - 4.5));
          if (aNeedPred > aNeedMax) {
            aNeedMax = aNeedPred;
            bindRatio = Math.max(bindRatio, aNeedPred / Math.max(4, aBrakeCap));
            bindingLabel = `car #${pc.id}`;
          }
          intervention = `predicted contact (car #${tr.id})`;
        }
        break;
      }
    }
    // Track-limit governor: predicted lateral position must stay inside.
    const dPredict = f.d + (st.vn + st.r * 1.5) * 0.55;
    const edgeL = f.wl - 0.9;
    const edgeR = -(f.wr - 0.9);
    if ((dPredict > edgeL && st.vx > 15) || (dPredict < edgeR && st.vx > 15)) {
      if (this.state !== 'recovery' && Math.abs(f.kappa) > 1 / 500) {
        vTarget = Math.min(vTarget, st.vx * 0.94);
        intervention = intervention ?? 'track-limit governor';
      }
    }
    if (intervention) {
      this.interventionCount++;
      if (this.interventionCount % 25 === 1) {
        this.events.push({ type: 'intervention', detail: intervention });
      }
    }
    this.debug.safety = { intervention, interventions: this.interventionCount };
    this.debug.speed = { vTarget, vProfile: vProfileHere, mode };

    // ------------------------------------------------------------ Control
    // Reverse maneuver during recovery.
    if (this.state === 'recovery' && this.stuckTime > 5 && this.time > this.reverseUntil - 1.4 && this.reverseUntil < this.time) {
      this.reverseUntil = this.time + 1.4;
    }
    if (this.time < this.reverseUntil) {
      st.reversing = true;
      st.throttle = 0;
      st.brake = 0;
      st.steerCmd = -Math.sign(headingErr) * 0.3;
      this.debug.control = { steer: st.steerCmd, throttle: 0, brake: 0 };
      return;
    }
    st.reversing = false;

    // Steering: curvature feedforward from the planned path (preview one step)
    // plus Stanley-style cross-track and heading-error feedback. This tracks
    // tight chicanes at high grip usage far better than pure pursuit alone.
    const wheelbase = car.params.a + car.params.b;
    const p1 = path[0];
    const p2 = path[1];
    const p3 = path[2];
    const p4 = path[3];
    const kFF = mengerCurvature(p1.x, p1.z, p2.x, p2.z, p3.x, p3.z);
    const kFF2 = mengerCurvature(p2.x, p2.z, p3.x, p3.z, p4.x, p4.z);
    const kUse = 0.6 * kFF + 0.4 * kFF2;
    // Heading error relative to the path's initial direction.
    const pathHeading = Math.atan2(p1.z - st.z, p1.x - st.x);
    const thetaE = angleDiff(st.psi, pathHeading);
    // Gentle pull toward the strategic offset (path FF does most of the work).
    const offCorr = clamp(this.currentOffset, -(f.wr - 1.05), f.wl - 1.05);
    const eLat = offCorr - f.d;
    const eClamp = this.state === 'recovery' || car.offTrack ? 0.5 : 0.14;
    let steerCmd =
      Math.atan(wheelbase * kUse) +
      clamp(Math.atan((1.2 * eLat) / Math.max(7, st.vx)), -eClamp, eClamp) -
      0.85 * clamp(thetaE, -0.6, 0.6) -
      0.035 * (st.r - st.vx * kUse);
    const sLim = steerLimit(car.params, st.vx) * (this.state === 'recovery' ? 1 : 0.97);

    // Reorientation: when the car is badly rotated (half spin), stop chasing the
    // path point and null the heading error first, with yaw damping and low power.
    const reorienting = Math.abs(headingErr) > 0.65 && st.vx < 30;
    if (reorienting) {
      steerCmd = clamp(-headingErr * 0.4 - st.r * 0.6, -sLim * 0.55, sLim * 0.55);
      vTarget = Math.min(vTarget, 10);
    }
    // Understeer logic: with the front axle saturated, more steering angle adds
    // slip, not curvature. Hold the current angle instead of winding on more.
    if (!reorienting && Math.abs(st.slipF) > 0.16 && Math.abs(steerCmd) > Math.abs(st.steer)) {
      steerCmd = st.steer;
    }
    st.steerCmd = clamp(steerCmd, -sLim, sLim);

    // Longitudinal control: hysteresis-latched threshold braking (crisp onset,
    // ratio-based release) + an always-active overspeed shed for corners whose
    // curvature builds gradually without a discrete braking zone.
    let throttle = 0;
    let brake = 0;
    const engageHi = this.brakeSkill * 0.8; // later braking for higher skill
    const engageLo = 0.42;
    if (!this.brakingPhase && bindRatio > engageHi) this.brakingPhase = true;
    if (this.brakingPhase && bindRatio < engageLo) this.brakingPhase = false;
    const err = vTarget - st.vx;
    if (this.brakingPhase && this.state !== 'grid') {
      brake = clamp((aNeedMax * 1.18) / Math.max(4, aBrakeCap), 0.35, 1);
      mode = `braking for ${bindingLabel}`;
    } else {
      if (err > 0.3) {
        throttle = clamp(err * 0.55, 0, 1);
        if (st.vx < vTarget - 3) throttle = 1;
        mode = st.vx < vProfileHere - 3 ? 'accelerating' : mode;
      }
      if (bindRatio > engageHi * 0.7) throttle = Math.min(throttle, 0.35); // approaching a zone
    }
    if (err < -0.5) {
      brake = Math.max(brake, clamp(-err * 0.4, 0, 1));
      throttle = 0;
      if (err < -3 && !this.brakingPhase) mode = 'shedding speed';
    }
    if (this.state === 'grid') throttle = 0;
    // Friction-ellipse bookkeeping: the LARGER of achieved and demanded lateral
    // acceleration (while understeering, achieved lateral lags demand and would
    // falsely report spare grip).
    const aLatCapNow = muEff * (9.81 + (q * st.vx * st.vx) / m) + Math.abs(st.bankLat);
    const aLatUse = Math.max(Math.abs(st.vx * st.r), st.vx * st.vx * Math.abs(kUse) * 0.9);
    // Corner-exit throttle governor (friction ellipse): drive torque only gets
    // the grip the current lateral acceleration leaves over.
    if (throttle > 0) {
      const latFrac = clamp(aLatUse / Math.max(4, aLatCapNow), 0, 0.97);
      const budget = Math.sqrt(1 - latFrac * latFrac);
      throttle = Math.min(throttle, budget * 1.1);
    }
    // Traction control (rear tire peaks near 0.107 rad with cr=30).
    if (Math.abs(st.slipR) > 0.115) throttle *= 0.5;
    if (Math.abs(st.slipR) > 0.16) throttle *= 0.3;
    if (Math.abs(st.slipR) > 0.3) throttle = Math.min(throttle, 0.15);
    // No full power against big steering angles at low speed (donut guard).
    if (st.vx < 16 && Math.abs(st.steer) > sLim * 0.7) throttle = Math.min(throttle, 0.45);
    if (reorienting) throttle = Math.min(throttle, 0.35);
    // ABS (front tire peaks near 0.133 rad with cf=24; only intervene beyond peak).
    if (Math.abs(st.slipF) > 0.165 && brake > 0) brake *= 0.5;
    // Trail braking via the friction ellipse.
    if (brake > 0) {
      const latFrac = clamp(aLatUse / Math.max(4, aLatCapNow), 0, 0.97);
      const brakeBudget = Math.sqrt(1 - latFrac * latFrac);
      brake = Math.min(brake, brakeBudget * 0.95);
    }
    // Stability: rear stepping out under braking -> release, fully beyond peak slip.
    if (brake > 0.2 && Math.abs(st.slipR) > 0.095) brake *= 0.5;
    if (brake > 0 && Math.abs(st.slipR) > 0.115 && st.vx > 10) brake = 0;
    // Terminal understeer: fronts fully saturated -> get off the brakes entirely.
    if (Math.abs(st.slipF) > 0.22) brake = 0;
    if (this.state === 'grid') {
      throttle = 0;
      brake = 1;
    }

    st.throttle = throttle;
    st.brake = brake;
    this.debug.control = { steer: st.steerCmd, throttle, brake };
  }

  drainEvents(): StackEvent[] {
    if (this.events.length === 0) return [];
    const out = this.events;
    this.events = [];
    return out;
  }

  /** Arm the stack. rolling=true skips the grid launch state (sim spawns at speed). */
  activate(rolling: boolean): void {
    this.raceActive = true;
    if (rolling) {
      this.state = 'race';
      this.launchTime = this.time;
    }
  }

  get planState(): PlanState {
    return this.state;
  }

  private setState(s: PlanState): void {
    this.state = s;
    this.stateTime = 0;
  }

  private speedAdvantage(target: PerceivedCar, world: World): number {
    // Compare our profile pace with theirs at their location (a proxy for "we are faster here").
    const other = world.cars.find((c) => c.id === target.id);
    if (!other) return 0;
    const ourPace = this.speedFactor;
    const theirs = other.controller instanceof DrivingStack ? other.controller.speedFactor : 1.0;
    return (ourPace - theirs) * 40 + target.closing;
  }

  private chooseOvertakeSide(car: Car, target: PerceivedCar, world: World): 1 | -1 | 0 {
    const f = car.frenet;
    const opp = world.cars.find((c) => c.id === target.id);
    if (!opp) return 0;
    // Don't launch a move right before a heavy braking zone unless very aggressive.
    const next = this.debug.perception.nextCorner;
    if (next && next.dist < 45 && next.vApex < 30 && this.profile.aggression < 0.72 && target.gap > 9) {
      return 0;
    }
    const candidates: (1 | -1)[] = [1, -1];
    let best: 1 | -1 | 0 = 0;
    let bestScore = -Infinity;
    for (const side of candidates) {
      const lane = opp.frenet.d + side * 2.9;
      const room = side > 0 ? f.wl - 1.2 - lane : lane + (f.wr - 1.2);
      if (room < 0) continue;
      // Occupied by someone else? Judge occupancy where the cars will BE when we
      // arrive alongside, using the prediction rollouts (fallback: current state).
      const tReach = clamp(target.gap / Math.max(2, target.closing), 0.6, 3);
      let blocked = false;
      for (const pc of this.debug.perception.detected) {
        if (pc.id === target.id) continue;
        let futGap = pc.gap;
        let futLat = pc.lateral;
        const tr = this.predictions.find((p) => p.id === pc.id);
        if (tr && tr.pts.length) {
          const pt = tr.pts.reduce(
            (best, p) => (Math.abs(p.t - tReach) < Math.abs(best.t - tReach) ? p : best),
            tr.pts[0]
          );
          futGap = wrapDelta(pt.s, car.frenet.s + car.st.vx * tReach, this.track.length);
          futLat = pt.d - f.d;
        }
        if (futGap > -6 && futGap < target.gap + 12 && Math.abs(futLat - (lane - f.d)) < 2.2) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;
      // Prefer the inside of the next corner.
      let score = this.rng() * 0.3;
      if (next) {
        const at = atS(this.track, f.s + next.dist);
        const inside = Math.sign(at.kappa || 1);
        if (side === inside) score += 1;
      }
      score -= Math.abs(lane) * 0.05;
      if (score > bestScore) {
        bestScore = score;
        best = side;
      }
    }
    return best;
  }

  private hardReset(car: Car): void {
    const at = atS(this.track, car.frenet.s + 6);
    car.st.x = at.x;
    car.st.z = at.z;
    car.st.psi = at.heading;
    car.st.vx = 8;
    car.st.vn = 0;
    car.st.r = 0;
    car.st.steer = 0;
    this.stuckTime = 0;
    this.recoverGraceUntil = this.time + 2;
  }
}

function angleDiff(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/** Signed curvature through three points; positive = turning toward +n. */
function mengerCurvature(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number
): number {
  const abx = bx - ax;
  const abz = bz - az;
  const bcx = cx - bx;
  const bcz = cz - bz;
  const cross = abx * bcz - abz * bcx;
  const la = Math.hypot(abx, abz);
  const lb = Math.hypot(bcx, bcz);
  const lc = Math.hypot(cx - ax, cz - az);
  const denom = la * lb * lc;
  if (denom < 1e-6) return 0;
  return (2 * cross) / denom;
}
