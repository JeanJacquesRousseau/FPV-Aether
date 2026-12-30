/**
 * Lazy-loaded analog OSD. Draws a MAX7456-style character grid with a generated
 * charset: white glyphs and a black outline. Not a DJI or Betaflight font file.
 * The alignment grid is a debug guide and stays off unless the caller asks for it.
 */
import { chooseAnalogGrid, planAnalogLayout } from "./analogLayout";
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
    const grid = chooseAnalogGrid(cssWidth, cssHeight, frame.topInsetPx ?? 0);
    const rows = grid.rows;
    const cols = grid.cols;
    const scale = grid.scale;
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
    const glyphW = CHAR_W * scale;
    const glyphH = CHAR_H * scale;
    const cellW = glyphW + 1;
    const cellH = glyphH + 1;
    const gridW = cols * cellW;
    const gridH = rows * cellH;
    const originX = insetX + Math.max(0, (safeW - gridW) / 2);
    const originY = insetTop + Math.max(0, (safeH - gridH) / 2);
    this.glyphW = glyphW;
    this.boxes = [];
    if (frame.showGrid) {
      ctx.strokeStyle = "rgba(255,255,255,0.12)";
      ctx.lineWidth = 1;
      for (let c = 0; c <= cols; c++) {
        const x = Math.round(originX + c * cellW) + 0.5;
        ctx.beginPath();
        ctx.moveTo(x, originY);
        ctx.lineTo(x, originY + rows * cellH);
        ctx.stroke();
      }
      for (let r = 0; r <= rows; r++) {
        const y = Math.round(originY + r * cellH) + 0.5;
        ctx.beginPath();
        ctx.moveTo(originX, y);
        ctx.lineTo(originX + cols * cellW, y);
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
      bitrate: frame.bitrate,
      latency: frame.latency,
      rec: frame.rec,
      prompt: frame.prompt,
      armed: frame.armed,
      arrow: arrowGlyph(frame.homeArrowDeg),
      cols,
      rows,
      showLinkStats: cols >= 50,
      compact: grid.compact,
    });

    for (const slot of slots) {
      for (let i = 0; i < slot.text.length; i++) {
        const cellX = originX + (slot.col + i) * cellW;
        const cellY = originY + slot.row * cellH;
        this.blit(slot.text[i] ?? " ", cellX, cellY, scale);
      }
      this.boxes.push({
        id: slot.id,
        x: originX + slot.col * cellW,
        y: originY + slot.row * cellH,
        w: slot.text.length * cellW,
        h: cellH,
      });
    }
  }

  private blit(ch: string, x: number, y: number, scale: number): void {
    const glyph = this.glyph(ch);
    const outW = CHAR_W * scale;
    const outH = CHAR_H * scale;
    const off = document.createElement("canvas");
    off.width = outW;
    off.height = outH;
    const octx = off.getContext("2d");
    if (!octx) return;
    const image = octx.createImageData(outW, outH);
    const lit = (sx: number, sy: number) => {
      if (sx < 0 || sy < 0 || sx >= CHAR_W || sy >= CHAR_H) return false;
      return (glyph.data[(sy * CHAR_W + sx) * 4 + 3] ?? 0) > 0 && (glyph.data[(sy * CHAR_W + sx) * 4] ?? 0) > 200;
    };
    for (let oy = 0; oy < outH; oy++) {
      for (let ox = 0; ox < outW; ox++) {
        const sx = Math.floor(ox / scale);
        const sy = Math.floor(oy / scale);
        const i = (oy * outW + ox) * 4;
        if (lit(sx, sy)) {
          image.data[i] = 255;
          image.data[i + 1] = 255;
          image.data[i + 2] = 255;
          image.data[i + 3] = 255;
        }
      }
    }
    for (let oy = 0; oy < outH; oy++) {
      for (let ox = 0; ox < outW; ox++) {
        const i = (oy * outW + ox) * 4;
        if ((image.data[i + 3] ?? 0) > 0) continue;
        let edge = false;
        for (let dy = -1; dy <= 1 && !edge; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = ox + dx;
            const ny = oy + dy;
            if (nx < 0 || ny < 0 || nx >= outW || ny >= outH) continue;
            if ((image.data[(ny * outW + nx) * 4 + 3] ?? 0) > 0) edge = true;
          }
        }
        if (!edge) continue;
        image.data[i] = 0;
        image.data[i + 1] = 0;
        image.data[i + 2] = 0;
        image.data[i + 3] = 255;
      }
    }
    octx.putImageData(image, 0, 0);
    this.ctx.imageSmoothingEnabled = false;
    this.ctx.drawImage(off, Math.round(x), Math.round(y));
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
        image.data[i] = 255;
        image.data[i + 1] = 255;
        image.data[i + 2] = 255;
        image.data[i + 3] = 255;
      } else if (
        lit(x - 1, y) || lit(x + 1, y) || lit(x, y - 1) || lit(x, y + 1) ||
        lit(x - 1, y - 1) || lit(x + 1, y - 1) || lit(x - 1, y + 1) || lit(x + 1, y + 1)
      ) {
        image.data[i] = 0;
        image.data[i + 1] = 0;
        image.data[i + 2] = 0;
        image.data[i + 3] = 255;
      }
    }
  }
  return image;
}
