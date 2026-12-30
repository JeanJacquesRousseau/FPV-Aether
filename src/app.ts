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
import type { FlightModel } from "./physics/types";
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
import { FailsafeRthController } from "./sim/failsafeRth";
import { LinkQualityTracker, type LinkQualitySample } from "./sim/linkQuality";
import { PHYSICS_DT, SimulationLoop } from "./sim/loop";
import { requireElement } from "./ui/dom";
import { DebugOverlay } from "./ui/debugOverlay";
import { nextFlightMode, selectableFlightModes } from "./ui/flightModes";
import { Osd } from "./ui/osd";
import { attitudeFromQuat } from "./ui/osd/attitude";
import { qFromEuler } from "./physics/ref/math";
import { projectHorizon } from "./ui/osd/horizon";
import { SettingsPanel } from "./ui/settingsPanel";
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
import { BUILD_SHA } from "./buildInfo";
import { appBaseUrl, assetUrl } from "./assetUrl";

export async function startApp(): Promise<void> {
  const canvas = requireElement<HTMLCanvasElement>("sim-canvas");
  const renderer = createRenderer(canvas);
  const scene = new THREE.Scene();
  const { EnvironmentRenderer } = await import("./render/environment/environmentRenderer");
  const environmentRenderer = new EnvironmentRenderer({ scene, renderer });

  const [aircraftCatalog, locationsCatalog] = await Promise.all([
    loadAircraftCatalog(),
    loadLocationsCatalog(),
  ]);
  const devCatalog = isDevCatalogEnabled();
  const sliceLocations = visibleLocations(locationsCatalog, devCatalog);

  const storage = createSettingsStore();
  const store = storage.store;
  let settings = loadSettings(store);
  settings = ensureSelections(settings, aircraftCatalog, locationsCatalog, devCatalog);
  saveSettings(store, settings);

  const input = new InputManager(settings, window, { store });
  const osd = new Osd();
  const debug = new DebugOverlay();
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
  let spawnId = location.defaultSpawnId;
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
  let forcedLinkQuality: number | null = null;
  let forcedVideoQuality: number | null = null;
  const testMode = new URLSearchParams(window.location.search).get("test") === "1";
  let renderFrozen = false;
  const linkTracker = new LinkQualityTracker();
  const failsafeRth = new FailsafeRthController();
  let lastLink: LinkQualitySample = linkTracker.snapshot();
  let lastLinkSimTime = -1;
  let lastFailsafePrompt: "lost-rth" | "rth-cancel" | "hover" | "land" | null = null;
  let rthSavedMode: string | null = null;
  let lastFailsafeArmed = false;
  const flightRoute: { x: number; y: number; z: number }[] = [];
  let flying = false;
  let paused = false;
  let notLevelPrompt = false;
  let boundaryHint: string | null = null;
  let weatherSettings = loadWeatherSettings(store);
  if (!weatherSettings.quality) weatherSettings = defaultWeatherSettings();
  const envSample = createEnvironmentSample();
  let envModel = new EnvironmentModel();
  let usedFallback = false;
  let geometryLocationId = location.id;
  let previewConfig: import("./environment/types").EnvironmentConfig | null = null;
  let worldLoading = false;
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
  const timeSlider = document.getElementById("slice-time") as HTMLInputElement | null;
  if (timeRow) timeRow.classList.toggle("hidden", devCatalog);
  timeSlider?.addEventListener("input", () => {
    if (devCatalog || !timeSlider) return;
    environmentRenderer.setClock(RELEASE_PROFILE.localDate, Number(timeSlider.value));
  });
  fillLensSelector(aircraft, 0);
  fillFlightModeSelectors(aircraft, aircraft.physics.control.defaultMode);
  rig.setFlightMode(aircraft.physics.control.defaultMode);
  input.setFlightMode(aircraft.physics.control.defaultMode);
  input.setCentredHover(!devCatalog, 0.5822);
  syncCameraTiltLimits(aircraft, settings);
  showAircraftNote(aircraft);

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
  requireElement("debug-toggle").addEventListener("click", () => debug.toggle());
  requireElement("camera-toggle").addEventListener("click", () => {
    rig.toggle();
    syncCameraButton();
  });
  requireElement("fly-button").addEventListener("click", () => setFlying(true));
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
  window.addEventListener("keydown", (event) => {
    if (event.code === "Escape") revealFlightChrome();
    if (event.code !== "Escape") keyboardActive = true;
  });

  await reloadWorld();
  setFlying(false);
  syncGoogleToggle();

  let last = performance.now();
  const tick = (now: number) => {
    if (renderFrozen) {
      // Keep the input sample clock alive so a screenshot freeze is not treated as RX loss.
      input.sample(PHYSICS_DT);
      requestAnimationFrame(tick);
      return;
    }
    try {
    // A stall or hidden tab must not dump seconds of physics into one frame.
    const frameDt = Math.min(0.25, (now - last) / 1000);
    last = now;
    const size = resizeRenderer(renderer, canvas);
    rig.setAspect(size.aspect);
    fitSettingsPanel();
    syncOsdSafeTop(flying);

    const menuNav = input.pollMenu(now);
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
    } else if (loop && world) {
      const preview = loop.getInterpolatedState();
      const worldReady =
        world.isCollisionReady(preview.position) &&
        world.getGroundDown(preview.position.x, preview.position.y) !== null;
      if (!paused && shouldAdvanceFlight(flying, worldReady)) {
        loop.advance(frameDt, sampleFlightInputs);
      } else {
        input.sample(PHYSICS_DT);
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
      if (events.debugToggle && devCatalog) debug.toggle();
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
      if (crashed) input.setArmed(false);
      if ((model as FlightModel & { refusedArmNotLevel?: () => boolean }).refusedArmNotLevel?.()) {
        input.setArmed(false);
        notLevelPrompt = true;
      } else if (tiltNow <= 25) {
        notLevelPrompt = false;
      }

      const state = loop.getInterpolatedState();
      if (state.armed && !homeArmed) {
        homePoint = { ...state.position };
        osd.setHome(homePoint);
        homeArmed = true;
        tookOff = false;
      }
      if (!state.armed) {
        homeArmed = false;
        tookOff = false;
      } else if (homeArmed && !tookOff && !state.onGround && homePoint.z - state.position.z > 0.4) {
        homePoint = { ...state.position };
        osd.setHome(homePoint);
        tookOff = true;
      }
      visual.root.visible = rig.mode === "chase";
      updateAircraftVisual(
        visual,
        {
          armed: state.armed,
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
          hint: notLevelPrompt
            ? notLevelHint(input)
            : osdHint(model.getCrashHint?.() ?? boundaryHint ?? input.getOsdHint()),
          horizon: cameraHorizon(rig, osdFrame()),
          signalLost: forcedSignalLoss || lastLink.lost || input.isPadLost(),
          weakSignal: lastLink.weak && !lastLink.lost && !input.isPadLost(),
          controllerDisconnected: input.isPadLost(),
          controllerReconnected: (input.consumeReconnectPrompt() || input.isThrottleGated()) && !input.isPadLost(),
          rthCancelHint: lastFailsafePrompt === "rth-cancel" ? rthCancelPrompt(input) : null,
          failsafeHover: lastFailsafePrompt === "hover",
          linkBars: lastLink.bars,
          videoBars: lastLink.videoBars,
          linkQuality: lastLink.quality,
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
      const hint = input.getOsdHint();
      const processed = input.getLastProcessed();
      if (processed?.keyboardActive) keyboardActive = true;
      const reconnectPrompt = hint === "CONNECT CONTROLLER / PRESS ANY BUTTON";
      const showConnect =
        reconnectPrompt &&
        flying &&
        !settingsOpen &&
        !input.isArmed() &&
        !keyboardActive;
      if (showConnect) {
        inputHint.textContent = "Connect controller";
        inputHint.classList.remove("hidden");
      } else if (hint && !reconnectPrompt && !hideBanners) {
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
      debug.update(input.getLastProcessed(), loop.getStats(), telemetry);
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

    const pose = loop ? loop.getInterpolatedState() : null;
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
    publishDebug();
    document.body.dataset.simReady = "true";
    } catch (error) {
      console.error("Flight frame failed; recovering so the page keeps running.", error);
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
  requestAnimationFrame(tick);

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
    homePoint = { ...pose.position };
    homeArmed = false;
    tookOff = false;
    osd.setHome(homePoint);
    linkTracker.reset();
    failsafeRth.reset();
    lastLink = linkTracker.snapshot();
    lastLinkSimTime = -1;
    lastFailsafePrompt = null;
    forcedLinkQuality = null;
    forcedSignalLoss = false;
    rthSavedMode = null;
    envModel.reset(currentLocationWeather().seed);
    const weather = currentLocationWeather();
    environmentRenderer.setClock(weather.localDate, weather.localHour);
    input.resetFlightState();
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
        const next = clamped.clamped
          ? { ...state, position: clamped.position, velocity: clamped.velocity }
          : state;
        if (location.id !== RELEASE_PROFILE.locationId || usedFallback) return next;
        const bounded = applyFlightBounds(next.position, next.velocity);
        boundaryHint = bounded.warning;
        if (!bounded.clamped) return next;
        return { ...next, position: bounded.position, velocity: bounded.velocity };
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
          : "Photorealistic 3D stays off until you turn it on. Collision always uses open data.";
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

  function rthCancelPrompt(manager: InputManager): string {
    const pad = manager.getLastProcessed()?.source === "gamepad";
    return pad ? "Signal restored — press △ to cancel RTH" : "Signal restored — press G to cancel RTH";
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
      return defaultLocationWeather(presetId, RELEASE_PROFILE.localDate, RELEASE_PROFILE.localHour);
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
    environmentRenderer.setClock(weather.localDate, weather.localHour);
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

  function publishDebug(): void {
    const hook = environmentRenderer.debugHook(envModel, paused, envSample.windNed, envSample.density);
    (window as unknown as { __AETHER_DEBUG__?: unknown }).__AETHER_DEBUG__ = {
      ...hook,
      physicsHz: loop?.physicsHz ?? 1000,
      geometryLocationId,
      weatherPresetId: currentPresetId(),
      failsafe: input.isFailsafe(),
      linkQuality: lastLink.quality,
      linkBars: lastLink.bars,
      linkLost: lastLink.lost,
      rthActive: failsafeRth.isActive() || lastFailsafeArmed,
      failsafePhase: failsafeRth.phase,
      armed: input.isArmed(),
      armBlockReason: input.getArmBlockReason(),
      crashHint: model.getCrashHint?.() ?? null,
      position: loop ? { ...loop.getInterpolatedState().position } : null,
      flying,
      simTimeS: loop ? loop.getCurrentState().time : 0,
      envTimeS: envModel.state.timeS,
      baseUrl: appBaseUrl(),
      versionUrl: assetUrl("/version.json"),
    };
  }

  const sampleFlightInputs = () => {
    const command = input.sample(PHYSICS_DT);
    const state = model.getState();
    if (state.armed) {
      const last = flightRoute[flightRoute.length - 1];
      if (!last || Math.hypot(state.position.x - last.x, state.position.y - last.y, state.position.z - last.z) > 2) {
        flightRoute.push({ ...state.position });
        if (flightRoute.length > 400) flightRoute.shift();
      }
    }
    const dtLink = lastLinkSimTime < 0 ? 0.02 : Math.max(PHYSICS_DT, state.time - lastLinkSimTime);
    if (lastLinkSimTime < 0 || state.time - lastLinkSimTime >= 0.02) {
      lastLink = linkTracker.step({
        craft: state.position,
        home: homePoint,
        region: settings.radioRegion,
        world,
        dt: dtLink,
        forcedQuality: forcedLinkQuality,
        forcedVideoQuality,
      });
      lastLinkSimTime = state.time;
    }
    const rthPressed = command.rthPressed;
    const failsafe = failsafeRth.step({
      dt: PHYSICS_DT,
      armed: input.isArmed(),
      homeRecorded: homeArmed || tookOff,
      gpsAvailable: settings.gpsAvailable,
      linkLost: lastLink.lost || forcedSignalLoss || input.isPadLost(),
      linkRestored: !(lastLink.lost || forcedSignalLoss || input.isPadLost()),
      rthPressed: rthPressed && !(lastLink.lost || input.isPadLost()),
      rthHeldS: command.rthHeldS,
      flightMode: model.getFlightMode?.() ?? aircraft.physics.control.defaultMode,
      signalLostAction: settings.signalLostAction,
      rthAltitudeM: settings.rthAltitudeM,
      state,
      home: homePoint,
      route: flightRoute,
      world,
    });
    lastFailsafePrompt = failsafe.prompt;
    lastFailsafeArmed = failsafe.rthActive || failsafe.hoverActive;
    if (failsafe.switchToNormal) {
      if (!rthSavedMode) rthSavedMode = model.getFlightMode?.() ?? "acro";
      model.setFlightMode?.("normal");
      input.setFlightMode("normal");
    } else if (rthSavedMode && !failsafe.rthActive && !failsafe.hoverActive) {
      model.setFlightMode?.(rthSavedMode);
      input.setFlightMode(rthSavedMode);
      rthSavedMode = null;
    }
    if (failsafe.disarm) input.setArmed(false);
    if (failsafe.override) {
      return {
        throttle: failsafe.override.throttle,
        roll: failsafe.override.roll,
        pitch: failsafe.override.pitch,
        yaw: failsafe.override.yaw,
        armed: failsafe.override.armed && !failsafe.disarm,
        environment: envModel,
      };
    }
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
      setLinkQuality: (quality: number | null) => void;
      setQuality: (next: { rc: number; video: number } | null) => void;
      snapshot: () => unknown;
      losCost: () => { ms: number; raycasts: number };
      losFixtures: () => unknown;
      getLink: () => LinkQualitySample;
      setBatterySoc: (soc: number) => void;
      setOsdLook: (look: "dji" | "analog") => void;
      setPaused: (next: boolean) => void;
      setRenderFrozen: (next: boolean) => void;
      setFlightMode: (mode: string) => void;
      resetPose: () => void;
      analogBoxes: () => { id: string; x: number; y: number; w: number; h: number }[];
      analogGlyphWidth: () => number;
      analogGridShown: () => boolean;
      setAnalogGrid: (visible: boolean) => void;
      attitude: () => { pitchDeg: number; rollDeg: number } | null;
      setBodyAttitude: (pitchDeg: number, rollDeg: number) => void;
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
      forcedLinkQuality = lost ? 0 : null;
      if (!lost) {
        input.clearFailsafe();
        failsafeRth.reset();
        linkTracker.reset();
        lastLink = linkTracker.snapshot();
      }
    },
    setLinkQuality(quality: number | null) {
      forcedLinkQuality = quality;
      forcedSignalLoss = quality !== null && quality < 0.08;
    },
    setQuality(next: { rc: number; video: number } | null) {
      if (!testMode) return;
      forcedLinkQuality = next ? next.rc : null;
      forcedVideoQuality = next ? next.video : null;
      forcedSignalLoss = next !== null && next.rc < 0.08;
    },
    snapshot() {
      const state = model.getState();
      return {
        position: state.position,
        home: homePoint,
        link: lastLink,
        padLost: input.isPadLost(),
        failsafe: failsafeRth.phase,
        armed: input.isArmed(),
      };
    },
    losCost() {
      return { ms: linkTracker.lastLosMs, raycasts: linkTracker.lastRaycasts };
    },
    losFixtures() {
      return {
        building: { blocked: { north: -40, east: 80, agl: 8 }, clear: { north: -20, east: 40, agl: 40 } },
        fort: { blocked: { north: -90, east: 10, agl: 6 }, clear: { north: -20, east: 10, agl: 40 } },
        terrain: { blocked: { north: -200, east: 400, agl: 2 }, clear: { north: -200, east: 400, agl: 40 } },
      };
    },
    getLink() {
      return lastLink;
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
  const testHooks = (window as unknown as { __AETHER_TEST__?: Record<string, unknown> }).__AETHER_TEST__;
  (window as unknown as { __aetherTest?: unknown }).__aetherTest = testHooks;
  if (testMode && testHooks) {
    const linkTest = { version: 1, ...testHooks };
    (window as unknown as { __AETHER_LINK_TEST__?: unknown }).__AETHER_LINK_TEST__ = linkTest;
    (window as unknown as { __AETHER_TEST__?: unknown }).__AETHER_TEST__ = linkTest;
  }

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

  window.addEventListener("resize", fitSettingsPanel);
  fitSettingsPanel();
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
