import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import type { AircraftDefinition, Vec3Tuple } from "../data/aircraftCatalog";
import { createDuctMeshes, ductGeometryOf, rayOuterDistance } from "./ductShroud";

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

function createBladeGeometry(
  diameterM: number,
  angleRad: number,
  direction: "clockwise" | "counterclockwise",
  segments: number,
): THREE.BufferGeometry {
  const hub = diameterM * 0.12;
  const tip = diameterM * 0.5;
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
  body.name = "airframe-body";
  if (aircraft.visual.ducts) clipBodyOutsideDucts(body, aircraft);
  group.add(body);

  if (level < 2 || aircraft.visual.ducts) {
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
    const tipRadius = prop.diameterM * 0.5;
    for (let i = 0; i < prop.blades; i++) {
      const blade = new THREE.Mesh(
        createBladeGeometry(prop.diameterM, (i * Math.PI * 2) / prop.blades, prop.direction, segments),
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
  }

  if (aircraft.visual.ducts && ductGeometryOf(aircraft)) {
    const axial = bladeAxialRange(group, aircraft);
    const armThickness = Math.max(0.004, aircraft.physics.geometry.wheelbaseM * 0.035);
    const armBottom = axial.min - 0.002 - armThickness;
    const envelopeBottom = -aircraft.visual.transform.groundOffsetM;
    const ductMin = Math.max(envelopeBottom, Math.min(axial.min - 0.0005, armBottom));
    const ductMax = axial.max + 0.0005;
    const ducts = createDuctMeshes(aircraft, level, ductMin, ductMax);
    for (const item of ducts) {
      const duct = new THREE.Mesh(item.geometry, darkMat);
      duct.name = item.name;
      group.add(duct);
    }
    fitArmsToShroud(group, aircraft, axial.min);
    addLandingGear(group, aircraft, darkMat);
  }

  if (level < 2) {
    for (const led of aircraft.visual.leds) {
      const radius = Math.max(0.003, aircraft.physics.geometry.wheelbaseM * 0.012);
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(radius, 8, 8),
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
      if (aircraft.visual.ducts) liftOutOfPropSweep(mesh, group, aircraft, radius);
    }
  }

  const cameraRadius = Math.max(0.006, aircraft.physics.geometry.propDiameterM * 0.08);
  const camera = new THREE.Mesh(
    new THREE.SphereGeometry(cameraRadius, 10, 8),
    new THREE.MeshStandardMaterial({ color: 0x111418, roughness: 0.15, metalness: 0.4 }),
  );
  camera.name = aircraft.camera.node;
  camera.position.set(aircraft.camera.positionM[0], aircraft.camera.positionM[1], aircraft.camera.positionM[2]);
  group.add(camera);
  if (aircraft.visual.ducts) liftOutOfPropSweep(camera, group, aircraft, cameraRadius);
  fitDuctedHeight(group, aircraft, bodyMat);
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
  const thickness = aircraft.visual.ducts
    ? envelope.height * 0.72
    : Math.max(0.008, envelope.height * (level === 2 ? 0.28 : 0.22));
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
    arm.name = `arm-${prop.node}`;
    arm.position.set(pos.x / 2, pos.y, pos.z / 2);
    arm.lookAt(pos);
    group.add(arm);
  }
}

function bladeAxialRange(group: THREE.Group, aircraft: AircraftDefinition): { min: number; max: number } {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  group.updateMatrixWorld(true);
  for (const prop of aircraft.visual.propellers) {
    const pivot = group.getObjectByName(prop.node);
    if (!pivot) continue;
    pivot.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      if (!obj.name.includes("-blade-") && !obj.name.endsWith("-blur")) return;
      const position = obj.geometry.getAttribute("position");
      const vertex = new THREE.Vector3();
      for (let i = 0; i < position.count; i++) {
        vertex.fromBufferAttribute(position, i).applyMatrix4(obj.matrixWorld);
        min = Math.min(min, vertex.y);
        max = Math.max(max, vertex.y);
      }
    });
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: -0.004, max: 0.004 };
  return { min, max };
}

function clipBodyOutsideDucts(body: THREE.Mesh, aircraft: AircraftDefinition): void {
  const radius = aircraft.physics.geometry.propDiameterM / 2;
  for (let step = 0; step < 24; step++) {
    body.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(body);
    let overlaps = false;
    for (const prop of aircraft.visual.propellers) {
      const nearestX = Math.max(box.min.x, Math.min(prop.positionM[0], box.max.x));
      const nearestZ = Math.max(box.min.z, Math.min(prop.positionM[2], box.max.z));
      if (Math.hypot(nearestX - prop.positionM[0], nearestZ - prop.positionM[2]) < radius + 0.0002) overlaps = true;
    }
    if (!overlaps) return;
    body.scale.x *= 0.92;
    body.scale.z *= 0.92;
  }
}

function fitArmsToShroud(group: THREE.Group, aircraft: AircraftDefinition, sweepMinY: number): void {
  const body = group.getObjectByName("airframe-body");
  const ductMeshes: THREE.Mesh[] = [];
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh && (obj.name === "duct-shroud" || obj.name.endsWith("-duct"))) ductMeshes.push(obj);
  });
  for (const prop of aircraft.visual.propellers) {
    const arm = group.getObjectByName(`arm-${prop.node}`);
    if (!(arm instanceof THREE.Mesh)) continue;
    const dirX = prop.positionM[0];
    const dirZ = prop.positionM[2];
    const span = Math.hypot(dirX, dirZ) || 1;
    let outer: number | null = null;
    for (const duct of ductMeshes) {
      duct.updateMatrixWorld(true);
      const hit = rayOuterDistance(duct.geometry, dirX / span, dirZ / span);
      if (hit !== null && (outer === null || hit > outer)) outer = hit;
    }
    if (outer === null) continue;
    const inner = bodySurfaceDistance(body, dirX / span, dirZ / span);
    const length = Math.max(0.004, outer - inner);
    const thickness = Math.max(0.004, aircraft.physics.geometry.wheelbaseM * 0.035);
    arm.geometry.dispose();
    arm.geometry = new THREE.BoxGeometry(thickness, thickness, length);
    const mid = inner + length / 2;
    const armY = sweepMinY - 0.002 - thickness / 2;
    arm.position.set((dirX / span) * mid, armY, (dirZ / span) * mid);
    arm.lookAt((dirX / span) * (mid + 0.01), armY, (dirZ / span) * (mid + 0.01));
  }
}

function liftOutOfPropSweep(mesh: THREE.Mesh, group: THREE.Group, aircraft: AircraftDefinition, radius: number): void {
  const sweep = bladeAxialRange(group, aircraft);
  for (const prop of aircraft.visual.propellers) {
    const dx = mesh.position.x - prop.positionM[0];
    const dz = mesh.position.z - prop.positionM[2];
    if (Math.hypot(dx, dz) < prop.diameterM / 2 + radius + 0.0002) {
      const raised = sweep.max + radius + 0.0004;
      const topLimit = aircraft.visual.envelopeM.height - aircraft.visual.transform.groundOffsetM - radius;
      if (raised <= topLimit) mesh.position.y = Math.max(mesh.position.y, raised);
      else {
        mesh.position.x *= 0.7;
        mesh.position.z *= 0.7;
      }
    }
  }
}

function addLandingGear(group: THREE.Group, aircraft: AircraftDefinition, material: THREE.Material): void {
  const body = group.getObjectByName("airframe-body");
  const bottom = -aircraft.visual.transform.groundOffsetM;
  group.updateMatrixWorld(true);
  const bodyBox = body ? new THREE.Box3().setFromObject(body) : new THREE.Box3(new THREE.Vector3(-0.01, -0.01, -0.01), new THREE.Vector3(0.01, 0.01, 0.01));
  const top = bodyBox.min.y + 0.001;
  const height = Math.max(0.004, top - bottom);
  const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.004, height, 8), material);
  foot.name = "landing-gear";
  foot.position.y = bottom + height / 2;
  group.add(foot);
}

function fitDuctedHeight(group: THREE.Group, aircraft: AircraftDefinition, material: THREE.Material): void {
  if (!aircraft.visual.ducts) return;
  const targetTop = aircraft.visual.envelopeM.height - aircraft.visual.transform.groundOffsetM;
  const body = group.getObjectByName("airframe-body");
  group.updateMatrixWorld(true);
  const bodyTop = body ? new THREE.Box3().setFromObject(body).max.y : 0;
  const bottom = bodyTop - 0.001;
  const height = Math.max(0.004, targetTop - bottom);
  const canopy = new THREE.Mesh(new THREE.BoxGeometry(0.012, height, 0.012), material);
  canopy.name = "height-canopy";
  canopy.position.y = Math.min(bottom + height / 2, targetTop - height / 2);
  group.add(canopy);
  const camera = group.getObjectByName(aircraft.camera.node);
  if (camera instanceof THREE.Mesh && body) {
    const cameraBox = new THREE.Box3().setFromObject(camera);
    const bodyBox = new THREE.Box3().setFromObject(body);
    if (!cameraBox.intersectsBox(bodyBox)) {
      camera.position.z = bodyBox.min.z + 0.001;
      camera.position.y = Math.min(Math.max(camera.position.y, bodyBox.min.y), bodyBox.max.y);
    }
  }
}

function bodySurfaceDistance(body: THREE.Object3D | undefined, dirX: number, dirZ: number): number {
  if (!(body instanceof THREE.Mesh)) return 0.01;
  body.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(body);
  const hx = Math.max(Math.abs(box.min.x), Math.abs(box.max.x));
  const hz = Math.max(Math.abs(box.min.z), Math.abs(box.max.z));
  const tx = Math.abs(dirX) < 1e-8 ? Number.POSITIVE_INFINITY : hx / Math.abs(dirX);
  const tz = Math.abs(dirZ) < 1e-8 ? Number.POSITIVE_INFINITY : hz / Math.abs(dirZ);
  return Math.min(tx, tz);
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
