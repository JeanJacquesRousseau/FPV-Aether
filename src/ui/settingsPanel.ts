import { clearAllPadBindings, clearPadBindings } from "../input/bindings";
import { axisLabel, defaultSettings, saveSettings, type KeyValueStore } from "../input/settings";
import type { AxisName, InputSettings, ThrottleMode } from "../input/types";
import { AXIS_NAMES } from "../input/types";
import type { CalibrationSession } from "../input/calibration";
import type { RawGamepadSnapshot } from "../input/types";
import { requireElement } from "./dom";

export class SettingsPanel {
  private readonly panel = requireElement("settings-panel");
  private readonly axisHost = requireElement("axis-settings");
  private settings: InputSettings;

  constructor(
    settings: InputSettings,
    private readonly store: KeyValueStore,
    private readonly onChange: (settings: InputSettings) => void,
    private readonly calibration: CalibrationSession,
    private readonly readPad: () => RawGamepadSnapshot,
    private readonly onKeysSaved: () => void,
    private readonly onBindAxes: () => void = () => undefined,
    private readonly getBindings: () => import("../input/bindings").GamepadBindings = () => this.calibration.bindings,
  ) {
    this.settings = settings;
    this.buildAxisRows();
    this.bind();
    this.syncFromSettings();
  }

  setSettings(settings: InputSettings): void {
    this.settings = settings;
    this.syncFromSettings();
  }

  toggle(): void {
    const opening = this.panel.classList.contains("hidden");
    this.panel.classList.toggle("hidden");
    if (opening) this.pinToViewport();
  }

  show(): void {
    this.panel.classList.remove("hidden");
    this.pinToViewport();
  }

  private pinToViewport(): void {
    window.scrollTo(0, 0);
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
    const menu = document.getElementById("menu");
    if (menu) menu.scrollTop = 0;
    this.panel.style.top = "0px";
    this.panel.style.height = `${window.innerHeight}px`;
    this.panel.style.maxHeight = `${window.innerHeight}px`;
  }

  hide(): void {
    this.panel.classList.add("hidden");
  }

  isOpen(): boolean {
    return !this.panel.classList.contains("hidden");
  }

  refreshCalibrationStatus(): void {
    requireElement("cal-status").textContent = this.calibration.statusText();
  }

  private buildAxisRows(): void {
    this.axisHost.replaceChildren();
    for (const name of AXIS_NAMES) {
      const row = document.createElement("div");
      row.className = "axis-row";
      row.innerHTML = `
        <span>${axisLabel(name)}</span>
        <label>Deadzone <input data-axis="${name}" data-field="deadzone" type="number" min="0" max="0.4" step="0.01" /></label>
        <label>Expo <input data-axis="${name}" data-field="expo" type="number" min="0" max="1" step="0.05" /></label>
        <label><input data-axis="${name}" data-field="invert" type="checkbox" /> Invert</label>
      `;
      this.axisHost.append(row);
    }
  }

  private bind(): void {
    requireElement<HTMLSelectElement>("throttle-mode").addEventListener("change", (event) => {
      const value = (event.target as HTMLSelectElement).value as ThrottleMode;
      this.settings.throttleMode = value;
      this.persist();
    });
    requireElement<HTMLInputElement>("incremental-rate").addEventListener("change", (event) => {
      const value = Number((event.target as HTMLInputElement).value);
      if (Number.isFinite(value) && value > 0) this.settings.incrementalRate = value;
      this.persist();
    });
    requireElement("restore-defaults").addEventListener("click", () => {
      const next = defaultSettings();
      next.selectedAircraftId = this.settings.selectedAircraftId;
      next.selectedLocationId = this.settings.selectedLocationId;
      next.googleMapsApiKey = this.settings.googleMapsApiKey;
      next.cesiumIonToken = this.settings.cesiumIonToken;
      this.settings = next;
      clearAllPadBindings(this.store);
      this.persist();
      this.syncFromSettings();
    });
    requireElement("restore-pad-defaults").addEventListener("click", () => {
      const pad = this.readPad();
      if (pad.id) clearPadBindings(this.store, pad.id);
      this.persist();
    });

    this.axisHost.addEventListener("input", (event) => {
      const target = event.target;
      if (!(target instanceof HTMLInputElement)) return;
      const axis = target.dataset.axis as AxisName | undefined;
      const field = target.dataset.field;
      if (!axis || !field) return;
      if (field === "invert") this.settings.axes[axis].invert = target.checked;
      if (field === "deadzone") this.settings.axes[axis].deadzone = Number(target.value);
      if (field === "expo") this.settings.axes[axis].expo = Number(target.value);
      this.persist();
    });

    for (const [id, key] of [
      ["btn-arm", "arm"],
      ["btn-reset", "reset"],
      ["btn-camera", "camera"],
      ["btn-debug", "debug"],
      ["btn-rth", "rth"],
    ] as const) {
      requireElement<HTMLInputElement>(id).addEventListener("change", (event) => {
        this.settings.buttons[key] = Number((event.target as HTMLInputElement).value);
        this.persist();
      });
    }

    requireElement("cal-start").addEventListener("click", () => {
      this.calibration.start();
      this.refreshCalibrationStatus();
    });
    requireElement("cal-bind").addEventListener("click", () => {
      this.onBindAxes();
      this.refreshCalibrationStatus();
    });
    requireElement("cal-center").addEventListener("click", () => {
      this.calibration.captureCenter(this.readPad(), this.getBindings());
      this.refreshCalibrationStatus();
    });
    requireElement("cal-range").addEventListener("click", () => {
      this.calibration.observeRange(this.readPad(), this.getBindings());
      this.refreshCalibrationStatus();
    });
    requireElement("cal-save").addEventListener("click", () => {
      const captured = this.calibration.finish();
      if (captured) {
        this.settings.calibration = captured;
        this.persist();
      }
      this.refreshCalibrationStatus();
    });

    requireElement<HTMLInputElement>("cam-uptilt").addEventListener("change", (event) => {
      this.settings.cameraUptiltDeg = Number((event.target as HTMLInputElement).value);
      this.persist();
    });
    requireElement<HTMLInputElement>("cam-fov").addEventListener("change", (event) => {
      this.settings.cameraFovHorizontalDeg = Number((event.target as HTMLInputElement).value);
      this.persist();
    });
    requireElement("cam-reset-defaults").addEventListener("click", () => {
      this.settings.cameraUptiltDeg = null;
      this.settings.cameraFovHorizontalDeg = null;
      this.persist();
      this.syncFromSettings();
    });

    requireElement("save-keys").addEventListener("click", () => {
      this.settings.googleMapsApiKey = requireElement<HTMLInputElement>("google-key").value.trim();
      this.settings.cesiumIonToken = requireElement<HTMLInputElement>("cesium-token").value.trim();
      this.persist();
      this.onKeysSaved();
    });

    requireElement("settings-close").addEventListener("click", () => this.hide());

    requireElement<HTMLInputElement>("osd-visible").addEventListener("change", (event) => {
      this.settings.osdVisible = (event.target as HTMLInputElement).checked;
      this.persist();
    });
    requireElement<HTMLSelectElement>("osd-look").addEventListener("change", (event) => {
      const value = (event.target as HTMLSelectElement).value;
      if (value === "dji" || value === "analog") this.settings.osdLook = value;
      this.persist();
    });
    requireElement<HTMLSelectElement>("osd-speed-unit").addEventListener("change", (event) => {
      const value = (event.target as HTMLSelectElement).value;
      if (value === "kmh" || value === "mps") this.settings.osdSpeedUnit = value;
      this.persist();
    });
    requireElement<HTMLSelectElement>("osd-flight-time").addEventListener("change", (event) => {
      const value = (event.target as HTMLSelectElement).value;
      if (value === "elapsed" || value === "remaining") this.settings.osdFlightTime = value;
      this.persist();
    });
    requireElement<HTMLInputElement>("training-overlays").addEventListener("change", (event) => {
      this.settings.trainingOverlays = (event.target as HTMLInputElement).checked;
      this.persist();
    });
    requireElement<HTMLSelectElement>("radio-region").addEventListener("change", (event) => {
      const value = (event.target as HTMLSelectElement).value;
      if (value === "CE" || value === "FCC") this.settings.radioRegion = value;
      this.persist();
    });
    requireElement<HTMLSelectElement>("signal-lost-action").addEventListener("change", (event) => {
      const value = (event.target as HTMLSelectElement).value;
      if (value === "rth" || value === "hover" || value === "land") this.settings.signalLostAction = value;
      this.persist();
    });
    requireElement<HTMLInputElement>("rth-altitude").addEventListener("change", (event) => {
      const value = Number((event.target as HTMLInputElement).value);
      if (Number.isFinite(value)) this.settings.rthAltitudeM = Math.min(120, Math.max(20, value));
      this.persist();
    });
  }

  private syncFromSettings(): void {
    requireElement<HTMLSelectElement>("throttle-mode").value = this.settings.throttleMode;
    requireElement<HTMLInputElement>("incremental-rate").value = String(this.settings.incrementalRate);
    for (const name of AXIS_NAMES) {
      const deadzone = this.axisHost.querySelector<HTMLInputElement>(`input[data-axis="${name}"][data-field="deadzone"]`);
      const expo = this.axisHost.querySelector<HTMLInputElement>(`input[data-axis="${name}"][data-field="expo"]`);
      const invert = this.axisHost.querySelector<HTMLInputElement>(`input[data-axis="${name}"][data-field="invert"]`);
      if (deadzone) deadzone.value = String(this.settings.axes[name].deadzone);
      if (expo) expo.value = String(this.settings.axes[name].expo);
      if (invert) invert.checked = this.settings.axes[name].invert;
    }
    requireElement<HTMLInputElement>("btn-arm").value = String(this.settings.buttons.arm);
    requireElement<HTMLInputElement>("btn-reset").value = String(this.settings.buttons.reset);
    requireElement<HTMLInputElement>("btn-camera").value = String(this.settings.buttons.camera);
    requireElement<HTMLInputElement>("btn-debug").value = String(this.settings.buttons.debug);
    requireElement<HTMLInputElement>("btn-rth").value = String(this.settings.buttons.rth);
    if (this.settings.cameraUptiltDeg !== null) {
      requireElement<HTMLInputElement>("cam-uptilt").value = String(this.settings.cameraUptiltDeg);
    }
    requireElement<HTMLInputElement>("cam-fov").value =
      this.settings.cameraFovHorizontalDeg === null ? "" : String(this.settings.cameraFovHorizontalDeg);
    requireElement<HTMLInputElement>("google-key").value = this.settings.googleMapsApiKey;
    requireElement<HTMLInputElement>("cesium-token").value = this.settings.cesiumIonToken;
    requireElement<HTMLInputElement>("osd-visible").checked = this.settings.osdVisible;
    requireElement<HTMLSelectElement>("osd-look").value = this.settings.osdLook;
    requireElement<HTMLSelectElement>("osd-speed-unit").value = this.settings.osdSpeedUnit;
    requireElement<HTMLSelectElement>("osd-flight-time").value = this.settings.osdFlightTime;
    requireElement<HTMLInputElement>("training-overlays").checked = this.settings.trainingOverlays;
    requireElement<HTMLSelectElement>("radio-region").value = this.settings.radioRegion;
    requireElement<HTMLSelectElement>("signal-lost-action").value = this.settings.signalLostAction;
    requireElement<HTMLInputElement>("rth-altitude").value = String(this.settings.rthAltitudeM);
  }

  private persist(): void {
    saveSettings(this.store, this.settings);
    this.onChange(this.settings);
  }
}
