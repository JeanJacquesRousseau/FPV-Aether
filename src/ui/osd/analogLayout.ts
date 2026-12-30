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
}

export function analogCanvasSize(cssWidth: number): { cols: number; rows: number } {
  // HD 50x18 when the frame is wide enough for readable glyphs; PAL 30x16 otherwise.
  if (cssWidth >= 1100) return { cols: 50, rows: 18 };
  return { cols: 30, rows: 16 };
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

  if (input.showLinkStats) {
    const linkTop = `${input.bitrate} ${input.latency}`;
    put("analog-bitrate", Math.max(0, cols - linkTop.length - 1), 1, linkTop, linkTop.length);
  }

  if (input.prompt) {
    const width = Math.max(8, cols - 2);
    const lines = wrapAnalogPrompt(input.prompt, width);
    const tone = input.promptTone === "warn" ? "weak" : input.promptTone === "critical" ? "critical" : "good";
    lines.slice(0, 2).forEach((line, index) => {
      put(`analog-prompt${index === 0 ? "" : "-2"}`, Math.max(1, Math.floor((cols - line.length) / 2)), 4 + index, line, line.length, tone);
    });
  }

  put("analog-arrow", 1, Math.min(8, rows - 5), `${input.arrow}H`, 2);
  put("analog-center", Math.floor(cols / 2), Math.floor(rows / 2), "+", 1);

  // Leave a blank row between stacked readouts so neighbouring rows stay a glyph apart.
  const speedRow = rows - 5;
  const mainRow = rows - 3;
  const voltRow = rows - 1;

  // Bottom band, left to right, with one blank column between neighbouring fields.
  // PAL 30: mode, H, D, timer, battery. HD 50 uses the same order with wider gaps.
  const main = cols >= 50
    ? { mode: 1, alt: 4, home: 14, timer: 28, battery: 38, speed: 4, gps: 28, rc: 32, video: 39 }
    : { mode: 0, alt: 2, home: 10, timer: 19, battery: 26, speed: 1, gps: 12, rc: 15, video: 22 };

  put("analog-speed", main.speed, speedRow, input.speed, 10);
  const rc = "|".repeat(Math.max(0, Math.min(4, input.signalBars))) || "-";
  const vid = "|".repeat(Math.max(0, Math.min(4, input.videoBars ?? input.signalBars))) || "-";
  put("analog-gps", main.gps, speedRow, input.gps, 2);
  put("analog-rc", main.rc, speedRow, `R${rc}`, 5, input.signalTone ?? "good");
  put("analog-video", main.video, speedRow, `V${vid}`, 5, input.videoTone ?? "good");
  put("analog-mode", main.mode, mainRow, input.mode, 1);
  put("analog-alt", main.alt, mainRow, input.alt, 7);
  put("analog-home", main.home, mainRow, input.homeDist, 8);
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
