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
  const fraction = state.armed ? state.throttle : 0;
  const speed = fraction * 260;
  for (const pivot of pivots) {
    const prop = byNode.get(pivot.name);
    if (!prop) continue;
    const axis = new THREE.Vector3(prop.spinAxis[0], prop.spinAxis[1], prop.spinAxis[2]).normalize();
    pivot.rotateOnAxis(axis, prop.rotationSign * speed * state.dt);
    const blur = pivot.getObjectByName(`${prop.node}-blur`);
    const blades = pivot.getObjectByName(`${prop.node}-blades`);
    if (blades) blades.visible = fraction < 0.35;
    if (blur) blur.visible = fraction >= 0.15;
  }
}

export function createPrimitiveQuad(aircraft: AircraftDefinition): THREE.Group {
  return createProceduralAircraft(aircraft);
}

const DUCT_CENTER_RADIUS = 0.56;
const DUCT_TUBE_RADIUS = 0.06;

function numericField(record: unknown, keys: string[]): number | null {
  if (!record || typeof record !== "object") return null;
  const values = record as Record<string, unknown>;
  for (const key of keys) {
    const value = values[key];
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value;
  }
  return null;
}

/** Inner radius of the procedural duct torus, or a catalog override when present. */
export function ductInnerRadiusM(aircraft: AircraftDefinition, diameterM: number): number {
  const visual = aircraft.visual as Record<string, unknown>;
  const specs = (aircraft as Record<string, unknown>).specs;
  return (
    numericField(visual, ["ductInnerRadiusM"]) ??
    numericField(specs, ["ductInnerRadiusM"]) ??
    diameterM * (DUCT_CENTER_RADIUS - DUCT_TUBE_RADIUS)
  );
}

/** Catalog/spec tip clearance when present, otherwise 0.02 D. */
export function ductTipClearanceM(aircraft: AircraftDefinition, diameterM: number): number {
  const visual = aircraft.visual as Record<string, unknown>;
  const specs = (aircraft as Record<string, unknown>).specs;
  return (
    numericField(visual, ["ductTipClearanceM", "tipClearanceM", "ductClearanceM"]) ??
    numericField(specs, ["ductTipClearanceM", "tipClearanceM", "ductClearanceM"]) ??
    diameterM * 0.02
  );
}

/** Open props reach D/2. Ducted tips stop short of the duct inner radius. Catalog D is unchanged. */
export function bladeTipRadiusM(aircraft: AircraftDefinition, diameterM: number): number {
  const openTip = diameterM * 0.5;
  if (!aircraft.visual.ducts) return openTip;
  return Math.min(openTip, ductInnerRadiusM(aircraft, diameterM) - ductTipClearanceM(aircraft, diameterM));
}

function createBladeGeometry(
  diameterM: number,
  tipRadiusM: number,
  angleRad: number,
  direction: "clockwise" | "counterclockwise",
  segments: number,
): THREE.BufferGeometry {
  const hub = diameterM * 0.12;
  const tip = tipRadiusM;
  const leadSign = direction === "counterclockwise" ? 1 : -1;
  const positions: number[] = [];
  const indices: number[] = [];

  const station = (u: number): THREE.Vector3[] => {
    const radius = hub + (tip - hub) * u;
    const chord = diameterM * (0.12 - 0.07 * u);
    const thickness = diameterM * (0.015 - 0.01 * u);
    const pitch = ((30 - 20 * u) * Math.PI) / 180;
    const halfAngle = chord / (2 * radius);
    const corners: THREE.Vector3[] = [];
    for (const side of [1, -1] as const) {
      const sampleAngle = angleRad + leadSign * side * halfAngle;
      const radial = new THREE.Vector3(Math.cos(sampleAngle) * radius, 0, Math.sin(sampleAngle) * radius);
      // side +1 is the trailing edge for this spin. Raise the leading edge so
      // pitch is positive and the blade pushes air down.
      const lift = -side * Math.sin(pitch) * (chord / 2);
      corners.push(radial.clone().add(new THREE.Vector3(0, lift + thickness / 2, 0)));
      corners.push(radial.clone().add(new THREE.Vector3(0, lift - thickness / 2, 0)));
    }
    return corners;
  };

  for (let i = 0; i <= segments; i++) {
    for (const corner of station(i / segments)) positions.push(corner.x, corner.y, corner.z);
  }
  for (let i = 0; i < segments; i++) {
    const a = i * 4;
    const quads = [
      [0, 1, 5, 4],
      [2, 6, 7, 3],
      [0, 4, 6, 2],
      [1, 3, 7, 5],
    ];
    for (const [p, q, r, s] of quads) {
      indices.push(a + p!, a + q!, a + r!, a + p!, a + r!, a + s!);
    }
  }
  // Cap the root and tip so the blade is closed.
  indices.push(0, 2, 3, 0, 3, 1);
  const tipBase = segments * 4;
  indices.push(tipBase, tipBase + 1, tipBase + 3, tipBase, tipBase + 3, tipBase + 2);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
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
    const hubRadius = prop.diameterM * 0.12;
    const motor = new THREE.Mesh(
      new THREE.CylinderGeometry(hubRadius, hubRadius, prop.diameterM * 0.12, level === 0 ? 12 : 8),
      motorMat,
    );
    motor.name = `${prop.node}-hub`;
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
    const segments = level === 0 ? 8 : level === 1 ? 4 : 2;
    const tipRadius = bladeTipRadiusM(aircraft, prop.diameterM);
    for (let i = 0; i < prop.blades; i++) {
      const blade = new THREE.Mesh(
        createBladeGeometry(prop.diameterM, tipRadius, (i * Math.PI * 2) / prop.blades, prop.direction, segments),
        bladeMat,
      );
      blade.name = `${prop.node}-blade-${i}`;
      blades.add(blade);
    }
    pivot.add(blades);

    const blur = new THREE.Mesh(
      new THREE.RingGeometry(hubRadius, tipRadius, level === 0 ? 24 : 12),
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
        new THREE.TorusGeometry(
          prop.diameterM * DUCT_CENTER_RADIUS,
          prop.diameterM * DUCT_TUBE_RADIUS,
          level === 0 ? 10 : 6,
          level === 0 ? 20 : 10,
        ),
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
