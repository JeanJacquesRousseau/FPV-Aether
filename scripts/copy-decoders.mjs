import { cpSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const threeRoot = join(root, "node_modules", "three", "examples", "jsm", "libs");

function copyDir(from, to) {
  if (!existsSync(from)) {
    console.warn(`Decoder source missing: ${from}`);
    return;
  }
  mkdirSync(to, { recursive: true });
  cpSync(from, to, { recursive: true });
}

copyDir(join(threeRoot, "draco", "gltf"), join(root, "public", "draco"));
copyDir(join(threeRoot, "basis"), join(root, "public", "basis"));
