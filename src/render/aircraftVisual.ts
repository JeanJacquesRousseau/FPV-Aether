import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import type { AircraftDefinition } from "../data/aircraftCatalog";

export interface AircraftVisual {
  root: THREE.Group;
  source: "gltf" | "primitive";
}

/**
 * Load an optional glTF airframe. Missing or failed assets fall back to a
 * primitive quad sized from the catalog frame.
 *
 * Expected glTF frame, if a later owner supplies one:
 * meters, +Y up, nose along -Z, origin at the center of mass.
 */
export async function loadAircraftVisual(aircraft: AircraftDefinition): Promise<AircraftVisual> {
  if (aircraft.modelAsset) {
    try {
      const gltf = await new GLTFLoader().loadAsync(aircraft.modelAsset);
      const root = new THREE.Group();
      root.name = `aircraft-${aircraft.id}`;
      root.add(gltf.scene);
      return { root, source: "gltf" };
    } catch {
      // Fall through to the primitive so a missing asset never blocks flight.
    }
  }
  return { root: createPrimitiveQuad(aircraft), source: "primitive" };
}

export function createPrimitiveQuad(aircraft: AircraftDefinition): THREE.Group {
  const root = new THREE.Group();
  root.name = `aircraft-${aircraft.id}`;
  const span = Math.max(0.06, aircraft.frameSizeMm / 1000);
  const arm = span * 0.42;
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(span * 0.28, span * 0.1, span * 0.38),
    new THREE.MeshStandardMaterial({
      color: colorForCategory(aircraft.category),
      roughness: 0.4,
      emissive: colorForCategory(aircraft.category),
      emissiveIntensity: 0.18,
    }),
  );
  root.add(body);

  const armMat = new THREE.MeshStandardMaterial({ color: 0x1b1f24, roughness: 0.6 });
  const propMat = new THREE.MeshStandardMaterial({
    color: 0xd8dee6,
    transparent: true,
    opacity: 0.55,
    roughness: 0.3,
  });
  const propRadius = (aircraft.propSizeIn * 0.0254) / 2;

  for (const [sx, sz] of [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ] as const) {
    const armMesh = new THREE.Mesh(new THREE.BoxGeometry(arm, span * 0.04, span * 0.04), armMat);
    armMesh.position.set((sx * arm) / 2, 0, (sz * arm) / 2);
    armMesh.rotation.y = sx * sz > 0 ? Math.PI / 4 : -Math.PI / 4;
    root.add(armMesh);

    const prop = new THREE.Mesh(new THREE.CylinderGeometry(propRadius, propRadius, 0.004, 16), propMat);
    prop.position.set(sx * arm * 0.72, span * 0.05, sz * arm * 0.72);
    prop.name = "prop";
    root.add(prop);
  }

  const nose = new THREE.Mesh(
    new THREE.ConeGeometry(span * 0.05, span * 0.12, 8),
    new THREE.MeshStandardMaterial({ color: 0xf2f2f2 }),
  );
  nose.rotation.x = -Math.PI / 2;
  nose.position.set(0, 0, -span * 0.24);
  root.add(nose);
  return root;
}

function colorForCategory(category: string): number {
  switch (category) {
    case "freestyle":
      return 0xe4572e;
    case "cinewhoop":
      return 0x3d8bfd;
    case "whoop":
      return 0xf2c14e;
    case "long-range":
      return 0x2a9d8f;
    case "camera":
      return 0xcfd6dd;
    default:
      return 0x8d99ae;
  }
}

export function disposeObject(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.geometry.dispose();
    const material = obj.material;
    if (Array.isArray(material)) material.forEach((item) => item.dispose());
    else material.dispose();
  });
}
