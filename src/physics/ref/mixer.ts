/**
 * Betaflight Quad-X mixer, re-implemented from src/main/flight/mixer.c / mixer_init.c (tag 2026.12.2).
 *
 * mixerQuadX (throttle, roll, pitch, yaw):
 *   motor 1 REAR_R  : 1, -1,  1, -1
 *   motor 2 FRONT_R : 1, -1, -1,  1
 *   motor 3 REAR_L  : 1,  1,  1,  1
 *   motor 4 FRONT_L : 1,  1, -1, -1
 * Yaw PID is negated before mixing when yaw_motors_reversed is off (default).
 *
 * Saturation handling: MIXER_LINEAR airmode logic (applyMixerAdjustmentLinear).
 * Output: normalised motor command 0..1 per motor.
 */
import { clamp } from "./math";

const QUADX = [
  { roll: -1, pitch: 1, yaw: -1 }, // 1 rear right
  { roll: -1, pitch: -1, yaw: 1 }, // 2 front right
  { roll: 1, pitch: 1, yaw: 1 },   // 3 rear left
  { roll: 1, pitch: -1, yaw: -1 }, // 4 front left
];

export interface MixerOptions {
  airmode: boolean;
  idleOutput: number;       // motor output at zero throttle when armed
  pidSumLimit?: number;     // default 500
  pidSumLimitYaw?: number;  // default 400
}

export class Mixer {
  constructor(private opt: MixerOptions) {}

  /**
   * @param pid PID sums [roll, pitch, yaw] in PID units
   * @param throttle 0..1
   * @param armed if false, all motors 0
   * @returns motor outputs 0..1 in Betaflight order [RR, FR, RL, FL]
   */
  mix(pid: [number, number, number], throttle: number, armed = true): [number, number, number, number] {
    if (!armed) return [0, 0, 0, 0];
    const lim = this.opt.pidSumLimit ?? 500;
    const limYaw = this.opt.pidSumLimitYaw ?? 400;
    const r = clamp(pid[0], -lim, lim) / 1000;
    const p = clamp(pid[1], -lim, lim) / 1000;
    const y = -clamp(pid[2], -limYaw, limYaw) / 1000; // yaw_motors_reversed = off

    const mix = QUADX.map((m) => r * m.roll + p * m.pitch + y * m.yaw);
    const mixMax = Math.max(...mix);
    const mixMin = Math.min(...mix);
    const mixRange = mixMax - mixMin;

    let thr = clamp(throttle, 0, 1);
    let transition = 1.0;
    let deltaScale = 0.5;
    if (!this.opt.airmode && thr < 0.5) {
      transition = 0.5 + thr; // scaleRangef(thr, 0, 0.5, 0.5, 1)
      deltaScale *= transition;
    }
    const norm = mixRange > 1.0 ? transition / mixRange : transition;
    const delta = deltaScale * mixRange;
    let mn = Infinity, mx = -Infinity;
    for (let i = 0; i < 4; i++) {
      // scaleRangef(thr, 0, 1, mix + delta, mix - delta)
      let m = mix[i]! + delta - thr * (2 * delta);
      m *= norm;
      mix[i] = m;
      mn = Math.min(mn, m);
      mx = Math.max(mx, m);
    }
    thr = clamp(thr, -mn, 1 - mx);

    const idle = this.opt.idleOutput;
    const out = mix.map((m) => {
      const o = clamp(m + thr, 0, 1);
      return idle + (1 - idle) * o;
    });
    return [out[0]!, out[1]!, out[2]!, out[3]!];
  }
}
