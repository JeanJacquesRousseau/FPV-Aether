import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { buildBuildingsMesh, buildTerrainChunk, faceNormalNed } from "../../src/world/meshBuild";
import type { TerrainGrid } from "../../src/world/terrainGrid";

function flatGrid(): TerrainGrid {
  const cols = 8;
  const rows = 8;
  return {
    cols,
    rows,
    minNorth: 0,
    minEast: 0,
    cellM: 20,
    originElev: 10,
    heights: new Float32Array(cols * rows).fill(10),
  };
}

function eachFace(mesh: THREE.Mesh, visit: (normal: { x: number; y: number; z: number }, centroid: { x: number; y: number; z: number }) => void): void {
  const positions = mesh.geometry.getAttribute("position");
  const index = mesh.geometry.getIndex();
  if (!index) throw new Error("missing index");
  for (let i = 0; i < index.count; i += 3) {
    const ia = index.getX(i);
    const ib = index.getX(i + 1);
    const ic = index.getX(i + 2);
    const normal = faceNormalNed(positions, ia, ib, ic);
    visit(normal, {
      x: (positions.getX(ia) + positions.getX(ib) + positions.getX(ic)) / 3,
      y: (positions.getY(ia) + positions.getY(ib) + positions.getY(ic)) / 3,
      z: (positions.getZ(ia) + positions.getZ(ib) + positions.getZ(ic)) / 3,
    });
  }
}

describe("open-data mesh winding", () => {
  it("points every terrain face normal up", () => {
    const mesh = buildTerrainChunk(flatGrid(), 0, 0, 80);
    let faces = 0;
    eachFace(mesh, (normal) => {
      faces += 1;
      expect(normal.z).toBeLessThan(0);
    });
    expect(faces).toBeGreaterThan(0);
  });

  it("points building roof normals up and wall normals outward for either ring winding", () => {
    const ccw: Array<[number, number]> = [
      [0, 0],
      [0, 10],
      [10, 10],
      [10, 0],
    ];
    const cw = [...ccw].reverse();
    for (const ring of [ccw, cw]) {
      const mesh = buildBuildingsMesh([{ id: "way/1", heightM: 8, ring }], flatGrid());
      let roofs = 0;
      let walls = 0;
      eachFace(mesh, (normal, centroid) => {
        const horizontal = Math.hypot(normal.x, normal.y);
        if (Math.abs(normal.z) > horizontal) {
          roofs += 1;
          expect(normal.z).toBeLessThan(0);
        } else {
          walls += 1;
          const outward = (centroid.x - 5) * normal.x + (centroid.y - 5) * normal.y;
          expect(outward).toBeGreaterThan(0);
        }
      });
      expect(roofs).toBeGreaterThan(0);
      expect(walls).toBeGreaterThan(0);
    }
  });
});
