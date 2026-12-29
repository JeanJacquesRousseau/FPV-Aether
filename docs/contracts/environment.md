# Environment contract

The environment module owns weather, atmosphere, lighting, fog and sky. Physics consumes a deterministic NED sample. Worlds only provide location hints.

## Physics boundary

```ts
interface Environment {
  sample(t: number, posNed: Vec3): EnvironmentSample;
  reset?(seed?: number): void;
  airDensity?(altitudeMslM: number): number;
}
```

`sample(t, posNed)` is called once at the start of each 1 ms physics step. The same seed, time and position always return the same wind, density, temperature and pressure. Wind is air velocity in local NED. The placeholder flight model uses relative wind `v - windNed`; it does not apply wind as a direct force.

Calm default: `CALM_ENVIRONMENT` in `src/environment/calm.ts`, or `EnvironmentModel` with the `calm` preset.

## Ownership

- `src/environment/` — pure TypeScript core, presets, weather settings.
- `src/render/environment/environmentRenderer.ts` — scene lights, fog, sky, clouds, precipitation, quality tiers.
- Worlds do not set `scene.background`, `scene.fog`, or lights. They may expose terrain, buildings, latitude, longitude and time zone.

## Pause and weather menu

Opening Weather (button, **P**, or DualShock 4 Options) pauses physics and captures input. Sticks and buttons drive the menu only. An intentional pause does not trigger RX-loss failsafe. If a real-world location falls back to the test field, the selected weather is kept and lighting uses the test-field geometry.

## Quality tiers

Low / Medium / High cap rain and snow particles at 2,000/3,000, 8,000/12,000 and 20,000/30,000. Physics stays at 1 kHz on every tier.
