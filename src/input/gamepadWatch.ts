import type { RawGamepadSnapshot } from "./types";

export const GAMEPAD_TIMESTAMP_WARN_MS = 10_000;

export interface GamepadWatchState {
  lost: boolean;
  justLost: boolean;
  justReconnected: boolean;
  timestampWarning: boolean;
}

/**
 * Tracks one pad. RX loss is only a disconnect event, a missing pad, or connected=false.
 * A frozen timestamp is a warning after GAMEPAD_TIMESTAMP_WARN_MS, never a failsafe by itself.
 */
export class GamepadWatch {
  private liveId = "";
  private liveIndex = -1;
  private lastTimestamp = 0;
  private lastTimestampChangeMs = 0;
  private lost = false;
  private eventDisconnected = false;
  private timestampWarning = false;

  noteConnected(id: string, index?: number): void {
    if (this.liveId && id && id !== this.liveId) return;
    if (this.liveIndex >= 0 && index !== undefined && index !== this.liveIndex) return;
    this.eventDisconnected = false;
  }

  noteDisconnected(id: string, index?: number): void {
    if (!this.liveId || this.liveIndex < 0) return;
    const idMatch = !id || id === this.liveId;
    const indexMatch = index === undefined || index === this.liveIndex;
    if (idMatch && indexMatch) this.eventDisconnected = true;
  }

  observe(pad: RawGamepadSnapshot, nowMs: number): GamepadWatchState {
    const wasLost = this.lost;
    const listed =
      pad.connected &&
      pad.id.length > 0 &&
      (this.liveIndex < 0 || pad.index === this.liveIndex) &&
      (this.liveId.length === 0 || pad.id === this.liveId);
    // A disconnect event wins over a stale getGamepads() list until a fresh connect
    // or a timestamp advance on the same pad.
    if (this.eventDisconnected && listed && this.lastTimestamp !== 0 && pad.timestamp !== this.lastTimestamp) {
      this.eventDisconnected = false;
    }
    const present = listed && !this.eventDisconnected;

    if (present) {
      if (!this.liveId) {
        this.liveId = pad.id;
        this.liveIndex = pad.index;
      }
      if (pad.timestamp !== this.lastTimestamp) {
        this.lastTimestamp = pad.timestamp;
        this.lastTimestampChangeMs = nowMs;
        this.timestampWarning = false;
      } else if (this.lastTimestampChangeMs === 0) {
        this.lastTimestamp = pad.timestamp;
        this.lastTimestampChangeMs = nowMs;
      } else if (nowMs - this.lastTimestampChangeMs >= GAMEPAD_TIMESTAMP_WARN_MS) {
        this.timestampWarning = true;
      }
    }

    const missing = this.liveId.length > 0 && !present;
    this.lost = missing || (this.liveId.length > 0 && this.eventDisconnected);

    if (!this.lost && wasLost && present) {
      this.eventDisconnected = false;
      this.lastTimestamp = pad.timestamp;
      this.lastTimestampChangeMs = nowMs;
      this.timestampWarning = false;
    }

    return {
      lost: this.lost,
      justLost: this.lost && !wasLost,
      justReconnected: !this.lost && wasLost,
      timestampWarning: this.timestampWarning,
    };
  }

  latch(id: string, index: number): void {
    this.liveId = id;
    this.liveIndex = index;
    this.lost = false;
    this.eventDisconnected = false;
  }

  /** Bind a replacement pad that re-enumerated at a new index or with a new id string. */
  rebind(id: string, index: number): void {
    this.liveId = id;
    this.liveIndex = index;
    this.lost = false;
    this.eventDisconnected = false;
    this.lastTimestamp = 0;
    this.timestampWarning = false;
  }

  reset(): void {
    this.liveId = "";
    this.liveIndex = -1;
    this.lastTimestamp = 0;
    this.lastTimestampChangeMs = 0;
    this.lost = false;
    this.eventDisconnected = false;
    this.timestampWarning = false;
  }
}
