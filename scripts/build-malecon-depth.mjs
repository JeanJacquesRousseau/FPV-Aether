#!/usr/bin/env node
/**
 * Write the Malecón water-depth raster, surface-material raster, shoreline, and materials table.
 * Offshore depth comes from GEBCO 2020 (public domain). Nearshore depth ramps from 0 m at the OSM coastline.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(root, "public/maps/puerto-plata");
const CACHE = process.env.MALECON_CACHE ?? "/tmp/malecon-src";
const ORIGIN = { lat: 19.804147, lon: -70.695883 };
const GEBCO_URL =
  "https://coastwatch.pfeg.noaa.gov/erddap/griddap/GEBCO_2020.csv?elevation%5B(19.770):(19.825)%5D%5B(-70.730):(-70.655)%5D";

const MATERIAL_ID = {
  grass: 1,
  asphalt: 2,
  concrete: 3,
  wood: 4,
  snow: 5,
  sand: 6,
  rock: 7,
  building: 8,
  landmark: 9,
  water: 10,
};

function degToRad(d) {
  return (d * Math.PI) / 180;
}
function nedToLatLon(north, east) {
  let lat = ORIGIN.lat + north / 111320;
  let lon = ORIGIN.lon + east / (111320 * Math.cos(degToRad(ORIGIN.lat)));
  return { lat, lon };
}
function pointInRing(north, east, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ni, ei] = ring[i];
    const [nj, ej] = ring[j];
    if (ei > east !== ej > east && north < ((nj - ni) * (east - ei)) / (ej - ei) + ni) inside = !inside;
  }
  return inside;
}
function distToSegment(north, east, a, b) {
  const dn = b[0] - a[0];
  const de = b[1] - a[1];
  const len2 = dn * dn + de * de;
  const t = len2 < 1e-9 ? 0 : Math.max(0, Math.min(1, ((north - a[0]) * dn + (east - a[1]) * de) / len2));
  return Math.hypot(north - (a[0] + dn * t), east - (a[1] + de * t));
}
function distToLine(north, east, line) {
  let best = Infinity;
  for (let i = 0; i < line.length - 1; i++) best = Math.min(best, distToSegment(north, east, line[i], line[i + 1]));
  return best;
}
function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

async function loadGebco() {
  let text;
  try {
    text = readFileSync(join(CACHE, "gebco.csv"), "utf8");
  } catch {
    const response = await fetch(GEBCO_URL);
    if (!response.ok) throw new Error(`GEBCO download failed ${response.status}`);
    text = await response.text();
    writeFileSync(join(CACHE, "gebco.csv"), text);
  }
  const rows = text.trim().split("\n").slice(2).map((line) => line.split(",").map(Number));
  const lats = [...new Set(rows.map((row) => row[0]))].sort((a, b) => a - b);
  const lons = [...new Set(rows.map((row) => row[1]))].sort((a, b) => a - b);
  const elev = new Map(rows.map((row) => [`${row[0]},${row[1]}`, row[2]]));
  return { lats, lons, elev };
}

function sampleGebco(gebco, lat, lon) {
  const { lats, lons, elev } = gebco;
  if (lat < lats[0] || lon < lons[0] || lat > lats[lats.length - 1] || lon > lons[lons.length - 1]) return null;
  let i = 0;
  while (i < lats.length - 2 && lats[i + 1] < lat) i++;
  let j = 0;
  while (j < lons.length - 2 && lons[j + 1] < lon) j++;
  const ty = (lat - lats[i]) / (lats[i + 1] - lats[i]);
  const tx = (lon - lons[j]) / (lons[j + 1] - lons[j]);
  const h = (ii, jj) => elev.get(`${lats[ii]},${lons[jj]}`) ?? 0;
  return h(i, j) * (1 - tx) * (1 - ty) + h(i, j + 1) * tx * (1 - ty) + h(i + 1, j) * (1 - tx) * ty + h(i + 1, j + 1) * tx * ty;
}

function decodeTerrainHeader(buf) {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  return {
    cols: view.getUint32(8, true),
    rows: view.getUint32(12, true),
    minNorth: view.getFloat32(16, true),
    minEast: view.getFloat32(20, true),
    cellM: view.getFloat32(24, true),
  };
}

async function main() {
  const terrain = decodeTerrainHeader(readFileSync(join(OUT, "terrain.bin")));
  const hero = JSON.parse(readFileSync(join(OUT, "hero.json"), "utf8"));
  const water = JSON.parse(readFileSync(join(OUT, "water.json"), "utf8"));
  const sea = water.polygons[0].outer ?? water.polygons[0].ring;
  const gebco = await loadGebco();
  const depth = new Float32Array(terrain.cols * terrain.rows);
  const materials = new Uint8Array(terrain.cols * terrain.rows);

  for (let r = 0; r < terrain.rows; r++) {
    const north = terrain.minNorth + r * terrain.cellM;
    for (let c = 0; c < terrain.cols; c++) {
      const east = terrain.minEast + c * terrain.cellM;
      const index = r * terrain.cols + c;
      const waterCell = pointInRing(north, east, sea);
      if (waterCell) {
        const dist = distToLine(north, east, hero.coast);
        const ramp = Math.min(12, dist * 0.05);
        const geo = nedToLatLon(north, east);
        const gebcoElev = sampleGebco(gebco, geo.lat, geo.lon);
        const gebcoDepth = gebcoElev === null ? ramp : Math.max(0, -gebcoElev);
        const w = smoothstep(40, 400, dist);
        depth[index] = (1 - w) * ramp + w * Math.max(ramp, gebcoDepth);
        materials[index] = MATERIAL_ID.water;
      } else if (hero.beach.length > 2 && pointInRing(north, east, hero.beach)) {
        materials[index] = MATERIAL_ID.sand;
      } else if (pointInRing(north, east, hero.road)) {
        materials[index] = MATERIAL_ID.asphalt;
      } else if (
        pointInRing(north, east, hero.promenade) ||
        pointInRing(north, east, hero.sidewalk) ||
        distToLine(north, east, hero.seawall) <= 2.5
      ) {
        materials[index] = MATERIAL_ID.concrete;
      } else {
        materials[index] = MATERIAL_ID.grass;
      }
    }
  }

  const header = {
    cols: terrain.cols,
    rows: terrain.rows,
    cellM: terrain.cellM,
    minNorth: terrain.minNorth,
    minEast: terrain.minEast,
    seaLevelM: 0,
    positive: "down",
    source: "GEBCO_2020 blended with a coastline ramp",
  };
  writeFileSync(join(OUT, "water-depth.json"), JSON.stringify({ ...header, encoding: "float32", units: "m" }, null, 2) + "\n");
  writeFileSync(join(OUT, "water-depth.bin"), Buffer.from(depth.buffer));
  writeFileSync(
    join(OUT, "surface-material.json"),
    JSON.stringify({ ...header, encoding: "uint8", ids: MATERIAL_ID }, null, 2) + "\n",
  );
  writeFileSync(join(OUT, "surface-material.bin"), Buffer.from(materials));

  water.shoreline = hero.coast;
  writeFileSync(join(OUT, "water.json"), JSON.stringify(water));

  const manifest = JSON.parse(readFileSync(join(OUT, "manifest.json"), "utf8"));
  manifest.waterDepthUrl = "/maps/puerto-plata/water-depth.bin";
  manifest.waterDepthHeaderUrl = "/maps/puerto-plata/water-depth.json";
  manifest.surfaceMaterialUrl = "/maps/puerto-plata/surface-material.bin";
  manifest.surfaceMaterialHeaderUrl = "/maps/puerto-plata/surface-material.json";
  manifest.materialsUrl = "/maps/puerto-plata/materials.json";
  if (!manifest.datasets.some((item) => item.name === "GEBCO_2020")) {
    manifest.datasets.push({
      name: "GEBCO_2020",
      license: "public domain",
      licenseUrl: "https://www.gebco.net/data_and_products/gridded_bathymetry_data/",
      attribution: "GEBCO Compilation Group, GEBCO 2020 Grid",
      commercialUse: true,
    });
  }
  writeFileSync(join(OUT, "manifest.json"), JSON.stringify(manifest));

  writeFileSync(join(OUT, "materials.json"), readFileSync(join(root, "src/world/materials.json")));
  console.log(JSON.stringify({ depthBytes: depth.byteLength, materialBytes: materials.byteLength, shoreline: hero.coast.length }));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
