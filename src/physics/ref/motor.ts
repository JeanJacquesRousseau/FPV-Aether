/**
 * Motor + propeller model.
 * - Command u in [0,1] maps linearly to steady rotor speed: omega_ss = u * maxOmega * V / Vref.
 * - First-order lag with separate spin-up / spin-down time constants, exact discretisation.
 * - Thrust T = kT * omega^2 (static). Optional axial-inflow loss.
 * - Reaction torque Q = kQ * omega^2, plus rotor inertia * angular acceleration.
 */
import { clamp } from "./math";

export interface MotorParams {
  kT: number;
  kQ: number;
  maxOmegaRadS: number;
  referenceVoltageV: number;
  tauUpS: number;
  tauDownS: number;
  rotorInertiaKgM2: number;
  axialInflowLossPerMps?: number;
}

export class Motor {
  omega = 0;        // rad/s
  omegaDot = 0;     // rad/s^2 (last step)

  constructor(public p: MotorParams) {}

  reset(): void { this.omega = 0; this.omegaDot = 0; }

  steadyOmega(u: number, voltage: number): number {
    return clamp(u, 0, 1) * this.p.maxOmegaRadS * (voltage / this.p.referenceVoltageV);
  }

  step(u: number, voltage: number, dt: number): void {
    const target = this.steadyOmega(u, voltage);
    const tau = target >= this.omega ? this.p.tauUpS : this.p.tauDownS;
    const prev = this.omega;
    const a = tau > 0 ? 1 - Math.exp(-dt / tau) : 1;
    this.omega = prev + (target - prev) * a;
    this.omegaDot = (this.omega - prev) / dt;
  }

  /** Thrust in N. vAxial = airspeed along the thrust axis (positive = climbing through air), m/s. */
  thrust(vAxial = 0): number {
    let t = this.p.kT * this.omega * this.omega;
    const k = this.p.axialInflowLossPerMps ?? 0;
    if (k > 0 && vAxial > 0) t *= Math.max(0, 1 - k * vAxial);
    return t;
  }

  /** Aerodynamic reaction torque magnitude, N·m. */
  aeroTorque(): number {
    return this.p.kQ * this.omega * this.omega;
  }
}
