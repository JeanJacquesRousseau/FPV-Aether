import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import { chromium } from "playwright";
import { MATERIAL_TEXTURE_MEANS } from "../../src/render/environment/materialTextureMeans.generated";
import { precomputedTextureMean, textureAssetKey } from "../../src/render/environment/materialAlbedo";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const texDir = path.join(root, "public", "maps", "puerto-plata", "textures");

describe("precomputed map texture means", () => {
  it("covers every Puerto Plata map texture", () => {
    const files = fs.readdirSync(texDir).filter((f) => /\.(webp|png|jpe?g)$/i.test(f));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) expect(MATERIAL_TEXTURE_MEANS["maps/puerto-plata/textures/" + f]).toBeDefined();
  });

  it("keys textures by asset path regardless of origin or base path", () => {
    const tex = new THREE.Texture();
    tex.image = { src: "https://example.test/fpv/maps/puerto-plata/textures/asphalt_03.webp" } as unknown as HTMLImageElement;
    expect(textureAssetKey(tex)).toBe("maps/puerto-plata/textures/asphalt_03.webp");
    expect(precomputedTextureMean(tex)).toEqual(MATERIAL_TEXTURE_MEANS["maps/puerto-plata/textures/asphalt_03.webp"]);
    const canvasTex = new THREE.Texture();
    canvasTex.image = { width: 4, height: 4 } as unknown as HTMLImageElement;
    expect(textureAssetKey(canvasTex)).toBeNull();
    expect(precomputedTextureMean(canvasTex)).toBeUndefined();
  });

  it("matches the runtime 32x32 canvas readback within 1/255 for every texture", async () => {
    const browser = await chromium.launch({ args: ["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"] });
    try {
      const page = await browser.newPage();
      await page.setContent("<!doctype html><title>means</title>");
      for (const [key, generated] of Object.entries(MATERIAL_TEXTURE_MEANS)) {
        const file = path.join(root, "public", key);
        const ext = path.extname(file).toLowerCase();
        const mime = ext === ".webp" ? "image/webp" : ext === ".png" ? "image/png" : "image/jpeg";
        const src = "data:" + mime + ";base64," + fs.readFileSync(file).toString("base64");
        // Same steps as textureMeanLinearReadback in materialAlbedo.ts.
        const runtime = await page.evaluate(async (url) => {
          const img = new Image();
          img.src = url;
          await img.decode();
          const canvas = document.createElement("canvas");
          const size = 32;
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
          ctx.drawImage(img, 0, 0, size, size);
          const data = ctx.getImageData(0, 0, size, size).data;
          const sum = [0, 0, 0];
          for (let i = 0; i < data.length; i += 4) {
            for (let c = 0; c < 3; c++) {
              const x = data[i + c]! / 255;
              sum[c]! += x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
            }
          }
          const n = data.length / 4;
          return [sum[0]! / n, sum[1]! / n, sum[2]! / n];
        }, src);
        for (let c = 0; c < 3; c++) {
          expect(Math.abs(runtime[c]! - generated[c]!), key + " channel " + c).toBeLessThanOrEqual(1 / 255);
        }
      }
    } finally {
      await browser.close();
    }
  }, 120_000);
});
