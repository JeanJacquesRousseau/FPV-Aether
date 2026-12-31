import { daylightWindow } from "../environment/daylightWindow";
import { formatLocalHour, snapQuarterHour } from "../environment/sessionClock";
import { ds4ControlRows, keyboardControlRows } from "../input/controlGuide";
import type { PreloadSnapshot } from "../preload/session";
import { requireElement } from "./dom";

export type MenuScreen = "root" | "options" | "controls" | "progress" | "setup" | "notes" | "about";

export class GameMenu {
  private screen: MenuScreen = "root";
  private focusIndex = 0;
  private readonly root = requireElement("menu");

  constructor(private readonly dev: boolean) {
    this.ensureChrome();
    const weather = document.querySelector("[data-testid='weather-locked']");
    if (weather && this.dev) weather.textContent = "Weather: open in the weather panel";
    document.addEventListener("keydown", (event) => this.handleKey(event));
    this.show("root");
  }

  /** Keyboard path that does not wait for the next animation frame. */
  handleKey(event: KeyboardEvent): boolean {
    if (this.root.classList.contains("hidden")) return false;
    const target = event.target;
    const editing = target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement;
    if (event.key === "Escape") {
      if (this.screen === "root") return false;
      event.preventDefault();
      this.back();
      return true;
    }
    if (editing && event.key !== "Enter") return false;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      event.preventDefault();
      this.move(event.key === "ArrowRight" ? 1 : 0, event.key === "ArrowDown" ? 1 : 0);
      return true;
    }
    if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      event.preventDefault();
      this.move(event.key === "ArrowLeft" ? -1 : 0, event.key === "ArrowUp" ? -1 : 0);
      return true;
    }
    if (event.key === "Enter" && !editing) {
      event.preventDefault();
      this.activate();
      return true;
    }
    return false;
  }

  show(screen: MenuScreen): void {
    this.screen = screen;
    this.focusIndex = 0;
    this.root.scrollTop = 0;
    const card = this.root.querySelector(".menu-card");
    if (card instanceof HTMLElement) card.scrollTop = 0;
    for (const id of ["menu-root", "menu-options", "menu-controls", "menu-progress", "menu-setup", "menu-notes", "menu-about"]) {
      document.getElementById(id)?.classList.toggle("hidden", id !== `menu-${screen}`);
    }
    if (screen === "setup") this.paintSetup();
    this.paintFocus();
  }

  current(): MenuScreen {
    return this.screen;
  }

  paintDaylight(date: string, hour: number, held: "dawn" | "dusk" | null): void {
    const window = daylightWindow(date);
    const label = formatLocalHour(hour);
    const dawnStep = Math.ceil(window.dawnHour * 4) / 4;
    const duskStep = Math.floor(window.duskHour * 4) / 4;
    this.setClockDisplay(
      label,
      Math.min(duskStep, Math.max(dawnStep, snapQuarterHour(hour))),
      dawnStep,
      duskStep,
      formatLocalHour(window.dawnHour),
      formatLocalHour(window.duskHour),
      held ? `Night isn't available yet, showing ${held} (${label})` : null,
    );
  }

  setClockDisplay(label: string, sliderValue: number, dawnHour: number, duskHour: number, dawnLabel: string, duskLabel: string, note: string | null): void {
    const slider = document.getElementById("menu-time");
    const timeLabel = document.getElementById("menu-time-label");
    if (slider instanceof HTMLInputElement) {
      slider.min = String(dawnHour);
      slider.max = String(duskHour);
      slider.value = String(sliderValue);
    }
    if (timeLabel) timeLabel.textContent = label;
    const dawn = document.getElementById("menu-time-dawn");
    const dusk = document.getElementById("menu-time-dusk");
    if (dawn) dawn.textContent = dawnLabel;
    if (dusk) dusk.textContent = duskLabel;
    const noteEl = document.getElementById("menu-daylight-note");
    if (noteEl) {
      noteEl.textContent = note ?? "";
      noteEl.classList.toggle("hidden", !note);
    }
  }

  setProgress(snapshot: PreloadSnapshot, devStages: boolean): void {
    const bar = document.getElementById("preload-bar");
    const label = document.getElementById("preload-label");
    const stages = document.getElementById("preload-stages");
    if (bar) bar.style.width = `${Math.max(0, Math.min(100, snapshot.percent))}%`;
    if (label) label.textContent = snapshot.done ? "Ready" : snapshot.label;
    if (stages) {
      stages.textContent = devStages ? `${snapshot.stage} · ${snapshot.percent.toFixed(0)}%` : "";
      stages.classList.toggle("hidden", !devStages);
    }
    this.root.dataset.preload = snapshot.done ? "done" : snapshot.stage;
    this.root.dataset.preloadPercent = String(Math.round(snapshot.percent));
  }

  move(dx: number, dy: number): void {
    const items = this.focusables();
    if (items.length === 0) return;
    const delta = dy !== 0 ? dy : dx;
    this.focusIndex = (this.focusIndex + delta + items.length) % items.length;
    this.paintFocus();
  }

  activate(): void {
    const items = this.focusables();
    items[this.focusIndex]?.click();
  }

  back(): void {
    if (this.screen === "root") return;
    this.show("root");
  }

  private focusables(): HTMLElement[] {
    const host = document.getElementById(`menu-${this.screen}`) ?? this.root;
    return [...host.querySelectorAll<HTMLElement>("button, select, input")].filter(
      (el) => !el.classList.contains("hidden") && !el.closest(".hidden") && !el.hasAttribute("disabled"),
    );
  }

  private paintFocus(): void {
    this.root.querySelectorAll(".menu-focus").forEach((el) => el.classList.remove("menu-focus"));
    const items = this.focusables();
    for (const item of items) item.tabIndex = -1;
    const current = items[this.focusIndex];
    if (!current) return;
    current.tabIndex = 0;
    current.classList.add("menu-focus");
    current.focus();
  }

  private paintSetup(): void {
    const rows: Array<[string, string]> = [
      ["setup-aircraft", "aircraft-selector"],
      ["setup-location", "location-selector"],
    ];
    for (const [rowId, selectId] of rows) {
      const row = document.getElementById(rowId);
      const select = document.getElementById(selectId);
      if (!row || !(select instanceof HTMLSelectElement)) continue;
      const label = select.selectedOptions[0]?.textContent ?? select.value;
      row.textContent = label;
      row.classList.toggle("hidden", this.dev);
      select.classList.toggle("hidden", !this.dev);
      select.disabled = !this.dev;
    }
  }

  private ensureChrome(): void {
    if (document.getElementById("menu-root")) return;
    const card = this.root.querySelector(".menu-card");
    if (!card) return;

    const take = (selector: string): HTMLElement | null => card.querySelector(selector);

    const rootScreen = document.createElement("div");
    rootScreen.id = "menu-root";
    rootScreen.innerHTML = `
      <h1>Aether FPV</h1>
      <p class="lede">Fly the Malecón. DualShock 4 or keyboard.</p>
      <p id="menu-selection" class="menu-selection" data-testid="menu-selection">DJI FPV · Puerto Plata Malecón · Calm &amp; sunny</p>
      <div class="menu-actions">
        <button type="button" id="fly-button" data-testid="fly-button">Start</button>
        <button type="button" id="menu-options-button" data-testid="menu-options">Options</button>
        <button type="button" id="menu-controls-button" data-testid="menu-controls">Controls</button>
      </div>
      <div class="menu-corner">
        <button type="button" id="menu-notes-button" class="menu-quiet" data-testid="aircraft-notes">ⓘ Aircraft notes</button>
        <button type="button" id="menu-about-button" class="menu-quiet" data-testid="menu-about">About</button>
      </div>
      <footer id="menu-footer" class="menu-footer" data-testid="menu-footer"></footer>
      <div class="preload-meter hidden" data-testid="preload-meter">
        <div id="preload-bar" class="preload-bar"></div>
      </div>
      <p id="preload-label" class="hidden" data-testid="preload-label">Loading… 0%</p>
      <p id="preload-stages" class="hint hidden" data-testid="preload-stages"></p>
    `;

    const summary = take("#release-summary");
    const selection = rootScreen.querySelector("#menu-selection");
    if (summary && selection) selection.textContent = summary.textContent;

    const options = document.createElement("div");
    options.id = "menu-options";
    options.className = "hidden";
    options.innerHTML = `
      <h2>Options</h2>
      <label>Time of day
        <input id="menu-time" data-testid="menu-time" type="range" min="6" max="18" step="0.25" />
      </label>
      <p class="menu-time-ends"><span id="menu-time-dawn" data-testid="menu-time-dawn">Dawn</span><span id="menu-time-dusk" data-testid="menu-time-dusk">Dusk</span></p>
      <p id="menu-time-label" data-testid="menu-time-label">12:00</p>
      <p id="menu-daylight-note" class="hint hidden" data-testid="menu-daylight-note"></p>
      <button type="button" id="menu-time-clock" data-testid="menu-time-clock">Use my clock</button>
      <label>Camera tilt (deg)
        <input id="menu-cam-tilt" data-testid="menu-cam-tilt" type="number" min="-90" max="60" step="1" />
      </label>
      <label>HUD style
        <select id="menu-osd-look" data-testid="menu-osd-look">
          <option value="dji">DJI</option>
          <option value="analog">Analog</option>
        </select>
      </label>
      <label>Graphics quality
        <select id="graphics-quality" data-testid="graphics-quality">
          <option value="low">Low · pixel ratio 1, shadows off</option>
          <option value="medium">Medium · pixel ratio 1, shadows 1024</option>
          <option value="high">High · pixel ratio 1, shadows 2048</option>
        </select>
      </label>
      <p class="hint" data-testid="weather-locked">Weather: Calm &amp; sunny</p>
      <p class="hint" data-testid="google-off">Photorealistic 3D stays off until it is turned on in flight.</p>
      <div id="menu-options-dev" class="${this.dev ? "" : "hidden"}"></div>
      <div id="link-settings-slot" data-testid="link-settings-slot">
        <p class="hint">Link and failsafe settings arrive with the link-quality update. Region, signal-lost action, and RTH altitude will sit here.</p>
      </div>
      <button type="button" id="menu-options-back">Back</button>
    `;

    const controls = document.createElement("div");
    controls.id = "menu-controls";
    controls.className = "hidden";
    controls.append(this.controlsBody());

    const progress = document.createElement("div");
    progress.id = "menu-progress";
    progress.className = "hidden";
    progress.innerHTML = `
      <h2>Loading</h2>
      <div class="preload-meter"><div id="preload-bar-start" class="preload-bar"></div></div>
      <p id="preload-label-start" data-testid="preload-start-label">Loading… 0%</p>
      <button type="button" id="menu-progress-cancel" data-testid="preload-cancel">Cancel</button>
    `;

    const setup = document.createElement("div");
    setup.id = "menu-setup";
    setup.className = "hidden";
    setup.dataset.testid = "flight-setup";
    setup.innerHTML = `
      <h2>Flight setup</h2>
      <p class="hint">Confirm the aircraft and location, then fly.</p>
      <p class="setup-row"><span>Aircraft</span> <strong id="setup-aircraft" data-testid="setup-aircraft"></strong></p>
      <p class="setup-row"><span>Location</span> <strong id="setup-location" data-testid="setup-location"></strong></p>
      <div id="menu-setup-fields"></div>
      <button type="button" id="menu-setup-fly" data-testid="setup-fly">Fly</button>
      <button type="button" id="menu-setup-back">Back</button>
    `;

    const notes = document.createElement("div");
    notes.id = "menu-notes";
    notes.className = "hidden";
    notes.dataset.testid = "aircraft-notes-panel";
    notes.innerHTML = `<h2>Aircraft notes</h2><div id="menu-notes-body"></div><button type="button" id="menu-notes-close" data-testid="aircraft-notes-close">Close</button>`;

    const about = document.createElement("div");
    about.id = "menu-about";
    about.className = "hidden";
    about.dataset.testid = "menu-about-panel";
    about.innerHTML = `<h2>About</h2><div id="menu-about-body"></div><button type="button" id="menu-about-close">Close</button>`;

    const legacy = document.createElement("div");
    legacy.id = "menu-legacy";
    legacy.className = "menu-legacy hidden";
    while (card.firstChild) legacy.append(card.firstChild);

    const setupFields = setup.querySelector("#menu-setup-fields");
    for (const id of ["aircraft-selector", "location-selector", "lens-selector"]) {
      const field = legacy.querySelector(`#${id}`)?.closest("label");
      if (field && setupFields) setupFields.append(field);
    }
    const note = legacy.querySelector("#menu-aircraft-note");
    if (note) notes.querySelector("#menu-notes-body")?.append(note);
    const footer = rootScreen.querySelector("#menu-footer");
    const aboutBody = about.querySelector("#menu-about-body");
    for (const selector of ["#wip-preview-menu", ".hint"]) {
      const node = [...legacy.querySelectorAll(selector)].find((el) => el.textContent?.includes("not affiliated"));
      if (selector === "#wip-preview-menu") {
        const wip = legacy.querySelector("#wip-preview-menu");
        if (wip && aboutBody) aboutBody.append(wip);
        if (footer && wip) footer.textContent = `${wip.textContent}. Aether FPV is not affiliated with or endorsed by DJI or the other manufacturers named here.`;
      } else if (node && aboutBody) aboutBody.append(node);
    }
    legacy.querySelector("#slice-time-row")?.classList.add("hidden");
    legacy.querySelector("#flight-mode-selector")?.closest("label")?.classList.add("hidden");
    legacy.querySelector("#spawn-selector")?.closest("label")?.classList.add("hidden");

    card.append(rootScreen, options, controls, progress, setup, notes, about, legacy);
    const legacyFly = card.querySelectorAll("#fly-button");
    if (legacyFly.length > 1) legacyFly[1]?.remove();

    document.getElementById("menu-options-button")?.addEventListener("click", () => this.show("options"));
    document.getElementById("menu-controls-button")?.addEventListener("click", () => this.show("controls"));
    document.getElementById("menu-options-back")?.addEventListener("click", () => this.show("root"));
    document.getElementById("menu-progress-cancel")?.addEventListener("click", () => this.show("root"));
    document.getElementById("menu-notes-button")?.addEventListener("click", () => this.show("notes"));
    document.getElementById("menu-notes-close")?.addEventListener("click", () => this.show("root"));
    document.getElementById("menu-about-button")?.addEventListener("click", () => this.show("about"));
    document.getElementById("menu-about-close")?.addEventListener("click", () => this.show("root"));
    document.getElementById("menu-setup-back")?.addEventListener("click", () => this.show("root"));
  }

  private controlsBody(): HTMLElement {
    const wrap = document.createElement("div");
    wrap.innerHTML = `<h2>Controls</h2>${ds4Diagram()}<h3>DualShock 4 · mode 2</h3>${table(ds4ControlRows(this.dev))}<h3>Keyboard</h3>${table(keyboardControlRows(this.dev))}<button type="button" id="menu-controls-back">Back</button>`;
    wrap.querySelector("#menu-controls-back")?.addEventListener("click", () => this.show("root"));
    return wrap;
  }
}

function table(rows: Array<{ action: string; binding: string }>): string {
  return `<table class="control-table">${rows.map((row) => `<tr><td>${row.action}</td><td>${row.binding}</td></tr>`).join("")}</table>`;
}

function ds4Diagram(): string {
  return `<svg class="ds4-diagram" data-testid="ds4-diagram" viewBox="0 0 420 220" role="img" aria-label="DualShock 4 mode 2 diagram">
    <rect x="40" y="50" width="340" height="130" rx="48" fill="none" stroke="#d8ffe4" stroke-width="2"/>
    <circle cx="130" cy="120" r="22" fill="none" stroke="#d8ffe4"/>
    <circle cx="250" cy="145" r="22" fill="none" stroke="#d8ffe4"/>
    <text x="130" y="168" text-anchor="middle" fill="#f2f2f2" font-size="11">Yaw / Throttle</text>
    <text x="250" y="188" text-anchor="middle" fill="#f2f2f2" font-size="11">Roll / Pitch</text>
    <text x="318" y="108" fill="#f2f2f2" font-size="12">✕ Arm</text>
    <text x="318" y="128" fill="#f2f2f2" font-size="12">○ Reset</text>
    <text x="70" y="42" fill="#f2f2f2" font-size="12">L1 Mode</text>
    <text x="300" y="42" fill="#f2f2f2" font-size="12">Options Menu</text>
  </svg>`;
}
