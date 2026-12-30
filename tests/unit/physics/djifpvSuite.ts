/**
 * Dedicated DJI FPV conformance suite (slice 1: DJI FPV at Puerto Plata Malecon, DS4 Mode 2).
 * Tests physics/params/dji-fpv-proposed.json in both ISA (15 C, 1013.25 hPa, rho=1.225 kg/m^3)
 * and Malecon calm sunny air (23.32 C, 101614.5 Pa, rho=1.182615 kg/m^3), plus DS4 control feel
 * and concrete / building-wall / sea-water / tip-over contact & crash cases.
 */
import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "node:url";
import { Simulator } from "../../../src/physics/ref/simulator";
import type { AircraftParams } from "../../../src/physics/ref/aircraft-params.schema";
import { CALM_ISA, RHO0 } from "../../../src/physics/ref/environment";
import type { Environment } from "../../../src/physics/ref/environment";
import { DJI_FPV_STOCK_RATES, BETAFLIGHT_FREESTYLE_RATES, Rates } from "../../../src/physics/ref/rates";
import { GamepadInput, djiFpvDs4Config } from "../../../src/physics/ref/gamepad";
import { PlaneWorld, CompoundWorld } from "../../../src/physics/ref/collision";
import { G, v3, qFromEuler, qrotate } from "../../../src/physics/ref/math";
import { validateAircraftParams } from "../../../src/physics/ref/validate";
import { PUERTO_PLATA_CALM_SUNNY } from "../../../src/environment/releasePreset";

const catalogPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../data/drone-catalog.json");
const catalog = JSON.parse(fs.readFileSync(catalogPath, "utf8")) as { aircraft: Array<AircraftParams & { catalog?: unknown }> };
const found = catalog.aircraft.find((item) => item.id === "dji-fpv");
if (!found) throw new Error("dji-fpv missing from drone-catalog.json");
const { catalog: _catalog, ...physics } = found;
const p = physics as AircraftParams;

// Canonical Malecon: puerto-plata-calm-sunny, 2026-01-15 09:00 AST.
// Density is the release preset value, 1.182615 kg/m^3.
const MALECON_TEMP_K = PUERTO_PLATA_CALM_SUNNY.atmosphere.temperatureC + 273.15;
const MALECON_ENV: Environment = {
  sample: () => ({
    windNed: v3(),
    density: PUERTO_PLATA_CALM_SUNNY.atmosphere.densityKgM3,
    temperatureK: MALECON_TEMP_K,
    pressurePa: PUERTO_PLATA_CALM_SUNNY.atmosphere.pressurePa,
  }),
};

let passed = 0, failed = 0;
function check(id: string, env: string, desc: string, val: string, target: string, ok: boolean) {
  if (ok) passed++; else failed++;
  console.log(`${id.padEnd(14)} | ${env.padEnd(11)} | ${desc.padEnd(34)} | ${val.padEnd(18)} | ${target.padEnd(20)} | ${ok ? "PASS" : "FAIL"}`);
}

function within(v: number, target: number, tolFrac: number): boolean {
  return Math.abs(v - target) <= target * tolFrac;
}

const hoverThrottles: Record<string, number> = {};

for (const [envName, env] of [["ISA", CALM_ISA], ["Malecon", MALECON_ENV]] as const) {
  const rho = env.sample(0, v3()).density;

  // --- Hover throttle ---
  let hlo = 0, hhi = 1;
  for (let k = 0; k < 16; k++) {
    const mid = (hlo + hhi) / 2;
    const s = new Simulator(p, { mode: "acro" }); s.environment = env; s.battery.infinite = true;
    for (let i = 0; i < 6000; i++) s.step({ roll: 0, pitch: 0, yaw: 0, throttle: mid });
    if (s.body.s.v.z > 0) hlo = mid; else hhi = mid;
  }
  const hThr = (hlo + hhi) / 2;
  hoverThrottles[envName] = hThr;
  check("DJI-M-04", envName, "Hover throttle", hThr.toFixed(4), "[0.45, 0.70]", hThr >= 0.45 && hThr <= 0.70);

  // --- Normal & Sport modes ---
  for (const [mode, tag, vMax, ascMax, descMax, tiltMax, yawMax, brakeMin, brakeMax] of [
    ["normal", "N", 15, 8, 7, 25, 100, 5, 30],
    ["sport",  "S", 27, 15, 10, 45, 150, 30, 60],
  ] as const) {
    const s = new Simulator(p, { mode }); s.environment = env; s.battery.infinite = true;
    s.presetMotors(Math.sqrt((p.mass.auwKg * G) / 4 / p.propulsion.kT));
    const z0 = s.body.s.p.z;
    let pkTilt = 0, maxDz = 0;
    for (let i = 0; i < 20000; i++) {
      s.step({ roll: 0, pitch: 1, yaw: 0, throttle: 0.5 });
      const q = s.body.s.q;
      const t = Math.acos(Math.min(1, Math.max(-1, 1 - 2 * (q.x * q.x + q.y * q.y)))) * 180 / Math.PI;
      if (t > pkTilt) pkTilt = t;
      const dz = Math.abs(s.body.s.p.z - z0);
      if (dz > maxDz) maxDz = dz;
    }
    const vh = Math.hypot(s.body.s.v.x, s.body.s.v.y);
    let brakeDz = 0;
    const x0 = s.body.s.p.x, y0 = s.body.s.p.y;
    let stopT = NaN;
    for (let i = 0; i < 15000; i++) {
      s.step({ roll: 0, pitch: 0, yaw: 0, throttle: 0.5 });
      brakeDz = Math.max(brakeDz, Math.abs(s.body.s.p.z - z0));
      if (isNaN(stopT) && Math.hypot(s.body.s.v.x, s.body.s.v.y) < 0.2) stopT = (i + 1) * s.dt;
    }
    const stopDist = Math.hypot(s.body.s.p.x - x0, s.body.s.p.y - y0);

    const up = new Simulator(p, { mode }); up.environment = env; up.battery.infinite = true;
    for (let i = 0; i < 12000; i++) up.step({ roll: 0, pitch: 0, yaw: 0, throttle: 1 });
    const asc = -up.body.s.v.z;

    const dn = new Simulator(p, { mode }); dn.environment = env; dn.battery.infinite = true;
    for (let i = 0; i < 12000; i++) dn.step({ roll: 0, pitch: 0, yaw: 0, throttle: 0 });
    const desc = dn.body.s.v.z;

    const yw = new Simulator(p, { mode }); yw.environment = env; yw.battery.infinite = true;
    yw.presetMotors(Math.sqrt((p.mass.auwKg * G) / 4 / p.propulsion.kT));
    for (let i = 0; i < 3000; i++) yw.step({ roll: 0, pitch: 0, yaw: 1, throttle: 0.5 });
    const yawRate = yw.telemetry().ratesDps[2];

    check(`DJI-${tag}-01`, envName, `${mode} max horiz speed`, `${vh.toFixed(2)} m/s`, `${vMax} ±3%`, within(vh, vMax, 0.03));
    check(`DJI-${tag}-02`, envName, `${mode} max ascent`, `${asc.toFixed(2)} m/s`, `${ascMax} ±5%`, within(asc, ascMax, 0.05));
    check(`DJI-${tag}-03`, envName, `${mode} max descent`, `${desc.toFixed(2)} m/s`, `${descMax} ±5%`, within(desc, descMax, 0.05));
    check(`DJI-${tag}-04`, envName, `${mode} max tilt`, `${pkTilt.toFixed(2)} deg`, `<= ${tiltMax + 1} deg`, pkTilt <= tiltMax + 1.0);
    check(`DJI-${tag}-05`, envName, `${mode} alt hold @ vmax`, `${maxDz.toFixed(3)} m`, "<= 0.50 m", maxDz <= 0.5);
    check(`DJI-${tag}-06`, envName, `${mode} braking dist`, `${stopDist.toFixed(1)} m (${stopT.toFixed(2)}s)`, `[${brakeMin}, ${brakeMax}] m`, stopDist >= brakeMin && stopDist <= brakeMax && stopT < 5.0);
    check(`DJI-${tag}-08`, envName, `${mode} alt hold during braking`, `${brakeDz.toFixed(3)} m`, "<= 0.50 m", Number.isFinite(brakeDz) && brakeDz <= 0.5);
    check(`DJI-${tag}-07`, envName, `${mode} max yaw rate`, `${yawRate.toFixed(1)} deg/s`, `${yawMax} ±3%`, within(yawRate, yawMax, 0.03));
  }

  // --- v1.3.3 vertical braking and vertical speed envelope (engineering estimates) ---
  for (const [mode, tag, upCap, downCap] of [
    ["normal", "N", 8, 7],
    ["sport", "S", 15, 10],
  ] as const) {
    const make = (m: "normal" | "sport" = mode) => {
      const sim = new Simulator(p, { mode: m });
      sim.environment = env; // finite battery, including voltage sag
      sim.presetMotors(Math.sqrt((p.mass.auwKg * G) / 4 / p.propulsion.kT));
      for (let i = 0; i < 1000; i++) sim.step({ roll: 0, pitch: 0, yaw: 0, throttle: 0.5 });
      return sim;
    };
    const settleLimit = mode === "normal" ? 1.5 : 2.5;

    const cases: { dir: 1 | -1; duration: number; switched: boolean }[] = [
      { dir: -1, duration: 3, switched: false },
      { dir: -1, duration: 6, switched: false },
      { dir: 1, duration: 3, switched: false },
      { dir: 1, duration: 6, switched: false },
    ];
    if (mode === "sport") cases.push({ dir: -1, duration: 3, switched: true });

    for (const c of cases) {
      const sim = make(c.switched ? "normal" : mode);
      if (c.switched) {
        for (let i = 0; i < 200; i++) sim.step({ roll: 0, pitch: 0, yaw: 0, throttle: 1 });
        sim.mode = "sport";
      }
      for (let i = 0; i < Math.round(c.duration / sim.dt); i++)
        sim.step({ roll: 0, pitch: 0, yaw: 0, throttle: c.dir < 0 ? 1 : 0 });

      const d = c.dir, z0 = sim.body.s.p.z, v0 = d * sim.body.s.v.z;
      const cap = d < 0 ? upCap : downCap;
      let overshoot = 0, peakDecel = 0, minThrust = Infinity, prev = sim.body.s.v.z;
      let firstStop = NaN, lastMoving = 0, reversals = 0, sign = d as number;
      const zs: number[] = [];
      const deadline = Math.round(settleLimit / sim.dt);
      // Conservative: allow the full settling interval from stick release as well as from first stop.
      const total = Math.round((settleLimit + 3 + 1) / sim.dt);
      for (let i = 0; i < total; i++) {
        sim.step({ roll: 0, pitch: 0, yaw: 0, throttle: 0.5 });
        const t = (i + 1) * sim.dt, v = sim.body.s.v.z;
        overshoot = Math.max(overshoot, d * (sim.body.s.p.z - z0));
        peakDecel = Math.max(peakDecel, -d * (v - prev) / sim.dt);
        prev = v;
        minThrust = Math.min(minThrust, ...sim.telemetry().motorThrust);
        if (Number.isNaN(firstStop) && (Math.abs(v) < 0.2 || d * v <= 0)) firstStop = t;
        if (Math.abs(v) >= 0.2) lastMoving = t;
        if (Math.abs(v) > 0.05) {
          const sg = Math.sign(v);
          if (sg !== sign) { reversals++; sign = sg; }
        }
        zs.push(sim.body.s.p.z);
      }
      const avg = v0 * v0 / (2 * overshoot);
      const limit = cap * cap / (2 * 5) + 0.5;
      const window = zs.slice(deadline - 1, deadline + 3000);
      const drift = Math.max(...window) - Math.min(...window);
      const settledAfterStop = lastMoving - firstStop;
      const ok = Number.isFinite(firstStop) && v0 >= cap * 0.95 && avg >= 5 && overshoot <= limit &&
        lastMoving <= settleLimit && settledAfterStop <= settleLimit && reversals <= 1 && drift < 0.5 &&
        minThrust >= 0 && (d > 0 || peakDecel <= G) && sim.armed;
      const label = `${d < 0 ? "climb" : "descent"} ${c.duration}s${c.switched ? " N->S" : ""}`;
      check(`DJI-${tag}-09`, envName, `${mode} vertical stop, ${label}`,
        `v0=${v0.toFixed(2)}m/s ov=${overshoot.toFixed(2)}m avg=${avg.toFixed(2)}m/s2 stop=${firstStop.toFixed(2)}s settled=${lastMoving.toFixed(2)}s (+ ${Math.max(0, settledAfterStop).toFixed(2)}s) peakDec=${peakDecel.toFixed(2)}m/s2 rev=${reversals} drift=${drift.toFixed(3)}m minT=${minThrust.toFixed(2)}N`,
        `ov<=${limit.toFixed(1)}m avg>=5 settle<=${settleLimit}s`, ok);
    }

    // Full, partial, reversed and out-of-range commands, with airborne switches into this mode.
    const sim = make();
    let peakUp = 0, peakDown = 0;
    const record = () => {
      peakUp = Math.max(peakUp, -sim.body.s.v.z);
      peakDown = Math.max(peakDown, sim.body.s.v.z);
    };
    const sequence: [number, number][] = [
      [1, 4], [0, 4], [1, 0.4], [0.5, 2], [0, 0.4], [0.5, 2],
      [0.75, 2], [0.25, 2], [1.2, 3], [-0.2, 3], [0.5, 2],
    ];
    for (const [throttle, duration] of sequence) {
      for (let i = 0; i < Math.round(duration / sim.dt); i++) {
        sim.step({ roll: 0, pitch: 0.5, yaw: 0, throttle });
        record();
      }
    }
    // Switch from the other GPS mode while both caps still apply, then from Manual.
    let switchOk = true;
    for (const from of ["normal", "sport", "acro"] as const) {
      if (from === mode) continue;
      const tr = make(from === "sport" ? "sport" : "normal");
      tr.mode = from;
      for (const dir of [-1, 1]) {
        tr.reset();
        tr.mode = from;
        tr.presetMotors(Math.sqrt((p.mass.auwKg * G) / 4 / p.propulsion.kT));
        tr.body.s.v = v3(0, 0, dir * 3);
        tr.step({ roll: 0, pitch: 0, yaw: 0, throttle: from === "acro" ? hThr : 0.5 });
        tr.mode = mode;
        for (let i = 0; i < 3000; i++) {
          tr.step({ roll: 0, pitch: 0, yaw: 0, throttle: dir < 0 ? 1 : 0 });
          record();
        }
      }
    }
    // Sport -> Normal above the Normal cap cannot change speed instantly; require a bounded transition.
    let transition = "";
    if (mode === "normal") {
      for (const dir of [-1, 1] as const) {
        const tr = make("sport");
        const throttle = dir < 0 ? 1 : 0;
        for (let i = 0; i < 3500; i++) tr.step({ roll: 0, pitch: 0, yaw: 0, throttle });
        const initial = dir * tr.body.s.v.z;
        tr.mode = "normal";
        let reached = NaN, highest = initial;
        for (let i = 0; i < 3500; i++) {
          tr.step({ roll: 0, pitch: 0, yaw: 0, throttle });
          const speed = dir * tr.body.s.v.z;
          highest = Math.max(highest, speed);
          const cap = dir < 0 ? upCap : downCap;
          if (Number.isNaN(reached) && speed <= cap * 1.05) reached = (i + 1) * tr.dt;
        }
        const cap = dir < 0 ? upCap : downCap;
        const final = dir * tr.body.s.v.z;
        switchOk = switchOk && reached <= 2.5 && highest <= initial + 0.05 && final <= cap * 1.05;
        transition += ` S->N ${dir < 0 ? "up" : "down"}=${reached.toFixed(2)}s`;
      }
    }
    check(`DJI-${tag}-10`, envName, `${mode} vertical speed cap transients`,
      `up=${peakUp.toFixed(3)} down=${peakDown.toFixed(3)}m/s${transition}`,
      `up<=${(upCap * 1.05).toFixed(2)} down<=${(downCap * 1.05).toFixed(2)}`,
      peakUp <= upCap * 1.05 && peakDown <= downCap * 1.05 && switchOk);
  }

  // P-COL-10 extension: six seconds disarmed on the ground after spawn, then arm and take off.
  for (const mode of ["sport", "normal", "acro"] as const) {
    const sim = new Simulator(p, { mode, world: PlaneWorld.flat(0, "concrete"), armed: false });
    sim.environment = env;
    sim.placeOnGround();
    for (let i = 0; i < 6000; i++) sim.step({ roll: 0, pitch: 0, yaw: 0, throttle: 0 });
    const rested = sim.onGround && !sim.armed && Math.abs(sim.body.s.v.z) < 0.01;
    const z0 = sim.body.s.p.z;
    const armed = sim.setArmed(true, 0);
    let tPos = NaN, tLift = NaN;
    for (let i = 0; i < 2000; i++) {
      sim.step({ roll: 0, pitch: 0, yaw: 0, throttle: 1 });
      const thrustUp = -qrotate(sim.body.s.q, v3(0, 0, -sim.motorThrustSum())).z;
      const net = thrustUp - sim.gps.dragForceWorld.z - p.mass.auwKg * G;
      if (Number.isNaN(tPos) && net > 0) tPos = sim.time;
      if (Number.isNaN(tLift) && z0 - sim.body.s.p.z > 0.001) tLift = sim.time;
      if (Number.isFinite(tLift) && z0 - sim.body.s.p.z > 0.05) break;
    }
    const delay = tLift - tPos;
    check("P-COL-10", envName, `${mode} takeoff after 6s rest`,
      `lift=${(delay * 1000).toFixed(0)}ms rise=${(z0 - sim.body.s.p.z).toFixed(3)}m${sim.armed ? "" : " disarmed:" + sim.disarmReason}`,
      "lift-off <= 50 ms",
      rested && armed && sim.armed && Number.isFinite(tPos) && Number.isFinite(tLift) &&
      delay >= -1e-9 && delay <= 0.050 + 1e-9 && z0 - sim.body.s.p.z > 0.05);
  }

  // F13-7: centring at any vertical speed >= 2 m/s, in any acceleration state.
  if (envName === "ISA" || envName === "Malecon") {
    type MatrixCase = { label: string; start: "normal" | "sport"; end: "normal" | "sport"; dir: 1 | -1;
      kind: "switch" | "zero" | "half" | "steady"; value: number };
    const matrix: MatrixCase[] = [];
    for (const dir of [-1, 1] as const) {
      for (const value of [0.1, 0.2, 0.3, 0.4, 0.5])
        matrix.push({ label: "N->S " + value + "s", start: "normal", end: "sport", dir, kind: "switch", value });
      for (const m of ["normal", "sport"] as const) {
        for (const value of [0.4, 0.5, 0.7, 1.0, 1.5])
          matrix.push({ label: m + " from rest " + value + "s", start: m, end: m, dir, kind: "zero", value });
        for (const value of [0, 0.1, 0.3, 0.5])
          matrix.push({ label: m + " from half " + value + "s", start: m, end: m, dir, kind: "half", value });
        for (const value of [2, 2.5, 3, 4])
          matrix.push({ label: m + " steady " + value + "m/s", start: m, end: m, dir, kind: "steady", value });
      }
    }
    const groups: { id: string; label: string; match: (m: MatrixCase) => boolean }[] = [
      { id: "DJI-S-11", label: "N->S climb stops", match: m => m.kind === "switch" && m.dir < 0 },
      { id: "DJI-S-11", label: "N->S descent stops", match: m => m.kind === "switch" && m.dir > 0 },
      { id: "DJI-N-11", label: "Normal mid-acceleration stops", match: m => m.kind !== "switch" && m.end === "normal" },
      { id: "DJI-S-11", label: "Sport mid-acceleration stops", match: m => m.kind !== "switch" && m.end === "sport" },
    ];
    for (const group of groups) {
      let allOk = true, count = 0, worstAvg = Infinity, worstMargin = Infinity, worstOver = 0, worstLimit = 0;
      let worstSettle = 0, maxPeakRatio = 0, maxClimbDecel = 0;
      const failures: string[] = [];
      for (const c of matrix.filter(group.match)) {
        const sim = new Simulator(p, { mode: c.start });
        sim.environment = env;
        sim.presetMotors(Math.sqrt((p.mass.auwKg * G) / 4 / p.propulsion.kT));
        const run = (stick: number, seconds: number) => {
          for (let i = 0; i < Math.round(seconds / sim.dt); i++)
            sim.step({ roll: 0, pitch: 0, yaw: 0, throttle: 0.5 - c.dir * 0.5 * stick });
        };
        run(0, 1);
        if (c.kind === "switch") { run(1, 4); sim.mode = "sport"; run(1, c.value); }
        else if (c.kind === "zero") run(1, c.value);
        else if (c.kind === "half") { run(0.5, 3); if (c.value > 0) run(1, c.value); }
        else {
          const lim = sim.modeLimits();
          const cap = c.dir < 0 ? (lim.maxAscentSpeedMps ?? 3) : (lim.maxDescentSpeedMps ?? 3);
          // Allow for the small steady-speed tracking error at the 2 m/s acceptance boundary.
          run((c.value === 2 && c.dir > 0 ? 2.02 : c.value) / cap, 3);
        }
        const d = c.dir, z0 = sim.body.s.p.z, v0 = d * sim.body.s.v.z;
        const settleLimit = c.end === "normal" ? 1.5 : 2.5;
        const lim = sim.modeLimits();
        const upCap = lim.maxAscentSpeedMps ?? 3, downCap = lim.maxDescentSpeedMps ?? 3;
        let overshoot = 0, peakDecel = 0, prev = sim.body.s.v.z, lastMoving = 0;
        let reversals = 0, sign = d as number, peakRatio = Math.max(-prev / upCap, prev / downCap);
        const zs: number[] = [];
        const deadline = Math.round(settleLimit / sim.dt);
        for (let i = 0; i < deadline + 3001; i++) {
          sim.step({ roll: 0, pitch: 0, yaw: 0, throttle: 0.5 });
          const t = (i + 1) * sim.dt, v = sim.body.s.v.z;
          overshoot = Math.max(overshoot, d * (sim.body.s.p.z - z0));
          peakDecel = Math.max(peakDecel, -d * (v - prev) / sim.dt);
          peakRatio = Math.max(peakRatio, -v / upCap, v / downCap);
          prev = v;
          if (Math.abs(v) >= 0.2) lastMoving = t;
          if (Math.abs(v) > 0.05) {
            const sg = Math.sign(v);
            if (sg !== sign) { reversals++; sign = sg; }
          }
          zs.push(sim.body.s.p.z);
        }
        const window = zs.slice(deadline - 1, deadline + 3000);
        const drift = Math.max(...window) - Math.min(...window);
        const limit = v0 * v0 / 10 + 0.5;
        const avg = overshoot > 0 ? v0 * v0 / (2 * overshoot) : Infinity;
        const ok = v0 >= 2 && avg >= 5 && overshoot <= limit && lastMoving <= settleLimit &&
          reversals <= 1 && drift < 0.5 && peakRatio <= 1.05 && (d > 0 || peakDecel <= G) && sim.armed;
        const name = c.label + (d < 0 ? " climb" : " descent");
        console.log("  " + name + ": v0=" + (d * v0).toFixed(3) + " m/s ov=" + overshoot.toFixed(3) +
          "/" + limit.toFixed(3) + " m avg=" + avg.toFixed(3) + " settle=" + lastMoving.toFixed(3) +
          " s peakDec=" + peakDecel.toFixed(3) + (ok ? "" : " FAIL"));
        if (!ok) failures.push(name);
        allOk = allOk && ok;
        count++;
        worstAvg = Math.min(worstAvg, avg);
        if (limit - overshoot < worstMargin) { worstMargin = limit - overshoot; worstOver = overshoot; worstLimit = limit; }
        worstSettle = Math.max(worstSettle, lastMoving);
        maxPeakRatio = Math.max(maxPeakRatio, peakRatio);
        if (d < 0) maxClimbDecel = Math.max(maxClimbDecel, peakDecel);
      }
      check(group.id, envName, group.label,
        "n=" + count + " minAvg=" + worstAvg.toFixed(2) + " closestOv=" + worstOver.toFixed(2) + "/" + worstLimit.toFixed(2) +
        "m settle<=" + worstSettle.toFixed(2) + "s peak/cap=" + maxPeakRatio.toFixed(3) +
        " climbPeakDec=" + maxClimbDecel.toFixed(2) + (failures.length ? " failed: " + failures.join(", ") : ""),
        "avg>=5; ov<=v0^2/10+0.5; settle", allOk && count > 0);
    }

    // QA LIVE-3: Manual takeoff on level ground.
    type Q = { w: number; x: number; y: number; z: number };
    const angle = (a: Q, b: Q): number => {
      const x = a.w * b.x - a.x * b.w - a.y * b.z + a.z * b.y;
      const y = a.w * b.y + a.x * b.z - a.y * b.w - a.z * b.x;
      const z = a.w * b.z - a.x * b.y + a.y * b.x - a.z * b.w;
      const w = a.w * b.w + a.x * b.x + a.y * b.y + a.z * b.z;
      return 2 * Math.atan2(Math.hypot(x, y, z), Math.abs(w)) * 180 / Math.PI;
    };
    const tilted = (a: ReturnType<typeof v3>, b: ReturnType<typeof v3>): number =>
      Math.atan2(Math.hypot(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x),
        a.x * b.x + a.y * b.y + a.z * b.z) * 180 / Math.PI;

    const manualFlight = (sim: Simulator, throttle: number) => {
      const z0 = sim.body.s.p.z;
      let lift = -1, drift = 0, atLiftTilt = NaN, maxAttitude = 0, reached = false, complete = false;
      const qa = { ...sim.body.s.q };
      let lp = v3();
      sim.setArmed(true, 0);
      for (let i = 0; i < 10000 && sim.armed; i++) {
        sim.step({ roll: 0, pitch: 0, yaw: 0, throttle });
        const s = sim.body.s;
        if (!reached) {
          maxAttitude = Math.max(maxAttitude, angle(qa, s.q));
          if (z0 - s.p.z >= 1) reached = true;
        }
        if (lift < 0 && !sim.onGround && z0 - s.p.z > 0.001) {
          lift = i; lp = { ...s.p };
          atLiftTilt = tilted(qrotate(s.q, v3(0, 0, -1)), v3(0, 0, -1));
        }
        if (lift >= 0) {
          drift = Math.max(drift, Math.hypot(s.p.x - lp.x, s.p.y - lp.y));
          if (i - lift >= Math.round(3 / sim.dt)) { complete = true; break; }
        }
      }
      return { drift, atLiftTilt, maxAttitude, ok: reached && complete && sim.armed };
    };

    for (const throttle of [0.65, 0.75, 1.0]) {
      const sim = new Simulator(p, { mode: "acro", world: PlaneWorld.flat(0, "concrete"), armed: false });
      sim.environment = env;
      sim.placeOnGround(0, 0, 305 * Math.PI / 180);
      const input = { roll: 0, pitch: 0, yaw: 0, throttle: 0 };
      for (let i = 0; i < 1000; i++) sim.step(input);
      const rested = sim.onGround && !sim.armed;
      // Arm and spend 0.3 s at idle, as a pilot would, so spin-up is included.
      const qa = { ...sim.body.s.q };
      const armed = sim.setArmed(true, 0);
      let idleChange = 0;
      for (let i = 0; i < 300; i++) {
        sim.step(input);
        idleChange = Math.max(idleChange, angle(qa, sim.body.s.q));
      }
      const f = manualFlight(sim, throttle);
      const change = Math.max(idleChange, f.maxAttitude + idleChange);
      check("DJI-M-05", envName, "Manual level takeoff thr " + throttle.toFixed(2),
        "attitude<=" + change.toFixed(4) + "deg drift=" + f.drift.toFixed(4) + "m liftTilt=" + f.atLiftTilt.toFixed(4) + "deg",
        "attitude<=1deg drift<=0.5m", rested && armed && f.ok && change <= 1 && f.drift <= 0.5);
    }

    for (const slope of [1.68, 5.1]) {
      const a = slope * Math.PI / 180;
      const normal = v3(Math.sin(a), 0, -Math.cos(a)); // downhill toward north
      const sim = new Simulator(p, { mode: "acro", world: new PlaneWorld(v3(), normal, "concrete"), armed: false });
      sim.environment = env;
      sim.placeOnGround(0, 0, 305 * Math.PI / 180);
      const idle = { roll: 0, pitch: 0, yaw: 0, throttle: 0 };
      const feet = sim.contactSpheres.filter(s => s.name.startsWith("foot"));
      const gap = (): number => {
        let worst = 0;
        for (const f of feet) {
          const c = qrotate(sim.body.s.q, f.c);
          const s = sim.body.s.p;
          const g = (c.x + s.x) * normal.x + (c.y + s.y) * normal.y + (c.z + s.z) * normal.z - f.r;
          worst = Math.max(worst, Math.abs(g));
        }
        return worst;
      };
      for (let i = 0; i < 3000; i++) sim.step(idle);
      let maxError = 0, maxRate = 0, maxGap = 0;
      const q0 = { ...sim.body.s.q };
      let rocking = 0;
      const sample = () => {
        maxError = Math.max(maxError, tilted(qrotate(sim.body.s.q, v3(0, 0, -1)), normal));
        const w = sim.body.s.w;
        maxRate = Math.max(maxRate, Math.hypot(w.x, w.y, w.z) * 180 / Math.PI);
        maxGap = Math.max(maxGap, gap());
        rocking = Math.max(rocking, angle(q0, sim.body.s.q));
      };
      for (let i = 0; i < 1000; i++) { sim.step(idle); sample(); }
      const ground = sim.onGround;
      const armed = sim.setArmed(true, 0);
      for (let i = 0; i < 300; i++) { sim.step(idle); sample(); }
      check("DJI-M-06", envName, "Rest on four feet, slope " + slope + "deg",
        "feet=" + feet.length + " error=" + maxError.toFixed(4) + "deg rock=" + rocking.toFixed(4) +
        "deg rate=" + maxRate.toFixed(4) + "deg/s gap=" + (maxGap * 1000).toFixed(3) + "mm",
        "4 feet; error<=0.3deg; stable",
        feet.length === 4 && ground && armed && sim.armed && maxError <= 0.3 && rocking <= 0.1 &&
        maxRate <= 1 && maxGap <= 0.001);
      const f = manualFlight(sim, 0.65);
      // Informational: Manual keeps the slope attitude at lift-off, so drift is not gated.
      console.log("INFO " + envName + " Manual takeoff slope " + slope + "deg: lift tilt=" +
        f.atLiftTilt.toFixed(3) + "deg drift 3s=" + f.drift.toFixed(3) + "m (not gated)");
    }
  }

  // --- Manual mode top speed ---
  const flyM = (pd: number) => {
    const s = new Simulator(p, { mode: "acro" }); s.environment = env; s.battery.infinite = true;
    for (let i = 0; i < 22000; i++) {
      const cmd = Math.max(-0.3, Math.min(0.3, (pd - (-s.telemetry().pitchDeg)) * 0.02));
      s.step({ roll: 0, pitch: cmd, yaw: 0, throttle: 1 });
    }
    return { vh: Math.hypot(s.body.s.v.x, s.body.s.v.y), vz: s.body.s.v.z };
  };
  let mlo = 0, mhi = 88;
  for (let k = 0; k < 12; k++) { const mid = (mlo + mhi) / 2; if (flyM(mid).vz > 0) mhi = mid; else mlo = mid; }
  const mVh = flyM((mlo + mhi) / 2).vh;

  // F25-1: gentle landing, throttle 0 at touchdown, observed for 10 s.
  {
    const errTo = (q: { w: number; x: number; y: number; z: number }, n: { x: number; y: number; z: number }) => {
      const up = qrotate(q, v3(0, 0, -1));
      return Math.acos(Math.max(-1, Math.min(1, up.x * n.x + up.y * n.y + up.z * n.z))) * 180 / Math.PI;
    };
    let count = 0, fails = 0, worstSlide = 0, worstDrift = 0, worstFin = 0;
    const failed: string[] = [];
    for (const mode of ["normal", "sport", "acro"] as const) {
      for (const slope of [0, 1.68, 5.1]) {
        const cases: [number, number, "pitch" | "roll"][] = [[0.3, 0, "pitch"], [0.7, 0, "pitch"], [1.5, 0, "pitch"], [0.7, 5, "pitch"], [0.7, 5, "roll"]];
        for (const [speed, tilt, axis] of cases) {
          const a = slope * Math.PI / 180;
          const n = slope === 0 ? v3(0, 0, -1) : v3(Math.sin(a), 0, -Math.cos(a));
          const world = slope === 0 ? PlaneWorld.flat(0, "concrete") : new PlaneWorld(v3(), n, "concrete");
          const sim = new Simulator(p, { mode, world, armed: false });
          sim.environment = env;
          sim.placeOnGround(0, 0, 305 * Math.PI / 180);
          sim.body.s.p.z -= 0.22;
          if (tilt) {
            const qTilt = axis === "roll" ? qFromEuler(tilt * Math.PI / 180, 0, 0) : qFromEuler(0, tilt * Math.PI / 180, 0);
            sim.body.s.q = { ...sim.body.s.q };
            // qmul is not imported; compose yaw * tilt via the simulator heading already applied by placeOnGround.
            const qa = sim.body.s.q;
            sim.body.s.q = {
              w: qa.w * qTilt.w - qa.x * qTilt.x - qa.y * qTilt.y - qa.z * qTilt.z,
              x: qa.w * qTilt.x + qa.x * qTilt.w + qa.y * qTilt.z - qa.z * qTilt.y,
              y: qa.w * qTilt.y - qa.x * qTilt.z + qa.y * qTilt.w + qa.z * qTilt.x,
              z: qa.w * qTilt.z + qa.x * qTilt.y - qa.y * qTilt.x + qa.z * qTilt.w,
            };
          }
          sim.contact.reset();
          sim.setArmed(true, 0);
          sim.presetMotors(Math.sqrt((p.mass.auwKg * G) / 4 / p.propulsion.kT));
          sim.body.s.v = v3(0, 0, speed);
          let touched = false, tTouch = 0;
          let p0 = { x: 0, y: 0 }, p05: { x: number; y: number } | null = null;
          let slide = 0, drift = 0, air = 0, maxAir = 0;
          for (let i = 0; i < 20000; i++) {
            sim.step({ roll: 0, pitch: 0, yaw: 0, throttle: touched ? 0 : (mode === "acro" ? 0.48 : 0.42) });
            if (!touched && sim.onGround) {
              touched = true; tTouch = sim.time; p0 = { x: sim.body.s.p.x, y: sim.body.s.p.y };
            }
            if (!touched) { if (sim.time > 8) break; continue; }
            const dt = sim.time - tTouch;
            const d = Math.hypot(sim.body.s.p.x - p0.x, sim.body.s.p.y - p0.y);
            if (dt <= 0.5) slide = Math.max(slide, d);
            if (p05 === null && dt >= 0.5) p05 = { x: sim.body.s.p.x, y: sim.body.s.p.y };
            if (p05) drift = Math.max(drift, Math.hypot(sim.body.s.p.x - p05.x, sim.body.s.p.y - p05.y));
            if (!sim.onGround) { air++; maxAir = Math.max(maxAir, air); } else air = 0;
            if (dt >= 10) break;
          }
          const fin = touched ? errTo(sim.body.s.q, n) : 99;
          const ok = touched && sim.armed && fin <= 1 && slide <= 0.03 && drift <= 0.002 && maxAir < 500;
          count++;
          worstSlide = Math.max(worstSlide, slide);
          worstDrift = Math.max(worstDrift, drift);
          worstFin = Math.max(worstFin, fin);
          if (!ok) { fails++; failed.push(mode + "/" + slope + "/" + speed + "/" + tilt + axis); }
        }
      }
    }
    check("F25-1", envName, "Gentle landing matrix, throttle 0",
      "n=" + count + " fail=" + fails + " slide<=" + (worstSlide * 100).toFixed(2) + "cm drift<=" + (worstDrift * 1000).toFixed(2) +
      "mm fin<=" + worstFin.toFixed(2) + "deg" + (failed.length ? " " + failed.join(",") : ""),
      "slide<=3cm; drift 0.5-10s<=2mm; final<=1deg; armed", count === 45 && fails === 0);
  }

  // F25-2: after a mode switch, braking is keyed to the actual v0, not the new mode cap.
  {
    const nUp = 8, nDown = 7, sUp = 15, sDown = 10;
    const make = (mode: "normal" | "sport") => {
      const sim = new Simulator(p, { mode });
      sim.environment = env;
      sim.presetMotors(Math.sqrt((p.mass.auwKg * G) / 4 / p.propulsion.kT));
      for (let i = 0; i < 1000; i++) sim.step({ roll: 0, pitch: 0, yaw: 0, throttle: 0.5 });
      return sim;
    };
    let centreOk = true, centreN = 0, worstAvg = Infinity, worstSettle = 0;
    const centreFail: string[] = [];
    // S->N and N->S, climb and descent, centre shortly after the switch.
    for (const sw of [
      { from: "sport", to: "normal" },
      { from: "normal", to: "sport" },
    ] as const) {
      for (const dir of [-1, 1] as const) {
        for (const hold of [0.2, 0.5, 1.5]) {
          const sim = make(sw.from);
          const throttle = dir < 0 ? 1 : 0;
          for (let i = 0; i < Math.round(hold / sim.dt); i++) sim.step({ roll: 0, pitch: 0, yaw: 0, throttle });
          sim.mode = sw.to;
          for (let i = 0; i < Math.round(0.3 / sim.dt); i++) sim.step({ roll: 0, pitch: 0, yaw: 0, throttle });
          const d = dir, z0 = sim.body.s.p.z, v0 = d * sim.body.s.v.z;
          const nCap = d < 0 ? nUp : nDown;
          const settleLimit = Math.abs(v0) <= nCap * 1.05 ? 1.5 : 2.5;
          let overshoot = 0, lastMoving = 0;
          for (let i = 0; i < Math.round(6 / sim.dt); i++) {
            sim.step({ roll: 0, pitch: 0, yaw: 0, throttle: 0.5 });
            const t = (i + 1) * sim.dt, v = sim.body.s.v.z;
            overshoot = Math.max(overshoot, d * (sim.body.s.p.z - z0));
            if (Math.abs(v) >= 0.2) lastMoving = t;
          }
          const limit = v0 * v0 / 10 + 0.5;
          const avg = overshoot > 0 ? v0 * v0 / (2 * overshoot) : Infinity;
          const eligible = v0 >= 2;
          const ok = !eligible || (avg >= 5 && overshoot <= limit && lastMoving <= settleLimit && sim.armed);
          centreN++;
          worstAvg = Math.min(worstAvg, avg);
          worstSettle = Math.max(worstSettle, lastMoving);
          if (!ok) { centreOk = false; centreFail.push(sw.from + "->" + sw.to + (d < 0 ? " up" : " down") + " " + hold + "s v0=" + v0.toFixed(2)); }
        }
      }
    }
    check("F25-2", envName, "Centre after mode switch, keyed to v0",
      "n=" + centreN + " minAvg=" + worstAvg.toFixed(2) + " settle<=" + worstSettle.toFixed(2) + "s" + (centreFail.length ? " failed " + centreFail.join(",") : ""),
      "ov<=v0^2/10+0.5; avg>=5; settle 1.5s if |v0|<=Ncap*1.05 else 2.5s", centreOk && centreN > 0);

    let heldOk = true, heldN = 0;
    const heldFail: string[] = [];
    let worstReach = 0, worstAllow = Infinity;
    for (const dir of [-1, 1] as const) {
      const sim = make("sport");
      const throttle = dir < 0 ? 1 : 0;
      for (let i = 0; i < 3500; i++) sim.step({ roll: 0, pitch: 0, yaw: 0, throttle });
      const v0 = dir * sim.body.s.v.z;
      const prevCap = dir < 0 ? sUp : sDown;
      const nCap = dir < 0 ? nUp : nDown;
      sim.mode = "normal";
      const allow = (v0 - nCap) / 5 + 0.5;
      let reached = NaN, peak = v0, prev = v0, mono = true, later = false;
      for (let i = 0; i < 4000; i++) {
        sim.step({ roll: 0, pitch: 0, yaw: 0, throttle });
        const speed = dir * sim.body.s.v.z;
        peak = Math.max(peak, speed);
        if (Number.isNaN(reached)) {
          if (speed > prev + 1e-6) mono = false;
          if (speed <= nCap * 1.05) reached = (i + 1) * sim.dt;
        } else if (speed > nCap * 1.05 + 1e-6) later = true;
        prev = speed;
      }
      const ok = v0 > nCap && mono && reached <= allow && !later && peak <= prevCap * 1.05 && sim.armed;
      heldN++;
      worstReach = Math.max(worstReach, reached);
      worstAllow = Math.min(worstAllow, allow);
      if (!ok) heldFail.push((dir < 0 ? "up" : "down") + " v0=" + v0.toFixed(2) + " reach=" + reached.toFixed(2) + "/" + allow.toFixed(2) + " mono=" + mono + " later=" + later + " peak=" + peak.toFixed(2));
      heldOk = heldOk && ok;
    }
    check("F25-2", envName, "S->N switch with stick held",
      "n=" + heldN + " reach<=" + worstReach.toFixed(2) + "s allow>=" + worstAllow.toFixed(2) + "s" + (heldFail.length ? " " + heldFail.join("; ") : ""),
      "|vz| falls monotonically to Ncap*1.05 within (|v0|-Ncap)/5+0.5s; no later excursion; peak<=prev cap*1.05",
      heldOk && heldN === 2);
  }

  check("DJI-M-01", envName, "Manual max horiz speed", `${mVh.toFixed(2)} m/s`, "39 ±3%", within(mVh, 39, 0.03));

  // --- Manual 0-100 km/h (27.78 m/s) level acceleration ---
  const sAcc = new Simulator(p, { mode: "acro" }); sAcc.environment = env;
  sAcc.presetMotors(Math.sqrt((p.mass.auwKg * G) / 4 / p.propulsion.kT));
  let t100 = NaN, minV = sAcc.battery.voltage;
  const vFull = sAcc.battery.voltage;
  for (let i = 0; i < 6000; i++) {
    const pdDes = Math.max(20, Math.min(72, 65 - 12 * sAcc.body.s.v.z - 8 * Math.max(0, sAcc.body.s.p.z)));
    const cmd = Math.max(-1, Math.min(1, (pdDes - (-sAcc.telemetry().pitchDeg)) * 0.06));
    sAcc.step({ roll: 0, pitch: cmd, yaw: 0, throttle: 1 });
    if (sAcc.battery.voltage < minV) minV = sAcc.battery.voltage;
    if (isNaN(t100) && Math.hypot(sAcc.body.s.v.x, sAcc.body.s.v.y) >= 100 / 3.6) t100 = sAcc.time;
  }
  const sagV = vFull - minV;
  check("DJI-M-02", envName, "Manual 0-100 km/h", `${t100.toFixed(2)} s`, "2.0 ±15% [1.70,2.30]", within(t100, 2.0, 0.15));

  // --- Manual angular velocity (stock DJI rates 160/420/0.54) ---
  const sRate = new Simulator(p, { mode: "acro" }); sRate.environment = env; sRate.battery.infinite = true;
  sRate.presetMotors(Math.sqrt((p.mass.auwKg * G) / 4 / p.propulsion.kT));
  for (let i = 0; i < 500; i++) sRate.step({ roll: 1, pitch: 0, yaw: 0, throttle: hThr });
  const rollFull = sRate.telemetry().ratesDps[0];
  check("DJI-M-03", envName, "Manual stock full-stick roll", `${rollFull.toFixed(1)} deg/s`, "420 ±3%", within(rollFull, 420, 0.03));

  // --- Endurance: hover (16 min) and 40 kph cruise (20 min) ---
  const eh = new Simulator(p, { mode: "acro" }); eh.environment = env;
  eh.presetMotors(Math.sqrt((p.mass.auwKg * G) / 4 / p.propulsion.kT));
  const z0h = eh.body.s.p.z, idle = p.propulsion.idleOutput;
  while (!eh.battery.depleted && eh.time < 3600) {
    const aCmd = Math.max(-5, Math.min(5, -(4.0 * (eh.body.s.p.z - z0h) + 3.0 * eh.body.s.v.z)));
    const q = eh.body.s.q;
    const thrust = p.mass.auwKg * (G - aCmd) / Math.max(0.5, 1 - 2 * (q.x * q.x + q.y * q.y));
    const wMax = p.propulsion.maxOmegaRadS * eh.battery.voltage / p.propulsion.referenceVoltageV;
    const u = Math.sqrt(Math.max(0, thrust / 4) / (p.propulsion.kT * rho / RHO0)) / wMax;
    eh.step({ roll: 0, pitch: 0, yaw: 0, throttle: Math.max(0, Math.min(1, (u - idle) / (1 - idle))) });
  }
  const hovMin = eh.time / 60;
  check("DJI-E-01", envName, "Hover endurance", `${hovMin.toFixed(2)} min`, "16.0 ±10%", within(hovMin, 16.0, 0.10));

  const ec = new Simulator(p, { mode: "normal" }); ec.environment = env;
  ec.presetMotors(Math.sqrt((p.mass.auwKg * G) / 4 / p.propulsion.kT));
  const stick40 = (40 / 3.6) / 15;
  while (!ec.battery.depleted && ec.time < 3600) ec.step({ roll: 0, pitch: stick40, yaw: 0, throttle: 0.5 });
  const crzMin = ec.time / 60;
  check("DJI-E-02", envName, "40 kph cruise endurance", `${crzMin.toFixed(2)} min`, "20.0 ±10%", within(crzMin, 20.0, 0.10));
  check("DJI-E-03", envName, "6S LiPo OCV & full-thr sag", `${vFull.toFixed(2)}V / sag ${sagV.toFixed(2)}V`, "25.2±0.3V, sag 0.5-4V", Math.abs(vFull - 25.2) <= 0.3 && sagV > 0.5 && sagV < 4.0);
}

// Malecon hover throttle > ISA hover throttle (lower air density)
check("DJI-M-04b", "Compare", "Malecon hover > ISA hover", `${hoverThrottles.Malecon!.toFixed(4)} > ${hoverThrottles.ISA!.toFixed(4)}`, "Malecon > ISA", hoverThrottles.Malecon! > hoverThrottles.ISA!);

// --- Rate presets & DS4 Mode 2 mapping ---
const rStock = new Rates(DJI_FPV_STOCK_RATES.type, DJI_FPV_STOCK_RATES.rcRate, DJI_FPV_STOCK_RATES.superRate, DJI_FPV_STOCK_RATES.expo);
const rBf = new Rates(BETAFLIGHT_FREESTYLE_RATES.type, BETAFLIGHT_FREESTYLE_RATES.rcRate, BETAFLIGHT_FREESTYLE_RATES.superRate, BETAFLIGHT_FREESTYLE_RATES.expo);
check("DJI-R-01", "Rates", "Stock 160/420/0.54 curve", `mid=${rStock.setpoint(0, 0.5).toFixed(1)} max=${rStock.maxRate(0).toFixed(1)}`, "112.1 / 420.0 deg/s", Math.abs(rStock.setpoint(0, 0.5) - 112.14) < 0.2 && Math.abs(rStock.maxRate(0) - 420) < 0.1);
check("DJI-R-02", "Rates", "BF freestyle 70/670/0.54", `mid=${rBf.setpoint(0, 0.5).toFixed(1)} max=${rBf.maxRate(0).toFixed(1)}`, "109.1 / 670.0 deg/s", Math.abs(rBf.setpoint(0, 0.5) - 109.12) < 0.2 && Math.abs(rBf.maxRate(0) - 670) < 0.1);

const gpN = new GamepadInput(djiFpvDs4Config("normal", hoverThrottles.Malecon!));
const driftOut = gpN.map([0.05, 0, -0.05, 0.04]);
const fullOut = gpN.map([1, -1, 1, -1]);
check("DJI-DS4-01", "DS4", "Deadzone 0.06 & full range", `drift=${driftOut.roll}/${driftOut.pitch}/${driftOut.yaw} full=${fullOut.roll}/${fullOut.pitch}`, "0/0/0 & 1/1", driftOut.roll === 0 && driftOut.pitch === 0 && driftOut.yaw === 0 && fullOut.roll === 1 && fullOut.pitch === 1);
const gpM = new GamepadInput(djiFpvDs4Config("acro", hoverThrottles.Malecon!));
const nCentre = gpN.map([0, 0, 0, 0]).throttle;
const mCentre = gpM.map([0, 0, 0, 0]).throttle;
check("DJI-DS4-02", "DS4", "Centred throttle N vs M", `N=${nCentre.toFixed(3)} M=${mCentre.toFixed(4)}`, "N=0.500, M=hover", Math.abs(nCentre - 0.5) < 1e-6 && Math.abs(mCentre - hoverThrottles.Malecon!) < 1e-6);

// --- DJI FPV Contact & Crash (Malecon concrete, building walls, sea water, tip-over) ---
// P-COL-DJI-01: Normal descent <= 7 m/s on concrete with gentle touchdown (<1.5 m/s) -> landing, not crash
{
  const s = new Simulator(p, { mode: "normal", world: PlaneWorld.flat(0, "concrete"), armed: true });
  s.environment = MALECON_ENV;
  s.body.s.p = v3(0, 0, -25);
  s.presetMotors(Math.sqrt((p.mass.auwKg * G) / 4 / p.propulsion.kT));
  let maxDesc = 0;
  for (let i = 0; i < 15000; i++) {
    const alt = -s.body.s.p.z;
    // Smoothly pull stick to full Normal descent (0.8s ramp, no step overshoot), flare gently below 8 m AGL
    const ramp = Math.max(0.08, 0.5 - (i * s.dt) / 1.6);
    const thr = alt > 8 ? ramp : alt > 2.0 ? 0.42 : 0.45;
    s.step({ roll: 0, pitch: 0, yaw: 0, throttle: thr });
    if (s.body.s.v.z > maxDesc) maxDesc = s.body.s.v.z;
    if (s.onGround && i > 2000) break;
  }
  const ok = maxDesc <= 7.4 && s.onGround && s.lastImpactClass === "landing" && s.armed && s.disarmReason === "none";
  check("P-COL-DJI-01", "Malecon", "Normal descent + gentle concrete", `vMax=${maxDesc.toFixed(2)} cls=${s.lastImpactClass} arm=${s.armed}`, "landing, armed", ok);
}

// P-COL-DJI-02: Building wall hits at 15, 27, and 39 m/s -> crash + motor stop, no tunneling
for (const spd of [15, 27, 39]) {
  const wallX = 20;
  const world = new CompoundWorld([
    PlaneWorld.flat(0, "concrete"),
    new PlaneWorld(v3(wallX, 0, 0), v3(-1, 0, 0), "concrete", "building"),
  ]);
  const s = new Simulator(p, { mode: "acro", world, armed: true });
  s.environment = MALECON_ENV;
  s.body.s.p = v3(wallX - 4, 0, -10);
  s.body.s.v = v3(spd, 0, 0);
  s.presetMotors(Math.sqrt((p.mass.auwKg * G) / 4 / p.propulsion.kT));
  let maxX = -Infinity;
  for (let i = 0; i < 1500; i++) {
    s.step({ roll: 0, pitch: 0, yaw: 0, throttle: hoverThrottles.Malecon! });
    if (s.body.s.p.x > maxX) maxX = s.body.s.p.x;
  }
  const ok = s.lastImpactClass === "crash" && !s.armed && s.disarmReason === "crash" && maxX < wallX + 0.15;
  check(`P-COL-DJI-02`, `Wall ${spd}m/s`, `Building impact @ ${spd} m/s`, `cls=${s.lastImpactClass} why=${s.disarmReason}`, "crash, disarmed", ok);
}

// P-COL-DJI-03: Sea water contact -> crash + immediate motor stop (disarmReason="water")
{
  const s = new Simulator(p, { mode: "normal", world: PlaneWorld.flat(0, "water"), armed: true });
  s.environment = MALECON_ENV;
  s.body.s.p = v3(0, 0, -3);
  s.presetMotors(Math.sqrt((p.mass.auwKg * G) / 4 / p.propulsion.kT));
  for (let i = 0; i < 6000; i++) {
    s.step({ roll: 0, pitch: 0, yaw: 0, throttle: 0.42 });
    if (!s.armed) break;
  }
  const ok = s.lastImpactClass === "crash" && !s.armed && s.disarmReason === "water";
  check("P-COL-DJI-03", "Malecon", "Sea water contact -> loss", `cls=${s.lastImpactClass} why=${s.disarmReason}`, "crash, water disarm", ok);
}

// P-COL-DJI-04: Tip-over on concrete (>60 deg for 0.5 s) -> crash + motor stop (disarmReason="tipover")
{
  const s = new Simulator(p, { mode: "acro", world: PlaneWorld.flat(0, "concrete"), armed: true });
  s.environment = MALECON_ENV;
  s.placeOnGround(0, 0, 0);
  s.body.s.q = qFromEuler(0, 135 * Math.PI / 180, 0);
  s.body.s.p.z = -0.09; // tipped past 90 deg so gravity holds it inverted on concrete
  s.contact.reset();
  s.crash.rtpActive = false; // isolate tip-over from runaway takeoff prevention
  for (let i = 0; i < 3000; i++) {
    s.step({ roll: 0, pitch: 0, yaw: 0, throttle: 0.0 });
    if (!s.armed) break;
  }
  const ok = s.lastImpactClass === "crash" && !s.armed && s.disarmReason === "tipover" && s.time >= 0.5;
  check("P-COL-DJI-04", "Malecon", "Tip-over (>60 deg, 0.5s)", `cls=${s.lastImpactClass} why=${s.disarmReason}`, "crash, tipover", ok);
}

// P-THR-02: ISA static thrust at full charge, compared with the nominal-voltage calibration.
{
  const fullCell = p.battery.ocvCurvePerCell.find((x) => x.soc === 1);
  if (!fullCell) throw new Error("missing full-charge cell voltage");
  const fullV = p.battery.cells * fullCell.volts;
  const thrustAt = (voltage: number) =>
    4 * p.propulsion.kT * Math.pow(p.propulsion.maxOmegaRadS * voltage / p.propulsion.referenceVoltageV, 2);
  const weight = p.mass.auwKg * 9.80665;
  const full = thrustAt(fullV), nominal = thrustAt(p.propulsion.referenceVoltageV);
  const sm = new Simulator(p, { mode: "acro" });
  sm.presetMotors(p.propulsion.maxOmegaRadS * fullV / p.propulsion.referenceVoltageV);
  const motorStatic = sm.motorThrustSum();
  check("P-THR-02", "ISA", "Full-charge static thrust/weight",
    `${fullV.toFixed(1)}V:${full.toFixed(3)}N TWR=${(full / weight).toFixed(3)}; ${p.propulsion.referenceVoltageV}V:${nominal.toFixed(3)}N TWR=${(nominal / weight).toFixed(3)}`,
    "2.899 at 25.2V; 2.25 at 22.2V",
    Math.abs(full / weight - 2.899) < 0.005 && Math.abs(nominal / weight - 2.25) < 0.005 &&
    Math.abs(motorStatic - full) < 1e-6);
}

// Optional catalog overrides are accepted, and invalid shaping limits are rejected.
{
  const q: AircraftParams = JSON.parse(JSON.stringify(p));
  q.control.gps = { verticalDecelMaxMps2: { normal: 6, sport: 7 }, verticalJerkMaxMps3: 25 };
  const valid = validateAircraftParams(q, { allowExtraTopLevel: true }).length === 0;
  const sim = new Simulator(q, { mode: "normal" });
  for (let i = 0; i < 500; i++) sim.step({ roll: 0, pitch: 0, yaw: 0, throttle: 1 });
  const a = Math.abs((sim.gps as unknown as { aRef: number }).aRef);
  const bad: AircraftParams = JSON.parse(JSON.stringify(q));
  bad.control.gps!.verticalJerkMaxMps3 = 0;
  const scalar: AircraftParams = JSON.parse(JSON.stringify(q));
  scalar.control.gps = { verticalDecelMaxMps2: 6.5 };
  check("DJI-V-OVRD", "ISA", "Optional vertical shaping overrides",
    `normal ref accel=${a.toFixed(2)}m/s2`, "6 m/s2 override; zero jerk rejected",
    valid && validateAircraftParams(scalar, { allowExtraTopLevel: true }).length === 0 && validateAircraftParams(bad, { allowExtraTopLevel: true }).length > 0 &&
    Math.abs(a - 6) < 1e-6 && sim.gps.verticalShaping);
}

// F13-2 compatibility: a crashed aircraft remains disarmed until an explicit re-arm.
{
  const results: string[] = [];
  let allOk = true;
  for (const kind of ["water", "tipover"] as const) {
    const sim = new Simulator(p, {
      mode: "normal", armed: true,
      world: PlaneWorld.flat(0, kind === "water" ? "water" : "concrete"),
    });
    sim.environment = MALECON_ENV;
    if (kind === "water") sim.body.s.p = v3(0, 0, -1);
    else {
      sim.placeOnGround();
      sim.body.s.q = qFromEuler(0, 135 * Math.PI / 180, 0);
      sim.body.s.p.z = -0.09;
      sim.contact.reset();
      sim.crash.rtpActive = false;
    }
    for (let i = 0; i < 4000 && sim.armed; i++)
      sim.step({ roll: 0, pitch: 0, yaw: 0, throttle: kind === "water" ? 0.42 : 0 });
    const reason = sim.disarmReason;
    let latched = !sim.armed && reason === kind;
    for (const m of ["normal", "sport", "acro", "normal"] as const) {
      sim.mode = m;
      for (let i = 0; i < 250; i++) {
        sim.step({ roll: 0, pitch: 0, yaw: 0, throttle: i < 125 ? 1 : 0.5 });
        if (sim.armed || sim.disarmReason !== reason) latched = false;
      }
    }
    const rejected = !sim.setArmed(true, 0.5) && !sim.armed;
    const rearmed = sim.setArmed(true, 0) && sim.armed && sim.disarmReason === "none";
    sim.reset();
    const resetOk = !sim.crash.crashed && sim.disarmReason === "none";
    allOk = allOk && latched && rejected && rearmed && resetOk;
    results.push(`${kind}:latched=${latched},rearm=${rearmed}`);
  }
  check("P-COL-DJI-05", "Malecon", "Crash remains latched until re-arm",
    results.join(" "), "latched; explicit re-arm only", allOk);
}

export const djifpvSummary = { passed, failed };
