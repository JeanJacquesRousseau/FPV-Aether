/** Canonical OSD anchors as percentages of the 16:9 goggle frame. Keep in sync with docs/osd-dji-fpv-reference.md. */
export interface OsdAnchor {
  id: string;
  xPct: number;
  yPct: number;
  /** Layout-test tolerance in percentage points of the frame. */
  tolerancePct: number;
}

export const OSD_LAYOUT: readonly OsdAnchor[] = [
  { id: "osd-rec", xPct: 4.5, yPct: 12.5, tolerancePct: 3.5 },
  { id: "osd-prompt", xPct: 50, yPct: 68, tolerancePct: 6 },
  { id: "osd-mode", xPct: 5.2, yPct: 93.2, tolerancePct: 3.5 },
  { id: "osd-speed", xPct: 13.5, yPct: 88.6, tolerancePct: 4 },
  { id: "osd-alt", xPct: 13.5, yPct: 93.8, tolerancePct: 4 },
  { id: "osd-home-dist", xPct: 24.5, yPct: 93.8, tolerancePct: 4 },
  { id: "osd-home-arrow", xPct: 6.0, yPct: 58.0, tolerancePct: 4 },
  { id: "osd-gps", xPct: 63.8, yPct: 93.6, tolerancePct: 4 },
  { id: "osd-signal", xPct: 69.6, yPct: 93.6, tolerancePct: 4 },
  { id: "osd-bitrate", xPct: 81.5, yPct: 88.6, tolerancePct: 4 },
  { id: "osd-latency", xPct: 90.4, yPct: 88.6, tolerancePct: 4 },
  { id: "osd-timer", xPct: 76.0, yPct: 93.8, tolerancePct: 4 },
  { id: "osd-battery", xPct: 85.8, yPct: 93.8, tolerancePct: 4 },
  { id: "osd-voltage", xPct: 92.2, yPct: 93.8, tolerancePct: 4 },
  { id: "osd-attitude", xPct: 50, yPct: 50, tolerancePct: 3 },
  { id: "osd-armed", xPct: 50, yPct: 78, tolerancePct: 5 },
];

export const GOGGLE_ASPECT = 16 / 9;
