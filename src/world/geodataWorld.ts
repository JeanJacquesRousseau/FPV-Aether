import * as THREE from "three";
import { geoToNed, headingDegToYawRad } from "../coords/geo";
import { createNedRenderRoot } from "../coords/nedRender";
import { quatFromYaw } from "../physics/math";
import type { CollisionHit, GroundSample, Vec3 } from "../physics/types";
import type { LocationDefinition, LocationSpawn } from "../data/locationsCatalog";
import { resolveSpawn } from "../data/locationsCatalog";
import { openDataAttributions } from "./attributions";
import { buildBvh, installBvh } from "./bvh";
import { raycastNed } from "./nedCollision";
import {
  isOlympicLandmarkChunk,
  loadOlympicLandmark,
  shouldSuppressOlympicOsmBuilding,
  type OlympicLandmarkMount,
} from "./olympicLandmark";
import {
  CHUNK_SIZE_M,
  ChunkCollisionGate,
  chunkIdFor,
  chunksTouching,
  type ClampMotionInput,
  type ClampMotionResult,
  type StreamingHold,
} from "./streamingSafety";
import { decodeTerrainBin, sampleTerrainHeight, terrainDown, type TerrainGrid } from "./terrainGrid";
import type { SpawnPoint, World, WorldLoadContext, WorldLoadResult } from "./types";

interface BuildingFootprint {
  id: string;
  heightM: number;
  ring: Array<[number, number]>;
}

interface MapManifest {
  locationId: string;
  origin: { lat: number; lon: number; elevationM: number };
  chunkSizeM: number;
  terrain: { url: string };
  buildingsUrl: string;
  chunks: Array<{ id: string; boundsLocal: [number, number, number, number] }>;
  landmarks?: Array<{ id: string; url: string; collisionUrl?: string }>;
}

export class GeodataWorld implements World {
  readonly kind = "geodata" as const;
  readonly id: string;
  private readonly location: LocationDefinition;
  private spawnId: string;
  private readonly nedRoot = createNedRenderRoot();
  private readonly visualRoot = new THREE.Group();
  private readonly collisionRoot = new THREE.Group();
  private grid: TerrainGrid | null = null;
  private buildings: BuildingFootprint[] = [];
  private manifest: MapManifest | null = null;
  private readonly loadedChunks = new Set<string>();
  private readonly pendingChunks = new Set<string>();
  private gate: ChunkCollisionGate;
  private focus: Vec3 = { x: 0, y: 0, z: 0 };
  private landmark: OlympicLandmarkMount | null = null;
  private landmarkCollisionReady = false;

  constructor(location: LocationDefinition, spawnId?: string) {
    this.location = location;
    this.id = location.id;
    this.spawnId = spawnId ?? location.defaultSpawnId;
    this.gate = new ChunkCollisionGate((id) => this.isChunkCollisionLoaded(id));
  }

  async load(context: WorldLoadContext): Promise<WorldLoadResult> {
    installBvh();
    this.unload();
    if (this.location.kind !== "geodata" || this.location.origin.lat === null || this.location.origin.lon === null) {
      return { ok: false, fallbackReason: `${this.location.name} is missing a geodata origin.`, attributions: [] };
    }
    const manifestUrl = this.location.manifestUrl ?? `/maps/${this.location.id}/manifest.json`;
    try {
      const manifest = (await fetchJson(manifestUrl)) as MapManifest;
      const terrainBuf = await fetchBuffer(manifest.terrain.url);
      const buildingsJson = (await fetchJson(manifest.buildingsUrl)) as { buildings: BuildingFootprint[] };
      this.manifest = manifest;
      this.grid = decodeTerrainBin(terrainBuf);
      this.buildings = buildingsJson.buildings ?? [];
    } catch (error) {
      const message = error instanceof Error ? error.message : "open-data load failed";
      return {
        ok: false,
        fallbackReason: `${this.location.name} open-data map could not load (${message}).`,
        attributions: [],
      };
    }

    this.nedRoot.name = `geodata-${this.location.id}`;
    this.visualRoot.name = "geodata-visual";
    this.collisionRoot.name = "geodata-collision";
    this.nedRoot.add(this.visualRoot, this.collisionRoot);
    context.scene.add(this.nedRoot);

    if (this.location.id === "mtl-olympic-stadium") {
      await this.loadOlympicLandmarkSlot();
    }

    const spawn = this.spawnNed(resolveSpawn(this.location, this.spawnId));
    this.focus = spawn;
    this.ensureChunksAround(spawn, 0.2, true);

    const items = openDataAttributions(this.location.id);
    return {
      ok: true,
      fallbackReason: null,
      attributions: items.filter((item) => item.type === "text").map((item) => item.text),
      attributionItems: items,
    };
  }

  unload(): void {
    if (this.nedRoot.parent) this.nedRoot.parent.remove(this.nedRoot);
    disposeGroup(this.visualRoot);
    disposeGroup(this.collisionRoot);
    this.nedRoot.clear();
    this.loadedChunks.clear();
    this.pendingChunks.clear();
    this.grid = null;
    this.buildings = [];
    this.landmark = null;
    this.landmarkCollisionReady = false;
  }

  getSpawnPoints(): SpawnPoint[] {
    return this.location.spawns.map((spawn) => this.toSpawnPoint(spawn));
  }

  respawn(spawnId?: string): SpawnPoint {
    this.spawnId = spawnId ?? this.location.defaultSpawnId;
    const point = this.toSpawnPoint(resolveSpawn(this.location, this.spawnId));
    this.ensureChunksAround(point.position, 0.2, true);
    return point;
  }

  getRoot(): THREE.Object3D {
    return this.nedRoot;
  }

  update(camera: THREE.Camera): void {
    this.ensureChunksAround(this.focus, 0.2, false);
    this.landmark?.lod.update(camera);
  }

  setStreamingFocus(position: Vec3, _velocity: Vec3): void {
    this.focus = { ...position };
  }

  setOpenDataVisible(visible: boolean): void {
    this.visualRoot.visible = visible;
    if (this.landmark) this.landmark.lod.visible = visible;
  }

  isLandmarkCollisionReady(): boolean {
    return this.location.id !== "mtl-olympic-stadium" || this.landmarkCollisionReady;
  }

  getGroundDown(north: number, east: number): number | null {
    const sample = this.sampleGround(north, east);
    return sample.loaded ? sample.down : null;
  }

  /** Bare terrain, orthometric metres MSL. NaN when the grid is missing. */
  getTerrainElevationM(north: number, east: number): number {
    if (!this.grid) return NaN;
    return sampleTerrainHeight(this.grid, north, east) ?? NaN;
  }

  getWaterSurfaceElevationM(north: number, east: number): number | null {
    const sample = this.sampleGround(north, east);
    return sample.loaded && sample.water ? 0 : null;
  }

  /** Building footprints for environment shelter. Missing data means no sheltering. */
  listBuildings(): ReadonlyArray<{
    id: string;
    heightM: number;
    ring: Array<[number, number]>;
  }> {
    return this.buildings;
  }

  sampleGround(north: number, east: number): GroundSample {
    const id = chunkIdFor(north, east, this.manifest?.chunkSizeM ?? CHUNK_SIZE_M);
    if (!this.loadedChunks.has(id) || !this.grid) {
      return { loaded: false, down: null, surface: null, water: false };
    }
    const terrain = terrainDown(this.grid, north, east);
    if (terrain === null) return { loaded: false, down: null, surface: null, water: false };
    const hit = this.rayOpenData({ x: north, y: east, z: terrain - 400 }, { x: 0, y: 0, z: 1 }, 800);
    if (hit && hit.point.z < terrain - 0.05) {
      return {
        loaded: true,
        down: hit.point.z,
        surface: hit.surface ?? (this.landmarkCollisionReady ? "landmark" : "building"),
        water: false,
      };
    }
    const water = terrain > -0.4 && (this.location.id === "cabarete" || this.location.id === "puerto-plata") && terrainDown(this.grid, north, east)! > -0.2;
    return { loaded: true, down: terrain, surface: water ? "water" : "terrain", water };
  }

  queryCollision(origin: Vec3, direction: Vec3, maxDistance: number): CollisionHit | null {
    if (!this.gate.isCollisionReady(origin, 0.2)) return null;
    const building = this.rayOpenData(origin, direction, maxDistance);
    const terrain = this.rayTerrain(origin, direction, maxDistance);
    if (building && terrain) return building.distance <= terrain.distance ? building : terrain;
    return building ?? terrain;
  }

  isCollisionReady(position: Vec3, radiusM = 0.2): boolean {
    if (!this.landmarkChunksReady(position, radiusM)) return false;
    return this.gate.isCollisionReady(position, radiusM);
  }

  clampToLoadedChunks(input: ClampMotionInput): ClampMotionResult {
    return this.gate.clampToLoadedChunks(input);
  }

  getStreamingHold(): StreamingHold {
    return this.gate.getStreamingHold();
  }

  geoToLocal(lat: number, lon: number, heightM?: number): Vec3 {
    const origin = this.location.origin;
    if (origin.lat === null || origin.lon === null) return { x: 0, y: 0, z: 0 };
    return geoToNed(
      { lat: origin.lat, lon: origin.lon, elevationM: origin.elevationM },
      { lat, lon },
      heightM ?? origin.elevationM,
    );
  }

  private toSpawnPoint(spawn: LocationSpawn): SpawnPoint {
    const local =
      spawn.lat !== null && spawn.lon !== null
        ? this.geoToLocal(spawn.lat, spawn.lon, spawn.terrainElevationM ?? this.location.origin.elevationM)
        : { x: 0, y: 0, z: 0 };
    const ground = this.getGroundDown(local.x, local.y) ?? local.z;
    const yawRad = headingDegToYawRad(spawn.headingDeg);
    return {
      id: spawn.id,
      position: { x: local.x, y: local.y, z: ground - spawn.aglM },
      yawRad,
      orientation: quatFromYaw(yawRad),
    };
  }

  private spawnNed(spawn: LocationSpawn): Vec3 {
    return this.toSpawnPoint(spawn).position;
  }

  private ensureChunksAround(position: Vec3, radius: number, immediate: boolean): void {
    if (!this.grid || !this.manifest) return;
    const needed = new Set<string>();
    const ring = immediate ? 1 : 2;
    const size = this.manifest.chunkSizeM;
    const n0 = Math.floor((position.x - radius) / size) - ring;
    const n1 = Math.floor((position.x + radius) / size) + ring;
    const e0 = Math.floor((position.y - radius) / size) - ring;
    const e1 = Math.floor((position.y + radius) / size) + ring;
    for (let n = n0; n <= n1; n++) {
      for (let e = e0; e <= e1; e++) {
        needed.add(`${n}_${e}`);
      }
    }
    for (const id of needed) {
      if (this.loadedChunks.has(id) || this.pendingChunks.has(id)) continue;
      if (!this.chunkIntersectsMap(id)) {
        continue;
      }
      if (this.location.id === "mtl-olympic-stadium" && isOlympicLandmarkChunk(id) && !this.landmarkCollisionReady) {
        continue;
      }
      if (immediate) this.buildChunk(id);
      else {
        this.pendingChunks.add(id);
        queueMicrotask(() => {
          this.pendingChunks.delete(id);
          this.buildChunk(id);
        });
      }
    }
  }

  private chunkIntersectsMap(id: string): boolean {
    if (!this.grid) return false;
    const [ns, es] = id.split("_").map(Number);
    const size = this.manifest?.chunkSizeM ?? CHUNK_SIZE_M;
    const minN = (ns ?? 0) * size;
    const minE = (es ?? 0) * size;
    const maxN = minN + size;
    const maxE = minE + size;
    const mapMaxN = this.grid.minNorth + (this.grid.rows - 1) * this.grid.cellM;
    const mapMaxE = this.grid.minEast + (this.grid.cols - 1) * this.grid.cellM;
    return !(maxN < this.grid.minNorth || minN > mapMaxN || maxE < this.grid.minEast || minE > mapMaxE);
  }

  private buildChunk(id: string): void {
    if (!this.grid || this.loadedChunks.has(id)) return;
    const size = this.manifest?.chunkSizeM ?? CHUNK_SIZE_M;
    const [ns, es] = id.split("_").map(Number);
    const minN = (ns ?? 0) * size;
    const minE = (es ?? 0) * size;
    const terrain = buildTerrainChunk(this.grid, minN, minE, size);
    terrain.name = `terrain-${id}`;
    this.visualRoot.add(terrain);
    const collisionTerrain = terrain.clone();
    collisionTerrain.name = `collision-terrain-${id}`;
    this.collisionRoot.add(collisionTerrain);

    const buildings = this.buildings.filter((building) => {
      if (this.location.id === "mtl-olympic-stadium" && shouldSuppressOlympicOsmBuilding(building.id)) return false;
      return footprintInChunk(building, minN, minE, size);
    });
    if (buildings.length > 0) {
      const mesh = buildBuildingsMesh(buildings, this.grid);
      mesh.name = `buildings-${id}`;
      this.visualRoot.add(mesh);
      const collision = mesh.clone();
      collision.name = `collision-buildings-${id}`;
      this.collisionRoot.add(collision);
    }
    buildBvh(this.collisionRoot);
    this.loadedChunks.add(id);
  }

  private rayTerrain(origin: Vec3, direction: Vec3, maxDistance: number): CollisionHit | null {
    if (!this.grid) return null;
    const steps = Math.max(2, Math.ceil(maxDistance / 4));
    let prev = origin;
    let prevDown = terrainDown(this.grid, origin.x, origin.y);
    for (let i = 1; i <= steps; i++) {
      const t = (i / steps) * maxDistance;
      const point = {
        x: origin.x + direction.x * t,
        y: origin.y + direction.y * t,
        z: origin.z + direction.z * t,
      };
      const ground = terrainDown(this.grid, point.x, point.y);
      if (ground !== null && prevDown !== null && prev.z <= prevDown && point.z >= ground) {
        return {
          point: { x: point.x, y: point.y, z: ground },
          normal: { x: 0, y: 0, z: -1 },
          distance: t,
          surface: "terrain",
        };
      }
      prev = point;
      prevDown = ground;
    }
    return null;
  }

  private isChunkCollisionLoaded(id: string): boolean {
    if (this.location.id === "mtl-olympic-stadium" && isOlympicLandmarkChunk(id) && !this.landmarkCollisionReady) {
      return false;
    }
    return this.loadedChunks.has(id);
  }

  private landmarkChunksReady(position: Vec3, radiusM: number): boolean {
    if (this.location.id !== "mtl-olympic-stadium") return true;
    if (this.landmarkCollisionReady) return true;
    return !chunksTouching(position, radiusM).some((id) => isOlympicLandmarkChunk(id));
  }

  private rayOpenData(origin: Vec3, direction: Vec3, maxDistance: number): CollisionHit | null {
    const building = raycastNed(this.collisionRoot, origin, direction, maxDistance);
    const landmark = this.landmark
      ? raycastNed(this.landmark.collisionRoot, origin, direction, maxDistance)
      : null;
    if (building && landmark) {
      const nearer = building.distance <= landmark.distance ? building : landmark;
      return { ...nearer, surface: nearer === landmark ? "landmark" : "building" };
    }
    if (landmark) return { ...landmark, surface: "landmark" };
    if (building) return { ...building, surface: "building" };
    return null;
  }

  private async loadOlympicLandmarkSlot(): Promise<void> {
    this.landmarkCollisionReady = false;
    try {
      const height = this.grid ? (sampleTerrainHeight(this.grid, 0, 0) ?? this.location.origin.elevationM) : this.location.origin.elevationM;
      const offset = height - this.location.origin.elevationM;
      const mount = await loadOlympicLandmark(offset);
      this.landmark = mount;
      this.visualRoot.add(mount.lod);
      this.collisionRoot.add(mount.collisionRoot);
      this.landmarkCollisionReady = true;
    } catch {
      this.landmark = null;
      this.landmarkCollisionReady = false;
    }
  }
}

function footprintInChunk(building: BuildingFootprint, minN: number, minE: number, size: number): boolean {
  return building.ring.some(([north, east]) => north >= minN && north < minN + size && east >= minE && east < minE + size);
}

function buildTerrainChunk(grid: TerrainGrid, minN: number, minE: number, size: number): THREE.Mesh {
  const cell = grid.cellM;
  const cols = Math.ceil(size / cell) + 1;
  const rows = Math.ceil(size / cell) + 1;
  const positions: number[] = [];
  const indices: number[] = [];
  for (let r = 0; r < rows; r++) {
    const north = minN + r * cell;
    for (let c = 0; c < cols; c++) {
      const east = minE + c * cell;
      const height = sampleTerrainHeight(grid, north, east) ?? grid.originElev;
      positions.push(north, east, grid.originElev - height);
    }
  }
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const i = r * cols + c;
      indices.push(i, i + cols, i + 1, i + 1, i + cols, i + cols + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const material = new THREE.MeshStandardMaterial({ color: 0x6d7f58, roughness: 0.95, metalness: 0 });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  return mesh;
}

function buildBuildingsMesh(buildings: BuildingFootprint[], grid: TerrainGrid): THREE.Mesh {
  const positions: number[] = [];
  const indices: number[] = [];
  for (const building of buildings) {
    const ring = closeRing(building.ring);
    if (ring.length < 4) continue;
    const baseHeights = ring.map(([north, east]) => sampleTerrainHeight(grid, north, east) ?? grid.originElev);
    const ground = Math.min(...baseHeights);
    const baseDown = grid.originElev - ground;
    const roofDown = baseDown - building.heightM;
    const start = positions.length / 3;
    for (const [north, east] of ring) {
      positions.push(north, east, baseDown);
    }
    for (const [north, east] of ring) {
      positions.push(north, east, roofDown);
    }
    const n = ring.length;
    for (let i = 0; i < n - 1; i++) {
      const b0 = start + i;
      const b1 = start + i + 1;
      const t0 = start + n + i;
      const t1 = start + n + i + 1;
      indices.push(b0, b1, t1, b0, t1, t0);
    }
    for (let i = 1; i < n - 2; i++) {
      indices.push(start + n, start + n + i, start + n + i + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const material = new THREE.MeshStandardMaterial({ color: 0xb7aa98, roughness: 0.85, metalness: 0.02 });
  return new THREE.Mesh(geometry, material);
}

function closeRing(ring: Array<[number, number]>): Array<[number, number]> {
  if (ring.length === 0) return ring;
  const first = ring[0]!;
  const last = ring[ring.length - 1]!;
  if (first[0] === last[0] && first[1] === last[1]) return ring;
  return [...ring, first];
}

function assetUrl(path: string): string {
  if (/^https?:/.test(path)) return path;
  const base = typeof location !== "undefined" ? location.href : "http://localhost/";
  return new URL(path, base).toString();
}

async function fetchJson(url: string): Promise<unknown> {
  const response = await fetch(assetUrl(url));
  if (!response.ok) throw new Error(`${url} (${response.status})`);
  return response.json();
}

async function fetchBuffer(url: string): Promise<ArrayBuffer> {
  const response = await fetch(assetUrl(url));
  if (!response.ok) throw new Error(`${url} (${response.status})`);
  return response.arrayBuffer();
}

function disposeGroup(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.geometry.disposeBoundsTree?.();
    obj.geometry.dispose();
    const material = obj.material;
    if (Array.isArray(material)) material.forEach((item) => item.dispose());
    else material.dispose();
  });
  root.clear();
}
