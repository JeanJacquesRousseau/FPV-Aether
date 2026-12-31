import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseAircraftCatalog } from "../../src/data/aircraftCatalog";
import { AetherPhysicsV1Model } from "../../src/physics/aetherPhysicsV1";
import { nextFlightMode, selectableFlightModes } from "../../src/ui/flightModes";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

function craft(id: string) {
  const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
  const found = catalog.aircraft.find((item) => item.id === id);
  if (!found) throw new Error(`missing ${id}`);
  return found;
}

describe("flight mode selector", () => {
  it("offers Nazgul Acro/Angle and Avata Normal/Sport/Manual", () => {
    const nazgul = selectableFlightModes(craft("iflight-nazgul-evoque-f5-v3"));
    expect(nazgul.map((item) => item.label)).toEqual(["Acro", "Angle"]);
    expect(nazgul.some((item) => item.id === "horizon")).toBe(false);

    const avata = selectableFlightModes(craft("dji-avata-2"));
    expect(avata.map((item) => item.label)).toEqual(["Normal", "Sport", "Manual"]);
  });

  it("switches the live model into Avata Manual and cycles back", () => {
    const avata = craft("dji-avata-2");
    const model = new AetherPhysicsV1Model();
    model.init(avata, { position: { x: 0, y: 0, z: -1 }, yawRad: 0 });
    expect(model.getFlightMode()).toBe("normal");
    expect(model.setFlightMode("acro")).toBe(true);
    expect(model.getFlightMode()).toBe("acro");
    expect(model.setFlightMode("horizon")).toBe(false);
    const modes = selectableFlightModes(avata);
    expect(nextFlightMode("acro", modes)).toBe("normal");
  });
});
