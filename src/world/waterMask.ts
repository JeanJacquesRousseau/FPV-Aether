export interface WaterPolygon {
  ring: Array<[number, number]>;
}

export function pointInRing(north: number, east: number, ring: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ni, ei] = ring[i]!;
    const [nj, ej] = ring[j]!;
    const intersects = ei > east !== ej > east && north < ((nj - ni) * (east - ei)) / (ej - ei + 0.0) + ni;
    if (intersects) inside = !inside;
  }
  return inside;
}

export function isWaterSurface(options: {
  elevationM: number;
  north: number;
  east: number;
  coastal: boolean;
  polygons: WaterPolygon[];
}): boolean {
  if (options.polygons.some((poly) => pointInRing(options.north, options.east, poly.ring))) return true;
  return options.coastal && options.elevationM <= 0.25;
}
