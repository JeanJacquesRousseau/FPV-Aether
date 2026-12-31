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
import { loadLocationsCatalog, resolveSpawn } from "./data/locationsCatalog";
import { InputManager } from "./input/inputManager";
import { loadSettings, saveSettings } from "./input/settings";
import { createSettingsStore } from "./input/storage";
import type { InputSettings } from "./input/types";
import { createFlightModel } from "./physics/registry";
import type { AetherPhysicsV1Model } from "./physics/aetherPhysicsV1";
import { copyState, emptyState, type CollisionWorld, type FlightModel, type SpawnPose } from "./physics/types";
import { CameraRig, cameraConfigFromMount, cameraMountOf, clampCameraTilt } from "./render/cameras";
import { nedToRender } from "./coords/nedRender";
import { disposeAircraftVisual, loadAircraftVisual, updateAircraftVisual } from "./render/aircraftVisual";
import { createRenderer, resizeRenderer } from "./render/renderer";
import { EnvironmentModel } from "./environment/environment";
import { createEnvironmentSample } from "./environment/types";
import { configForPreset, presetDate, presetHour } from "./environment/presetsUi";
import {
  defaultLocationWeather,
  defaultWeatherSettings,
  loadWeatherSettings,
  saveWeatherSettings,
} from "./environment/weatherSettings";
import {
  defaultPresetForLocation,
  environmentWorldFrom,
  locationHints,
} from "./environment/worldBridge";
import { beginFlight, shouldAdvanceFlight } from "./sim/flightGate";
import { ARM_FLASH_S } from "./ui/osd/prompts";
import { PHYSICS_DT, SimulationLoop } from "./sim/loop";
import { requireElement } from "./ui/dom";
import type { DebugOverlay } from "./ui/debugOverlay";
import { nextFlightMode, selectableFlightModes } from "./ui/flightModes";
import { attitudeFromQuat } from "./ui/osd/attitude";
import { qFromEuler } from "./physics/ref/math";
import { projectHorizon } from "./ui/osd/horizon";
import type { WeatherPanel } from "./ui/weatherPanel";
import { GOOGLE_MESSAGES, googleSupported } from "./world/googleMessages";
import type { GoogleSessionGuard } from "./world/googleGuard";
import type { GoogleVisualLayer } from "./world/googleVisualLayer";
import { hasGoogleMapsKey, resolveMapKeys } from "./world/mapKeys";
import type { Attribution, World } from "./world/types";
import type { GeodataWorld } from "./world/geodataWorld";
import { applyFlightBounds } from "./release/bounds";
import {
  RELEASE_PROFILE,
  isDevCatalogEnabled,
  releaseFlightModelOverride,
  releaseWeatherPresetId,
  sliceEnvironmentConfig,
  visibleAircraft,
  visibleLocations,
} from "./release/profile";
import { PUERTO_PLATA_CALM_SUNNY } from "./environment/releasePreset";
import type { SessionClock } from "./environment/sessionClock";
import { BUILD_SHA } from "./buildInfo";
import { appBaseUrl, assetUrl } from "./assetUrl";
import { PreloadSession, bootStageLabel, type PreloadSnapshot } from "./preload/session";
import type { GameMenu } from "./ui/gameMenu";

export async function startApp(): Promise<void> {
  if (new URLSearchParams(window.location.search).get("skipMenu") === "1") {
    (window as unknown as { __aetherBoot?: { hide: () => void } }).__aetherBoot?.hide();
  }
  const canvas = requireElement<HTMLCanvasElement>("sim-canvas");
  const renderer = createRenderer(canvas);
  (window as unknown as { __aetherRendererInfo?: () => { programs: number; textures: number } }).__aetherRendererInfo = () => ({
    programs: renderer.info.programs?.length ?? 0,
    textures: renderer.info.memory.textures,
  });
  const scene = new THREE.Scene();
  const { EnvironmentRenderer } = await import("./render/environment/environmentRenderer");
  const environmentRenderer = new EnvironmentRenderer({ scene, renderer });

  const devCatalog = isDevCatalogEnabled();
  const [aircraftCatalog, locationsCatalog] = await Promise.all([
    loadAircraftCatalog(devCatalog ? "/data/aircraft.json" : "/data/aircraft-slice.json"),
    loadLocationsCatalog(),
  ]);
  const sliceLocations = visibleLocations(locationsCatalog, devCatalog);

  const storage = createSettingsStore();
  const store = storage.store;
  let settings = loadSettings(store);
  settings = ensureSelections(settings, aircraftCatalog, locationsCatalog, devCatalog);
  saveSettings(store, settings);

  const input = new InputManager(settings, window, { store });
  const { Osd } = await import("./ui/osd");
  const osd = new Osd();
  let debug: DebugOverlay | null = null;
  void import("./ui/debugOverlay").then(({ DebugOverlay }) => {
    debug = new DebugOverlay();
  });
  let unlockArmAudio = () => {};
  let playArmFeedback = (_armed: boolean) => {};
  let rumbleArmPulse = (_ms: number) => {};
  void import("./audio/armFeedback").then((mod) => {
    unlockArmAudio = mod.unlockArmAudio;
    playArmFeedback = mod.playArmFeedback;
  });
  void import("./input/rumble").then((mod) => {
    rumbleArmPulse = mod.rumbleArmPulse;
  });
  let googleGuard: GoogleSessionGuard | null = null;
  let googleLayer: GoogleVisualLayer | null = null;
  let googleEnabled = false;
  let googleLocked = false;

  async function ensureGoogleGuard(): Promise<GoogleSessionGuard> {
    if (googleGuard) return googleGuard;
    const { createBrowserGoogleGuard } = await import("./world/googleGuard");
    googleGuard = createBrowserGoogleGuard();
    return googleGuard;
  }

  async function ensureGoogleLayer(): Promise<{ guard: GoogleSessionGuard; layer: GoogleVisualLayer }> {
    const guard = await ensureGoogleGuard();
    if (googleLayer) return { guard, layer: googleLayer };
    const { GoogleVisualLayer } = await import("./world/googleVisualLayer");
    googleLayer = new GoogleVisualLayer(guard);
    return { guard, layer: googleLayer };
  }

  let aircraft = findAircraft(aircraftCatalog, settings.selectedAircraftId);
  let location = findLocation({ ...locationsCatalog, locations: sliceLocations }, settings.selectedLocationId);
  let spawnId = devCatalog ? location.defaultSpawnId : "pp-malecon-promenade";
  const flightModelOverride = releaseFlightModelOverride(window.location.search, devCatalog);
  let model: FlightModel = createFlightModel(aircraft, flightModelOverride);
  let world: World | null = null;
  let loop: SimulationLoop | null = null;
  let visual = await loadAircraftVisual(aircraft);
  scene.add(visual.root);
  let attributionItems: Attribution[] = [];

  const rig = new CameraRig(1, cameraConfig(aircraft, settings));
  rig.setChaseFrame(aircraft.physics.geometry.wheelbaseM);
  rig.setMode("chase");
  scene.add(rig.chase);

  const menu = requireElement("menu");
  const flightBar = requireElement("flight-bar");
  const osdRoot = requireElement("osd");
  const stickDisplay = requireElement("stick-display");
  let homePoint = { x: 0, y: 0, z: 0 };
  let homeArmed = false;
  let tookOff = false;
  let keyboardActive = false;
  let lastPointerMs = performance.now();
  let pointerY = window.innerHeight;
  let chromeRevealedUntil = 0;
  let forcedSignalLoss = false;
  let renderFrozen = false;
  let flying = false;
  let paused = false;
  (window as unknown as { __aetherGraphics?: { pause: () => void; resume: () => void } }).__aetherGraphics = {
    pause: () => { paused = true; renderFrozen = true; input.setPaused(true); },
    resume: () => { paused = false; renderFrozen = false; input.setPaused(false); },
  };
  let notLevelPrompt = false;
  let armFlash: string | null = null;
  let armFlashUntilMs = 0;
  let wasArmed = false;
  let frameArmToggle = false;
  let resetNeededUntilMs = 0;
  let boundaryHint: string | null = null;
  let weatherSettings = loadWeatherSettings(store);
  if (!weatherSettings.quality) weatherSettings = defaultWeatherSettings();
  const envSample = createEnvironmentSample();
  let envModel = new EnvironmentModel();
  let usedFallback = false;
  let geometryLocationId = location.id;
  let previewConfig: import("./environment/types").EnvironmentConfig | null = null;
  let worldLoading = false;
  let worldReadyHold = false;
  let mapBannerText = "";

  fillSelectors(aircraftCatalog, locationsCatalog, settings, spawnId, devCatalog);
  const summary = document.getElementById("release-summary");
  if (summary) {
    summary.textContent = RELEASE_PROFILE.summary;
    summary.classList.toggle("hidden", devCatalog);
  }
  requireElement("weather-toggle").classList.toggle("hidden", !devCatalog);
  requireElement("weather-toggle-flight").classList.toggle("hidden", !devCatalog);
  const wipLabel = `Aether FPV · WIP preview · ${BUILD_SHA}`;
  const wipMenu = document.getElementById("wip-preview-menu");
  const wipHud = document.getElementById("wip-preview-hud");
  if (wipMenu) wipMenu.textContent = wipLabel;
  if (wipHud) wipHud.textContent = wipLabel;
  const timeRow = document.getElementById("slice-time-row");
  if (timeRow) timeRow.classList.add("hidden");
  const clockApi = await import("./environment/sessionClock");
  const daylightApi = await import("./environment/daylightWindow");
  const timeApi = await import("./environment/timeOfDaySource");
  const timeOfDay = timeApi.createTimeOfDaySource(environmentRenderer);
  const wallNow = new Date();
  const clockParam = clockApi.parseClockParam(new URLSearchParams(window.location.search).get("clock"), wallNow);
  let sessionClock: SessionClock = clockParam ?? clockApi.loadSessionClock(store, wallNow);
  const applySessionClock = () => {
    const held = daylightApi.clampToDaylight(sessionClock.localDate, sessionClock.localHour);
    sessionClock.localHour = held.hour;
    timeOfDay.setTimeOfDay(timeApi.timeOfDayFromClock(sessionClock.localDate, sessionClock.localHour));
    gameMenu?.paintDaylight(sessionClock.localDate, sessionClock.localHour, held.held);
  };
  fillLensSelector(aircraft, 0);
  fillFlightModeSelectors(aircraft, aircraft.physics.control.defaultMode);
  rig.setFlightMode(aircraft.physics.control.defaultMode);
  input.setFlightMode(aircraft.physics.control.defaultMode);
  input.setCentredHover(!devCatalog, 0.5822);
  syncCameraTiltLimits(aircraft, settings);
  showAircraftNote(aircraft);

  const { SettingsPanel } = await import("./ui/settingsPanel");
  const settingsPanel = new SettingsPanel(
    settings,
    store,
    (next) => {
      settings = next;
      syncOsdVisibility();
      if (settings.cameraUptiltDeg !== null) {
        const mount = cameraMountOf(aircraft);
        settings.cameraUptiltDeg = clampCameraTilt(
          settings.cameraUptiltDeg,
          mount.minTiltDeg ?? aircraft.camera.minTiltDeg,
          mount.maxTiltDeg ?? aircraft.camera.maxTiltDeg,
        );
      }
      input.setSettings(settings);
      rig.setConfig(cameraConfig(aircraft, settings));
      syncCameraTiltLimits(aircraft, settings);
      settings.selectedAircraftId = resolveAircraftId(settings.selectedAircraftId);
    },
    input.calibration,
    () => input.peekPad(),
    () => {
      googleGuard?.invalidateSession("key-changed");
      googleEnabled = false;
      googleLayer?.dispose();
      googleLayer = null;
      googleGuard = null;
      void reloadWorld();
    },
    () => input.startBindAxes(),
    () => input.getBindings(),
  );

  const openSettings = () => {
    settingsPanel.toggle();
    syncCameraTiltLimits(aircraft, settings);
  };
  requireElement("settings-toggle").addEventListener("click", openSettings);
  requireElement("settings-toggle-flight").addEventListener("click", openSettings);
  requireElement("debug-toggle").addEventListener("click", () => debug?.toggle());
  requireElement("camera-toggle").addEventListener("click", () => {
    rig.toggle();
    syncCameraButton();
  });
  requireElement("menu-toggle").addEventListener("click", () => setFlying(false));
  requireElement("weather-toggle").addEventListener("click", () => {
    if (devCatalog) void openWeather();
  });
  requireElement("weather-toggle-flight").addEventListener("click", () => {
    if (devCatalog) void openWeather();
  });
  requireElement("credits-toggle").addEventListener("click", () => {
    requireElement("credits-panel").classList.toggle("hidden");
  });
  requireElement("credits-close").addEventListener("click", () => {
    requireElement("credits-panel").classList.add("hidden");
  });

  let weatherPanel: WeatherPanel | null = null;
  let weatherPanelLoad: Promise<WeatherPanel> | null = null;
  const weatherOpen = () => weatherPanel?.isOpen() === true;
  const loadWeatherPanel = (): Promise<WeatherPanel> => {
    if (weatherPanel) return Promise.resolve(weatherPanel);
    if (!weatherPanelLoad) {
      weatherPanelLoad = import("./ui/weatherPanel").then(({ WeatherPanel }) => {
        weatherPanel = new WeatherPanel(
          {
            presetId: currentPresetId(),
            quality: weatherSettings.quality,
            lensEffects: weatherSettings.lensEffects,
            seed: currentLocationWeather().seed,
            localDate: currentLocationWeather().localDate,
            localHour: currentLocationWeather().localHour,
          },
          {
            onPreview: (presetId) => previewWeather(presetId),
            onApply: (state, restart) => applyWeather(state.presetId, state.quality, restart),
            onCancel: () => closeWeather(false),
            onResetDefault: () => {
              const presetId = releaseWeatherPresetId(devCatalog, location.id, defaultPresetForLocation(location.id));
              weatherPanel?.setDefaults(presetId);
              previewWeather(presetId);
            },
            onQuality: (quality) => {
              weatherSettings.quality = quality;
              environmentRenderer.setQuality(quality);
              saveWeatherSettings(store, weatherSettings);
            },
          },
        );
        return weatherPanel;
      });
    }
    return weatherPanelLoad;
  };
  environmentRenderer.setQuality(weatherSettings.quality);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  environmentRenderer.setLensEffects(weatherSettings.lensEffects);
  requireElement("google-toggle").addEventListener("click", () => {
    void toggleGoogle();
  });

  const applyFlightMode = (mode: string) => {
    if (model.setFlightMode?.(mode)) {
      fillFlightModeSelectors(aircraft, mode);
      rig.setFlightMode(mode);
      input.setFlightMode(mode);
    }
  };
  requireElement<HTMLSelectElement>("flight-mode-selector").addEventListener("change", (event) => {
    applyFlightMode((event.target as HTMLSelectElement).value);
  });
  requireElement<HTMLSelectElement>("flight-mode-selector-flight").addEventListener("change", (event) => {
    applyFlightMode((event.target as HTMLSelectElement).value);
  });
  const menuFlightMode = document.getElementById("menu-flight-mode");
  if (menuFlightMode instanceof HTMLSelectElement) {
    menuFlightMode.addEventListener("change", () => applyFlightMode(menuFlightMode.value));
  }
  const menuCamTilt = document.getElementById("menu-cam-tilt");
  if (menuCamTilt instanceof HTMLInputElement) {
    menuCamTilt.addEventListener("change", () => {
      const mount = cameraMountOf(aircraft);
      settings.cameraUptiltDeg = clampCameraTilt(
        Number(menuCamTilt.value),
        mount.minTiltDeg ?? aircraft.camera.minTiltDeg,
        mount.maxTiltDeg ?? aircraft.camera.maxTiltDeg,
      );
      saveSettings(store, settings);
      rig.setConfig(cameraConfig(aircraft, settings));
      syncCameraTiltLimits(aircraft, settings);
    });
  }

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
    location = findLocation({ ...locationsCatalog, locations: sliceLocations }, id);
    spawnId = location.defaultSpawnId;
    fillSpawnSelector(location, spawnId);
    void reloadWorld();
  });
  requireElement<HTMLSelectElement>("spawn-selector").addEventListener("change", (event) => {
    spawnId = (event.target as HTMLSelectElement).value;
    if (isGeodataWorld(world)) {
      world.respawn(spawnId);
      respawn();
    } else {
      void reloadWorld();
    }
  });

  window.addEventListener("pointermove", (event) => {
    pointerY = event.clientY;
    lastPointerMs = performance.now();
  });
  window.addEventListener("pointerdown", () => unlockArmAudio(), { once: false });
  window.addEventListener("keydown", (event) => {
    unlockArmAudio();
    if (event.code === "Escape") {
      revealFlightChrome();
      if (flying) {
        paused = true;
        input.setPaused(true);
        input.setMenuCaptured(true);
        setFlying(false);
        gameMenu?.show("root");
      } else if (gameMenu && gameMenu.current() !== "root") {
        gameMenu.back();
      }
    }
    if (event.code !== "Escape") keyboardActive = true;
  });

  const skipMenu = new URLSearchParams(window.location.search).get("skipMenu") === "1";
  const menuModule = skipMenu ? null : await import("./ui/gameMenu");
  const gameMenu: GameMenu | null = menuModule ? new menuModule.GameMenu(devCatalog) : null;
  const hudSelect = document.getElementById("menu-osd-look");
  if (hudSelect instanceof HTMLSelectElement) {
    hudSelect.value = settings.osdLook;
    hudSelect.addEventListener("change", () => {
      settings.osdLook = hudSelect.value === "analog" ? "analog" : "dji";
      saveSettings(store, settings);
    });
  }
  const qualitySelect = document.getElementById("graphics-quality");
  if (qualitySelect instanceof HTMLSelectElement) {
    qualitySelect.value = weatherSettings.quality;
    qualitySelect.addEventListener("change", () => {
      const quality = qualitySelect.value === "high" || qualitySelect.value === "medium" ? qualitySelect.value : "low";
      weatherSettings.quality = quality;
      environmentRenderer.setQuality(quality);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      saveWeatherSettings(store, weatherSettings);
    });
  }
  const preloadSession = new PreloadSession();
  let preloadDone = false;
  let startWhenReady = false;
  let resumeCatch = false;
  let osdHintOverride: string | null = null;
  input.setMenuCaptured(true);
  const boot = (window as unknown as {
    __aetherBoot?: {
      setPreload: (label: string, fraction: number) => void;
      ready: () => void;
      hide: () => void;
      onStart: (handler: () => void) => void;
    };
  }).__aetherBoot;
  const publishPreload = (snapshot: PreloadSnapshot) => {
    boot?.setPreload(bootStageLabel(snapshot.stage), snapshot.percent / 100);
    gameMenu?.setProgress(snapshot, devCatalog);
    const startLabel = document.getElementById("preload-label-start");
    const startBar = document.getElementById("preload-bar-start");
    if (startLabel) startLabel.textContent = snapshot.done ? "Ready" : `Loading… ${Math.round(snapshot.percent)}%`;
    if (startBar) startBar.style.width = `${snapshot.percent}%`;
    document.body.dataset.preloadPercent = String(Math.round(snapshot.percent));
  };
  publishPreload(preloadSession.snapshot());
  document.body.dataset.simReady = "false";
  const startPreload = async () => {
  const { runPreload } = await import("./preload/runPreload");
  const preloadTask = runPreload({
    renderer,
    scene,
    rig,
    world,
    aircraft,
    quality: weatherSettings.quality,
    prepareLooks: async () => {
      osd.setVisible(true);
      await osd.preloadAnalog();
      osd.setVisible(false);
    },
    environmentTasks: () => environmentRenderer.getPreloadTasks(),
    onProgress: (snapshot) => {
      publishPreload(snapshot);
      preloadDone = snapshot.done;
      if (snapshot.done) {
        document.body.dataset.simReady = "true";
        boot?.ready();
        if (startWhenReady || skipMenu) {
          boot?.hide();
          if (startWhenReady) setFlying(true);
        } else {
          boot?.hide();
        }
      }
    },
  }).catch((error: unknown) => {
    console.error("Preload failed", error);
  });
  void preloadTask;
  };

  const requestStart = () => {
    boot?.hide();
    setFlying(true);
    if (!preloadDone) {
      startWhenReady = true;
      input.setArmBlockReason("LOADING");
    }
  };
  requireElement("fly-button").addEventListener("click", () => {
    unlockArmAudio();
    if (skipMenu || !devCatalog) {
      requestStart();
      return;
    }
    gameMenu?.show("setup");
  });
  document.getElementById("menu-setup-fly")?.addEventListener("click", requestStart);
  if (!skipMenu) boot?.onStart(() => {
    if (!devCatalog) requestStart();
    else gameMenu?.show("setup");
  });
  const menuTime = document.getElementById("menu-time");
  if (menuTime instanceof HTMLInputElement) {
    menuTime.addEventListener("input", () => {
      sessionClock = {
        localDate: sessionClock.localDate,
        localHour: Number(menuTime.value),
        source: "manual",
      };
      clockApi.saveSessionClock(store, sessionClock);
      applySessionClock();
    });
  }
  document.getElementById("menu-time-clock")?.addEventListener("click", () => {
    sessionClock = clockApi.readWallClock(wallNow);
    clockApi.saveSessionClock(store, sessionClock);
    applySessionClock();
  });
  applySessionClock();
  document.getElementById("menu-progress-cancel")?.addEventListener("click", () => {
    startWhenReady = false;
    gameMenu?.show("root");
  });

  let last = performance.now();
  const tick = (now: number) => {
    if (renderFrozen) {
      // Keep the input sample clock alive so a screenshot freeze is not treated as RX loss.
      const frozen = input.sample(PHYSICS_DT);
      if (frozen.armToggle) input.keyboard.restoreArmEdge();
      requestAnimationFrame(tick);
      return;
    }
    try {
    frameArmToggle = false;
    // A stall or hidden tab must not dump seconds of physics into one frame.
    const frameDt = Math.min(0.25, (now - last) / 1000);
    last = now;
    const size = resizeRenderer(renderer, canvas);
    rig.setAspect(size.aspect);
    fitSettingsPanel();
    syncOsdSafeTop(flying);

    const menuNav = input.pollMenu(now);
    if (!flying) {
      if (gameMenu && (menuNav.moveX || menuNav.moveY)) gameMenu.move(menuNav.moveX, menuNav.moveY);
      if (gameMenu && menuNav.select) gameMenu.activate();
      if (gameMenu && menuNav.cancel) gameMenu.back();
    } else if (menuNav.openWeather) {
      paused = true;
      input.setPaused(true);
      input.setMenuCaptured(true);
      setFlying(false);
      gameMenu?.show("root");
    }
    if (menuNav.openWeather) revealFlightChrome();
    if (menuNav.openWeather && devCatalog) {
      if (weatherOpen()) closeWeather(false);
      else void openWeather();
    }
    if (weatherOpen() && weatherPanel) {
      if (menuNav.disconnected) {
        cancelWeatherPreview();
      } else {
        if (menuNav.moveX || menuNav.moveY) weatherPanel.move(menuNav.moveX, menuNav.moveY);
        if (menuNav.select) weatherPanel.select();
        if (menuNav.cancel) weatherPanel.cancel();
        if (menuNav.reset) weatherPanel.resetDefaults();
        if (menuNav.tabNext || menuNav.tabPrev) weatherPanel.cycleQuality();
      }
    }

    if (worldLoading) {
      requireElement("loading-map").classList.remove("hidden");
      if (flying) {
        const command = input.sample(PHYSICS_DT);
        if (command.armToggle) frameArmToggle = true;
        if (command.armToggle) {
          input.setArmed(false);
          input.setArmBlockReason("LOADING");
        }
      }
    } else if (loop && world) {
      const preview = loop.interpolatedPose();
      const worldReady =
        !worldReadyHold &&
        world.isCollisionReady(preview.position) &&
        world.getGroundDown(preview.position.x, preview.position.y) !== null;
      if (!paused && shouldAdvanceFlight(flying, worldReady)) {
        if (input.getArmBlockReason() === "LOADING") input.setArmBlockReason(null);
        loop.advance(frameDt, () => {
          const command = input.sample(PHYSICS_DT);
          if (resumeCatch && command.throttle <= 0.05) resumeCatch = false;
          if (command.armToggle) frameArmToggle = true;
          return {
            throttle: resumeCatch ? 0 : command.throttle,
            roll: command.roll,
            pitch: command.pitch,
            yaw: command.yaw,
            armed: input.isArmed(),
            environment: envModel,
          };
        });
      } else {
        const command = input.sample(PHYSICS_DT);
        if (command.armToggle) frameArmToggle = true;
        if (flying && command.armToggle && !worldReady) {
          input.setArmed(false);
          input.setArmBlockReason("LOADING");
        }
        if (flying && loop && !paused) beginFlight(loop);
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
      if (events.debugToggle) debug?.toggle();
      if (events.hudToggle) {
        settings.osdVisible = !settings.osdVisible;
        saveSettings(store, settings);
        settingsPanel.setSettings(settings);
        syncOsdVisibility();
      }
      if (events.modeToggle) {
        const modes = selectableFlightModes(aircraft);
        const current = model.getFlightMode?.() ?? aircraft.physics.control.defaultMode;
        applyFlightMode(nextFlightMode(current, modes));
      }
      if (events.tiltDeltaDeg) {
        const mount = cameraMountOf(aircraft);
        const current = settings.cameraUptiltDeg ?? mount.defaultUpTiltDeg ?? aircraft.camera.uptiltDeg;
        settings.cameraUptiltDeg = clampCameraTilt(
          current + events.tiltDeltaDeg,
          mount.minTiltDeg ?? aircraft.camera.minTiltDeg,
          mount.maxTiltDeg ?? aircraft.camera.maxTiltDeg,
        );
        saveSettings(store, settings);
        rig.setConfig(cameraConfig(aircraft, settings));
        syncCameraTiltLimits(aircraft, settings);
      }
      const tiltNow = (model as FlightModel & { bodyTiltDeg?: () => number }).bodyTiltDeg?.() ?? 0;
      const crashed = Boolean(model.getCrashHint?.()?.startsWith("CRASH"));
      if (!preloadDone) {
        input.setArmBlockReason("LOADING");
        if (input.isArmed() || frameArmToggle) {
          input.setArmed(false);
          osdHintOverride = "Loading… press Space when ready";
        }
      } else if (input.getArmBlockReason() === "LOADING") {
        input.setArmBlockReason(null);
        if (osdHintOverride?.startsWith("Loading")) osdHintOverride = null;
      }
      if (crashed) input.setArmed(false);
      if (crashed && frameArmToggle) resetNeededUntilMs = performance.now() + ARM_FLASH_S * 1000;
      if (!crashed) resetNeededUntilMs = 0;
      frameArmToggle = false;
      if ((model as FlightModel & { refusedArmNotLevel?: () => boolean }).refusedArmNotLevel?.()) {
        input.setArmed(false);
        notLevelPrompt = true;
        input.setArmBlockReason("NOT LEVEL");
      } else if (tiltNow <= 25) {
        notLevelPrompt = false;
        if (input.getArmBlockReason() === "NOT LEVEL") input.setArmBlockReason(null);
      }

      const armedNow = input.isArmed() && model.getState().armed;
      if (armedNow !== wasArmed) {
        armFlash = armedNow ? "Motors armed" : "Motors locked";
        armFlashUntilMs = performance.now() + ARM_FLASH_S * 1000;
        playArmFeedback(armedNow);
        if (armedNow) rumbleArmPulse(120);
        wasArmed = armedNow;
      } else if (armFlash && performance.now() >= armFlashUntilMs) {
        armFlash = null;
      }

      const state = loop.interpolatedPose();
      if (state.armed && !homeArmed) {
        homePoint = { ...state.position };
        osd.setHome(homePoint);
        homeArmed = true;
        tookOff = false;
      }
      if (!state.armed) {
        // Disarm must not clear home or takeoff. H, D, and speed keep tracking until reset.
        homeArmed = false;
      } else if (homeArmed && !tookOff && !state.onGround && homePoint.z - state.position.z > 0.4) {
        // Keep home at the ground-level arming position so a landing on the same spot reads near 0.
        tookOff = true;
      }
      visual.root.visible = rig.mode === "chase";
      updateAircraftVisual(
        visual,
        {
          armed: state.armed || input.isArmed(),
          throttle: state.throttle,
          dt: frameDt,
          motorOmega: model.getTelemetry?.().motorOmega,
          cameraTiltDeg: cameraConfig(aircraft, settings).uptiltDeg,
        },
        aircraft,
      );
      visual.root.traverse((obj) => {
        if (obj instanceof THREE.LOD) obj.update(rig.active());
      });
      rig.update(state, visual.root, frameDt);
      applyFreeCamera(rig.active());
      world.setStreamingFocus(state.position, state.velocity);
      world.update(rig.active(), renderer);
      environmentRenderer.registerMaterials(world.getRoot());
      googleLayer?.update(rig.active(), renderer);
      const tileFailure = googleGuard?.consumeTileFailure() ?? null;
      if (tileFailure !== null) failGoogleLayer(GOOGLE_MESSAGES.load);
      if (googleLayer?.isVisible() && isGeodataWorld(world)) {
        world.setOpenDataVisible(false);
      }
      document.body.dataset.googleVisible = googleLayer?.isVisible() ? "true" : "false";
      if (isGeodataWorld(world)) {
        const meshes = world.openDataMeshCounts();
        document.body.dataset.openDataVisible = world.openDataVisible() ? "true" : "false";
        document.body.dataset.openDataMeshes = `${meshes.visible}/${meshes.total}`;
      } else {
        document.body.dataset.openDataVisible = "true";
        document.body.dataset.openDataMeshes = "";
      }
      const telemetry = model.getTelemetry?.();
      if (flying) {
        osd.update({
          state,
          home: homePoint,
          telemetry,
          mode: telemetry?.mode ?? model.getFlightMode?.() ?? aircraft.physics.control.defaultMode,
          dt: paused ? 0 : frameDt,
          hint: osdHintOverride ?? (notLevelPrompt
            ? notLevelHint(input)
            : osdHint(model.getCrashHint?.() ?? boundaryHint ?? input.getArmBlockReason() ?? input.getOsdHint())),
          armFlash,
          resetNeeded: crashed && performance.now() < resetNeededUntilMs,
          horizon: cameraHorizon(rig, osdFrame()),
          signalLost: forcedSignalLoss || input.isFailsafe(),
          tookOff,
          settings: {
            visible: settings.osdVisible,
            look: settings.osdLook,
            speedUnit: settings.osdSpeedUnit,
            flightTime: settings.osdFlightTime,
            trainingOverlays: settings.trainingOverlays,
            capacityMah: aircraft.physics.battery.capacityMah,
            usableFraction: aircraft.physics.battery.usableFraction,
            hoverCurrentA: catalogHoverCurrentA(aircraft),
          },
        });
        syncTrainingOverlay();
      }
      settingsPanel.refreshCalibrationStatus();
      const settingsOpen = settingsPanel.isOpen();
      const weatherMenuOpen = weatherOpen();
      const hideBanners = settingsOpen || !flying || weatherMenuOpen;
      const inputHint = requireElement("input-hint");
      const rawHint = input.getOsdHint();
      const hint =
        rawHint === "THROTTLE"
          ? "Lower throttle to arm"
          : rawHint === "NOT LEVEL"
            ? "Aircraft not level"
            : rawHint === "LOADING"
              ? "Loading… press Space when ready"
              : rawHint;
      const processed = input.getLastProcessed();
      if (processed?.keyboardActive) keyboardActive = true;
      const reconnectPrompt = hint === "CONNECT CONTROLLER / PRESS ANY BUTTON";
      const showConnect =
        reconnectPrompt &&
        flying &&
        !settingsOpen &&
        !input.isArmed() &&
        !keyboardActive;
      const osdShowsArmRefusal =
        flying &&
        (hint === "Lower throttle to arm" || hint === "Aircraft not level" || hint === "Loading… press Space when ready");
      if (showConnect) {
        inputHint.textContent = "Connect controller";
        inputHint.classList.remove("hidden");
      } else if (hint && !reconnectPrompt && !hideBanners && !osdShowsArmRefusal) {
        inputHint.textContent = hint;
        inputHint.classList.remove("hidden");
      } else {
        inputHint.classList.add("hidden");
      }
      syncFlightChrome();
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
      debug?.update(input.getLastProcessed(), loop.getStats(), telemetry);
      requireElement("loading-map").classList.toggle("hidden", worldReady);
      const menuStatus = requireElement("menu-input-status");
      if (!flying && (hint === "CONNECT CONTROLLER / PRESS ANY BUTTON" || hint === "GAMEPAD API UNAVAILABLE")) {
        menuStatus.textContent = hint;
        menuStatus.classList.remove("hidden");
      } else {
        menuStatus.textContent = "";
        menuStatus.classList.add("hidden");
      }
      const status = requireElement("status-line");
      status.textContent = flying
        ? `${aircraft.name} · ${location.name} · ${rig.mode === "fpv" ? "FPV" : "Chase"}`
        : "";
      status.classList.add("hidden");
      renderAttributions(attributionItems, googleLayer?.attributions() ?? []);
    }

    const pose = loop ? loop.interpolatedPose() : null;
    if (pose) {
      envModel.sampleInto(
        pose.position,
        envSample,
      );
      if (!devCatalog) {
        envSample.density = RELEASE_PROFILE.densityKgM3;
        envSample.densityRatio = RELEASE_PROFILE.densityKgM3 / 1.225;
      }
      environmentRenderer.update(
        rig.active(),
        pose.time,
        envModel,
        paused,
        envSample.windNed,
        weatherOpen() ? previewConfig : null,
      );
      environmentRenderer.resize(size.width, size.height, window.devicePixelRatio);
    }
    environmentRenderer.render(renderer, scene, rig.active(), rig.mode === "fpv" && flying);
      syncWipHudClearance();
      publishDebug();
    if (preloadDone) document.body.dataset.simReady = "true";
    } catch (error) {
      console.error("Flight frame failed.", error);
      try {
        const state = model.getState();
        envModel.sample(state.time, state.position);
      } catch (recoveryError) {
        console.error("Flight frame recovery failed.", recoveryError);
      }
    } finally {
      requestAnimationFrame(tick);
    }
  };
  window.addEventListener("resize", fitSettingsPanel);
  fitSettingsPanel();
  requestAnimationFrame(tick);

  await reloadWorld();
  if (!flying) setFlying(false);
  else {
    input.setMenuCaptured(false);
    input.setPaused(false);
  }
  syncGoogleToggle();
  await startPreload();

  async function selectAircraft(id: string): Promise<void> {
    aircraft = findAircraft(aircraftCatalog, id);
    showAircraftNote(aircraft);
    scene.remove(visual.root);
    disposeAircraftVisual(visual);
    visual = await loadAircraftVisual(aircraft);
    scene.add(visual.root);
    settings.cameraFovHorizontalDeg = null;
    fillLensSelector(aircraft, 0);
    fillFlightModeSelectors(aircraft, aircraft.physics.control.defaultMode);
    rig.setFlightMode(aircraft.physics.control.defaultMode);
    input.setFlightMode(aircraft.physics.control.defaultMode);
    rig.setConfig(cameraConfig(aircraft, settings));
    rig.setChaseFrame(aircraft.physics.geometry.wheelbaseM);
    syncCameraTiltLimits(aircraft, settings);
    model = createFlightModel(aircraft, flightModelOverride);
    respawn();
  }

  async function reloadWorld(): Promise<void> {
    worldLoading = true;
    const resumeGoogle = googleEnabled && !googleLocked;
    googleEnabled = false;
    googleLayer?.dispose();
    googleLayer = null;
    if (isGeodataWorld(world)) world.setOpenDataVisible(true);
    const keys = resolveMapKeys({
      googleMapsApiKey: settings.googleMapsApiKey,
      cesiumIonToken: settings.cesiumIonToken,
    });
    try {
      const { loadLocationWorld } = await import("./world/worldManager");
      const loaded = await loadLocationWorld(location, keys, { scene, camera: rig.active(), renderer }, world, spawnId);
      world = loaded.world;
      usedFallback = loaded.usedFallback;
      geometryLocationId = usedFallback ? "test-field" : location.id;
      attributionItems = loaded.attributionItems;
      attachEnvironment();
      mapBannerText = loaded.banner ?? "";
      const banner = requireElement("map-banner");
      banner.classList.add("hidden");
      renderAttributions(attributionItems, []);
      rig.setFar(world.kind === "geodata" ? 50000 : 2000);
      syncGoogleToggle();
      respawn();
      if (resumeGoogle) await toggleGoogle(true);
    } finally {
      worldLoading = false;
    }
  }

  function respawn(): void {
    if (!world) return;
    const spawn = world.getSpawnPoints().find((item) => item.id === spawnId) ?? world.getSpawnPoints()[0];
    if (!spawn) return;
    const hit = world.queryCollision(
      { x: spawn.position.x, y: spawn.position.y, z: spawn.position.z - 40 },
      { x: 0, y: 0, z: 1 },
      80,
    );
    const terrain = world.getGroundDown(spawn.position.x, spawn.position.y);
    // A downward hit more than 0.3 m above the terrain is a raised collider, not the promenade.
    const raised = hit !== null && terrain !== null && hit.point.z < terrain - 0.3;
    const ground = raised ? terrain : (hit?.point.z ?? terrain);
    const releaseRest = spawn.id === "pp-malecon-promenade" || spawn.id === "pp-malecon-east" || spawn.id === "pp-malecon-west";
    const pose = {
      position: {
        x: spawn.position.x,
        y: spawn.position.y,
        z:
          ground === null
            ? spawn.position.z
            : releaseRest
              ? ground - 0.15
              : Math.min(spawn.position.z, ground - 0.15),
      },
      yawRad: spawn.yawRad,
    };
    model.init(aircraft, pose);
    const grounded = model as FlightModel & { placeOnGround?: (world: CollisionWorld, spawn: SpawnPose) => void };
    grounded.placeOnGround?.(world, pose);
    homePoint = { ...model.getState().position };
    homeArmed = false;
    tookOff = false;
    osd.setHome(homePoint);
    envModel.reset(currentLocationWeather().seed);
    timeOfDay.setTimeOfDay(timeApi.timeOfDayFromClock(sessionClock.localDate, sessionClock.localHour));
    input.resetFlightState();
    const stepScratch = emptyState();
    loop = new SimulationLoop(model, world, {
      // Match the 0.25 s frame clamp so a slow headless frame still advances real time,
      // while a multi-second stall still drops the excess instead of exploding.
      maxStepsPerFrame: 250,
      afterStep: (state, previous) => {
        if (!world) return state;
        const radius = 0.12;
        const clamped = world.clampToLoadedChunks({
          from: previous.position,
          to: state.position,
          velocity: state.velocity,
          radiusM: radius,
        });
        copyState(stepScratch, state);
        if (clamped.clamped) {
          stepScratch.position.x = clamped.position.x;
          stepScratch.position.y = clamped.position.y;
          stepScratch.position.z = clamped.position.z;
          stepScratch.velocity.x = clamped.velocity.x;
          stepScratch.velocity.y = clamped.velocity.y;
          stepScratch.velocity.z = clamped.velocity.z;
        }
        if (location.id !== RELEASE_PROFILE.locationId || usedFallback) {
          return clamped.clamped ? stepScratch : state;
        }
        const bounded = applyFlightBounds(stepScratch.position, stepScratch.velocity);
        boundaryHint = bounded.warning;
        if (!bounded.clamped) return clamped.clamped ? stepScratch : state;
        stepScratch.position.x = bounded.position.x;
        stepScratch.position.y = bounded.position.y;
        stepScratch.position.z = bounded.position.z;
        stepScratch.velocity.x = bounded.velocity.x;
        stepScratch.velocity.y = bounded.velocity.y;
        stepScratch.velocity.z = bounded.velocity.z;
        return stepScratch;
      },
    });
    loop.syncFromModel();
    osd.resetTimer();
  }

  async function toggleGoogle(forceOn = false): Promise<void> {
    const keys = resolveMapKeys({
      googleMapsApiKey: settings.googleMapsApiKey,
      cesiumIonToken: settings.cesiumIonToken,
    });
    const next = forceOn ? true : !googleEnabled;
    if (!next) {
      googleEnabled = false;
      googleLayer?.hide();
      googleLayer?.dispose();
      googleLayer = null;
      if (isGeodataWorld(world)) world.setOpenDataVisible(true);
      syncGoogleToggle();
      return;
    }
    if (googleLocked) {
      googleEnabled = false;
      showMapBanner(GOOGLE_MESSAGES.load);
      syncGoogleToggle();
      return;
    }
    if (!hasGoogleMapsKey(keys)) {
      googleEnabled = false;
      showMapBanner(GOOGLE_MESSAGES.missingKey);
      syncGoogleToggle();
      return;
    }
    googleEnabled = true;
    const { layer } = await ensureGoogleLayer();
    const result = await layer.enable(location, keys.googleMapsApiKey, {
      scene,
      camera: rig.active(),
      renderer,
    }, true);
    if (!result.ok) {
      if (result.message === GOOGLE_MESSAGES.unsupported) {
        googleEnabled = false;
        googleLayer?.dispose();
        googleLayer = null;
        if (isGeodataWorld(world)) world.setOpenDataVisible(true);
        showMapBanner(GOOGLE_MESSAGES.unsupported);
        syncGoogleToggle();
        return;
      }
      failGoogleLayer(result.message ?? GOOGLE_MESSAGES.load);
      return;
    }
    syncGoogleToggle();
  }

  function failGoogleLayer(message: string): void {
    googleEnabled = false;
    googleLocked = true;
    googleLayer?.dispose();
    googleLayer = null;
    if (isGeodataWorld(world)) world.setOpenDataVisible(true);
    showMapBanner(message);
    syncGoogleToggle();
  }

  function syncGoogleToggle(): void {
    const button = requireElement<HTMLButtonElement>("google-toggle");
    const keys = resolveMapKeys({
      googleMapsApiKey: settings.googleMapsApiKey,
      cesiumIonToken: settings.cesiumIonToken,
    });
    const keyOk = hasGoogleMapsKey(keys);
    const supported = googleSupported(location);
    button.disabled = googleLocked || !keyOk || !supported;
    button.textContent = googleEnabled ? "Open-data map" : "Photorealistic 3D (Google)";
    const hint = document.getElementById("google-key-hint");
    if (hint) {
      hint.textContent = !keyOk
        ? GOOGLE_MESSAGES.missingKey
        : !supported
          ? GOOGLE_MESSAGES.unsupported
          : "Photorealistic 3D stays off until you turn it on.";
    }
  }

  function setFlying(next: boolean): void {
    flying = next;
    document.body.classList.toggle("flying", flying);
    menu.classList.toggle("hidden", flying);
    flightBar.classList.toggle("hidden", !flying);
    syncFlightChrome();
    syncOsdVisibility();
    document.getElementById("wip-preview-hud")?.classList.toggle("hidden", !flying);
    rig.setMode(flying ? "fpv" : "chase");
    syncCameraButton();
    if (!flying) settingsPanel?.hide();
    if (!flying && weatherOpen()) closeWeather(false);
    if (flying && loop) {
      beginFlight(loop);
      last = performance.now();
      paused = false;
      input.setPaused(false);
      input.setMenuCaptured(false);
      resumeCatch = true;
    } else if (!flying) {
      input.setMenuCaptured(true);
    }
  }

  function syncOsdVisibility(): void {
    const show = flying && settings.osdVisible;
    osd.setVisible(show);
    osdRoot.classList.toggle("hidden", !show);
  }

  function syncTrainingOverlay(): void {
    const show = flying && settings.trainingOverlays;
    stickDisplay.classList.toggle("hidden", !show);
    stickDisplay.setAttribute("aria-hidden", show ? "false" : "true");
    if (!show) return;
    const processed = input.getLastProcessed();
    const left = requireElement("stick-left");
    const right = requireElement("stick-right");
    left.style.left = `${50 + (processed?.yaw ?? 0) * 40}%`;
    left.style.top = `${50 - (processed?.throttle ?? 0) * 40}%`;
    right.style.left = `${50 + (processed?.roll ?? 0) * 40}%`;
    right.style.top = `${50 - (processed?.pitch ?? 0) * 40}%`;
  }

  function osdFrame(): HTMLElement {
    return requireElement("goggle-frame");
  }

  function cameraHorizon(cameraRig: CameraRig, frame: HTMLElement): { rollDeg: number; offsetPx: number } {
    const camera = cameraRig.fpv;
    const world = new THREE.Quaternion();
    camera.getWorldQuaternion(world);
    return projectHorizon(world, camera.fov, frame.clientWidth || 1, frame.clientHeight || 1);
  }

  function notLevelHint(manager: InputManager): string {
    const pad = manager.getLastProcessed()?.source === "gamepad";
    const resetName = pad ? "○" : "Backspace";
    return `NOT LEVEL|Aircraft not level — press ${resetName} to reset`;
  }

  function osdHint(hint: string | null): string | null {
    if (hint === "CONNECT CONTROLLER / PRESS ANY BUTTON" || hint === "GAMEPAD API UNAVAILABLE") return null;
    return hint;
  }

  function revealFlightChrome(): void {
    chromeRevealedUntil = performance.now() + 2000;
    lastPointerMs = performance.now();
    syncFlightChrome();
  }

  function syncFlightChrome(): void {
    const fpv = flying && rig.mode === "fpv";
    const armed = input.isArmed();
    const idle = performance.now() - lastPointerMs >= 2000 && performance.now() >= chromeRevealedUntil;
    const hide = fpv && armed && idle && pointerY > 40;
    flightBar.classList.toggle("hidden", !flying || hide);
    document.body.classList.toggle("fpv-chrome-hidden", hide);
    document.body.classList.toggle("fpv-view", fpv);
  }

  function syncOsdSafeTop(flyingNow: boolean): void {
    if (!flyingNow || document.body.classList.contains("fpv-chrome-hidden")) {
      document.documentElement.style.setProperty("--osd-safe-top", "12px");
      return;
    }
    const bar = requireElement("flight-bar");
    const bottom = bar.classList.contains("hidden") ? 12 : bar.getBoundingClientRect().bottom;
    document.documentElement.style.setProperty("--osd-safe-top", `${Math.ceil(bottom + 10)}px`);
  }

  function currentLocationWeather() {
    const presetId = releaseWeatherPresetId(devCatalog, location.id, defaultPresetForLocation(location.id));
    if (!devCatalog) {
      return defaultLocationWeather(presetId, sessionClock.localDate, sessionClock.localHour);
    }
    const saved = weatherSettings.byLocation[location.id];
    if (saved) return saved;
    return defaultLocationWeather(presetId, presetDate(presetId), presetHour(presetId));
  }

  function activeEnvironmentConfig(presetId: string, hour: number) {
    if (!devCatalog) return sliceEnvironmentConfig();
    const hints = locationHints(location.id, usedFallback);
    return configForPreset(presetId, hints.location, hour);
  }

  function currentPresetId(): string {
    return currentLocationWeather().presetId;
  }

  function attachEnvironment(): void {
    if (!world) return;
    const hints = locationHints(location.id, usedFallback);
    const envWorld = environmentWorldFrom(world, location, usedFallback);
    envModel.setWorld(envWorld);
    const weather = currentLocationWeather();
    envModel.setConfig(activeEnvironmentConfig(weather.presetId, weather.localHour));
    envModel.reset(weather.seed);
    environmentRenderer.attachWorld(world, hints.location, hints.timeZone);
    timeOfDay.setTimeOfDay(timeApi.timeOfDayFromClock(
      devCatalog ? weather.localDate : sessionClock.localDate,
      devCatalog ? weather.localHour : sessionClock.localHour,
    ));
    if (!devCatalog) environmentRenderer.applyReleaseLook(PUERTO_PLATA_CALM_SUNNY);
    geometryLocationId = hints.location.id;
  }

  function previewWeather(presetId: string): void {
    const hints = locationHints(location.id, usedFallback);
    previewConfig = configForPreset(presetId, hints.location, presetHour(presetId));
    environmentRenderer.setClock(presetDate(presetId), presetHour(presetId));
  }

  function applyWeather(presetId: string, quality: import("./environment/types").QualityTier, restart: boolean): void {
    const hints = locationHints(location.id, usedFallback);
    const weather = {
      ...currentLocationWeather(),
      presetId,
      localDate: presetDate(presetId),
      localHour: presetHour(presetId),
    };
    weatherSettings.byLocation[location.id] = weather;
    weatherSettings.quality = quality;
    saveWeatherSettings(store, weatherSettings);
    const blend = flying && !restart;
    envModel.setConfig(configForPreset(presetId, hints.location, weather.localHour), { transitionS: blend ? 3 : 0 });
    previewConfig = null;
    environmentRenderer.setQuality(quality);
    environmentRenderer.setClock(weather.localDate, weather.localHour, blend ? { transitionS: 3 } : undefined);
    if (!blend) respawn();
    closeWeather(true);
  }

  async function openWeather(): Promise<void> {
    settingsPanel?.hide();
    paused = true;
    input.setPaused(true);
    input.setMenuCaptured(true);
    input.setMenuSticks(false);
    const panel = await loadWeatherPanel();
    if (!paused) return;
    document.body.classList.add("weather-open");
    document.body.classList.toggle("flying", flying);
    panel.show({
      presetId: currentPresetId(),
      quality: weatherSettings.quality,
      seed: currentLocationWeather().seed,
      localDate: currentLocationWeather().localDate,
      localHour: currentLocationWeather().localHour,
    });
  }

  function cancelWeatherPreview(): void {
    const weather = currentLocationWeather();
    const hints = locationHints(location.id, usedFallback);
    envModel.setConfig(configForPreset(weather.presetId, hints.location, weather.localHour));
    environmentRenderer.setClock(weather.localDate, weather.localHour);
    previewConfig = null;
    if (weatherPanel?.isOpen()) {
      weatherPanel.show({
        presetId: weather.presetId,
        quality: weatherSettings.quality,
        seed: weather.seed,
        localDate: weather.localDate,
        localHour: weather.localHour,
      });
    }
  }

  function closeWeather(applied: boolean): void {
    if (!applied) cancelWeatherPreview();
    weatherPanel?.hide();
    document.body.classList.remove("weather-open");
    previewConfig = null;
    paused = false;
    input.setPaused(false);
    input.setMenuCaptured(false);
    input.setMenuSticks(true);
  }

  function syncWipHudClearance(): void {
    const hud = document.getElementById("wip-preview-hud");
    if (!hud || !flying) return;
    hud.classList.remove("hidden");
    const label = hud.getBoundingClientRect();
    const hits = (rect: DOMRect) =>
      label.width > 0 && rect.width > 0 && label.left < rect.right && label.right > rect.left && label.top < rect.bottom && label.bottom > rect.top;
    const boxes: DOMRect[] = [];
    const osdRoot = document.querySelector("[data-testid=osd]");
    if (osdRoot) {
      for (const child of osdRoot.querySelectorAll("*")) {
        if ((child as HTMLElement).id === "osd-analog-canvas") continue;
        const rect = child.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) boxes.push(rect);
      }
    }
    const canvas = document.querySelector("#osd-analog-canvas");
    if (canvas?.closest(".osd")?.classList.contains("osd-analog")) {
      const origin = canvas.getBoundingClientRect();
      for (const box of osd.analogBoxes()) {
        boxes.push(new DOMRect(origin.left + box.x, origin.top + box.y, box.w, box.h));
      }
    }
    if (boxes.some(hits)) hud.classList.add("hidden");
  }

  function publishDebug(): void {
    const hook = environmentRenderer.debugHook(envModel, paused, envSample.windNed, envSample.density);
    (window as unknown as { __AETHER_DEBUG__?: unknown }).__AETHER_DEBUG__ = {
      ...hook,
      physicsHz: loop?.physicsHz ?? 1000,
      geometryLocationId,
      weatherPresetId: currentPresetId(),
      failsafe: input.isFailsafe(),
      armed: input.isArmed(),
      physicsArmed: loop?.getCurrentState().armed ?? false,
      throttle: input.getLastProcessed()?.throttle ?? 0,
      armBlockReason: input.getArmBlockReason(),
      armFlash,
      crashHint: model.getCrashHint?.() ?? null,
      speedMps: osd.displayedSpeedMps(),
      position: loop ? { ...loop.getInterpolatedState().position } : null,
      velocity: loop ? { ...loop.getInterpolatedState().velocity } : null,
      flying,
      simTimeS: loop ? loop.getCurrentState().time : 0,
      envTimeS: envModel.state.timeS,
      baseUrl: appBaseUrl(),
      versionUrl: assetUrl("/version.json"),
    };
  }

  const sampleFlightInputs = () => {
    const command = input.sample(PHYSICS_DT);
    return {
      throttle: command.throttle,
      roll: command.roll,
      pitch: command.pitch,
      yaw: command.yaw,
      armed: input.isArmed(),
      environment: envModel,
    };
  };
  (window as unknown as {
    __AETHER_TEST__?: {
      advance: (seconds: number) => number;
      setArmed: (armed: boolean) => void;
      setFailsafe: (lost: boolean) => void;
      setBatterySoc: (soc: number) => void;
      setOsdLook: (look: "dji" | "analog") => void;
      setPaused: (next: boolean) => void;
      setRenderFrozen: (next: boolean) => void;
      setFlightMode: (mode: string) => void;
      resetPose: () => void;
      analogBoxes: () => { id: string; x: number; y: number; w: number; h: number }[];
      displayedSpeedMps: () => number;
      analogGlyphWidth: () => number;
      analogGridShown: () => boolean;
      setAnalogGrid: (visible: boolean) => void;
      attitude: () => { pitchDeg: number; rollDeg: number } | null;
      setBodyAttitude: (pitchDeg: number, rollDeg: number) => void;
      setWorldReadyHold: (hold: boolean) => void;
      osdHorizon: () => { offsetPx: number; rollDeg: number };
      cameraHorizon: () => { offsetPx: number; rollDeg: number };
    };
  }).__AETHER_TEST__ = {
    advance(seconds: number): number {
      if (!loop || !world || !flying || paused) return envModel.state.timeS;
      let left = Math.max(0, seconds);
      while (left > 1e-9) {
        const slice = Math.min(left, loop.maxStepsPerFrame * PHYSICS_DT);
        loop.advance(slice, sampleFlightInputs);
        left -= slice;
      }
      return envModel.state.timeS;
    },
    setArmed(armed: boolean) {
      if (armed) input.forceArm();
      else input.setArmed(false);
    },
    setFailsafe(lost: boolean) {
      forcedSignalLoss = lost;
      if (lost) input.forceFailsafe();
      else input.clearFailsafe();
    },
    setPaused(next: boolean) {
      paused = next;
      input.setPaused(next);
    },
    setRenderFrozen(next: boolean) {
      renderFrozen = next;
    },
    setFlightMode(mode: string) {
      applyFlightMode(mode);
    },
    setWorldReadyHold(hold: boolean) {
      worldReadyHold = hold;
    },
    setBodyAttitude(pitchDeg: number, rollDeg: number) {
      const sim = (model as FlightModel & { getSimulator?: AetherPhysicsV1Model["getSimulator"] }).getSimulator?.();
      if (!sim) return;
      const yaw = attitudeFromQuat(sim.body.s.q).yawRad;
      sim.body.s.q = qFromEuler((rollDeg * Math.PI) / 180, (pitchDeg * Math.PI) / 180, yaw);
      sim.body.s.w = { x: 0, y: 0, z: 0 };
      loop?.syncFromModel();
    },
    osdHorizon() {
      const horizon = document.getElementById("osd-horizon");
      const transform = horizon?.style.transform ?? "";
      return {
        offsetPx: Number((transform.match(/translateY\(([-\d.]+)px\)/) || [])[1] ?? NaN),
        rollDeg: Number((transform.match(/rotate\(([-\d.]+)deg\)/) || [])[1] ?? NaN),
      };
    },
    cameraHorizon() {
      return cameraHorizon(rig, osdFrame());
    },
    resetPose() {
      respawn();
      osd.resetTimer();
    },
    setBatterySoc(soc: number) {
      const detailed = model as FlightModel & { getSimulator?: AetherPhysicsV1Model["getSimulator"] };
      const sim = detailed.getSimulator?.();
      if (sim) sim.battery.soc = Math.min(1, Math.max(0, soc));
    },
    analogBoxes() {
      return osd.analogBoxes();
    },
    displayedSpeedMps() {
      return osd.displayedSpeedMps();
    },
    analogGlyphWidth() {
      return osd.analogGlyphWidth();
    },
    analogGridShown() {
      return osd.analogGridShown();
    },
    setAnalogGrid(visible: boolean) {
      osd.setAnalogGrid(visible);
    },
    attitude() {
      if (!loop) return null;
      const q = loop.getInterpolatedState().orientation;
      const attitude = attitudeFromQuat(q);
      return { pitchDeg: attitude.pitchDeg, rollDeg: attitude.rollDeg };
    },
    setOsdLook(look: "dji" | "analog") {
      settings.osdLook = look;
      saveSettings(store, settings);
      settingsPanel.setSettings(settings);
    },
  };

  function syncCameraButton(): void {
    requireElement("camera-toggle").textContent = rig.mode === "fpv" ? "Chase cam" : "FPV cam";
  }

  function showMapBanner(message: string): void {
    mapBannerText = message;
    const banner = requireElement("map-banner");
    banner.textContent = message;
    banner.classList.remove("hidden");
  }

  function fitSettingsPanel(): void {
    const panel = requireElement("settings-panel");
    const height = `${window.innerHeight}px`;
    panel.style.maxHeight = height;
    panel.style.height = height;
    panel.style.top = "0px";
  }

}

let renderedAttributionKey = "";

function attributionKey(items: Attribution[]): string {
  return items
    .map((item) => (item.type === "image" ? `image:${item.url}:${item.alt}` : `text:${item.text}`))
    .join("|");
}

function renderAttributions(open: Attribution[], google: Attribution[]): void {
  const host = requireElement("attribution");
  const items = [...open, ...google];
  const key = attributionKey(items);
  if (key === renderedAttributionKey) return;
  renderedAttributionKey = key;
  const wasOpen = host.classList.contains("open");
  host.replaceChildren();
  if (items.length === 0) {
    host.classList.add("hidden");
    host.classList.remove("open");
    return;
  }
  host.classList.remove("hidden");
  host.classList.toggle("open", wasOpen);
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "attribution-toggle";
  toggle.dataset.testid = "attribution-toggle";
  toggle.setAttribute("aria-label", "Map attribution");
  toggle.setAttribute("aria-expanded", wasOpen ? "true" : "false");
  toggle.textContent = "i";
  toggle.addEventListener("click", (event) => {
    event.stopPropagation();
    const open = host.classList.toggle("open");
    toggle.setAttribute("aria-expanded", open ? "true" : "false");
  });
  const detail = document.createElement("div");
  detail.className = "attribution-detail";
  for (const item of items) {
    if (item.type === "image") {
      const img = document.createElement("img");
      img.src = assetUrl(item.url);
      img.alt = item.alt;
      img.height = 18;
      detail.append(img);
      host.append(img.cloneNode(true));
    } else {
      const span = document.createElement("span");
      span.textContent = item.text;
      detail.append(span);
      detail.append(document.createTextNode(" · "));
    }
  }
  host.append(toggle, detail);
}

function fillSelectors(
  aircraftCatalog: AircraftCatalog,
  locationsCatalog: LocationsCatalog,
  settings: InputSettings,
  spawnId: string,
  devCatalog: boolean,
): void {
  const aircraftSelect = requireElement<HTMLSelectElement>("aircraft-selector");
  const locationSelect = requireElement<HTMLSelectElement>("location-selector");
  aircraftSelect.replaceChildren();
  const aircraftChoices = devCatalog ? selectableAircraft(aircraftCatalog) : visibleAircraft(aircraftCatalog, false);
  for (const craft of aircraftChoices) {
    const option = document.createElement("option");
    option.value = craft.id;
    option.textContent = craft.mainLineup ? craft.name : `${craft.name} · more`;
    aircraftSelect.append(option);
  }
  locationSelect.replaceChildren();
  for (const item of visibleLocations(locationsCatalog, devCatalog)) {
    const option = document.createElement("option");
    option.value = item.id;
    option.textContent = item.id === RELEASE_PROFILE.locationId && !devCatalog ? RELEASE_PROFILE.locationLabel : item.name;
    locationSelect.append(option);
  }
  aircraftSelect.value = settings.selectedAircraftId;
  locationSelect.value = settings.selectedLocationId;
  fillSpawnSelector(findLocation({ ...locationsCatalog, locations: visibleLocations(locationsCatalog, devCatalog) }, settings.selectedLocationId), spawnId);
}

function fillSpawnSelector(location: LocationDefinition, spawnId: string): void {
  const spawnSelect = requireElement<HTMLSelectElement>("spawn-selector");
  spawnSelect.replaceChildren();
  for (const spawn of location.spawns) {
    const option = document.createElement("option");
    option.value = spawn.id;
    option.textContent = spawn.name;
    spawnSelect.append(option);
  }
  spawnSelect.value = resolveSpawn(location, spawnId).id;
}

function fillFlightModeSelectors(aircraft: AircraftDefinition, selected: string): void {
  const modes = selectableFlightModes(aircraft);
  for (const id of ["flight-mode-selector", "flight-mode-selector-flight", "menu-flight-mode"]) {
    const select = document.getElementById(id);
    if (!(select instanceof HTMLSelectElement)) continue;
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

function catalogHoverCurrentA(aircraft: AircraftDefinition): number {
  const derived = aircraft as AircraftDefinition & {
    derived?: { hoverCalibration?: { hoverElectricalPowerW?: number } };
    specs?: { battery?: { nominalVoltageV?: number } };
    referenceSpecs?: { hoverTimeMin?: { value?: number | null } };
  };
  const powerW = derived.derived?.hoverCalibration?.hoverElectricalPowerW;
  const volts = derived.specs?.battery?.nominalVoltageV ?? aircraft.physics.battery.cells * 3.7;
  if (powerW && powerW > 0 && volts > 0) return powerW / volts;
  const hoverMin = derived.referenceSpecs?.hoverTimeMin?.value;
  const usableMah = aircraft.physics.battery.capacityMah * aircraft.physics.battery.usableFraction;
  if (hoverMin && hoverMin > 0) return usableMah / (hoverMin / 60) / 1000;
  return usableMah / (16 / 60) / 1000;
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
  devCatalog: boolean,
): InputSettings {
  const next = { ...settings };
  if (!devCatalog) {
    next.selectedAircraftId = RELEASE_PROFILE.aircraftId;
    next.selectedLocationId = RELEASE_PROFILE.locationId;
    return next;
  }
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

function isGeodataWorld(world: World | null): world is GeodataWorld {
  return world?.kind === "geodata";
}

function syncCameraTiltLimits(aircraft: AircraftDefinition, settings?: InputSettings): void {
  const mount = cameraMountOf(aircraft);
  const input = requireElement<HTMLInputElement>("cam-uptilt");
  input.min = String(mount.minTiltDeg ?? aircraft.camera.minTiltDeg);
  input.max = String(mount.maxTiltDeg ?? aircraft.camera.maxTiltDeg);
  const tilt = settings?.cameraUptiltDeg ?? mount.defaultUpTiltDeg ?? aircraft.camera.uptiltDeg;
  input.value = String(tilt);
  const menuTilt = document.getElementById("menu-cam-tilt");
  if (menuTilt instanceof HTMLInputElement) {
    menuTilt.min = input.min;
    menuTilt.max = input.max;
    menuTilt.value = input.value;
  }
}

/** Dev-only screenshot camera. Ignored unless `?dev=1&cam=free`. */
function applyFreeCamera(camera: THREE.Camera): void {
  if (!devCatalogFlag()) return;
  const params = new URLSearchParams(window.location.search);
  if (params.get("cam") !== "free") return;
  const north = Number(params.get("n"));
  const east = Number(params.get("e"));
  const agl = Number(params.get("agl"));
  const heading = Number(params.get("heading") ?? "305");
  const pitch = Number(params.get("pitch") ?? "-18");
  if (![north, east, agl, heading, pitch].every(Number.isFinite)) return;
  const down = 9.5 - agl;
  camera.position.copy(nedToRender({ x: north, y: east, z: down }));
  const yaw = (heading * Math.PI) / 180;
  const pitchRad = (pitch * Math.PI) / 180;
  const look = nedToRender({
    x: north + Math.cos(yaw) * Math.cos(pitchRad) * 40,
    y: east + Math.sin(yaw) * Math.cos(pitchRad) * 40,
    z: down - Math.sin(pitchRad) * 40,
  });
  camera.up.set(0, 1, 0);
  camera.lookAt(look);
}

function devCatalogFlag(): boolean {
  return new URLSearchParams(window.location.search).get("dev") === "1";
}

function cameraConfig(aircraft: AircraftDefinition, settings: InputSettings) {
  return cameraConfigFromMount(
    aircraft,
    settings.cameraUptiltDeg,
    settings.cameraFovHorizontalDeg,
    aircraft.physics.geometry.wheelbaseM,
  );
}
