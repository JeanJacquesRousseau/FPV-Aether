import { describe, expect, it } from "vitest";
import { TILES_RENDER_BASIS, nedFrdQuatToRender, nedToRender, renderToNed } from "../../src/physics/frames";
import { quatFromYaw, quatRotate } from "../../src/physics/math";
import { renderQuatToNedFrd } from "../../src/physics/frames";

describe("NED / FRD render conversion", () => {
  it("maps NED position into the glTF frame and back", () => {
    const ned = { x: 4, y: -2, z: -3 };
    expect(nedToRender(ned)).toEqual({ x: -2, y: 3, z: -4 });
    expect(renderToNed(nedToRender(ned))).toEqual(ned);
  });

  it("keeps a north-facing level craft facing render -Z", () => {
    const nedQuat = renderQuatToNedFrd(quatFromYaw(0));
    const renderQuat = nedFrdQuatToRender(nedQuat);
    const forward = quatRotate(renderQuat, { x: 0, y: 0, z: -1 });
    expect(forward.z).toBeLessThan(-0.99);
    expect(Math.abs(forward.x)).toBeLessThan(1e-6);
    expect(Math.abs(forward.y)).toBeLessThan(1e-6);
  });

  it("maps the tiles frame north and east onto +N and +E", () => {
    expect(renderToNed({ x: 0, y: 0, z: 1 }, TILES_RENDER_BASIS)).toEqual({ x: 1, y: 0, z: -0 });
    expect(renderToNed({ x: -1, y: 0, z: 0 }, TILES_RENDER_BASIS)).toEqual({ x: 0, y: 1, z: -0 });
    expect(nedToRender({ x: 2, y: 3, z: -4 }, TILES_RENDER_BASIS)).toEqual({ x: -3, y: 4, z: 2 });
  });
});
