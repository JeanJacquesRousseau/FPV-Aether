import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { geometryFromPack, packGeometry } from "../../src/world/chunkGeometryCache";

describe("chunk geometry cache", () => {
  it("round-trips positions, normals, and indices exactly", () => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute([1.25, -2.5, 3.75, 4, 5, 6, 7, 8, 9], 3));
    geometry.setIndex([0, 1, 2]);
    geometry.computeVertexNormals();
    const restored = geometryFromPack(packGeometry(geometry));
    expect(Array.from(restored.getAttribute("position").array as Float32Array)).toEqual(
      Array.from(geometry.getAttribute("position").array as Float32Array),
    );
    expect(Array.from(restored.getAttribute("normal").array as Float32Array)).toEqual(
      Array.from(geometry.getAttribute("normal").array as Float32Array),
    );
    expect(Array.from(restored.index!.array as Uint32Array)).toEqual([0, 1, 2]);
  });
});
