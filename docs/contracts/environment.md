# Environment contract

Physics consumes the v1.2 NED environment interface. The Environment team's `NedEnvironmentAdapter` can be assigned directly; until that package lands, the sim uses a calm ISA default.

## Interface

```ts
interface EnvironmentSample {
  windNed: { x: number; y: number; z: number };
  density: number;
  temperatureK?: number;
  pressurePa?: number;
  densityRatio?: number;
  precipitation?: { dragMultiplier: number; thrustMultiplier: number };
  battery?: { capacityMultiplier: number; resistanceMultiplier: number };
}

interface Environment {
  sample(t: number, posNed: { x: number; y: number; z: number }): EnvironmentSample;
  reset?(seed?: number): void;
}
```

Source of truth: `src/physics/ref/environment.ts`. `src/environment/calm.ts` re-exports `CALM_ISA` as `CALM_ENVIRONMENT`.

`CALM_ENVIRONMENT.sample()` returns calm air, density `1.225` kg/m³, 15 °C, 101325 Pa.

## Physics wiring

`FlightInputs.environment` carries the active `Environment` into every physics step. `aether-physics-v1` calls `sample(t, posNed)` once at the start of each step and copies the whole sample. It never retains the sample object.

Each factor is applied once:

- `densityRatio`, or `density / 1.225` when the ratio is absent, scales thrust, aerodynamic motor torque, and drag.
- `precipitation.dragMultiplier` scales body and rotor drag.
- `precipitation.thrustMultiplier` scales thrust and aerodynamic motor torque.
- Battery capacity and resistance come from the physics-owned cell temperature, which starts at 20 °C and self-heats with I²R.

Until the Environment module lands, the default sampler is neutral: densityRatio 1, multipliers 1, wind 0.

## Out of scope for this stub

- Time-varying gusts, turbulence, or shear
- Density altitude from temperature and pressure
- Precipitation effects on drag, vision, or the camera
- UI for choosing a weather preset
