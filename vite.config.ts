import { defineConfig, type Plugin } from "vite";

const THREE_CHUNK_BUDGET_KB = 800;
const INDEX_CHUNK_BUDGET_KB = 310;
const DEFAULT_CHUNK_BUDGET_KB = 500;

function chunkBudgetKb(fileName: string): number {
  const base = fileName.split("/").pop() ?? fileName;
  if (base.startsWith("three-") && base.endsWith(".js")) return THREE_CHUNK_BUDGET_KB;
  if (base.startsWith("index-") && base.endsWith(".js")) return INDEX_CHUNK_BUDGET_KB;
  return DEFAULT_CHUNK_BUDGET_KB;
}

function chunkSizeKb(code: string): number {
  return Buffer.byteLength(code, "utf8") / 1000;
}

function emitDecodersOnce(): Plugin {
  return {
    name: "emit-decoders-once",
    generateBundle(_options, bundle) {
      for (const fileName of Object.keys(bundle)) {
        if (/draco_decoder|draco_wasm_wrapper|basis_transcoder/.test(fileName)) {
          delete bundle[fileName];
        }
      }
    },
  };
}

function enforceChunkBudgets(): Plugin {
  return {
    name: "enforce-chunk-budgets",
    generateBundle(_options, bundle) {
      const failures: string[] = [];
      for (const [fileName, item] of Object.entries(bundle)) {
        if (item.type !== "chunk") continue;
        const sizeKb = chunkSizeKb(item.code);
        const budgetKb = chunkBudgetKb(fileName);
        if (sizeKb > budgetKb) {
          failures.push(`${fileName} is ${sizeKb.toFixed(2)} kB, over the ${budgetKb} kB budget`);
        }
      }
      if (failures.length > 0) {
        this.error(`Chunk budget exceeded:\n${failures.join("\n")}`);
      }
    },
  };
}

export default defineConfig({
  base: "/",
  plugins: [emitDecodersOnce(), enforceChunkBudgets()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
  },
  preview: {
    host: "127.0.0.1",
    port: 4173,
    strictPort: true,
  },
  build: {
    target: "es2022",
    sourcemap: false,
    // The three vendor chunk is accepted up to 800 kB. Other chunks still fail
    // the build above their own budgets in enforceChunkBudgets.
    chunkSizeWarningLimit: 800,
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalized = id.replaceAll("\\", "/");
          if (normalized.includes("/node_modules/three/")) return "three";
        },
      },
    },
  },
});
