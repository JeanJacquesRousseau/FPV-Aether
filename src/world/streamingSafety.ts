import type { Vec3 } from "../physics/math";

export type ChunkId = string;

export interface StreamingHold {
  held: boolean;
  message: "Loading map" | null;
  waitingFor: ChunkId[];
}

export interface ClampMotionInput {
  from: Vec3;
  to: Vec3;
  velocity: Vec3;
  radiusM: number;
}

export interface ClampMotionResult {
  position: Vec3;
  velocity: Vec3;
  clamped: boolean;
  hold: StreamingHold;
}

export interface StreamingSafety {
  isCollisionReady(position: Vec3, radiusM?: number): boolean;
  clampToLoadedChunks(input: ClampMotionInput): ClampMotionResult;
  getStreamingHold(): StreamingHold;
}

export const CHUNK_SIZE_M = 512;

export function chunkIdFor(north: number, east: number, chunkSizeM = CHUNK_SIZE_M): ChunkId {
  return `${Math.floor(north / chunkSizeM)}_${Math.floor(east / chunkSizeM)}`;
}

export function chunkBounds(id: ChunkId, chunkSizeM = CHUNK_SIZE_M): [number, number, number, number] {
  const [ns, es] = id.split("_").map(Number);
  const n = ns ?? 0;
  const e = es ?? 0;
  return [n * chunkSizeM, e * chunkSizeM, (n + 1) * chunkSizeM, (e + 1) * chunkSizeM];
}

/** Chunks touched by a sphere of radiusM around a NED position. */
export function chunksTouching(position: Vec3, radiusM: number, chunkSizeM = CHUNK_SIZE_M): ChunkId[] {
  const ids = new Set<ChunkId>();
  const minN = position.x - radiusM;
  const maxN = position.x + radiusM;
  const minE = position.y - radiusM;
  const maxE = position.y + radiusM;
  const n0 = Math.floor(minN / chunkSizeM);
  const n1 = Math.floor(maxN / chunkSizeM);
  const e0 = Math.floor(minE / chunkSizeM);
  const e1 = Math.floor(maxE / chunkSizeM);
  for (let n = n0; n <= n1; n++) {
    for (let e = e0; e <= e1; e++) {
      ids.add(`${n}_${e}`);
    }
  }
  return [...ids];
}

export class ChunkCollisionGate implements StreamingSafety {
  private hold: StreamingHold = { held: false, message: null, waitingFor: [] };

  constructor(
    private readonly isLoaded: (chunkId: ChunkId) => boolean,
    private readonly chunkSizeM = CHUNK_SIZE_M,
    private readonly onMissing?: (chunkIds: ChunkId[]) => void,
  ) {}

  isCollisionReady(position: Vec3, radiusM = 0): boolean {
    return chunksTouching(position, radiusM, this.chunkSizeM).every((id) => this.isLoaded(id));
  }

  getStreamingHold(): StreamingHold {
    return { ...this.hold, waitingFor: [...this.hold.waitingFor] };
  }

  clampToLoadedChunks(input: ClampMotionInput): ClampMotionResult {
    const radius = input.radiusM;
    if (this.isCollisionReady(input.to, radius) && this.pathReady(input.from, input.to, radius)) {
      this.hold = { held: false, message: null, waitingFor: [] };
      return {
        position: { ...input.to },
        velocity: { ...input.velocity },
        clamped: false,
        hold: this.getStreamingHold(),
      };
    }

    const missing = this.missingAlong(input.from, input.to, radius);
    this.onMissing?.(missing);

    if (!this.isCollisionReady(input.from, radius)) {
      this.hold = { held: true, message: "Loading map", waitingFor: missing };
      return {
        position: { ...input.from },
        velocity: { x: 0, y: 0, z: 0 },
        clamped: true,
        hold: this.getStreamingHold(),
      };
    }

    const safe = this.lastSafePoint(input.from, input.to, radius);
    const velocity = this.removeVelocityToward(safe, input.to, input.velocity);
    this.hold = { held: true, message: "Loading map", waitingFor: missing };
    return {
      position: safe,
      velocity,
      clamped: true,
      hold: this.getStreamingHold(),
    };
  }

  private pathReady(from: Vec3, to: Vec3, radius: number): boolean {
    const steps = 8;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const p = {
        x: from.x + (to.x - from.x) * t,
        y: from.y + (to.y - from.y) * t,
        z: from.z + (to.z - from.z) * t,
      };
      if (!this.isCollisionReady(p, radius)) return false;
    }
    return true;
  }

  private missingAlong(from: Vec3, to: Vec3, radius: number): ChunkId[] {
    const missing = new Set<ChunkId>();
    for (const point of [from, to]) {
      for (const id of chunksTouching(point, radius, this.chunkSizeM)) {
        if (!this.isLoaded(id)) missing.add(id);
      }
    }
    const steps = 8;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const p = {
        x: from.x + (to.x - from.x) * t,
        y: from.y + (to.y - from.y) * t,
        z: from.z + (to.z - from.z) * t,
      };
      for (const id of chunksTouching(p, radius, this.chunkSizeM)) {
        if (!this.isLoaded(id)) missing.add(id);
      }
    }
    return [...missing];
  }

  private lastSafePoint(from: Vec3, to: Vec3, radius: number): Vec3 {
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 16; i++) {
      const mid = (lo + hi) / 2;
      const p = {
        x: from.x + (to.x - from.x) * mid,
        y: from.y + (to.y - from.y) * mid,
        z: from.z + (to.z - from.z) * mid,
      };
      if (this.isCollisionReady(p, radius)) lo = mid;
      else hi = mid;
    }
    return {
      x: from.x + (to.x - from.x) * lo,
      y: from.y + (to.y - from.y) * lo,
      z: from.z + (to.z - from.z) * lo,
    };
  }

  private removeVelocityToward(safe: Vec3, attempted: Vec3, velocity: Vec3): Vec3 {
    const dx = attempted.x - safe.x;
    const dy = attempted.y - safe.y;
    const dz = attempted.z - safe.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-9) return { ...velocity };
    const nx = dx / len;
    const ny = dy / len;
    const nz = dz / len;
    const toward = velocity.x * nx + velocity.y * ny + velocity.z * nz;
    if (toward <= 0) return { ...velocity };
    return {
      x: velocity.x - nx * toward,
      y: velocity.y - ny * toward,
      z: velocity.z - nz * toward,
    };
  }
}

export function alwaysReadySafety(): StreamingSafety {
  return {
    isCollisionReady: () => true,
    getStreamingHold: () => ({ held: false, message: null, waitingFor: [] }),
    clampToLoadedChunks: (input) => ({
      position: { ...input.to },
      velocity: { ...input.velocity },
      clamped: false,
      hold: { held: false, message: null, waitingFor: [] },
    }),
  };
}
