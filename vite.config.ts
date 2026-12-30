import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { normalizeBase, prefixRootAbsoluteUrls } from "./src/assetUrl.ts";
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

function assetSourceText(source: string | Uint8Array): string | null {
  if (typeof source === "string") return source;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(source);
  } catch {
    return null;
  }
}

function rewriteBuiltFiles(dir: string, base: string): void {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      rewriteBuiltFiles(path, base);
      continue;
    }
    if (!/\.(html|js|css|json|svg|webmanifest)$/i.test(name)) continue;
    const original = readFileSync(path, "utf8");
    const rewritten = prefixRootAbsoluteUrls(original, base);
    if (rewritten !== original) writeFileSync(path, rewritten);
  }
}

function prefixBuiltBaseUrls(): Plugin {
  let outDir = "dist";
  let base = "/";
  return {
    name: "prefix-built-base-urls",
    apply: "build",
    enforce: "post",
    configResolved(config) {
      outDir = config.build.outDir;
      base = normalizeBase(config.base);
    },
    generateBundle(_options, bundle) {
      if (base === "/") return;
      for (const item of Object.values(bundle)) {
        if (item.type === "chunk") {
          item.code = prefixRootAbsoluteUrls(item.code, base);
          continue;
        }
        if (!/\.(html|js|css|json|svg|webmanifest)$/i.test(item.fileName)) continue;
        const text = assetSourceText(item.source);
        if (text === null) continue;
        item.source = prefixRootAbsoluteUrls(text, base);
      }
    },
    closeBundle() {
      if (base === "/") return;
      rewriteBuiltFiles(outDir, base);
    },
  };
}

export default defineConfig({
  base: normalizeBase(process.env.AETHER_BASE),
  resolve: {
    alias: {
      "@dji-fpv-builder": fileURLToPath(new URL("./models/dji-fpv/buildDjiFpv.ts", import.meta.url)),
    },
  },
  plugins: [emitDecodersOnce(), enforceChunkBudgets(), prefixBuiltBaseUrls()],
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
          if (normalized.includes("/src/input/inputManager") || normalized.includes("/src/ui/osd.ts") || normalized.includes("/src/ui/osd/prompts")) {
            return "flight-ui";
          }
        },
      },
    },
  },
});
