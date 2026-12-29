import { describe, expect, it } from "vitest";
import { nedBodyToRender, nedToRenderVec, renderToNedVec, spawnOrientationNed } from "../../src/physics/frames";
import { qrotate } from "../../src/physics/ref/math";

describe("NED / render frames", () => {
  it("maps north to render -Z and altitude to render +Y", () => {
    expect(nedToRenderVec({ x: 10, y: 0, z: 0 })).toEqual({ x: 0, y: -0, z: -10 });
    expect(nedToRenderVec({ x: 0, y: 4, z: -50 })).toEqual({ x: 4, y: 50, z: -0 });
    const back = renderToNedVec({ x: 4, y: 50, z: -10 });
    expect(back.x).toBeCloseTo(10);
    expect(back.y).toBeCloseTo(4);
    expect(back.z).toBeCloseTo(-50);
  });

  it("keeps spawn yaw 0 facing render -Z", () => {
    const q = spawnOrientationNed(0);
    const forwardNed = qrotate(q, { x: 1, y: 0, z: 0 });
    const forwardRender = nedToRenderVec(forwardNed);
    expect(forwardRender.z).toBeCloseTo(-1);
    expect(forwardRender.x).toBeCloseTo(0);
    const rendered = nedBodyToRender(q);
    expect(rendered.w).toBeCloseTo(1, 5);
  });
});
