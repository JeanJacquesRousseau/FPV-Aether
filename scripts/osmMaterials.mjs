/** OSM tag → collision material. Keep in sync with src/world/surfaceMaterial.ts. */
export function materialFromOsmTags(tags = {}, surface) {
  if (surface === "water") return "water";
  if (surface === "landmark") return "concrete";
  const materialTag = String(tags.material ?? tags["building:material"] ?? tags.surface ?? "").toLowerCase();
  if (materialTag.includes("wood") || materialTag.includes("timber")) return "wood";
  if (materialTag.includes("concrete")) return "concrete";
  if (materialTag.includes("asphalt") || (materialTag.includes("paved") && !materialTag.includes("unpaved"))) return "asphalt";
  if (materialTag === "snow" || materialTag === "ice") return "snow";
  if (tags.natural === "snow" || tags.natural === "glacier" || tags.landuse === "winter_sports") return "snow";
  if (tags.waterway || tags.natural === "water" || tags.water) return "water";
  if (tags.highway) {
    if (tags.highway === "boardwalk" || tags.surface === "wood") return "wood";
    if (tags.surface === "concrete") return "concrete";
    if (tags.highway === "track" || tags.highway === "path" || tags.surface === "unpaved" || tags.surface === "grass" || tags.surface === "dirt" || tags.surface === "ground" || tags.surface === "gravel") return "grass";
    return "asphalt";
  }
  if (tags.building) {
    if (tags.building === "hut" || tags.building === "cabin" || tags.building === "shed") return "wood";
    return "concrete";
  }
  const land = `${tags.landuse ?? ""} ${tags.leisure ?? ""} ${tags.natural ?? ""}`.toLowerCase();
  if (/(grass|meadow|park|forest|recreation_ground|village_green|farmland|pitch|garden)/.test(land)) return "grass";
  if (/(industrial|commercial|retail|construction|residential)/.test(land)) return "concrete";
  if (surface === "building") return "concrete";
  return "grass";
}

export function highwayWidthM(tags = {}) {
  if (tags.width) {
    const n = Number.parseFloat(String(tags.width).replace(",", "."));
    if (Number.isFinite(n) && n > 0) return n;
  }
  const highway = tags.highway;
  if (highway === "motorway" || highway === "trunk") return 12;
  if (highway === "primary" || highway === "secondary") return 9;
  if (highway === "tertiary" || highway === "residential") return 7;
  if (highway === "service" || highway === "unclassified") return 5;
  if (highway === "footway" || highway === "path" || highway === "pedestrian" || highway === "cycleway") return 2.5;
  return 6;
}
