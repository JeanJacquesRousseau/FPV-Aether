/**
 * Assemble OSM water into closed multipolygons with outer and inner rings.
 * Fetch/parse failures throw; callers must not write empty polygons silently.
 */

const ENDPOINT_EPS = 1e-7;

export function isWaterFeature(tags = {}) {
  if (!tags) return false;
  if (tags.natural === "coastline") return false;
  if (tags.natural === "water") return true;
  if (tags.waterway === "riverbank") return true;
  if (tags.water === "river") return true;
  if (typeof tags.water === "string" && tags.water.length > 0) return true;
  return false;
}

export function isCoastlineFeature(tags = {}) {
  return tags?.natural === "coastline";
}

function nearlySame(a, b, eps = ENDPOINT_EPS) {
  return Math.abs(a[0] - b[0]) <= eps && Math.abs(a[1] - b[1]) <= eps;
}

export function closeRing(ring) {
  if (!Array.isArray(ring) || ring.length < 3) {
    throw new Error("water ring has fewer than 3 vertices");
  }
  const out = ring.map((p) => [p[0], p[1]]);
  if (!nearlySame(out[0], out[out.length - 1])) out.push([out[0][0], out[0][1]]);
  if (out.length < 4) throw new Error("water ring is not closed");
  return out;
}

export function ringIsClosed(ring) {
  return Array.isArray(ring) && ring.length >= 4 && nearlySame(ring[0], ring[ring.length - 1], 1e-9);
}

function geometryToLatLon(geometry) {
  if (!Array.isArray(geometry) || geometry.length < 2) return null;
  return geometry.map((p) => {
    if (Array.isArray(p)) return [p[0], p[1]];
    if (typeof p?.lat === "number" && typeof p?.lon === "number") return [p.lat, p.lon];
    throw new Error("OSM geometry point is missing lat/lon");
  });
}

function joinWays(ways) {
  const unused = ways.map((way) => way.slice());
  const rings = [];
  while (unused.length > 0) {
    let current = unused.pop();
    let grew = true;
    while (grew) {
      grew = false;
      if (current.length >= 2 && nearlySame(current[0], current[current.length - 1])) break;
      for (let i = 0; i < unused.length; i++) {
        const candidate = unused[i];
        const head = current[0];
        const tail = current[current.length - 1];
        const cHead = candidate[0];
        const cTail = candidate[candidate.length - 1];
        if (nearlySame(tail, cHead)) {
          current = current.concat(candidate.slice(1));
        } else if (nearlySame(tail, cTail)) {
          current = current.concat(candidate.slice(0, -1).reverse());
        } else if (nearlySame(head, cTail)) {
          current = candidate.slice(0, -1).concat(current);
        } else if (nearlySame(head, cHead)) {
          current = candidate.slice(1).reverse().concat(current);
        } else {
          continue;
        }
        unused.splice(i, 1);
        grew = true;
        break;
      }
    }
    if (current.length < 4 || !nearlySame(current[0], current[current.length - 1])) {
      throw new Error("OSM water ways did not assemble into a closed ring");
    }
    rings.push(closeRing(current));
  }
  return rings;
}

function ringArea(ring) {
  let area = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    area += ring[i][1] * ring[i + 1][0] - ring[i + 1][1] * ring[i][0];
  }
  return area / 2;
}

function pointInRing(lat, lon, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [yi, xi] = ring[i];
    const [yj, xj] = ring[j];
    const intersects = xi > lon !== xj > lon && lat < ((yj - yi) * (lon - xi)) / (xj - xi + 0.0) + yi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function ringCentroid(ring) {
  let lat = 0;
  let lon = 0;
  const n = ring.length - (nearlySame(ring[0], ring[ring.length - 1]) ? 1 : 0);
  for (let i = 0; i < n; i++) {
    lat += ring[i][0];
    lon += ring[i][1];
  }
  return [lat / n, lon / n];
}

function memberWays(relation, role) {
  const ways = [];
  for (const member of relation.members ?? []) {
    if (member.type && member.type !== "way") continue;
    const memberRole = member.role || "outer";
    if (role === "outer" && memberRole !== "outer" && memberRole !== "") continue;
    if (role === "inner" && memberRole !== "inner") continue;
    const geom = geometryToLatLon(member.geometry);
    if (!geom) throw new Error(`relation ${relation.id} member ${member.ref ?? "?"} has no geometry`);
    ways.push(geom);
  }
  return ways;
}

export function assembleWaterPolygons(elements) {
  if (!Array.isArray(elements)) throw new Error("OSM water payload is not an element list");
  const polygons = [];
  const consumedWays = new Set();

  for (const el of elements) {
    if (el.type !== "relation" || !isWaterFeature(el.tags)) continue;
    const outerWays = memberWays(el, "outer");
    const innerWays = memberWays(el, "inner");
    if (outerWays.length === 0 && innerWays.length === 0) {
      // Centre-line or empty water relations are not polygons.
      continue;
    }
    const outers = joinWays(outerWays);
    const inners = innerWays.length > 0 ? joinWays(innerWays) : [];
    if (outers.length === 0) throw new Error(`water relation ${el.id} has no outer ring`);
    const holesFor = outers.map(() => []);
    for (const inner of inners) {
      const [lat, lon] = ringCentroid(inner);
      let best = -1;
      let bestArea = Infinity;
      for (let i = 0; i < outers.length; i++) {
        if (!pointInRing(lat, lon, outers[i])) continue;
        const area = Math.abs(ringArea(outers[i]));
        if (area < bestArea) {
          bestArea = area;
          best = i;
        }
      }
      if (best < 0) throw new Error(`water relation ${el.id} inner ring is not inside an outer ring`);
      holesFor[best].push(inner);
    }
    for (let i = 0; i < outers.length; i++) {
      polygons.push({ outer: outers[i], inners: holesFor[i] });
    }
    for (const member of el.members ?? []) {
      if (member.ref != null) consumedWays.add(member.ref);
    }
  }

  for (const el of elements) {
    if (el.type !== "way" || !isWaterFeature(el.tags)) continue;
    if (consumedWays.has(el.id)) continue;
    const geom = geometryToLatLon(el.geometry);
    if (!geom) throw new Error(`water way ${el.id} has no geometry`);
    polygons.push({ outer: closeRing(geom), inners: [] });
  }

  return polygons;
}

function clipSegment(a, b, bbox) {
  // Liang-Barsky in lon/lat: x=lon, y=lat
  let x0 = a[1];
  let y0 = a[0];
  let x1 = b[1];
  let y1 = b[0];
  const dx = x1 - x0;
  const dy = y1 - y0;
  let t0 = 0;
  let t1 = 1;
  const checks = [
    [-dx, x0 - bbox.west],
    [dx, bbox.east - x0],
    [-dy, y0 - bbox.south],
    [dy, bbox.north - y0],
  ];
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-18) {
      if (q < 0) return null;
      continue;
    }
    const r = q / p;
    if (p < 0) {
      if (r > t1) return null;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return null;
      if (r < t1) t1 = r;
    }
  }
  return [
    [y0 + t0 * dy, x0 + t0 * dx],
    [y0 + t1 * dy, x0 + t1 * dx],
  ];
}

function clipChainToBbox(chain, bbox) {
  const pieces = [];
  let current = [];
  for (let i = 0; i < chain.length - 1; i++) {
    const clipped = clipSegment(chain[i], chain[i + 1], bbox);
    if (!clipped) {
      if (current.length >= 2) pieces.push(current);
      current = [];
      continue;
    }
    if (current.length === 0) current.push(clipped[0]);
    else if (!nearlySame(current[current.length - 1], clipped[0], 1e-9)) {
      if (current.length >= 2) pieces.push(current);
      current = [clipped[0]];
    }
    current.push(clipped[1]);
  }
  if (current.length >= 2) pieces.push(current);
  return pieces;
}

function onBoundary(point, bbox, eps = 1e-8) {
  const [lat, lon] = point;
  const onWest = Math.abs(lon - bbox.west) <= eps && lat >= bbox.south - eps && lat <= bbox.north + eps;
  const onEast = Math.abs(lon - bbox.east) <= eps && lat >= bbox.south - eps && lat <= bbox.north + eps;
  const onSouth = Math.abs(lat - bbox.south) <= eps && lon >= bbox.west - eps && lon <= bbox.east + eps;
  const onNorth = Math.abs(lat - bbox.north) <= eps && lon >= bbox.west - eps && lon <= bbox.east + eps;
  return onWest || onEast || onSouth || onNorth;
}

function boundaryParam(point, bbox) {
  const [lat, lon] = point;
  const width = bbox.east - bbox.west;
  const height = bbox.north - bbox.south;
  const eps = 1e-7;
  if (Math.abs(lat - bbox.south) <= eps) return (lon - bbox.west) / width;
  if (Math.abs(lon - bbox.east) <= eps) return 1 + (lat - bbox.south) / height;
  if (Math.abs(lat - bbox.north) <= eps) return 2 + (bbox.east - lon) / width;
  if (Math.abs(lon - bbox.west) <= eps) return 3 + (bbox.north - lat) / height;
  throw new Error("coastline endpoint is not on the map bbox");
}

function pointFromBoundaryParam(param, bbox) {
  const width = bbox.east - bbox.west;
  const height = bbox.north - bbox.south;
  let t = param;
  while (t < 0) t += 4;
  while (t >= 4) t -= 4;
  if (t < 1) return [bbox.south, bbox.west + t * width];
  if (t < 2) return [bbox.south + (t - 1) * height, bbox.east];
  if (t < 3) return [bbox.north, bbox.east - (t - 2) * width];
  return [bbox.north - (t - 3) * height, bbox.west];
}

function walkBoundary(fromParam, toParam, bbox) {
  // Counter-clockwise along the bbox so the sea polygon keeps water on the
  // right of the OSM coastline.
  const points = [];
  let cursor = fromParam;
  const end = toParam >= fromParam ? toParam - 4 : toParam;
  const corners = [0, 1, 2, 3, 4];
  for (const corner of corners.slice().reverse()) {
    const wrapped = corner === 0 ? 4 : corner;
    let value = wrapped;
    if (value > cursor) value -= 4;
    if (value < cursor - 1e-12 && value > end + 1e-12) {
      points.push(pointFromBoundaryParam(corner === 4 ? 0 : corner, bbox));
    }
  }
  points.push(pointFromBoundaryParam(toParam, bbox));
  return points;
}

function assembleCoastChains(ways, bbox) {
  const clipped = [];
  for (const way of ways) {
    clipped.push(...clipChainToBbox(way, bbox));
  }
  const unused = clipped.map((chain) => chain.slice());
  const chains = [];
  while (unused.length > 0) {
    let current = unused.pop();
    let grew = true;
    while (grew) {
      grew = false;
      if (nearlySame(current[0], current[current.length - 1])) break;
      for (let i = 0; i < unused.length; i++) {
        const candidate = unused[i];
        // Coastline direction is significant: land is left, water is right.
        // Join tail-to-head or prepend head-to-tail. Never reverse a way.
        if (nearlySame(current[current.length - 1], candidate[0])) {
          current = current.concat(candidate.slice(1));
        } else if (nearlySame(current[0], candidate[candidate.length - 1])) {
          current = candidate.slice(0, -1).concat(current);
        } else {
          continue;
        }
        unused.splice(i, 1);
        grew = true;
        break;
      }
    }
    chains.push(current);
  }
  return chains;
}

/**
 * Close OSM coastline chains against the map bbox. OSM coastline has land on the
 * left and water on the right. Sea polygons follow each coastline chain, then
 * walk the bbox counter-clockwise to the next chain so water stays on the right.
 */
export function coastlineToPolygons(elements, bbox) {
  const ways = [];
  for (const el of elements) {
    if (el.type !== "way" || !isCoastlineFeature(el.tags)) continue;
    const geom = geometryToLatLon(el.geometry);
    if (!geom) throw new Error(`coastline way ${el.id} has no geometry`);
    ways.push(geom);
  }
  if (ways.length === 0) return [];

  const chains = assembleCoastChains(ways, bbox);
  const polygons = [];
  const open = [];
  const islands = [];
  for (const chain of chains) {
    if (chain.length >= 4 && nearlySame(chain[0], chain[chain.length - 1])) {
      // Closed coastline rings are islands. They become holes in the sea polygon.
      islands.push(closeRing(chain));
      continue;
    }
    if (!onBoundary(chain[0], bbox) || !onBoundary(chain[chain.length - 1], bbox)) {
      throw new Error("clipped coastline chain does not start and end on the map bbox");
    }
    open.push(chain);
  }
  if (open.length === 0) return [];

  const used = new Array(open.length).fill(false);
  for (let start = 0; start < open.length; start++) {
    if (used[start]) continue;
    const ring = [];
    let index = start;
    let guard = 0;
    while (!used[index]) {
      if (guard++ > open.length + 2) throw new Error("coastline bbox walk did not close");
      used[index] = true;
      const chain = open[index];
      for (const point of chain) ring.push(point);
      const exitParam = boundaryParam(chain[chain.length - 1], bbox);
      let best = -1;
      let bestDelta = Infinity;
      for (let i = 0; i < open.length; i++) {
        const entry = boundaryParam(open[i][0], bbox);
        let delta = exitParam - entry;
        if (delta <= 1e-12) delta += 4;
        if (delta < bestDelta) {
          bestDelta = delta;
          best = i;
        }
      }
      if (best < 0) throw new Error("coastline bbox walk found no next chain");
      const entryParam = boundaryParam(open[best][0], bbox);
      for (const point of walkBoundary(exitParam, entryParam, bbox)) ring.push(point);
      index = best;
    }
    polygons.push({ outer: closeRing(ring), inners: [] });
  }
  for (const island of islands) {
    const [lat, lon] = ringCentroid(island);
    let best = -1;
    let bestArea = Infinity;
    for (let i = 0; i < polygons.length; i++) {
      if (!pointInRing(lat, lon, polygons[i].outer)) continue;
      const area = Math.abs(ringArea(polygons[i].outer));
      if (area < bestArea) {
        bestArea = area;
        best = i;
      }
    }
    if (best >= 0) polygons[best].inners.push(island);
  }
  return polygons;
}

export function buildWaterPolygonsFromOsm(elements, bbox, options = {}) {
  const coastal = Boolean(options.coastal);
  const inland = assembleWaterPolygons(elements);
  const sea = coastlineToPolygons(elements, bbox);
  if (coastal && sea.length === 0 && inland.length === 0) {
    throw new Error("coastal location produced no water polygons from OSM coastline or water features");
  }
  const polygons = [...inland, ...sea];
  if (polygons.length === 0) {
    throw new Error("OSM water parse produced no polygons");
  }
  for (const poly of polygons) {
    if (!ringIsClosed(poly.outer)) throw new Error("water outer ring is not closed");
    for (const inner of poly.inners) {
      if (!ringIsClosed(inner)) throw new Error("water inner ring is not closed");
    }
  }
  return polygons;
}

export function projectWaterPolygons(polygons, project) {
  return polygons.map((poly) => ({
    outer: poly.outer.map(([lat, lon]) => project(lat, lon)),
    inners: poly.inners.map((ring) => ring.map(([lat, lon]) => project(lat, lon))),
  }));
}
