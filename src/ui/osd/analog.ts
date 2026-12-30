/**
 * Lazy-loaded analog OSD. Draws a MAX7456-style 30-column grid with a generated
 * charset: white glyphs and a black outline. Not a DJI or Betaflight font file.
 */
export interface AnalogFrame {
  mode: string;
  speed: string;
  alt: string;
  homeDist: string;
  battery: string;
  voltage: string;
  timer: string;
  gps: string;
  signalBars: number;
  bitrate: string;
  latency: string;
  rec: boolean;
  prompt: string | null;
  armed: boolean;
  homeArrowDeg: number;
  pal: boolean;
  topInsetPx?: number;
}

export interface AnalogBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

const CHAR_W = 12;
const CHAR_H = 18;

export class AnalogOsd {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly glyphs = new Map<string, ImageData>();
  private boxes: AnalogBox[] = [];

  elementBoxes(): AnalogBox[] {
    return this.boxes.map((box) => ({ ...box }));
  }

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Analog OSD needs a 2D canvas");
    this.ctx = ctx;
  }

  draw(frame: AnalogFrame, cssWidth: number, cssHeight: number): void {
    const rows = frame.pal ? 16 : 13;
    const cols = 30;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pixelW = Math.max(1, Math.round(cssWidth * dpr));
    const pixelH = Math.max(1, Math.round(cssHeight * dpr));
    if (this.canvas.width !== pixelW || this.canvas.height !== pixelH) {
      this.canvas.width = pixelW;
      this.canvas.height = pixelH;
    }
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssWidth, cssHeight);
    const insetX = cssWidth * 0.05;
    const insetBottom = cssHeight * 0.05;
    const insetTop = Math.max(cssHeight * 0.05, frame.topInsetPx ?? 0);
    const safeW = Math.max(1, cssWidth - insetX * 2);
    const safeH = Math.max(1, cssHeight - insetTop - insetBottom);
    const cellW = safeW / cols;
    const cellH = safeH / rows;
    this.boxes = [];
    ctx.strokeStyle = "rgba(255,255,255,0.12)";
    ctx.lineWidth = 1;
    for (let c = 0; c <= cols; c++) {
      const x = Math.round(c * cellW) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, cssHeight);
      ctx.stroke();
    }
    for (let r = 0; r <= rows; r++) {
      const y = Math.round(r * cellH) + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(cssWidth, y);
      ctx.stroke();
    }

    const put = (id: string, col: number, row: number, text: string) => {
      const clipped = text.slice(0, Math.max(0, cols - col));
      for (let i = 0; i < clipped.length; i++) {
        this.blit(clipped[i] ?? " ", insetX + (col + i) * cellW, insetTop + row * cellH, cellW, cellH);
      }
      if (clipped.length > 0) {
        this.boxes.push({
          id,
          x: insetX + col * cellW,
          y: insetTop + row * cellH,
          w: clipped.length * cellW,
          h: cellH,
        });
      }
    };

    if (frame.rec) put("analog-rec", 1, 1, "REC");
    if (frame.prompt) put("analog-prompt", 2, 4, frame.prompt.slice(0, 26));
    put("analog-mode", 1, rows - 2, frame.mode);
    put("analog-speed", 3, rows - 3, frame.speed);
    put("analog-alt", 3, rows - 2, frame.alt);
    put("analog-home", 11, rows - 2, frame.homeDist);
    put("analog-link", 18, rows - 3, `${frame.gps} ${"|".repeat(frame.signalBars)}`);
    const status = `${frame.timer} ${frame.battery}`;
    put("analog-status", 16, rows - 2, status);
    put("analog-voltage", Math.max(0, cols - frame.voltage.length - 1), rows - 1, frame.voltage);
    const linkTop = `${frame.bitrate} ${frame.latency}`;
    put("analog-bitrate", Math.max(0, cols - linkTop.length - 1), 1, linkTop);
    put("analog-arrow", 1, 8, arrowGlyph(frame.homeArrowDeg) + "H");
    if (!frame.armed) put("analog-locked", 8, 10, "MOTORS LOCKED");
    put("analog-center", 14, Math.floor(rows / 2), "+");
  }

  private blit(ch: string, x: number, y: number, w: number, h: number): void {
    const glyph = this.glyph(ch);
    const off = document.createElement("canvas");
    off.width = CHAR_W;
    off.height = CHAR_H;
    const octx = off.getContext("2d");
    if (!octx) return;
    octx.putImageData(glyph, 0, 0);
    this.ctx.imageSmoothingEnabled = false;
    this.ctx.drawImage(off, x, y, w, h);
  }

  private glyph(ch: string): ImageData {
    const key = ch;
    const cached = this.glyphs.get(key);
    if (cached) return cached;
    const data = rasterGlyph(ch);
    this.glyphs.set(key, data);
    return data;
  }
}

function arrowGlyph(deg: number): string {
  const wrapped = ((deg % 360) + 360) % 360;
  if (wrapped >= 315 || wrapped < 45) return "^";
  if (wrapped < 135) return ">";
  if (wrapped < 225) return "v";
  return "<";
}

function rasterGlyph(ch: string): ImageData {
  const canvas = document.createElement("canvas");
  canvas.width = CHAR_W;
  canvas.height = CHAR_H;
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, CHAR_W, CHAR_H);
  ctx.font = "bold 13px monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.miterLimit = 2;
  ctx.lineWidth = 3;
  ctx.strokeStyle = "#000";
  ctx.strokeText(ch, CHAR_W / 2, CHAR_H / 2 + 0.5);
  ctx.fillStyle = "#fff";
  ctx.fillText(ch, CHAR_W / 2, CHAR_H / 2 + 0.5);
  return ctx.getImageData(0, 0, CHAR_W, CHAR_H);
}
