/**
 * Simulator: one aircraft, fixed-step physics, accumulator decoupled from render frames.
 */
import type { AircraftParams, FlightModeId, ModeLimits } from "./aircraft-params.schema";
import { v3, vsub, qrotate, qrotateInv, qToEuler, rad2deg, Pt1, clamp, G } from "./math";
import type { Quat, Vec3 } from "./math";
import { RigidBody } from "./rigidbody";
import { Motor } from "./motor";
import { Battery } from "./battery";
import { Rates } from "./rates";
import { RatePid, angleModeRateSetpoint } from "./pid";
import { Mixer } from "./mixer";
import { GpsController } from "./gps";
import { CALM_ISA, RHO0, batteryFactors, stepBatteryTemperature } from "./environment";
import type { Environment } from "./environment";
import type { CollisionQuery } from "./collision";
import { ContactSolver, CONTACT, contactSpheres, lowestGroundZ, type ContactReport, type ContactSphere } from "./contact";
import { CrashDetector, CRASH, type DisarmReason, type ImpactClass } from "./crash";
import { qFromEuler } from "./math";

/** Pilot input, normalised. roll/pitch/yaw in [-1,1]; throttle in [0,1].
 *  Sign convention (Betaflight): roll + = right, pitch + = nose down (stick forward), yaw + = nose right. */
export interface PilotInput {
  roll: number;
  pitch: number;
  yaw: number;
  throttle: number;
}

export interface SimOptions {
  dt?: number;            // physics step, s (default 0.001)
  maxSubsteps?: number;   // default 50
  mode?: FlightModeId;
  /** v1.3 ground contact world. Null/undefined: no contact (v1.2 behaviour, free flight). */
  world?: CollisionQuery | null;
  /** Disarm on a detected crash. Default true. */
  crashDisarm?: boolean;
  /** Runaway takeoff prevention (Betaflight default on). Default true. */
  runawayTakeoffPrevention?: boolean;
  /** Start armed. Default true (v1.2 behaviour). With a world, callers normally start disarmed on the ground. */
  armed?: boolean;
}

export interface Telemetry {
  time: number;
  altitude: number;
  position: Vec3;
  velocityWorld: Vec3;
  speed: number;
  rollDeg: number;
  pitchDeg: number;
  yawDeg: number;
  /** Body rates in Betaflight signs, deg/s: [roll, pitch(nose down +), yaw] */
  ratesDps: [number, number, number];
  motorOutputs: number[];
  motorOmega: number[];
  motorThrust: number[];
  batteryVoltage: number;
  batteryCurrent: number;
  soc: number;
  setpointsDps: [number, number, number];
}

// Canonical spin convention (v1.3): motors M1 RR, M2 FR, M3 RL, M4 FL.
// Betaflight props-in: M1 CW, M2 CCW, M3 CCW, M4 CW viewed from above.
// Catalog encoding spinDir: CW = -1, CCW = +1, so props-in spinDir = [-1, +1, +1, -1].
// Prop angular velocity along FRD +z is -spinDir * omega.
// Reaction yaw torque on the airframe: tau_z = +spinDir * (kQ*omega^2 + J_rotor*omegaDot); a CW prop gives -z (nose left).
export const SPIN_PROPS_IN: [number, number, number, number] = [-1, 1, 1, -1];

type CatalogSpinSource = AircraftParams & {
  catalog?: {
    rendering?: { motorPositionsM?: Array<{ motorIndex?: number; rotationSign?: number }> };
  };
};

/** Per-motor spinDir (catalog encoding). Uses catalog.rendering.motorPositionsM[].rotationSign when present, else geometry.propsIn. */
export function motorSpinDir(p: AircraftParams): [number, number, number, number] {
  // propsIn = false (props out) flips the layout regardless of the catalog rendering signs.
  if (!p.geometry.propsIn) return SPIN_PROPS_IN.map((s) => -s) as [number, number, number, number];
  const mp = (p as CatalogSpinSource).catalog?.rendering?.motorPositionsM;
  if (Array.isArray(mp) && mp.length === 4) {
    const out: number[] = [0, 0, 0, 0];
    let ok = true;
    mp.forEach((m, k) => {
      const i = m.motorIndex ?? k;
      if (i < 0 || i > 3 || (m.rotationSign !== 1 && m.rotationSign !== -1)) ok = false;
      else out[i] = m.rotationSign;
    });
    if (ok) return out as [number, number, number, number];
  }
  return [...SPIN_PROPS_IN];
}

export class Simulator {
  readonly dt: number;
  readonly maxSubsteps: number;
  body: RigidBody;
  motors: Motor[];
  battery: Battery;
  rates: Rates;
  pids: RatePid[];
  mixer: Mixer;
  gps: GpsController;
  mode: FlightModeId;
  armed = true;
  /** Test hook: open-loop motor commands 0..1 [RR, FR, RL, FL], bypassing the controller. Null = normal control. */
  motorOutputOverride: [number, number, number, number] | null = null;
  /** External environment (wind, density). Default: calm ISA sea level. */
  environment: Environment = CALM_ISA;
  lastEnvDensity = RHO0;
  /** Physics-owned battery cell temperature, °C (contract default 20 °C, prewarmed). */
  batteryTemperatureC = 20;
  initialBatteryTemperatureC = 20;
  /** Copied environment factors from the last step (never retain the provider's sample object). */
  lastEnv = { kRho: 1, kDrag: 1, kThrust: 1, ambientC: 15 };
  lastAirspeed = v3();
  time = 0;
  steps = 0;
  private acc = 0;
  private gyroLpf: Pt1[];
  private lastMotorOut = [0, 0, 0, 0];
  private setpoints: [number, number, number] = [0, 0, 0];
  readonly armLength: number;
  readonly packMassKg: number;
  /** v1.3 contact. world = null disables contact entirely. */
  world: CollisionQuery | null;
  contact: ContactSolver;
  contactSpheres: ContactSphere[];
  crash = new CrashDetector();
  crashDisarm: boolean;
  runawayTakeoffPrevention: boolean;
  lastContact: ContactReport | null = null;
  lastImpactClass: ImpactClass = "none";
  private severeContact = false;
  private contactGapS = 0;
  private feetTouched = false;
  disarmReason: DisarmReason = "none";
  private wasTouching = false;
  /** Rest sleep holds an upright idle craft so contact sweeps do not run every millisecond. */
  private sleepSteps = 0;
  private sleeping = false;
  private sleepPose: { p: Vec3; q: Quat } | null = null;
  private lastPilot: PilotInput = { roll: 0, pitch: 0, yaw: 0, throttle: 0 };

  constructor(public params: AircraftParams, opt: SimOptions = {}) {
    this.dt = opt.dt ?? 0.001;
    this.rcSmoothHz = (params.control as { rcSmoothingHz?: number }).rcSmoothingHz ?? 93.75;
    this.maxSubsteps = opt.maxSubsteps ?? 50;
    const p = params;
    this.body = new RigidBody(p.mass.auwKg, p.inertia);
    const mp = {
      kT: p.propulsion.kT,
      kQ: p.propulsion.kQ,
      maxOmegaRadS: p.propulsion.maxOmegaRadS,
      referenceVoltageV: p.propulsion.referenceVoltageV,
      tauUpS: p.propulsion.motorTimeConstantUpS,
      tauDownS: p.propulsion.motorTimeConstantDownS,
      rotorInertiaKgM2: p.propulsion.rotorInertiaKgM2,
      axialInflowLossPerMps: p.propulsion.axialInflowLossPerMps,
    };
    this.motors = [new Motor(mp), new Motor(mp), new Motor(mp), new Motor(mp)];
    this.battery = new Battery(p.battery);
    this.rates = new Rates(p.control.rates.type, p.control.rates.rcRate, p.control.rates.superRate, p.control.rates.expo);
    const mk = (g: [number, number, number, number], yaw = false) =>
      new RatePid({ p: g[0], i: g[1], d: g[2], f: g[3] }, 100, yaw ? 0.8 * 400 : 0.8 * 500, 0);
    // v1.3 per-class default PID scaling: 7" long-range airframes have slower motors (tau 40-45 ms) and
    // large inertia; the Betaflight 5" default D = 30 lets roll overshoot 19-21 % (limit 15 %).
    // D x 1.5 on roll and pitch brings both 7" aircraft to about 11-12 % overshoot. Other classes unchanged.
    const dScale = p.class === "longrange7" ? 1.5 : 1;
    const scaled = (g: [number, number, number, number]): [number, number, number, number] => [g[0], g[1], g[2] * dScale, g[3]];
    this.pids = [mk(scaled(p.control.pid.roll)), mk(scaled(p.control.pid.pitch)), mk(p.control.pid.yaw, true)];
    // Betaflight default iterm_relax = RP (roll and pitch only)
    this.pids[0]!.itermRelax = true;
    this.pids[1]!.itermRelax = true;
    this.mixer = new Mixer({
      airmode: p.control.airmode,
      idleOutput: p.propulsion.idleOutput,
      propsIn: p.geometry.propsIn,
      spinDirM1: motorSpinDir(p)[0],
    });
    this.gps = new GpsController(p.mass.auwKg, p.control.gpsController);
    this.gps.verticalShaping = p.id === "dji-fpv" || p.class === "dji_fpv" || p.control.gps !== undefined;
    this.gps.verticalParams = p.control.gps ?? {};
    this.gps.defaultVerticalBrakeJerkFactor = p.id === "dji-fpv" ? 4.2 : 0;
    this.gps.centreBrakingEnabled = p.id === "dji-fpv" || (p.control.gps?.verticalBrakeJerkFactor ?? 0) > 0;
    this.gps.motorTauUpS = p.propulsion.motorTimeConstantUpS;
    this.gps.motorTauDownS = p.propulsion.motorTimeConstantDownS;
    this.mode = opt.mode ?? p.control.defaultMode;
    const ctrlDt = this.dt < this.controlPeriodS ? this.controlPeriodS : this.dt;
    this.gyroLpf = [new Pt1(p.control.gyroLpfHz, ctrlDt), new Pt1(p.control.gyroLpfHz, ctrlDt), new Pt1(p.control.gyroLpfHz, ctrlDt)];
    this.world = opt.world ?? null;
    this.crashDisarm = opt.crashDisarm ?? true;
    this.runawayTakeoffPrevention = opt.runawayTakeoffPrevention ?? true;
    this.armed = opt.armed ?? true;
    this.contactSpheres = contactSpheres(p);
    this.contact = new ContactSolver(this.body, this.contactSpheres);
    this.contact.stableFeet = this.contactSpheres.some((s) => s.name.startsWith("foot"));
    this.armLength = p.geometry.wheelbaseM / (2 * Math.SQRT2);
    this.packMassKg = p.battery.cells * p.battery.capacityMah * 3.7e-3 / 160; // catalog assumption 160 Wh/kg
  }

  /** Set all rotor speeds (rad/s), e.g. to start airborne at hover rpm. */
  presetMotors(omega: number): void {
    this.motors.forEach((m) => { m.omega = omega; m.omegaDot = 0; });
  }

  reset(): void {
    this.body.reset();
    this.motors.forEach((m) => m.reset());
    this.battery.reset();
    this.pids.forEach((p) => p.reset());
    this.ctrlAcc = this.controlPeriodS;
    this.heldOut = null;
    this.gps.reset();
    this.gps.dragForceWorld = v3();
    this.gyroLpf.forEach((f) => f.reset());
    this.time = 0;
    this.steps = 0;
    this.acc = 0;
    this.batteryTemperatureC = this.initialBatteryTemperatureC;
    this.contact.reset();
    this.crash.reset();
    this.lastContact = null;
    this.lastImpactClass = "none";
    this.severeContact = false;
    this.contactGapS = 0;
    this.feetTouched = false;
    this.disarmReason = "none";
    this.wasTouching = false;
    this.sleepSteps = 0;
    this.sleeping = false;
    this.sleepPose = null;
  }

  /**
   * Place the aircraft resting on the ground under (north, east), heading yawRad (clockwise from north).
   * Uses the lowest ground contact sphere. Requires a world.
   */
  placeOnGround(north = 0, east = 0, yawRad = 0): void {
    if (!this.world) throw new Error("placeOnGround requires a collision world");
    const hit = this.world.sweepSphere(v3(north, east, -1e4), v3(north, east, 1e4), 0);
    const groundDown = hit ? -1e4 + hit.toi * 2e4 : 0;
    this.body.s.q = qFromEuler(0, 0, yawRad);
    this.body.s.p = v3(north, east, groundDown - lowestGroundZ(this.contactSpheres) + 1e-4);
    // Set a footed aircraft down on the slope itself. The caller may freeze a disarmed aircraft
    // as soon as it touches, before a level aircraft would have time to settle onto all four feet.
    if (hit && this.contact.stableFeet && hit.material !== "water") {
      const len = Math.hypot(hit.normal.x, hit.normal.y, hit.normal.z);
      const n = len > 0 ? v3(hit.normal.x / len, hit.normal.y / len, hit.normal.z / len) : v3(0, 0, -1);
      if (-n.z >= CONTACT.wallNormalZ && Math.hypot(n.x, n.y) > 1e-9) {
        const down = v3(-n.x, -n.y, -n.z);
        const f = down.x * Math.cos(yawRad) + down.y * Math.sin(yawRad);
        const r = -down.x * Math.sin(yawRad) + down.y * Math.cos(yawRad);
        const q = qFromEuler(Math.asin(clamp(-r, -1, 1)), Math.atan2(f, down.z), yawRad);
        let dz = Infinity;
        for (const s of this.contactSpheres) {
          if (s.kind !== "ground") continue;
          const c = qrotate(q, s.c);
          dz = Math.min(dz, (c.x * n.x + c.y * n.y + c.z * n.z - s.r) / -n.z);
        }
        this.body.s.q = q;
        this.body.s.p = v3(north, east, groundDown + dz + 1e-4);
      }
    }
    this.body.s.v = v3();
    this.body.s.w = v3();
    this.contact.reset();
    this.sleepSteps = 0;
    this.sleeping = false;
    this.sleepPose = null;
  }

  /** Pilot arm/disarm edge. Re-arming after a crash requires throttle at minimum and the aircraft not moving fast. */
  setArmed(armed: boolean, throttle = 0): boolean {
    if (armed && !this.armed) {
      const crashLock = this.disarmReason === "crash" || this.disarmReason === "tipover" || this.disarmReason === "water" || this.disarmReason === "runaway";
      if (crashLock && throttle > 0.05) return false;
      this.crash.reset();
      this.disarmReason = "none";
      if (this.gps.verticalShaping) this.gps.resetVerticalOnArm();
    } else if (!armed && this.armed) this.disarmReason = "pilot";
    this.armed = armed;
    return this.armed;
  }

  /** True while any contact sphere touches the world. */
  get onGround(): boolean { return !!this.lastContact?.touching; }
  /** True while an upright idle craft is held and contact sweeps are skipped. */
  get resting(): boolean { return this.sleeping; }

  /** Reset aircraft and environment together (contract ordering rule 1). */
  resetAll(seed?: number): void {
    this.reset();
    this.environment.reset?.(seed);
  }

  modeLimits(mode: FlightModeId = this.mode): ModeLimits {
    return this.params.control.modes.find((m) => m.mode === mode) ?? { mode };
  }

  /** Body rates in Betaflight axis signs, deg/s. */
  bfRates(): [number, number, number] {
    const w = this.body.s.w;
    return [rad2deg(w.x), rad2deg(-w.y), rad2deg(w.z)];
  }

  /**
   * v1.3 (F4-8): the flight controller (RC smoothing, gyro LPF, GPS cascade, rate PID, mixer) runs at a fixed
   * 1 kHz, independent of the physics step. Physics steps shorter than 1 ms reuse the held motor commands;
   * steps longer than 1 ms run the controller once per step with the step dt.
   */
  readonly controlPeriodS = 0.001;
  private ctrlAcc = 0.001;
  private heldOut: number[] | null = null;

  /** Advance one physics step. */
  step(inputRaw: PilotInput): void {
    this.lastPilot = inputRaw;
    const dt = this.dt;
    this.ctrlAcc += dt;
    const runCtrl = this.heldOut === null || dt >= this.controlPeriodS - 1e-12 || this.ctrlAcc >= this.controlPeriodS - 1e-12;
    if (!runCtrl) {
      this.plantStep(this.heldOut as number[], dt);
      return;
    }
    const cdt = dt >= this.controlPeriodS - 1e-12 ? dt : Math.min(this.ctrlAcc, this.controlPeriodS * 1.5);
    this.ctrlAcc = dt >= this.controlPeriodS - 1e-12 ? 0 : this.ctrlAcc - this.controlPeriodS;
    if (this.ctrlAcc < 0) this.ctrlAcc = 0;
    const out = this.controllerStep(inputRaw, cdt);
    this.heldOut = out;
    this.plantStep(out, dt);
  }

  private controllerStep(inputRaw: PilotInput, dt: number): number[] {
    let input = inputRaw;
    if (this.rcSmoothHz > 0) {
      // PT3 = 3 cascaded PT1, cutoff corrected by 1/sqrt(2^(1/3)-1) = 1.961459 (Betaflight filter.c)
      const k = 1 - Math.exp(-2 * Math.PI * this.rcSmoothHz * 1.961459 * dt);
      const ax: ("roll" | "pitch" | "yaw")[] = ["roll", "pitch", "yaw"];
      const o: PilotInput = { ...inputRaw };
      ax.forEach((a, i) => {
        let v = inputRaw[a];
        for (let j = 0; j < 3; j++) { this.rcSm[i]![j] = this.rcSm[i]![j]! + k * (v - this.rcSm[i]![j]!); v = this.rcSm[i]![j]!; }
        o[a] = v;
      });
      input = o;
    }
    const p = this.params;
    const bf = this.bfRates();
    const gyro: [number, number, number] = [
      this.gyroLpf[0]!.apply(bf[0]),
      this.gyroLpf[1]!.apply(bf[1]),
      this.gyroLpf[2]!.apply(bf[2]),
    ];

    let sp: [number, number, number];
    let throttle = input.throttle;
    const gpsMode = this.mode === "cine" || this.mode === "normal" || this.mode === "sport";

    if (gpsMode) {
      if (this.gps.verticalShaping) {
        const wMax = p.propulsion.maxOmegaRadS * (this.battery.voltage / p.propulsion.referenceVoltageV);
        const k = p.propulsion.axialInflowLossPerMps ?? 0;
        const vAxial = -this.lastAirspeed.z;
        const inflow = k > 0 && vAxial > 0 ? Math.max(0, 1 - k * vAxial) : 1;
        this.gps.maxThrustN = 4 * p.propulsion.kT * wMax * wMax * inflow * (this.lastEnvDensity / RHO0) * this.lastEnv.kThrust;
      }
      const out = this.gps.update(
        { pitch: input.pitch, roll: input.roll, yaw: input.yaw, throttle01: input.throttle },
        this.modeLimits(),
        this.body.s.p,
        this.body.s.v,
        this.body.s.q,
        dt,
      );
      // GPS convention: input.pitch + = nose down = stick forward? Define: pilot pitch +1 = forward.
      sp = this.gps.attitudeToRates(out.zDesWorld, this.body.s.q, out.yawRateDps);
      // collective thrust -> throttle (normalised motor output), invert motor/thrust model
      throttle = this.thrustToThrottle(out.thrustN);
    } else {
      if (this.gps.verticalShaping) this.gps.resetVerticalShaper();
      sp = [this.rates.setpoint(0, input.roll), this.rates.setpoint(1, input.pitch), this.rates.setpoint(2, input.yaw)];
      if (this.mode === "angle") {
        const e = qToEuler(this.body.s.q);
        const lim = this.modeLimits("angle").maxTiltDeg ?? 60;
        sp[0] = angleModeRateSetpoint(sp[0], this.rates.maxRate(0), lim, rad2deg(e.roll), p.control.pid.levelP);
        // BF pitch + = nose down = -FRD pitch
        sp[1] = angleModeRateSetpoint(sp[1], this.rates.maxRate(1), lim, -rad2deg(e.pitch), p.control.pid.levelP);
      }
    }
    this.setpoints = sp;

    // Landed DJI FPV: the ground holds the attitude. Leaving the rate PID active lets its
    // integrator wind up against the feet, then tip and slide the aircraft. While the feet
    // are supporting a low-throttle aircraft, drop the differential command and the integrators.
    const up = qrotate(this.body.s.q, v3(0, 0, -1));
    const restingOnFeet = this.contact.stableFeet && this.feetTouched && this.contactGapS < 0.35 && input.throttle <= 0.05 &&
      -up.z > 0.5 && Math.hypot(this.body.s.v.x, this.body.s.v.y, this.body.s.v.z) < 1.2;
    if (restingOnFeet) {
      this.pids.forEach((pid) => pid.reset());
      sp = [0, 0, 0];
    }
    const pid: [number, number, number] = restingOnFeet ? [0, 0, 0] : [
      this.pids[0]!.update(sp[0], gyro[0], dt),
      this.pids[1]!.update(sp[1], gyro[1], dt),
      this.pids[2]!.update(sp[2], gyro[2], dt),
    ];
    // v1.3 (F4-11): at usable-capacity cutoff the mixer is forced to 0 and thrust goes to 0.
    const out = this.mixer.mix(pid, throttle, this.armed && !this.battery.depleted);
    if (this.world && this.runawayTakeoffPrevention && this.armed) {
      if (this.crash.runaway(pid, gyro, input.throttle, !this.wasTouching, dt)) {
        this.armed = false;
        this.disarmReason = "runaway";
      }
    }
    if (this.motorOutputOverride) {
      for (let i = 0; i < 4; i++) out[i] = this.motorOutputOverride[i]!;
    }
    return out;
  }

  private plantStep(out: number[], dt: number): void {
    const p = this.params;
    this.lastMotorOut = out;

    const V = this.battery.voltage;
    let shaftPower = 0;
    const T: number[] = [];
    // One sample per step at the step start time; read immediately and copy (output may be reused).
    const env = this.environment.sample(this.time, this.body.s.p);
    // Prefer the sample densityRatio when the provider supplies it; otherwise ρ/ρ0.
    // Apply the chosen ratio once. Do not multiply density/ρ0 and densityRatio together.
    const rhoRatio = env.densityRatio !== undefined && Number.isFinite(env.densityRatio)
      ? env.densityRatio
      : env.density / RHO0;
    const kDrag = env.precipitation?.dragMultiplier ?? 1;
    const kThrust = env.precipitation?.thrustMultiplier ?? 1;
    const ambientC = env.temperatureK !== undefined ? env.temperatureK - 273.15 : 15;
    // Physics owns cell temperature. Sample battery factors are ignored so cold-soak
    // cannot be applied twice when the Environment module later lands.
    const battF = batteryFactors(this.batteryTemperatureC);
    void env.battery;
    this.battery.resistanceMultiplier = battF.resistanceMultiplier;
    this.battery.capacityMultiplier = battF.capacityMultiplier;
    this.lastEnv = { kRho: rhoRatio, kDrag, kThrust, ambientC };
    this.lastEnvDensity = env.density;
    const vAirWorld = vsub(this.body.s.v, env.windNed);
    const vb = qrotateInv(this.body.s.q, vAirWorld);
    this.lastAirspeed = vb;
    const vAxial = -vb.z; // climbing through air
    for (let i = 0; i < 4; i++) {
      this.motors[i]!.step(out[i]!, V, dt);
      T.push(this.motors[i]!.thrust(vAxial) * rhoRatio * kThrust);
      shaftPower += this.motors[i]!.aeroTorque() * rhoRatio * kThrust * this.motors[i]!.omega;
    }
    const fInd = p.propulsion.inducedPowerFraction ?? 0;
    if (fInd > 0) {
      const vEdge = Math.hypot(vb.x, vb.y);
      if (vEdge > 1e-4) {
        const diskArea = 4 * Math.PI * Math.pow(p.geometry.propDiameterM * 0.5, 2);
        const vH = Math.sqrt((p.mass.auwKg * G) / (2 * Math.max(0.1, env.density) * diskArea));
        const mu = vEdge / vH;
        const viRatio = Math.sqrt(0.5 * (-mu * mu + Math.sqrt(mu * mu * mu * mu + 4)));
        shaftPower *= (1 - fInd) + fInd * viRatio;
      }
    }
    this.battery.step(shaftPower, p.propulsion.electricalEfficiency, dt);
    // Battery self-heating I²R_eff; thermal capacity and cooling scaled by pack mass (reference 0.25 kg ≈ 1500 mAh 6S).
    {
      const scale = this.packMassKg / 0.25;
      const heat = this.battery.current * this.battery.current * this.battery.effectiveResistanceOhm;
      this.batteryTemperatureC = stepBatteryTemperature(this.batteryTemperatureC, ambientC, heat, dt, 1200 * scale, 3 * scale);
    }

    // Forces in body frame
    const sumT = T[0]! + T[1]! + T[2]! + T[3]!;
    const a = p.aero;
    const meanOmega = (this.motors[0]!.omega + this.motors[1]!.omega + this.motors[2]!.omega + this.motors[3]!.omega) / 4;
    const hoverOmega = Math.sqrt((p.mass.auwKg * G) / 4 / p.propulsion.kT);
    const rpmScale = a.rotorDragScalesWithRpm ? meanOmega / hoverOmega : 1;
    const drag = (vi: number, kq: number, kl: number) => rhoRatio * kDrag * (-kq * vi * Math.abs(vi) - kl * rpmScale * vi);
    const dragB = v3(
      drag(vb.x, a.quadDrag.x, a.linRotorDrag.x),
      drag(vb.y, a.quadDrag.y, a.linRotorDrag.y),
      drag(vb.z, a.quadDrag.z, a.linRotorDrag.z),
    );
    this.gps.dragForceWorld = qrotate(this.body.s.q, dragB);
    const Fb = v3(dragB.x, dragB.y, -sumT + dragB.z);
    const Fw = qrotate(this.body.s.q, Fb);

    // Torques in body FRD
    const L = this.armLength;
    const spin = motorSpinDir(p);
    // r x F, F = (0,0,-T): tau_x = -y*(-T)... = -y_i * (-T)?? see spec: tau_x = -y*Fz = y*T
    // positions: 1 RR (-L,+L), 2 FR (+L,+L), 3 RL (-L,-L), 4 FL (+L,-L)
    const pos = [
      { x: -L, y: L },
      { x: L, y: L },
      { x: -L, y: -L },
      { x: L, y: -L },
    ];
    let tx = 0, ty = 0, tz = 0;
    for (let i = 0; i < 4; i++) {
      tx += -pos[i]!.y * T[i]!;
      ty += pos[i]!.x * T[i]!;
      tz += spin[i]! * (this.motors[i]!.aeroTorque() * rhoRatio * kThrust + p.propulsion.rotorInertiaKgM2 * this.motors[i]!.omegaDot);
    }
    const pBefore = { ...this.body.s.p };
    this.body.step(Fw, v3(tx, ty, tz), dt);
    if (this.world && this.holdRestSleep(sumT)) {
      this.time += dt;
      this.steps++;
      return;
    }
    if (this.world) this.resolveContact(pBefore, dt, sumT);
    this.noteRestSleep(sumT);
    this.time += dt;
    this.steps++;
  }

  private pilotIdle(): boolean {
    const input = this.lastPilot;
    return input.throttle <= 0.05 && Math.abs(input.roll) <= 0.05 && Math.abs(input.pitch) <= 0.05 && Math.abs(input.yaw) <= 0.05;
  }

  private uprightAndSlow(): boolean {
    const bz = qrotate(this.body.s.q, v3(0, 0, 1));
    const tilt = rad2deg(Math.acos(Math.max(-1, Math.min(1, bz.z))));
    const speed = Math.hypot(this.body.s.v.x, this.body.s.v.y, this.body.s.v.z);
    const rate = Math.hypot(this.body.s.w.x, this.body.s.w.y, this.body.s.w.z);
    return tilt <= 8 && speed <= 0.05 && rate <= 0.2;
  }

  /** Hold a settled idle craft. Wake on throttle, stick input, tilt, or lost contact. */
  private holdRestSleep(thrustN: number): boolean {
    if (!this.sleeping || !this.sleepPose) return false;
    const weight = this.body.mass * 9.80665;
    if (!this.pilotIdle() || thrustN > weight * 0.55 || !this.onGround) {
      this.sleeping = false;
      this.sleepSteps = 0;
      this.sleepPose = null;
      return false;
    }
    this.body.s.p = { ...this.sleepPose.p };
    this.body.s.q = { ...this.sleepPose.q };
    this.body.s.v = v3();
    this.body.s.w = v3();
    return true;
  }

  private noteRestSleep(thrustN: number): void {
    const weight = this.body.mass * 9.80665;
    const idle = this.pilotIdle() && thrustN <= weight * 0.55 && this.onGround && this.uprightAndSlow();
    if (!idle) {
      this.sleepSteps = 0;
      this.sleeping = false;
      this.sleepPose = null;
      return;
    }
    this.sleepSteps += 1;
    if (this.sleepSteps >= 40) {
      this.sleeping = true;
      this.sleepPose = { p: { ...this.body.s.p }, q: { ...this.body.s.q } };
    }
  }

  private resolveContact(pBefore: Vec3, dt: number, thrustN: number): void {
    const vPre = { ...this.body.s.v };
    const rep = this.contact.solve(this.world as CollisionQuery, dt, pBefore);
    this.lastContact = rep;
    const bz = qrotate(this.body.s.q, v3(0, 0, 1));
    const tilt = rad2deg(Math.acos(Math.max(-1, Math.min(1, bz.z))));
    const w = this.body.s.w;
    const rate = rad2deg(Math.hypot(w.x, w.y, w.z));
    const impactSpeed = rep.impactNormalSpeed > 0 && (!this.wasTouching || rep.impactNormalSpeed >= 0.3)
      ? this.closingSpeed(vPre, rep)
      : 0;
    const soft = this.contact.stableFeet && !this.wasTouching ? (rep.softLandingSpeed ?? 0) : 0;
    const softClosing = soft > 0 ? (this.closingSpeed(vPre, rep) || soft) : 0;
    const softSevere = soft > 0 && (softClosing >= CRASH.landingMaxSpeed || tilt >= CRASH.landingMaxTiltDeg);
    const cls = this.crash.classify({
      impactSpeed: softSevere ? Math.max(impactSpeed, softClosing) : impactSpeed,
      touching: rep.touching,
      contactForceN: rep.normalForceN,
      mass: this.body.mass,
      tiltDeg: tilt,
      rateDps: rate,
      material: rep.material,
      dt,
    });
    const previousImpact = this.lastImpactClass;
    const rank = { none: 0, landing: 1, bump: 2, crash: 3 };
    if (cls !== "none" && rank[cls] > rank[this.lastImpactClass]) this.lastImpactClass = cls;
    if (this.contact.stableFeet) {
      if (cls === "bump" || cls === "crash") this.severeContact = true;
      if (soft > 0 && !softSevere && cls === "none" && !this.severeContact && !this.crash.crashed &&
          this.lastImpactClass !== "bump" && this.lastImpactClass !== "crash") {
        this.lastImpactClass = "landing";
      }
      if (this.severeContact && cls === "landing") {
        // Restore the severity retained by this contact episode.
        this.lastImpactClass = previousImpact;
      }
      if (rep.touching || soft > 0) this.contactGapS = 0;
      else {
        this.contactGapS += dt;
        if (this.contactGapS >= 0.5 && !this.crash.crashed) this.severeContact = false;
      }
    }
    void thrustN;
    if (this.crashDisarm && this.armed && cls === "crash") {
      this.armed = false;
      this.disarmReason = rep.material === "water" ? "water" : this.crash.tippedOver() ? "tipover" : "crash";
    }
    if (this.contact.stableFeet && rep.touching) this.feetTouched = true;
    this.wasTouching = rep.touching;
  }

  private closingSpeed(vPre: Vec3, rep: ContactReport): number {
    const horiz = Math.hypot(vPre.x, vPre.y);
    const down = Math.max(0, vPre.z);
    return Math.max(down, horiz > down ? horiz : 0) || rep.impactNormalSpeed;
  }

  /** Map desired total thrust to throttle using current voltage (steady-state inverse model). */
  private thrustToThrottle(thrustN: number): number {
    const p = this.params;
    const omegaMax = p.propulsion.maxOmegaRadS * (this.battery.voltage / p.propulsion.referenceVoltageV);
    // Invert the axial-inflow loss as well, using the same previous-step airspeed convention as
    // GPS drag feedforward. Without this, the vertical integrator stores the cruise inflow loss
    // and produces excess thrust (a climb) when braking changes the airflow through the rotors.
    const k = p.propulsion.axialInflowLossPerMps ?? 0;
    const vAxial = -this.lastAirspeed.z;
    const inflow = k > 0 && vAxial > 0 ? Math.max(0.2, 1 - k * vAxial) : 1;
    // v1.3.3: remove the steady density/precipitation error from the vertical loop for shaped GPS control.
    const densityFactor = this.gps.verticalShaping
      ? Math.max(0.2, (this.lastEnvDensity / RHO0) * this.lastEnv.kThrust) : 1;
    const omega = Math.sqrt(Math.max(0, thrustN / 4) / (p.propulsion.kT * inflow * densityFactor));
    const u = clamp(omega / omegaMax, 0, 1);
    const idle = p.propulsion.idleOutput;
    return clamp((u - idle) / (1 - idle), 0, 1);
  }

  /**
   * Frame driver: accumulate frame time and run fixed steps. Input is sampled once per frame
   * (held constant across substeps), matching a gamepad polled per animation frame.
   */
  /** Optional: input as a function of simulation time, sampled at every physics step (used for frame-rate independence tests). */
  inputAtTime: ((t: number) => PilotInput) | null = null;
  /**
   * Betaflight RC smoothing: PT3 on the roll/pitch/yaw stick (setpoint and feedforward path), cutoff Hz.
   * Default 93.75 Hz = auto cutoff for a 250 Hz RC link (rxRate x 1.5/(1+30/10), rc.c rcSmoothingSetFilterCutoffs,
   * default rc_smoothing_auto_factor_rpy = 30). 0 disables. Override with control.rcSmoothingHz.
   */
  rcSmoothHz: number;
  private rcSm = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];

  /** Sum of motor thrusts (N). */
  motorThrustSum(): number {
    return this.motors.reduce((a, m) => a + m.thrust(), 0) * this.lastEnv.kRho * this.lastEnv.kThrust;
  }

  advance(frameDt: number, input: PilotInput): number {
    this.acc += Math.min(frameDt, 0.25);
    let n = 0;
    while (this.acc >= this.dt - 1e-12 && n < this.maxSubsteps) {
      this.step(this.inputAtTime ? this.inputAtTime(this.time) : input);
      this.acc -= this.dt;
      n++;
    }
    if (n === this.maxSubsteps && this.acc >= this.dt) this.acc = 0; // drop backlog after stall
    return n;
  }

  telemetry(): Telemetry {
    const s = this.body.s;
    const e = qToEuler(s.q);
    return {
      time: this.time,
      altitude: -s.p.z,
      position: { ...s.p },
      velocityWorld: { ...s.v },
      speed: Math.hypot(s.v.x, s.v.y, s.v.z),
      rollDeg: rad2deg(e.roll),
      pitchDeg: rad2deg(e.pitch),
      yawDeg: rad2deg(e.yaw),
      ratesDps: this.bfRates(),
      motorOutputs: [...this.lastMotorOut],
      motorOmega: this.motors.map((m) => m.omega),
      motorThrust: this.motors.map((m) => m.thrust() * (this.lastEnvDensity / RHO0)),
      batteryVoltage: this.battery.voltage,
      batteryCurrent: this.battery.current,
      soc: this.battery.soc,
      setpointsDps: [...this.setpoints] as [number, number, number],
    };
  }
}
