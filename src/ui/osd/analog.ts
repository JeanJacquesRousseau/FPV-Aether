/**
 * Lazy-loaded analog OSD. Draws a MAX7456-style character grid with a generated
 * charset: white glyphs and a black outline. Not a DJI or Betaflight font file.
 * The alignment grid is a debug guide and stays off unless the caller asks for it.
 */
import { analogCanvasSize, planAnalogLayout } from "./analogLayout";
import { ANALOG_CHAR_H, ANALOG_CHAR_W, analogGlyphMask } from "./analogCharset";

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
  videoBars?: number;
  signalTone?: "good" | "weak" | "critical";
  videoTone?: "good" | "weak" | "critical";
  promptTone?: "info" | "warn" | "critical";
  bitrate: string;
  latency: string;
  rec: boolean;
  prompt: string | null;
  armed: boolean;
  homeArrowDeg: number;
  pal: boolean;
  topInsetPx?: number;
  showGrid?: boolean;
}

export interface AnalogBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

const CHAR_W = ANALOG_CHAR_W;
const CHAR_H = ANALOG_CHAR_H;

export class AnalogOsd {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly glyphs = new Map<string, ImageData>();
  private boxes: AnalogBox[] = [];
  private glyphW = 12;

  elementBoxes(): AnalogBox[] {
    return this.boxes.map((box) => ({ ...box }));
  }

  glyphWidth(): number {
    return this.glyphW;
  }

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Analog OSD needs a 2D canvas");
    this.ctx = ctx;
  }

  draw(frame: AnalogFrame, cssWidth: number, cssHeight: number): void {
    const grid = analogCanvasSize(cssWidth);
    const rows = grid.rows;
    const cols = grid.cols;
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
    // Keep each glyph inside its cell so neighbouring columns cannot touch.
    const glyphW = Math.max(1, cellW * 0.86);
    const glyphH = Math.max(1, Math.min(cellH * 0.86, glyphW * (CHAR_H / CHAR_W)));
    this.glyphW = glyphW;
    this.boxes = [];
    if (frame.showGrid) {
      ctx.strokeStyle = "rgba(255,255,255,0.12)";
      ctx.lineWidth = 1;
      for (let c = 0; c <= cols; c++) {
        const x = Math.round(insetX + c * cellW) + 0.5;
        ctx.beginPath();
        ctx.moveTo(x, insetTop);
        ctx.lineTo(x, insetTop + rows * cellH);
        ctx.stroke();
      }
      for (let r = 0; r <= rows; r++) {
        const y = Math.round(insetTop + r * cellH) + 0.5;
        ctx.beginPath();
        ctx.moveTo(insetX, y);
        ctx.lineTo(insetX + cols * cellW, y);
        ctx.stroke();
      }
    }

    const slots = planAnalogLayout({
      mode: frame.mode,
      speed: frame.speed,
      alt: frame.alt,
      homeDist: frame.homeDist,
      battery: frame.battery,
      voltage: frame.voltage,
      timer: frame.timer,
      gps: frame.gps,
      signalBars: frame.signalBars,
      videoBars: frame.videoBars,
      signalTone: frame.signalTone,
      videoTone: frame.videoTone,
      promptTone: frame.promptTone,
      bitrate: frame.bitrate,
      latency: frame.latency,
      rec: frame.rec,
      prompt: frame.prompt,
      armed: frame.armed,
      arrow: arrowGlyph(frame.homeArrowDeg),
      cols,
      rows,
      showLinkStats: cols >= 50,
    });

    for (const slot of slots) {
      const tone = slot.tone ?? "good";
      for (let i = 0; i < slot.text.length; i++) {
        const cellX = insetX + (slot.col + i) * cellW;
        const cellY = insetTop + slot.row * cellH;
        const ch = slot.text[i] ?? " ";
        this.blit(ch, cellX + (cellW - glyphW) / 2, cellY + (cellH - glyphH) / 2, glyphW, glyphH, tone);
      }
      this.boxes.push({
        id: slot.id,
        x: insetX + slot.col * cellW + (cellW - glyphW) / 2,
        y: insetTop + slot.row * cellH + (cellH - glyphH) / 2,
        w: (slot.text.length - 1) * cellW + glyphW,
        h: glyphH,
      });
    }
  }

  private blit(ch: string, x: number, y: number, w: number, h: number, tone: "good" | "weak" | "critical" = "good"): void {
    const glyph = this.glyph(ch, tone);
    const off = document.createElement("canvas");
    off.width = CHAR_W;
    off.height = CHAR_H;
    const octx = off.getContext("2d");
    if (!octx) return;
    octx.putImageData(glyph, 0, 0);
    this.ctx.imageSmoothingEnabled = false;
    this.ctx.drawImage(off, x, y, w, h);
  }

  private glyph(ch: string, tone: "good" | "weak" | "critical" = "good"): ImageData {
    const key = `${ch}:${tone}`;
    const cached = this.glyphs.get(key);
    if (cached) return cached;
    const data = rasterGlyph(ch, tone);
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

function rasterGlyph(ch: string, tone: "good" | "weak" | "critical" = "good"): ImageData {
  const canvas = document.createElement("canvas");
  canvas.width = CHAR_W;
  canvas.height = CHAR_H;
  const ctx = canvas.getContext("2d")!;
  const image = ctx.createImageData(CHAR_W, CHAR_H);
  const mask = analogGlyphMask(ch) ?? analogGlyphMask(" ")!;
  const lit = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= CHAR_W || y >= CHAR_H) return false;
    return ((mask[y] ?? 0) & (1 << (CHAR_W - 1 - x))) !== 0;
  };
  for (let y = 0; y < CHAR_H; y++) {
    for (let x = 0; x < CHAR_W; x++) {
      const i = (y * CHAR_W + x) * 4;
      if (lit(x, y)) {
        const rgb = tone === "critical" ? [255, 59, 48] : tone === "weak" ? [255, 176, 32] : [255, 255, 255];
        image.data[i] = rgb[0]!;
        image.data[i + 1] = rgb[1]!;
        image.data[i + 2] = rgb[2]!;
        image.data[i + 3] = 255;
      } else if (lit(x - 1, y) || lit(x + 1, y) || lit(x, y - 1) || lit(x, y + 1)) {
        image.data[i] = 0;
        image.data[i + 1] = 0;
        image.data[i + 2] = 0;
        image.data[i + 3] = 255;
      }
    }
  }
  return image;
}
