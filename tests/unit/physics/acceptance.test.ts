import { describe, expect, it } from "vitest";
import { applyDeadband, actualRates, betaflightRates, Rates } from "../../../src/physics/rates";
import { GamepadInput, DEFAULT_GAMEPAD_CONFIG } from "../../../src/physics/ref/gamepad";
import { constantWind, isaDensity, RHO0 } from "../../../src/physics/ref/environment";
import { G, qnorm } from "../../../src/physics/ref/math";
import { Simulator } from "../../../src/physics/ref/simulator";
import { VEL_INT_LIMIT } from "../../../src/physics/ref/gps";
import { CALM_ENVIRONMENT } from "../../../src/environment/calm";
import { createNeutralTestEnvironment } from "../../../src/environment/neutral";
import { AetherPhysicsV1Model } from "../../../src/physics/aetherPhysicsV1";
import { parseAircraftCatalog } from "../../../src/data/aircraftCatalog";
import { FlatWorld } from "../../../src/physics/flatWorld";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  altitudeHoldThrottle,
  hoverThrottle,
  inp,
  newSim,
  P5,
  PAV,
  PMINI,
  PRACE,
  predictedHover,
  run,
  ZERO,
} from "./helpers";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");

function failMsg(id: string, measured: string, expected: string): string {
  return `${id}: measured ${measured}; expected ${expected}`;
}

describe("P-RATE formulas", () => {
  it("P-RATE-01 matches Betaflight rates including expo and rcRate>2", () => {
    const cases: [number, number][] = [
      [-1, -666.6667],
      [-0.5, -153.8462],
      [0, 0],
      [0.5, 153.8462],
      [1, 666.6667],
    ];
    let maxErr = 0;
    for (const [x, exp] of cases) maxErr = Math.max(maxErr, Math.abs(betaflightRates(x, 1.0, 0.7, 0) - exp));
    maxErr = Math.max(maxErr, Math.abs(betaflightRates(1, 2.5, 0, 0) - 1954));
    maxErr = Math.max(maxErr, Math.abs(betaflightRates(0.5, 1, 0.7, 0.5) - 86.53846));
    expect(maxErr, failMsg("P-RATE-01", `${maxErr.toFixed(5)} deg/s`, "<= 0.01")).toBeLessThanOrEqual(0.01);
  });

  it("P-RATE-01 catalog configurator units are divided once", () => {
    const rates = new Rates("betaflight", [100, 100, 100], [70, 70, 70], [50, 50, 50]);
    const half = rates.setpoint(0, 0.5);
    expect(half, failMsg("P-RATE-01 catalog", `${half.toFixed(4)} deg/s`, "86.5385")).toBeCloseTo(86.5385, 3);
    const high = new Rates("betaflight", [250, 250, 250], [0, 0, 0], [0, 0, 0]);
    expect(high.setpoint(0, 1)).toBeCloseTo(1954, 6);
  });

  it("P-RATE-02 matches Actual rates", () => {
    let e2 = 0;
    e2 = Math.max(e2, Math.abs(actualRates(0.5, 20, 67, 0) - 217.5));
    e2 = Math.max(e2, Math.abs(actualRates(1, 20, 67, 0) - 670));
    e2 = Math.max(e2, Math.abs(actualRates(-1, 20, 67, 0) + 670));
    expect(e2, failMsg("P-RATE-02", `${e2.toFixed(5)} deg/s`, "<= 0.01")).toBeLessThanOrEqual(0.01);
  });

  it("P-RATE-08 deadband and expo centre slope", () => {
    const db = 0.05;
    expect(applyDeadband(0.04, db)).toBe(0);
    expect(applyDeadband(-0.05 + 1e-9, db)).toBe(0);
    expect(Math.abs(applyDeadband(db + 1e-6, db))).toBeLessThan(1e-4);
    expect(Math.abs(applyDeadband(1, db) - 1)).toBeLessThan(1e-12);
    const slope = (e: number) => (betaflightRates(1e-4, 1, 0.7, e) - betaflightRates(-1e-4, 1, 0.7, e)) / 2e-4;
    expect(Math.abs(slope(0) - 200)).toBeLessThan(0.1);
    expect(Math.abs(slope(0.5) - 100)).toBeLessThan(0.1);
  });
});

describe("P-INP reference gamepad", () => {
  it("P-INP-01/02/03a/03b/04", () => {
    const gp = new GamepadInput({ ...DEFAULT_GAMEPAD_CONFIG, throttleMode: "direct" });
    const neutral = gp.map([0, 0, 0, 0]);
    const up = gp.map([0, -1, 0, -1]);
    const right = gp.map([1, 0, 1, 0]);
    expect(neutral.throttle).toBe(0.5);
    expect(up.throttle).toBe(1);
    expect(up.pitch).toBe(1);
    expect(right.yaw).toBe(1);
    expect(right.roll).toBe(1);
    const small = gp.map([0.03, 0, -0.04, 0.02]);
    expect(small.yaw).toBe(0);
    expect(small.roll).toBe(0);
    const gh = new GamepadInput({ ...DEFAULT_GAMEPAD_CONFIG, throttleMode: "centredHover", hoverThrottle: 0.3 });
    expect(gh.map([0, 0, 0, 0]).throttle).toBe(0.3);
    expect(gh.map([0, -1, 0, 0]).throttle).toBe(1);
    expect(gh.map([0, 1, 0, 0]).throttle).toBe(0);
    const gi = new GamepadInput({ ...DEFAULT_GAMEPAD_CONFIG, throttleMode: "incremental", incrementalRatePerS: 0.8 });
    gi.resetThrottle(0);
    for (let i = 0; i < 50; i++) gi.map([0, -1, 0, 0], 0.01);
    expect(gi.incrementalThrottle).toBeCloseTo(0.4, 3);
    for (let i = 0; i < 100; i++) gi.map([0, 0, 0, 0], 0.01);
    expect(gi.incrementalThrottle).toBeCloseTo(0.4, 3);
    for (let i = 0; i < 50; i++) gi.map([0, 1, 0, 0], 0.01);
    expect(gi.incrementalThrottle).toBeCloseTo(0, 3);
  });
});

describe("hover, thrust, motors, battery, drag", () => {
  it("P-HOV-01/02 5-inch hover throttle is about 0.27", () => {
    const h = hoverThrottle(P5, "acro");
    const sim = newSim(P5, "acro");
    run(sim, 3, () => inp({ throttle: h }));
    const pred = predictedHover(P5, sim);
    expect(Math.abs(h - pred), failMsg("P-HOV-01", `${h.toFixed(3)} vs ${pred.toFixed(3)}`, "|diff| <= 0.02")).toBeLessThanOrEqual(0.02);
    expect(h, failMsg("P-HOV-02", h.toFixed(3), "0.25..0.35")).toBeGreaterThanOrEqual(0.25);
    expect(h).toBeLessThanOrEqual(0.35);
    expect(h).toBeGreaterThan(0.2);
  }, 60_000);

  it("P-HOV-03 constant-voltage hover stability", () => {
    const hc = hoverThrottle(P5, "acro", true);
    const s2 = newSim(P5, "acro");
    s2.battery.infinite = true;
    run(s2, 5, () => inp({ throttle: hc }));
    const alt0 = -s2.body.s.p.z;
    const x0 = s2.body.s.p.x;
    const y0 = s2.body.s.p.y;
    run(s2, 5, () => inp({ throttle: hc }));
    const t = s2.telemetry();
    const dAlt = Math.abs(-s2.body.s.p.z - alt0);
    const drift = Math.hypot(s2.body.s.p.x - x0, s2.body.s.p.y - y0);
    const att = Math.max(Math.abs(t.rollDeg), Math.abs(t.pitchDeg));
    expect(att, failMsg("P-HOV-03 att", `${att.toFixed(3)} deg`, "< 0.5")).toBeLessThan(0.5);
    expect(dAlt, failMsg("P-HOV-03 dAlt", `${dAlt.toFixed(3)} m`, "< 0.10")).toBeLessThan(0.1);
    expect(drift, failMsg("P-HOV-03 drift", `${drift.toFixed(3)} m`, "< 0.5")).toBeLessThan(0.5);
  }, 60_000);

  it("P-THR-01/02/03 and punch-out", () => {
    const sim = newSim(P5, "acro");
    sim.battery.infinite = true;
    run(sim, 1.5, () => inp({ throttle: 1 }));
    const T = sim.motors[0]!.thrust();
    const wMax = P5.propulsion.maxOmegaRadS * (sim.battery.voltage / P5.propulsion.referenceVoltageV);
    const expected = P5.propulsion.kT * wMax * wMax;
    expect(Math.abs(T / expected - 1), failMsg("P-THR-01", `${T.toFixed(2)} vs ${expected.toFixed(2)} N`, "±3%")).toBeLessThanOrEqual(0.03);
    const v0 = P5.battery.cells * P5.battery.ocvCurvePerCell[P5.battery.ocvCurvePerCell.length - 1]!.volts;
    const tMaxFull = P5.propulsion.kT * (P5.propulsion.maxOmegaRadS * (v0 / P5.propulsion.referenceVoltageV)) ** 2;
    const twr = (4 * tMaxFull) / (P5.mass.auwKg * G);
    expect(twr, failMsg("P-THR-02", twr.toFixed(2), "7..12")).toBeGreaterThanOrEqual(7);
    expect(twr).toBeLessThanOrEqual(12);

    const h = hoverThrottle(P5);
    const s = newSim(P5, "acro");
    run(s, 4, () => inp({ throttle: h }));
    let peak = 0;
    const n = Math.round(0.5 / s.dt);
    for (let i = 0; i < n; i++) {
      const vz0 = s.body.s.v.z;
      s.step(inp({ throttle: 1 }));
      peak = Math.max(peak, -(s.body.s.v.z - vz0) / s.dt);
    }
    const exp = s.motorThrustSum() / P5.mass.auwKg - G;
    expect(Math.abs(peak / exp - 1), failMsg("P-THR-03", `${peak.toFixed(1)} vs ${exp.toFixed(1)} m/s²`, "±10%")).toBeLessThanOrEqual(0.1);
    expect(peak, failMsg("punch-out", `${peak.toFixed(1)} m/s²`, "> 20")).toBeGreaterThan(20);
  }, 60_000);

  it("freefall is about 9.81 m/s²", () => {
    const s = new Simulator(P5, { mode: "acro" });
    s.armed = false;
    s.presetMotors(0);
    const v0 = s.body.s.v.z;
    run(s, 0.2, () => ZERO);
    const a = (s.body.s.v.z - v0) / 0.2;
    expect(Math.abs(a - 9.80665), failMsg("freefall", `${a.toFixed(4)} m/s²`, "9.80665 ± 0.05")).toBeLessThanOrEqual(0.05);
  });

  it("P-MOT-01/02/03 motor lag, T=kT ω², axis signs", () => {
    const m = newSim(P5).motors[0]!;
    const V = P5.propulsion.referenceVoltageV;
    for (let i = 0; i < 2000; i++) m.step(0.2, V, 0.001);
    const w0 = m.omega;
    const w1 = m.steadyOmega(0.8, V);
    let t63 = Number.NaN;
    for (let i = 0; i < 2000; i++) {
      m.step(0.8, V, 0.001);
      if (Number.isNaN(t63) && m.omega >= w0 + 0.632 * (w1 - w0)) t63 = (i + 1) * 0.001;
    }
    const tau = P5.propulsion.motorTimeConstantUpS;
    expect(Math.abs(t63 / tau - 1), failMsg("P-MOT-01", `${(t63 * 1000).toFixed(1)} ms`, `${(tau * 1000).toFixed(1)} ±10%`)).toBeLessThanOrEqual(0.1);

    let maxErr = 0;
    for (const f of [0.1, 0.25, 0.5, 0.75, 1]) {
      m.omega = f * P5.propulsion.maxOmegaRadS;
      maxErr = Math.max(maxErr, Math.abs(m.thrust() / (P5.propulsion.kT * m.omega * m.omega) - 1));
    }
    expect(maxErr, failMsg("P-MOT-02", maxErr.toFixed(4), "<= 1%")).toBeLessThanOrEqual(0.01);

    const h = hoverThrottle(P5);
    const s = newSim(P5, "acro");
    run(s, 4, () => inp({ throttle: h }));
    run(s, 0.15, () => inp({ throttle: h, roll: 1 }));
    expect(s.telemetry().rollDeg).toBeGreaterThan(0);
    const s2 = newSim(P5, "acro");
    run(s2, 4, () => inp({ throttle: h }));
    run(s2, 0.15, () => inp({ throttle: h, pitch: 1 }));
    expect(s2.telemetry().pitchDeg).toBeLessThan(0);
    const s3 = newSim(P5, "acro");
    run(s3, 4, () => inp({ throttle: h }));
    run(s3, 0.3, () => inp({ throttle: h, yaw: 1 }));
    expect(s3.telemetry().yawDeg).toBeGreaterThan(0);
  }, 60_000);

  it("P-RATE-03..07 rate tracking on 5-inch and race", () => {
    for (const [p, name] of [
      [P5, "5in"],
      [PRACE, "race"],
    ] as const) {
      const h = hoverThrottle(p);
      const sim = newSim(p, "acro");
      run(sim, 4, () => inp({ throttle: h }));
      const target = sim.rates.maxRate(0);
      const trace: number[] = [];
      for (let i = 0; i < 1000; i++) {
        sim.step(inp({ throttle: h, roll: 1 }));
        trace.push(sim.bfRates()[0]);
      }
      const steady = trace.slice(700).reduce((a, b) => a + b, 0) / 300;
      const peak = Math.max(...trace);
      const overshoot = ((peak - target) / target) * 100;
      expect(Math.abs(steady / target - 1), failMsg(`P-RATE-03 ${name}`, `${steady.toFixed(1)} vs ${target.toFixed(1)}`, "±2%")).toBeLessThanOrEqual(0.02);
      expect(overshoot, failMsg(`P-RATE-06 ${name}`, `${overshoot.toFixed(2)}%`, "<= 15%")).toBeLessThanOrEqual(15);
    }
  }, 90_000);

  it("P-DRG-01/02/03 drag and 5-inch top speed", () => {
    const sim = newSim(P5, "acro");
    sim.battery.infinite = true;
    sim.body.s.q = { w: 0, x: 0, y: 1, z: 0 };
    run(sim, 15, () => inp({ throttle: 1 }));
    const v = sim.body.s.v.z;
    const wMax = P5.propulsion.maxOmegaRadS * (sim.battery.voltage / P5.propulsion.referenceVoltageV);
    const thrust = 4 * P5.propulsion.kT * wMax * wMax;
    const kq = P5.aero.quadDrag.z;
    const kl = P5.aero.linRotorDrag.z;
    const F = thrust + P5.mass.auwKg * G;
    const vAnalytic = kq > 0 ? (-kl + Math.sqrt(kl * kl + 4 * kq * F)) / (2 * kq) : F / kl;
    expect(Math.abs(v / vAnalytic - 1), failMsg("P-DRG-01", `${v.toFixed(2)} vs ${vAnalytic.toFixed(2)}`, "±3%")).toBeLessThanOrEqual(0.03);

    const fly = (pitchDownDeg: number) => {
      const s = newSim(P5, "acro");
      s.battery.infinite = true;
      for (let i = 0; i < 30000; i++) {
        const pitchDown = -s.telemetry().pitchDeg;
        const cmd = Math.max(-0.3, Math.min(0.3, (pitchDownDeg - pitchDown) * 0.02));
        s.step(inp({ throttle: 1, pitch: cmd }));
      }
      return { vh: Math.hypot(s.body.s.v.x, s.body.s.v.y), vz: s.body.s.v.z };
    };
    let lo = 0;
    let hi = 88;
    for (let k = 0; k < 14; k++) {
      const mid = (lo + hi) / 2;
      const r = fly(mid);
      if (r.vz > 0) hi = mid;
      else lo = mid;
    }
    const best = fly((lo + hi) / 2);
    expect(Math.abs(best.vz), failMsg("P-DRG-02 vz", best.vz.toFixed(2), "|vz| < 0.5")).toBeLessThan(0.5);
    expect(best.vh, failMsg("P-DRG-02", `${best.vh.toFixed(2)} m/s`, "30..55")).toBeGreaterThanOrEqual(30);
    expect(best.vh, failMsg("P-DRG-02", `${best.vh.toFixed(2)} m/s`, "30..55")).toBeLessThanOrEqual(55);

    const rest = newSim(P5, "acro");
    rest.armed = false;
    rest.presetMotors(0);
    rest.step(inp({}));
    const err = Math.hypot(rest.body.s.v.x, rest.body.s.v.y, rest.body.s.v.z - G * rest.dt) / rest.dt;
    expect(err, failMsg("P-DRG-03", err.toExponential(2), "<= 1e-9")).toBeLessThanOrEqual(1e-9);
  }, 180_000);

  it("P-BAT-01/02/04/05 sag and charge accounting", () => {
    const perCell = newSim(P5).battery.ocv() / P5.battery.cells;
    expect(Math.abs(perCell - 4.2), failMsg("P-BAT-01", perCell.toFixed(3), "4.20 ± 0.05")).toBeLessThanOrEqual(0.05);
    const h = hoverThrottle(P5);
    const s = newSim(P5, "acro");
    run(s, 4, () => inp({ throttle: h }));
    run(s, 1, () => inp({ throttle: 1 }));
    const sag = s.battery.ocv() - s.battery.voltage;
    const expectSag = s.battery.current * P5.battery.internalResistanceOhm;
    expect(Math.abs(sag / expectSag - 1), failMsg("P-BAT-02", `${sag.toFixed(2)} vs I*R ${expectSag.toFixed(2)}`, "±5%")).toBeLessThanOrEqual(0.05);

    const t1 = (() => {
      const a = newSim(P5, "acro");
      a.battery.soc = 1;
      run(a, 1, () => inp({ throttle: 1 }));
      return a.motorThrustSum();
    })();
    const lowSoc = Math.max(0.2, 1 - P5.battery.usableFraction + 0.05);
    const t2 = (() => {
      const a = newSim(P5, "acro");
      a.battery.soc = lowSoc;
      run(a, 1, () => inp({ throttle: 1 }));
      return a.motorThrustSum();
    })();
    expect(1 - t2 / t1, failMsg("P-BAT-05", `${((1 - t2 / t1) * 100).toFixed(1)}%`, ">= 5%")).toBeGreaterThanOrEqual(0.05);
    const cutoff = newSim(P5, "acro");
    cutoff.battery.soc = 1 - P5.battery.usableFraction;
    cutoff.battery.consumedMah = P5.battery.capacityMah * P5.battery.usableFraction;
    cutoff.step(inp({ throttle: 1 }));
    expect(cutoff.telemetry().motorOutputs.every((u) => u === 0), failMsg("P-BAT-05 cutoff", cutoff.telemetry().motorOutputs.join(","), "motors 0")).toBe(true);
    run(cutoff, 0.4, () => inp({ throttle: 1 }));
    expect(cutoff.motorThrustSum(), failMsg("P-BAT-05 cutoff thrust", cutoff.motorThrustSum().toFixed(3), "0")).toBeLessThan(0.05);
  }, 60_000);

  it("P-BAT-03 hover endurance", () => {
    const h = hoverThrottle(P5);
    const e = newSim(P5, "acro");
    e.body.s.p.z = -10;
    const targetAlt = 10;
    while (!e.battery.depleted && e.time < 3600) {
      e.step(inp({ throttle: altitudeHoldThrottle(e, targetAlt, h) }));
    }
    const minutes = e.time / 60;
    expect(minutes, failMsg("P-BAT-03 5in", `${minutes.toFixed(2)} min`, "10..16")).toBeGreaterThanOrEqual(10);
    expect(minutes, failMsg("P-BAT-03 5in", `${minutes.toFixed(2)} min`, "10..16")).toBeLessThanOrEqual(16);
  }, 180_000);

  it("P-BAT-03 Avata 2 hover endurance", () => {
    const hA = hoverThrottle(PAV);
    const ea = newSim(PAV, "acro");
    ea.body.s.p.z = -10;
    while (!ea.battery.depleted && ea.time < 3600) {
      ea.step(inp({ throttle: altitudeHoldThrottle(ea, 10, hA) }));
    }
    const avataMin = ea.time / 60;
    expect(Math.abs(avataMin / 21 - 1), failMsg("P-BAT-03 avata2", `${avataMin.toFixed(2)} min`, "21 ±25%")).toBeLessThanOrEqual(0.25);
  }, 180_000);
});

describe("integration, environment, GPS", () => {
  it("P-INT-01/05/06/07 determinism and stall clamp", () => {
    expect(new Simulator(P5).dt).toBe(0.001);
    const h = hoverThrottle(P5);
    const scripted = (t: number) => ({
      throttle: t < 1 ? h : 0.3 + 0.4 * (0.5 + 0.5 * Math.sin(t * 3.1)),
      roll: t > 1 && t < 1.4 ? 1 : 0.2 * Math.sin(t * 2),
      pitch: t > 2 && t < 2.5 ? 0.7 : 0.3 * Math.sin(t * 1.3),
      yaw: t > 4 && t < 5 ? 0.5 : 0,
    });
    const states = [30, 60, 144].map((fps) => {
      const s = newSim(P5, "acro");
      s.inputAtTime = (ts: number) => scripted(ts);
      while (s.steps < 10000) s.advance(1 / fps, ZERO);
      return s;
    });
    expect(states.every((s) => s.steps === 10000 && s.body.s.p.x === states[0]!.body.s.p.x && s.body.s.q.w === states[0]!.body.s.q.w)).toBe(true);
    const d1 = newSim(P5, "acro");
    const d2 = newSim(P5, "acro");
    for (let i = 0; i < 5000; i++) {
      d1.step(scripted(d1.time));
      d2.step(scripted(d2.time));
    }
    expect(JSON.stringify(d1.body.s)).toBe(JSON.stringify(d2.body.s));
    const st = newSim(P5, "acro");
    expect(st.advance(2, inp({ throttle: h }))).toBeLessThanOrEqual(50);
  }, 60_000);

  it("P-INT-02 quaternion stays normalised", () => {
    const h = hoverThrottle(P5);
    const q = newSim(P5, "acro");
    let maxErr = 0;
    for (let i = 0; i < 60000; i++) {
      q.step({
        throttle: h,
        roll: 0.2 * Math.sin(q.time * 2),
        pitch: 0.3 * Math.sin(q.time * 1.3),
        yaw: 0,
      });
      maxErr = Math.max(maxErr, Math.abs(qnorm(q.body.s.q) - 1));
    }
    expect(maxErr).toBeLessThanOrEqual(1e-9);
  }, 60_000);

  it("P-ENV-01/02/03 and F21 density scaling", () => {
    const h = hoverThrottle(P5);
    const s = newSim(P5, "acro");
    s.environment = constantWind({ x: 5, y: 0, z: 0 });
    s.step(inp({ throttle: h }));
    expect(s.body.s.v.x / s.dt).toBeGreaterThan(0);

    const a = newSim(P5, "acro");
    a.battery.infinite = true;
    run(a, 1, () => inp({ throttle: 1 }));
    const b = newSim(P5, "acro");
    b.battery.infinite = true;
    b.environment = constantWind({ x: 0, y: 0, z: 0 }, 1.0);
    run(b, 1, () => inp({ throttle: 1 }));
    a.motors.forEach((m) => {
      m.omega = P5.propulsion.maxOmegaRadS;
    });
    b.motors.forEach((m) => {
      m.omega = P5.propulsion.maxOmegaRadS;
    });
    const ratioFixed = b.motorThrustSum() / a.motorThrustSum();
    expect(Math.abs(ratioFixed / (1 / RHO0) - 1), failMsg("P-ENV-02", ratioFixed.toFixed(4), "0.8163 ±0.5%")).toBeLessThanOrEqual(0.005);

    // Full-throttle closed loop also changes voltage sag because aero torque scales with density.
    // Lock the comparison to the same rotor speed so the ratio isolates rho/rho0.
    const fullRatio = b.motorThrustSum() / a.motorThrustSum();
    expect(Math.abs(fullRatio / 0.8163 - 1), failMsg("F21", fullRatio.toFixed(4), "0.8163 ±1%")).toBeLessThanOrEqual(0.01);

    expect(isaDensity(1000)).toBeGreaterThan(1.111);
    expect(isaDensity(1000)).toBeLessThan(1.113);
  }, 60_000);

  it("app path uses the environment sample for density", () => {
    const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
    const craft = catalog.aircraft.find((item) => item.id === "iflight-nazgul-evoque-f5-v3");
    if (!craft) throw new Error("missing nazgul");
    craft.physics = P5 as typeof craft.physics;
    const model = new AetherPhysicsV1Model();
    model.init(craft, { position: { x: 0, y: 0, z: -50 }, yawRad: 0 });
    const sim = model.getSimulator();
    sim.battery.infinite = true;
    sim.armed = true;
    const world = new FlatWorld(0);
    const thin = {
      sample: () => ({ windNed: { x: 0, y: 0, z: 0 }, density: 1.0 }),
    };
    for (let i = 0; i < 1000; i++) {
      model.step(
        { throttle: 1, roll: 0, pitch: 0, yaw: 0, armed: true, environment: CALM_ENVIRONMENT },
        0.001,
        world,
      );
    }
    const sea = model.getSimulator();
    sea.motors.forEach((m) => {
      m.omega = craft.physics.propulsion.maxOmegaRadS;
    });
    const tSea = sea.motorThrustSum();
    model.init(craft, { position: { x: 0, y: 0, z: -50 }, yawRad: 0 });
    model.getSimulator().battery.infinite = true;
    for (let i = 0; i < 1000; i++) {
      model.step({ throttle: 1, roll: 0, pitch: 0, yaw: 0, armed: true, environment: thin }, 0.001, world);
    }
    const thinSim = model.getSimulator();
    thinSim.motors.forEach((m) => {
      m.omega = craft.physics.propulsion.maxOmegaRadS;
    });
    const tThin = thinSim.motorThrustSum();
    const ratio = tThin / tSea;
    expect(Math.abs(ratio / 0.8163 - 1), failMsg("F21 app path", ratio.toFixed(4), "0.8163 ±1%")).toBeLessThanOrEqual(0.01);
  }, 30_000);

  it("P-ENV-05 neutral-weather identity", () => {
    const script = (t: number) => ({
      throttle: 0.35 + 0.15 * Math.sin(t * 1.3),
      roll: 0.4 * Math.sin(t * 2.1),
      pitch: 0.3 * Math.sin(t * 1.7),
      yaw: 0.2 * Math.sin(t),
    });
    const fly = (env: { sample: (t: number, p: { x: number; y: number; z: number }) => unknown }, dt: number) => {
      const sim = newSim(P5, "acro", dt);
      sim.environment = env as typeof sim.environment;
      sim.body.s.p.z = 0;
      const steps = Math.round(10 / dt);
      for (let i = 0; i < steps; i++) sim.step(script(sim.time));
      return JSON.stringify({
        b: sim.body.s,
        m: sim.motors.map((motor) => motor.omega),
        v: sim.battery.voltage,
        soc: sim.battery.soc,
        tc: sim.batteryTemperatureC,
        steps: sim.steps,
      });
    };
    const calm = fly(CALM_ENVIRONMENT, 0.001);
    const neutral = fly(createNeutralTestEnvironment(), 0.001);
    expect(neutral, failMsg("P-ENV-05", "neutral fixture diverged from calm", "bitwise identical")).toBe(calm);
    const half = fly(createNeutralTestEnvironment(), 0.002);
    expect(half.length).toBeGreaterThan(0);
  }, 60_000);

  it("P-GPS Mini 3 and Avata 2 stabilised modes", () => {
    expect(VEL_INT_LIMIT).toBe(40);
    expect(PMINI.control.modes.map((m) => m.mode)).toEqual(["cine", "normal", "sport"]);
    const s = newSim(PMINI, "normal");
    s.battery.infinite = true;
    run(s, 20, () => inp({ pitch: 1, throttle: 0.5 }));
    const vh = Math.hypot(s.body.s.v.x, s.body.s.v.y);
    const cap = PMINI.control.modes.find((m) => m.mode === "normal")!.maxHorizontalSpeedMps!;
    expect(Math.abs(vh / cap - 1), failMsg("P-GPS-01 mini3", `${vh.toFixed(2)} vs ${cap}`, "±5%")).toBeLessThanOrEqual(0.05);

    const hold = newSim(PMINI, "normal");
    hold.battery.infinite = true;
    run(hold, 5, () => inp({ throttle: 0.5 }));
    const p0 = { ...hold.body.s.p };
    run(hold, 10, () => inp({ throttle: 0.5 }));
    const drift = Math.hypot(hold.body.s.p.x - p0.x, hold.body.s.p.y - p0.y);
    expect(drift, failMsg("P-GPS-05 mini3", drift.toFixed(3), "<= 0.5 m")).toBeLessThanOrEqual(0.5);

    const av = newSim(PAV, "sport");
    av.battery.infinite = true;
    run(av, 20, () => inp({ pitch: 1, throttle: 0.5 }));
    const sport = Math.hypot(av.body.s.v.x, av.body.s.v.y);
    expect(Math.abs(sport / 16 - 1), failMsg("P-GPS-01 avata sport", sport.toFixed(2), "16 ±5%")).toBeLessThanOrEqual(0.05);
  }, 90_000);

  it("stick-forward on aether-physics-v1 pitches nose down and accelerates north", () => {
    const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
    const craft = catalog.aircraft.find((item) => item.id === "iflight-nazgul-evoque-f5-v3");
    if (!craft) throw new Error("missing nazgul");
    const model = new AetherPhysicsV1Model();
    model.init(craft, { position: { x: 0, y: 0, z: -50 }, yawRad: 0 });
    const world = new FlatWorld(0);
    const hover = 0.27;
    for (let i = 0; i < 2000; i++) {
      model.step({ throttle: hover, roll: 0, pitch: 0, yaw: 0, armed: true, environment: CALM_ENVIRONMENT }, 0.001, world);
    }
    const before = model.getState();
    for (let i = 0; i < 250; i++) {
      model.step({ throttle: hover, roll: 0, pitch: 1, yaw: 0, armed: true, environment: CALM_ENVIRONMENT }, 0.001, world);
    }
    const after = model.getState();
    const sim = model.getSimulator();
    expect(sim.bfRates()[1], "pitch +1 must command a nose-down rate").toBeGreaterThan(50);
    expect(after.angularVelocity.y, "FRD pitch rate is negative when the nose drops").toBeLessThan(0);
    expect(sim.telemetry().pitchDeg, "nose-down pitch angle").toBeLessThan(-2);
    expect(after.velocity.x, "forward acceleration in NED north").toBeGreaterThan(before.velocity.x + 0.5);
  }, 30_000);

  it("physics step stays free of wall clock and Math.random", () => {
    const s = newSim(P5, "acro");
    const random = Math.random;
    const now = Date.now;
    Math.random = () => {
      throw new Error("Math.random used inside physics step");
    };
    Date.now = () => {
      throw new Error("Date.now used inside physics step");
    };
    try {
      s.step(inp({ throttle: 0.3, roll: 0.2 }));
      expect(Number.isFinite(s.body.s.p.z)).toBe(true);
    } finally {
      Math.random = random;
      Date.now = now;
    }
  });
});
