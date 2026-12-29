import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import type { AircraftDefinition, Vec3Tuple } from "../data/aircraftCatalog";

export interface AircraftVisual {
  root: THREE.Group;
  source: "gltf" | "procedural";
  propPivots: THREE.Object3D[];
}

export interface VisualSpinState {
  armed: boolean;
  throttle: number;
  dt: number;
}

/**
 * Load an optional licensed glTF airframe. Missing, unlicensed, or failed
 * assets fall back to a procedural mesh built from catalog geometry.
 *
 * Asset frame: meters, +Y up, nose along -Z, origin at the center of mass.
 * Physics stays world NED / body FRD; convert at this rendering boundary.
 */
export async function loadAircraftVisual(aircraft: AircraftDefinition): Promise<AircraftVisual> {
  const lod0 = aircraft.visual.lods.find((lod) => lod.level === 0);
  const assetPath = lod0?.assetPath ?? aircraft.modelAsset;
  if (assetPath && aircraft.visual.license?.approved) {
    try {
      const gltf = await new GLTFLoader().loadAsync(assetPath);
      const root = new THREE.Group();
      root.name = `aircraft-${aircraft.id}`;
      applyAssetTransform(root, aircraft);
      root.add(gltf.scene);
      return { root, source: "gltf", propPivots: collectPropPivots(root, aircraft) };
    } catch {
      // Fall through to procedural geometry so a missing asset never blocks flight.
    }
  }
  const root = createProceduralAircraft(aircraft);
  return { root, source: "procedural", propPivots: collectPropPivots(root, aircraft) };
}

export function createProceduralAircraft(aircraft: AircraftDefinition): THREE.Group {
  const root = new THREE.Group();
  root.name = `aircraft-${aircraft.id}`;
  applyAssetTransform(root, aircraft);

  const lod = new THREE.LOD();
  lod.name = "airframe-lod";
  const distances = aircraft.visual.lods.map((item) => item.distanceM);
  lod.addLevel(buildLod(aircraft, 0), distances[0] ?? 0);
  lod.addLevel(buildLod(aircraft, 1), distances[1] ?? 2);
  lod.addLevel(buildLod(aircraft, 2), distances[2] ?? 8);
  root.add(lod);
  return root;
}

export function collectPropPivots(root: THREE.Object3D, aircraft: AircraftDefinition): THREE.Object3D[] {
  const names = new Set(aircraft.visual.propellers.map((prop) => prop.node));
  const pivots: THREE.Object3D[] = [];
  root.traverse((obj) => {
    if (names.has(obj.name)) pivots.push(obj);
  });
  return pivots;
}

export function updateAircraftVisual(visual: AircraftVisual, state: VisualSpinState, aircraft: AircraftDefinition): void {
  const pivots = collectPropPivots(visual.root, aircraft);
  visual.propPivots = pivots;
  const byNode = new Map(aircraft.visual.propellers.map((prop) => [prop.node, prop]));
  const speed = state.armed ? 40 + state.throttle * 220 : 0;
  const spinning = state.armed && state.throttle > 0.08;
  for (const pivot of pivots) {
    const prop = byNode.get(pivot.name);
    if (!prop) continue;
    const axis = new THREE.Vector3(prop.spinAxis[0], prop.spinAxis[1], prop.spinAxis[2]).normalize();
    pivot.rotateOnAxis(axis, prop.rotationSign * speed * state.dt);
    const blur = pivot.getObjectByName(`${prop.node}-blur`);
    const blades = pivot.getObjectByName(`${prop.node}-blades`);
    if (blades) blades.visible = !spinning;
    if (blur) blur.visible = spinning;
  }
}

export function createPrimitiveQuad(aircraft: AircraftDefinition): THREE.Group {
  return createProceduralAircraft(aircraft);
}

function applyAssetTransform(root: THREE.Group, aircraft: AircraftDefinition): void {
  const transform = aircraft.visual.transform;
  root.scale.set(transform.scale[0], transform.scale[1], transform.scale[2]);
  root.rotation.set(0, 0, 0);
}

function buildLod(aircraft: AircraftDefinition, level: 0 | 1 | 2): THREE.Group {
  const group = new THREE.Group();
  group.name = `lod-${level}`;
  const color = new THREE.Color(aircraft.visual.primaryColor);
  const bodyMat = new THREE.MeshStandardMaterial({
    color,
    roughness: aircraft.class.startsWith("dji") ? 0.5 : 0.45,
    metalness: aircraft.class.startsWith("dji") ? 0.08 : 0.18,
  });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1b1f24, roughness: 0.55, metalness: 0.2 });
  const motorMat = new THREE.MeshStandardMaterial({ color: 0x8a9098, roughness: 0.35, metalness: 0.7 });
  const envelope = aircraft.visual.envelopeM;
  const body = bodyMesh(aircraft, envelope, bodyMat, level);
  group.add(body);

  if (level < 2) {
    addArms(group, aircraft, darkMat, level);
  }

  for (const prop of aircraft.visual.propellers) {
    const pivot = new THREE.Group();
    pivot.name = prop.node;
    pivot.position.set(prop.positionM[0], prop.positionM[1], prop.positionM[2]);
    const motor = new THREE.Mesh(
      new THREE.CylinderGeometry(prop.diameterM * 0.08, prop.diameterM * 0.09, prop.diameterM * 0.12, level === 0 ? 12 : 8),
      motorMat,
    );
    motor.position.y = -prop.diameterM * 0.04;
    pivot.add(motor);

    const blades = new THREE.Group();
    blades.name = `${prop.node}-blades`;
    const bladeMat = new THREE.MeshStandardMaterial({
      color: 0xd8dee6,
      transparent: true,
      opacity: 0.9,
      roughness: 0.35,
    });
    const bladeRadius = prop.diameterM * 0.46;
    for (let i = 0; i < prop.blades; i++) {
      const blade = new THREE.Mesh(
        new THREE.BoxGeometry(bladeRadius, 0.0025, prop.diameterM * 0.12),
        bladeMat,
      );
      // BoxGeometry is centered; shift it so the blade starts at the hub and ends at the tip.
      blade.position.x = bladeRadius / 2;
      const bladeRoot = new THREE.Group();
      bladeRoot.rotation.y = (i * Math.PI * 2) / prop.blades;
      bladeRoot.add(blade);
      blades.add(bladeRoot);
    }
    pivot.add(blades);

    const blur = new THREE.Mesh(
      new THREE.RingGeometry(prop.diameterM * 0.12, prop.diameterM * 0.5, level === 0 ? 24 : 12),
      new THREE.MeshStandardMaterial({
        color: 0xd8dee6,
        transparent: true,
        opacity: 0.22,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    blur.name = `${prop.node}-blur`;
    blur.rotation.x = Math.PI / 2;
    blur.visible = false;
    pivot.add(blur);
    group.add(pivot);

    if (aircraft.visual.ducts && level < 2) {
      const duct = new THREE.Mesh(
        new THREE.TorusGeometry(prop.diameterM * 0.56, prop.diameterM * 0.06, level === 0 ? 10 : 6, level === 0 ? 20 : 10),
        darkMat,
      );
      duct.rotation.x = Math.PI / 2;
      duct.position.copy(pivot.position);
      group.add(duct);
    }
  }

  if (level < 2) {
    for (const led of aircraft.visual.leds) {
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(Math.max(0.003, aircraft.physics.geometry.wheelbaseM * 0.012), 8, 8),
        new THREE.MeshStandardMaterial({
          color: led.color,
          emissive: led.color,
          emissiveIntensity: 0.8,
          roughness: 0.3,
        }),
      );
      mesh.name = led.node;
      mesh.position.set(led.positionM[0], led.positionM[1], led.positionM[2]);
      group.add(mesh);
    }
  }

  const camera = new THREE.Mesh(
    new THREE.SphereGeometry(Math.max(0.006, aircraft.physics.geometry.propDiameterM * 0.08), 10, 8),
    new THREE.MeshStandardMaterial({ color: 0x111418, roughness: 0.15, metalness: 0.4 }),
  );
  camera.name = aircraft.camera.node;
  camera.position.set(aircraft.camera.positionM[0], aircraft.camera.positionM[1], aircraft.camera.positionM[2]);
  group.add(camera);
  return group;
}

function bodyMesh(
  aircraft: AircraftDefinition,
  envelope: { length: number; width: number; height: number },
  material: THREE.Material,
  level: 0 | 1 | 2,
): THREE.Mesh {
  const shape = aircraft.visual.proceduralShape;
  if (shape === "folding" || shape === "streamlined" || shape === "neo") {
    const mesh = new THREE.Mesh(
      new THREE.CapsuleGeometry(
        Math.max(0.012, envelope.width * 0.16),
        Math.max(0.02, envelope.length * 0.35),
        level === 0 ? 6 : 3,
        level === 0 ? 10 : 6,
      ),
      material,
    );
    mesh.rotation.x = Math.PI / 2;
    return mesh;
  }
  const thickness = Math.max(0.008, envelope.height * (level === 2 ? 0.28 : 0.22));
  return new THREE.Mesh(
    new THREE.BoxGeometry(
      Math.max(0.03, envelope.width * 0.28),
      thickness,
      Math.max(0.04, envelope.length * 0.38),
    ),
    material,
  );
}

function addArms(
  group: THREE.Group,
  aircraft: AircraftDefinition,
  material: THREE.Material,
  level: 0 | 1 | 2,
): void {
  const thickness = Math.max(0.004, aircraft.physics.geometry.wheelbaseM * (level === 0 ? 0.035 : 0.045));
  for (const prop of aircraft.visual.propellers) {
    const pos = new THREE.Vector3(prop.positionM[0], prop.positionM[1], prop.positionM[2]);
    const length = Math.max(0.02, Math.hypot(pos.x, pos.z));
    const arm = new THREE.Mesh(new THREE.BoxGeometry(thickness, thickness, length), material);
    arm.position.set(pos.x / 2, pos.y, pos.z / 2);
    arm.lookAt(pos);
    group.add(arm);
  }
}

/** Convert a physics body-FRD vector into the render frame: [y, -z, -x]. */
export function bodyFrdToRender(body: Vec3Tuple): Vec3Tuple {
  return [body[1], -body[2], -body[0]];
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
