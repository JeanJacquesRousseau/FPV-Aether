import { describe, expect, it } from "vitest";
import { ChunkCollisionGate } from "../../src/world/streamingSafety";

describe("collision-gated chunk entry", () => {
  it("holds the drone at the boundary until the next chunk is loaded", () => {
    const loaded = new Set(["0_0"]);
    const gate = new ChunkCollisionGate((id) => loaded.has(id), 512);
    const from = { x: 500, y: 10, z: -5 };
    const to = { x: 520, y: 10, z: -5 };
    expect(gate.isCollisionReady(from, 0.2)).toBe(true);
    expect(gate.isCollisionReady(to, 0.2)).toBe(false);

    const held = gate.clampToLoadedChunks({
      from,
      to,
      velocity: { x: 20, y: 0, z: 0 },
      radiusM: 0.2,
    });
    expect(held.clamped).toBe(true);
    expect(held.hold.message).toBe("Loading map");
    expect(held.position.x).toBeLessThan(512);
    expect(held.velocity.x).toBeLessThanOrEqual(0);

    loaded.add("1_0");
    const released = gate.clampToLoadedChunks({
      from: held.position,
      to,
      velocity: { x: 20, y: 0, z: 0 },
      radiusM: 0.2,
    });
    expect(released.clamped).toBe(false);
    expect(released.position).toEqual(to);
  });
});
