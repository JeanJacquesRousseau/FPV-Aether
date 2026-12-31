import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { normalizeBase, prefixRootAbsoluteUrls } from "./src/assetUrl.ts";
import { startupPreloadTags } from "./src/preload/startupAssets.ts";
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

const LOAD_ASSETS = [
  "data/aircraft-slice.json",
  "data/locations.json",
  "maps/puerto-plata/manifest.json",
  "maps/puerto-plata/terrain.bin",
  "maps/puerto-plata/terrain-backdrop.bin",
  "maps/puerto-plata/buildings.json",
  "maps/puerto-plata/water.json",
  "maps/puerto-plata/hero.json",
  "maps/puerto-plata/water-depth.json",
  "maps/puerto-plata/water-depth.bin",
  "maps/puerto-plata/surface-material.json",
  "maps/puerto-plata/surface-material.bin",
  "maps/puerto-plata/surfaces.json",
  "maps/puerto-plata/materials.json",
  "maps/puerto-plata/textures/asphalt_03.webp",
  "maps/puerto-plata/textures/brushed_concrete_03.webp",
  "maps/puerto-plata/textures/coast_sand_01.webp",
  "maps/puerto-plata/textures/coral_fort_wall_01.webp",
  "maps/puerto-plata/textures/plaster_001.webp",
  "maps/puerto-plata/textures/aerial_grass_rock.webp",
  "maps/puerto-plata/textures/beige_wall_001.webp",
  "fonts/Barlow-Medium.ttf",
  "fonts/Barlow-SemiBold.ttf",
];

function loadManifest(scriptBytes: number): string {
  const root = fileURLToPath(new URL("./public", import.meta.url));
  const assets = LOAD_ASSETS.map((path) => {
    let bytes = 0;
    try {
      bytes = statSync(join(root, path)).size;
    } catch {
      bytes = 0;
    }
    return { path, bytes };
  });
  return JSON.stringify({ scriptBytes, assets });
}

function emitLoadManifest(): Plugin {
  return {
    name: "emit-load-manifest",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url ?? "";
        if (!url.split("?")[0]?.endsWith("/data/load-manifest.json") && url.split("?")[0] !== "/data/load-manifest.json") {
          next();
          return;
        }
        const body = loadManifest(0);
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json");
        res.end(body);
      });
    },
    generateBundle(_options, bundle) {
      let scriptBytes = 0;
      for (const item of Object.values(bundle)) {
        if (item.type === "chunk" && /^(index|three|three-addons)-/.test(item.fileName.split("/").pop() ?? "")) {
          scriptBytes += Buffer.byteLength(item.code, "utf8");
        }
      }
      this.emitFile({ type: "asset", fileName: "data/load-manifest.json", source: loadManifest(scriptBytes) });
    },
  };
}

function startupPreloads(): Plugin {
  let base = "/";
  let outDir = "dist";
  return {
    name: "startup-preloads",
    configResolved(config) {
      base = normalizeBase(config.base);
      outDir = config.build.outDir;
    },
    transformIndexHtml(html) {
      return html.replace("<!-- startup-preloads -->", startupPreloadTags(base, null));
    },
    closeBundle() {
      const manifestPath = join(outDir, ".vite", "manifest.json");
      let manifest: Record<string, { file?: string }> | null = null;
      try {
        manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, { file?: string }>;
      } catch {
        manifest = null;
      }
      if (!manifest) return;
      const htmlPath = join(outDir, "index.html");
      const html = readFileSync(htmlPath, "utf8");
      const tags = startupPreloadTags(base, manifest);
      const stripped = html.replace(/\s*<link rel="preload"[^>]*>/g, "");
      const next = stripped.replace("</title>", `</title>\n    ${tags}`);
      if (next !== html) writeFileSync(htmlPath, next);
    },
  };
}

function deferBuiltStylesheet(): Plugin {
  return {
    name: "defer-built-stylesheet",
    apply: "build",
    enforce: "post",
    transformIndexHtml(html) {
      return html.replace(
        /<link rel="stylesheet"([^>]*?)href="([^"]+)"([^>]*)>/g,
        '<link rel="stylesheet"$1href="$2"$3 media="print" onload="this.media=\'all\'">',
      );
    },
  };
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
  plugins: [emitDecodersOnce(), enforceChunkBudgets(), emitLoadManifest(), startupPreloads(), deferBuiltStylesheet(), prefixBuiltBaseUrls()],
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
    manifest: true,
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
        },
      },
    },
  },
});
