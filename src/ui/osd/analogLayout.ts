/** Character-grid slots for the analog OSD. Fields keep a blank column between them. */

export interface AnalogSlot {
  id: string;
  col: number;
  row: number;
  text: string;
  tone?: "good" | "weak" | "critical";
}

export interface AnalogLayoutInput {
  mode: string;
  speed: string;
  alt: string;
  homeDist: string;
  battery: string;
  voltage: string;
  timer: string;
  gps: string;
  signalBars: number;
  videoBars?: number;
  bitrate: string;
  latency: string;
  rec: boolean;
  prompt: string | null;
  promptTone?: "info" | "warn" | "critical";
  signalTone?: "good" | "weak" | "critical";
  videoTone?: "good" | "weak" | "critical";
  armed: boolean;
  arrow: string;
  cols: number;
  rows: number;
  showLinkStats: boolean;
  compact?: boolean;
}

/** Top-right corner kept free for attribution. Small frames use a reserve that still leaves room for 2x glyphs. */
export function analogCornerReservePx(cssWidth: number): number {
  return cssWidth >= 900 ? 120 : 24;
}

export function analogCanvasSize(cssWidth: number): { cols: number; rows: number } {
  // HD 50x18 when the frame is wide enough for readable glyphs; PAL 30x16 otherwise.
  if (cssWidth >= 1100) return { cols: 50, rows: 18 };
  return { cols: 30, rows: 16 };
}

export interface AnalogGridChoice {
  cols: number;
  rows: number;
  scale: number;
  compact: boolean;
}

/** Integer glyph scale. Prefer 2x or larger; drop to a shorter grid before going below 2x. */
export function chooseAnalogGrid(cssWidth: number, cssHeight: number, topInsetPx = 0): AnalogGridChoice {
  const insetX = cssWidth * 0.05;
  const insetBottom = cssHeight * 0.05;
  const insetTop = Math.max(cssHeight * 0.05, topInsetPx);
  // Keep the top-right corner free for the attribution control and preview label.
  const cornerReserve = analogCornerReservePx(cssWidth);
  const safeW = Math.max(1, cssWidth - insetX * 2 - cornerReserve);
  const safeH = Math.max(1, cssHeight - insetTop - insetBottom);
  const fit = (cols: number, rows: number) => {
    for (let scale = 4; scale >= 1; scale--) {
      const cellW = 12 * scale + 1;
      const cellH = 18 * scale + 1;
      if (cols * cellW <= safeW && rows * cellH <= safeH) return scale;
    }
    return 0;
  };
  const wide = analogCanvasSize(cssWidth);
  const compactRows = Math.max(7, Math.min(9, Math.floor(safeH / 37)));
  const options: AnalogGridChoice[] = [
    { cols: wide.cols, rows: wide.rows, scale: fit(wide.cols, wide.rows), compact: false },
    { cols: 30, rows: 16, scale: fit(30, 16), compact: false },
    { cols: 30, rows: compactRows, scale: fit(30, compactRows), compact: true },
  ];
  const readable = options.find((option) => option.scale >= 2);
  if (readable) return readable;
  // A narrow frame cannot hold 30 columns at 2x. Drop columns and rows before dropping below 2x.
  const narrowCols = Math.max(22, Math.min(30, Math.floor(safeW / 25)));
  const narrowRows = Math.max(6, Math.min(9, Math.floor(safeH / 37)));
  const narrowScale = fit(narrowCols, narrowRows);
  if (narrowScale >= 2) return { cols: narrowCols, rows: narrowRows, scale: narrowScale, compact: true };
  const fitting = options.filter((option) => option.scale >= 1);
  if (fitting.length) {
    const winner = fitting.reduce((best, option) => (option.scale > best.scale ? option : best));
    // A 1x fallback uses the compact layout so the disarmed prompt stays off the speed row.
    return { ...winner, compact: true };
  }
  const rows = Math.max(6, Math.min(16, Math.floor(safeH / 19)));
  const cols = Math.max(16, Math.min(30, Math.floor(safeW / 13)));
  return { cols, rows, scale: 1, compact: true };
}

export function planAnalogLayout(input: AnalogLayoutInput): AnalogSlot[] {
  const { cols, rows } = input;
  const slots: AnalogSlot[] = [];
  const put = (id: string, col: number, row: number, text: string, width: number, tone?: AnalogSlot["tone"]) => {
    const clipped = text.slice(0, Math.max(0, Math.min(width, cols - col)));
    if (!clipped) return;
    slots.push({ id, col, row, text: clipped, tone });
  };

  if (input.rec) put("analog-rec", 1, 1, "REC", 3);

  if (input.showLinkStats && !input.compact) {
    // Keep the top-right clear for the attribution control.
    const linkTop = `${input.bitrate} ${input.latency}`;
    put("analog-bitrate", input.rec ? 6 : 1, 1, linkTop, linkTop.length);
  }

  if (input.prompt) {
    const width = Math.max(8, Math.min(cols >= 50 ? 42 : 28, cols - 2));
    const lines = wrapAnalogPrompt(input.prompt, width);
    const tone = input.promptTone === "warn" ? "weak" : input.promptTone === "critical" ? "critical" : "good";
    const promptRow = input.compact ? (rows <= 7 ? 0 : 2) : 4;
    lines.slice(0, 2).forEach((line, index) => {
      const row = Math.min(rows - 1, promptRow + index);
      put(`analog-prompt${index === 0 ? "" : "-2"}`, Math.max(1, Math.floor((cols - line.length) / 2)), row, line, line.length, tone);
    });
  }

  if (!input.compact) put("analog-arrow", 1, Math.min(8, rows - 5), `${input.arrow}H`, 2);
  put("analog-center", Math.floor(cols / 2), input.compact ? (rows <= 7 ? 2 : 3) : Math.floor(rows / 2), "+", 1);

  // Leave a blank row between stacked readouts so neighbouring rows stay a glyph apart.
  const speedRow = input.compact && rows <= 7 ? Math.min(4, rows - 2) : rows - 5;
  const mainRow = input.compact && rows <= 7 ? Math.min(3, rows - 3) : rows - 3;
  const voltRow = rows - 1;

  // Bottom band, left to right, with one blank column between neighbouring fields.
  // PAL 30: mode, H, D, timer, battery. HD 50 uses the same order with wider gaps.
  const main = cols >= 50
    ? { mode: 1, alt: 4, home: 14, timer: 28, battery: 38, speed: 4, gps: 28, rc: 32, video: 39 }
    : cols >= 30
      ? { mode: 0, alt: 2, home: 10, timer: 19, battery: 26, speed: 2, gps: 13, rc: 16, video: 23 }
      : { mode: 0, alt: 2, home: 9, timer: Math.max(11, cols - 11), battery: Math.max(17, cols - 4), speed: 2, gps: -1, rc: Math.max(13, cols - 11), video: Math.max(19, cols - 5) };

  put("analog-speed", main.speed, speedRow, input.speed, 10);
  const rc = "|".repeat(Math.max(0, Math.min(4, input.signalBars))) || "-";
  const vid = "|".repeat(Math.max(0, Math.min(4, input.videoBars ?? input.signalBars))) || "-";
  if (main.gps >= 0) put("analog-gps", main.gps, speedRow, input.gps, 2);
  put("analog-rc", main.rc, speedRow, `R${rc}`, 5, input.signalTone ?? "good");
  put("analog-video", main.video, speedRow, `V${vid}`, 5, input.videoTone ?? "good");
  put("analog-mode", main.mode, mainRow, input.mode, 1);
  put("analog-alt", main.alt, mainRow, input.alt, 7);
  if (!input.compact) put("analog-home", main.home, mainRow, input.homeDist, 8);
  put("analog-timer", main.timer, mainRow, input.timer, 6);
  put("analog-battery", main.battery, mainRow, input.battery, 4);
  put("analog-voltage", Math.max(0, cols - input.voltage.length - 1), voltRow, input.voltage, input.voltage.length);

  return slots;
}

export function wrapAnalogPrompt(text: string, width: number): string[] {
  if (text.length <= width) return [text];
  const words = text.split(" ");
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (next.length <= width) current = next;
    else {
      if (current) lines.push(current);
      current = word.slice(0, width);
    }
  }
  if (current) lines.push(current);
  return lines;
}

export function analogSlotsCollide(slots: AnalogSlot[], gapCols = 1): string[] {
  const problems: string[] = [];
  for (let i = 0; i < slots.length; i++) {
    for (let j = i + 1; j < slots.length; j++) {
      const a = slots[i]!;
      const b = slots[j]!;
      if (a.row !== b.row) continue;
      const a1 = a.col + a.text.length;
      const b1 = b.col + b.text.length;
      const gap = a.col >= b1 ? a.col - b1 : b.col >= a1 ? b.col - a1 : -1;
      if (gap < gapCols) problems.push(`${a.id} and ${b.id} gap ${gap}`);
    }
  }
  return problems;
}
