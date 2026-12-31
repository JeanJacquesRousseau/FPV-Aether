export const PRELOAD_STAGES = [
  "map",
  "art",
  "aircraft",
  "textures",
  "shaders",
  "warmup",
  "physics",
] as const;

export type PreloadStage = (typeof PRELOAD_STAGES)[number];

export interface PreloadSnapshot {
  stage: PreloadStage | "done";
  label: string;
  percent: number;
  done: boolean;
}

const STAGE_LABEL: Record<PreloadStage, string> = {
  map: "Map",
  art: "Malecón art",
  aircraft: "Aircraft",
  textures: "Textures",
  shaders: "Shaders",
  warmup: "Warm-up",
  physics: "Physics",
};

export function preloadLabel(stage: PreloadStage | "done", percent: number): string {
  if (stage === "done") return "Ready";
  return `${STAGE_LABEL[stage]} ${Math.max(0, Math.min(100, Math.round(percent)))}%`;
}

/** Labels on the branded loader. */
export function bootStageLabel(stage: PreloadStage | "done"): string {
  if (stage === "done") return "Ready";
  if (stage === "physics") return "Warming physics";
  if (stage === "shaders" || stage === "warmup") return "Compiling graphics";
  return "Downloading map";
}

export function armingPrompt(snapshot: PreloadSnapshot): string | null {
  if (snapshot.done) return null;
  return `Loading… ${Math.max(0, Math.min(99, Math.round(snapshot.percent)))}%`;
}

export function canArm(snapshot: PreloadSnapshot): boolean {
  return snapshot.done;
}

/** Percent is the completed stage weight plus the current stage fraction. */
export function stagePercent(stageIndex: number, stageCount: number, fraction: number): number {
  if (stageCount <= 0) return 100;
  const clamped = Math.max(0, Math.min(1, fraction));
  return ((stageIndex + clamped) / stageCount) * 100;
}

export class PreloadSession {
  private stageIndex = 0;
  private fraction = 0;
  private finished = false;

  snapshot(): PreloadSnapshot {
    if (this.finished) return { stage: "done", label: "Ready", percent: 100, done: true };
    const stage = PRELOAD_STAGES[this.stageIndex] ?? "physics";
    const percent = stagePercent(this.stageIndex, PRELOAD_STAGES.length, this.fraction);
    return { stage, label: preloadLabel(stage, percent), percent, done: false };
  }

  begin(stage: PreloadStage): void {
    const index = PRELOAD_STAGES.indexOf(stage);
    if (index < 0) return;
    this.stageIndex = index;
    this.fraction = 0;
    this.finished = false;
  }

  advance(fraction: number): void {
    this.fraction = Math.max(0, Math.min(1, fraction));
  }

  complete(): void {
    this.finished = true;
    this.fraction = 1;
    this.stageIndex = PRELOAD_STAGES.length;
  }
}
