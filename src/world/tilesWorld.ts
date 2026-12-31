import * as THREE from "three";
import { TilesRenderer } from "3d-tiles-renderer/three";
import {
  CesiumIonAuthPlugin,
  GLTFExtensionsPlugin,
  GoogleCloudAuthPlugin,
  ReorientationPlugin,
} from "3d-tiles-renderer/plugins";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import { assetUrl } from "../assetUrl";
import { TILES_RENDER_BASIS } from "../physics/frames";
import { quatFromYaw } from "../physics/math";
import type { CollisionHit, NativeSweepHit, Vec3 } from "../physics/types";
import { buildBvh, installBvh } from "./bvh";
import { invalidateSphereSweepCache, sweepSphereRoot } from "./sphereSweep";
import { tilesHeadingToYawRad } from "./heading";
import { hasMapKey, type MapKeys } from "./mapKeys";
import { groundHeightFromRay, raycastRoot } from "./raycast";
import { alwaysReadySafety, type ClampMotionInput, type ClampMotionResult, type StreamingHold } from "./streamingSafety";
import type { SpawnPoint, World, WorldLoadContext, WorldLoadResult } from "./types";

/** Tiles locations keep the scaffold spawn field and ReorientationPlugin frame. */
export interface TilesLocation {
  id: string;
  name: string;
  spawn: {
    lat: number | null;
    lon: number | null;
    altM: number;
    headingDeg: number;
    aglM: number;
  };
}

const GOOGLE_PHOTOREALISTIC_ION_ASSET = "2275207";

/**
 * Streamed 3D Tiles world. Google Photorealistic 3D Tiles when a Maps key is
 * present, otherwise Cesium ion asset 2275207 when an ion token is present.
 * With neither key, load() fails and the app falls back to the test field.
 */
export class TilesWorld implements World {
  readonly kind = "tiles3d" as const;
  readonly renderBasis = TILES_RENDER_BASIS;
  readonly id: string;
  private readonly location: TilesLocation;
  private readonly keys: MapKeys;
  private tiles: TilesRenderer | null = null;
  private draco: DRACOLoader | null = null;
  private ktx2: KTX2Loader | null = null;
  private root = new THREE.Group();
  private scene: THREE.Scene | null = null;
  private loaded = false;
  private fallbackGroundY = 0;
  private attributions: string[] = [];
  private readonly safety = alwaysReadySafety();

  constructor(location: TilesLocation, keys: MapKeys) {
    this.location = location;
    this.keys = keys;
    this.id = location.id;
  }

  async load(context: WorldLoadContext): Promise<WorldLoadResult> {
    installBvh();
    this.scene = context.scene;
    this.unload();
    this.scene = context.scene;

    if (!hasMapKey(this.keys)) {
      return {
        ok: false,
        fallbackReason: `Map key needed for ${this.location.name}. Add a Google Maps API key or a Cesium ion token in Settings. Flying the test field instead.`,
        attributions: [],
      };
    }

    const lat = this.location.spawn.lat;
    const lon = this.location.spawn.lon;
    if (lat === null || lon === null) {
      return {
        ok: false,
        fallbackReason: `${this.location.name} is missing spawn coordinates. Flying the test field instead.`,
        attributions: [],
      };
    }

    try {
      const tiles = new TilesRenderer();
      if (this.keys.googleMapsApiKey) {
        tiles.registerPlugin(
          new GoogleCloudAuthPlugin({
            apiToken: this.keys.googleMapsApiKey,
            autoRefreshToken: true,
          }),
        );
      } else {
        tiles.registerPlugin(
          new CesiumIonAuthPlugin({
            apiToken: this.keys.cesiumIonToken,
            assetId: GOOGLE_PHOTOREALISTIC_ION_ASSET,
            autoRefreshToken: true,
          }),
        );
      }

      this.draco = new DRACOLoader();
      this.draco.setDecoderPath(assetUrl("/draco/"));
      this.ktx2 = new KTX2Loader();
      this.ktx2.setTranscoderPath(assetUrl("/basis/"));
      this.ktx2.detectSupport(context.renderer);
      tiles.registerPlugin(
        new GLTFExtensionsPlugin({
          dracoLoader: this.draco,
          ktxLoader: this.ktx2,
        }),
      );
      tiles.registerPlugin(
        new ReorientationPlugin({
          lat: (lat * Math.PI) / 180,
          lon: (lon * Math.PI) / 180,
          height: 0,
        }),
      );

      tiles.setCamera(context.camera);
      tiles.setResolutionFromRenderer(context.camera, context.renderer);
      tiles.addEventListener("load-model", ({ scene }) => {
        buildBvh(scene);
        invalidateSphereSweepCache(this.root);
      });

      this.root = tiles.group;
      this.root.name = `tiles-${this.location.id}`;
      context.scene.add(this.root);
      context.scene.background = new THREE.Color(0x8eb7d8);
      context.scene.fog = null;

      const hemi = new THREE.HemisphereLight(0xffffff, 0x445544, 0.85);
      hemi.name = "tiles-hemi";
      context.scene.add(hemi);

      this.tiles = tiles;
      this.loaded = true;

      // Give the root tileset a moment to start, then place the craft from a ground probe.
      await waitForRoot(tiles, 8000);
      const ground = this.probeGround();
      this.fallbackGroundY = ground ?? 0;

      this.attributions = readAttributions(tiles);
      return { ok: true, fallbackReason: null, attributions: this.attributions };
    } catch (error) {
      this.unload();
      const message = error instanceof Error ? error.message : "Tiles failed to load";
      return {
        ok: false,
        fallbackReason: `${this.location.name} could not load (${message}). Flying the test field instead.`,
        attributions: [],
      };
    }
  }

  unload(): void {
    if (this.tiles) {
      this.tiles.group.parent?.remove(this.tiles.group);
      this.tiles.dispose();
      this.tiles = null;
    }
    const hemi = this.scene?.getObjectByName("tiles-hemi");
    if (hemi) this.scene?.remove(hemi);
    this.draco?.dispose();
    this.ktx2?.dispose();
    this.draco = null;
    this.ktx2 = null;
    this.loaded = false;
    this.root = new THREE.Group();
  }

  getSpawnPoints(): SpawnPoint[] {
    const ground = this.getGroundHeight(0, 0);
    return [
      {
        id: "pad",
        position: { x: 0, y: ground + this.location.spawn.aglM, z: 0 },
        yawRad: tilesHeadingToYawRad(this.location.spawn.headingDeg),
        orientation: quatFromYaw(0),
      },
    ];
  }

  getRoot(): THREE.Object3D {
    return this.root;
  }

  update(camera: THREE.Camera, renderer: THREE.WebGLRenderer): void {
    if (!this.tiles) return;
    camera.updateMatrixWorld();
    this.tiles.setCamera(camera);
    this.tiles.setResolutionFromRenderer(camera, renderer);
    this.tiles.update();
    this.attributions = readAttributions(this.tiles);
  }

  getAttributions(): string[] {
    return this.attributions;
  }

  getGroundHeight(x: number, z: number): number {
    if (!this.loaded) return this.fallbackGroundY;
    const height = groundHeightFromRay(this.root, x, z, 800, 2000);
    return height ?? this.fallbackGroundY;
  }

  getGroundDown(north: number, east: number): number | null {
    const render = { x: -east, y: 0, z: north };
    return -this.getGroundHeight(render.x, render.z);
  }

  setStreamingFocus(): void {}

  isCollisionReady(position: Vec3, radiusM?: number): boolean {
    return this.safety.isCollisionReady(position, radiusM);
  }

  clampToLoadedChunks(input: ClampMotionInput): ClampMotionResult {
    return this.safety.clampToLoadedChunks(input);
  }

  getStreamingHold(): StreamingHold {
    return this.safety.getStreamingHold();
  }

  queryCollision(origin: Vec3, direction: Vec3, maxDistance: number): CollisionHit | null {
    if (!this.loaded) return null;
    return raycastRoot(this.root, origin, direction, maxDistance);
  }

  sweepCollision(from: Vec3, to: Vec3, radius: number): NativeSweepHit | null {
    if (!this.loaded) return null;
    return sweepSphereRoot(this.root, from, to, radius);
  }

  private probeGround(): number | null {
    return groundHeightFromRay(this.root, 0, 0, 800, 2000);
  }
}

function readAttributions(tiles: TilesRenderer): string[] {
  const items = tiles.getAttributions();
  return items
    .map((item) => (typeof item.value === "string" ? item.value : ""))
    .filter((value) => value.length > 0);
}

function waitForRoot(tiles: TilesRenderer, timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    tiles.addEventListener("load-root-tileset", finish);
    tiles.addEventListener("load-tileset", finish);
    window.setTimeout(finish, timeoutMs);
  });
}
