export const THREE_CHUNK_BUDGET_KB = 800;
export const INDEX_CHUNK_BUDGET_KB = 310;
export const DEFAULT_CHUNK_BUDGET_KB = 500;

export function chunkBudgetKb(fileName: string): number {
  const forced = Number(process.env.AETHER_FORCE_CHUNK_BUDGET_KB);
  if (Number.isFinite(forced) && forced > 0) return forced;
  const base = fileName.split("/").pop() ?? fileName;
  if (base.startsWith("three-") && base.endsWith(".js")) return THREE_CHUNK_BUDGET_KB;
  if (base.startsWith("index-") && base.endsWith(".js")) return INDEX_CHUNK_BUDGET_KB;
  return DEFAULT_CHUNK_BUDGET_KB;
}

export function chunkSizeKb(code: string): number {
  return Buffer.byteLength(code, "utf8") / 1000;
}
