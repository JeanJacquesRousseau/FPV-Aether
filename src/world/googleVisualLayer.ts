import * as THREE from "three";
import { TilesRenderer } from "3d-tiles-renderer/three";
import { GLTFExtensionsPlugin, GoogleCloudAuthPlugin, ReorientationPlugin } from "3d-tiles-renderer/plugins";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import { assetUrl } from "../assetUrl";
import type { LocationDefinition } from "../data/locationsCatalog";
import { GOOGLE_MESSAGES, googleSupported, type GoogleSessionGuard } from "./googleGuard";
import type { Attribution } from "./types";

export class GoogleVisualLayer {
  private tiles: TilesRenderer | null = null;
  private draco: DRACOLoader | null = null;
  private ktx2: KTX2Loader | null = null;
  private visible = false;
  private wanted = false;
  copyright: string[] = [];

  constructor(private readonly guard: GoogleSessionGuard) {}

  isVisible(): boolean {
    return this.visible;
  }

  async enable(
    location: LocationDefinition,
    apiKey: string,
    context: { scene: THREE.Scene; camera: THREE.Camera; renderer: THREE.WebGLRenderer },
    userInitiated: boolean,
  ): Promise<{ ok: boolean; message: string | null }> {
    if (!googleSupported(location) || location.origin.lat === null || location.origin.lon === null) {
      return { ok: false, message: GOOGLE_MESSAGES.unsupported };
    }
    const acquired = await this.guard.acquireSession({ apiKey, location, userInitiated });
    if (!acquired.ok) return { ok: false, message: acquired.fallback.message };

    this.disposeTiles();
    const tiles = new TilesRenderer();
    tiles.registerPlugin(
      new GoogleCloudAuthPlugin({
        apiToken: apiKey,
        autoRefreshToken: false,
        logoUrl: assetUrl("/brand/google-maps-logo.png"),
      }),
    );
    this.draco = new DRACOLoader();
    this.draco.setDecoderPath(assetUrl("/draco/"));
    this.ktx2 = new KTX2Loader();
    this.ktx2.setTranscoderPath(assetUrl("/basis/"));
    this.ktx2.detectSupport(context.renderer);
    tiles.registerPlugin(new GLTFExtensionsPlugin({ dracoLoader: this.draco, ktxLoader: this.ktx2 }));
    tiles.registerPlugin(
      new ReorientationPlugin({
        lat: (location.origin.lat * Math.PI) / 180,
        lon: (location.origin.lon * Math.PI) / 180,
        height: location.origin.elevationM,
      }),
    );
    // ReorientationPlugin uses +X west, +Z north. Our render frame is +X east, +Z = -north.
    tiles.group.rotation.y = Math.PI;
    (tiles as unknown as { fetchData: (url: string, options?: RequestInit) => Promise<Response> }).fetchData = (
      url,
      options,
    ) => this.guard.guardedFetch(url, options);

    tiles.setCamera(context.camera);
    tiles.setResolutionFromRenderer(context.camera, context.renderer);
    tiles.group.name = "google-photorealistic";
    tiles.group.visible = false;
    context.scene.add(tiles.group);
    this.tiles = tiles;
    this.visible = false;
    this.wanted = true;
    return { ok: true, message: null };
  }

  update(camera: THREE.Camera, renderer: THREE.WebGLRenderer): void {
    if (!this.tiles || !this.wanted) {
      if (this.tiles) this.tiles.group.visible = false;
      this.visible = false;
      return;
    }
    camera.updateMatrixWorld();
    this.tiles.setCamera(camera);
    this.tiles.setResolutionFromRenderer(camera, renderer);
    this.tiles.update();
    const attributions = this.tiles.getAttributions();
    this.copyright = attributions
      .map((item) => (typeof item.value === "string" ? item.value : ""))
      .filter((value) => value.length > 0 && !value.includes("google-maps-logo") && !value.includes("GoogleMaps_Logo"));
    if (!this.visible && this.tiles.visibleTiles.size > 0) {
      this.visible = true;
      this.tiles.group.visible = true;
    }
  }

  hide(): void {
    this.wanted = false;
    this.visible = false;
    this.copyright = [];
    if (this.tiles) this.tiles.group.visible = false;
  }

  attributions(): Attribution[] {
    if (!this.visible || !this.wanted) return [];
    return [
      {
        type: "image",
        url: assetUrl("/brand/google-maps-logo.png"),
        alt: "Google Maps",
        url_link: "https://maps.google.com",
      },
      ...this.copyright.map((text) => ({ type: "text" as const, text })),
    ];
  }

  dispose(): void {
    this.disposeTiles();
    this.visible = false;
    this.wanted = false;
    this.copyright = [];
  }

  private disposeTiles(): void {
    if (this.tiles) {
      this.tiles.group.parent?.remove(this.tiles.group);
      this.tiles.dispose();
      this.tiles = null;
    }
    this.draco?.dispose();
    this.ktx2?.dispose();
    this.draco = null;
    this.ktx2 = null;
  }
}
