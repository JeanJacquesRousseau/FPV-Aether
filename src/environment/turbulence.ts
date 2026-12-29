import { SeededRandom, type RandomSnapshot } from "./random";
import { clamp, lerp } from "./types";

const FT = 0.3048;
const C1 = Math.sqrt(3);
const C2 = 1 - Math.sqrt(3);
// Stationary covariance of the normalized two-state filter is [[1,.5],[.5,.5]].
const LATERAL_VARIANCE = C1 * C1 + 2 * C1 * C2 * 0.5 + C2 * C2 * 0.5;
const LATERAL_NORM = 1 / Math.sqrt(LATERAL_VARIANCE);

export interface DrydenParameters {
  /** MIL-F-8785C spectral length scales, metres. */
  lu: number; lv: number; lw: number;
  /** Standard deviations, m/s. */
  sigmaU: number; sigmaV: number; sigmaW: number;
}

export function createDrydenParameters(): DrydenParameters {
  return { lu: 1, lv: 1, lw: 1, sigmaU: 0, sigmaV: 0, sigmaW: 0 };
}

export function drydenParameters(
  hAglM: number, wind20ftMps: number, multiplier: number,
  convectiveSigmaMps: number, lengthScale: number, out: DrydenParameters,
): DrydenParameters {
  const h = clamp(hAglM, 10 * FT, 1000 * FT);
  const b = 0.177 + 0.000823 * (h / FT);
  const lowLu = h / Math.pow(b, 1.2);
  const sw = 0.1 * Math.max(0, wind20ftMps);
  const su = sw / Math.pow(b, 0.4);
  const blend = clamp((hAglM - 1000 * FT) / (1000 * FT), 0, 1);
  out.lu = lerp(lowLu, 1750 * FT, blend) * lengthScale;
  out.lv = out.lu;
  out.lw = lerp(h, 1750 * FT, blend) * lengthScale;
  const mu = lerp(su, sw, blend) * multiplier;
  const mw = sw * multiplier;
  out.sigmaU = Math.hypot(mu, convectiveSigmaMps);
  out.sigmaV = out.sigmaU;
  out.sigmaW = Math.hypot(mw, convectiveSigmaMps);
  return out;
}

export interface DrydenSnapshot {
  random: RandomSnapshot;
  states: [number, number, number, number, number];
}

/**
 * Normalized Dryden filters, exactly discretized for constant coefficients over one step.
 * u: 1 / (1 + s/a)
 * v,w: (1 + sqrt(3) s/a) / (1 + s/a)^2, normalized to the specified variance.
 */
export class DrydenTurbulence {
  u = 0; v = 0; w = 0;
  private x0 = 0;
  private x1 = 0;
  private x2 = 0;
  private x3 = 0;
  private x4 = 0;
  private rng: SeededRandom;

  constructor(seed: number) {
    this.rng = new SeededRandom(seed);
    this.reset(seed);
  }

  reset(seed: number): void {
    this.rng = new SeededRandom(seed);
    this.x0 = this.rng.gaussian();
    this.x1 = this.rng.gaussian();
    this.x2 = 0.5 * this.x1 + 0.5 * this.rng.gaussian();
    this.x3 = this.rng.gaussian();
    this.x4 = 0.5 * this.x3 + 0.5 * this.rng.gaussian();
    this.u = this.v = this.w = 0;
  }

  /** advance=false only rescales current normalized states to the queried parameters. */
  evaluate(p: Readonly<DrydenParameters>, advectionMps: number, dt: number, advance = true): void {
    if (advance && dt > 0) {
      const speed = Math.max(0.5, advectionMps);
      const e = Math.exp(-speed / p.lu * dt);
      this.x0 = e * this.x0 + Math.sqrt(Math.max(0, 1 - e * e)) * this.rng.gaussian();

      const bv = speed / p.lv * dt;
      const ev = Math.exp(-bv);
      this.coefficients(bv, ev);
      const n1 = this.rng.gaussian();
      const n2 = this.rng.gaussian();
      const a1 = ev * this.x1;
      const a2 = bv * ev * this.x1 + ev * this.x2;
      this.x1 = a1 + this.l11 * n1;
      this.x2 = a2 + this.l21 * n1 + this.l22 * n2;

      const bw = speed / p.lw * dt;
      const ew = Math.exp(-bw);
      this.coefficients(bw, ew);
      const n3 = this.rng.gaussian();
      const n4 = this.rng.gaussian();
      const b1 = ew * this.x3;
      const b2 = bw * ew * this.x3 + ew * this.x4;
      this.x3 = b1 + this.l11 * n3;
      this.x4 = b2 + this.l21 * n3 + this.l22 * n4;
    }
    this.u = p.sigmaU * this.x0;
    this.v = p.sigmaV * LATERAL_NORM * (C1 * this.x1 + C2 * this.x2);
    this.w = p.sigmaW * LATERAL_NORM * (C1 * this.x3 + C2 * this.x4);
  }

  private l11 = 0;
  private l21 = 0;
  private l22 = 0;

  /** Cholesky factor of Q = P - F P F^T, F = exp(-b) [[1,0],[b,1]]. */
  private coefficients(b: number, e: number): void {
    let q11: number, q12: number, q22: number;
    if (b < 0.02) {
      // Power series avoids cancellation when dt is much shorter than the turbulence time scale.
      q11 = b * (2 + b * (-2 + b * (4/3 + b * (-2/3 + b * (4/15 + b * (-4/45 + b * (8/315 - b * 2/315)))))));
      q12 = b*b * (1 + b * (-4/3 + b * (1 + b * (-8/15 + b * (2/9 + b * (-8/105 + b / 45))))));
      q22 = b*b*b * (2/3 + b * (-1 + b * (4/5 + b * (-4/9 + b * (4/21 - b / 15)))));
    } else {
      const e2 = e * e;
      q11 = 1 - e2;
      q12 = 0.5 - e2 * (b + 0.5);
      q22 = 0.5 - e2 * (b * b + b + 0.5);
    }
    this.l11 = Math.sqrt(Math.max(0, q11));
    this.l21 = this.l11 > 0 ? q12 / this.l11 : 0;
    this.l22 = Math.sqrt(Math.max(0, q22 - this.l21 * this.l21));
  }

  snapshot(): DrydenSnapshot {
    return { random: this.rng.snapshot(), states: [this.x0, this.x1, this.x2, this.x3, this.x4] };
  }

  restore(s: DrydenSnapshot): void {
    this.rng.restore(s.random);
    [this.x0, this.x1, this.x2, this.x3, this.x4] = s.states;
  }
}
