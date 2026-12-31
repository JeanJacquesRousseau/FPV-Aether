/**
 * Assets the first Malecón flight fetches. Public files keep stable names.
 * The Vite manifest supplies hashed script names when a startup file is emitted there.
 */

export interface StartupPreload {
  path: string;
  as: "fetch" | "image" | "font";
  type?: string;
  crossOrigin: true;
}

export const STARTUP_PRELOADS: readonly StartupPreload[] = [
  { path: "maps/puerto-plata/terrain.bin", as: "fetch", crossOrigin: true },
  { path: "maps/puerto-plata/terrain-backdrop.bin", as: "fetch", crossOrigin: true },
  { path: "maps/puerto-plata/water-depth.bin", as: "fetch", crossOrigin: true },
  { path: "maps/puerto-plata/surface-material.bin", as: "fetch", crossOrigin: true },
  { path: "maps/puerto-plata/textures/asphalt_03.webp", as: "image", type: "image/webp", crossOrigin: true },
  { path: "maps/puerto-plata/textures/brushed_concrete_03.webp", as: "image", type: "image/webp", crossOrigin: true },
  { path: "maps/puerto-plata/textures/coast_sand_01.webp", as: "image", type: "image/webp", crossOrigin: true },
  { path: "maps/puerto-plata/textures/coral_fort_wall_01.webp", as: "image", type: "image/webp", crossOrigin: true },
  { path: "maps/puerto-plata/textures/plaster_001.webp", as: "image", type: "image/webp", crossOrigin: true },
  { path: "maps/puerto-plata/textures/aerial_grass_rock.webp", as: "image", type: "image/webp", crossOrigin: true },
  { path: "fonts/Barlow-Medium.ttf", as: "font", type: "font/ttf", crossOrigin: true },
  { path: "fonts/Barlow-SemiBold.ttf", as: "font", type: "font/ttf", crossOrigin: true },
];

interface ManifestEntry {
  file?: string;
  src?: string;
}

/** Prefer a hashed manifest file when the build emitted one for this source path. */
export function resolveStartupHref(path: string, base: string, manifest: Record<string, ManifestEntry> | null): string {
  const normalizedBase = base.endsWith("/") ? base : `${base}/`;
  const entry = manifest?.[path] ?? manifest?.[`public/${path}`];
  const file = entry?.file ?? path;
  return `${normalizedBase}${file.replace(/^\//, "")}`;
}

export function startupPreloadTags(base: string, manifest: Record<string, ManifestEntry> | null): string {
  return STARTUP_PRELOADS.map((item) => {
    const href = resolveStartupHref(item.path, base, manifest);
    const type = item.type ? ` type="${item.type}"` : "";
    return `<link rel="preload" href="${href}" as="${item.as}"${type} crossorigin />`;
  }).join("\n    ");
}
