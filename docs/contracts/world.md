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
  sweepCollision?(from: NedVec3, to: NedVec3, radius: number): SweepCollisionHit;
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

Water classification uses `WaterPolygonIndex` for `sampleGround`, `queryCollision`, and the rendered water mesh. Ground height for both `sampleGround` and a downward `queryCollision` comes from the bilinear heightfield, so the 20 m terrain mesh triangulation cannot disagree with the sampler. Building and landmark hits stay on the collision meshes. Hits also carry a `material` (`grass`, `asphalt`, `concrete`, `wood`, `snow`, `water`); see `docs/collision-materials.md`. `sweepCollision` is optional and returns `{ hit, toi, point, normal, material, startedInside }`.

The drone must not enter a chunk whose collision data is not loaded. `clampToLoadedChunks` holds at the boundary and the UI shows `Loading map`.

## Map keys

Never hardcode a key. Read the Google Maps key from Settings only. Do not read `VITE_GOOGLE_MAPS_API_KEY` in client code: Vite inlines `VITE_` values into the browser bundle. `VITE_CESIUM_ION_TOKEN` is unused; the Cesium ion route is disabled.

A missing Google key never blocks a real-world location. Google Photorealistic 3D Tiles are an optional visual layer, off by default, and only for Montréal and Olympic Stadium. Every root request goes through `src/world/googleGuard.ts` (30/day, 1,000/month, 5/minute, Pacific time). `autoRefreshToken` is false.

Hard rule: no charges to the owner's credit card, ever. The Google Cloud project is on a free trial with credits, and any spend beyond those credits is forbidden. Keep the Cloud quota of 30 `3D Tiles root requests` per day and the in-app guard (30/day, 1,000/month, 5/min). Never upgrade to a paid billing account or suggest doing so. If the credits or trial end, the Google layer stays off, and the app is fully usable on open data.

If open-data chunks fail to load, the test field is the fallback.

## Attribution

Open-data credits stay visible during flight. When Google tiles are visible, the Google Maps logo and dynamic copyright strings are shown as image/text attributions. Full credits are on the Credits screen.

## Coordinates

- Physics state is NED. Heading 0 faces north; yaw is positive clockwise from north.
- Each world declares `renderBasis`: geographic east, up, and north in that world's render frame.
- Test field and geodata worlds use the canonical glTF basis: +X east, +Y up, -Z north.
- Tiles worlds keep the `ReorientationPlugin` frame: +Y up, +X west, +Z north. `TILES_RENDER_BASIS` declares that frame.
- Google Photorealistic 3D Tiles stay a visual layer on the geodata glTF basis so published NED still matches the open-data map.
- `getGroundDown` returns the NED Down coordinate of the highest loaded surface, or `null` if collision is not loaded.

## Water depth

`/maps/puerto-plata/water-depth.bin` is a row-major `float32` raster. `/maps/puerto-plata/water-depth.json` is the header:

```json
{
  "cols": 732,
  "rows": 745,
  "cellM": 5,
  "minNorth": -2597,
  "minEast": -1526,
  "encoding": "float32",
  "units": "m",
  "seaLevelM": 0,
  "positive": "down"
}
```

Cell `(row, col)` is at NED `north = minNorth + row * cellM`, `east = minEast + col * cellM`. Depth is metres positive down from sea level 0 m orthometric. Land is 0. Offshore values come from GEBCO 2020 and blend into a nearshore ramp that is 0 m on the OSM coastline. `GeodataWorld.getWaterDepth(north, east)` bilinear-samples this raster.

Dev screenshots can use a free camera only with `?dev=1&cam=free&n=&e=&agl=&heading=&pitch=`. `agl` is metres above sea level. The release build ignores that camera.

The environment renderer owns the sea look. It reads this depth through `getWaterDepth` and writes the `waterDepthM` attribute used by `src/render/environment/calmSeaMaterial.ts`. Maps keeps the collision sea flat at 0 m and does not replace that shader. Visual swell stays inside the calm preset; contact stays on the flat plane.

The coastline used for the sea polygon is exported as `water.json` `shoreline`, an array of `[north, east]` NED points.

## Surface materials

`/maps/puerto-plata/surface-material.bin` is a row-major `uint8` raster with the same header shape in `surface-material.json`. Ids match `src/world/materials.json`:

| Id | Material |
| --- | --- |
| 1 | grass |
| 2 | asphalt |
| 3 | concrete |
| 4 | wood |
| 5 | snow |
| 6 | sand |
| 7 | rock |
| 8 | building |
| 9 | landmark |
| 10 | water |

The Malecón raster tags the promenade, sidewalk, and seawall as `concrete`, the avenue as `asphalt`, Long Beach as `sand`, and the sea as `water`. `GeodataWorld.getSurfaceMaterial(north, east)` reads the nearest cell.

`src/world/materials.json` is the shared materials table. Each entry has `id`, `albedoLinear` (linear RGB), `roughness`, and `texture`. `src/world/materials.ts` exports it as `MATERIAL_TABLE`. The build copies the same file to `/maps/puerto-plata/materials.json`.

## Malecón conditioned heights

Each release spawn sits on a level pad. The heightfield holds the vertices that support a 1 m neighbourhood at the spawn height, so the pad slope stays within 0.5°. The promenade otherwise stays on the raw Copernicus GLO-30 surface. The written reference at `pp-malecon-promenade` is 12.5 m. The rebuilt 5 m grid samples 11.823 m at the inland release spawn, within the 2 m SL-MAP-02 tolerance. `pp-malecon-east` samples 6.439 m against the 6.10 m reference. `pp-malecon-west` samples 7.737 m. The earlier 8.489 m promenade deck came from flattening the promenade to the median GLO-30 sample along the strip; that flattening is no longer applied.

Sea contact is sea level 0 m orthometric. Water cells are carved to -0.5 m so the DEM does not lift the sea. The seawall mesh is the steep drop from the promenade to that sea surface.

The playable box is N -2341..1900 and E -1900..3000, ceiling 300 m. It is widened on the west, east, and north, not only on the seaward side. From the promenade spawn, the north hard hold at N 1900 is about 2.6 km away, and the west hard hold at E -1900 is about 2.8 km away. The detailed heightfield covers N -2597..1123 and E -1526..2129. Outside that grid, a cell is sea only when the 20 m backdrop is at or below 0 m or the point is inside the water mask. Backdrop land above 0 m is solid ground: the rendered backdrop and the collision height use the same surface, and a descent there crashes on terrain.

Comparison samples at the three release spawns, for review only:

| Spawn | GLO-30 m | NASADEM m | Terrarium m |
| --- | ---: | ---: | ---: |
| promenade | 11.906 | 12.000 | 12.262 |
| east | 6.083 | 7.572 | tile edge, not used |
| west | 7.394 | 10.895 | 10.711 |

The cached OSM extract has 1,157 buildings and no `natural=tree` nodes. No building footprint lies within 40 m of the promenade spawn. These comparisons do not change the GLO-30 reference.

## Adding a location

1. Append a version 2 entry to `public/data/locations.json`.
2. Run `npm run maps:build` to write `/maps/<id>/`.
3. Keep collision on `getGroundDown` and `queryCollision` in NED.
4. Run `npm test`.
