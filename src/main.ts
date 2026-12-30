import "./styles.css";
import { startApp } from "./app";

startApp().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Failed to start Aether FPV";
  const banner = document.getElementById("map-banner");
  if (banner) {
    banner.textContent = message;
    banner.classList.remove("hidden");
  }
  console.error(message);
});
