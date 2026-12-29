import { solarPosition, type SolarPosition } from "../../environment/solar";
import type { EnvironmentLocation, ReadonlyVec3, Vec3 } from "../../environment/types";

/** Renderer boundary only. Three.js (x, y, z) = (East, -Down, -North). */
export function nedToRender(v: ReadonlyVec3, out: Vec3 = { x: 0, y: 0, z: 0 }): Vec3 {
  const n = v.x, e = v.y, d = v.z;
  out.x = e; out.y = -d; out.z = -n;
  return out;
}

/** Renderer camera position or direction back to simulation NED. */
export function renderToNed(v: ReadonlyVec3, out: Vec3 = { x: 0, y: 0, z: 0 }): Vec3 {
  const x = v.x, y = v.y, z = v.z;
  out.x = -z; out.y = x; out.z = -y;
  return out;
}

/** Sun direction for THREE.DirectionalLight.position, relative to the light target. */
export function solarPositionForRender(location: EnvironmentLocation, utcMs: number): { solar: SolarPosition; direction: Vec3 } {
  const solar = solarPosition(location, utcMs);
  return { solar, direction: nedToRender(solar.directionNed) };
}
