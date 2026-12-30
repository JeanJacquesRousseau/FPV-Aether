export type AxisName = "throttle" | "yaw" | "pitch" | "roll";

export type ThrottleMode = "center-zero" | "full-range" | "center-hover" | "incremental";

export interface AxisCalibration {
  min: number;
  center: number;
  max: number;
}

export interface AxisSettings {
  deadzone: number;
  expo: number;
  invert: boolean;
}

export interface ButtonBindings {
  arm: number;
  reset: number;
  camera: number;
  debug: number;
  rth: number;
}

export type RadioRegionSetting = "CE" | "FCC";

export interface InputSettings {
  throttleMode: ThrottleMode;
  incrementalRate: number;
  axes: Record<AxisName, AxisSettings>;
  calibration: Record<AxisName, AxisCalibration>;
  buttons: ButtonBindings;
  cameraUptiltDeg: number | null;
  cameraFovHorizontalDeg: number | null;
  googleMapsApiKey: string;
  cesiumIonToken: string;
  selectedAircraftId: string;
  selectedLocationId: string;
  osdVisible: boolean;
  osdLook: "dji" | "analog";
  osdSpeedUnit: "kmh" | "mps";
  osdFlightTime: "elapsed" | "remaining";
  trainingOverlays: boolean;
  radioRegion: RadioRegionSetting;
  rthAltitudeM: number;
  signalLostAction: "rth" | "hover" | "land";
  gpsAvailable: boolean;
}

export interface RawGamepadSnapshot {
  connected: boolean;
  id: string;
  mapping: string;
  axes: number[];
  buttons: boolean[];
  timestamp: number;
  index: number;
}

export interface ProcessedInput {
  throttle: number;
  yaw: number;
  pitch: number;
  roll: number;
  armed: boolean;
  raw: RawGamepadSnapshot;
  /** Axis values after calibration, invert, deadzone, and expo. Throttle axis stays -1..1 here. */
  processedAxes: Record<AxisName, number>;
  keyboardActive: boolean;
  source: "gamepad" | "keyboard" | "none";
}

export const AXIS_NAMES: AxisName[] = ["throttle", "yaw", "pitch", "roll"];
