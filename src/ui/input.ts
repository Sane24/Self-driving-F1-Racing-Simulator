// Keyboard driving input with smoothed axes (keyboard-friendly steering).

import { clamp } from '../core/math';
import type { PlayerInput } from '../sim/session';

export class KeyInput {
  private keys = new Set<string>();
  private steer = 0;
  private throttle = 0;
  private brake = 0;
  private attached = false;
  private brakeHeldAtStop = 0;

  private onDown = (e: KeyboardEvent) => {
    if (e.repeat) return;
    this.keys.add(e.code);
    if (
      ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code) &&
      !(e.target instanceof HTMLInputElement)
    ) {
      e.preventDefault();
    }
  };
  private onUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };
  private onBlur = () => this.keys.clear();

  attach(): void {
    if (this.attached) return;
    this.attached = true;
    window.addEventListener('keydown', this.onDown);
    window.addEventListener('keyup', this.onUp);
    window.addEventListener('blur', this.onBlur);
  }

  detach(): void {
    if (!this.attached) return;
    this.attached = false;
    window.removeEventListener('keydown', this.onDown);
    window.removeEventListener('keyup', this.onUp);
    window.removeEventListener('blur', this.onBlur);
    this.keys.clear();
  }

  has(code: string): boolean {
    return this.keys.has(code);
  }

  /** Smooth the raw keys into axes. Call once per frame with dt and current speed. */
  update(dt: number, speed: number): PlayerInput {
    const left = this.keys.has('ArrowLeft') || this.keys.has('KeyA');
    const right = this.keys.has('ArrowRight') || this.keys.has('KeyD');
    const thr = this.keys.has('ArrowUp') || this.keys.has('KeyW');
    const brk = this.keys.has('ArrowDown') || this.keys.has('KeyS') || this.keys.has('Space');

    // Steering: attack rate slows with speed for keyboard precision.
    const attack = 3.6 / (1 + speed * 0.028);
    const release = 5.5;
    const target = (right ? 1 : 0) - (left ? 1 : 0);
    if (target !== 0) {
      this.steer = clamp(this.steer + target * attack * dt, -1, 1);
      // Crossing zero quickly when switching direction.
      if (Math.sign(this.steer) !== Math.sign(target) && target !== 0) {
        this.steer += target * release * dt;
      }
    } else {
      const s = Math.sign(this.steer);
      this.steer -= s * Math.min(Math.abs(this.steer), release * dt);
    }

    this.throttle = clamp(this.throttle + (thr ? 5 : -8) * dt, 0, 1);
    this.brake = clamp(this.brake + (brk ? 7 : -10) * dt, 0, 1);

    // Reverse: hold brake at standstill for a moment.
    if (brk && speed < 1) this.brakeHeldAtStop += dt;
    else this.brakeHeldAtStop = 0;

    return {
      steer: this.steer,
      throttle: this.throttle,
      brake: this.brake,
      reverse: this.brakeHeldAtStop > 0.45,
    };
  }
}
