/**
 * Battery model: OCV(SoC) lookup (per cell, linear interpolation) minus I*R sag.
 * Current from electrical power: P = sum(Q_i * omega_i)/eta + P_aux, I = P / V (solved iteratively).
 * Coulomb counting for SoC.
 */
export interface BatteryParams {
  cells: number;
  capacityMah: number;
  internalResistanceOhm: number;
  ocvCurvePerCell: { soc: number; volts: number }[];
  auxiliaryPowerW: number;
  usableFraction: number;
}

export class Battery {
  private _soc = 1;
  get soc(): number { return this._soc; }
  /** Setting SoC also resets the coulomb counter so the value is not overwritten on the next step. */
  set soc(v: number) {
    this._soc = v;
    this.consumedMah = (1 - v) * this.p.capacityMah;
  }
  voltage: number;
  current = 0;
  consumedMah = 0;
  infinite = false;
  /** Cold-weather multipliers (environment contract). 1 = 20 °C. */
  resistanceMultiplier = 1;
  capacityMultiplier = 1;

  constructor(public p: BatteryParams) {
    this.voltage = this.ocv();
  }

  reset(): void {
    this.consumedMah = 0;
    this._soc = 1;
    this.consumedMah = 0;
    this.current = 0;
    this.resistanceMultiplier = 1;
    this.capacityMultiplier = 1;
    this.voltage = this.ocv();
  }

  ocvPerCell(soc = this.soc): number {
    const c = this.p.ocvCurvePerCell;
    if (soc <= c[0]!.soc) return c[0]!.volts;
    for (let i = 1; i < c.length; i++) {
      if (soc <= c[i]!.soc) {
        const a = c[i - 1]!, b = c[i]!;
        const t = (soc - a.soc) / (b.soc - a.soc);
        return a.volts + t * (b.volts - a.volts);
      }
    }
    return c[c.length - 1]!.volts;
  }

  ocv(): number { return this.ocvPerCell() * this.p.cells; }

  get depleted(): boolean {
    // consumed >= capacity x usableFraction x capacityMultiplier
    return !this.infinite && this.consumedMah >= this.p.capacityMah * this.p.usableFraction * this.capacityMultiplier;
  }

  /** Effective internal resistance including the cold multiplier. */
  get effectiveResistanceOhm(): number {
    return this.p.internalResistanceOhm * this.resistanceMultiplier;
  }

  /** Update terminal voltage and SoC for a given mechanical shaft power (W). */
  step(shaftPowerW: number, efficiency: number, dt: number): void {
    const pElec = shaftPowerW / efficiency + this.p.auxiliaryPowerW;
    const ocv = this.ocv();
    // P = V*I, V = ocv - I*R  =>  R I^2 - ocv I + P = 0
    const R = this.effectiveResistanceOhm;
    let I: number;
    const disc = ocv * ocv - 4 * R * pElec;
    if (disc <= 0) I = ocv / (2 * R); // power demand exceeds max deliverable power
    else I = (ocv - Math.sqrt(disc)) / (2 * R);
    this.current = I;
    this.voltage = Math.max(0, ocv - I * R);
    if (!this.infinite) {
      const dMah = (I * dt) / 3.6;
      this.consumedMah += dMah;
      this._soc = Math.max(0, 1 - this.consumedMah / this.p.capacityMah);
    }
  }
}
