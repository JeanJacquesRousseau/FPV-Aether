import * as THREE from "three";
import type { AircraftCatalog, AircraftDefinition } from "./data/aircraftCatalog";
import {
  FALLBACK_AIRCRAFT_ID,
  findAircraft as findCatalogAircraft,
  loadAircraftCatalog,
  resolveAircraftId,
  selectableAircraft,
} from "./data/aircraftCatalog";
import type { LocationDefinition, LocationsCatalog } from "./data/locationsCatalog";
import { loadLocationsCatalog } from "./data/locationsCatalog";
import { InputManager } from "./input/inputManager";
import { loadSettings, saveSettings } from "./input/settings";
import { createSettingsStore } from "./input/storage";
import type { InputSettings } from "./input/types";
import { nedToRender, renderToNed } from "./physics/frames";
import { NedCollisionWorld } from "./physics/nedWorld";
import { createFlightModel } from "./physics/registry";
import type { FlightModel } from "./physics/types";
import { CameraRig, cameraConfigFromAircraft } from "./render/cameras";
import { disposeObject, loadAircraftVisual, updateAircraftVisual } from "./render/aircraftVisual";
import { createRenderer, resizeRenderer } from "./render/renderer";
import { CALM_ENVIRONMENT } from "./environment/calm";
import { beginFlight, shouldAdvanceFlight } from "./sim/flightGate";
import { PHYSICS_DT, SimulationLoop } from "./sim/loop";
import { requireElement } from "./ui/dom";
import { DebugOverlay } from "./ui/debugOverlay";
import { flightModeLabel, nextFlightMode, selectableFlightModes } from "./ui/flightModes";
import { Osd } from "./ui/osd";
import { SettingsPanel } from "./ui/settingsPanel";
import { resolveMapKeys } from "./world/mapKeys";
import type { World } from "./world/types";
import { loadLocationWorld } from "./world/worldManager";

export async function startApp(): Promise<void> {
  const canvas = requireElement<HTMLCanvasElement>("sim-canvas");
  const renderer = createRenderer(canvas);
  const scene = new THREE.Scene();

  const [aircraftCatalog, locationsCatalog] = await Promise.all([
    loadAircraftCatalog(),
    loadLocationsCatalog(),
  ]);

  const storage = createSettingsStore();
  const store = storage.store;
  let settings = loadSettings(store);
  settings = ensureSelections(settings, aircraftCatalog, locationsCatalog);
  saveSettings(store, settings);

  const input = new InputManager(settings, window, { store });
  const osd = new Osd();
  const debug = new DebugOverlay();

  let aircraft = findAircraft(aircraftCatalog, settings.selectedAircraftId);
  let location = findLocation(locationsCatalog, settings.selectedLocationId);
  const flightModelOverride = new URLSearchParams(window.location.search).get("flightModel");
  let model: FlightModel = createFlightModel(aircraft, flightModelOverride);
  let world: World | null = null;
  let loop: SimulationLoop | null = null;
  let visual = await loadAircraftVisual(aircraft);
  scene.add(visual.root);

  const rig = new CameraRig(1, cameraConfig(aircraft, settings));
  rig.setChaseFrame(aircraft.physics.geometry.wheelbaseM);
  rig.setMode("chase");
  scene.add(rig.chase);

  const menu = requireElement("menu");
  const flightBar = requireElement("flight-bar");
  const osdRoot = requireElement("osd");
  let flying = false;
  let mapBannerText = "";

  fillSelectors(aircraftCatalog, locationsCatalog, settings);
  fillLensSelector(aircraft, 0);
  fillFlightModeSelectors(aircraft, aircraft.physics.control.defaultMode);
  syncCameraTiltLimits(aircraft);
  showAircraftNote(aircraft);

  const settingsPanel = new SettingsPanel(
    settings,
    store,
    (next) => {
      settings = next;
      input.setSettings(settings);
      rig.setConfig(cameraConfig(aircraft, settings));
      settings.selectedAircraftId = resolveAircraftId(settings.selectedAircraftId);
    },
    input.calibration,
    () => input.peekPad(),
    () => {
      void reloadWorld();
    },
    () => input.startBindAxes(),
    () => input.getBindings(),
  );

  requireElement("settings-toggle").addEventListener("click", () => settingsPanel.toggle());
  requireElement("settings-toggle-flight").addEventListener("click", () => settingsPanel.toggle());
  requireElement("debug-toggle").addEventListener("click", () => debug.toggle());
  requireElement("camera-toggle").addEventListener("click", () => {
    rig.toggle();
    syncCameraButton();
  });
  requireElement("fly-button").addEventListener("click", () => setFlying(true));
  requireElement("menu-toggle").addEventListener("click", () => setFlying(false));

  const applyFlightMode = (mode: string) => {
    if (model.setFlightMode?.(mode)) {
      fillFlightModeSelectors(aircraft, mode);
    }
  };
  requireElement<HTMLSelectElement>("flight-mode-selector").addEventListener("change", (event) => {
    applyFlightMode((event.target as HTMLSelectElement).value);
  });
  requireElement<HTMLSelectElement>("flight-mode-selector-flight").addEventListener("change", (event) => {
    applyFlightMode((event.target as HTMLSelectElement).value);
  });

  requireElement<HTMLSelectElement>("aircraft-selector").addEventListener("change", (event) => {
    const id = (event.target as HTMLSelectElement).value;
    settings.selectedAircraftId = resolveAircraftId(id);
    saveSettings(store, settings);
    void selectAircraft(settings.selectedAircraftId);
  });
  requireElement<HTMLSelectElement>("lens-selector").addEventListener("change", (event) => {
    const index = Number((event.target as HTMLSelectElement).value);
    const lens = aircraft.camera.lenses[index];
    if (!lens) return;
    settings.cameraFovHorizontalDeg = lens.fovHorizontalDeg;
    rig.setConfig(cameraConfig(aircraft, settings));
  });
  requireElement<HTMLSelectElement>("location-selector").addEventListener("change", (event) => {
    const id = (event.target as HTMLSelectElement).value;
    settings.selectedLocationId = id;
    saveSettings(store, settings);
    location = findLocation(locationsCatalog, id);
    void reloadWorld();
  });

  await reloadWorld();
  setFlying(false);

  let last = performance.now();
  const tick = (now: number) => {
    const frameDt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const size = resizeRenderer(renderer, canvas);
    rig.setAspect(size.aspect);
    syncOsdSafeTop(flying);

    if (loop && world) {
      if (shouldAdvanceFlight(flying)) {
        loop.advance(frameDt, () => {
          const command = input.sample(PHYSICS_DT);
          return {
            throttle: command.throttle,
            roll: command.roll,
            pitch: command.pitch,
            yaw: command.yaw,
            armed: input.isArmed(),
            environment: CALM_ENVIRONMENT,
          };
        });
      } else {
        input.sample(PHYSICS_DT);
      }
      const events = input.consumeLatchedEvents();
      if (events.reset) {
        respawn();
        osd.resetTimer();
      }
      if (events.cameraToggle) {
        rig.toggle();
        syncCameraButton();
      }
      if (events.debugToggle) debug.toggle();
      if (events.modeToggle) {
        const modes = selectableFlightModes(aircraft);
        const current = model.getFlightMode?.() ?? aircraft.physics.control.defaultMode;
        applyFlightMode(nextFlightMode(current, modes));
      }
      if (model.getCrashHint?.()) {
        input.setArmed(false);
      }

      const state = loop.getInterpolatedState();
      visual.root.visible = rig.mode === "chase";
      updateAircraftVisual(
        visual,
        { armed: state.armed, throttle: state.throttle, dt: frameDt },
        aircraft,
      );
      visual.root.traverse((obj) => {
        if (obj instanceof THREE.LOD) obj.update(rig.active());
      });
      rig.update(state, visual.root, frameDt);
      world.update(rig.active(), renderer);
      const renderPosition = nedToRender(state.position, world.renderBasis);
      const groundUp = world.getGroundHeight(renderPosition.x, renderPosition.z);
      const telemetry = model.getTelemetry?.();
      if (flying) {
        osd.update(
          state,
          -groundUp,
          aircraft.cellCount,
          frameDt,
          osdHint(model.getCrashHint?.() ?? input.getOsdHint()),
          telemetry,
          flightModeLabel(telemetry?.mode ?? model.getFlightMode?.() ?? "acro", aircraft.physics.control.firmware),
        );
      }
      const settingsOpen = settingsPanel.isOpen();
      const hideBanners = settingsOpen || !flying;
      const inputHint = requireElement("input-hint");
      const hint = input.getOsdHint();
      if (hint && !hideBanners) {
        inputHint.textContent = hint;
        inputHint.classList.remove("hidden");
      } else {
        inputHint.classList.add("hidden");
      }
      const storageNotice = requireElement("storage-notice");
      if (!storage.persistent && !hideBanners) {
        storageNotice.textContent = "Settings won't be saved";
        storageNotice.classList.remove("hidden");
      } else {
        storageNotice.classList.add("hidden");
      }
      const mapBanner = requireElement("map-banner");
      if (mapBannerText && !hideBanners) {
        mapBanner.textContent = mapBannerText;
        mapBanner.classList.remove("hidden");
      } else {
        mapBanner.classList.add("hidden");
      }
      debug.update(input.getLastProcessed(), loop.getStats(), telemetry);
      const status = requireElement("status-line");
      status.textContent = flying
        ? `${aircraft.name} · ${location.name} · ${rig.mode === "fpv" ? "FPV" : "Chase"}`
        : "";
      status.classList.toggle("hidden", !flying);
    }

    renderer.render(scene, rig.active());
    document.body.dataset.simReady = "true";
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  async function selectAircraft(id: string): Promise<void> {
    aircraft = findAircraft(aircraftCatalog, id);
    showAircraftNote(aircraft);
    scene.remove(visual.root);
    disposeObject(visual.root);
    visual = await loadAircraftVisual(aircraft);
    scene.add(visual.root);
    settings.cameraFovHorizontalDeg = null;
    fillLensSelector(aircraft, 0);
    fillFlightModeSelectors(aircraft, aircraft.physics.control.defaultMode);
    rig.setConfig(cameraConfig(aircraft, settings));
    rig.setChaseFrame(aircraft.physics.geometry.wheelbaseM);
    syncCameraTiltLimits(aircraft);
    model = createFlightModel(aircraft, flightModelOverride);
    respawn();
  }

  async function reloadWorld(): Promise<void> {
    const keys = resolveMapKeys({
      googleMapsApiKey: settings.googleMapsApiKey,
      cesiumIonToken: settings.cesiumIonToken,
    });
    const loaded = await loadLocationWorld(location, keys, { scene, camera: rig.active(), renderer }, world);
    world = loaded.world;
    mapBannerText = loaded.banner ?? "";
    const banner = requireElement("map-banner");
    banner.classList.add("hidden");
    const attribution = requireElement("attribution");
    if (loaded.attributions.length > 0) {
      attribution.textContent = loaded.attributions.join(" · ");
      attribution.classList.remove("hidden");
    } else {
      attribution.classList.add("hidden");
    }
    rig.setFar(world.kind === "tiles3d" ? 50000 : 2000);
    respawn();
  }

  function respawn(): void {
    if (!world) return;
    const spawn = world.getSpawnPoints()[0];
    if (!spawn) return;
    const ground = world.getGroundHeight(spawn.position.x, spawn.position.z);
    const renderPose = {
      x: spawn.position.x,
      y: Math.max(spawn.position.y, ground + 0.15),
      z: spawn.position.z,
    };
    const pose = {
      position: renderToNed(renderPose, world.renderBasis),
      yawRad: spawn.yawRad,
    };
    model.setRenderBasis?.(world.renderBasis);
    rig.setRenderBasis(world.renderBasis);
    model.init(aircraft, pose);
    input.resetFlightState();
    loop = new SimulationLoop(model, new NedCollisionWorld(world, world.renderBasis));
    loop.syncFromModel();
    osd.resetTimer();
  }

  function setFlying(next: boolean): void {
    flying = next;
    menu.classList.toggle("hidden", flying);
    flightBar.classList.toggle("hidden", !flying);
    osdRoot.classList.toggle("hidden", !flying);
    rig.setMode(flying ? "fpv" : "chase");
    syncCameraButton();
    if (!flying) settingsPanel.hide();
    if (flying && loop) {
      beginFlight(loop);
      last = performance.now();
    }
  }

  function osdHint(hint: string | null): string | null {
  if (hint === "CONNECT CONTROLLER / PRESS ANY BUTTON" || hint === "GAMEPAD API UNAVAILABLE") return null;
  return hint;
}

function syncOsdSafeTop(flying: boolean): void {
  if (!flying) {
    document.documentElement.style.setProperty("--osd-safe-top", "96px");
    return;
  }
  const bar = requireElement("flight-bar");
  const bottom = bar.getBoundingClientRect().bottom;
  document.documentElement.style.setProperty("--osd-safe-top", `${Math.ceil(bottom + 10)}px`);
}

function syncCameraButton(): void {
    requireElement("camera-toggle").textContent = rig.mode === "fpv" ? "Chase cam" : "FPV cam";
  }
}

function fillSelectors(
  aircraftCatalog: AircraftCatalog,
  locationsCatalog: LocationsCatalog,
  settings: InputSettings,
): void {
  const aircraftSelect = requireElement<HTMLSelectElement>("aircraft-selector");
  const locationSelect = requireElement<HTMLSelectElement>("location-selector");
  aircraftSelect.replaceChildren();
  for (const craft of selectableAircraft(aircraftCatalog)) {
    const option = document.createElement("option");
    option.value = craft.id;
    option.textContent = craft.mainLineup ? craft.name : `${craft.name} · more`;
    aircraftSelect.append(option);
  }
  locationSelect.replaceChildren();
  for (const item of locationsCatalog.locations) {
    const option = document.createElement("option");
    option.value = item.id;
    option.textContent = item.provisional ? `${item.name} (provisional)` : item.name;
    locationSelect.append(option);
  }
  aircraftSelect.value = settings.selectedAircraftId;
  locationSelect.value = settings.selectedLocationId;
}

function fillFlightModeSelectors(aircraft: AircraftDefinition, selected: string): void {
  const modes = selectableFlightModes(aircraft);
  for (const id of ["flight-mode-selector", "flight-mode-selector-flight"]) {
    const select = requireElement<HTMLSelectElement>(id);
    select.replaceChildren();
    for (const mode of modes) {
      const option = document.createElement("option");
      option.value = mode.id;
      option.textContent = mode.label;
      select.append(option);
    }
    select.value = modes.some((mode) => mode.id === selected) ? selected : (modes[0]?.id ?? "");
  }
}

function fillLensSelector(aircraft: AircraftDefinition, selectedIndex: number): void {
  const row = requireElement("lens-row");
  const select = requireElement<HTMLSelectElement>("lens-selector");
  select.replaceChildren();
  if (aircraft.camera.lenses.length < 2) {
    row.classList.add("hidden");
    return;
  }
  row.classList.remove("hidden");
  for (const [index, lens] of aircraft.camera.lenses.entries()) {
    const option = document.createElement("option");
    option.value = String(index);
    option.textContent = `${lens.name} · ${lens.publishedFovDeg}°`;
    select.append(option);
  }
  select.value = String(selectedIndex);
}

function showAircraftNote(aircraft: AircraftDefinition): void {
  requireElement("menu-aircraft-note").textContent = `${aircraft.name}. ${aircraft.notes}`;
  requireElement("flight-craft-label").textContent = aircraft.name;
}

function findAircraft(catalog: AircraftCatalog, id: string): AircraftDefinition {
  const found = findCatalogAircraft(catalog, id);
  if (found?.active) return found;
  return findCatalogAircraft(catalog, FALLBACK_AIRCRAFT_ID) ?? selectableAircraft(catalog)[0] ?? catalog.aircraft[0]!;
}

function findLocation(catalog: LocationsCatalog, id: string): LocationDefinition {
  return catalog.locations.find((item) => item.id === id) ?? catalog.locations[0]!;
}

function ensureSelections(
  settings: InputSettings,
  aircraftCatalog: AircraftCatalog,
  locationsCatalog: LocationsCatalog,
): InputSettings {
  const next = { ...settings };
  const resolved = resolveAircraftId(next.selectedAircraftId);
  const selected = aircraftCatalog.aircraft.find((item) => item.id === resolved);
  if (!selected || !selected.active) {
    next.selectedAircraftId = FALLBACK_AIRCRAFT_ID;
  } else {
    next.selectedAircraftId = resolved;
  }
  if (!locationsCatalog.locations.some((item) => item.id === next.selectedLocationId)) {
    next.selectedLocationId = locationsCatalog.locations[0]!.id;
  }
  return next;
}

function syncCameraTiltLimits(aircraft: AircraftDefinition): void {
  const input = requireElement<HTMLInputElement>("cam-uptilt");
  input.min = String(aircraft.camera.minTiltDeg);
  input.max = String(aircraft.camera.maxTiltDeg);
}

function cameraConfig(aircraft: AircraftDefinition, settings: InputSettings) {
  return cameraConfigFromAircraft(
    aircraft.camera,
    settings.cameraUptiltDeg,
    settings.cameraFovHorizontalDeg,
    aircraft.physics.geometry.wheelbaseM,
  );
}
