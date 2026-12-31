import { describe, expect, it } from "vitest";
import {
  DEFAULT_CHUNK_BUDGET_KB,
  INDEX_CHUNK_BUDGET_KB,
  THREE_CHUNK_BUDGET_KB,
  chunkBudgetKb,
  chunkSizeKb,
} from "../../scripts/chunkBudgets";

describe("chunk budgets", () => {
  it("allows the three vendor chunk up to 800 kB and keeps other chunks tighter", () => {
    expect(chunkBudgetKb("assets/three-abc.js")).toBe(THREE_CHUNK_BUDGET_KB);
    expect(chunkBudgetKb("assets/index-abc.js")).toBe(INDEX_CHUNK_BUDGET_KB);
    expect(chunkBudgetKb("assets/googleVisualLayer-abc.js")).toBe(DEFAULT_CHUNK_BUDGET_KB);
    expect(THREE_CHUNK_BUDGET_KB).toBe(800);
    expect(INDEX_CHUNK_BUDGET_KB).toBe(300);
    expect(DEFAULT_CHUNK_BUDGET_KB).toBe(500);
  });

  it("measures chunk size in the same kilobyte units as the production build", () => {
    expect(chunkSizeKb("a".repeat(1000))).toBe(1);
  });

  it("lets the force override tighten a budget and never relax it", () => {
    const previous = process.env.AETHER_FORCE_CHUNK_BUDGET_KB;
    try {
      process.env.AETHER_FORCE_CHUNK_BUDGET_KB = "1";
      expect(chunkBudgetKb("assets/three-abc.js")).toBe(1);
      expect(chunkBudgetKb("assets/index-abc.js")).toBe(1);
      process.env.AETHER_FORCE_CHUNK_BUDGET_KB = "100000";
      expect(chunkBudgetKb("assets/three-abc.js")).toBe(THREE_CHUNK_BUDGET_KB);
      expect(chunkBudgetKb("assets/index-abc.js")).toBe(INDEX_CHUNK_BUDGET_KB);
      expect(chunkBudgetKb("assets/googleVisualLayer-abc.js")).toBe(DEFAULT_CHUNK_BUDGET_KB);
    } finally {
      if (previous === undefined) delete process.env.AETHER_FORCE_CHUNK_BUDGET_KB;
      else process.env.AETHER_FORCE_CHUNK_BUDGET_KB = previous;
    }
  });
});
