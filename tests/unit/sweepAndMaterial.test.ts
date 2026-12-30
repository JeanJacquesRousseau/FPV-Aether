import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { materialFromOsmTags } from "../../src/world/surfaceMaterial";
import { sweepNedLocal } from "../../src/world/sweepCollision";
import { buildBvh, installBvh } from "../../src/world/bvh";

describe("collision materials", () => {
  it("maps OSM tags onto grass, asphalt, concrete, wood, snow, and water", () => {
    expect(materialFromOsmTags({ highway: "residential" })).toBe("asphalt");
    expect(materialFromOsmTags({ highway: "footway", surface: "concrete" })).toBe("concrete");
    expect(materialFromOsmTags({ highway: "boardwalk" })).toBe("wood");
    expect(materialFromOsmTags({ building: "yes" })).toBe("concrete");
    expect(materialFromOsmTags({ building: "cabin" })).toBe("wood");
    expect(materialFromOsmTags({ landuse: "grass" })).toBe("grass");
    expect(materialFromOsmTags({ natural: "snow" })).toBe("snow");
    expect(materialFromOsmTags({ natural: "water" })).toBe("water");
    expect(materialFromOsmTags(undefined, "landmark")).toBe("concrete");
  });
});

describe("sweepCollision", () => {
  it("hits a wall during a sphere sweep and reports toi, normal, and material", () => {
    installBvh();
    const geometry = new THREE.BoxGeometry(2, 8, 8);
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
    mesh.position.set(10, 0, 0);
    mesh.userData.surface = "building";
    mesh.userData.material = "concrete";
    mesh.updateMatrixWorld(true);
    geometry.applyMatrix4(mesh.matrixWorld);
    mesh.position.set(0, 0, 0);
    mesh.updateMatrixWorld(true);
    const root = new THREE.Group();
    root.add(mesh);
    buildBvh(root);

    const hit = sweepNedLocal(root, { x: 0, y: 0, z: 0 }, { x: 20, y: 0, z: 0 }, 0.4);
    expect(hit.hit).toBe(true);
    expect(hit.toi).toBeGreaterThan(0);
    expect(hit.toi).toBeLessThan(1);
    expect(hit.material).toBe("concrete");
    expect(hit.startedInside).toBe(false);
    expect(hit.normal.x).toBeLessThan(0);

    const miss = sweepNedLocal(root, { x: 0, y: 20, z: 0 }, { x: 4, y: 20, z: 0 }, 0.4);
    expect(miss.hit).toBe(false);
    expect(miss.toi).toBe(1);
  }, 15_000);
});
