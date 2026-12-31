export interface TerrainGrid {
  cols: number;
  rows: number;
  minNorth: number;
  minEast: number;
  cellM: number;
  originElev: number;
  heights: Float32Array;
}

export function decodeTerrainBin(buffer: ArrayBuffer): TerrainGrid {
  const view = new DataView(buffer);
  const magic = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
  if (magic !== "AETH") throw new Error("terrain.bin magic mismatch");
  const cols = view.getUint32(8, true);
  const rows = view.getUint32(12, true);
  const minNorth = view.getFloat32(16, true);
  const minEast = view.getFloat32(20, true);
  const cellM = view.getFloat32(24, true);
  const originElev = view.getFloat32(28, true);
  const heights = new Float32Array(buffer, 32, cols * rows);
  return { cols, rows, minNorth, minEast, cellM, originElev, heights: new Float32Array(heights) };
}

export function sampleTerrainHeight(grid: TerrainGrid, north: number, east: number): number | null {
  const u = (east - grid.minEast) / grid.cellM;
  const v = (north - grid.minNorth) / grid.cellM;
  if (u < 0 || v < 0 || u > grid.cols - 1 || v > grid.rows - 1) return null;
  const c0 = Math.floor(u);
  const r0 = Math.floor(v);
  const c1 = Math.min(grid.cols - 1, c0 + 1);
  const r1 = Math.min(grid.rows - 1, r0 + 1);
  const tx = u - c0;
  const ty = v - r0;
  const h00 = grid.heights[r0 * grid.cols + c0] ?? grid.originElev;
  const h10 = grid.heights[r0 * grid.cols + c1] ?? grid.originElev;
  const h01 = grid.heights[r1 * grid.cols + c0] ?? grid.originElev;
  const h11 = grid.heights[r1 * grid.cols + c1] ?? grid.originElev;
  return h00 * (1 - tx) * (1 - ty) + h10 * tx * (1 - ty) + h01 * (1 - tx) * ty + h11 * tx * ty;
}

export function terrainDown(grid: TerrainGrid, north: number, east: number): number | null {
  const height = sampleTerrainHeight(grid, north, east);
  if (height === null) return null;
  return grid.originElev - height;
}
