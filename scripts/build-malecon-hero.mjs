#!/usr/bin/env node
/**
 * Build the Puerto Plata Malecón hero map from Copernicus GLO-30 and OSM.
 * Keyless. Does not bake Esri, Bing, Google, Maxar, or OpenAerialMap imagery.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(root, "public/maps/puerto-plata");
const CACHE = process.env.MALECON_CACHE ?? "/tmp/malecon-src";
const ORIGIN = { lat: 19.804147, lon: -70.695883, elevationM: 9.5 };
const PLAYABLE = { minNorth: -2341, maxNorth: 869, minEast: -1270, maxEast: 1874 };
const RING_A = {
  minNorth: PLAYABLE.minNorth - 256,
  maxNorth: PLAYABLE.maxNorth + 256,
  minEast: PLAYABLE.minEast - 256,
  maxEast: PLAYABLE.maxEast + 256,
  cellM: 5,
};
const RING_B = { minNorth: -5600, maxNorth: 3000, minEast: -3600, maxEast: 3600, cellM: 20 };
const GLO30_URL =
  "https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_N19_00_W071_00_DEM/Copernicus_DSM_COG_10_N19_00_W071_00_DEM.tif";
const OVERPASS = "https://maps.mail.ru/osm/tools/overpass/api/interpreter";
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
function geoToNed(lat, lon, heightM = ORIGIN.elevationM) {
  const ecef = geodeticToEcef(lat, lon, heightM);
  const o = geodeticToEcef(ORIGIN.lat, ORIGIN.lon, ORIGIN.elevationM);
  const dx = ecef.x - o.x;
  const dy = ecef.y - o.y;
  const dz = ecef.z - o.z;
  const lat0 = degToRad(ORIGIN.lat);
  const lon0 = degToRad(ORIGIN.lon);
  const sinLat = Math.sin(lat0);
  const cosLat = Math.cos(lat0);
  const sinLon = Math.sin(lon0);
  const cosLon = Math.cos(lon0);
  const east = -sinLon * dx + cosLon * dy;
  const north = -sinLat * cosLon * dx - sinLat * sinLon * dy + cosLat * dz;
  const up = cosLat * cosLon * dx + cosLat * sinLon * dy + sinLat * dz;
  return { north, east, up };
}
function nedToGeo(north, east) {
  // Local inverse is unnecessary for spawn output; callers keep the source lat/lon.
  return { north, east };
}

async function download(url, dest) {
  if (existsSync(dest)) return;
  const response = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
  if (!response.ok) throw new Error(`download failed ${response.status} ${url}`);
  writeFileSync(dest, Buffer.from(await response.arrayBuffer()));
}

async function fetchOsm(dest) {
  if (existsSync(dest)) return;
  const query = `[out:json][timeout:90];
(
  way(364534675); way(1342183281); way(48584883);
  way(543015485); way(853533982); way(543015486); way(722019891);
  way(254282388); node(2591559462);
  way(543015488); node(353471619); node(13217448321);
  way(364534254); way(1532347704);
  way(31970583); way(253448183); way(253448176); node(2591559316);
  node(5249695677); node(4497188844); way(210253635);
  way["building"](19.783,-70.708,19.812,-70.678);
  way["natural"="beach"](19.783,-70.708,19.812,-70.678);
  way["natural"="coastline"](19.75,-70.74,19.83,-70.65);
  way["highway"](19.783,-70.708,19.812,-70.678);
);
out geom;`;
  const response = await fetch(OVERPASS, {
    method: "POST",
    headers: { "User-Agent": USER_AGENT, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ data: query }),
  });
  if (!response.ok) throw new Error(`Overpass failed ${response.status}`);
  writeFileSync(dest, await response.text());
}

function loadDem() {
  const meta = JSON.parse(readFileSync(join(CACHE, "glo30-crop.tif.json"), "utf8"));
  const heights = new Float32Array(readFileSync(join(CACHE, "glo30-crop.tif.f32")).buffer);
  return { meta, heights };
}

function sampleDem(dem, lat, lon) {
  const { meta, heights } = dem;
  const u = (lon - meta.originLon) / meta.pixelLon - 0.5;
  const v = (lat - meta.originLat) / meta.pixelLat - 0.5;
  if (u < 0 || v < 0 || u > meta.width - 1 || v > meta.height - 1) return null;
  const c0 = Math.floor(u);
  const r0 = Math.floor(v);
  const c1 = Math.min(meta.width - 1, c0 + 1);
  const r1 = Math.min(meta.height - 1, r0 + 1);
  const tx = u - c0;
  const ty = v - r0;
  const h00 = heights[r0 * meta.width + c0];
  const h10 = heights[r0 * meta.width + c1];
  const h01 = heights[r1 * meta.width + c0];
  const h11 = heights[r1 * meta.width + c1];
  return h00 * (1 - tx) * (1 - ty) + h10 * tx * (1 - ty) + h01 * (1 - tx) * ty + h11 * tx * ty;
}

function nedToLatLon(north, east) {
  // Iterate a local ENU inverse around the origin. Accurate enough for DEM lookup.
  let lat = ORIGIN.lat + north / 111320;
  let lon = ORIGIN.lon + east / (111320 * Math.cos(degToRad(ORIGIN.lat)));
  for (let i = 0; i < 4; i++) {
    const p = geoToNed(lat, lon);
    lat += (north - p.north) / 111320;
    lon += (east - p.east) / (111320 * Math.cos(degToRad(lat)));
  }
  return { lat, lon };
}

function pointInRing(north, east, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ni, ei] = ring[i];
    const [nj, ej] = ring[j];
    const crosses = ei > east !== ej > east && north < ((nj - ni) * (east - ei)) / (ej - ei + 0) + ni;
    if (crosses) inside = !inside;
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

function chainCoast(ways) {
  const unused = ways.map((way) => way.slice());
  const chains = [];
  while (unused.length) {
    let chain = unused.pop();
    let grew = true;
    while (grew) {
      grew = false;
      for (let i = 0; i < unused.length; i++) {
        const way = unused[i];
        const head = chain[0];
        const tail = chain[chain.length - 1];
        const same = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1.5;
        if (same(tail, way[0])) chain = chain.concat(way.slice(1));
        else if (same(tail, way[way.length - 1])) chain = chain.concat(way.slice(0, -1).reverse());
        else if (same(head, way[way.length - 1])) chain = way.slice(0, -1).concat(chain);
        else if (same(head, way[0])) chain = way.slice(1).reverse().concat(chain);
        else continue;
        unused.splice(i, 1);
        grew = true;
        break;
      }
    }
    chains.push(chain);
  }
  chains.sort((a, b) => b.length - a.length);
  return chains[0];
}

function offsetLine(line, dist) {
  const out = [];
  for (let i = 0; i < line.length; i++) {
    const prev = line[Math.max(0, i - 1)];
    const next = line[Math.min(line.length - 1, i + 1)];
    const dn = next[0] - prev[0];
    const de = next[1] - prev[1];
    const len = Math.hypot(dn, de) || 1;
    // Right normal of west-to-east travel is north, the seaward side of this avenue.
    out.push([line[i][0] + (de / len) * dist, line[i][1] - (dn / len) * dist]);
  }
  return out;
}

function stripPolygon(center, innerM, outerM) {
  const inner = offsetLine(center, innerM);
  const outer = offsetLine(center, outerM);
  return inner.concat(outer.reverse());
}

function hashId(id) {
  let h = 2166136261;
  for (const ch of String(id)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

function ringArea(ring) {
  let area = 0;
  for (let i = 0; i < ring.length; i++) {
    const [n0, e0] = ring[i];
    const [n1, e1] = ring[(i + 1) % ring.length];
    area += e0 * n1 - e1 * n0;
  }
  return Math.abs(area) / 2;
}

function writeTerrain(path, grid) {
  const buf = Buffer.alloc(32 + grid.heights.length * 4);
  buf.write("AETH", 0);
  buf.writeUInt32LE(1, 4);
  buf.writeUInt32LE(grid.cols, 8);
  buf.writeUInt32LE(grid.rows, 12);
  buf.writeFloatLE(grid.minNorth, 16);
  buf.writeFloatLE(grid.minEast, 20);
  buf.writeFloatLE(grid.cellM, 24);
  buf.writeFloatLE(ORIGIN.elevationM, 28);
  for (let i = 0; i < grid.heights.length; i++) buf.writeFloatLE(grid.heights[i], 32 + i * 4);
  writeFileSync(path, buf);
}

function sampleGrid(grid, north, east) {
  const u = (east - grid.minEast) / grid.cellM;
  const v = (north - grid.minNorth) / grid.cellM;
  if (u < 0 || v < 0 || u > grid.cols - 1 || v > grid.rows - 1) return null;
  const c0 = Math.floor(u);
  const r0 = Math.floor(v);
  const c1 = Math.min(grid.cols - 1, c0 + 1);
  const r1 = Math.min(grid.rows - 1, r0 + 1);
  const tx = u - c0;
  const ty = v - r0;
  const h00 = grid.heights[r0 * grid.cols + c0];
  const h10 = grid.heights[r0 * grid.cols + c1];
  const h01 = grid.heights[r1 * grid.cols + c0];
  const h11 = grid.heights[r1 * grid.cols + c1];
  return h00 * (1 - tx) * (1 - ty) + h10 * tx * (1 - ty) + h01 * (1 - tx) * ty + h11 * tx * ty;
}

function buildGrid(dem, ring, coast, seaPoly, authored) {
  const cols = Math.round((ring.maxEast - ring.minEast) / ring.cellM) + 1;
  const rows = Math.round((ring.maxNorth - ring.minNorth) / ring.cellM) + 1;
  const heights = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    const north = ring.minNorth + r * ring.cellM;
    for (let c = 0; c < cols; c++) {
      const east = ring.minEast + c * ring.cellM;
      const geo = nedToLatLon(north, east);
      let height = sampleDem(dem, geo.lat, geo.lon);
      if (height === null || !Number.isFinite(height)) height = 0;
      const sea = pointInRing(north, east, seaPoly);
      const shoreM = distToLine(north, east, coast);
      if (sea) {
        height = 0;
      } else if (shoreM < 15 && !authored.beach(north, east)) {
        height = Math.max(height, 0.6);
      }
      // Keep the promenade and avenue on the raw GLO-30 surface. The seawall mesh is the drop to the sea.
      if (!sea && authored.fort(north, east)) height = Math.max(height, authored.fortM);
      heights[r * cols + c] = height;
    }
  }
  // Light 3x3 median on land so GLO-30 building bumps do not seat the town.
  const smooth = new Float32Array(heights);
  for (let r = 1; r < rows - 1; r++) {
    for (let c = 1; c < cols - 1; c++) {
      const north = ring.minNorth + r * ring.cellM;
      const east = ring.minEast + c * ring.cellM;
      if (pointInRing(north, east, seaPoly)) continue;
      const window = [];
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) window.push(heights[(r + dr) * cols + (c + dc)]);
      window.sort((a, b) => a - b);
      smooth[r * cols + c] = window[4];
    }
  }
  return { cols, rows, minNorth: ring.minNorth, minEast: ring.minEast, cellM: ring.cellM, heights: smooth };
}

function solar(lat, lon, dateIso, hourLocal, utcOffset) {
  const date = new Date(`${dateIso}T${String(hourLocal).padStart(2, "0")}:00:00Z`);
  date.setUTCHours(hourLocal - utcOffset);
  const start = Date.UTC(date.getUTCFullYear(), 0, 0);
  const day = (date.getTime() - start) / 86400000;
  const gamma = ((2 * Math.PI) / 365) * (day - 1 + (hourLocal - 12) / 24);
  const eqtime =
    229.18 *
    (0.000075 + 0.001868 * Math.cos(gamma) - 0.032077 * Math.sin(gamma) - 0.014615 * Math.cos(2 * gamma) - 0.040849 * Math.sin(2 * gamma));
  const decl =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) +
    0.00148 * Math.sin(3 * gamma);
  const timeOffset = eqtime + 4 * lon - 60 * utcOffset;
  const tst = hourLocal * 60 + timeOffset;
  const ha = degToRad(tst / 4 - 180);
  const latR = degToRad(lat);
  const cosZenith = Math.sin(latR) * Math.sin(decl) + Math.cos(latR) * Math.cos(decl) * Math.cos(ha);
  const zenith = Math.acos(Math.max(-1, Math.min(1, cosZenith)));
  const elevationDeg = 90 - (zenith * 180) / Math.PI;
  const az = Math.atan2(Math.sin(ha), Math.cos(ha) * Math.sin(latR) - Math.tan(decl) * Math.cos(latR));
  let azimuthDeg = (az * 180) / Math.PI + 180;
  if (azimuthDeg < 0) azimuthDeg += 360;
  return { azimuthDeg, elevationDeg };
}

function clearOf(north, east, buildings, props, seaPoly, roads) {
  if (pointInRing(north, east, seaPoly)) return false;
  for (const building of buildings) {
    if (pointInRing(north, east, building.ring)) return false;
    if (distToLine(north, east, building.ring) < 3) return false;
  }
  for (const prop of props) {
    if (Math.hypot(north - prop.north, east - prop.east) < 3) return false;
  }
  for (const road of roads) {
    if (distToLine(north, east, road) < 8) return false;
  }
  return true;
}

function snapSpawn(seed, buildings, props, seaPoly, roads, grid) {
  if (clearOf(seed.north, seed.east, buildings, props, seaPoly, roads)) return seed;
  for (let radius = 4; radius <= 80; radius += 4) {
    for (let k = 0; k < 16; k++) {
      const ang = (k / 16) * Math.PI * 2;
      const north = seed.north + Math.cos(ang) * radius;
      const east = seed.east + Math.sin(ang) * radius;
      if (clearOf(north, east, buildings, props, seaPoly, roads) && sampleGrid(grid, north, east) !== null) {
        const geo = nedToLatLon(north, east);
        return { ...seed, north, east, lat: geo.lat, lon: geo.lon, snapped: true };
      }
    }
  }
  return seed;
}

async function main() {
  mkdirSync(CACHE, { recursive: true });
  mkdirSync(OUT, { recursive: true });
  await download(GLO30_URL, join(CACHE, "glo30.tif"));
  if (!existsSync(join(CACHE, "glo30-crop.tif.f32"))) {
    const exported = spawnSync("python3", [join(root, "scripts/export-glo30.py"), join(CACHE, "glo30.tif"), join(CACHE, "glo30-crop.tif")], {
      encoding: "utf8",
    });
    if (exported.status !== 0) throw new Error(exported.stderr || "GLO-30 export failed");
  }
  await fetchOsm(join(CACHE, "osm.json"));
  const dem = loadDem();
  const osm = JSON.parse(readFileSync(join(CACHE, "osm.json"), "utf8"));
  const byId = new Map(osm.elements.map((el) => [el.id, el]));

  const coastWays = osm.elements
    .filter((el) => el.tags?.natural === "coastline" && el.geometry)
    .map((el) => el.geometry.map((p) => {
      const ned = geoToNed(p.lat, p.lon);
      return [ned.north, ned.east];
    }));
  const coast = chainCoast(coastWays);
  if (!coast || coast.length < 8) throw new Error("coastline chain failed");

  // Sea is north of this coast. Close the polygon on the backdrop's north edge.
  const seaPoly = coast.concat([
    [RING_B.maxNorth, coast[coast.length - 1][1]],
    [RING_B.maxNorth, coast[0][1]],
    coast[0],
  ]);

  const roadEl = byId.get(543015485);
  const linkEl = byId.get(853533982);
  if (!roadEl?.geometry) throw new Error("Malecón avenue missing");
  const road = roadEl.geometry.map((p) => {
    const ned = geoToNed(p.lat, p.lon);
    return [ned.north, ned.east];
  });
  const link = (linkEl?.geometry ?? []).map((p) => {
    const ned = geoToNed(p.lat, p.lon);
    return [ned.north, ned.east];
  });
  const avenue = link.length ? link.slice().reverse().concat(road.slice(1)) : road;
  const roadPoly = stripPolygon(avenue, -7, 7);
  const promenadePoly = stripPolygon(avenue, 7, 19);
  const sidewalkPoly = stripPolygon(avenue, -10, -7);

  const beachEl = osm.elements.find((el) => el.tags?.natural === "beach" && el.geometry);
  const beachRing = (beachEl?.geometry ?? []).map((p) => {
    const ned = geoToNed(p.lat, p.lon);
    return [ned.north, ned.east];
  });
  const fortEl = byId.get(254282388);
  const fortRing = fortEl.geometry.map((p) => {
    const ned = geoToNed(p.lat, p.lon);
    return [ned.north, ned.east];
  });

  const deckSamples = promenadePoly.map(([n, e]) => {
    const geo = nedToLatLon(n, e);
    return sampleDem(dem, geo.lat, geo.lon) ?? 4;
  });
  const deckM = Math.max(2.2, deckSamples.sort((a, b) => a - b)[Math.floor(deckSamples.length / 2)] ?? 4);
  const fortM = 9.4;

  const authored = {
    deckM,
    fortM,
    promenade: (n, e) => pointInRing(n, e, promenadePoly),
    road: (n, e) => pointInRing(n, e, roadPoly) || pointInRing(n, e, sidewalkPoly),
    beach: (n, e) => beachRing.length > 2 && pointInRing(n, e, beachRing),
    fort: (n, e) => pointInRing(n, e, fortRing),
  };

  const gridA = buildGrid(dem, RING_A, coast, seaPoly, authored);
  const gridB = buildGrid(dem, RING_B, coast, seaPoly, authored);
  writeTerrain(join(OUT, "terrain.bin"), gridA);
  writeTerrain(join(OUT, "terrain-backdrop.bin"), gridB);

  const buildings = [];
  for (const el of osm.elements) {
    if (!el.tags?.building || !el.geometry || el.id === 254282388) continue;
    const ring = el.geometry.map((p) => {
      const ned = geoToNed(p.lat, p.lon);
      return [ned.north, ned.east];
    });
    if (ring.length < 4) continue;
    const tags = el.tags;
    let heightM = Number.parseFloat(tags.height);
    if (!Number.isFinite(heightM)) {
      const levels = Number.parseFloat(tags["building:levels"]);
      if (Number.isFinite(levels)) heightM = levels * 3.2;
      else {
        const area = ringArea(ring);
        const h = hashId(el.id);
        heightM = area < 80 ? 3.2 : area < 220 ? 6.4 : 9.6;
        if (h % 7 === 0) heightM += 3.2;
      }
    }
    const palette = ["#f3e6c8", "#f6efd2", "#d7efe4", "#d5e7f6", "#f3d2c4", "#f7f4ee"];
    const roofs = ["#8d9094", "#a35448", "#6d8a62", "#cfc6b4"];
    const h = hashId(el.id);
    buildings.push({
      id: `way/${el.id}`,
      heightM,
      ring,
      levels: Math.max(1, Math.round(heightM / 3.2)),
      roof: h % 3 === 0 ? "flat" : h % 2 === 0 ? "hip" : "gable",
      facade: palette[h % palette.length],
      roofColour: roofs[h % roofs.length],
      material: "concrete",
      tags: { building: tags.building },
    });
  }
  writeFileSync(join(OUT, "buildings.json"), JSON.stringify({ buildings }));

  writeFileSync(
    join(OUT, "water.json"),
    JSON.stringify({
      polygons: [{ id: "sea-malecon", outer: seaPoly, inners: [], ring: seaPoly, source: "OSM coastline closed on the backdrop ring" }],
    }),
  );

  const props = [];
  const samples = [];
  for (let i = 0; i < avenue.length - 1; i++) {
    const a = avenue[i];
    const b = avenue[i + 1];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.round(len / 2));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      samples.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  let walked = 0;
  let nextPalm = 0;
  let nextLamp = 8;
  let nextBench = 14;
  for (let i = 1; i < samples.length; i++) {
    walked += Math.hypot(samples[i][0] - samples[i - 1][0], samples[i][1] - samples[i - 1][1]);
    const place = (kind, offset) => {
      const prev = samples[i - 1];
      const cur = samples[i];
      const dn = cur[0] - prev[0];
      const de = cur[1] - prev[1];
      const len = Math.hypot(dn, de) || 1;
      const north = cur[0] + (-de / len) * offset;
      const east = cur[1] + (dn / len) * offset;
      if (buildings.some((building) => pointInRing(north, east, building.ring))) return;
      props.push({
        kind,
        north,
        east,
        authored: true,
      });
    };
    if (walked >= nextPalm) {
      place("palm", 13);
      nextPalm += 9;
    }
    if (walked >= nextLamp) {
      place("lamp", 11);
      nextLamp += 25;
    }
    if (walked >= nextBench) {
      place("bench", 15);
      nextBench += 30;
    }
  }

  const lighthouse = byId.get(2591559462);
  const lightNed = geoToNed(lighthouse.lat, lighthouse.lon);
  const hero = {
    promenade: promenadePoly,
    road: roadPoly,
    sidewalk: sidewalkPoly,
    beach: beachRing,
    seawall: offsetLine(avenue, 19),
    coast,
    deckM,
    props,
    landmarks: [
      { id: "fortaleza", kind: "fort", ring: fortRing, heightM: 9, heightEstimated: true, wallHeightM: 9 },
      { id: "lighthouse", kind: "lighthouse", north: lightNed.north, east: lightNed.east, heightM: 24, heightEstimated: true },
      { id: "amphitheatre", kind: "monument", ...( () => { const el = byId.get(543015488); const p = el.geometry[0]; const ned = geoToNed(p.lat, p.lon); return { north: ned.north, east: ned.east }; })() },
    ],
    backdrop: {
      peak: { lat: 19.7638925, lon: -70.7097373, elevationM: 790.3 },
      christ: { lat: 19.7641505, lon: -70.7102757, heightM: 12, heightEstimated: true },
      teleferico: (byId.get(31970583)?.geometry ?? []).map((p) => {
        const ned = geoToNed(p.lat, p.lon);
        return [ned.north, ned.east];
      }),
    },
  };
  writeFileSync(join(OUT, "hero.json"), JSON.stringify(hero));

  const spawnSeeds = [
    { id: "pp-malecon-promenade", name: "Malecón promenade", lat: 19.798133, lon: -70.686823, headingDeg: 305, aglM: 2.5 },
    { id: "pp-malecon-east", name: "Malecón east curve", lat: 19.796862, lon: -70.684991, headingDeg: 310, aglM: 3 },
    { id: "pp-malecon-west", name: "Malecón west, toward the fort", lat: 19.798653, lon: -70.688834, headingDeg: 300, aglM: 3 },
    { id: "pp-fortaleza-approach", name: "Fortaleza San Felipe, from the Puntilla", lat: 19.8034, lon: -70.6952, headingDeg: 330, aglM: 12 },
    { id: "pp-puntilla-overlook", name: "Puntilla Malecón footway by the fort", lat: 19.8044, lon: -70.6956, headingDeg: 125, aglM: 6 },
    { id: "pp-long-beach", name: "Beach east of the Malecón", lat: 19.7946, lon: -70.6783, headingDeg: 290, aglM: 3 },
  ];
  const roadLines = osm.elements
    .filter((el) => el.tags?.highway && el.geometry)
    .map((el) => el.geometry.map((p) => {
      const ned = geoToNed(p.lat, p.lon);
      return [ned.north, ned.east];
    }));
  const spawns = spawnSeeds.map((seed) => {
    const ned = geoToNed(seed.lat, seed.lon);
    let snapped = snapSpawn({ ...seed, north: ned.north, east: ned.east }, buildings, props, seaPoly, roadLines, gridA);
    const prefer =
      seed.id.startsWith("pp-malecon") ? promenadePoly : seed.id === "pp-long-beach" ? beachRing : null;
    if (prefer && prefer.length > 2 && !pointInRing(snapped.north, snapped.east, prefer)) {
      let best = null;
      for (let n = RING_A.minNorth; n <= RING_A.maxNorth; n += 5) {
        for (let e = RING_A.minEast; e <= RING_A.maxEast; e += 5) {
          if (!pointInRing(n, e, prefer)) continue;
          if (!clearOf(n, e, buildings, props, seaPoly, seed.id === "pp-long-beach" ? [] : roadLines)) continue;
          const d = Math.hypot(n - ned.north, e - ned.east);
          if (!best || d < best.d) best = { n, e, d };
        }
      }
      if (best) {
        const geo = nedToLatLon(best.n, best.e);
        snapped = { ...snapped, north: best.n, east: best.e, lat: geo.lat, lon: geo.lon, snapped: true };
      }
    }
    const terrainElevationM = sampleGrid(gridA, snapped.north, snapped.east);
    if (terrainElevationM === null) throw new Error(`spawn ${seed.id} outside terrain`);
    return {
      id: seed.id,
      name: seed.name,
      lat: snapped.lat,
      lon: snapped.lon,
      headingDeg: seed.headingDeg,
      aglM: seed.aglM,
      terrainElevationM: Number(terrainElevationM.toFixed(3)),
      altM: Number((terrainElevationM + seed.aglM).toFixed(3)),
      validated: true,
      north: snapped.north,
      east: snapped.east,
      source: "Malecón hero build, conditioned GLO-30 grid",
    };
  });

  const sun = solar(19.8, -70.69, "2026-12-21", 10, -4);
  const chunks = [];
  for (let n = Math.floor(RING_A.minNorth / 512); n <= Math.floor(RING_A.maxNorth / 512); n++) {
    for (let e = Math.floor(RING_A.minEast / 512); e <= Math.floor(RING_A.maxEast / 512); e++) {
      chunks.push({
        id: `${n}_${e}`,
        url: "/maps/puerto-plata/terrain.bin",
        boundsLocal: [n * 512, e * 512, (n + 1) * 512, (e + 1) * 512],
        lod: 0,
        collision: true,
      });
    }
  }

  const manifest = {
    locationId: "puerto-plata",
    version: 2,
    frame: { world: "NED", body: "FRD", anchor: "origin" },
    origin: ORIGIN,
    chunkSizeM: 512,
    terrain: {
      url: "/maps/puerto-plata/terrain.bin",
      backdropUrl: "/maps/puerto-plata/terrain-backdrop.bin",
      cols: gridA.cols,
      rows: gridA.rows,
      minNorth: gridA.minNorth,
      minEast: gridA.minEast,
      cellM: gridA.cellM,
      source: "Copernicus DEM GLO-30",
    },
    buildingsUrl: "/maps/puerto-plata/buildings.json",
    waterUrl: "/maps/puerto-plata/water.json",
    heroUrl: "/maps/puerto-plata/hero.json",
    bounds: {
      playable: {
        south: 19.783,
        west: -70.708,
        north: 19.812,
        east: -70.678,
        ned: PLAYABLE,
        ceilingM: 300,
        softMarginM: 150,
      },
      backdrop: { ned: { minNorth: RING_B.minNorth, maxNorth: RING_B.maxNorth, minEast: RING_B.minEast, maxEast: RING_B.maxEast } },
    },
    sun: { localTime: "10:00", utcOffset: -4, date: "2026-12-21", azimuthDeg: sun.azimuthDeg, elevationDeg: sun.elevationDeg },
    chunks,
    landmarks: [{ id: "fortaleza-san-felipe", url: "/maps/puerto-plata/hero.json", collision: true }],
    spawns: spawns.map(({ north, east, ...spawn }) => spawn),
    datasets: [
      {
        name: "OpenStreetMap",
        license: "ODbL-1.0",
        licenseUrl: "https://opendatacommons.org/licenses/odbl/1-0/",
        attribution: "© OpenStreetMap contributors",
        sourceUrl: "https://www.openstreetmap.org/copyright",
        commercialUse: true,
      },
      {
        name: "Copernicus DEM GLO-30",
        license: "Copernicus DEM licence",
        licenseUrl: "https://docs.sentinel-hub.com/api/latest/static/files/data/dem/resources/license/License-COPDEM-30.pdf",
        attribution:
          "produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved",
        notice:
          "The organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30",
        sourceUrl: GLO30_URL,
        commercialUse: true,
      },
    ],
    osmBuildingCount: buildings.length,
    googleHeightOffsetM: 0,
  };
  writeFileSync(join(OUT, "manifest.json"), JSON.stringify(manifest));
  writeFileSync(join(OUT, "spawns.resampled.json"), JSON.stringify(spawns, null, 2));

  const catalogPath = join(root, "public/data/locations.json");
  const catalog = JSON.parse(readFileSync(catalogPath, "utf8"));
  for (const location of catalog.locations) {
    location.hidden = location.id !== "puerto-plata" && location.id !== "test-field";
    if (location.id === "puerto-plata") {
      location.name = "Puerto Plata — Malecón";
      location.defaultSpawnId = "pp-malecon-promenade";
      const rebuilt = spawns.map(({ north, east, ...spawn }) => spawn);
      const rebuiltIds = new Set(rebuilt.map((spawn) => spawn.id));
      location.spawns = rebuilt.concat(location.spawns.filter((spawn) => !rebuiltIds.has(spawn.id)));
    }
  }
  writeFileSync(catalogPath, JSON.stringify(catalog, null, 2) + "\n");

  console.log(JSON.stringify({ buildings: buildings.length, props: props.length, deckM, spawns, sun, terrainA: gridA.heights.length, terrainB: gridB.heights.length }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
