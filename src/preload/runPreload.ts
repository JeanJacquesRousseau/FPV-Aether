import * as THREE from "three";
import { assetUrl } from "../assetUrl";
import { CALM_ENVIRONMENT } from "../environment/calm";
import { createFlightModel } from "../physics/registry";
import type { AircraftDefinition } from "../data/aircraftCatalog";
import type { GeodataWorld } from "../world/geodataWorld";
import type { World } from "../world/types";
import { PreloadSession, type PreloadSnapshot } from "./session";

const MALECON_EXTRAS = [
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
  camera: THREE.PerspectiveCamera;
  world: World | null;
  aircraft: AircraftDefinition;
  onProgress: (snapshot: PreloadSnapshot) => void;
}

function isGeodata(world: World | null): world is GeodataWorld {
  return world?.kind === "geodata";
}

async function fetchAndDecode(url: string): Promise<void> {
  const response = await fetch(assetUrl(url));
  if (!response.ok) return;
  const type = response.headers.get("content-type") ?? "";
  if (url.endsWith(".webp") || type.includes("image")) {
    const blob = await response.blob();
    if (typeof createImageBitmap === "function") await createImageBitmap(blob);
    return;
  }
  if (url.endsWith(".json")) await response.json();
  else await response.arrayBuffer();
}

function uploadTextures(renderer: THREE.WebGLRenderer, root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const material of materials) {
      if (!material) continue;
      for (const value of Object.values(material)) {
        if (value instanceof THREE.Texture) renderer.initTexture(value);
      }
    }
  });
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

export async function runPreload(host: PreloadHost): Promise<void> {
  const session = new PreloadSession();
  const publish = () => host.onProgress(session.snapshot());

  session.begin("map");
  publish();
  if (isGeodata(host.world)) host.world.preloadAllChunks();
  session.advance(1);
  publish();

  session.begin("art");
  publish();
  if (host.world?.id === "puerto-plata" || host.world?.kind === "geodata") {
    await Promise.all(MALECON_EXTRAS.map((url) => fetchAndDecode(url)));
  }
  session.advance(1);
  publish();

  session.begin("aircraft");
  publish();
  await import("@dji-fpv-builder");
  session.advance(1);
  publish();

  session.begin("textures");
  publish();
  uploadTextures(host.renderer, host.scene);
  session.advance(1);
  publish();

  session.begin("shaders");
  publish();
  const variants: Array<{ camera: THREE.PerspectiveCamera; shadows: boolean }> = [
    { camera: host.camera, shadows: false },
  ];
  const chase = host.scene.getObjectByProperty("type", "PerspectiveCamera");
  void chase;
  for (const shadows of [false, true]) {
    host.renderer.shadowMap.enabled = shadows;
    await host.renderer.compileAsync(host.scene, host.camera);
  }
  host.renderer.shadowMap.enabled = false;
  void variants;
  session.advance(1);
  publish();

  session.begin("warmup");
  publish();
  const target = new THREE.WebGLRenderTarget(64, 64);
  const previous = host.renderer.getRenderTarget();
  host.renderer.setRenderTarget(target);
  for (let i = 0; i < 3; i++) host.renderer.render(host.scene, host.camera);
  host.renderer.setRenderTarget(previous);
  target.dispose();
  session.advance(1);
  publish();

  session.begin("physics");
  publish();
  if (host.world) await warmPhysics(host.aircraft, host.world);
  session.advance(1);
  session.complete();
  publish();
}
