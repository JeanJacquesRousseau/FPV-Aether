import type { Attribution } from "./types";

export const OPEN_DATA_CREDITS = {
  osm: "© OpenStreetMap contributors",
  terrainDr: "Terrain: SRTM and GMTED2010 data courtesy of the U.S. Geological Survey, via AWS Terrain Tiles.",
  copernicus:
    "produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved",
  copernicusNotice:
    "The organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30",
  heroModels: "Puerto Plata landmark models, Aether FPV, placed on OpenStreetMap geometry.",
  gebco: "GEBCO Compilation Group, GEBCO 2020 Grid",
  terrainCa:
    "Canadian terrain contains information licensed under the Open Government Licence – Canada. 3DEP and other terrain data courtesy of the U.S. Geological Survey. Via AWS Terrain Tiles.",
  montreal: "Bâtiments 3D 2020, Ville de Montréal, CC BY 4.0. Converted and simplified for Aether FPV.",
  olympic:
    "Olympic Stadium procedural model, Aether FPV. Placed on OpenStreetMap footprints and verified against Ville de Montréal MNS 2015, CC BY 4.0.",
  montrealMns:
    "Modèle numérique de surface, Ville de Montréal, CC BY 4.0. Used for height checks and reference geometry.",
} as const;

export function openDataAttributions(locationId: string): Attribution[] {
  const items: Attribution[] = [
    { type: "text", text: OPEN_DATA_CREDITS.osm, url: "https://www.openstreetmap.org/copyright" },
  ];
  if (locationId === "montreal" || locationId === "mtl-olympic-stadium") {
    items.push({
      type: "text",
      text: OPEN_DATA_CREDITS.terrainCa,
      url: "https://open.canada.ca/en/open-government-licence-canada",
    });
  } else if (locationId === "puerto-plata") {
    items.push({
      type: "text",
      text: OPEN_DATA_CREDITS.copernicus,
      url: "https://docs.sentinel-hub.com/api/latest/static/files/data/dem/resources/license/License-COPDEM-30.pdf",
    });
    items.push({ type: "text", text: OPEN_DATA_CREDITS.copernicusNotice });
    items.push({ type: "text", text: OPEN_DATA_CREDITS.heroModels });
    items.push({
      type: "text",
      text: OPEN_DATA_CREDITS.gebco,
      url: "https://www.gebco.net/data_and_products/gridded_bathymetry_data/",
    });
  } else {
    items.push({ type: "text", text: OPEN_DATA_CREDITS.terrainDr, url: "https://registry.opendata.aws/terrain-tiles/" });
  }
  if (locationId === "montreal") {
    items.push({
      type: "text",
      text: OPEN_DATA_CREDITS.montreal,
      url: "https://donnees.montreal.ca/dataset/batiments-3d-2020-maquette-lod2-avec-textures",
    });
  }
  if (locationId === "mtl-olympic-stadium") {
    items.push({
      type: "text",
      text: OPEN_DATA_CREDITS.montrealMns,
      url: "https://donnees.montreal.ca/dataset/modele-numerique-de-surface-mns",
    });
    items.push({ type: "text", text: OPEN_DATA_CREDITS.olympic });
  }
  return items;
}

export function attributionLine(items: Attribution[]): string {
  return items
    .filter((item) => item.type === "text")
    .map((item) => item.text)
    .join(" · ");
}
