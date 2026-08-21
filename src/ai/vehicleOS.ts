// The Vehicle OS: the onboard software layer running inside every car.
//
// Where the Self-Driving System (stack.ts) decides HOW to drive, the Vehicle OS
// is the vehicle-side runtime around it:
//   - hosts the driver (the SDS for autonomous cars, the human for the player)
//   - owns vehicle health: impacts shed aero downforce and a little power,
//     applied to the actual physics parameters
//   - exposes the current driving mode and control outputs
//   - keeps the onboard event log (contacts, off-tracks, laps, recoveries)
//   - accepts operator commands (halt at track edge / resume)
//
// One instance per car, in both the Simulation Lab and Race mode.

import type { Car, Controller, World } from '../physics/world';
import { DrivingStack, type PlanState } from './stack';

export type DrivingMode = PlanState | 'manual';

export interface OSEvent {
  t: number;
  type: string;
  text: string;
}

export interface VehicleHealth {
  /** 1 = pristine aero; impacts shed downforce (applied to clA) */
  aero: number;
  /** 1 = full power; heavy impacts cost a little (applied to pMax) */
  power: number;
}

const MAX_EVENTS = 48;

export class VehicleOS implements Controller {
  /** The Self-Driving System, or null when a human drives this car. */
  readonly sds: DrivingStack | null;
  health: VehicleHealth = { aero: 1, power: 1 };
  events: OSEvent[] = [];
  uptime = 0;
  /** smoothed decision-loop rate, Hz */
  loopHz = 0;

  private inner: Controller | null;
  private baseClA: number | null = null;
  private basePMax: number | null = null;

  constructor(inner: Controller | null) {
    this.inner = inner;
    this.sds = inner instanceof DrivingStack ? inner : null;
  }

  get mode(): DrivingMode {
    return this.sds ? this.sds.planState : 'manual';
  }

  get halted(): boolean {
    return this.sds?.pitRequested ?? false;
  }

  /** Operator command: bring the car to a safe halt at the track edge, or resume. */
  commandHalt(on: boolean): void {
    if (!this.sds) return;
    if (this.sds.pitRequested === on) return;
    this.sds.pitRequested = on;
    this.log('command', on ? 'operator: halt at track edge' : 'operator: resume racing');
  }

  update(dt: number, car: Car, world: World): void {
    this.uptime += dt;
    if (dt > 0) this.loopHz += (1 / dt - this.loopHz) * 0.05;
    if (this.baseClA === null) {
      this.baseClA = car.params.clA;
      this.basePMax = car.params.pMax;
    }
    this.inner?.update(dt, car, world);
  }

  /**
   * Impact handling: severity scales with contact speed. Damage is real, not
   * cosmetic: lost aero health reduces downforce, heavy hits cost peak power.
   */
  noteImpact(car: Car, speed: number, kind: 'car' | 'wall'): void {
    if (this.baseClA === null) {
      this.baseClA = car.params.clA;
      this.basePMax = car.params.pMax;
    }
    const severity = Math.min(1, Math.max(0, (speed - 3) / 18));
    if (severity <= 0) return;
    this.health.aero = Math.max(0.8, this.health.aero - severity * 0.06);
    if (severity > 0.5) {
      this.health.power = Math.max(0.94, this.health.power - severity * 0.015);
    }
    car.params.clA = this.baseClA! * (0.65 + 0.35 * this.health.aero);
    car.params.pMax = this.basePMax! * (0.85 + 0.15 * this.health.power);
    this.log(
      'damage',
      `${kind === 'wall' ? 'barrier' : 'vehicle'} contact at ${(speed * 3.6).toFixed(0)} km/h · aero ${(this.health.aero * 100).toFixed(0)}%`
    );
  }

  log(type: string, text: string): void {
    this.events.push({ t: this.uptime, type, text });
    if (this.events.length > MAX_EVENTS) this.events.splice(0, this.events.length - MAX_EVENTS);
  }
}
