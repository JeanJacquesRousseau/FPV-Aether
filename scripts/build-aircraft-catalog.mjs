#!/usr/bin/env node
/**
 * Build public/data/aircraft.json from the drone-models source catalog.
 * The research file stays the numerical source of truth. App fields are added
 * on top of the source objects so unknown keys survive the round trip.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const source = JSON.parse(readFileSync(join(root, "data/drone-catalog.json"), "utf8"));

const CATEGORY = {
  freestyle5: "freestyle",
  race5: "race",
  cinewhoop: "cinewhoop",
  tinywhoop: "whoop",
  longrange7: "long-range",
  dji_fpv: "dji-fpv",
  dji_camera: "camera",
};

const MOUNT = {
  "fixed adjustable": "fixed",
  "1-axis gimbal": "gimbal-1axis",
  "3-axis gimbal": "gimbal-3axis",
};

function physicsFrom(entry) {
  const { catalog: _catalog, ...physics } = entry;
  return physics;
}

function sourcesFrom(entry) {
  const urls = new Set();
  for (const item of entry.catalog.sources ?? []) {
    if (typeof item === "string" && item.length > 0) urls.add(item);
  }
  for (const value of Object.values(entry.sources ?? {})) {
    if (value && typeof value.source === "string" && /^https?:\/\//.test(value.source)) {
      urls.add(value.source);
    }
  }
  return [...urls];
}

function notesFrom(entry) {
  const notes = entry.catalog.notes ?? [];
  if (notes.length > 0) return notes.join(" ");
  return `${entry.displayName} catalog entry. Derived simulation values are estimates.`;
}

function mapAircraft(entry) {
  const rendering = entry.catalog.rendering;
  const mount = rendering.cameraMount;
  const mountType = MOUNT[mount.type];
  if (!mountType) {
    throw new Error(`Unknown camera mount type "${mount.type}" on ${entry.id}`);
  }
  const physics = physicsFrom(entry);
  const maxThrustN = 4 * physics.propulsion.kT * physics.propulsion.maxOmegaRadS ** 2;
  const sourceLenses = rendering.lenses ?? [];
  const lenses = (sourceLenses.length > 0 ? sourceLenses : [{
    name: "Main",
    publishedFovDeg: mount.publishedFovDeg,
  }]).map((lens) => ({
    ...lens,
    fovHorizontalDeg: lens.fovHorizontalDeg ?? lens.publishedFovDeg ?? mount.renderFovHorizontalDeg,
  }));

  return {
    ...entry.catalog,
    id: entry.id,
    name: entry.displayName,
    category: CATEGORY[entry.class] ?? entry.class,
    placeholder: Boolean(entry.provisional),
    notes: notesFrom(entry),
    massKg: physics.mass.auwKg,
    frameSizeMm: physics.geometry.wheelbaseM * 1000,
    armLengthM: physics.geometry.wheelbaseM / 2,
    propSizeIn: physics.geometry.propDiameterM / 0.0254,
    motorKv: physics.propulsion.motorKv,
    cellCount: physics.battery.cells,
    maxThrustN,
    dragLinear: physics.aero.linRotorDrag.x,
    dragQuadratic: physics.aero.quadDrag.x,
    rates: physics.control.rates,
    camera: {
      ...mount,
      node: mount.node,
      positionM: mount.positionM,
      uptiltDeg: mount.defaultUpTiltDeg,
      minTiltDeg: mount.minTiltDeg,
      maxTiltDeg: mount.maxTiltDeg,
      mountType,
      stabilized: Boolean(mount.stabilized),
      fovHorizontalDeg: mount.renderFovHorizontalDeg,
      publishedFovDeg: mount.publishedFovDeg,
      lenses,
    },
    specSource: sourcesFrom(entry)[0],
    flightModelId: "aether-physics-v1",
    active: Boolean(entry.catalog.active),
    mainLineup: Boolean(entry.catalog.mainLineup),
    class: entry.class,
    djiEquivalent: entry.catalog.djiEquivalent ?? null,
    physics,
    sources: sourcesFrom(entry),
    visual: {
      ...rendering,
      fallback: "procedural",
      proceduralShape: rendering.shape,
      primaryColor: rendering.primaryColor,
      ducts: Boolean(rendering.ducts),
      transform: rendering.transform,
      envelopeM: rendering.envelopeM,
      lods: rendering.lods.map((lod) => ({
        ...lod,
        assetPath: lod.assetPath ?? null,
      })),
      license: rendering.license ?? null,
      propellers: rendering.motorPositionsM.map((motor) => ({
        ...motor,
        motorIndex: motor.motorIndex,
        node: motor.node,
        positionM: [motor.x, motor.y, motor.z],
        diameterM: physics.geometry.propDiameterM,
        blades: rendering.visualPropellerBlades,
        spinAxis: motor.spinAxis,
        direction: motor.direction,
        rotationSign: motor.rotationSign,
      })),
      leds: rendering.leds,
    },
  };
}

const aircraft = source.aircraft.map(mapAircraft);
const catalog = {
  ...source,
  version: 2,
  mainLineup: source.mainLineup,
  djiEquivalent: source.djiEquivalent,
  archivedAlternates: source.archivedAlternates,
  aircraft,
};

writeFileSync(join(root, "public/data/aircraft.json"), `${JSON.stringify(catalog, null, 2)}\n`);
const sliceCraft = aircraft.find((item) => item.id === "dji-fpv");
if (!sliceCraft) throw new Error("dji-fpv missing from the built catalog");
writeFileSync(
  join(root, "public/data/aircraft-slice.json"),
  `${JSON.stringify({ version: 2, aircraft: [sliceCraft], mainLineup: ["dji-fpv"] }, null, 2)}\n`,
);
console.log(`Wrote ${aircraft.length} aircraft to public/data/aircraft.json`);
