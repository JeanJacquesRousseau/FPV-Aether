import { DEFAULT_INVERT } from "./mapping";
import { AXIS_NAMES, type AxisName, type InputSettings } from "./types";

export const SETTINGS_KEY = "aether-fpv-settings-v2";
export const SETTINGS_KEY_V1 = "aether-fpv-settings-v1";

const V1_DEFAULT_INVERT: Record<AxisName, boolean> = {
  throttle: true,
  yaw: false,
  pitch: true,
  roll: false,
};

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function defaultSettings(): InputSettings {
  const axes = {} as InputSettings["axes"];
  const calibration = {} as InputSettings["calibration"];
  for (const name of AXIS_NAMES) {
    axes[name] = { deadzone: 0.06, expo: 0, invert: DEFAULT_INVERT[name] };
    calibration[name] = { min: -1, center: 0, max: 1 };
  }
  return {
    throttleMode: "center-zero",
    incrementalRate: 0.8,
    axes,
    calibration,
    buttons: {
      arm: 0, // Cross
      reset: 1, // Circle
      camera: 2, // Square
      debug: 8, // Share. Triangle is RTH.
      rth: 3, // Triangle: press to cancel RTH, hold 1 s to start RTH
    },
    cameraUptiltDeg: null,
    cameraFovHorizontalDeg: null,
    googleMapsApiKey: "",
    cesiumIonToken: "",
    selectedAircraftId: "generic-5-freestyle",
    selectedLocationId: "test-field",
    osdVisible: true,
    osdLook: "dji",
    osdSpeedUnit: "kmh",
    osdFlightTime: "remaining",
    trainingOverlays: false,
    radioRegion: "CE",
    rthAltitudeM: 30,
    signalLostAction: "rth",
    gpsAvailable: true,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function loadSettings(store: KeyValueStore): InputSettings {
  const defaults = defaultSettings();
  const raw = store.getItem(SETTINGS_KEY);
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!isRecord(parsed)) return defaults;
      return mergeSettings(defaults, parsed);
    } catch {
      return defaults;
    }
  }

  const legacy = store.getItem(SETTINGS_KEY_V1);
  if (!legacy) return defaults;
  try {
    const parsed: unknown = JSON.parse(legacy);
    if (!isRecord(parsed)) return defaults;
    const migrated = migrateV1Settings(parsed);
    try {
      store.setItem(SETTINGS_KEY, JSON.stringify(migrated));
    } catch {
      // Keep v1 until a v2 write succeeds.
    }
    return migrated;
  } catch {
    return defaults;
  }
}

export function saveSettings(store: KeyValueStore, settings: InputSettings): void {
  store.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

function migrateV1Settings(parsed: Record<string, unknown>): InputSettings {
  const migrated = mergeSettings(defaultSettings(), parsed);
  if (isRecord(parsed.axes)) {
    for (const name of AXIS_NAMES) {
      const axis = parsed.axes[name];
      if (!isRecord(axis) || typeof axis.invert !== "boolean") continue;
      // v1 stored the applied invert. v2 user invert composes with profile hardware invert.
      migrated.axes[name].invert = axis.invert !== V1_DEFAULT_INVERT[name];
    }
  }
  if (typeof parsed.incrementalRate !== "number") migrated.incrementalRate = 0.8;
  return migrated;
}

function mergeSettings(defaults: InputSettings, parsed: Record<string, unknown>): InputSettings {
  const next = defaultSettings();
  if (
    parsed.throttleMode === "center-zero" ||
    parsed.throttleMode === "full-range" ||
    parsed.throttleMode === "center-hover" ||
    parsed.throttleMode === "incremental"
  ) {
    next.throttleMode = parsed.throttleMode;
  }
  if (typeof parsed.incrementalRate === "number" && Number.isFinite(parsed.incrementalRate) && parsed.incrementalRate > 0) {
    next.incrementalRate = parsed.incrementalRate;
  }
  if (typeof parsed.selectedAircraftId === "string") next.selectedAircraftId = parsed.selectedAircraftId;
  if (typeof parsed.selectedLocationId === "string") next.selectedLocationId = parsed.selectedLocationId;
  if (typeof parsed.googleMapsApiKey === "string") next.googleMapsApiKey = parsed.googleMapsApiKey;
  if (typeof parsed.cesiumIonToken === "string") next.cesiumIonToken = parsed.cesiumIonToken;
  if (typeof parsed.cameraUptiltDeg === "number") next.cameraUptiltDeg = parsed.cameraUptiltDeg;
  if (parsed.cameraUptiltDeg === null) next.cameraUptiltDeg = null;
  if (typeof parsed.cameraFovHorizontalDeg === "number") next.cameraFovHorizontalDeg = parsed.cameraFovHorizontalDeg;
  if (parsed.cameraFovHorizontalDeg === null) next.cameraFovHorizontalDeg = null;
  if (typeof parsed.osdVisible === "boolean") next.osdVisible = parsed.osdVisible;
  if (parsed.osdLook === "dji" || parsed.osdLook === "analog") next.osdLook = parsed.osdLook;
  if (parsed.osdSpeedUnit === "kmh" || parsed.osdSpeedUnit === "mps") next.osdSpeedUnit = parsed.osdSpeedUnit;
  if (parsed.osdFlightTime === "elapsed" || parsed.osdFlightTime === "remaining") next.osdFlightTime = parsed.osdFlightTime;
  if (typeof parsed.trainingOverlays === "boolean") next.trainingOverlays = parsed.trainingOverlays;
  if (parsed.radioRegion === "CE" || parsed.radioRegion === "FCC") next.radioRegion = parsed.radioRegion;
  if (typeof parsed.rthAltitudeM === "number" && Number.isFinite(parsed.rthAltitudeM)) {
    next.rthAltitudeM = Math.min(120, Math.max(20, parsed.rthAltitudeM));
  }
  if (parsed.signalLostAction === "rth" || parsed.signalLostAction === "hover" || parsed.signalLostAction === "land") {
    next.signalLostAction = parsed.signalLostAction;
  }
  if (typeof parsed.gpsAvailable === "boolean") next.gpsAvailable = parsed.gpsAvailable;

  if (isRecord(parsed.buttons)) {
    for (const key of ["arm", "reset", "camera", "debug", "rth"] as const) {
      const value = parsed.buttons[key];
      if (typeof value === "number" && Number.isFinite(value)) next.buttons[key] = value;
    }
    // Older profiles stored debug on Triangle. Triangle is now RTH.
    if (typeof parsed.buttons.rth !== "number" && next.buttons.debug === 3) {
      next.buttons.rth = 3;
      next.buttons.debug = 8;
    }
  }

  if (isRecord(parsed.axes)) {
    for (const name of AXIS_NAMES) {
      const axis = parsed.axes[name];
      if (!isRecord(axis)) continue;
      if (typeof axis.deadzone === "number") next.axes[name].deadzone = axis.deadzone;
      if (typeof axis.expo === "number") next.axes[name].expo = axis.expo;
      if (typeof axis.invert === "boolean") next.axes[name].invert = axis.invert;
    }
  }

  if (isRecord(parsed.calibration)) {
    for (const name of AXIS_NAMES) {
      const cal = parsed.calibration[name];
      if (!isRecord(cal)) continue;
      if (typeof cal.min === "number") next.calibration[name].min = cal.min;
      if (typeof cal.center === "number") next.calibration[name].center = cal.center;
      if (typeof cal.max === "number") next.calibration[name].max = cal.max;
    }
  }

  void defaults;
  return next;
}

export function axisLabel(name: AxisName): string {
  switch (name) {
    case "throttle":
      return "Throttle";
    case "yaw":
      return "Yaw";
    case "pitch":
      return "Pitch";
    case "roll":
      return "Roll";
  }
}
