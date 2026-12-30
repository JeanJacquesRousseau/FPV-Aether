export function isWaterFeature(tags?: Record<string, string>): boolean;
export function isCoastlineFeature(tags?: Record<string, string>): boolean;
export function closeRing(ring: Array<[number, number]>): Array<[number, number]>;
export function ringIsClosed(ring: Array<[number, number]>): boolean;
export function assembleWaterPolygons(elements: unknown[]): Array<{
  outer: Array<[number, number]>;
  inners: Array<Array<[number, number]>>;
}>;
export function coastlineToPolygons(
  elements: unknown[],
  bbox: { south: number; west: number; north: number; east: number },
): Array<{ outer: Array<[number, number]>; inners: Array<Array<[number, number]>> }>;
export function buildWaterPolygonsFromOsm(
  elements: unknown[],
  bbox: { south: number; west: number; north: number; east: number },
  options?: { coastal?: boolean },
): Array<{ outer: Array<[number, number]>; inners: Array<Array<[number, number]>> }>;
export function projectWaterPolygons(
  polygons: Array<{ outer: Array<[number, number]>; inners: Array<Array<[number, number]>> }>,
  project: (lat: number, lon: number) => [number, number],
): Array<{ outer: Array<[number, number]>; inners: Array<Array<[number, number]>> }>;
