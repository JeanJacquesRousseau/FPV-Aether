import * as THREE from "three";
import { geoToNed, headingDegToYawRad } from "../coords/geo";
import { createNedRenderRoot } from "../coords/nedRender";
import { GLTF_RENDER_BASIS } from "../physics/frames";
import { quatFromYaw } from "../physics/math";
import type { CollisionHit, GroundSample, NativeSweepHit, Vec3 } from "../physics/types";
import type { LocationDefinition, LocationSpawn } from "../data/locationsCatalog";
import { resolveSpawn } from "../data/locationsCatalog";
import { openDataAttributions } from "./attributions";
import { buildBvh, installBvh } from "./bvh";
import { raycastNedLocal } from "./nedCollision";
import { invalidateSphereSweepCache, sweepSphereRoot } from "./sphereSweep";
import { buildBuildingsMesh, buildTerrainSurfaces, type BuildingFootprint } from "./meshBuild";
import { isWaterSurface, WaterPolygonIndex, type WaterPolygon } from "./waterMask";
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

interface MapManifest {
  locationId: string;
  origin: { lat: number; lon: number; elevationM: number };
  chunkSizeM: number;
  terrain: { url: string };
  buildingsUrl: string;
  waterUrl?: string;
  chunks: Array<{ id: string; boundsLocal: [number, number, number, number] }>;
  landmarks?: Array<{ id: string; url: string; collisionUrl?: string }>;
}

export class GeodataWorld implements World {
  readonly kind = "geodata" as const;
  readonly renderBasis = GLTF_RENDER_BASIS;
  readonly id: string;
  private readonly location: LocationDefinition;
  private spawnId: string;
  private readonly nedRoot = createNedRenderRoot();
  private readonly visualRoot = new THREE.Group();
  private readonly collisionRoot = new THREE.Group();
  private readonly collisionNed = new THREE.Group();
  private grid: TerrainGrid | null = null;
  private buildings: BuildingFootprint[] = [];
  private waterPolygons: WaterPolygon[] = [];
  private waterIndex = new WaterPolygonIndex([]);
  /** Per 512 m chunk: 256 x 256 cells of 2 m. 0 = unknown, 1 = land, 2 = water. */
  private readonly environmentWater = new Map<number, Uint8Array>();
  private environmentWaterChunk = Number.NaN;
  private environmentWaterMask: Uint8Array | null = null;
  private environmentRevision = 0;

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
      this.waterPolygons = [];
      this.waterIndex = new WaterPolygonIndex([]);
      if (manifest.waterUrl) {
        try {
          const waterJson = (await fetchJson(manifest.waterUrl)) as { polygons?: WaterPolygon[] };
          this.waterPolygons = waterJson.polygons ?? [];
        } catch {
          this.waterPolygons = [];
        }
      }
      this.waterIndex = new WaterPolygonIndex(this.waterPolygons);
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
    this.collisionRoot.visible = false;
    this.collisionNed.name = "geodata-collision-ned";
    this.nedRoot.add(this.visualRoot, this.collisionRoot);
    this.nedRoot.updateMatrixWorld(true);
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
    this.collisionNed.clear();
    invalidateSphereSweepCache(this.collisionNed);
    this.nedRoot.clear();
    this.loadedChunks.clear();
    this.pendingChunks.clear();
    this.grid = null;
    this.buildings = [];
    this.waterPolygons = [];
    this.waterIndex = new WaterPolygonIndex([]);
    this.environmentWater.clear();
    this.environmentWaterChunk = Number.NaN;
    this.environmentWaterMask = null;
    this.environmentRevision++;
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

  openDataVisible(): boolean {
    const landmarkVisible = !this.landmark || this.landmark.lod.visible;
    return this.visualRoot.visible && landmarkVisible;
  }

  openDataMeshCounts(): { visible: number; total: number } {
    let visible = 0;
    let total = 0;
    const count = (root: THREE.Object3D) => {
      root.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        total += 1;
        let current: THREE.Object3D | null = obj;
        let shown = true;
        while (current) {
          if (!current.visible) {
            shown = false;
            break;
          }
          current = current.parent;
        }
        if (shown) visible += 1;
      });
    };
    count(this.visualRoot);
    if (this.landmark) count(this.landmark.lod);
    return { visible, total };
  }

  isLandmarkCollisionReady(): boolean {
    return this.location.id !== "mtl-olympic-stadium" || this.landmarkCollisionReady;
  }

  getGroundDown(north: number, east: number): number | null {
    const sample = this.sampleGround(north, east);
    return sample.loaded ? sample.down : null;
  }

  getGroundHeight(north: number, east: number): number {
    return this.getGroundDown(north, east) ?? 0;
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

  /**
   * Water surface altitude in the same frame as -position.z.
   * Null when this north/east is not water, so a horizontal mask alone cannot crash the craft.
   */
  waterLevelAt(north: number, east: number): number | null {
    const surface = this.getWaterSurfaceElevationM(north, east);
    if (surface === null) return null;
    const originElev = this.grid?.originElev ?? this.location.origin.elevationM;
    return surface - originElev;
  }

  /** Changes whenever the world or its collision chunks change. */
  getEnvironmentRevision(): number {
    return this.environmentRevision;
  }

  /**
   * Water surface for the environment, from a lazy 2 m mask per 512 m chunk.
   * Each cell is classified once at its centre from the map data. Only a new
   * water cell performs the original collision query, to retain bridges and roofs.
   */
  getEnvironmentWaterSurfaceElevationM(north: number, east: number): number | null {
    if (!this.grid || !Number.isFinite(north) || !Number.isFinite(east)) return null;
    const cn = Math.floor(north / 512), ce = Math.floor(east / 512);
    const k = (cn + 32768) * 65536 + (ce + 32768);
    let mask = this.environmentWaterMask;
    if (k !== this.environmentWaterChunk || mask === null) {
      const found = this.environmentWater.get(k);
      if (found) mask = found;
      else {
        mask = new Uint8Array(256 * 256);
        this.environmentWater.set(k, mask);
      }
      this.environmentWaterChunk = k;
      this.environmentWaterMask = mask;
    }
    const i = Math.min(255, Math.max(0, Math.floor((north - cn * 512) / 2)));
    const j = Math.min(255, Math.max(0, Math.floor((east - ce * 512) / 2)));
    const index = i * 256 + j;
    let value = mask[index]!;
    if (value === 0) {
      value = this.classifyEnvironmentWater(cn * 512 + i * 2 + 1, ce * 512 + j * 2 + 1);
      mask[index] = value;
    }
    return value === 2 ? 0 : null;
  }

  private invalidateEnvironmentWater(): void {
    this.environmentWater.clear();
    this.environmentWaterChunk = Number.NaN;
    this.environmentWaterMask = null;
    this.environmentRevision++;
  }

  private classifyEnvironmentWater(north: number, east: number): number {
    const grid = this.grid;
    if (!grid) return 1;
    const terrain = sampleTerrainHeight(grid, north, east);
    if (terrain === null || !this.isWaterAt(north, east, terrain)) return 1;
    // Only water cells need the original check for bridges, roofs or unloaded chunks.
    return this.getWaterSurfaceElevationM(north, east) === null ? 1 : 2;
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
    const elevationM = this.grid.originElev - terrain;
    const water = this.isWaterAt(north, east, elevationM);
    return { loaded: true, down: terrain, surface: water ? "water" : "terrain", water };
  }

  queryCollision(origin: Vec3, direction: Vec3, maxDistance: number): CollisionHit | null {
    const building = this.rayOpenData(origin, direction, maxDistance);
    const terrain = this.rayTerrain(origin, direction, maxDistance);
    const hit = building && terrain ? (building.distance <= terrain.distance ? building : terrain) : (building ?? terrain);
    return hit ? this.tagWaterHit(hit) : null;
  }

  sweepCollision(from: Vec3, to: Vec3, radius: number): NativeSweepHit | null {
    const hit = sweepSphereRoot(this.collisionNed, from, to, radius);
    if (!hit) return null;
    const tagged = this.tagWaterHit({
      point: hit.point,
      normal: hit.normal,
      distance: 0,
      surface: hit.surface,
    });
    return { ...hit, surface: tagged.surface };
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
    const sampledTerrainM = this.getTerrainElevationM(local.x, local.y);
    const mapsTerrainM = spawn.terrainElevationM ?? this.location.origin.elevationM;
    const terrainM = Number.isFinite(sampledTerrainM) ? sampledTerrainM : mapsTerrainM;
    const originElev = this.grid?.originElev ?? this.location.origin.elevationM;
    const ground = originElev - terrainM;
    const yawRad = headingDegToYawRad(spawn.headingDeg);
    if (spawn.id.startsWith("pp-malecon") || spawn.id === "pp-fortaleza-san-felipe") {
      const sampled = Number.isFinite(sampledTerrainM) ? sampledTerrainM.toFixed(2) : "unavailable";
      const mismatch =
        Number.isFinite(sampledTerrainM) && Math.abs(sampledTerrainM - mapsTerrainM) > 0.05
          ? ` terrainMismatchM=${(sampledTerrainM - mapsTerrainM).toFixed(2)}`
          : "";
      console.info(
        `[spawn] ${spawn.id} mapsTerrainM=${mapsTerrainM.toFixed(2)} sampledTerrainM=${sampled} aglM=${spawn.aglM} spawnElevationM=${(terrainM + spawn.aglM).toFixed(2)}${mismatch}`,
      );
    }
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
    const surfaces = buildTerrainSurfaces(this.grid, minN, minE, size, (north, east, elevationM) =>
      this.isWaterAt(north, east, elevationM),
    );
    if (surfaces.land) {
      surfaces.land.name = `terrain-${id}`;
      surfaces.land.userData.surface = "terrain";
      this.visualRoot.add(surfaces.land);
      const collisionTerrain = surfaces.land.clone();
      collisionTerrain.geometry = surfaces.land.geometry.clone();
      collisionTerrain.name = `collision-terrain-${id}`;
      collisionTerrain.userData.surface = "terrain";
      this.collisionRoot.add(collisionTerrain);
      this.addNedCollider(collisionTerrain);
    }
    if (surfaces.water) {
      surfaces.water.name = `water-${id}`;
      surfaces.water.userData.surface = "water";
      this.visualRoot.add(surfaces.water);
      const collisionWater = surfaces.water.clone();
      collisionWater.geometry = surfaces.water.geometry.clone();
      collisionWater.name = `collision-water-${id}`;
      collisionWater.userData.surface = "water";
      this.collisionRoot.add(collisionWater);
      this.addNedCollider(collisionWater);
    }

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
      this.addNedCollider(collision);
    }
    buildBvh(this.collisionRoot);
    buildBvh(this.collisionNed);
    this.nedRoot.updateMatrixWorld(true);
    this.collisionNed.updateMatrixWorld(true);
    invalidateSphereSweepCache(this.collisionNed);
    this.loadedChunks.add(id);
    this.invalidateEnvironmentWater();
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
          surface: this.isWaterAt(point.x, point.y, this.grid.originElev - ground) ? "water" : "terrain",
        };
      }
      prev = point;
      prevDown = ground;
    }
    return null;
  }

  private isWaterAt(north: number, east: number, elevationM: number): boolean {
    return isWaterSurface({
      elevationM,
      north,
      east,
      coastal: this.location.id === "cabarete" || this.location.id === "puerto-plata",
      polygons: this.waterPolygons,
      index: this.waterIndex,
    });
  }

  private tagWaterHit(hit: CollisionHit): CollisionHit {
    if (hit.surface === "building" || hit.surface === "landmark") return hit;
    if (!this.grid) return hit;
    const elevationM = this.grid.originElev - hit.point.z;
    if (this.isWaterAt(hit.point.x, hit.point.y, elevationM) || hit.surface === "water") {
      return { ...hit, surface: "water" };
    }
    return hit;
  }

  private addNedCollider(source: THREE.Object3D): void {
    source.updateMatrixWorld(true);
    source.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const geometry = obj.geometry.clone();
      const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(geometry, material);
      const base = obj.name || source.name;
      mesh.name = source.name.includes("olympic") || source.name.includes("landmark") ? `landmark-${base}` : base;
      mesh.userData.surface = obj.userData.surface ?? source.userData.surface;
      mesh.matrixAutoUpdate = false;
      mesh.matrix.identity();
      mesh.matrixWorld.identity();
      this.collisionNed.add(mesh);
    });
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
    return raycastNedLocal(this.collisionNed, origin, direction, maxDistance);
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
      this.addNedCollider(mount.collisionRoot);
      buildBvh(this.collisionNed);
      this.collisionNed.updateMatrixWorld(true);
      invalidateSphereSweepCache(this.collisionNed);
      this.nedRoot.updateMatrixWorld(true);
      this.landmarkCollisionReady = true;
      this.invalidateEnvironmentWater();
    } catch {
      this.landmark = null;
      this.landmarkCollisionReady = false;
    }
  }
}

function footprintInChunk(building: BuildingFootprint, minN: number, minE: number, size: number): boolean {
  return building.ring.some(([north, east]) => north >= minN && north < minN + size && east >= minE && east < minE + size);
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
