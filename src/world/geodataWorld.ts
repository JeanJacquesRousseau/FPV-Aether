import * as THREE from "three";
import { geoToNed, headingDegToYawRad } from "../coords/geo";
import { createNedRenderRoot } from "../coords/nedRender";
import { GLTF_RENDER_BASIS } from "../physics/frames";
import { quatFromYaw } from "../physics/math";
import type { CollisionHit, GroundSample, SurfaceMaterial, SweepCollisionHit, Vec3 } from "../physics/types";
import { assetUrl } from "../assetUrl";
import type { LocationDefinition, LocationSpawn } from "../data/locationsCatalog";
import { resolveSpawn } from "../data/locationsCatalog";
import { RELEASE_PROFILE } from "../release/profile";
import { openDataAttributions } from "./attributions";
import { buildBvh, installBvh } from "./bvh";
import { raycastNedLocal } from "./nedCollision";
import { invalidateSphereSweepCache } from "./sphereSweep";
import { buildBuildingsMesh, buildTerrainSurfaces, type BuildingFootprint } from "./meshBuild";
import { isWaterSurface, WaterPolygonIndex, waterOuterRing, type WaterPolygon } from "./waterMask";
import { materialAtPoint, materialFromOsmTags, type SurfacePolygon, type SurfaceWay } from "./surfaceMaterial";
import { sweepNedLocal } from "./sweepCollision";
import {
  buildMaleconHero,
  decodeBackdrop,
  heroMaterialAt,
  type MaleconHeroData,
} from "./maleconHero";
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
import { MATERIAL_BY_ID } from "./materials";
import { sampleByteRaster, sampleFloatRaster, type RasterHeader } from "./rasterGrid";
import type { SpawnPoint, World, WorldLoadContext, WorldLoadResult } from "./types";

interface MapManifest {
  locationId: string;
  origin: { lat: number; lon: number; elevationM: number };
  chunkSizeM: number;
  buildingsUrl: string;
  waterUrl?: string;
  surfacesUrl?: string;
  heroUrl?: string;
  bounds?: { playable?: { ned?: { minNorth: number; maxNorth: number; minEast: number; maxEast: number } } };
  waterDepthUrl?: string;
  waterDepthHeaderUrl?: string;
  surfaceMaterialUrl?: string;
  surfaceMaterialHeaderUrl?: string;
  terrain: { url: string; backdropUrl?: string };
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
  private readonly collisionStructures = new THREE.Group();
  private grid: TerrainGrid | null = null;
  private backdrop: TerrainGrid | null = null;
  private buildings: BuildingFootprint[] = [];
  private waterPolygons: WaterPolygon[] = [];
  private waterIndex = new WaterPolygonIndex([]);
  private grassMap: THREE.Texture | null = null;
  private plasterMap: THREE.Texture | null = null;
  private dressWalls: ((root: THREE.Object3D, texture: THREE.Texture | null, originElev: number) => void) | null = null;
  private surfacePolygons: SurfacePolygon[] = [];
  private surfaceWays: SurfaceWay[] = [];
  private buildingCells = new Map<string, BuildingFootprint[]>();
  private hero: MaleconHeroData | null = null;
  private depthHeader: RasterHeader | null = null;
  private depthValues: Float32Array | null = null;
  private materialHeader: RasterHeader | null = null;
  private materialValues: Uint8Array | null = null;
  /** Per 512 m chunk: 256 x 256 cells of 2 m. 0 = unknown, 1 = land, 2 = water. */
  private readonly environmentWater = new Map<number, Uint8Array>();
  private environmentWaterChunk = Number.NaN;
  private environmentWaterMask: Uint8Array | null = null;
  private environmentRevision = 0;

  private manifest: MapManifest | null = null;
  private readonly loadedChunks = new Set<string>();
  private readonly pendingChunks = new Set<string>();
  /** Visual terrain band per chunk: 4 = near (1.25 m), 2 = mid (2.5 m), 1 = far (5 m). Collision stays on the 5 m grid. */
  private readonly visualLod = new Map<string, number>();
  /** Built visual terrain for a chunk band, reused when the camera returns to that band. */
  private readonly visualBandMeshes = new Map<string, { land: THREE.Mesh | null; water: THREE.Mesh | null }>();
  private gate: ChunkCollisionGate;
  private focus: Vec3 = { x: 0, y: 0, z: 0 };
  private lodFocus: Vec3 = { x: Number.POSITIVE_INFINITY, y: 0, z: 0 };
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
      this.indexBuildings();
      this.waterPolygons = [];
      this.waterIndex = new WaterPolygonIndex([]);
      this.surfacePolygons = [];
      this.surfaceWays = [];
      if (manifest.waterUrl) {
        const waterJson = (await fetchJson(manifest.waterUrl)) as { polygons?: WaterPolygon[] };
        this.waterPolygons = (waterJson.polygons ?? []).map((poly) => ({
          outer: waterOuterRing(poly),
          inners: poly.inners ?? [],
          ring: waterOuterRing(poly),
        }));
      }
      this.waterIndex = new WaterPolygonIndex(this.waterPolygons);
      this.carveWater();
      this.flattenSpawnPads();
      if (manifest.heroUrl) {
        this.hero = (await fetchJson(manifest.heroUrl)) as MaleconHeroData;
        this.hero.props = this.hero.props.filter(
          (prop) => !this.buildings.some((building) => pointInRingNed(prop.north, prop.east, building.ring)),
        );
      }
      if (manifest.waterDepthUrl && manifest.waterDepthHeaderUrl) {
        this.depthHeader = (await fetchJson(manifest.waterDepthHeaderUrl)) as RasterHeader;
        const depthBuf = await fetchBuffer(manifest.waterDepthUrl);
        this.depthValues = new Float32Array(depthBuf.slice(0));
      }
      if (manifest.surfaceMaterialUrl && manifest.surfaceMaterialHeaderUrl) {
        this.materialHeader = (await fetchJson(manifest.surfaceMaterialHeaderUrl)) as RasterHeader;
        const materialBuf = await fetchBuffer(manifest.surfaceMaterialUrl);
        this.materialValues = new Uint8Array(materialBuf.slice(0));
      }
      if (manifest.surfacesUrl) {
        const surfaces = (await fetchJson(manifest.surfacesUrl)) as {
          polygons?: SurfacePolygon[];
          ways?: SurfaceWay[];
        };
        this.surfacePolygons = surfaces.polygons ?? [];
        this.surfaceWays = surfaces.ways ?? [];
      }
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
    this.collisionStructures.name = "geodata-collision-structures";
    this.collisionNed.add(this.collisionStructures);
    this.nedRoot.add(this.visualRoot, this.collisionRoot);
    this.nedRoot.updateMatrixWorld(true);
    context.scene.add(this.nedRoot);

    if (this.location.id === "mtl-olympic-stadium") {
      await this.loadOlympicLandmarkSlot();
    }

    const spawn = this.spawnNed(resolveSpawn(this.location, this.spawnId));
    this.focus = spawn;
    this.ensureChunksAround(spawn, 0.2, true);
    if (this.hero && this.grid) {
      let backdrop = null;
      if (this.manifest?.terrain.backdropUrl) {
        backdrop = decodeBackdrop(await fetchBuffer(this.manifest.terrain.backdropUrl));
      }
      this.backdrop = backdrop;
      const bounds = this.manifest?.bounds?.playable?.ned;
      const built = buildMaleconHero(this.hero, this.grid, backdrop, bounds, (north, east) => this.waterIndex.contains(north, east));
      this.visualRoot.add(built.visual);
      const { dressMalecon, dressBuildingWalls } = await import("./maleconArt");
      const renderer = context.renderer as THREE.WebGLRenderer & {
        capabilities?: { getMaxAnisotropy?: () => number };
      };
      const maxAnisotropy = renderer.capabilities?.getMaxAnisotropy?.() ?? 8;
      const art = await dressMalecon(
        this.hero,
        this.grid,
        backdrop,
        (north, east) => this.waterIndex.contains(north, east),
        this.buildings,
        this.surfaceWays,
        maxAnisotropy,
      );
      this.plasterMap = (art.userData.plaster as THREE.Texture | null) ?? null;
      this.dressWalls = dressBuildingWalls;
      // Chunks streamed after this point are dressed in buildChunk. Initial chunks are already present.
      dressBuildingWalls(this.visualRoot, this.plasterMap, this.grid.originElev);
      this.grassMap = (art.userData.grass as THREE.Texture | null) ?? null;
      const hidden = (art.userData.hide as string[] | undefined) ?? [];
      built.visual.traverse((obj) => {
        if (hidden.includes(obj.name)) obj.visible = false;
      });
      this.visualRoot.add(art);
      this.visualRoot.traverse((obj) => {
        if (obj.name.startsWith("terrain-")) this.paintGrass(obj as THREE.Mesh);
      });
      for (const child of [...built.collision.children]) {
        this.collisionRoot.add(child);
        this.addNedCollider(child);
      }
      this.collisionRoot.visible = false;
      buildBvh(this.collisionRoot);
      buildBvh(this.collisionNed);
      buildBvh(this.collisionStructures);
      const sea = this.manifest?.bounds?.playable?.ned;
      if (sea && this.grid) this.visualRoot.add(openSeaPlane(sea, this.grid));
    }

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
    this.releaseVisualBandMeshes();
    disposeGroup(this.visualRoot);
    disposeGroup(this.collisionRoot);
    this.collisionNed.clear();
    this.collisionStructures.clear();
    this.collisionNed.add(this.collisionStructures);
    invalidateSphereSweepCache(this.collisionNed);
    this.nedRoot.clear();
    this.loadedChunks.clear();
    this.pendingChunks.clear();
    this.visualLod.clear();
    this.visualBandMeshes.clear();
    this.lodFocus = { x: Number.POSITIVE_INFINITY, y: 0, z: 0 };
    this.grid = null;
    this.backdrop = null;
    this.buildings = [];
    this.waterPolygons = [];
    this.waterIndex = new WaterPolygonIndex([]);
    this.surfacePolygons = [];
    this.surfaceWays = [];
    this.buildingCells.clear();
    this.hero = null;
    this.plasterMap = null;
    this.dressWalls = null;
    this.depthHeader = null;
    this.depthValues = null;
    this.materialHeader = null;
    this.materialValues = null;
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
    if (Math.hypot(this.focus.x - this.lodFocus.x, this.focus.y - this.lodFocus.y) > 40) {
      this.refreshVisualLod();
      this.lodFocus = { ...this.focus };
    }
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
    const dem = sampleTerrainHeight(this.grid, north, east);
    if (dem !== null) return dem;
    return this.backdropHeight(north, east) ?? NaN;
  }

  /** Metres positive down from sea level 0 m. Land and the coastline read as 0. */
  getWaterDepth(north: number, east: number): number | null {
    if (!this.depthHeader || !this.depthValues) return null;
    return sampleFloatRaster(this.depthHeader, this.depthValues, north, east);
  }

  getSurfaceMaterial(north: number, east: number): SurfaceMaterial | null {
    if (!this.materialHeader || !this.materialValues) return null;
    const id = sampleByteRaster(this.materialHeader, this.materialValues, north, east);
    if (id === null) return null;
    return MATERIAL_BY_ID[id] ?? null;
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

  private paintGrass(mesh: THREE.Mesh): void {
    if (!this.grassMap) return;
    const material = mesh.material;
    if (!(material instanceof THREE.MeshStandardMaterial)) return;
    const map = this.grassMap.clone();
    map.wrapS = THREE.RepeatWrapping;
    map.wrapT = THREE.RepeatWrapping;
    map.repeat.set(1, 1);
    map.needsUpdate = true;
    material.map = map;
    material.color.set(0x9ed36a);
    material.needsUpdate = true;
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
    const terrain = sampleTerrainHeight(grid, north, east) ?? this.backdropHeight(north, east);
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
    if (this.openSea(north, east)) {
      return { loaded: true, down: this.grid!.originElev, surface: "water", water: true, material: "water" };
    }
    if (this.outsideDem(north, east)) {
      const height = this.renderedBackdropHeight(north, east);
      if (height === null || !this.grid) return { loaded: false, down: null, surface: null, water: false };
      return { loaded: true, down: this.grid.originElev - height, surface: "terrain", water: false, material: "grass" };
    }
    if (!this.loadedChunks.has(id) || !this.grid) {
      return { loaded: false, down: null, surface: null, water: false };
    }
    const terrain = terrainDown(this.grid, north, east);
    if (terrain === null) return { loaded: false, down: null, surface: null, water: false };
    const hit = this.rayOpenData({ x: north, y: east, z: terrain - 400 }, { x: 0, y: 0, z: 1 }, 800, true);
    const roofOrWall = hit && hit.surface !== "water" && hit.surface !== "terrain" && hit.point.z < terrain - 0.05;
    if (roofOrWall && hit) {
      return {
        loaded: true,
        down: hit.point.z,
        surface: hit.surface ?? "building",
        water: false,
        material: hit.surface === "landmark" ? "concrete" : hit.material ?? "concrete",
      };
    }
    const elevationM = this.grid.originElev - terrain;
    const water = this.isWaterAt(north, east, elevationM);
    if (water) {
      return { loaded: true, down: this.grid.originElev, surface: "water", water: true, material: "water" };
    }
    const material = this.hero ? heroMaterialAt(this.hero, north, east, false) : "grass";
    return { loaded: true, down: terrain, surface: "terrain", water: false, material };
  }

  queryCollision(origin: Vec3, direction: Vec3, maxDistance: number): CollisionHit | null {
    // Ground height comes from the same bilinear heightfield as sampleGround.
    // The 20 m terrain mesh is two planes per cell, so a mesh ray can differ
    // from that sampler by more than 0.10 m even on open terrain.
    const building = this.rayOpenData(origin, direction, maxDistance, true);
    const water = this.rayWater(origin, direction, maxDistance);
    const terrain = this.rayTerrain(origin, direction, maxDistance);
    const terrainInWater =
      terrain && this.grid
        ? this.isWaterAt(terrain.point.x, terrain.point.y, this.grid.originElev - terrain.point.z)
        : false;
    const solidTerrain = terrainInWater ? null : terrain;
    const ground = water && solidTerrain ? (water.distance <= solidTerrain.distance ? water : solidTerrain) : (water ?? solidTerrain);
    const hit = building && ground ? (building.distance <= ground.distance ? building : ground) : (building ?? ground);
    return hit ? this.decorateHit(hit) : null;
  }

  sweepCollision(from: Vec3, to: Vec3, radius: number): SweepCollisionHit {
    const structures = sweepNedLocal(this.collisionStructures, from, to, radius);
    const ground = this.sweepGround(from, to, radius);
    const sweep = structures.hit && (!ground.hit || structures.toi <= ground.toi) ? structures : ground;
    if (!sweep.hit) return sweep;
    if (sweep.material === "water") return sweep;
    const elevationM = this.grid ? this.grid.originElev - sweep.point.z : 0;
    if (this.isWaterAt(sweep.point.x, sweep.point.y, elevationM) && sweep.material !== "concrete") {
      return { ...sweep, material: "water" };
    }
    if (this.hero && sweep.material !== "concrete") {
      return { ...sweep, material: heroMaterialAt(this.hero, sweep.point.x, sweep.point.y, false) };
    }
    return sweep;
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

  private visualBand(id: string): number {
    if (!this.manifest) return 1;
    const size = this.manifest.chunkSizeM;
    const [ns, es] = id.split("_").map(Number);
    const centreN = (ns ?? 0) * size + size / 2;
    const centreE = (es ?? 0) * size + size / 2;
    const dist = Math.hypot(centreN - this.focus.x, centreE - this.focus.y);
    // Near chunks stay on the 1.25 m grid so the rendered shore stays within 0.1 m of the heightfield.
    if (dist < 300) return 4;
    if (dist < 520) return 2;
    return 1;
  }

  private buildVisualSurfaces(
    id: string,
    minN: number,
    minE: number,
    size: number,
    waterAt: (north: number, east: number, elevationM: number) => boolean,
    band: number,
  ): { land: THREE.Mesh | null; water: THREE.Mesh | null } {
    const divisor = band >= 4 ? 4 : band >= 2 ? 2 : 1;
    const surfaces = buildTerrainSurfaces(this.grid!, minN, minE, size, waterAt, divisor, {
      mixedDepth: band >= 4 ? 2 : band >= 2 ? 2 : 1,
      bentDepth: band >= 4 ? 1 : band >= 2 ? 1 : 0,
    });
    if (surfaces.land) {
      surfaces.land.name = `terrain-${id}`;
      surfaces.land.userData.surface = "terrain";
      this.paintGrass(surfaces.land);
    }
    if (surfaces.water) {
      surfaces.water.name = `water-${id}`;
      surfaces.water.userData.surface = "water";
      surfaces.water.userData.material = "water";
    }
    return surfaces;
  }

  private visualBandKey(id: string, band: number): string {
    return `${id}:${band}`;
  }

  private cachedVisualSurfaces(
    id: string,
    minN: number,
    minE: number,
    size: number,
    waterAt: (north: number, east: number, elevationM: number) => boolean,
    band: number,
  ): { land: THREE.Mesh | null; water: THREE.Mesh | null } {
    const key = this.visualBandKey(id, band);
    const cached = this.visualBandMeshes.get(key);
    if (cached) return cached;
    const surfaces = this.buildVisualSurfaces(id, minN, minE, size, waterAt, band);
    this.visualBandMeshes.set(key, surfaces);
    return surfaces;
  }

  private releaseVisualBandMeshes(): void {
    for (const surfaces of this.visualBandMeshes.values()) {
      for (const mesh of [surfaces.land, surfaces.water]) {
        if (!mesh) continue;
        mesh.removeFromParent();
        mesh.geometry.dispose();
        const material = mesh.material;
        if (Array.isArray(material)) material.forEach((item) => item.dispose());
        else material.dispose();
      }
    }
    this.visualBandMeshes.clear();
  }

  private refreshVisualLod(): void {
    if (!this.grid || !this.manifest || !this.hero) return;
    const size = this.manifest.chunkSizeM;
    const waterAt = (north: number, east: number, elevationM: number) =>
      this.location.id === "puerto-plata" ? elevationM <= 0.25 && this.isWaterAt(north, east, elevationM) : this.isWaterAt(north, east, elevationM);
    for (const id of this.loadedChunks) {
      const band = this.visualBand(id);
      if (this.visualLod.get(id) === band) continue;
      const [ns, es] = id.split("_").map(Number);
      const minN = (ns ?? 0) * size;
      const minE = (es ?? 0) * size;
      for (const name of [`terrain-${id}`, `water-${id}`]) {
        const previous = this.visualRoot.getObjectByName(name);
        if (previous) this.visualRoot.remove(previous);
      }
      const surfaces = this.cachedVisualSurfaces(id, minN, minE, size, waterAt, band);
      if (surfaces.land) this.visualRoot.add(surfaces.land);
      if (surfaces.water) this.visualRoot.add(surfaces.water);
      this.visualLod.set(id, band);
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
    // The OSM water polygon covers parts of the raised shore. Keep those cells as land
    // when the heightfield stands above the coastal water cut.
    const waterAt = (north: number, east: number, elevationM: number) =>
      this.location.id === "puerto-plata" ? elevationM <= 0.25 && this.isWaterAt(north, east, elevationM) : this.isWaterAt(north, east, elevationM);
    const band = this.visualBand(id);
    this.visualLod.set(id, band);
    const surfaces = this.cachedVisualSurfaces(id, minN, minE, size, waterAt, band);
    const collisionSurfaces = buildTerrainSurfaces(this.grid, minN, minE, size, waterAt, 1);
    if (surfaces.land) {
      this.visualRoot.add(surfaces.land);
      const collisionTerrain = (collisionSurfaces.land ?? surfaces.land).clone();
      collisionTerrain.geometry = (collisionSurfaces.land ?? surfaces.land).geometry.clone();
      collisionTerrain.name = `collision-terrain-${id}`;
      collisionTerrain.userData.surface = "terrain";
      collisionTerrain.userData.material = "grass";
      this.collisionRoot.add(collisionTerrain);
      this.addNedCollider(collisionTerrain);
    }
    if (surfaces.water) {
      this.visualRoot.add(surfaces.water);
      const collisionWater = (collisionSurfaces.water ?? surfaces.water).clone();
      collisionWater.geometry = (collisionSurfaces.water ?? surfaces.water).geometry.clone();
      collisionWater.name = `collision-water-${id}`;
      collisionWater.userData.surface = "water";
      collisionWater.userData.material = "water";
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
      // Lighthouse and fort views stream these chunks after the first dress pass.
      if (this.dressWalls && this.grid) this.dressWalls(mesh, this.plasterMap, this.grid.originElev);
      const collision = mesh.clone();
      collision.name = `collision-buildings-${id}`;
      this.collisionRoot.add(collision);
      this.addNedCollider(collision);
    }
    buildBvh(this.collisionRoot);
    buildBvh(this.collisionNed);
    buildBvh(this.collisionStructures);
    this.nedRoot.updateMatrixWorld(true);
    this.collisionNed.updateMatrixWorld(true);
    invalidateSphereSweepCache(this.collisionNed);
    this.loadedChunks.add(id);
    this.invalidateEnvironmentWater();
  }

  private rayTerrain(origin: Vec3, direction: Vec3, maxDistance: number): CollisionHit | null {
    if (!this.grid) return null;
    const length = Math.hypot(direction.x, direction.y, direction.z);
    if (length < 1e-12) return null;
    const dir = { x: direction.x / length, y: direction.y / length, z: direction.z / length };
    if (Math.abs(dir.x) < 1e-8 && Math.abs(dir.y) < 1e-8 && dir.z > 0) {
      const ground = this.groundDownAt(origin.x, origin.y);
      if (ground === null || origin.z > ground) return null;
      const distance = ground - origin.z;
      if (distance > maxDistance) return null;
      return {
        point: { x: origin.x, y: origin.y, z: ground },
        normal: { x: 0, y: 0, z: -1 },
        distance,
        surface: this.isWaterAt(origin.x, origin.y, this.grid.originElev - ground) ? "water" : "terrain",
      };
    }
    const steps = Math.max(2, Math.ceil(maxDistance / 2));
    let prevT = 0;
    let prev = origin;
    let prevDown = this.groundDownAt(origin.x, origin.y);
    if (prevDown !== null && origin.z >= prevDown) {
      return {
        point: { x: origin.x, y: origin.y, z: prevDown },
        normal: { x: 0, y: 0, z: -1 },
        distance: 0,
        surface: "terrain",
      };
    }
    for (let i = 1; i <= steps; i++) {
      const t = (i / steps) * maxDistance;
      const point = {
        x: origin.x + dir.x * t,
        y: origin.y + dir.y * t,
        z: origin.z + dir.z * t,
      };
      const ground = this.groundDownAt(point.x, point.y);
      if (ground !== null && prevDown !== null && prev.z < prevDown && point.z >= ground) {
        let lo = prevT;
        let hi = t;
        for (let step = 0; step < 18; step++) {
          const mid = (lo + hi) / 2;
          const sample = {
            x: origin.x + dir.x * mid,
            y: origin.y + dir.y * mid,
            z: origin.z + dir.z * mid,
          };
          const midGround = this.groundDownAt(sample.x, sample.y);
          if (midGround !== null && sample.z >= midGround) hi = mid;
          else lo = mid;
        }
        const hitPoint = {
          x: origin.x + dir.x * hi,
          y: origin.y + dir.y * hi,
          z: origin.z + dir.z * hi,
        };
        const hitGround = this.groundDownAt(hitPoint.x, hitPoint.y) ?? hitPoint.z;
        return {
          point: { x: hitPoint.x, y: hitPoint.y, z: hitGround },
          normal: { x: 0, y: 0, z: -1 },
          distance: hi,
          surface: "terrain",
        };
      }
      prevT = t;
      prev = point;
      prevDown = ground;
    }
    return null;
  }

  private rayWater(origin: Vec3, direction: Vec3, maxDistance: number): CollisionHit | null {
    if (!this.grid) return null;
    const length = Math.hypot(direction.x, direction.y, direction.z);
    if (length < 1e-12) return null;
    const dir = { x: direction.x / length, y: direction.y / length, z: direction.z / length };
    const seaDown = this.grid.originElev;
    if (Math.abs(dir.z) < 1e-8) return null;
    const distance = (seaDown - origin.z) / dir.z;
    if (distance < 0 || distance > maxDistance) return null;
    const point = {
      x: origin.x + dir.x * distance,
      y: origin.y + dir.y * distance,
      z: seaDown,
    };
    const terrain = this.groundDownAt(point.x, point.y);
    const elevationM = terrain === null ? 0 : this.grid.originElev - terrain;
    if (!this.isWaterAt(point.x, point.y, elevationM)) return null;
    return {
      point,
      normal: { x: 0, y: 0, z: -1 },
      distance,
      surface: "water",
      material: "water",
    };
  }

  private surfaceDown(north: number, east: number): number | null {
    if (!this.grid) return null;
    if (this.openSea(north, east)) return this.grid.originElev;
    const terrain = this.groundDownAt(north, east);
    if (terrain === null) return null;
    const elevationM = this.grid.originElev - terrain;
    return this.isWaterAt(north, east, elevationM) ? this.grid.originElev : terrain;
  }

  private waterElevation(north: number, east: number): number {
    if (!this.grid) return 0;
    const terrain = this.groundDownAt(north, east);
    return terrain === null ? 0 : this.grid.originElev - terrain;
  }

  private sweepGround(from: Vec3, to: Vec3, radius: number): SweepCollisionHit {
    const miss: SweepCollisionHit = {
      hit: false,
      toi: 1,
      point: { x: 0, y: 0, z: 0 },
      normal: { x: 0, y: 0, z: -1 },
      material: "grass",
      startedInside: false,
    };
    if (!this.grid) return miss;
    const delta = { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z };
    const length = Math.hypot(delta.x, delta.y, delta.z);
    const steps = Math.max(2, Math.ceil(length / 0.25));
    const contact = (toi: number) => {
      const point = {
        x: from.x + delta.x * toi,
        y: from.y + delta.y * toi,
        z: from.z + delta.z * toi,
      };
      const ground = this.surfaceDown(point.x, point.y);
      return ground !== null && point.z + radius >= ground - 1e-4 ? ground : null;
    };
    const startGround = contact(0);
    if (startGround !== null) {
      return {
        hit: true,
        toi: 0,
        point: { x: from.x, y: from.y, z: startGround },
        normal: { x: 0, y: 0, z: -1 },
        material: this.isWaterAt(from.x, from.y, this.waterElevation(from.x, from.y)) ? "water" : "grass",
        startedInside: true,
      };
    }
    let prev = 0;
    for (let i = 1; i <= steps; i++) {
      const toi = i / steps;
      if (contact(toi) === null) {
        prev = toi;
        continue;
      }
      let lo = prev;
      let hi = toi;
      for (let step = 0; step < 16; step++) {
        const mid = (lo + hi) / 2;
        if (contact(mid) === null) lo = mid;
        else hi = mid;
      }
      const point = { x: from.x + delta.x * hi, y: from.y + delta.y * hi, z: from.z + delta.z * hi };
      const ground = this.surfaceDown(point.x, point.y) ?? point.z;
      const water = this.isWaterAt(point.x, point.y, this.waterElevation(point.x, point.y));
      return {
        hit: true,
        toi: hi,
        point: { x: point.x, y: point.y, z: ground },
        normal: { x: 0, y: 0, z: -1 },
        material: water ? "water" : this.hero ? heroMaterialAt(this.hero, point.x, point.y, false) : "grass",
        startedInside: false,
      };
    }
    return miss;
  }

  /**
   * Level a pad under each release spawn. The 5 m grid needs the supporting
   * vertices held flat so a 1 m neighbourhood stays within 0.5°.
   */
  private flattenSpawnPads(): void {
    if (this.location.id !== "puerto-plata" || !this.grid) return;
    const grid = this.grid;
    const origin = this.location.origin;
    if (origin.lat === null || origin.lon === null) return;
    for (const spawn of RELEASE_PROFILE.spawns) {
      const ned = geoToNed({ lat: origin.lat, lon: origin.lon, elevationM: origin.elevationM }, { lat: spawn.lat, lon: spawn.lon });
      const height = sampleTerrainHeight(grid, ned.x, ned.y);
      if (height === null) continue;
      const radius = 8;
      for (let row = 0; row < grid.rows; row++) {
        const north = grid.minNorth + row * grid.cellM;
        if (Math.abs(north - ned.x) > radius + grid.cellM) continue;
        for (let col = 0; col < grid.cols; col++) {
          const east = grid.minEast + col * grid.cellM;
          if (Math.hypot(north - ned.x, east - ned.y) > radius) continue;
          grid.heights[row * grid.cols + col] = height;
        }
      }
    }
  }

  /** Keep the seabed below sea level so the water surface stays the contact plane. */
  private carveWater(): void {
    if (this.location.id !== "puerto-plata" && this.location.id !== "cabarete") return;
    if (!this.grid) return;
    const grid = this.grid;
    const wet = new Uint8Array(grid.rows * grid.cols);
    for (let row = 0; row < grid.rows; row++) {
      const north = grid.minNorth + row * grid.cellM;
      for (let col = 0; col < grid.cols; col++) {
        const east = grid.minEast + col * grid.cellM;
        const index = row * grid.cols + col;
        if (!this.waterIndex.contains(north, east)) continue;
        wet[index] = 1;
        const height = grid.heights[index] ?? grid.originElev;
        if (height > -0.5) grid.heights[index] = -0.5;
      }
    }
    this.flattenCoastalLand(wet);
  }

  /** Land within 12 m of the water polygon stays between 0 and 3 m. */
  private flattenCoastalLand(wet: Uint8Array): void {
    if (this.location.id !== "puerto-plata" || !this.grid) return;
    const grid = this.grid;
    const queue: number[] = [];
    for (let index = 0; index < wet.length; index++) {
      if (wet[index]) queue.push(index);
    }
    const step = Math.max(1, Math.round(grid.cellM));
    const limit = Math.ceil(12 / step);
    const dist = new Int16Array(grid.rows * grid.cols);
    dist.fill(-1);
    for (const index of queue) dist[index] = 0;
    for (let head = 0; head < queue.length; head++) {
      const index = queue[head]!;
      const d = dist[index]!;
      if (d >= limit) continue;
      const row = Math.floor(index / grid.cols);
      const col = index - row * grid.cols;
      for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const rr = row + dr;
        const cc = col + dc;
        if (rr < 0 || cc < 0 || rr >= grid.rows || cc >= grid.cols) continue;
        const next = rr * grid.cols + cc;
        if (dist[next]! >= 0) continue;
        dist[next] = d + 1;
        queue.push(next);
      }
    }
    for (let row = 0; row < grid.rows; row++) {
      const north = grid.minNorth + row * grid.cellM;
      for (let col = 0; col < grid.cols; col++) {
        const east = grid.minEast + col * grid.cellM;
        const index = row * grid.cols + col;
        if (dist[index]! < 0 || dist[index] === 0) continue;
        // The fort sits near the coast. Keep its pad so the raised roof stays on the platform.
        if (Math.hypot(north + 6.5, east - 15.6) < 80) continue;
        const height = grid.heights[index] ?? grid.originElev;
        grid.heights[index] = Math.min(3, Math.max(0, height));
      }
    }
  }

  private outsideDem(north: number, east: number): boolean {
    if (this.location.id !== "puerto-plata" || !this.grid) return false;
    return sampleTerrainHeight(this.grid, north, east) === null;
  }

  private backdropHeight(north: number, east: number): number | null {
    if (!this.backdrop) return null;
    return sampleTerrainHeight(this.backdrop, north, east);
  }

  /**
   * Height of the rendered backdrop triangle. Outside the DEM this is the ground
   * the drone sees, so collision uses the same surface.
   */
  private renderedBackdropHeight(north: number, east: number): number | null {
    const backdrop = this.backdrop;
    if (!backdrop) return this.backdropHeight(north, east);
    const step = 2;
    const cell = backdrop.cellM * step;
    const cols = Math.floor((backdrop.cols - 1) / step) + 1;
    const rows = Math.floor((backdrop.rows - 1) / step) + 1;
    const u = (east - backdrop.minEast) / cell;
    const v = (north - backdrop.minNorth) / cell;
    if (u < 0 || v < 0 || u > cols - 1 || v > rows - 1) return this.backdropHeight(north, east);
    const c0 = Math.min(cols - 2, Math.floor(u));
    const r0 = Math.min(rows - 2, Math.floor(v));
    const tx = u - c0;
    const ty = v - r0;
    const wet = (row: number, col: number) =>
      this.waterIndex.contains(backdrop.minNorth + row * cell, backdrop.minEast + col * cell);
    const playable = this.manifest?.bounds?.playable?.ned;
    const heightAt = (row: number, col: number) => {
      const north = backdrop.minNorth + row * cell;
      const east = backdrop.minEast + col * cell;
      const height = sampleTerrainHeight(backdrop, north, east) ?? 0;
      const insidePlayable =
        !!playable &&
        north >= playable.minNorth &&
        north <= playable.maxNorth &&
        east >= playable.minEast &&
        east <= playable.maxEast;
      const local = insidePlayable && this.grid ? sampleTerrainHeight(this.grid, north, east) : null;
      // Same drop as buildMaleconHero: inside the DEM the coarse mesh sits 1.5 m under the playable surface.
      let drawn = local === null ? height : Math.min(height, local, local <= 0.2 ? -0.4 : local) - 1.5;
      if (wet(row, col)) drawn = Math.min(drawn, -0.6);
      return drawn;
    };
    const h00 = heightAt(r0, c0);
    const h10 = heightAt(r0, c0 + 1);
    const h01 = heightAt(r0 + 1, c0);
    const h11 = heightAt(r0 + 1, c0 + 1);
    const first = tx + ty <= 1;
    const corners = first ? [wet(r0, c0), wet(r0, c0 + 1), wet(r0 + 1, c0)] : [wet(r0, c0 + 1), wet(r0 + 1, c0 + 1), wet(r0 + 1, c0)];
    const centreN = backdrop.minNorth + (r0 + (first ? 1 / 3 : 2 / 3)) * cell;
    const centreE = backdrop.minEast + (c0 + (first ? 1 / 3 : 2 / 3)) * cell;
    // buildMaleconHero drops every corner of a water-touching triangle to -0.6 m.
    if (corners.some(Boolean) || this.waterIndex.contains(centreN, centreE)) return -0.6;
    // Same split as buildMaleconHero: (i, i+1, i+cols) and (i+1, i+cols+1, i+cols).
    if (first) return h00 * (1 - tx - ty) + h10 * tx + h01 * ty;
    return h10 * (1 - ty) + h11 * (tx + ty - 1) + h01 * (1 - tx);
  }

  private groundDownAt(north: number, east: number): number | null {
    if (!this.grid) return null;
    const dem = terrainDown(this.grid, north, east);
    if (dem !== null) return dem;
    if (!this.outsideDem(north, east)) return null;
    if (this.openSea(north, east)) return this.grid.originElev;
    const height = this.renderedBackdropHeight(north, east);
    return height === null ? null : this.grid.originElev - height;
  }

  /** Outside the DEM, sea is only backdrop at or below 0 m, or a mapped water cell. */
  private openSea(north: number, east: number): boolean {
    if (!this.outsideDem(north, east)) return false;
    if (this.waterIndex.contains(north, east)) return true;
    const height = this.backdropHeight(north, east);
    return height === null || height <= 0;
  }

  private isWaterAt(north: number, east: number, elevationM: number): boolean {
    if (this.openSea(north, east)) return true;
    return isWaterSurface({
      elevationM,
      north,
      east,
      coastal: this.location.id === "cabarete" || this.location.id === "puerto-plata",
      polygons: this.waterPolygons,
      index: this.waterIndex,
    });
  }

  private decorateHit(hit: CollisionHit): CollisionHit {
    if (hit.surface === "building") {
      return { ...hit, material: this.buildingMaterialAt(hit.point.x, hit.point.y) };
    }
    if (hit.surface === "landmark") {
      return { ...hit, material: "concrete" };
    }
    if (!this.grid) return { ...hit, material: hit.material ?? "grass" };
    // Use the same heightfield elevation as sampleGround so coastal sea-level
    // classification cannot disagree with a mesh hit that sits a few centimetres off.
    const terrain = this.groundDownAt(hit.point.x, hit.point.y);
    const elevationM = terrain === null ? this.grid.originElev - hit.point.z : this.grid.originElev - terrain;
    // Water classification uses the grid index only. The water mesh stays tagged
    // surface='water', but a mesh hit is not a second classification path.
    if (this.isWaterAt(hit.point.x, hit.point.y, elevationM)) {
      return { ...hit, surface: "water", material: "water" };
    }
    const material = this.hero
      ? heroMaterialAt(this.hero, hit.point.x, hit.point.y, false)
      : materialAtPoint(hit.point.x, hit.point.y, this.surfacePolygons, this.surfaceWays, "grass");
    return { ...hit, surface: hit.surface === "water" ? "terrain" : hit.surface, material };
  }

  private indexBuildings(): void {
    this.buildingCells.clear();
    for (const building of this.buildings) {
      const keys = new Set<string>();
      let minN = Infinity;
      let maxN = -Infinity;
      let minE = Infinity;
      let maxE = -Infinity;
      for (const [north, east] of building.ring) {
        minN = Math.min(minN, north);
        maxN = Math.max(maxN, north);
        minE = Math.min(minE, east);
        maxE = Math.max(maxE, east);
      }
      for (let n = Math.floor(minN / 64); n <= Math.floor(maxN / 64); n++) {
        for (let e = Math.floor(minE / 64); e <= Math.floor(maxE / 64); e++) {
          keys.add(`${n}_${e}`);
        }
      }
      for (const key of keys) {
        const cell = this.buildingCells.get(key) ?? [];
        cell.push(building);
        this.buildingCells.set(key, cell);
      }
    }
  }

  private buildingMaterialAt(north: number, east: number): SurfaceMaterial {
    const cell = this.buildingCells.get(`${Math.floor(north / 64)}_${Math.floor(east / 64)}`) ?? [];
    for (const building of cell) {
      if (pointInRingNed(north, east, building.ring)) {
        return building.material ?? materialFromOsmTags(building.tags, "building");
      }
    }
    return "concrete";
  }

  private addNedCollider(source: THREE.Object3D): void {
    source.updateMatrixWorld(true);
    source.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const geometry = obj.geometry.clone();
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      if (!geometry.boundingSphere) geometry.computeBoundingSphere();
      const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
      const mesh =
        obj instanceof THREE.InstancedMesh
          ? new THREE.InstancedMesh(geometry, material, obj.count)
          : new THREE.Mesh(geometry, material);
      if (obj instanceof THREE.InstancedMesh && mesh instanceof THREE.InstancedMesh) {
        mesh.instanceMatrix.copy(obj.instanceMatrix);
      }
      const base = obj.name || source.name;
      mesh.name = source.name.includes("olympic") || source.name.includes("landmark") ? `landmark-${base}` : base;
      mesh.userData.surface = obj.userData.surface ?? source.userData.surface;
      mesh.userData.material =
        obj.userData.material ??
        source.userData.material ??
        (mesh.userData.surface === "water"
          ? "water"
          : mesh.name.includes("landmark")
            ? "concrete"
            : mesh.userData.surface === "building"
              ? "concrete"
              : "grass");
      mesh.matrixAutoUpdate = false;
      mesh.matrix.identity();
      mesh.matrixWorld.identity();
      if (
        mesh.userData.surface === "building" ||
        mesh.userData.surface === "landmark" ||
        mesh.userData.surface === "prop" ||
        mesh.name.includes("landmark") ||
        mesh.name.includes("building") ||
        mesh.name.includes("palm") ||
        mesh.name.includes("lamp") ||
        mesh.name.includes("seawall")
      ) {
        this.collisionStructures.add(mesh);
      } else {
        this.collisionNed.add(mesh);
      }
    });
  }

  private isChunkCollisionLoaded(id: string): boolean {
    if (this.location.id === "mtl-olympic-stadium" && isOlympicLandmarkChunk(id) && !this.landmarkCollisionReady) {
      return false;
    }
    // Chunks past the DEM never build. Backdrop ground and open sea are queried directly,
    // so a missing chunk must not hold the drone.
    if (this.location.id === "puerto-plata" && this.grid && !this.chunkIntersectsMap(id)) return true;
    return this.loadedChunks.has(id);
  }

  private landmarkChunksReady(position: Vec3, radiusM: number): boolean {
    if (this.location.id !== "mtl-olympic-stadium") return true;
    if (this.landmarkCollisionReady) return true;
    return !chunksTouching(position, radiusM).some((id) => isOlympicLandmarkChunk(id));
  }

  private rayOpenData(origin: Vec3, direction: Vec3, maxDistance: number, skipGround = false): CollisionHit | null {
    return raycastNedLocal(skipGround ? this.collisionStructures : this.collisionNed, origin, direction, maxDistance);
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

function openSeaPlane(
  box: { minNorth: number; maxNorth: number; minEast: number; maxEast: number },
  grid: TerrainGrid,
): THREE.Mesh {
  // Keep the open-sea sheet outside the detailed heightfield. Inside that grid the
  // chunk water meshes already draw the mapped sea, and a box-wide plane would sit
  // under the Malecón even when depth testing hides it.
  const demMinN = grid.minNorth;
  const demMinE = grid.minEast;
  const demMaxN = grid.minNorth + (grid.rows - 1) * grid.cellM;
  const demMaxE = grid.minEast + (grid.cols - 1) * grid.cellM;
  const overlapM = 2;
  const rects: Array<[number, number, number, number]> = [];
  if (box.maxNorth > demMaxN) {
    rects.push([Math.max(box.minNorth, demMaxN - overlapM), box.maxNorth, box.minEast, box.maxEast]);
  }
  if (box.minNorth < demMinN) {
    rects.push([box.minNorth, Math.min(box.maxNorth, demMinN + overlapM), box.minEast, box.maxEast]);
  }
  const midMinN = Math.max(box.minNorth, demMinN);
  const midMaxN = Math.min(box.maxNorth, demMaxN);
  if (midMaxN > midMinN && box.maxEast > demMaxE) {
    rects.push([midMinN, midMaxN, Math.max(box.minEast, demMaxE - overlapM), box.maxEast]);
  }
  if (midMaxN > midMinN && box.minEast < demMinE) {
    rects.push([midMinN, midMaxN, box.minEast, Math.min(box.maxEast, demMinE + overlapM)]);
  }
  const positions: number[] = [];
  const indices: number[] = [];
  for (const [minN, maxN, minE, maxE] of rects) {
    if (maxN - minN < 1 || maxE - minE < 1) continue;
    const base = positions.length / 3;
    positions.push(minN, minE, grid.originElev, maxN, minE, grid.originElev, maxN, maxE, grid.originElev, minN, maxE, grid.originElev);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const material = new THREE.MeshStandardMaterial({ color: 0x1a5f86, roughness: 0.18, metalness: 0.04, side: THREE.DoubleSide });
  material.name = "water";
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "malecon-open-sea";
  mesh.userData.surface = "water";
  mesh.userData.material = "water";
  return mesh;
}

function footprintInChunk(building: BuildingFootprint, minN: number, minE: number, size: number): boolean {
  return building.ring.some(([north, east]) => north >= minN && north < minN + size && east >= minE && east < minE + size);
}

function pointInRingNed(north: number, east: number, ring: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ni, ei] = ring[i]!;
    const [nj, ej] = ring[j]!;
    const intersects = ei > east !== ej > east && north < ((nj - ni) * (east - ei)) / (ej - ei + 0.0) + ni;
    if (intersects) inside = !inside;
  }
  return inside;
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
