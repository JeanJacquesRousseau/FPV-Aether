import "./styles.css";
import { startApp } from "./app";

const canvas = document.getElementById("sim-canvas");
const graphicsHooks = () => (window as unknown as { __aetherGraphics?: { pause: () => void; resume: () => void } }).__aetherGraphics;
const recovery = import("./ui/graphicsRecovery");

void recovery.then(({ installContextRecovery, showGraphicsPanel, webgl2Available }) => {
  if (canvas instanceof HTMLCanvasElement && !webgl2Available(canvas)) {
    (window as unknown as { __aetherBoot?: { hide: () => void } }).__aetherBoot?.hide();
    showGraphicsPanel("unavailable", { onReload: () => window.location.reload() });
    return;
  }
  if (canvas instanceof HTMLCanvasElement) {
    installContextRecovery(canvas, {
      pause: () => graphicsHooks()?.pause(),
      resume: () => graphicsHooks()?.resume(),
    });
  }
  void startApp().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "Failed to start Aether FPV";
    const banner = document.getElementById("map-banner");
    if (banner) {
      banner.textContent = message;
      banner.classList.remove("hidden");
    }
    console.error(message);
  });
});
