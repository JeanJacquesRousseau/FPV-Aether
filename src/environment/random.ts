/** Mulberry32 uint32 PRNG. */
export class SeededRandom {
  private state: number;
  private spare = 0;
  private hasSpare = false;

  constructor(seed: number) { this.state = seed >>> 0; }

  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  gaussian(): number {
    if (this.hasSpare) {
      this.hasSpare = false;
      return this.spare;
    }
    const u = 1 - this.next(); // (0, 1]
    const v = this.next();
    const r = Math.sqrt(-2 * Math.log(u));
    this.spare = r * Math.sin(2 * Math.PI * v);
    this.hasSpare = true;
    return r * Math.cos(2 * Math.PI * v);
  }

  snapshot(): RandomSnapshot {
    return { state: this.state, spare: this.spare, hasSpare: this.hasSpare };
  }

  restore(s: RandomSnapshot): void {
    this.state = s.state;
    this.spare = s.spare;
    this.hasSpare = s.hasSpare;
  }
}

export interface RandomSnapshot { state: number; spare: number; hasSpare: boolean; }
