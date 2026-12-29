# Environment contract (placeholder)

This file is a stub. A separate owner will deliver the real environment contract. Until then the sim uses a constant calm default and does not model weather.

## Current placeholder

```ts
type WeatherPresetId = "calm" | "windy" | "cloudy" | "sunny" | "rain" | "snow";

interface WindVectorField {
  sample(position: Vec3, time: number): Vec3;
}

interface Environment {
  weatherPresetId: WeatherPresetId;
  airDensityKgM3: number;
  wind: WindVectorField;
}
```

Source of truth for the stub: `src/environment/types.ts` and `src/environment/calm.ts`.

`CALM_ENVIRONMENT` is:

- `weatherPresetId`: `"calm"`
- `airDensityKgM3`: `1.225` (ISA sea-level placeholder)
- `wind.sample()`: always `{ x: 0, y: 0, z: 0 }`

## Physics wiring

`FlightInputs.environment` carries the active `Environment` into every physics step. The placeholder quad currently reads the wind sample and leaves the calm default aerodynamically inert. Do not add weather gameplay here; wait for the real contract.

## Out of scope for this stub

- Time-varying gusts, turbulence, or shear
- Density altitude from temperature and pressure
- Precipitation effects on drag, vision, or the camera
- UI for choosing a weather preset
