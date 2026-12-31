import { STANDARD_BINDINGS } from "./bindings";

export interface ControlRow {
  action: string;
  binding: string;
}

const BUTTON_NAMES: Record<number, string> = {
  0: "✕",
  1: "○",
  2: "□",
  3: "△",
  4: "L1",
  5: "R1",
  8: "Share",
  9: "Options",
  12: "D-pad up",
  13: "D-pad down",
};

export function ds4ButtonName(index: number): string {
  return BUTTON_NAMES[index] ?? `Button ${index}`;
}

/** DualShock 4 mode 2 rows generated from the live binding table. */
export function ds4ControlRows(dev: boolean): ControlRow[] {
  const buttons = STANDARD_BINDINGS.buttons;
  const rows: ControlRow[] = [
    { action: "Yaw", binding: "Left stick X" },
    { action: "Throttle", binding: "Left stick Y" },
    { action: "Roll", binding: "Right stick X" },
    { action: "Pitch", binding: "Right stick Y" },
    { action: "Arm / disarm", binding: ds4ButtonName(buttons.arm) },
    { action: "Reset", binding: ds4ButtonName(buttons.reset) },
    { action: "Camera", binding: ds4ButtonName(buttons.camera) },
    { action: "Debug overlay", binding: ds4ButtonName(buttons.debug) },
    { action: "Flight mode", binding: "L1" },
    { action: "Camera tilt", binding: "D-pad up / down" },
    { action: "Menu", binding: "Options" },
  ];
  if (dev) {
    rows.push({ action: "RTH", binding: "△" });
    rows.push({ action: "Debug overlay", binding: "Share" });
  }
  return rows;
}

export const KEYBOARD_CONTROL_ROWS: ControlRow[] = [
  { action: "Pitch", binding: "W / S" },
  { action: "Roll", binding: "A / D" },
  { action: "Yaw", binding: "Q / E" },
  { action: "Throttle", binding: "R / F" },
  { action: "Arm / disarm", binding: "Space" },
  { action: "Reset", binding: "Backspace" },
  { action: "Camera", binding: "C" },
  { action: "HUD", binding: "H" },
  { action: "Flight mode", binding: "M" },
  { action: "Camera tilt", binding: "[ / ]" },
  { action: "Weather", binding: "P" },
  { action: "Debug overlay", binding: "`" },
  { action: "Menu", binding: "Esc" },
];

export function keyboardControlRows(dev: boolean): ControlRow[] {
  const rows = [...KEYBOARD_CONTROL_ROWS];
  if (dev) rows.push({ action: "RTH", binding: "G" });
  return rows;
}

/** Every binding the Controls page must show, used by the unit test. */
export function requiredControlBindings(dev: boolean): string[] {
  return [...ds4ControlRows(dev), ...keyboardControlRows(dev)].map((row) => `${row.action}:${row.binding}`);
}
