export const THREE_CHUNK_BUDGET_KB = 800;
export const INDEX_CHUNK_BUDGET_KB = 300;
export const DEFAULT_CHUNK_BUDGET_KB = 500;

export function chunkBudgetKb(fileName: string): number {
  const base = fileName.split("/").pop() ?? fileName;
  const budget =
    base.startsWith("three-") && base.endsWith(".js")
      ? THREE_CHUNK_BUDGET_KB
      : base.startsWith("index-") && base.endsWith(".js")
        ? INDEX_CHUNK_BUDGET_KB
        : DEFAULT_CHUNK_BUDGET_KB;
  const forced = Number(process.env.AETHER_FORCE_CHUNK_BUDGET_KB);
  if (Number.isFinite(forced) && forced > 0) return Math.min(forced, budget);
  return budget;
}

export function chunkSizeKb(code: string): number {
  return Buffer.byteLength(code, "utf8") / 1000;
}
