import { describe, expect, it } from "vitest";
import { Object3D, Vector3 } from "three";
import { geoToNed } from "../../src/coords/geo";
import { applyNedPose, nedToRender, renderToNed } from "../../src/coords/nedRender";
import { forwardFromYaw, quatFromYaw, quatRotate } from "../../src/physics/math";

describe("NED and renderer frames", () => {
  it("maps NED axes to Three.js Y-up", () => {
    expect(nedToRender({ x: 1, y: 0, z: 0 }).toArray()).toEqual([0, -0, -1]);
    expect(nedToRender({ x: 0, y: 1, z: 0 }).x).toBeCloseTo(1);
    expect(nedToRender({ x: 0, y: 0, z: 1 }).y).toBeCloseTo(-1);
    expect(renderToNed(new Vector3(4, 5, 6))).toEqual({ x: -6, y: 4, z: -5 });
  });

  it("places the origin at zero and a point 10 m above at Z = -10", () => {
    const origin = { lat: 45.557798, lon: -73.551646, elevationM: 29.6 };
    const localOrigin = geoToNed(origin, origin, 29.6);
    expect(localOrigin.x).toBeCloseTo(0, 6);
    expect(localOrigin.y).toBeCloseTo(0, 6);
    expect(localOrigin.z).toBeCloseTo(0, 6);
    const above = geoToNed(origin, origin, 39.6);
    expect(above.x).toBeCloseTo(0, 6);
    expect(above.y).toBeCloseTo(0, 6);
    expect(above.z).toBeCloseTo(-10, 5);
    const north = geoToNed(origin, { lat: origin.lat + 0.001, lon: origin.lon }, 29.6);
    const east = geoToNed(origin, { lat: origin.lat, lon: origin.lon + 0.001 }, 29.6);
    expect(north.x).toBeGreaterThan(0);
    expect(east.y).toBeGreaterThan(0);
  });

  it("uses heading yaw so 0 faces north and 90 faces east", () => {
    expect(forwardFromYaw(0)).toEqual({ x: 1, y: 0, z: 0 });
    const east = forwardFromYaw(Math.PI / 2);
    expect(east.x).toBeCloseTo(0, 6);
    expect(east.y).toBeCloseTo(1, 6);
    const nose = quatRotate(quatFromYaw(0), { x: 1, y: 0, z: 0 });
    expect(nose.x).toBeCloseTo(1, 6);
  });

  it("converts a north-facing FRD pose into a Three.js nose along -Z", () => {
    const object = new Object3D();
    applyNedPose(object, {
      position: { x: 10, y: 4, z: -3 },
      orientation: quatFromYaw(0),
    });
    expect(object.position.toArray()).toEqual([4, 3, -10]);
    const nose = new Vector3(0, 0, -1).applyQuaternion(object.quaternion);
    expect(nose.x).toBeCloseTo(0, 5);
    expect(nose.y).toBeCloseTo(0, 5);
    expect(nose.z).toBeCloseTo(-1, 5);
  });
});
