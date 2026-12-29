import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { buildBuildingsMesh, faceNormalNed, type BuildingFootprint } from "../../src/world/meshBuild";
import { pointInRing } from "../../src/world/waterMask";
import type { TerrainGrid } from "../../src/world/terrainGrid";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const WORLDS = ["cabarete", "puerto-plata", "montreal", "mtl-olympic-stadium"] as const;

function flatGrid(): TerrainGrid {
  return {
    cols: 4,
    rows: 4,
    minNorth: -20,
    minEast: -20,
    cellM: 40,
    originElev: 10,
    heights: new Float32Array(16).fill(10),
  };
}

function roofFaces(mesh: THREE.Mesh): Array<{
  normal: { x: number; y: number; z: number };
  centroid: { north: number; east: number; down: number };
}> {
  const positions = mesh.geometry.getAttribute("position");
  const index = mesh.geometry.getIndex();
  if (!index) throw new Error("missing index");
  const faces = [];
  for (let i = 0; i < index.count; i += 3) {
    const ia = index.getX(i);
    const ib = index.getX(i + 1);
    const ic = index.getX(i + 2);
    const normal = faceNormalNed(positions, ia, ib, ic);
    const horizontal = Math.hypot(normal.x, normal.y);
    if (Math.hypot(normal.x, normal.y, normal.z) < 1e-2) continue;
    if (Math.abs(normal.z) <= horizontal) continue;
    faces.push({
      normal,
      centroid: {
        north: (positions.getX(ia) + positions.getX(ib) + positions.getX(ic)) / 3,
        east: (positions.getY(ia) + positions.getY(ib) + positions.getY(ic)) / 3,
        down: (positions.getZ(ia) + positions.getZ(ib) + positions.getZ(ic)) / 3,
      },
    });
  }
  return faces;
}

function loadBuildings(locationId: string): BuildingFootprint[] {
  const json = JSON.parse(readFileSync(join(root, "public/maps", locationId, "buildings.json"), "utf8")) as {
    buildings: BuildingFootprint[];
  };
  return json.buildings;
}

describe("building roof triangulation", () => {
  it("keeps a concave L roof inside the footprint and facing up", () => {
    const ring: Array<[number, number]> = [
      [0, 0],
      [0, 10],
      [4, 10],
      [4, 4],
      [10, 4],
      [10, 0],
    ];
    const mesh = buildBuildingsMesh([{ id: "way/L", heightM: 8, ring }], flatGrid());
    const roofs = roofFaces(mesh);
    expect(roofs.length).toBeGreaterThan(0);
    for (const face of roofs) {
      expect(face.normal.z).toBeLessThan(0);
      expect(pointInRing(face.centroid.north, face.centroid.east, ring)).toBe(true);
    }
  });

  it("triangulates a roof with an inner hole without covering the hole", () => {
    const ring: Array<[number, number]> = [
      [0, 0],
      [0, 12],
      [12, 12],
      [12, 0],
    ];
    const hole: Array<[number, number]> = [
      [4, 4],
      [4, 8],
      [8, 8],
      [8, 4],
    ];
    const mesh = buildBuildingsMesh([{ id: "way/court", heightM: 6, ring, holes: [hole] }], flatGrid());
    const roofs = roofFaces(mesh);
    expect(roofs.length).toBeGreaterThan(0);
    for (const face of roofs) {
      expect(face.normal.z).toBeLessThan(0);
      expect(pointInRing(face.centroid.north, face.centroid.east, ring)).toBe(true);
      expect(pointInRing(face.centroid.north, face.centroid.east, hole)).toBe(false);
    }
  });

  for (const locationId of WORLDS) {
    it(`keeps every ${locationId} roof triangle inside its footprint and facing up`, () => {
      const buildings = loadBuildings(locationId);
      const grid: TerrainGrid = {
        cols: 2,
        rows: 2,
        minNorth: -20000,
        minEast: -20000,
        cellM: 40000,
        originElev: 0,
        heights: new Float32Array(4).fill(0),
      };
      let roofs = 0;
      let downFacing = 0;
      let outside = 0;
      for (const building of buildings) {
        const mesh = buildBuildingsMesh([building], grid);
        for (const face of roofFaces(mesh)) {
          roofs += 1;
          if (face.normal.z >= 0) downFacing += 1;
          if (!pointInRing(face.centroid.north, face.centroid.east, building.ring)) outside += 1;
        }
        mesh.geometry.dispose();
      }
      expect(roofs).toBeGreaterThan(0);
      expect(downFacing).toBe(0);
      expect(outside).toBe(0);
    });
  }
});
