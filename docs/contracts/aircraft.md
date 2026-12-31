# Aircraft contract

Owners of the drone catalog, 3D airframes, and the selection screen should code against this contract. The sim loads whatever catalog satisfies it. Do not reach into `PlaceholderQuadModel` or the primitive mesh from catalog code.

Numerical source of truth: `data/drone-catalog.json` (physics-schema shape, 23 aircraft). The app catalog `public/data/aircraft.json` is generated from that file by `scripts/build-aircraft-catalog.mjs`. The runtime type is the version 2 definition below: existing fields stay, and the new catalog fields are added rather than converted through a runtime adapter.

## Catalog file

Default URL: `/data/aircraft.json`

```ts
interface AircraftCatalog {
  version: number; // 2
  aircraft: AircraftDefinition[];
  mainLineup?: string[];
  archivedAlternates?: string[];
}
```

`parseAircraftCatalog(data)` validates the file and rejects duplicate ids. `loadAircraftCatalog(url?)` fetches and validates it. Zod objects are loose: unknown keys are kept.

## Coordinates

- Physics state is world **NED** and body **FRD**. The quaternion is `[w, x, y, z]` body→world. `RigidBodyState.position` is north, east, down. Ground contact uses the NED down axis.
- Visual assets are glTF: meters, **+Y up**, **-Z forward**, **+X right**, origin at the center of mass, scale `[1, 1, 1]`.
- The renderer is the only place that converts. `nedToRender` uses the active world's `renderBasis`. The canonical glTF basis maps NED `(north, east, down)` to `(east, -down, -north)`. Body FRD maps to the asset frame as `[body y, -body z, -body x]`.
- World implementations may keep a Y-up query surface for Three.js scenes. `NedCollisionWorld` converts those queries into the NED contract with the same world basis before the flight model sees them.

## `AircraftDefinition`

```ts
type Vec3 = [number, number, number];

interface AircraftDefinition {
  id: string;
  name: string;
  category: string;
  placeholder: boolean;
  notes: string;
  massKg: number;
  frameSizeMm: number;
  armLengthM: number;
  propSizeIn: number;
  motorKv: number;
  cellCount: number;
  maxThrustN: number;
  dragLinear: number;
  dragQuadratic: number;
  rates: {
    type: "betaflight" | "actual";
    rcRate: [number, number, number];
    superRate: [number, number, number];
    expo: [number, number, number];
  };
  camera: {
    node: string;
    positionM: Vec3;
    uptiltDeg: number;          // catalog range, including -90 .. 60, and within minTiltDeg..maxTiltDeg
    minTiltDeg: number;
    maxTiltDeg: number;
    mountType: "fixed" | "gimbal-1axis" | "gimbal-3axis";
    stabilized: boolean;
    fovHorizontalDeg: number;   // 5 .. 180
    publishedFovDeg: number;
    lenses: Array<{
      name: string;
      publishedFovDeg: number;
      fovHorizontalDeg: number; // 5 .. 180
    }>;
  };
  specSource?: string;
  flightModelId: string;
  modelAsset?: string;          // legacy LOD0 path; still requires an approved license
  active: boolean;
  mainLineup: boolean;
  class: "freestyle5" | "race5" | "cinewhoop" | "tinywhoop" | "longrange7" | "dji_fpv" | "dji_camera";
  djiEquivalent: string | null;
  physics: AircraftParams;      // full FPV Physics parameter object
  sources: string[];
  visual: {
    fallback: "procedural";
    proceduralShape: string;
    primaryColor: string;
    ducts: boolean;
    ductGeometry?: {
      segmentsByLod: [number, number, number];
      tipClearanceM: number;
      innerRadiusM: number;
      wallThicknessM: number;
      outerRadiusM: number;
      outerSupportLengthM: number;
      outerSupportWidthM: number;
      adjacentGapM: number;
      mergedShroud: boolean;
    };
    transform: {
      units: "m";
      upAxis: "+Y";
      forwardAxis: "-Z";
      rightAxis: "+X";
      origin: "center_of_mass";
      scale: [1, 1, 1];
      groundOffsetM: number;
    };
    envelopeM: { length: number; width: number; height: number };
    lods: Array<{
      level: 0 | 1 | 2;
      distanceM: number;
      assetPath: string | null;
      maxTriangles: number;
      castShadow: boolean;
    }>;
    license: null | {
      sourceUrl: string;
      author: string;
      license: string;
      licenseUrl: string;
      attribution: string;
      approved: boolean;
    };
    propellers: Array<{
      motorIndex: 0 | 1 | 2 | 3;
      node: string;
      positionM: Vec3;
      diameterM: number;
      blades: number;
      spinAxis: Vec3;
      direction: "clockwise" | "counterclockwise";
      rotationSign: -1 | 1;
    }>;
    leds: Array<{
      name: string;
      node: string;
      positionM: Vec3;
      color: string;
      role: "status" | "orientation";
    }>;
  };
}
```

`AircraftParams` follows `data/aircraft-params.schema.ts`. Catalog `rates` must match `physics.control.rates`.

Optional `physics.control.gps` enables the vertical setpoint shaper. `verticalDecelMaxMps2` is a number or `{ cine, normal, sport }` in m/s² (defaults 7.5 / 7.5 / 8.0). `verticalJerkMaxMps3` defaults to 35. The shaper is on by default for the DJI FPV. Optional `verticalBrakeJerkFactor` (0–20, default 4.2 on DJI FPV and 0 otherwise) sets continuous braking jerk to `max(verticalJerkMaxMps3, verticalBrakeJerkFactor × aMax² / |v0|)`; 0 disables adaptive jerk.

Optional `physics.geometry.contact.feet[]` contains supporting contact spheres `{ x, y, z, radiusM? }`. Centres are body FRD metres relative to the CG; the default radius is 0.005 m. DJI FPV has four default feet matching its landing legs. An explicit array replaces those defaults, and an empty array disables them.

Actual-rate catalog numbers are Betaflight CLI values: center sensitivity = `rcRate * 10` deg/s, max rate = `superRate * 10` deg/s, expo = `expo / 100`. Classic Betaflight rates remain supported.

### License rules

The validator rejects any external asset (`visual.lods[].assetPath` or legacy `modelAsset`) unless `visual.license` is present, `approved` is true, and the license is commercial-safe: CC0, public domain, CC BY, or project-owned. CC BY-NC, CC BY-ND, CC BY-SA, editorial-only, and other noncommercial or unclear licenses are rejected.

All current aircraft are procedural (`assetPath: null`, `license: null`). No DJI meshes ship in this catalog.

### Aliases

Saved settings and old seed ids still resolve:

| Previous id | Catalog id |
| --- | --- |
| `dji-mini-fpv` | `dji-mini-3` |
| `freestyle-5in` | `generic-5-freestyle` |
| `cinewhoop-3in` | `generic-3-cinewhoop` |
| `tinywhoop-65mm` | `generic-tiny-whoop` |
| `longrange-7in` | `generic-7-long-range` |

The selector lists `active: true` aircraft only. Archived Mini 4 Pro stays in the file for restore/compare.

## Flight model

`flightModelId` selects a registered `FlightModel` from `src/physics/registry.ts`.

```ts
interface FlightModel {
  readonly id: string;
  init(aircraft: AircraftDefinition, spawn: SpawnPose): void;
  step(inputs: FlightInputs, dt: number, world: CollisionWorld): void;
  getState(): RigidBodyState;
  reset(spawn: SpawnPose): void;
}
```

Register a replacement with `registerFlightModel(id, factory)`. Catalog entries use `aether-physics-v1`, the physics-team reference model. `placeholder-quad` stays registered for debugging (`?flightModel=placeholder-quad`).

`FlightInputs` includes `environment` (see `docs/contracts/environment.md`). `step` must stay a pure function of state, inputs, `dt`, aircraft params, and the collision queries for that step. No wall clock and no `Math.random`. The default physics step remains 1 ms.

## 3D asset

`loadAircraftVisual(aircraft)` in `src/render/aircraftVisual.ts`:

1. If LOD0 `assetPath` or legacy `modelAsset` is set and `visual.license.approved` is true, load it with Three.js `GLTFLoader`.
2. Otherwise build a procedural airframe from `visual` geometry, with propellers at `visual.propellers[]` and LEDs at `visual.leds[]`.

The selection screen may replace the current `<select id="aircraft-selector">`, but it must keep `data-testid="aircraft-selector"` until the e2e smoke test is updated, and it must call the same catalog loader.

## Adding an aircraft

1. Add the physics-schema entry to `data/drone-catalog.json`.
2. Run `node scripts/build-aircraft-catalog.mjs`.
3. Set `flightModelId` to a registered model.
4. Leave `visual.lods[].assetPath` null unless an approved license record is present.
5. Run `npm test`.
