# Integration Note for FPV Developer — `mtl-olympic-stadium` Landmark Model

This note explains how the location loader should mount `olympic-stadium.glb` (visuals with LODs) and `olympic-stadium-collision.glb` (static BVH collider) for the featured `mtl-olympic-stadium` location.

## 1. Files to Bundle / Serve
Copy or serve from `public/models/mtl-olympic-stadium/` (or Vite static asset path):
- `olympic-stadium.glb` (468 KB) — Visual render mesh with 3 top-level named LOD nodes:
  - `LOD0_High` (7,811 tris) — distance `0 m`
  - `LOD1_Medium` (3,192 tris) — distance `1,500 m`
  - `LOD2_Low` (1,340 tris) — distance `4,000 m`
- `olympic-stadium-collision.glb` (68 KB, 1,322 tris) — Separate low-poly static collision mesh for `three-mesh-bvh`.
- *(Optional fallback)* `olympic-park-mns-interim.glb` (1.25 MB, 42,112 tris) — Ville de Montréal 2015 MNS surface mesh if ever needed for comparison/fallback.

## 2. Placement & Coordinate Transform
Both GLBs are anchored at the `mtl-olympic-stadium` origin stored in `gltf.asset.extras`:
- **Origin:** `lat = 45.557798`, `lon = -73.551646`, `altM = 29.6` (ground level, `y = 0` in the GLB).
- **Axes inside GLB:** `+X = East`, `+Y = Up`, `-Z = North` (right-handed glTF 2.0).

How to place in each world frame:
1. **Local NED-anchored Three.js world (`x = +E, y = -D, z = -N`, matching `TestFieldWorld` where heading 0 faces `-Z`):**
   - Place directly at `position.set(0, 0, 0)` with `rotation.set(0, 0, 0)`!
   - If the location's terrain heightfield at `(45.557798, -73.551646)` differs slightly from `29.6 m`, set `position.y = localTerrainHeightAtOrigin - 29.6` (typically `0`).
2. **If mounted inside `TilesWorld` with `ReorientationPlugin` (`+X = West, +Y = Up, +Z = North`):**
   - Place at `position.set(0, groundOffsetY, 0)` and apply `rotation.y = Math.PI` (180° around Y maps `+X East → -X`, `-Z North → +Z`).

### Mounting `THREE.LOD` & `three-mesh-bvh`
```ts
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

const loader = new GLTFLoader();

// Visuals with 3 LODs
const visGltf = await loader.loadAsync("/models/mtl-olympic-stadium/olympic-stadium.glb");
const lod = new THREE.LOD();
const levels: [string, number][] = [
  ["LOD0_High", 0],
  ["LOD1_Medium", 1500],
  ["LOD2_Low", 4000],
];
for (const [name, dist] of levels) {
  const node = visGltf.scene.getObjectByName(name);
  if (node) lod.addLevel(node, dist);
}
worldRoot.add(lod);

// Static collision mesh (never add to visual scene; feed into bvh.ts)
const colGltf = await loader.loadAsync("/models/mtl-olympic-stadium/olympic-stadium-collision.glb");
colGltf.scene.updateMatrixWorld(true);
// Pass meshes from colGltf.scene to buildBVH() alongside open-data terrain chunks
```
> **Google 3D Tiles toggle:** When the optional Google Photorealistic 3D Tiles visual layer is enabled, hide `lod` (`lod.visible = false`) so Google's tiles render without Z-fighting, while keeping `olympic-stadium-collision.glb` active in the BVH collider (per `maps-spec.md` §3 — never collide against Google meshes).

## 3. Suppressing Overlapping OSM Buildings
When `mtl-olympic-stadium`'s procedural landmark model is active, the open-data OSM building extruder **must skip** the following OSM way IDs (also embedded in `gltf.asset.extras.replacedOsmWayIds`) so generic flat boxes do not overlap or double-collide with the landmark:

```ts
export const OLYMPIC_PARK_REPLACED_OSM_WAYS = new Set<number>([
  108505523,  // Stade olympique
  20213158,   // Tour de Montréal & Sports Centre base
  26699302,   // Biodôme de Montréal (former Vélodrome)
  160672184,  // Planétarium Rio Tinto Alcan (pavilion)
  1284741135, // Planétarium east aluminum cone
  1284741136, // Planétarium west aluminum cone
  1284741137, // Planétarium roof part
  95436479,   // Stade Saputo
  1299817869, // Stade Saputo west roof
  1299817870, // Stade Saputo main U roof
  46866400,   // Centre Pierre-Charbonneau
]);
```
All surrounding Hochelaga-Maisonneuve / Rosemont residential and commercial OSM buildings outside this set remain active as normal open-data chunks.

## 4. Required Attribution Strings
Keep attribution visible in the OSD corner during flight and full licence text in the About dialog:
- **OSD (compact):** `© OpenStreetMap contributors · Ville de Montréal (CC BY 4.0) · Mapzen/AWS Terrain`
- **About / Licences dialog:**
  - *Map footprints & surrounding buildings:* © OpenStreetMap contributors (ODbL 1.0 — https://www.openstreetmap.org/copyright).
  - *Olympic Park elevation verification / interim surface model:* Données ouvertes de la Ville de Montréal, Modèle numérique de surface (MNS) 2015, licensed under CC BY 4.0 (https://donnees.montreal.ca/dataset/modele-numerique-de-surface-mns).
  - *Terrain elevation:* Mapzen / AWS Open Data Terrarium tiles.
