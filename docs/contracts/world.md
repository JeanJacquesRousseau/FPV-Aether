# World and location contract

Owners of real-world maps should code against this contract. The flight model never raycasts Three.js directly. It asks the active `World` for ground Down and collision in local NED.

## Location config

Default URL: `/data/locations.json`. Catalog version 2.

```ts
interface LocationSpawn {
  id: string;
  name: string;
  lat: number | null;
  lon: number | null;
  altM: number;         // terrainElevationM + aglM; runtime uses ground query + aglM
  headingDeg: number;   // 0 = north, clockwise
  aglM: number;
  terrainElevationM?: number;
  source?: string;
  validated?: boolean;
}

interface LocationDefinition {
  id: string;
  name: string;
  kind: "procedural" | "geodata";
  notes: string;
  frame: { world: "NED"; body: "FRD"; anchor: "origin" };
  origin: { lat: number | null; lon: number | null; elevationM: number };
  defaultSpawnId: string;
  spawns: LocationSpawn[];
  manifestUrl?: string;
}
```

There is no `provisional` flag and no single `spawn` field. Real-world locations use `kind: "geodata"`. Olympic Stadium is its own selector entry.

Source of truth: `src/data/locationsCatalog.ts`.

## Frames

- Simulation world: local **NED** anchored at `location.origin`. +X north, +Y east, +Z down, metres. A point above the origin has negative Z.
- Body: **FRD**. +X forward, +Y right, +Z down. Spawn yaw equals heading in radians.
- Only the renderer converts to Three.js Y-up: `(x, y, z) = (East, −Down, −North)`. See `src/coords/nedRender.ts`.
- The Olympic Stadium GLBs are authored in glTF Y-up (`x=E, y=Up, z=-N`) at the location origin. The loader converts those vertices into NED before parenting them under the NED render root.

## `World`

```ts
interface CollisionWorld {
  getGroundDown(north: number, east: number): number | null;
  queryCollision(origin: NedVec3, direction: NedVec3, maxDistance: number): CollisionHit | null;
}
```

`getGroundDown` returns the NED Down coordinate of the highest open-data surface, or `null` if that chunk's collision is not loaded.

## Implementations

| Kind | Class | File |
| --- | --- | --- |
| `procedural` | `TestFieldWorld` | `src/world/testField.ts` |
| `geodata` | `GeodataWorld` | `src/world/geodataWorld.ts` |

`loadLocationWorld()` in `src/world/worldManager.ts` is the only place the app chooses an implementation.

Real-world locations load Terrarium terrain and OSM buildings from `/maps/<id>/` with no key. Montréal credits Ville de Montréal where municipal data is used. The Olympic Stadium uses `/models/mtl-olympic-stadium/olympic-stadium.glb` for visuals and `olympic-stadium-collision.glb` for collision. The 11 OSM ways listed in `src/world/olympicLandmark.ts` are suppressed under that model.

## Collision

Collision and ground height always come from open-data geometry (three-mesh-bvh on terrain, buildings, and the Olympic collision GLB). Google meshes are never used for collision.

The drone must not enter a chunk whose collision data is not loaded. `clampToLoadedChunks` holds at the boundary and the UI shows `Loading map`.

## Map keys

Never hardcode a key. Read Settings, then `VITE_GOOGLE_MAPS_API_KEY`. `VITE_CESIUM_ION_TOKEN` is unused; the Cesium ion route is disabled.

A missing Google key never blocks a real-world location. Google Photorealistic 3D Tiles are an optional visual layer, off by default, and only for Montréal and Olympic Stadium. Every root request goes through `src/world/googleGuard.ts` (30/day, 1,000/month, 5/minute, Pacific time). `autoRefreshToken` is false.

If open-data chunks fail to load, the test field is the fallback.

## Attribution

Open-data credits stay visible during flight. When Google tiles are visible, the Google Maps logo and dynamic copyright strings are shown as image/text attributions. Full credits are on the Credits screen.

## Coordinates

- Physics state is NED. Each world declares `renderBasis`: geographic east, up, and north in that world's render frame.
- Test field and geodata worlds use the canonical glTF basis: +X east, +Y up, -Z north. Heading 0 faces north.
- Tiles worlds keep the `ReorientationPlugin` frame: +Y up, +X west, +Z north. `TILES_RENDER_BASIS` declares that frame, and `frames.ts` converts through the world's basis. `headingDeg` is converted by `tilesHeadingToYawRad`.
- Google Photorealistic 3D Tiles stay a visual layer. The layer rotates the tiles group onto the geodata glTF basis so published NED still matches the open-data map.

`getGroundDown` and `getGroundHeight` return NED Down. `queryCollision` is a raycast against loaded open-data geometry.

## Adding a location

1. Append a version 2 entry to `public/data/locations.json`.
2. Run `npm run maps:build` to write `/maps/<id>/`.
3. Keep collision on `getGroundDown` and `queryCollision` in NED.
4. Run `npm test`.
