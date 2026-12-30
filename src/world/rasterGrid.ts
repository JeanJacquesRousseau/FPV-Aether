export interface RasterHeader {
  cols: number;
  rows: number;
  cellM: number;
  minNorth: number;
  minEast: number;
  encoding: "float32" | "uint8";
}

export function sampleFloatRaster(
  header: RasterHeader,
  values: Float32Array,
  north: number,
  east: number,
): number | null {
  const u = (east - header.minEast) / header.cellM;
  const v = (north - header.minNorth) / header.cellM;
  if (u < 0 || v < 0 || u > header.cols - 1 || v > header.rows - 1) return null;
  const c0 = Math.floor(u);
  const r0 = Math.floor(v);
  const c1 = Math.min(header.cols - 1, c0 + 1);
  const r1 = Math.min(header.rows - 1, r0 + 1);
  const tx = u - c0;
  const ty = v - r0;
  const h00 = values[r0 * header.cols + c0] ?? 0;
  const h10 = values[r0 * header.cols + c1] ?? 0;
  const h01 = values[r1 * header.cols + c0] ?? 0;
  const h11 = values[r1 * header.cols + c1] ?? 0;
  return h00 * (1 - tx) * (1 - ty) + h10 * tx * (1 - ty) + h01 * (1 - tx) * ty + h11 * tx * ty;
}

export function sampleByteRaster(header: RasterHeader, values: Uint8Array, north: number, east: number): number | null {
  const c = Math.round((east - header.minEast) / header.cellM);
  const r = Math.round((north - header.minNorth) / header.cellM);
  if (c < 0 || r < 0 || c >= header.cols || r >= header.rows) return null;
  return values[r * header.cols + c] ?? null;
}
