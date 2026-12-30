/**
 * Runtime validator for AircraftParams JSON (schema v1). Dependency-free.
 * Ranges mirror aircraft-params.schema.md (propDiameterM 0.025–0.30 m).
 */
export interface ValidationIssue { path: string; message: string }

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

function num(o: Obj, key: string, path: string, lo: number, hi: number, issues: ValidationIssue[], optional = false): void {
  const v = o[key];
  if (v === undefined && optional) return;
  if (typeof v !== "number" || !Number.isFinite(v)) { issues.push({ path: `${path}.${key}`, message: `missing or not a finite number (${JSON.stringify(v)})` }); return; }
  if (v < lo || v > hi) issues.push({ path: `${path}.${key}`, message: `${v} outside [${lo}, ${hi}]` });
}
function en(o: Obj, key: string, path: string, allowed: string[], issues: ValidationIssue[]): void {
  if (!allowed.includes(o[key] as string)) issues.push({ path: `${path}.${key}`, message: `${JSON.stringify(o[key])} not in {${allowed.join(", ")}}` });
}
function sub(o: Obj, key: string, path: string, issues: ValidationIssue[]): Obj | null {
  const v = o[key];
  if (!isObj(v)) { issues.push({ path: `${path}.${key}`, message: "missing object" }); return null; }
  return v;
}
function tuple4(o: Obj, key: string, path: string, issues: ValidationIssue[], len = 4): void {
  const v = o[key];
  if (!Array.isArray(v) || v.length !== len || !v.every((x) => typeof x === "number" && Number.isFinite(x)))
    issues.push({ path: `${path}.${key}`, message: `expected ${len} finite numbers` });
}
function tuple3(o: Obj, key: string, path: string, issues: ValidationIssue[]): void { tuple4(o, key, path, issues, 3); }

const MODES = ["acro", "angle", "cine", "normal", "sport"];
const KNOWN_TOP = ["schemaVersion", "id", "displayName", "class", "provisional", "mass", "geometry", "inertia", "propulsion", "aero", "battery", "control", "sources"];

export function validateAircraftParams(a: unknown, opts: { allowExtraTopLevel?: boolean } = {}): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!isObj(a)) return [{ path: "", message: "not an object" }];
  if (a.schemaVersion !== 1) issues.push({ path: "schemaVersion", message: `expected 1, got ${JSON.stringify(a.schemaVersion)}` });
  for (const k of ["id", "displayName"]) if (typeof a[k] !== "string" || !(a[k] as string)) issues.push({ path: k, message: "missing string" });
  en(a, "class", "", ["freestyle5", "race5", "cinewhoop", "tinywhoop", "longrange7", "dji_fpv", "dji_camera"], issues);
  if (typeof a.provisional !== "boolean") issues.push({ path: "provisional", message: "missing boolean" });
  if (!opts.allowExtraTopLevel)
    for (const k of Object.keys(a)) if (!KNOWN_TOP.includes(k)) issues.push({ path: k, message: "unknown top-level field" });

  const mass = sub(a, "mass", "", issues);
  if (mass) num(mass, "auwKg", "mass", 0.015, 3, issues);

  const g = sub(a, "geometry", "", issues);
  if (g) {
    num(g, "wheelbaseM", "geometry", 0.05, 0.6, issues);
    num(g, "propDiameterM", "geometry", 0.025, 0.30, issues);
    en(g, "layout", "geometry", ["quadX"], issues);
    if (typeof g.propsIn !== "boolean") issues.push({ path: "geometry.propsIn", message: "missing boolean" });
    if (isObj(g.contact) && g.contact.feet !== undefined) {
      const feet = g.contact.feet;
      if (!Array.isArray(feet)) issues.push({ path: "geometry.contact.feet", message: "expected array" });
      else feet.forEach((q: unknown, i: number) => {
        const path = "geometry.contact.feet[" + i + "]";
        if (!isObj(q)) { issues.push({ path, message: "expected object" }); return; }
        for (const k of ["x", "y", "z"]) num(q, k, path, -0.5, 0.5, issues);
        num(q, "radiusM", path, 0.001, 0.05, issues, true);
      });
    }
  }

  const I = sub(a, "inertia", "", issues);
  if (I) {
    for (const k of ["ixx", "iyy", "izz"]) num(I, k, "inertia", 1e-7, 0.1, issues);
    for (const k of ["ixy", "ixz", "iyz"]) num(I, k, "inertia", -0.1, 0.1, issues, true);
  }

  const p = sub(a, "propulsion", "", issues);
  if (p) {
    num(p, "motorKv", "propulsion", 50, 50000, issues);
    num(p, "kT", "propulsion", 1e-9, 1e-4, issues);
    num(p, "kQ", "propulsion", 1e-11, 1e-6, issues);
    num(p, "maxOmegaRadS", "propulsion", 100, 20000, issues);
    num(p, "referenceVoltageV", "propulsion", 3, 26, issues);
    num(p, "motorTimeConstantUpS", "propulsion", 0.005, 0.2, issues);
    num(p, "motorTimeConstantDownS", "propulsion", 0.005, 0.2, issues);
    num(p, "rotorInertiaKgM2", "propulsion", 1e-8, 1e-4, issues);
    num(p, "idleOutput", "propulsion", 0, 0.2, issues);
    num(p, "electricalEfficiency", "propulsion", 0.5, 0.95, issues);
    num(p, "axialInflowLossPerMps", "propulsion", 0, 0.05, issues, true);
  }

  const aero = sub(a, "aero", "", issues);
  if (aero) {
    const q = sub(aero, "quadDrag", "aero", issues);
    const l = sub(aero, "linRotorDrag", "aero", issues);
    if (q) for (const k of ["x", "y", "z"]) num(q, k, "aero.quadDrag", 0, 1, issues);
    if (l) for (const k of ["x", "y", "z"]) num(l, k, "aero.linRotorDrag", 0, 5, issues);
    if (typeof aero.rotorDragScalesWithRpm !== "boolean") issues.push({ path: "aero.rotorDragScalesWithRpm", message: "missing boolean" });
  }

  const b = sub(a, "battery", "", issues);
  if (b) {
    en(b, "chemistry", "battery", ["lipo", "lihv", "liion"], issues);
    num(b, "cells", "battery", 1, 6, issues);
    num(b, "capacityMah", "battery", 100, 20000, issues);
    num(b, "internalResistanceOhm", "battery", 0.001, 1, issues);
    num(b, "auxiliaryPowerW", "battery", 0, 30, issues);
    num(b, "usableFraction", "battery", 0.5, 1, issues);
    const c = b.ocvCurvePerCell;
    if (!Array.isArray(c) || c.length < 2) issues.push({ path: "battery.ocvCurvePerCell", message: "expected >= 2 points" });
    else {
      let prev = -Infinity;
      c.forEach((pt: unknown, i: number) => {
        if (!isObj(pt) || typeof pt.soc !== "number" || typeof pt.volts !== "number") { issues.push({ path: `battery.ocvCurvePerCell[${i}]`, message: "bad point" }); return; }
        if (pt.soc < 0 || pt.soc > 1) issues.push({ path: `battery.ocvCurvePerCell[${i}].soc`, message: "soc outside [0,1]" });
        if (pt.soc <= prev) issues.push({ path: `battery.ocvCurvePerCell[${i}].soc`, message: "soc not ascending" });
        prev = pt.soc;
        const vmax = b.chemistry === "lipo" ? 4.25 : 4.4;
        if (pt.volts < 2.5 || pt.volts > vmax) issues.push({ path: `battery.ocvCurvePerCell[${i}].volts`, message: `${pt.volts} outside [2.5, ${vmax}]` });
      });
    }
  }

  const ctl = sub(a, "control", "", issues);
  if (ctl) {
    en(ctl, "firmware", "control", ["betaflight", "dji"], issues);
    if (!MODES.includes(ctl.defaultMode as string)) issues.push({ path: "control.defaultMode", message: "invalid mode" });
    if (!Array.isArray(ctl.modes) || ctl.modes.length === 0) issues.push({ path: "control.modes", message: "expected non-empty array" });
    else {
      const names: string[] = [];
      ctl.modes.forEach((m: unknown, i: number) => {
        const path = `control.modes[${i}]`;
        if (!isObj(m)) { issues.push({ path, message: "not an object" }); return; }
        en(m, "mode", path, MODES, issues);
        names.push(m.mode as string);
        num(m, "maxHorizontalSpeedMps", path, 0.5, 60, issues, true);
        num(m, "maxAscentSpeedMps", path, 0.2, 30, issues, true);
        num(m, "maxDescentSpeedMps", path, 0.2, 30, issues, true);
        num(m, "maxTiltDeg", path, 5, 80, issues, true);
        num(m, "maxYawRateDps", path, 10, 1000, issues, true);
        if (["cine", "normal", "sport"].includes(m.mode as string)) {
          for (const k of ["maxHorizontalSpeedMps", "maxAscentSpeedMps", "maxDescentSpeedMps", "maxTiltDeg"])
            if (m[k] === undefined) issues.push({ path: `${path}.${k}`, message: "required for GPS-stabilised mode" });
        }
      });
      if (!names.includes(ctl.defaultMode as string)) issues.push({ path: "control.defaultMode", message: "defaultMode not in modes" });
    }
    const r = sub(ctl, "rates", "control", issues);
    if (r) {
      en(r, "type", "control.rates", ["betaflight", "actual"], issues);
      tuple3(r, "rcRate", "control.rates", issues);
      tuple3(r, "superRate", "control.rates", issues);
      tuple3(r, "expo", "control.rates", issues);
    }
    const pid = sub(ctl, "pid", "control", issues);
    if (pid) {
      for (const k of ["roll", "pitch", "yaw"]) tuple4(pid, k, "control.pid", issues);
      num(pid, "levelP", "control.pid", 0, 200, issues);
    }
    if (ctl.gps !== undefined) {
      const gps = sub(ctl, "gps", "control", issues);
      if (gps) {
        num(gps, "verticalJerkMaxMps3", "control.gps", 1, 500, issues, true);
        num(gps, "verticalBrakeJerkFactor", "control.gps", 0, 20, issues, true);
        const d = gps.verticalDecelMaxMps2;
        if (d !== undefined) {
          if (isObj(d)) {
            for (const m of ["cine", "normal", "sport"]) num(d, m, "control.gps.verticalDecelMaxMps2", 0.5, 8.5, issues, true);
            for (const k of Object.keys(d)) if (!["cine", "normal", "sport"].includes(k))
              issues.push({ path: `control.gps.verticalDecelMaxMps2.${k}`, message: "unknown GPS mode" });
          } else num(gps, "verticalDecelMaxMps2", "control.gps", 0.5, 8.5, issues, true);
        }
      }
    }
    if (typeof ctl.airmode !== "boolean") issues.push({ path: "control.airmode", message: "missing boolean" });
    num(ctl, "gyroLpfHz", "control", 0, 1000, issues);
  }
  return issues;
}
