/**
 * DJI FPV camera limits used by release auto exposure.
 * Sources: DJI spec page https://www.dji.com/support/product/dji-fpv and User Manual v1.2.
 * 1/2.3" CMOS, f/2.8 fixed, 14.66 mm equivalent, ISO 100–12800, shutter 1/50–1/8000 s.
 * 1/50 s is the video floor. DJI publishes one range, so auto exposure may use the full range.
 * FOV 150° (50/100 fps) or 142° (60/120 fps), inferred diagonal; horizontal 130.7° / 123.8° at 16:9
 * with equidistant fisheye. Live view 1440×810 at 144 Hz.
 */
export const DJI_FPV_CAMERA = Object.freeze({
  aperture: 2.8,
  isoMin: 100,
  isoMax: 12800,
  shutterFastestS: 1 / 8000,
  shutterSlowestS: 1 / 50,
  colourProfileDefault: "standard" as const,
});

/** EV100 = log2(N² / t) − log2(ISO / 100). */
export function ev100FromCamera(aperture: number, shutterS: number, iso: number): number {
  return Math.log2((aperture * aperture) / shutterS) - Math.log2(iso / 100);
}

/** Brightest scene the camera can expose: f/2.8, 1/8000 s, ISO 100. */
export const DJI_FPV_EV100_MAX = ev100FromCamera(
  DJI_FPV_CAMERA.aperture,
  DJI_FPV_CAMERA.shutterFastestS,
  DJI_FPV_CAMERA.isoMin,
);

/** Darkest scene the camera can expose: f/2.8, 1/50 s, ISO 12800. */
export const DJI_FPV_EV100_MIN = ev100FromCamera(
  DJI_FPV_CAMERA.aperture,
  DJI_FPV_CAMERA.shutterSlowestS,
  DJI_FPV_CAMERA.isoMax,
);

export function clampSceneEvToDjiFpv(ev100: number): number {
  return Math.min(DJI_FPV_EV100_MAX, Math.max(DJI_FPV_EV100_MIN, ev100));
}

export type DjiColourProfile = "standard" | "d-cinelike";
