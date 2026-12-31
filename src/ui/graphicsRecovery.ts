/** WebGL2 failure and context-loss panels. The canvas stays covered until the user reloads or resumes. */

export type GraphicsPanelKind = "unavailable" | "lost" | "restored";

const COPY: Record<GraphicsPanelKind, { title: string; body: string }> = {
  unavailable: {
    title: "WebGL2 is unavailable",
    body: "Aether FPV needs WebGL2. Turn on hardware acceleration in the browser settings, update the graphics driver, then reload. A remote desktop or a browser with acceleration disabled cannot start the flight view.",
  },
  lost: {
    title: "Graphics context lost",
    body: "The graphics context was lost, so the flight view is paused. Reload to restore the scene.",
  },
  restored: {
    title: "Graphics context restored",
    body: "The graphics context is back. Resume if the view looks right, or reload to rebuild the scene.",
  },
};

export function showGraphicsPanel(kind: GraphicsPanelKind, actions: { onReload: () => void; onResume?: () => void }): void {
  const panel = document.getElementById("graphics-panel");
  const title = document.getElementById("graphics-title");
  const body = document.getElementById("graphics-body");
  const reload = document.getElementById("graphics-reload");
  const resume = document.getElementById("graphics-resume");
  if (!panel || !title || !body || !reload || !resume) return;
  const copy = COPY[kind];
  title.textContent = copy.title;
  body.textContent = copy.body;
  panel.dataset.kind = kind;
  panel.classList.remove("hidden");
  panel.hidden = false;
  resume.classList.toggle("hidden", kind !== "restored");
  reload.onclick = actions.onReload;
  resume.onclick = () => {
    panel.classList.add("hidden");
    panel.hidden = true;
    actions.onResume?.();
  };
  (kind === "restored" ? resume : reload).focus();
}

export function installContextRecovery(
  canvas: HTMLCanvasElement,
  hooks: { pause: () => void; resume: () => void },
): void {
  canvas.addEventListener("webglcontextlost", (event) => {
    event.preventDefault();
    hooks.pause();
    showGraphicsPanel("lost", { onReload: () => window.location.reload() });
  });
  canvas.addEventListener("webglcontextrestored", () => {
    showGraphicsPanel("restored", {
      onReload: () => window.location.reload(),
      onResume: hooks.resume,
    });
  });
}

export function webgl2Available(canvas: HTMLCanvasElement): boolean {
  try {
    return canvas.getContext("webgl2") !== null;
  } catch {
    return false;
  }
}
