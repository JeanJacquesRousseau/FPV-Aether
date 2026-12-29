#!/usr/bin/env python3
"""Crop Copernicus GLO-30 to a float32 grid for the Malecón hero build."""
import json
import sys
from osgeo import gdal

src = sys.argv[1]
dst = sys.argv[2]
warp = gdal.Warp(
    dst,
    src,
    format="GTiff",
    outputBounds=(-70.745, 19.745, -70.650, 19.840),
    dstSRS="EPSG:4326",
    resampleAlg="bilinear",
    outputType=gdal.GDT_Float32,
)
if warp is None:
    raise SystemExit("gdal warp failed")
gt = warp.GetGeoTransform()
band = warp.GetRasterBand(1)
arr = band.ReadAsArray()
arr.astype("float32").tofile(dst + ".f32")
meta = {
    "width": int(warp.RasterXSize),
    "height": int(warp.RasterYSize),
    "originLon": gt[0],
    "originLat": gt[3],
    "pixelLon": gt[1],
    "pixelLat": gt[5],
    "nodata": band.GetNoDataValue(),
}
json.dump(meta, open(dst + ".json", "w"))
print(json.dumps(meta))
