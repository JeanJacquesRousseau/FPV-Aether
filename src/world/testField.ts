import * as THREE from "three";
import { GLTF_RENDER_BASIS } from "../physics/frames";
import { quatFromYaw } from "../physics/math";
import type { CollisionHit, GroundSample, Vec3 } from "../physics/types";
import { buildBvh, installBvh } from "./bvh";
import { groundDownFromRay, raycastNed } from "./nedCollision";
import { alwaysReadySafety, type ClampMotionInput, type ClampMotionResult, type StreamingHold } from "./streamingSafety";
import type { SpawnPoint, World, WorldLoadContext, WorldLoadResult } from "./types";

function makeGridTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas unavailable");
  ctx.fillStyle = "#3d4a3a";
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = "#6d7f68";
  ctx.lineWidth = 1;
  for (let i = 0; i <= size; i += 32) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(size, i);
    ctx.stroke();
  }
  ctx.strokeStyle = "#c5d7b8";
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, size - 2, size - 2);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(80, 80);
  texture.anisotropy = 4;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function addGate(root: THREE.Group, x: number, z: number, yaw: number, color: number): void {
  const gate = new THREE.Group();
  const material = new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.05 });
  const postGeo = new THREE.BoxGeometry(0.18, 2.4, 0.18);
  const left = new THREE.Mesh(postGeo, material);
  left.position.set(-1.3, 1.2, 0);
  const right = new THREE.Mesh(postGeo, material);
  right.position.set(1.3, 1.2, 0);
  const top = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.18, 0.18), material);
  top.position.set(0, 2.4, 0);
  gate.add(left, right, top);
  gate.position.set(x, 0, z);
  gate.rotation.y = yaw;
  root.add(gate);
}

function addBox(root: THREE.Group, x: number, y: number, z: number, sx: number, sy: number, sz: number, color: number): void {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(sx, sy, sz),
    new THREE.MeshStandardMaterial({ color, roughness: 0.8 }),
  );
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  root.add(mesh);
}

export class TestFieldWorld implements World {
  readonly id = "test-field";
  readonly kind = "procedural" as const;
  readonly renderBasis = GLTF_RENDER_BASIS;
  private readonly root = new THREE.Group();
  private loaded = false;
  private readonly safety = alwaysReadySafety();

  async load(context: WorldLoadContext): Promise<WorldLoadResult> {
    installBvh();
    this.unload();
    this.root.name = "test-field";

    const hemi = new THREE.HemisphereLight(0xe7f3ff, 0x6a7358, 1.15);
    const sun = new THREE.DirectionalLight(0xfff6e4, 1.45);
    sun.position.set(40, 80, 20);
    this.root.add(hemi, sun);

    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(800, 800),
      new THREE.MeshStandardMaterial({ map: makeGridTexture(), roughness: 0.95, metalness: 0 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    ground.name = "ground";
    this.root.add(ground);

    addGate(this.root, 0, -18, 0, 0xe23b3b);
    addGate(this.root, 12, -36, Math.PI / 5, 0xf0c040);
    addGate(this.root, -8, -54, -Math.PI / 7, 0x3b8cff);
    addGate(this.root, 6, -74, 0, 0xe23b3b);

    addBox(this.root, -10, 1.5, -28, 2.2, 3, 2.2, 0x8a5a3a);
    addBox(this.root, 16, 2, -48, 3, 4, 1.2, 0x6a6f78);
    addBox(this.root, -18, 0.6, -12, 8, 1.2, 0.6, 0x4d5c48);
    const tower = new THREE.Mesh(
      new THREE.CylinderGeometry(1.1, 1.3, 6, 16),
      new THREE.MeshStandardMaterial({ color: 0xb0b7c0, roughness: 0.6 }),
    );
    tower.position.set(22, 3, -22);
    this.root.add(tower);

    context.scene.background = new THREE.Color(0x87b5d9);
    context.scene.fog = new THREE.Fog(0x87b5d9, 80, 420);
    context.scene.add(this.root);
    buildBvh(this.root);
    this.loaded = true;
    return { ok: true, fallbackReason: null, attributions: [], attributionItems: [] };
  }

  unload(): void {
    if (this.root.parent) this.root.parent.remove(this.root);
    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.disposeBoundsTree?.();
        obj.geometry.dispose();
        const material = obj.material;
        if (Array.isArray(material)) material.forEach((item) => item.dispose());
        else material.dispose();
      }
    });
    this.root.clear();
    this.loaded = false;
  }

  getSpawnPoints(): SpawnPoint[] {
    return [{ id: "pad", position: { x: 0, y: 0, z: -1.2 }, yawRad: 0, orientation: quatFromYaw(0) }];
  }

  getRoot(): THREE.Object3D {
    return this.root;
  }

  update(): void {}

  setStreamingFocus(): void {}

  getGroundDown(north: number, east: number): number | null {
    if (!this.loaded) return 0;
    return groundDownFromRay(this.root, north, east, 80, 160) ?? 0;
  }

  getGroundHeight(north: number, east: number): number {
    return this.getGroundDown(north, east) ?? 0;
  }

  sampleGround(north: number, east: number): GroundSample {
    const down = this.getGroundDown(north, east);
    if (down === null) return { loaded: false, down: null, surface: null, water: false };
    return { loaded: true, down, surface: "terrain", water: false };
  }

  queryCollision(origin: Vec3, direction: Vec3, maxDistance: number): CollisionHit | null {
    if (!this.loaded) return null;
    return raycastNed(this.root, origin, direction, maxDistance);
  }

  isCollisionReady(position: Vec3, radiusM?: number): boolean {
    return this.safety.isCollisionReady(position, radiusM);
  }

  clampToLoadedChunks(input: ClampMotionInput): ClampMotionResult {
    return this.safety.clampToLoadedChunks(input);
  }

  getStreamingHold(): StreamingHold {
    return this.safety.getStreamingHold();
  }
}
