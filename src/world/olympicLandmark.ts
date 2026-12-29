import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { renderToNed } from "../coords/nedRender";
import { buildBvh } from "./bvh";

export const OLYMPIC_PARK_REPLACED_OSM_WAYS = new Set<number>([
  108505523, // Stade olympique
  20213158, // Tour de Montréal & Sports Centre base
  26699302, // Biodôme de Montréal (former Vélodrome)
  160672184, // Planétarium Rio Tinto Alcan (pavilion)
  1284741135, // Planétarium east aluminum cone
  1284741136, // Planétarium west aluminum cone
  1284741137, // Planétarium roof part
  95436479, // Stade Saputo
  1299817869, // Stade Saputo west roof
  1299817870, // Stade Saputo main U roof
  46866400, // Centre Pierre-Charbonneau
]);

export const OLYMPIC_VISUAL_URL = "/models/mtl-olympic-stadium/olympic-stadium.glb";
export const OLYMPIC_COLLISION_URL = "/models/mtl-olympic-stadium/olympic-stadium-collision.glb";
export const OLYMPIC_MNS_INTERIM_URL = "/models/mtl-olympic-stadium/olympic-park-mns-interim.glb";

const LOD_LEVELS: Array<[string, number]> = [
  ["LOD0_High", 0],
  ["LOD1_Medium", 1500],
  ["LOD2_Low", 4000],
];

/** Landmark footprint in local NED metres, padded from the collision GLB bounds. */
export const OLYMPIC_LANDMARK_NED_BOUNDS = {
  minNorth: -220,
  maxNorth: 700,
  minEast: -190,
  maxEast: 250,
};

export function isOlympicLandmarkChunk(chunkId: string, chunkSizeM = 512): boolean {
  const [ns, es] = chunkId.split("_").map(Number);
  const minN = (ns ?? 0) * chunkSizeM;
  const minE = (es ?? 0) * chunkSizeM;
  const maxN = minN + chunkSizeM;
  const maxE = minE + chunkSizeM;
  return !(
    maxN < OLYMPIC_LANDMARK_NED_BOUNDS.minNorth ||
    minN > OLYMPIC_LANDMARK_NED_BOUNDS.maxNorth ||
    maxE < OLYMPIC_LANDMARK_NED_BOUNDS.minEast ||
    minE > OLYMPIC_LANDMARK_NED_BOUNDS.maxEast
  );
}

export function osmWayIdFromBuildingId(id: string): number | null {
  const match = /^way\/(\d+)/.exec(id);
  return match ? Number(match[1]) : null;
}

export function shouldSuppressOlympicOsmBuilding(buildingId: string): boolean {
  const wayId = osmWayIdFromBuildingId(buildingId);
  return wayId !== null && OLYMPIC_PARK_REPLACED_OSM_WAYS.has(wayId);
}

/** Convert a glTF Y-up object (x=E, y=Up, z=-N) into NED vertex storage. */
export function convertYUpObjectToNed(root: THREE.Object3D): void {
  root.updateMatrixWorld(true);
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const geometry = obj.geometry.clone();
    geometry.applyMatrix4(obj.matrixWorld);
    const position = geometry.getAttribute("position");
    const normal = geometry.getAttribute("normal");
    for (let i = 0; i < position.count; i++) {
      const ned = renderToNed(new THREE.Vector3(position.getX(i), position.getY(i), position.getZ(i)));
      position.setXYZ(i, ned.x, ned.y, ned.z);
      if (normal) {
        const nn = renderToNed(new THREE.Vector3(normal.getX(i), normal.getY(i), normal.getZ(i)));
        normal.setXYZ(i, nn.x, nn.y, nn.z);
      }
    }
    position.needsUpdate = true;
    if (normal) normal.needsUpdate = true;
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    obj.geometry = geometry;
    obj.position.set(0, 0, 0);
    obj.quaternion.identity();
    obj.scale.set(1, 1, 1);
    obj.updateMatrix();
  });
  root.position.set(0, 0, 0);
  root.quaternion.identity();
  root.scale.set(1, 1, 1);
}

export interface OlympicLandmarkMount {
  lod: THREE.LOD;
  collisionRoot: THREE.Group;
  collisionReady: boolean;
}

function ensureProgressEvent(): void {
  if (typeof globalThis.ProgressEvent !== "undefined") return;
  globalThis.ProgressEvent = class ProgressEvent extends Event {
    readonly lengthComputable: boolean;
    readonly loaded: number;
    readonly total: number;
    constructor(type: string, init: ProgressEventInit = {}) {
      super(type);
      this.lengthComputable = Boolean(init.lengthComputable);
      this.loaded = init.loaded ?? 0;
      this.total = init.total ?? 0;
    }
  } as typeof ProgressEvent;
}

function assetUrl(path: string): string {
  if (/^https?:/.test(path)) return path;
  const base = typeof location !== "undefined" ? location.href : "http://localhost/";
  return new URL(path, base).toString();
}

export async function loadOlympicLandmark(heightOffsetM: number): Promise<OlympicLandmarkMount> {
  ensureProgressEvent();
  const loader = new GLTFLoader();
  const visual = await loader.loadAsync(assetUrl(OLYMPIC_VISUAL_URL));
  convertYUpObjectToNed(visual.scene);
  const lod = new THREE.LOD();
  lod.name = "olympic-stadium-lod";
  for (const [name, distance] of LOD_LEVELS) {
    const node = visual.scene.getObjectByName(name);
    if (node) lod.addLevel(node, distance);
  }
  lod.position.set(0, 0, -heightOffsetM);

  const collision = await loader.loadAsync(assetUrl(OLYMPIC_COLLISION_URL));
  convertYUpObjectToNed(collision.scene);
  const collisionRoot = new THREE.Group();
  collisionRoot.name = "olympic-stadium-collision";
  collisionRoot.add(collision.scene);
  collisionRoot.position.set(0, 0, -heightOffsetM);
  collisionRoot.updateMatrixWorld(true);
  buildBvh(collisionRoot);

  return { lod, collisionRoot, collisionReady: true };
}
