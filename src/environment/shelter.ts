import { clamp, smoothstep, type BuildingProxy, type EnvironmentWorld, type ShelterSample } from "./types";

const DEG = Math.PI / 180;

/** Allocation-free analytic shelter approximation in local NED horizontal coordinates (north, east). */
export class ShelterModel {
  readonly result: ShelterSample = { horizontalFactor: 1, upwardMps: 0, turbulenceMultiplier: 1 };
  private north = 0;
  private east = 0;
  private alt = 0;
  private dn = 0;
  private de = 0;
  private speed = 0;
  private deficit = 0;
  private speedup = 0;
  private wake = 0;
  private vertical = 0;

  constructor(public world: EnvironmentWorld) {}

  private readonly visit = (b: BuildingProxy): void => {
    const H = b.topElevationM - b.baseElevationM;
    if (!(H > 0)) return;
    const n = this.north - b.centerNorth;
    const e = this.east - b.centerEast;
    const dn = this.dn, de = this.de;
    const rn = -de, re = dn; // right of wind direction
    const cb = Math.cos(b.headingDeg * DEG), sb = Math.sin(b.headingDeg * DEG);
    // Building axes: length=(cb,sb), width=(-sb,cb).
    const depth = Math.abs(cb * dn + sb * de) * b.halfLengthM
      + Math.abs(-sb * dn + cb * de) * b.halfWidthM;
    const width = Math.abs(cb * rn + sb * re) * b.halfLengthM
      + Math.abs(-sb * rn + cb * re) * b.halfWidthM;

    const along = n * dn + e * de;
    const cross = Math.abs(n * rn + e * re);
    const z = this.alt - b.baseElevationM;
    if (z < -2) return;
    const verticalMask = 1 - smoothstep(0.8 * H, 1.3 * H, z);
    const wakeLength = Math.min(6 * H, 300);
    const x = along - depth;

    if (x >= 0 && x < wakeLength) {
      const spread = width + 0.15 * x;
      const lateral = 1 - smoothstep(0.75 * spread, 1.15 * spread + 0.5, cross);
      const end = 1 - smoothstep(0.6 * wakeLength, wakeLength, x);
      const influence = Math.exp(-x / Math.min(2.5 * H, 125)) * lateral * end * verticalMask;
      this.deficit = 1 - (1 - this.deficit) * (1 - 0.7 * influence);
      this.wake = Math.max(this.wake, influence);
      this.vertical -= this.speed * 0.12 * influence * smoothstep(0, Math.max(1, 0.3 * H), z);
    } else if (along <= -depth) {
      const front = -depth - along;
      if (front < 1.5 * H) {
        const lateral = 1 - smoothstep(0.8 * width, 1.2 * width + 0.5, cross);
        const influence = (1 - smoothstep(0, 1.5 * H, front)) * lateral;
        this.deficit = 1 - (1 - this.deficit) * (1 - 0.35 * influence * verticalMask);
        this.vertical += this.speed * 0.20 * influence
          * smoothstep(0, Math.max(1, 0.5 * H), z) * (1 - smoothstep(H, 1.5 * H, z));
      }
    }

    // Accelerated flow around the sides and just above the roof.
    const axial = 1 - smoothstep(depth, depth + 0.5 * H, Math.abs(along));
    const side = smoothstep(0.8 * width, width + 0.1 * H, cross)
      * (1 - smoothstep(width + 0.1 * H, width + 0.6 * H + 0.5, cross));
    const roof = smoothstep(H, 1.15 * H, z) * (1 - smoothstep(1.15 * H, 1.6 * H, z))
      * (1 - smoothstep(0.8 * width, 1.2 * width + 0.5, cross));
    this.speedup = Math.max(this.speedup, 0.15 * axial * Math.max(side * verticalMask, roof));
    this.wake = Math.max(this.wake, 0.5 * axial * Math.max(side * verticalMask, roof));
  };

  sample(north: number, east: number, altitudeMsl: number, dirNorth: number, dirEast: number, speedMps: number, enabled = true): ShelterSample {
    const r = this.result;
    r.horizontalFactor = 1;
    r.upwardMps = 0;
    r.turbulenceMultiplier = 1;
    if (!enabled || speedMps <= 0) return r;

    const w = this.world;
    this.north = north; this.east = east; this.alt = altitudeMsl;
    this.dn = dirNorth; this.de = dirEast; this.speed = speedMps;
    this.deficit = 0; this.speedup = 0; this.wake = 0; this.vertical = 0;
    w.forEachNearbyBuilding?.(north, east, this.visit);

    let slope = 0;
    let lee = 0;
    if (w.getTerrainElevationM) {
      const terrain = w.getTerrainElevationM(north, east);
      const wx = dirNorth;
      const wz = dirEast;
      if (Number.isFinite(terrain)) {
        const h = Math.max(0, altitudeMsl - terrain);
        // Terrain slope along the wind, central difference over +/- 10 m.
        const ahead = w.getTerrainElevationM(north + 10 * wx, east + 10 * wz);
        const behind = w.getTerrainElevationM(north - 10 * wx, east - 10 * wz);
        const upwind = w.getTerrainElevationM(north - 40 * wx, east - 40 * wz);
        if (Number.isFinite(ahead) && Number.isFinite(behind) && Number.isFinite(upwind)) {
          slope = clamp((ahead - behind) / 20, -1, 1);
          const leeDrop = Math.max(0, upwind - terrain);
          lee = smoothstep(2, 20, leeDrop) * clamp(-slope / 0.2, 0, 1) * Math.exp(-h / Math.max(10, leeDrop));
          r.upwardMps = slope * Math.exp(-h / 80);
        }
      }
    }

    const horizontal = clamp(1 - this.deficit + this.speedup * (1 - this.deficit), 0.2, 1.15) * (1 - 0.4 * lee);
    r.horizontalFactor = horizontal;
    r.upwardMps = clamp(
      this.vertical + speedMps * horizontal * r.upwardMps,
      -0.5 * speedMps, 0.5 * speedMps,
    );
    r.turbulenceMultiplier = 1 + 0.8 * Math.max(this.wake, lee);
    return r;
  }
}
