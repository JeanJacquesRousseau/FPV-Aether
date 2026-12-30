# Collision materials

Every `queryCollision` and `sweepCollision` hit carries a `material`:

`grass` | `asphalt` | `concrete` | `wood` | `snow` | `water`

The mapping lives in `src/world/surfaceMaterial.ts`.

| Source | Rule | Material |
| --- | --- | --- |
| Water | Point is inside the water grid index, or coastal sea at ≤ 0.25 m | `water` |
| Olympic Stadium GLB | Landmark collision mesh | `concrete` |
| OSM highway | Default paved road | `asphalt` |
| OSM highway | `surface=concrete` | `concrete` |
| OSM highway | `highway=boardwalk` or `surface=wood` | `wood` |
| OSM building | Default | `concrete` |
| OSM building | `building=hut/cabin/shed` or wood material tags | `wood` |
| OSM landuse / leisure / natural | grass, meadow, park, forest, farmland, pitch, garden | `grass` |
| OSM landuse | industrial, commercial, retail, construction, residential | `concrete` |
| OSM natural / landuse | `snow`, `glacier`, `winter_sports` | `snow` |
| Terrain default | No matching road or landuse | `grass` |

`sweepCollision(from, to, radius)` is optional on `CollisionWorld`. It returns `{ hit, toi, point, normal, material, startedInside }` with `toi` in 0..1.
