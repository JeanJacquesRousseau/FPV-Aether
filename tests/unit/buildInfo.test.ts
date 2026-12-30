import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { BUILD_SHA, SOURCE_SHA } from "../../src/buildInfo";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

describe("build info", () => {
  it("exposes a non-dev build label from the generated file", () => {
    const generated = readFileSync(join(root, "src/buildInfo.generated.ts"), "utf8");
    expect(generated).toContain(`BUILD_SHA = "${BUILD_SHA}"`);
    expect(generated).toContain(`SOURCE_SHA = "${SOURCE_SHA}"`);
    expect(BUILD_SHA).not.toBe("dev");
    expect(SOURCE_SHA).not.toBe("dev");
    expect(BUILD_SHA.length).toBeGreaterThan(0);
  });
});
