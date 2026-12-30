#!/usr/bin/env node
/**
 * Preprocess open-data maps for Aether FPV.
 * Downloads AWS Terrarium tiles and OSM building footprints, writes same-origin
 * chunks under public/maps/. Does not fetch Google tiles.
 */
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import { buildWaterPolygonsFromOsm, projectWaterPolygons } from "./osmWater.mjs";
import { highwayWidthM, materialFromOsmTags } from "./osmMaterials.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const catalog = JSON.parse(readFileSync(join(root, "public/data/locations.json"), "utf8"));
const OUT = join(root, "public/maps");
const ZOOM = 14;
const CELL_M = 20;
const MARGIN_M = 1800;
const CHUNK = 512;
const USER_AGENT = "AetherFPV/0.1 (open-data preprocess; https://github.com/JeanJacquesRousseau/FPV-Aether)";

const WGS84_A = 6378137;
const WGS84_F = 1 / 298.257223563;
const WGS84_E2 = WGS84_F * (2 - WGS84_F);

function degToRad(d) {
  return (d * Math.PI) / 180;
}

function geodeticToEcef(latDeg, lonDeg, heightM) {
  const lat = degToRad(latDeg);
  const lon = degToRad(lonDeg);
  const sinLat = Math.sin(lat);
  const cosLat = Math.cos(lat);
  const n = WGS84_A / Math.sqrt(1 - WGS84_E2 * sinLat * sinLat);
  return {
    x: (n + heightM) * cosLat * Math.cos(lon),
    y: (n + heightM) * cosLat * Math.sin(lon),
    z: (n * (1 - WGS84_E2) + heightM) * sinLat,
  };
}

function geoToNed(origin, lat, lon, heightM) {
  const ecef = geodeticToEcef(lat, lon, heightM);
  const o = geodeticToEcef(origin.lat, origin.lon, origin.elevationM);
  const dx = ecef.x - o.x;
  const dy = ecef.y - o.y;
  const dz = ecef.z - o.z;
  const lat0 = degToRad(origin.lat);
  const lon0 = degToRad(origin.lon);
  const sinLat = Math.sin(lat0);
  const cosLat = Math.cos(lat0);
  const sinLon = Math.sin(lon0);
  const cosLon = Math.cos(lon0);
  const east = -sinLon * dx + cosLon * dy;
  const north = -sinLat * cosLon * dx - sinLat * sinLon * dy + cosLat * dz;
  const up = cosLat * cosLon * dx + cosLat * sinLon * dy + sinLat * dz;
  return { north, east, down: -up };
}

function lonLatToTile(lon, lat, z) {
  const n = 2 ** z;
  const x = Math.floor(((lon + 180) / 360) * n);
  const latRad = degToRad(lat);
  const y = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n);
  return { x, y };
}

function tileBounds(x, y, z) {
  const n = 2 ** z;
  const lon0 = (x / n) * 360 - 180;
  const lon1 = ((x + 1) / n) * 360 - 180;
  const lat1 = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
  const lat0 = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 1)) / n))) * 180) / Math.PI;
  return { lon0, lon1, lat0, lat1 };
}

async function fetchBuffer(url) {
  const response = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
  if (!response.ok) throw new Error(`GET ${url} -> ${response.status}`);
  const sources = response.headers.get("x-amz-meta-x-imagery-sources") ?? "";
  return { buffer: Buffer.from(await response.arrayBuffer()), sources };
}

function decodePngRgb(buffer) {
  if (buffer.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") {
    throw new Error("not a PNG");
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  const idat = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString("ascii");
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      if (data[8] !== 8 || data[9] !== 2) throw new Error("expected 8-bit RGB PNG");
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") {
      break;
    }
    offset += 12 + length;
  }
  const inflated = inflateSync(Buffer.concat(idat));
  const stride = width * 3;
  const rgb = Buffer.alloc(height * stride);
  let src = 0;
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = inflated[src++];
    const row = inflated.subarray(src, src + stride);
    src += stride;
    const out = rgb.subarray(y * stride, (y + 1) * stride);
    for (let i = 0; i < stride; i++) {
      const left = i >= 3 ? out[i - 3] : 0;
      const up = prev[i];
      const upLeft = i >= 3 ? prev[i - 3] : 0;
      let value = row[i];
      if (filter === 1) value = (value + left) & 255;
      else if (filter === 2) value = (value + up) & 255;
      else if (filter === 3) value = (value + Math.floor((left + up) / 2)) & 255;
      else if (filter === 4) value = (value + paeth(left, up, upLeft)) & 255;
      else if (filter !== 0) throw new Error(`unsupported PNG filter ${filter}`);
      out[i] = value;
    }
    prev = Buffer.from(out);
  }
  return { width, height, rgb };
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function terrariumHeight(rgb, width, x, y) {
  const i = (y * width + x) * 3;
  return rgb[i] * 256 + rgb[i + 1] + rgb[i + 2] / 256 - 32768;
}

function locationBbox(location) {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  for (const spawn of location.spawns) {
    minLat = Math.min(minLat, spawn.lat);
    maxLat = Math.max(maxLat, spawn.lat);
    minLon = Math.min(minLon, spawn.lon);
    maxLon = Math.max(maxLon, spawn.lon);
  }
  const dLat = MARGIN_M / 111320;
  const midLat = (minLat + maxLat) / 2;
  const dLon = MARGIN_M / (111320 * Math.cos(degToRad(midLat)));
  return {
    south: minLat - dLat,
    north: maxLat + dLat,
    west: minLon - dLon,
    east: maxLon + dLon,
  };
}

async function loadTerrainTiles(bbox) {
  const nw = lonLatToTile(bbox.west, bbox.north, ZOOM);
  const se = lonLatToTile(bbox.east, bbox.south, ZOOM);
  const tiles = new Map();
  const sources = new Set();
  for (let x = nw.x; x <= se.x; x++) {
    for (let y = nw.y; y <= se.y; y++) {
      const url = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${ZOOM}/${x}/${y}.png`;
      const { buffer, sources: src } = await fetchBuffer(url);
      if (src) sources.add(src);
      tiles.set(`${x}/${y}`, decodePngRgb(buffer));
      process.stdout.write(`  terrain ${ZOOM}/${x}/${y}\n`);
    }
  }
  return { tiles, sources: [...sources] };
}

function sampleTerrain(tiles, lat, lon) {
  const { x, y } = lonLatToTile(lon, lat, ZOOM);
  const tile = tiles.get(`${x}/${y}`);
  if (!tile) return null;
  const b = tileBounds(x, y, ZOOM);
  const u = (lon - b.lon0) / (b.lon1 - b.lon0);
  const v = (b.lat1 - lat) / (b.lat1 - b.lat0);
  const px = Math.min(tile.width - 1, Math.max(0, u * (tile.width - 1)));
  const py = Math.min(tile.height - 1, Math.max(0, v * (tile.height - 1)));
  const x0 = Math.floor(px);
  const y0 = Math.floor(py);
  const x1 = Math.min(tile.width - 1, x0 + 1);
  const y1 = Math.min(tile.height - 1, y0 + 1);
  const tx = px - x0;
  const ty = py - y0;
  const h00 = terrariumHeight(tile.rgb, tile.width, x0, y0);
  const h10 = terrariumHeight(tile.rgb, tile.width, x1, y0);
  const h01 = terrariumHeight(tile.rgb, tile.width, x0, y1);
  const h11 = terrariumHeight(tile.rgb, tile.width, x1, y1);
  return h00 * (1 - tx) * (1 - ty) + h10 * tx * (1 - ty) + h01 * (1 - tx) * ty + h11 * tx * ty;
}

function nedToLatLon(origin, north, east) {
  const lat0 = degToRad(origin.lat);
  const lon0 = degToRad(origin.lon);
  const sinLat = Math.sin(lat0);
  const cosLat = Math.cos(lat0);
  const sinLon = Math.sin(lon0);
  const cosLon = Math.cos(lon0);
  const dx = -sinLat * cosLon * north - sinLon * east;
  const dy = -sinLat * sinLon * north + cosLon * east;
  const dz = cosLat * north;
  const o = geodeticToEcef(origin.lat, origin.lon, origin.elevationM);
  return ecefToGeodetic(o.x + dx, o.y + dy, o.z + dz);
}

function ecefToGeodetic(x, y, z) {
  const lon = Math.atan2(y, x);
  const p = Math.hypot(x, y);
  let lat = Math.atan2(z, p * (1 - WGS84_E2));
  for (let i = 0; i < 6; i++) {
    const s = Math.sin(lat);
    const n = WGS84_A / Math.sqrt(1 - WGS84_E2 * s * s);
    lat = Math.atan2(z + WGS84_E2 * n * s, p);
  }
  return { lat: (lat * 180) / Math.PI, lon: (lon * 180) / Math.PI };
}

const OVERPASS_ENDPOINTS = [
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];

async function fetchOverpass(query, label) {
  let lastError = null;
  for (const endpoint of OVERPASS_ENDPOINTS) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const response = await fetch(endpoint, {
          method: "POST",
          headers: {
            "User-Agent": USER_AGENT,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: `data=${encodeURIComponent(query)}`,
        });
        if (!response.ok) throw new Error(`${endpoint} ${response.status}`);
        const json = await response.json();
        if (json.remark) throw new Error(`${endpoint} remark: ${json.remark}`);
        if (!Array.isArray(json.elements)) throw new Error(`${endpoint} returned no elements array`);
        return json.elements;
      } catch (error) {
        lastError = error;
        await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      }
    }
  }
  throw new Error(`${label} Overpass fetch failed: ${lastError instanceof Error ? lastError.message : lastError}`);
}

async function fetchOsmWater(bbox) {
  const box = `${bbox.south},${bbox.west},${bbox.north},${bbox.east}`;
  const query = `[out:json][timeout:180];
(
  way["natural"="water"](${box});
  relation["natural"="water"](${box});
  way["waterway"="riverbank"](${box});
  relation["waterway"="riverbank"](${box});
  way["water"="river"](${box});
  relation["water"="river"](${box});
  way["natural"="coastline"](${box});
);
(._;>;);
out tags geom;`;
  return fetchOverpass(query, "water");
}

async function fetchOsmSurfaces(bbox) {
  const box = `${bbox.south},${bbox.west},${bbox.north},${bbox.east}`;
  const query = `[out:json][timeout:180];
(
  way["highway"](${box});
  way["landuse"](${box});
  relation["landuse"](${box});
  way["leisure"](${box});
  way["natural"~"wood|scrub|grassland|beach|sand|snow|glacier"](${box});
);
out tags geom;`;
  return fetchOverpass(query, "surfaces");
}

async function fetchOsmBuildings(bbox) {
  const query = `[out:json][timeout:90];(way["building"](${bbox.south},${bbox.west},${bbox.north},${bbox.east});relation["building"](${bbox.south},${bbox.west},${bbox.north},${bbox.east}););out tags geom;`;
  return fetchOverpass(query, "buildings");
}

function parseHeight(tags, fallback) {
  if (!tags) return fallback;
  if (tags.height) {
    const n = Number.parseFloat(String(tags.height).replace(",", "."));
    if (Number.isFinite(n) && n > 0) return n;
  }
  if (tags["building:levels"]) {
    const levels = Number.parseFloat(tags["building:levels"]);
    if (Number.isFinite(levels) && levels > 0) return levels * 3;
  }
  return fallback;
}

function ringFromGeometry(geometry) {
  if (!Array.isArray(geometry) || geometry.length < 3) return null;
  return geometry.map((p) => [p.lat, p.lon]);
}

function buildingsFromOsm(elements, origin, defaultHeight) {
  const buildings = [];
  for (const el of elements) {
    if (el.type === "way") {
      const ring = ringFromGeometry(el.geometry);
      if (!ring) continue;
      buildings.push({
        id: `way/${el.id}`,
        heightM: parseHeight(el.tags, defaultHeight),
        material: materialFromOsmTags(el.tags, "building"),
        tags: el.tags ?? {},
        ring: ring.map(([lat, lon]) => {
          const ned = geoToNed(origin, lat, lon, origin.elevationM);
          return [round2(ned.north), round2(ned.east)];
        }),
      });
    } else if (el.type === "relation" && Array.isArray(el.members)) {
      for (const member of el.members) {
        if (member.role && member.role !== "outer") continue;
        const ring = ringFromGeometry(member.geometry);
        if (!ring) continue;
        buildings.push({
          id: `relation/${el.id}/${member.ref ?? buildings.length}`,
          heightM: parseHeight(el.tags, defaultHeight),
          material: materialFromOsmTags(el.tags, "building"),
          tags: el.tags ?? {},
          ring: ring.map(([lat, lon]) => {
            const ned = geoToNed(origin, lat, lon, origin.elevationM);
            return [round2(ned.north), round2(ned.east)];
          }),
        });
      }
    }
  }
  return buildings;
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

function surfacesFromOsm(elements, origin) {
  const polygons = [];
  const ways = [];
  for (const el of elements) {
    if (el.type === "way" && el.tags?.highway) {
      const geom = ringFromGeometry(el.geometry) ?? (Array.isArray(el.geometry) ? el.geometry.map((p) => [p.lat, p.lon]) : null);
      if (!geom || geom.length < 2) continue;
      ways.push({
        material: materialFromOsmTags(el.tags),
        widthM: highwayWidthM(el.tags),
        line: geom.map(([lat, lon]) => {
          const ned = geoToNed(origin, lat, lon, origin.elevationM);
          return [round2(ned.north), round2(ned.east)];
        }),
      });
      continue;
    }
    const landTagged = el.tags?.landuse || el.tags?.leisure || el.tags?.natural;
    if (!landTagged) continue;
    if (el.type === "way") {
      const ring = ringFromGeometry(el.geometry);
      if (!ring) continue;
      polygons.push({
        material: materialFromOsmTags(el.tags),
        outer: ring.map(([lat, lon]) => {
          const ned = geoToNed(origin, lat, lon, origin.elevationM);
          return [round2(ned.north), round2(ned.east)];
        }),
      });
    }
  }
  return { polygons, ways };
}

function writeTerrainBin(path, grid) {
  const header = Buffer.alloc(32);
  header.write("AETH", 0, "ascii");
  header.writeUInt32LE(1, 4);
  header.writeUInt32LE(grid.cols, 8);
  header.writeUInt32LE(grid.rows, 12);
  header.writeFloatLE(grid.minNorth, 16);
  header.writeFloatLE(grid.minEast, 20);
  header.writeFloatLE(grid.cellM, 24);
  header.writeFloatLE(grid.originElev, 28);
  const body = Buffer.alloc(grid.heights.length * 4);
  for (let i = 0; i < grid.heights.length; i++) body.writeFloatLE(grid.heights[i], i * 4);
  writeFileSync(path, Buffer.concat([header, body]));
}

function terrainCredits(locationId, sources) {
  const joined = sources.join(" ").toLowerCase();
  if (locationId.startsWith("mtl") || locationId === "montreal") {
    return {
      name: "AWS Terrain Tiles",
      version: `z${ZOOM}`,
      license: "OGL-Canada / USGS public domain",
      licenseUrl: "https://open.canada.ca/en/open-government-licence-canada",
      attribution:
        "Canadian terrain contains information licensed under the Open Government Licence – Canada. 3DEP and other terrain data courtesy of the U.S. Geological Survey. Via AWS Terrain Tiles.",
      sourceUrl: "https://registry.opendata.aws/terrain-tiles/",
      changes: "Decoded Terrarium tiles into local NED heightfields.",
      commercialUse: true,
      imagerySources: sources,
    };
  }
  const usgs = joined.includes("srtm") || joined.includes("gmted") || true;
  return {
    name: "AWS Terrain Tiles",
    version: `z${ZOOM}`,
    license: "public domain",
    licenseUrl: "https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits",
    attribution: "Terrain: SRTM and GMTED2010 data courtesy of the U.S. Geological Survey, via AWS Terrain Tiles.",
    sourceUrl: "https://registry.opendata.aws/terrain-tiles/",
    changes: "Decoded Terrarium tiles into local NED heightfields.",
    commercialUse: true,
    imagerySources: sources,
    usgs,
  };
}

async function buildLocation(location) {
  if (location.kind !== "geodata") return;
  console.log(`Building ${location.id}`);
  const origin = location.origin;
  const bbox = locationBbox(location);
  const { tiles, sources } = await loadTerrainTiles(bbox);

  const corners = [
    geoToNed(origin, bbox.south, bbox.west, origin.elevationM),
    geoToNed(origin, bbox.south, bbox.east, origin.elevationM),
    geoToNed(origin, bbox.north, bbox.west, origin.elevationM),
    geoToNed(origin, bbox.north, bbox.east, origin.elevationM),
  ];
  const minNorth = Math.floor(Math.min(...corners.map((c) => c.north)) / CELL_M) * CELL_M;
  const maxNorth = Math.ceil(Math.max(...corners.map((c) => c.north)) / CELL_M) * CELL_M;
  const minEast = Math.floor(Math.min(...corners.map((c) => c.east)) / CELL_M) * CELL_M;
  const maxEast = Math.ceil(Math.max(...corners.map((c) => c.east)) / CELL_M) * CELL_M;
  const cols = Math.round((maxEast - minEast) / CELL_M) + 1;
  const rows = Math.round((maxNorth - minNorth) / CELL_M) + 1;
  const heights = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    const north = minNorth + r * CELL_M;
    for (let c = 0; c < cols; c++) {
      const east = minEast + c * CELL_M;
      const ll = nedToLatLon(origin, north, east);
      const h = sampleTerrain(tiles, ll.lat, ll.lon);
      heights[r * cols + c] = h ?? origin.elevationM;
    }
  }

  console.log(`  OSM buildings for ${location.id}`);
  const osm = await fetchOsmBuildings(bbox);
  const water = await fetchOsmWater(bbox);
  const surfaceElements = await fetchOsmSurfaces(bbox);
  const defaultHeight = location.id.startsWith("mtl") || location.id === "montreal" ? 10 : 6;
  const buildings = buildingsFromOsm(osm, origin, defaultHeight);

  const spawnChecks = location.spawns.map((spawn) => {
    const ned = geoToNed(origin, spawn.lat, spawn.lon, spawn.terrainElevationM);
    const sampled = sampleTerrain(tiles, spawn.lat, spawn.lon);
    return {
      id: spawn.id,
      north: ned.north,
      east: ned.east,
      sampledElevationM: sampled,
      catalogElevationM: spawn.terrainElevationM,
      deltaM: sampled == null ? null : sampled - spawn.terrainElevationM,
    };
  });

  const chunks = [];
  const n0 = Math.floor(minNorth / CHUNK);
  const n1 = Math.floor(maxNorth / CHUNK);
  const e0 = Math.floor(minEast / CHUNK);
  const e1 = Math.floor(maxEast / CHUNK);
  for (let n = n0; n <= n1; n++) {
    for (let e = e0; e <= e1; e++) {
      chunks.push({
        id: `${n}_${e}`,
        url: `/maps/${location.id}/terrain.bin`,
        boundsLocal: [n * CHUNK, e * CHUNK, (n + 1) * CHUNK, (e + 1) * CHUNK],
        lod: 0,
        collision: true,
      });
    }
  }

  const datasets = [
    {
      name: "OpenStreetMap",
      version: "overpass-extract",
      license: "ODbL-1.0",
      licenseUrl: "https://opendatacommons.org/licenses/odbl/1-0/",
      attribution: "© OpenStreetMap contributors",
      sourceUrl: "https://www.openstreetmap.org/copyright",
      changes: "Extracted building footprints and extruded them for Aether FPV.",
      commercialUse: true,
    },
    terrainCredits(location.id, sources),
  ];

  const landmarks = [];
  if (location.id === "montreal") {
    datasets.push({
      name: "Ville de Montréal Bâtiments 3D 2020",
      version: "2020-LOD2",
      license: "CC-BY-4.0",
      licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
      attribution: "Bâtiments 3D 2020, Ville de Montréal, CC BY 4.0. Converted and simplified for Aether FPV.",
      sourceUrl: "https://donnees.montreal.ca/dataset/batiments-3d-2020-maquette-lod2-avec-textures",
      changes: "Slot reserved; municipal LOD2 archives are multi-gigabyte 3DM/GML and are merged when a converted extract is present.",
      commercialUse: true,
    });
  }
  if (location.id === "mtl-olympic-stadium") {
    landmarks.push({
      id: "olympic-stadium",
      url: "/models/mtl-olympic-stadium/olympic-stadium.glb",
      collisionUrl: "/models/mtl-olympic-stadium/olympic-stadium-collision.glb",
    });
  }

  const dir = join(OUT, location.id);
  mkdirSync(dir, { recursive: true });
  writeTerrainBin(join(dir, "terrain.bin"), {
    cols,
    rows,
    minNorth,
    minEast,
    cellM: CELL_M,
    originElev: origin.elevationM,
    heights,
  });
  writeFileSync(join(dir, "buildings.json"), JSON.stringify({ buildings }));
  if (water.length === 0) {
    throw new Error(`OSM water fetch returned no elements for ${location.id}`);
  }
  const coastal = location.id === "cabarete" || location.id === "puerto-plata";
  let assembled;
  try {
    assembled = buildWaterPolygonsFromOsm(water, bbox, { coastal });
  } catch (error) {
    throw new Error(`OSM water parse failed for ${location.id}: ${error instanceof Error ? error.message : error}`);
  }
  const waterPolygons = projectWaterPolygons(assembled, (lat, lon) => {
    const ned = geoToNed(origin, lat, lon, origin.elevationM);
    return [round2(ned.north), round2(ned.east)];
  }).map((poly) => ({
    outer: poly.outer,
    inners: poly.inners,
    ring: poly.outer,
  }));
  if (waterPolygons.length === 0) {
    throw new Error(`OSM water parse produced no polygons for ${location.id}`);
  }
  writeFileSync(join(dir, "water.json"), JSON.stringify({ polygons: waterPolygons }));
  const surfaces = surfacesFromOsm(surfaceElements, origin);
  writeFileSync(join(dir, "surfaces.json"), JSON.stringify(surfaces));
  const manifest = {
    locationId: location.id,
    version: 1,
    frame: location.frame,
    origin,
    chunkSizeM: CHUNK,
    terrain: {
      url: `/maps/${location.id}/terrain.bin`,
      cols,
      rows,
      minNorth,
      minEast,
      cellM: CELL_M,
    },
    buildingsUrl: `/maps/${location.id}/buildings.json`,
    waterUrl: `/maps/${location.id}/water.json`,
    surfacesUrl: `/maps/${location.id}/surfaces.json`,
    chunks,
    landmarks,
    spawns: location.spawns,
    spawnChecks,
    datasets,
    googleHeightOffsetM: 0,
    osmBuildingCount: buildings.length,
  };
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2));
  console.log(`  wrote ${location.id}: ${cols}x${rows} terrain, ${buildings.length} buildings`);
  for (const check of spawnChecks) {
    console.log(
      `  spawn ${check.id}: sampled ${check.sampledElevationM?.toFixed(2)} catalog ${check.catalogElevationM} delta ${check.deltaM?.toFixed(2)}`,
    );
  }
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const only = new Set(process.argv.slice(2));
  for (const location of catalog.locations) {
    if (only.size > 0 && !only.has(location.id)) continue;
    await buildLocation(location);
  }
  writeFileSync(
    join(OUT, "README.md"),
    [
      "# Open-data maps",
      "",
      "Generated by `npm run maps:build`. Terrain comes from AWS Terrain Tiles (Terrarium).",
      "Buildings are OpenStreetMap footprints, © OpenStreetMap contributors, ODbL.",
      "Do not commit raw Terrarium PNGs or Overpass dumps.",
      "",
    ].join("\n"),
  );
}

if (!existsSync(join(root, "public/data/locations.json"))) {
  throw new Error("locations.json missing");
}

await main();
