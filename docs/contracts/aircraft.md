# Aircraft contract

Owners of the drone catalog, 3D airframes, and the selection screen should code against this contract. The sim loads whatever catalog satisfies it. Do not reach into `PlaceholderQuadModel` or the primitive mesh from catalog code.

## Catalog file

Default URL: `/data/aircraft.json`

```ts
interface AircraftCatalog {
  version: number;
  aircraft: AircraftDefinition[];
}
```

`parseAircraftCatalog(data)` validates the file and rejects duplicate ids. `loadAircraftCatalog(url?)` fetches and validates it.

## `AircraftDefinition`

```ts
interface RateAxis {
  rcRate: number;    // > 0
  superRate: number; // 0 .. 0.99
  expo: number;      // 0 .. 1
}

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
    roll: RateAxis;
    pitch: RateAxis;
    yaw: RateAxis;
  };
  camera: {
    uptiltDeg: number;         // 0 .. 60
    fovHorizontalDeg: number;  // 40 .. 180
  };
  specSource?: string;
  dimensionsMm?: {
    foldedLwh: [number, number, number];
    unfoldedWithPropellersLwh: [number, number, number];
  };
  maxSpeedMs?: {
    ascent: number;
    descent: number;
    horizontal: number;
  };
  flightModelId: string;
  /** Optional glTF or GLB path/URL. Missing or unloadable assets use a primitive mesh. */
  modelAsset?: string;
}
```

Source of truth: `src/data/aircraftCatalog.ts` (`aircraftSchema`, `AircraftDefinition`, `parseAircraftCatalog`, `loadAircraftCatalog`).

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

Register a replacement with `registerFlightModel(id, factory)`. The current placeholder id is `placeholder-quad`.

`FlightInputs` includes `environment` (see `docs/contracts/environment.md`). `step` must stay a pure function of state, inputs, `dt`, aircraft params, and the collision queries for that step. No wall clock and no `Math.random`.

## 3D asset

`loadAircraftVisual(aircraft)` in `src/render/aircraftVisual.ts`:

1. If `modelAsset` is set, load it with Three.js `GLTFLoader`.
2. If the path is absent or the load fails, build a primitive quad from `frameSizeMm`, `propSizeIn`, and `category`.

Expected glTF frame when an asset is supplied:

- units: meters
- +Y up
- nose along -Z
- origin at the center of mass

The selection screen may replace the current `<select id="aircraft-selector">`, but it must keep `data-testid="aircraft-selector"` until the e2e smoke test is updated, and it must call the same catalog loader.

## Adding an aircraft

1. Append an object to `public/data/aircraft.json` with every required field.
2. Set `flightModelId` to a registered model.
3. Optionally set `modelAsset` to a `.glb` or `.gltf` under `public/`.
4. Mark unmeasured numbers with `"placeholder": true` and say so in `notes`.
5. When an entry uses published manufacturer figures, cite the source in `specSource` and `notes`. DJI Mini 3 mass, dimensions, max speeds, and camera FOV come from https://www.dji.com/mini-3/specs. Remaining Mini 3 flight-model numbers stay placeholders.
6. Run `npm test`.
