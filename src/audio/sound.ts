// Synthesized audio: engine, skids, impacts, countdown beeps. No assets.

import { clamp } from '../core/math';
import type { Car } from '../physics/world';
import type { Session } from '../sim/session';

export class RaceAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private oscA: OscillatorNode | null = null;
  private oscB: OscillatorNode | null = null;
  private oscSub: OscillatorNode | null = null;
  private engGain: GainNode | null = null;
  private filter: BiquadFilterNode | null = null;
  private noise: AudioBufferSourceNode | null = null;
  private skidGain: GainNode | null = null;
  private lastCollisionT = -10;
  private prevLights = 0;
  private prevGo = false;
  private prevGear = 1;
  private shiftCut = 0;
  volume = 0.5;
  muted = false;

  /** Must be called from a user gesture. */
  start(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : this.volume * 0.5;
    this.master.connect(ctx.destination);

    // Engine: two detuned saws + sub square through a lowpass.
    this.engGain = ctx.createGain();
    this.engGain.gain.value = 0;
    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.frequency.value = 1800;
    this.filter.Q.value = 1.2;
    this.engGain.connect(this.filter);
    this.filter.connect(this.master);

    const mkOsc = (type: OscillatorType, detune: number) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.detune.value = detune;
      o.frequency.value = 90;
      o.connect(this.engGain!);
      o.start();
      return o;
    };
    this.oscA = mkOsc('sawtooth', 0);
    this.oscB = mkOsc('sawtooth', 14);
    this.oscSub = mkOsc('square', -1195);

    // Skid noise.
    const noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    this.noise = ctx.createBufferSource();
    this.noise.buffer = noiseBuf;
    this.noise.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 900;
    bp.Q.value = 0.8;
    this.skidGain = ctx.createGain();
    this.skidGain.gain.value = 0;
    this.noise.connect(bp);
    bp.connect(this.skidGain);
    this.skidGain.connect(this.master);
    this.noise.start();
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : this.volume * 0.5;
  }

  setVolume(v: number): void {
    this.volume = v;
    if (this.master && !this.muted) this.master.gain.value = v * 0.5;
  }

  update(dt: number, car: Car, session: Session): void {
    if (!this.ctx || !this.oscA || !this.engGain || !this.filter) return;
    const rpm = car.st.rpm;
    const base = 68 + rpm * 610;
    this.shiftCut = Math.max(0, this.shiftCut - dt);
    if (car.st.gear !== this.prevGear) {
      this.prevGear = car.st.gear;
      this.shiftCut = 0.06;
    }
    const cut = this.shiftCut > 0 ? 0.55 : 1;
    const t = this.ctx.currentTime;
    this.oscA.frequency.setTargetAtTime(base * cut, t, 0.03);
    this.oscB!.frequency.setTargetAtTime(base * 2.01 * cut, t, 0.03);
    this.oscSub!.frequency.setTargetAtTime(base * cut, t, 0.03);
    const load = 0.16 + car.st.throttle * 0.24 + rpm * 0.1;
    this.engGain.gain.setTargetAtTime(load * cut, t, 0.05);
    this.filter.frequency.setTargetAtTime(700 + rpm * 3200 + car.st.throttle * 900, t, 0.06);

    // Skids.
    const slip = Math.max(Math.abs(car.st.slipR) - 0.1, car.st.locked ? 0.1 : 0);
    const skidLevel = car.surface === 'tarmac' && Math.abs(car.st.vx) > 8 ? clamp(slip * 2.2, 0, 0.5) : 0;
    this.skidGain!.gain.setTargetAtTime(skidLevel * 0.35, t, 0.05);

    // Collision thump (from recent events).
    for (const e of session.events.slice(-6)) {
      if ((e.type === 'collision' || e.type === 'wall') && e.t > this.lastCollisionT && session.world.time - e.t < 0.2) {
        this.lastCollisionT = e.t;
        this.thump();
      }
    }

    // Countdown beeps.
    if (session.lights.count !== this.prevLights && session.lights.count > 0) {
      this.prevLights = session.lights.count;
      this.beep(440, 0.09, 0.25);
    }
    if (session.lights.go && !this.prevGo) {
      this.prevGo = true;
      this.beep(880, 0.35, 0.32);
    }
  }

  beep(freq: number, dur: number, vol = 0.3): void {
    if (!this.ctx || !this.master) return;
    const o = this.ctx.createOscillator();
    o.type = 'square';
    o.frequency.value = freq;
    const g = this.ctx.createGain();
    g.gain.value = vol;
    o.connect(g);
    g.connect(this.master);
    const t = this.ctx.currentTime;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  thump(): void {
    if (!this.ctx || !this.master) return;
    const ctx = this.ctx;
    const buf = ctx.createBuffer(1, ctx.sampleRate * 0.14, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 2;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 300;
    const g = ctx.createGain();
    g.gain.value = 0.8;
    src.connect(lp);
    lp.connect(g);
    g.connect(this.master);
    src.start();
  }

  uiClick(): void {
    this.beep(660, 0.05, 0.12);
  }

  dispose(): void {
    void this.ctx?.close();
    this.ctx = null;
  }
}
