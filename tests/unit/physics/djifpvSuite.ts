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
