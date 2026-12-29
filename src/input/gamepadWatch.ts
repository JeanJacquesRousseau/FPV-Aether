import type { RawGamepadSnapshot } from "./types";

export const GAMEPAD_STALE_MS = 2000;

export interface GamepadWatchState {
  lost: boolean;
  justLost: boolean;
  justReconnected: boolean;
}

/**
 * Tracks a previously seen pad across connection events, getGamepads() gaps,
 * and timestamps that stop advancing.
 */
export class GamepadWatch {
  private liveId = "";
  private lastTimestamp = 0;
  private lastTimestampChangeMs = 0;
  private sawTimestampAdvance = false;
  private lost = false;
  private eventDisconnected = false;

  noteConnected(id: string): void {
    if (this.liveId && id && id !== this.liveId) return;
    this.eventDisconnected = false;
  }

  noteDisconnected(id: string): void {
    if (!this.liveId || !id || id === this.liveId) {
      this.eventDisconnected = true;
    }
  }

  observe(pad: RawGamepadSnapshot, nowMs: number): GamepadWatchState {
    const wasLost = this.lost;
    const present = pad.connected && pad.id.length > 0 && !this.eventDisconnected;

    if (present) {
      if (!this.liveId) this.liveId = pad.id;
      if (pad.id === this.liveId) {
        if (pad.timestamp !== this.lastTimestamp) {
          if (this.lastTimestamp !== 0) this.sawTimestampAdvance = true;
          this.lastTimestamp = pad.timestamp;
          this.lastTimestampChangeMs = nowMs;
        } else if (this.lastTimestampChangeMs === 0) {
          this.lastTimestamp = pad.timestamp;
          this.lastTimestampChangeMs = nowMs;
        }
      }
    }

    const missing = this.liveId.length > 0 && !present;
    const stale =
      this.liveId.length > 0 &&
      present &&
      this.sawTimestampAdvance &&
      nowMs - this.lastTimestampChangeMs >= GAMEPAD_STALE_MS;

    this.lost = missing || stale || (this.liveId.length > 0 && this.eventDisconnected);

    if (!this.lost && wasLost && present) {
      this.eventDisconnected = false;
      this.sawTimestampAdvance = false;
      this.lastTimestamp = pad.timestamp;
      this.lastTimestampChangeMs = nowMs;
    }

    if (this.lost && !this.liveId && pad.id) {
      this.liveId = pad.id;
    }

    return {
      lost: this.lost,
      justLost: this.lost && !wasLost,
      justReconnected: !this.lost && wasLost,
    };
  }

  reset(): void {
    this.liveId = "";
    this.lastTimestamp = 0;
    this.lastTimestampChangeMs = 0;
    this.sawTimestampAdvance = false;
    this.lost = false;
    this.eventDisconnected = false;
  }
}
