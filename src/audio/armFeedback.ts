/** Procedural arm/disarm motor chirps. No audio assets. */

let context: AudioContext | null = null;
let unlocked = false;

function audioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    if (!context) context = new Ctor();
    return context;
  } catch {
    return null;
  }
}

function resumeContext(ctx: AudioContext): void {
  if (ctx.state !== "suspended") return;
  try {
    void ctx.resume().catch(() => undefined);
  } catch {
    // Autoplay policy can reject resume before a user gesture.
  }
}

/** Call from the first user gesture so the context can start. */
export function unlockArmAudio(): void {
  const ctx = audioContext();
  if (!ctx) return;
  unlocked = true;
  resumeContext(ctx);
}

function tone(ctx: AudioContext, startHz: number, endHz: number, durationS: number, gain: number): void {
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();
  osc.type = "sawtooth";
  osc.frequency.setValueAtTime(startHz, now);
  osc.frequency.exponentialRampToValueAtTime(Math.max(40, endHz), now + durationS);
  amp.gain.setValueAtTime(0.0001, now);
  amp.gain.exponentialRampToValueAtTime(gain, now + 0.03);
  amp.gain.exponentialRampToValueAtTime(0.0001, now + durationS);
  osc.connect(amp);
  amp.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + durationS + 0.02);
}

export function playArmFeedback(armed: boolean): void {
  try {
    if (!unlocked) unlockArmAudio();
    const ctx = audioContext();
    if (!ctx) return;
    resumeContext(ctx);
    if (armed) tone(ctx, 90, 420, 0.28, 0.07);
    else tone(ctx, 380, 80, 0.32, 0.06);
  } catch {
    // Blocked audio must not surface as an unhandled rejection or console error.
  }
}
