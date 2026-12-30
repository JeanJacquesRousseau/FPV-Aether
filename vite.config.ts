import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { THREE_CHUNK_BUDGET_KB, chunkBudgetKb, chunkSizeKb } from "./scripts/chunkBudgets.ts";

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
  resolve: {
    alias: {
      "@dji-fpv-builder": fileURLToPath(new URL("./models/dji-fpv/buildDjiFpv.ts", import.meta.url)),
    },
  },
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
    chunkSizeWarningLimit: THREE_CHUNK_BUDGET_KB,
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalized = id.replaceAll("\\", "/");
          if (normalized.includes("/node_modules/three/examples/") || normalized.includes("/node_modules/three/addons/")) {
            return "three-addons";
          }
          if (normalized.includes("/node_modules/three/")) return "three";
          if (normalized.includes("/src/sim/linkQuality") || normalized.includes("/src/sim/failsafeRth")) {
            return "link-failsafe";
          }
        },
      },
    },
  },
});
