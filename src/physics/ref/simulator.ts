/**
 * Simulator: one aircraft, fixed-step physics, accumulator decoupled from render frames.
 */
import type { AircraftParams, FlightModeId, ModeLimits } from "./aircraft-params.schema";
import { v3, vsub, qrotate, qrotateInv, qToEuler, rad2deg, Pt1, clamp, G } from "./math";
import type { Vec3 } from "./math";
import { RigidBody } from "./rigidbody";
import { Motor } from "./motor";
import { Battery } from "./battery";
import { Rates } from "./rates";
import { RatePid, angleModeRateSetpoint } from "./pid";
import { Mixer } from "./mixer";
import { GpsController } from "./gps";
import { CALM_ISA, RHO0, batteryFactors, stepBatteryTemperature } from "./environment";
import type { Environment } from "./environment";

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

// Spin direction signs about body z (FRD, + = clockwise viewed from above).
// Props-in: motor 1 RR and 4 FL spin CCW viewed from above => reaction torque on body is CW = +z.
const SPIN_PROPS_IN = [1, -1, -1, 1];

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
    this.pids = [mk(p.control.pid.roll), mk(p.control.pid.pitch), mk(p.control.pid.yaw, true)];
    // Betaflight default iterm_relax = RP (roll and pitch only)
    this.pids[0]!.itermRelax = true;
    this.pids[1]!.itermRelax = true;
    this.mixer = new Mixer({ airmode: p.control.airmode, idleOutput: p.propulsion.idleOutput });
    this.gps = new GpsController(p.mass.auwKg, p.control.gpsController);
    this.mode = opt.mode ?? p.control.defaultMode;
    this.gyroLpf = [new Pt1(p.control.gyroLpfHz, this.dt), new Pt1(p.control.gyroLpfHz, this.dt), new Pt1(p.control.gyroLpfHz, this.dt)];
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
    this.gps.reset();
    this.gyroLpf.forEach((f) => f.reset());
    this.time = 0;
    this.steps = 0;
    this.acc = 0;
    this.batteryTemperatureC = this.initialBatteryTemperatureC;
  }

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

  /** Advance one physics step. */
  step(inputRaw: PilotInput): void {
    const dt = this.dt;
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

    const pid: [number, number, number] = [
      this.pids[0]!.update(sp[0], gyro[0], dt),
      this.pids[1]!.update(sp[1], gyro[1], dt),
      this.pids[2]!.update(sp[2], gyro[2], dt),
    ];
    const out = this.mixer.mix(pid, throttle, this.armed && !this.battery.depleted);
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
    const Fb = v3(
      drag(vb.x, a.quadDrag.x, a.linRotorDrag.x),
      drag(vb.y, a.quadDrag.y, a.linRotorDrag.y),
      -sumT + drag(vb.z, a.quadDrag.z, a.linRotorDrag.z),
    );
    const Fw = qrotate(this.body.s.q, Fb);

    // Torques in body FRD
    const L = this.armLength;
    const sgn = p.geometry.propsIn ? SPIN_PROPS_IN : SPIN_PROPS_IN.map((s) => -s);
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
      tz += sgn[i]! * (this.motors[i]!.aeroTorque() * rhoRatio * kThrust + p.propulsion.rotorInertiaKgM2 * this.motors[i]!.omegaDot);
    }
    this.body.step(Fw, v3(tx, ty, tz), dt);
    if (gpsMode) {
      const limited = this.gps.clampEnvelope(this.body.s.v, this.body.s.q, this.modeLimits());
      this.body.s.v = limited.vel;
      this.body.s.q = limited.q;
    }
    this.time += dt;
    this.steps++;
  }

  /** Map desired total thrust to throttle using current voltage (steady-state inverse model). */
  private thrustToThrottle(thrustN: number): number {
    const p = this.params;
    const omegaMax = p.propulsion.maxOmegaRadS * (this.battery.voltage / p.propulsion.referenceVoltageV);
    const omega = Math.sqrt(Math.max(0, thrustN / 4) / p.propulsion.kT);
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
