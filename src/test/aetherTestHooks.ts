/** Loaded only for `?test=1`. Kept out of the production index chunk. */
import type { AetherPhysicsV1Model } from "../physics/aetherPhysicsV1";
import type { FlightModel } from "../physics/types";
import { attitudeFromQuat } from "../ui/osd/attitude";
import { qFromEuler } from "../physics/ref/math";

export interface AetherTestHost {
  getLoop: () => {
    maxStepsPerFrame: number;
    advance: (slice: number, sample: () => import("../physics/types").FlightInputs) => number;
    syncFromModel: () => void;
    getInterpolatedState: () => { orientation: { w: number; x: number; y: number; z: number } };
  } | null;
  getWorld: () => unknown;
  isFlying: () => boolean;
  isPaused: () => boolean;
  setPaused: (next: boolean) => void;
  envTime: () => number;
  sampleFlightInputs: () => unknown;
  input: {
    forceArm: () => void;
    setArmed: (armed: boolean) => void;
    clearFailsafe: () => void;
    setPaused: (next: boolean) => void;
    isPadLost: () => boolean;
    isArmed: () => boolean;
  };
  model: () => FlightModel;
  failsafePhase: () => string;
  resetFailsafe: () => void;
  resetLink: () => void;
  linkSnapshot: () => unknown;
  lastLink: () => { bars: number; videoBars: number };
  home: () => { x: number; y: number; z: number };
  losCost: () => { ms: number; raycasts: number };
  setForcedLink: (quality: number | null, video: number | null, lost: boolean) => void;
  setRenderFrozen: (next: boolean) => void;
  setFlightMode: (mode: string) => void;
  resetPose: () => void;
  osd: {
    analogBoxes: () => unknown;
    displayedSpeedMps: () => number;
    analogGlyphWidth: () => number;
    analogGridShown: () => boolean;
    setAnalogGrid: (visible: boolean) => void;
    resetTimer: () => void;
  };
  cameraHorizon: () => { offsetPx: number; rollDeg: number };
  settings: {
    radioRegion: "CE" | "FCC";
    rthAltitudeM: number;
    signalLostAction: "rth" | "hover" | "land";
    gpsAvailable: boolean;
    osdLook: "dji" | "analog";
  };
  save: () => void;
  events: () => string[];
}

export function installAetherTestHooks(host: AetherTestHost): void {
  const advance = (seconds: number): number => {
    const loop = host.getLoop();
    if (!loop || !host.getWorld() || !host.isFlying() || host.isPaused()) return host.envTime();
    let left = Math.max(0, seconds);
    while (left > 1e-9) {
      const slice = Math.min(left, loop.maxStepsPerFrame * 0.001);
      loop.advance(slice, () => host.sampleFlightInputs() as import("../physics/types").FlightInputs);
      left -= slice;
    }
    return host.envTime();
  };
  const hooks = {
    version: 1,
    advance,
    step: advance,
    setArmed(armed: boolean) {
      if (armed) host.input.forceArm();
      else host.input.setArmed(false);
    },
    setFailsafe(lost: boolean) {
      host.setForcedLink(lost ? 0 : null, null, lost);
      if (!lost) {
        host.input.clearFailsafe();
        host.resetFailsafe();
        host.resetLink();
      }
    },
    setLinkQuality(quality: number | null) {
      host.setForcedLink(quality, null, quality !== null && quality < 0.08);
    },
    setQuality(next: { rc: number; video: number } | null) {
      host.setForcedLink(next ? next.rc : null, next ? next.video : null, next !== null && next.rc < 0.08);
    },
    snapshot() {
      const state = host.model().getState();
      return {
        position: state.position,
        home: host.home(),
        link: host.linkSnapshot(),
        padLost: host.input.isPadLost(),
        failsafe: host.failsafePhase(),
        armed: host.input.isArmed(),
      };
    },
    losCost: () => host.losCost(),
    losFixtures() {
      return {
        building: { blocked: { north: -40, east: 80, agl: 8 }, clear: { north: -20, east: 40, agl: 40 } },
        fort: { blocked: { north: -90, east: 10, agl: 6 }, clear: { north: -20, east: 10, agl: 40 } },
        terrain: { blocked: { north: -200, east: 400, agl: 2 }, clear: { north: -200, east: 400, agl: 40 } },
      };
    },
    getLink: () => host.linkSnapshot(),
    setPaused(next: boolean) {
      host.setPaused(next);
      host.input.setPaused(next);
    },
    setRenderFrozen: (next: boolean) => host.setRenderFrozen(next),
    setFlightMode: (mode: string) => host.setFlightMode(mode),
    setBodyAttitude(pitchDeg: number, rollDeg: number) {
      const sim = (host.model() as FlightModel & { getSimulator?: AetherPhysicsV1Model["getSimulator"] }).getSimulator?.();
      if (!sim) return;
      const yaw = attitudeFromQuat(sim.body.s.q).yawRad;
      sim.body.s.q = qFromEuler((rollDeg * Math.PI) / 180, (pitchDeg * Math.PI) / 180, yaw);
      sim.body.s.w = { x: 0, y: 0, z: 0 };
      host.getLoop()?.syncFromModel();
    },
    osdHorizon() {
      const horizon = document.getElementById("osd-horizon");
      const transform = horizon?.style.transform ?? "";
      return {
        offsetPx: Number((transform.match(/translateY\(([-\d.]+)px\)/) || [])[1] ?? NaN),
        rollDeg: Number((transform.match(/rotate\(([-\d.]+)deg\)/) || [])[1] ?? NaN),
      };
    },
    cameraHorizon: () => host.cameraHorizon(),
    resetPose() {
      host.resetPose();
      host.osd.resetTimer();
    },
    setBatterySoc(soc: number) {
      const sim = (host.model() as FlightModel & { getSimulator?: AetherPhysicsV1Model["getSimulator"] }).getSimulator?.();
      if (sim) sim.battery.soc = Math.min(1, Math.max(0, soc));
    },
    analogBoxes: () => host.osd.analogBoxes(),
    displayedSpeedMps: () => host.osd.displayedSpeedMps(),
    analogGlyphWidth: () => host.osd.analogGlyphWidth(),
    analogGridShown: () => host.osd.analogGridShown(),
    setAnalogGrid: (visible: boolean) => host.osd.setAnalogGrid(visible),
    attitude() {
      const loop = host.getLoop();
      if (!loop) return null;
      const attitude = attitudeFromQuat(loop.getInterpolatedState().orientation);
      return { pitchDeg: attitude.pitchDeg, rollDeg: attitude.rollDeg };
    },
    setOsdLook(look: "dji" | "analog") {
      host.settings.osdLook = look;
      host.save();
    },
    placeAircraft(north: number, east: number, down: number) {
      const sim = (host.model() as FlightModel & { getSimulator?: AetherPhysicsV1Model["getSimulator"] }).getSimulator?.();
      if (!sim) return;
      sim.body.s.p = { x: north, y: east, z: down };
      sim.body.s.v = { x: 0, y: 0, z: 0 };
      host.getLoop()?.syncFromModel();
    },
    osdReadback() {
      const prompt = document.querySelector("[data-testid=osd-prompt]");
      const signal = document.getElementById("osd-signal");
      const box = (el: Element | null) => {
        const rect = el?.getBoundingClientRect();
        return rect ? { x: rect.x, y: rect.y, w: rect.width, h: rect.height } : null;
      };
      const link = host.lastLink();
      return {
        prompt: prompt?.textContent ?? "",
        rcBars: Number(signal?.getAttribute("data-bars") ?? link.bars),
        videoBars: Number(signal?.getAttribute("data-video-bars") ?? link.videoBars),
        tone: signal?.getAttribute("data-tone") ?? "",
        promptBox: box(prompt),
        signalBox: box(signal),
        look: host.settings.osdLook,
      };
    },
    eventLog: () => host.events().slice(),
    setRegion(region: "CE" | "FCC") {
      host.settings.radioRegion = region;
      host.save();
    },
    setRthAltitude(metres: number) {
      host.settings.rthAltitudeM = Math.min(120, Math.max(20, metres));
      host.save();
    },
    setSignalLostAction(action: "rth" | "hover" | "land") {
      host.settings.signalLostAction = action;
      host.save();
    },
    setGps(available: boolean) {
      host.settings.gpsAvailable = available;
      host.save();
    },
  };
  const target = window as unknown as {
    __AETHER_TEST__?: unknown;
    __aetherTest?: unknown;
    __AETHER_LINK_TEST__?: unknown;
  };
  target.__AETHER_TEST__ = hooks;
  target.__aetherTest = hooks;
  target.__AETHER_LINK_TEST__ = hooks;
}
