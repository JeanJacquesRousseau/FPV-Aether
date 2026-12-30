import type { FlightTelemetry, RigidBodyState, Vec3 } from "../physics/types";
import { requireElement } from "./dom";
import { attitudeFromQuat } from "./osd/attitude";
import {
  batteryBand,
  djiModeLetter,
  displayGroundSpeedMps,
  displayHomeDistanceM,
  displayHomeHeightM,
  formatAltitudeM,
  formatBatteryPercent,
  formatBitrateMbps,
  formatFlightTime,
  formatGpsSats,
  formatHomeDistanceM,
  formatLatencyMs,
  formatSpeed,
  formatVoltage,
  HoverCurrentFilter,
  remainingFlightSeconds,
  type FlightTimeMode,
  type SpeedUnit,
} from "./osd/format";
import { heightAboveHomeM, homeArrowDeg, horizontalDistanceM } from "./osd/homeArrow";
import { OSD_LAYOUT } from "./osd/layout";
import { simulateLink } from "./osd/linkModel";
import { linkTone, resolvePrompt } from "./osd/prompts";
import "./osd/osd.css";

export type OsdLook = "dji" | "analog";

export interface OsdSettings {
  visible: boolean;
  look: OsdLook;
  speedUnit: SpeedUnit;
  flightTime: FlightTimeMode;
  trainingOverlays: boolean;
  capacityMah: number;
  usableFraction: number;
  hoverCurrentA: number;
}

export interface OsdUpdate {
  state: RigidBodyState;
  home: Vec3;
  telemetry?: FlightTelemetry;
  mode: string;
  dt: number;
  hint: string | null;
  signalLost: boolean;
  weakSignal?: boolean;
  controllerDisconnected?: boolean;
  manualPadLoss?: boolean;
  rthCancelHint?: string | null;
  failsafeHover?: boolean;
  failsafeRth?: boolean;
  onGround?: boolean;
  linkBars?: number;
  videoBars?: number;
  controllerReconnected?: boolean;
  linkQuality?: number;
  tookOff: boolean;
  settings: OsdSettings;
  horizon?: { rollDeg: number; offsetPx: number };
}

const TEXT_HZ = 15;
let analogGridForced = false;

function analogGridVisible(): boolean {
  if (analogGridForced) return true;
  return new URLSearchParams(window.location.search).get("dev") === "1";
}

export class Osd {
  private readonly root = requireElement("osd");
  private readonly frame = requireElement("goggle-frame");
  private readonly els = new Map<string, HTMLElement>();
  private readonly horizon: HTMLElement;
  private readonly arrowGlyph: HTMLElement;
  private readonly analogCanvas: HTMLCanvasElement;
  private analog: import("./osd/analog").AnalogOsd | null = null;
  private analogLoad: Promise<void> | null = null;
  private flightTime = 0;
  private textAge = 1;
  private currentAge = 0;
  private readonly currentFilter = new HoverCurrentFilter();
  private lastText = new Map<string, string>();
  private home: Vec3 = { x: 0, y: 0, z: 0 };
  private lastSpeedMps = 0;
  private lastHeightM = 0;

  displayedSpeedMps(): number {
    return this.lastSpeedMps;
  }

  constructor() {
    this.build();
    this.horizon = requireElement("osd-horizon");
    this.arrowGlyph = requireElement("osd-home-arrow-glyph");
    this.analogCanvas = requireElement<HTMLCanvasElement>("osd-analog-canvas");
    this.place();
    window.addEventListener("resize", this.place);
  }

  resetTimer(): void {
    this.flightTime = 0;
    this.textAge = 1;
    this.currentFilter.reset();
  }

  setHome(home: Vec3): void {
    this.home = { ...home };
  }

  analogBoxes(): { id: string; x: number; y: number; w: number; h: number }[] {
    const canvas = this.analogCanvas.getBoundingClientRect();
    return (this.analog?.elementBoxes() ?? []).map((box) => ({
      id: box.id,
      x: canvas.left + box.x,
      y: canvas.top + box.y,
      w: box.w,
      h: box.h,
    }));
  }

  analogGlyphWidth(): number {
    return this.analog?.glyphWidth() ?? 0;
  }

  analogGridShown(): boolean {
    return analogGridVisible();
  }

  setAnalogGrid(visible: boolean): void {
    analogGridForced = visible;
    this.textAge = 1;
  }

  setVisible(visible: boolean): void {
    this.root.classList.toggle("hidden", !visible);
    this.root.setAttribute("aria-hidden", visible ? "false" : "true");
  }

  update(input: OsdUpdate): void {
    const { state, settings } = input;
    if (state.armed) this.flightTime += input.dt;
    this.currentAge += input.dt;
    this.applyLook(settings.look);
    this.updateAttitude(state, input.mode, input.horizon);
    // A paused flight still has to refresh prompts. The flight timer itself uses input.dt.
    this.textAge += input.dt > 0 ? input.dt : 1 / TEXT_HZ;
    if (this.textAge < 1 / TEXT_HZ) return;
    this.textAge = 0;
    this.updateText(input);
  }

  private updateAttitude(state: RigidBodyState, mode: string, horizon?: { rollDeg: number; offsetPx: number }): void {
    const attitude = attitudeFromQuat(state.orientation);
    const manual = djiModeLetter(mode) === "M";
    this.root.classList.toggle("osd-minimal", manual);
    const pitchPx = horizon?.offsetPx ?? attitude.pitchDeg * (this.frame.clientHeight / 90);
    const rollDeg = horizon?.rollDeg ?? -attitude.rollDeg;
    this.horizon.style.transform = `translateY(${pitchPx}px) rotate(${rollDeg}deg)`;
    const arrow = homeArrowDeg(attitude.yawRad, state.position, this.home);
    this.arrowGlyph.style.transform = `rotate(${arrow}deg)`;
    const pitch = this.els.get("osd-pitch");
    if (pitch) pitch.textContent = `${Math.round(attitude.pitchDeg)}°`;
  }

  private updateText(input: OsdUpdate): void {
    const { state, telemetry, settings } = input;
    const soc = telemetry?.soc ?? 1;
    const band = batteryBand(soc);
    const volts = telemetry?.batteryVoltage ?? 0;
    const speed = displayGroundSpeedMps(Math.hypot(state.velocity.x, state.velocity.y, state.velocity.z), state.armed, state.onGround);
    this.lastSpeedMps = speed;
    const homeDist = displayHomeDistanceM(horizontalDistanceM(state.position, this.home));
    const height = displayHomeHeightM(heightAboveHomeM(state.position, this.home), input.tookOff, this.lastHeightM);
    this.lastHeightM = height;
    const hoverCurrentA = settings.hoverCurrentA;
    // Remaining time is usable charge divided by the catalog hover current.
    // Instantaneous current stays available for low-battery warnings only.
    this.currentFilter.sample(telemetry?.batteryCurrent ?? 0, this.currentAge, hoverCurrentA, state.armed);
    this.currentAge = 0;
    const timerSeconds =
      settings.flightTime === "remaining"
        ? remainingFlightSeconds(soc, hoverCurrentA, settings.capacityMah, settings.usableFraction)
        : this.flightTime;
    const link = simulateLink(state.time, homeDist, input.signalLost, {
      bars: input.linkBars ?? (input.signalLost ? 0 : 4),
      quality: input.linkQuality ?? (input.signalLost ? 0 : 1),
      lost: input.signalLost,
    });
    const prompt = resolvePrompt({
      armed: state.armed,
      crashed: Boolean(input.hint?.startsWith("CRASH")),
      crashHint: input.hint,
      signalLost: input.signalLost,
      weakSignal: Boolean(input.weakSignal),
      controllerDisconnected: Boolean(input.controllerDisconnected),
      manualPadLoss: Boolean(input.manualPadLoss),
      controllerReconnected: Boolean(input.controllerReconnected),
      batteryBand: band,
      armHint: input.hint,
      rth: band === "critical" && homeDist > 30,
      rthCancelHint: input.rthCancelHint ?? null,
      failsafeHover: Boolean(input.failsafeHover),
      failsafeRth: Boolean(input.failsafeRth),
      onGround: Boolean(input.onGround ?? state.onGround),
    });

    this.setText("osd-mode", djiModeLetter(input.mode));
    this.setText("osd-speed", formatSpeed(speed, settings.speedUnit));
    this.setText("osd-alt", formatAltitudeM(height));
    this.setText("osd-home-dist", formatHomeDistanceM(homeDist));
    this.setText("osd-timer", formatFlightTime(timerSeconds));
    this.setText("osd-battery", formatBatteryPercent(soc));
    this.setText("osd-voltage", formatVoltage(volts));
    this.setText("osd-gps", formatGpsSats(link.gpsSats));
    this.setSignalBars(
      link.signalBars,
      input.videoBars ?? link.signalBars,
      linkTone(link.signalBars, input.signalLost),
      linkTone(input.videoBars ?? link.signalBars, false),
    );
    this.setText("osd-bitrate", formatBitrateMbps(link.bitrateMbps));
    this.setText("osd-latency", formatLatencyMs(link.latencyMs));
    this.setText("osd-rec", state.armed ? "REC" : "");
    const armingPrompt = !state.armed && !input.signalLost && !input.hint?.startsWith("CRASH");
    this.setText("osd-armed", armingPrompt ? prompt?.text ?? "" : "");
    this.setText("osd-prompt", armingPrompt ? "" : prompt?.text ?? "");

    const battery = this.els.get("osd-battery");
    battery?.classList.toggle("osd-warn", band === "low");
    battery?.classList.toggle("osd-critical", band === "critical");
    const promptEl = this.els.get("osd-prompt");
    const promptText = armingPrompt ? "" : prompt?.text ?? "";
    promptEl?.classList.toggle("osd-warn", promptText.length > 0 && prompt?.tone === "warn");
    promptEl?.classList.toggle("osd-critical", promptText.length > 0 && prompt?.tone === "critical");
    const armedEl = this.els.get("osd-armed");
    const armedText = armingPrompt ? prompt?.text ?? "" : "";
    armedEl?.classList.toggle("osd-warn", armedText.length > 0 && prompt?.tone === "warn");
    armedEl?.classList.toggle("osd-critical", armedText.length > 0 && prompt?.tone === "critical");

    if (settings.look === "analog") {
      void this.ensureAnalog().then(() => {
        const attitude = attitudeFromQuat(state.orientation);
        this.analog?.draw(
          {
            mode: djiModeLetter(input.mode),
            speed: formatSpeed(speed, settings.speedUnit),
            alt: formatAltitudeM(height),
            homeDist: formatHomeDistanceM(homeDist),
            battery: formatBatteryPercent(soc),
            voltage: formatVoltage(volts),
            timer: formatFlightTime(timerSeconds),
            gps: formatGpsSats(link.gpsSats),
            signalBars: link.signalBars,
            videoBars: input.videoBars ?? lastVideoBars(link.signalBars),
            signalTone: linkTone(link.signalBars, input.signalLost),
            videoTone: linkTone(input.videoBars ?? link.signalBars, false),
            promptTone: prompt?.tone ?? "info",
            bitrate: formatBitrateMbps(link.bitrateMbps),
            latency: formatLatencyMs(link.latencyMs),
            rec: state.armed,
            prompt: analogPrompt(prompt?.text ?? null),
            armed: state.armed,
            homeArrowDeg: homeArrowDeg(attitude.yawRad, state.position, this.home),
            pal: true,
            topInsetPx: analogTopInset(this.frame),
            showGrid: analogGridVisible(),
          },
          this.frame.clientWidth,
          this.frame.clientHeight,
        );
        document.body.dataset.osdReady = "true";
      });
    }
  }

  private applyLook(look: OsdLook): void {
    const changed = this.root.classList.contains("osd-analog") !== (look === "analog");
    this.root.classList.toggle("osd-analog", look === "analog");
    if (look === "analog") {
      if (changed) document.body.dataset.osdReady = "false";
      void this.ensureAnalog();
    } else {
      document.body.dataset.osdReady = "true";
    }
  }

  private ensureAnalog(): Promise<void> {
    if (this.analog) return Promise.resolve();
    if (!this.analogLoad) {
      this.analogLoad = import("./osd/analog").then(({ AnalogOsd }) => {
        this.analog = new AnalogOsd(this.analogCanvas);
      });
    }
    return this.analogLoad;
  }

  private setSignalBars(
    rcBars: number,
    videoBars: number,
    tone: "good" | "weak" | "critical",
    videoTone: "good" | "weak" | "critical",
  ): void {
    const el = this.els.get("osd-signal");
    if (!el) return;
    const key = `${rcBars}:${videoBars}:${tone}:${videoTone}`;
    if (this.lastText.get("osd-signal") === key) return;
    this.lastText.set("osd-signal", key);
    el.replaceChildren();
    el.dataset.bars = String(rcBars);
    el.dataset.videoBars = String(videoBars);
    el.dataset.tone = tone;
    el.dataset.videoTone = videoTone;
    el.classList.toggle("osd-warn", tone === "weak");
    el.classList.toggle("osd-critical", tone === "critical");
    el.append(barGroup("RC", rcBars, tone), barGroup("VID", videoBars, videoTone));
  }

  private setText(id: string, value: string): void {
    if (this.lastText.get(id) === value) return;
    this.lastText.set(id, value);
    const el = this.els.get(id);
    if (el) el.textContent = value;
  }

  private readonly place = (): void => {
    const height = this.frame.clientHeight || window.innerHeight;
    this.root.style.setProperty("--osd-fh", `${height}px`);
    for (const anchor of OSD_LAYOUT) {
      const el = this.els.get(anchor.id);
      if (!el) continue;
      el.style.left = `${anchor.xPct}%`;
      el.style.top = `${anchor.yPct}%`;
    }
  };

  private build(): void {
    this.root.replaceChildren();
    this.root.classList.add("osd");
    const digital = document.createElement("div");
    digital.className = "osd-digital";
    const ids = [
      "osd-rec",
      "osd-prompt",
      "osd-mode",
      "osd-speed",
      "osd-alt",
      "osd-home-dist",
      "osd-home-arrow",
      "osd-gps",
      "osd-signal",
      "osd-bitrate",
      "osd-latency",
      "osd-timer",
      "osd-battery",
      "osd-voltage",
      "osd-armed",
    ];
    for (const id of ids) {
      const el = document.createElement("div");
      el.id = id;
      el.className = `osd-el ${id}`;
      el.dataset.testid = id;
      el.dataset.osdEl = id;
      if (id === "osd-home-arrow") {
        el.innerHTML = `<span id="osd-home-arrow-glyph" class="osd-home-arrow-glyph">▲</span>H`;
      }
      if (id === "osd-signal") {
        el.classList.add("osd-signal-bars");
      }
      digital.append(el);
      this.els.set(id, el);
    }
    const attitude = document.createElement("div");
    attitude.id = "osd-attitude";
    attitude.className = "osd-el osd-attitude";
    attitude.dataset.testid = "osd-attitude";
    attitude.dataset.osdEl = "osd-attitude";
    attitude.innerHTML = `<div id="osd-horizon" class="osd-horizon"></div><div class="osd-center-mark" data-testid="crosshair"></div>`;
    digital.append(attitude);
    this.els.set("osd-attitude", attitude);
    const pitch = document.createElement("div");
    pitch.id = "osd-pitch";
    pitch.className = "osd-el osd-pitch";
    pitch.dataset.osdEl = "osd-pitch";
    digital.append(pitch);
    this.els.set("osd-pitch", pitch);
    const canvas = document.createElement("canvas");
    canvas.id = "osd-analog-canvas";
    canvas.className = "osd-analog-canvas";
    canvas.dataset.testid = "osd-analog-canvas";
    this.root.append(digital, canvas);
  }
}

function barGroup(label: string, bars: number, tone: "good" | "weak" | "critical"): HTMLElement {
  const group = document.createElement("span");
  group.className = "osd-signal-group";
  group.classList.toggle("osd-warn", tone === "weak");
  group.classList.toggle("osd-critical", tone === "critical");
  const tag = document.createElement("span");
  tag.className = "osd-signal-label";
  tag.textContent = label;
  group.append(tag);
  for (let i = 1; i <= 4; i++) {
    const bar = document.createElement("span");
    bar.className = "osd-signal-bar" + (i <= bars ? " is-on" : "");
    bar.style.height = `${34 + i * 16}%`;
    group.append(bar);
  }
  return group;
}

function lastVideoBars(fallback: number): number {
  return fallback;
}

function analogPrompt(text: string | null): string | null {
  if (!text) return null;
  if (text.includes("cancel RTH")) return text.includes("△") ? "PRESS TRI TO CANCEL RTH" : "PRESS G TO CANCEL RTH";
  return text.toUpperCase().replaceAll("△", "TRI").replaceAll("—", "-");
}

function analogTopInset(frame: HTMLElement): number {
  const bar = document.getElementById("flight-bar");
  if (!bar || bar.classList.contains("hidden")) return 0;
  const overlap = bar.getBoundingClientRect().bottom - frame.getBoundingClientRect().top;
  return Math.max(0, overlap);
}

export function osdModeLabel(mode: string): string {
  return djiModeLetter(mode);
}

export function defaultOsdSettings(): OsdSettings {
  return { visible: true, look: "dji", speedUnit: "kmh", flightTime: "remaining", trainingOverlays: false, capacityMah: 2000, usableFraction: 0.9, hoverCurrentA: 6.63 };
}
