import { readFileSync } from "node:fs";
import { it, expect } from "vitest";
import { buildBuildingsMesh, faceNormalNed } from "../../src/world/meshBuild";

it("leaves no down-facing roof triangles on the two residual Montréal buildings", () => {
  const buildings = JSON.parse(readFileSync("public/maps/montreal/buildings.json", "utf8")).buildings;
  const grid = {
    cols: 2,
    rows: 2,
    minNorth: -20000,
    minEast: -20000,
    cellM: 40000,
    originElev: 0,
    heights: new Float32Array(4),
  };
  for (const id of ["way/227612462", "way/992327637"]) {
    const building = buildings.find((item: { id: string }) => item.id === id);
    const mesh = buildBuildingsMesh([building], grid);
    const positions = mesh.geometry.getAttribute("position");
    const index = mesh.geometry.getIndex()!;
    let roofs = 0;
    for (let i = 0; i < index.count; i += 3) {
      const normal = faceNormalNed(positions, index.getX(i), index.getX(i + 1), index.getX(i + 2));
      if (Math.abs(normal.z) <= Math.hypot(normal.x, normal.y)) continue;
      roofs += 1;
      expect(normal.z).toBeLessThan(0);
    }
    expect(roofs).toBeGreaterThan(0);
  }
});
