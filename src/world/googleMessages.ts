import type { LocationDefinition } from "../data/locationsCatalog";

export const GOOGLE_MESSAGES = {
  missingKey: "Add a Google Maps API key in Settings to enable photorealistic 3D. Showing open-data map.",
  unsupported: "Photorealistic 3D is not available for this location. Showing open-data map.",
  daily: "Daily limit for photorealistic 3D reached (30). Showing open-data map. Try again after midnight Pacific time.",
  monthly: "Monthly limit for photorealistic 3D reached (1,000). Showing open-data map.",
  minute: "Too many photorealistic 3D starts in the last minute. Showing open-data map. Try again in a minute.",
  quota: "The photorealistic 3D usage limit has been reached. Showing open-data map.",
  load: "Photorealistic 3D could not be loaded. Showing open-data map.",
  storage: "Photorealistic 3D is unavailable because usage can't be tracked in this browser. Showing open-data map.",
  expired: "The photorealistic 3D session has expired. Showing open-data map. Turn it on again to start a new session.",
} as const;

const GOOGLE_SUPPORTED = new Set(["montreal", "mtl-olympic-stadium"]);

export function googleSupported(location: LocationDefinition): boolean {
  return location.kind === "geodata" && GOOGLE_SUPPORTED.has(location.id);
}
