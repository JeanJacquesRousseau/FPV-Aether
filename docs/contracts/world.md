# World and location contract

Owners of real-world maps should code against this contract. The flight model never raycasts Three.js directly. It asks the active `World` for ground height and collision, so the test field and streamed tiles behave the same way.

## Location config

Default URL: `/data/locations.json`

```ts
interface LocationSpawn {
  lat: number | null;   // required for tiles3d
  lon: number | null;   // required for tiles3d
  altM: number;         // provisional reference altitude, meters
  headingDeg: number;   // 0 = north, clockwise
  aglM: number;         // spawn height above local ground
}

interface LocationDefinition {
  id: string;
  name: string;
  kind: "procedural" | "tiles3d";
  provisional: boolean; // tiles3d entries must be true until surveyed
  landmark?: string;
  notes: string;
  spawn: LocationSpawn;
}

interface LocationsCatalog {
  version: number;
  locations: LocationDefinition[];
}
```

Source of truth: `src/data/locationsCatalog.ts` (`parseLocationsCatalog`, `loadLocationsCatalog`).

Seeded tiles locations, all provisional:

- Puerto Plata, Dominican Republic — Fortaleza San Felipe
- Cabarete, Dominican Republic — Cabarete Beach
- Montréal, Canada — Old Port of Montréal

## `World`

```ts
interface SpawnPoint {
  id: string;
  position: { x: number; y: number; z: number };
  yawRad: number;
}

interface CollisionHit {
  point: { x: number; y: number; z: number };
  normal: { x: number; y: number; z: number };
  distance: number;
}

interface WorldLoadContext {
  scene: THREE.Scene;
  camera: THREE.Camera;
  renderer: THREE.WebGLRenderer;
}

interface WorldLoadResult {
  ok: boolean;
  fallbackReason: string | null;
  attributions: string[];
}

interface World {
  readonly id: string;
  readonly kind: "procedural" | "tiles3d";
  load(context: WorldLoadContext): Promise<WorldLoadResult>;
  unload(): void;
  getSpawnPoints(): SpawnPoint[];
  getRoot(): THREE.Object3D;
  update(camera: THREE.Camera, renderer: THREE.WebGLRenderer): void;
  getGroundHeight(x: number, z: number): number;
  queryCollision(
    origin: { x: number; y: number; z: number },
    direction: { x: number; y: number; z: number },
    maxDistance: number,
  ): CollisionHit | null;
}
```

Source of truth: `src/world/types.ts`. Collision query types also live in `src/physics/types.ts` as `CollisionWorld`.

## Implementations

| Kind | Class | File |
| --- | --- | --- |
| `procedural` | `TestFieldWorld` | `src/world/testField.ts` |
| `tiles3d` | `TilesWorld` | `src/world/tilesWorld.ts` |

`loadLocationWorld()` in `src/world/worldManager.ts` is the only place the app chooses an implementation.

## Map keys

Never hardcode a key. Read, in order:

1. Settings fields stored in `localStorage` (`googleMapsApiKey`, `cesiumIonToken`)
2. `VITE_GOOGLE_MAPS_API_KEY` / `VITE_CESIUM_ION_TOKEN`

If a `tiles3d` location has no key, or tile loading fails, `loadLocationWorld` returns the test field and a banner whose text includes `Map key needed` when the key is missing. The app must stay flyable with no key.

Google Photorealistic 3D Tiles use `GoogleCloudAuthPlugin`. A Cesium ion token uses asset `2275207` (Google photorealistic tiles via ion). Both are provisional integration choices.

## Coordinates

- Physics state is NED. Each world declares `renderBasis`: geographic east, up, and north in that world's render frame.
- Test field uses the canonical glTF basis: +X east, +Y up, -Z north. Heading 0 faces -Z.
- Tiles worlds keep the `ReorientationPlugin` frame: +Y up, +X west, +Z north. `TILES_RENDER_BASIS` declares that frame, and `frames.ts` converts through the world's basis. `headingDeg` is converted by `tilesHeadingToYawRad`.

`getGroundHeight` returns meters in that local frame. `queryCollision` is a raycast against loaded geometry (three-mesh-bvh on the test field; loaded tile meshes for streamed worlds). Unloaded tiles do not collide yet.

## Adding a location

1. Append an entry to `public/data/locations.json`.
2. Use `kind: "procedural"` for a local scene, or `kind: "tiles3d"` with lat/lon/heading and `"provisional": true`.
3. If the new world needs code, implement `World` and teach `loadLocationWorld` to construct it.
4. Keep collision on `getGroundHeight` and `queryCollision`.
5. Run `npm test`.

The location `<select>` must keep `data-testid="location-selector"` until the e2e smoke test is updated.
