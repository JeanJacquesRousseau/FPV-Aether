import * as THREE from "three";
import { assetUrl } from "../assetUrl";
import { CALM_ENVIRONMENT } from "../environment/calm";
import { createFlightModel } from "../physics/registry";
import type { AircraftDefinition } from "../data/aircraftCatalog";
import type { CameraRig } from "../render/cameras";
import type { GeodataWorld } from "../world/geodataWorld";
import type { World } from "../world/types";
import { QUALITY_BUDGETS } from "../environment/quality";
import type { QualityTier } from "../environment/types";
import { PreloadSession, type PreloadSnapshot } from "./session";

const MALECON_EXTRAS = [
  "/maps/puerto-plata/manifest.json",
  "/maps/puerto-plata/terrain.bin",
  "/maps/puerto-plata/terrain-backdrop.bin",
  "/maps/puerto-plata/buildings.json",
  "/maps/puerto-plata/water.json",
  "/maps/puerto-plata/hero.json",
  "/maps/puerto-plata/water-depth.json",
  "/maps/puerto-plata/water-depth.bin",
  "/maps/puerto-plata/surface-material.json",
  "/maps/puerto-plata/surface-material.bin",
  "/maps/puerto-plata/surfaces.json",
  "/maps/puerto-plata/materials.json",
  "/maps/puerto-plata/textures/asphalt_03.webp",
  "/maps/puerto-plata/textures/brushed_concrete_03.webp",
  "/maps/puerto-plata/textures/coast_sand_01.webp",
  "/maps/puerto-plata/textures/coral_fort_wall_01.webp",
  "/maps/puerto-plata/textures/plaster_001.webp",
  "/maps/puerto-plata/textures/aerial_grass_rock.webp",
  "/maps/puerto-plata/textures/beige_wall_001.webp",
];

export interface PreloadHost {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  rig: CameraRig;
  world: World | null;
  aircraft: AircraftDefinition;
  prepareLooks: () => Promise<void>;
  /** Active graphics tier. Environment work after this change can extend the variant list. */
  quality: QualityTier;
  onProgress: (snapshot: PreloadSnapshot) => void;
  environmentTasks?: () => { id: string; run: () => Promise<void> }[];
}

export interface PreloadMaterialVariant {
  shadows: boolean;
  shadowMapSize: number;
  cameras: Array<"fpv" | "chase">;
}

export interface PreloadTask {
  id: string;
  label: string;
  run: (host: PreloadHost) => Promise<void>;
}

const extraPreloadTasks: PreloadTask[] = [];

/**
 * Tasks FPV Environment can add, including the sky environment warm-up.
 * The returned array is live: push a task before preload starts.
 */
export function getPreloadTasks(): PreloadTask[] {
  return extraPreloadTasks;
}

/**
 * Material variants the active tier can draw. Low has no shadow programs.
 * Medium and high compile the shadow path at that tier's map size.
 */
export function preloadMaterialVariants(tier: QualityTier): PreloadMaterialVariant[] {
  const budget = QUALITY_BUDGETS[tier];
  const cameras: Array<"fpv" | "chase"> = ["fpv", "chase"];
  const variants: PreloadMaterialVariant[] = [{ shadows: false, shadowMapSize: 0, cameras }];
  if (budget.shadows > 0) variants.push({ shadows: true, shadowMapSize: budget.shadows, cameras });
  return variants;
}

function isGeodata(world: World | null): world is GeodataWorld {
  return world?.kind === "geodata";
}

async function preloadOsdFonts(): Promise<void> {
  if (typeof FontFace !== "function" || typeof document === "undefined") return;
  const faces = [
    new FontFace("Aether Barlow", `url("${assetUrl("/fonts/Barlow-Medium.ttf")}")`, { weight: "500" }),
    new FontFace("Aether Barlow", `url("${assetUrl("/fonts/Barlow-SemiBold.ttf")}")`, { weight: "600" }),
  ];
  await Promise.all(faces.map((face) => face.load()));
  for (const face of faces) document.fonts.add(face);
  await document.fonts.ready;
}

async function fetchAndDecode(url: string): Promise<void> {
  const response = await fetch(assetUrl(url));
  if (!response.ok) return;
  if (url.endsWith(".webp") || (response.headers.get("content-type") ?? "").includes("image")) {
    // Fetch the bytes only. Decoding a second bitmap here would duplicate the
    // texture upload on a shared-memory GPU.
    await response.arrayBuffer();
    return;
  }
  if (url.endsWith(".json")) await response.json();
  else await response.arrayBuffer();
}

async function uploadTextures(renderer: THREE.WebGLRenderer, root: THREE.Object3D): Promise<number> {
  let uploaded = 0;
  const seen = new Set<THREE.Texture>();
  const pending: THREE.Texture[] = [];
  const consider = (value: unknown) => {
    if (value instanceof THREE.Texture && !seen.has(value)) {
      seen.add(value);
      pending.push(value);
    }
  };
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) && !(obj instanceof THREE.Points) && !(obj instanceof THREE.Line)) return;
    const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const material of materials) {
      if (!material) continue;
      for (const value of Object.values(material)) consider(value);
      const uniforms = (material as THREE.ShaderMaterial).uniforms;
      if (!uniforms) continue;
      for (const uniform of Object.values(uniforms)) consider(uniform?.value);
    }
  });
  if (root instanceof THREE.Scene) {
    consider(root.background);
    consider(root.environment);
  }
  // One texture at a time. A Vega-class shared-memory GPU should not see a burst of uploads.
  for (const texture of pending) {
    renderer.initTexture(texture);
    uploaded += 1;
    if (uploaded % 4 === 0) await Promise.resolve();
  }
  return uploaded;
}

async function warmPhysics(aircraft: AircraftDefinition, world: World): Promise<void> {
  const model = createFlightModel(aircraft, null);
  const spawn = world.getSpawnPoints()[0];
  if (!spawn) return;
  model.init(aircraft, { position: { ...spawn.position }, yawRad: spawn.yawRad });
  for (let i = 0; i < 400; i++) {
    model.step(
      { throttle: 0, roll: 0, pitch: 0, yaw: 0, armed: false, environment: CALM_ENVIRONMENT },
      0.001,
      world,
    );
  }
}

function warmFrames(renderer: THREE.WebGLRenderer, scene: THREE.Scene, cameras: THREE.Camera[]): void {
  // 96×54 is enough to compile draw paths without a full-screen transient target.
  const target = new THREE.WebGLRenderTarget(96, 54, { depthBuffer: true, stencilBuffer: false });
  const previous = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  for (const camera of cameras) {
    for (let i = 0; i < 2; i++) renderer.render(scene, camera);
  }
  renderer.setRenderTarget(previous);
  target.dispose();
}

export async function runPreload(host: PreloadHost): Promise<void> {
  const session = new PreloadSession();
  const publish = () => host.onProgress(session.snapshot());

  session.begin("map");
  publish();
  if (isGeodata(host.world)) await host.world.preloadAllChunksCached();
  session.advance(1);
  publish();

  session.begin("art");
  publish();
  if (host.world?.kind === "geodata") {
    await Promise.all(MALECON_EXTRAS.map((url) => fetchAndDecode(url)));
  }
  await preloadOsdFonts();
  await host.prepareLooks();
  session.advance(1);
  publish();

  session.begin("aircraft");
  publish();
  await import("@dji-fpv-builder");
  session.advance(1);
  publish();

  session.begin("textures");
  publish();
  await uploadTextures(host.renderer, host.scene);
  session.advance(1);
  publish();

  const shaderT0 = performance.now();
  session.begin("shaders");
  publish();
  const variants = preloadMaterialVariants(host.quality);
  for (const variant of variants) {
    host.renderer.shadowMap.enabled = variant.shadows;
    for (const cameraName of variant.cameras) {
      const camera = cameraName === "fpv" ? host.rig.fpv : host.rig.chase;
      await host.renderer.compileAsync(host.scene, camera);
    }
  }
  host.renderer.shadowMap.enabled = QUALITY_BUDGETS[host.quality].shadows > 0;
  for (const task of getPreloadTasks()) {
    await task.run(host);
  }
  for (const task of host.environmentTasks?.() ?? []) {
    await task.run();
  }
  const marks = ((globalThis as { __aetherLoadMarks?: Record<string, number> }).__aetherLoadMarks ??= {});
  marks["shader-compile"] = performance.now() - shaderT0;
  session.advance(1);
  publish();

  session.begin("warmup");
  publish();
  const spawnCam = host.rig.fpv;
  const sea = host.rig.fpv.clone();
  const city = host.rig.fpv.clone();
  sea.rotateY(Math.PI * 0.5);
  city.rotateY(-Math.PI * 0.5);
  warmFrames(host.renderer, host.scene, [spawnCam, host.rig.chase, sea, city]);
  session.advance(1);
  publish();

  session.begin("physics");
  publish();
  if (host.world) await warmPhysics(host.aircraft, host.world);
  session.advance(1);
  session.complete();
  publish();
}
