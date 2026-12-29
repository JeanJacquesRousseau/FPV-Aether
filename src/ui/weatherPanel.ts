import { QUICK_PRESET_IDS, configForPreset, findPreset, presetDate, presetHour } from "../environment/presetsUi";
import type { EnvironmentLocation, QualityTier, WeatherPresetId } from "../environment/types";
import { requireElement } from "./dom";

export interface WeatherPanelState {
  presetId: string;
  quality: QualityTier;
  lensEffects: boolean;
  seed: number;
  localDate: string;
  localHour: number;
}

export interface WeatherPanelHandlers {
  onPreview: (presetId: string) => void;
  onApply: (state: WeatherPanelState, restart: boolean) => void;
  onCancel: () => void;
  onResetDefault: () => void;
  onQuality: (quality: QualityTier) => void;
}

const LABELS: Record<string, { en: string; fr: string; es: string }> = {
  calm: { en: "Calm", fr: "Calme", es: "Calma" },
  sunny: { en: "Sunny", fr: "Ensoleillé", es: "Soleado" },
  cloudy: { en: "Cloudy", fr: "Nuageux", es: "Nublado" },
  windy: { en: "Windy", fr: "Venteux", es: "Ventoso" },
  rain: { en: "Rain", fr: "Pluie", es: "Lluvia" },
  snow: { en: "Snow", fr: "Neige", es: "Nieve" },
};

export class WeatherPanel {
  private readonly root = requireElement("weather-panel");
  private state: WeatherPanelState;
  private focus = 0;
  private open = false;
  private lang: "en" | "fr" | "es" = "en";

  constructor(
    initial: WeatherPanelState,
    private readonly handlers: WeatherPanelHandlers,
  ) {
    this.state = { ...initial };
    this.build();
  }

  isOpen(): boolean {
    return this.open;
  }

  show(state?: Partial<WeatherPanelState>): void {
    if (state) this.state = { ...this.state, ...state };
    this.open = true;
    this.root.classList.remove("hidden");
    this.sync();
    this.handlers.onPreview(this.state.presetId);
  }

  hide(): void {
    this.open = false;
    this.root.classList.add("hidden");
  }

  getState(): WeatherPanelState {
    return { ...this.state };
  }

  move(dx: number, dy: number): void {
    if (!this.open) return;
    const cards = QUICK_PRESET_IDS.length;
    if (dx !== 0) this.focus = (this.focus + dx + cards + 3) % (cards + 3);
    if (dy !== 0) this.focus = (this.focus + dy * 3 + cards + 3) % (cards + 3);
    this.sync();
  }

  select(): void {
    if (!this.open) return;
    if (this.focus < QUICK_PRESET_IDS.length) {
      this.state.presetId = QUICK_PRESET_IDS[this.focus]!;
      this.handlers.onPreview(this.state.presetId);
      this.sync();
      return;
    }
    if (this.focus === QUICK_PRESET_IDS.length) this.apply(false);
    else if (this.focus === QUICK_PRESET_IDS.length + 1) this.handlers.onCancel();
    else this.handlers.onResetDefault();
  }

  apply(restart: boolean): void {
    this.handlers.onApply(this.getState(), restart);
  }

  cancel(): void {
    this.handlers.onCancel();
  }

  resetDefaults(): void {
    this.handlers.onResetDefault();
  }

  cycleQuality(): void {
    const order: QualityTier[] = ["low", "medium", "high"];
    const next = order[(order.indexOf(this.state.quality) + 1) % order.length]!;
    this.state.quality = next;
    this.handlers.onQuality(next);
    this.sync();
  }

  summary(location: EnvironmentLocation): string {
    const config = configForPreset(this.state.presetId, location, this.state.localHour);
    const wind = config.wind.speed10Mps;
    return `${LABELS[this.state.presetId]?.[this.lang] ?? this.state.presetId} · ${config.atmosphere.temperatureC.toFixed(0)} °C · wind ${wind.toFixed(1)} m/s · vis ${(config.visual.visibilityM / 1000).toFixed(1)} km`;
  }

  setDefaults(presetId: string): void {
    this.state.presetId = presetId;
    this.state.localDate = presetDate(presetId);
    this.state.localHour = presetHour(presetId);
    this.sync();
  }

  private applyPreset(id: WeatherPresetId | string): void {
    this.state.presetId = id;
    this.state.localDate = presetDate(id);
    this.state.localHour = presetHour(id);
    this.handlers.onPreview(id);
    this.sync();
  }

  private build(): void {
    this.root.replaceChildren();
    const title = document.createElement("h2");
    title.textContent = "Weather";
    this.root.append(title);
    const cards = document.createElement("div");
    cards.className = "weather-cards";
    cards.id = "weather-cards";
    for (const id of QUICK_PRESET_IDS) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.preset = id;
      button.dataset.testid = `weather-preset-${id}`;
      button.textContent = LABELS[id]?.en ?? id;
      button.addEventListener("click", () => this.applyPreset(id));
      cards.append(button);
    }
    this.root.append(cards);
    const summary = document.createElement("p");
    summary.id = "weather-summary";
    summary.dataset.testid = "weather-summary";
    summary.className = "hint";
    this.root.append(summary);
    const quality = document.createElement("label");
    quality.textContent = "Quality";
    const select = document.createElement("select");
    select.id = "weather-quality";
    select.dataset.testid = "weather-quality";
    for (const tier of ["low", "medium", "high"] as QualityTier[]) {
      const option = document.createElement("option");
      option.value = tier;
      option.textContent = tier;
      select.append(option);
    }
    select.addEventListener("change", () => {
      this.state.quality = select.value as QualityTier;
      this.handlers.onQuality(this.state.quality);
    });
    quality.append(select);
    this.root.append(quality);
    const row = document.createElement("div");
    row.className = "row";
    const apply = document.createElement("button");
    apply.type = "button";
    apply.id = "weather-apply";
    apply.dataset.testid = "weather-apply";
    apply.textContent = "Apply";
    apply.addEventListener("click", () => this.apply(false));
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.id = "weather-cancel";
    cancel.dataset.testid = "weather-cancel";
    cancel.textContent = "Cancel";
    cancel.addEventListener("click", () => this.handlers.onCancel());
    const reset = document.createElement("button");
    reset.type = "button";
    reset.dataset.testid = "weather-reset";
    reset.textContent = "Restore defaults";
    reset.addEventListener("click", () => this.handlers.onResetDefault());
    row.append(apply, cancel, reset);
    this.root.append(row);
    const hint = document.createElement("p");
    hint.className = "hint";
    hint.textContent = "P or Options opens weather. Cross/Enter apply focus, Circle/Esc cancel, Triangle restore defaults.";
    this.root.append(hint);
    void findPreset;
  }

  private sync(): void {
    const buttons = [...this.root.querySelectorAll<HTMLButtonElement>("[data-preset]")];
    buttons.forEach((button, index) => {
      button.classList.toggle("selected", button.dataset.preset === this.state.presetId);
      button.classList.toggle("focused", index === this.focus);
      button.dataset.focused = index === this.focus ? "true" : "false";
    });
    const quality = this.root.querySelector<HTMLSelectElement>("#weather-quality");
    if (quality) quality.value = this.state.quality;
    const summary = this.root.querySelector("#weather-summary");
    if (summary) {
      const preset = findPreset(this.state.presetId);
      summary.textContent = `${LABELS[this.state.presetId]?.en ?? preset.name} selected`;
    }
    const actions = [
      this.root.querySelector("#weather-apply"),
      this.root.querySelector("#weather-cancel"),
      this.root.querySelector("[data-testid=weather-reset]"),
    ];
    actions.forEach((node, index) => {
      node?.classList.toggle("focused", this.focus === QUICK_PRESET_IDS.length + index);
    });
  }
}
