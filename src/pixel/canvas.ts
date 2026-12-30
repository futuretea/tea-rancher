/**
 * 24-bit TrueColor UTF-8 half-block (`▀`) pixel canvas for terminals.
 *
 * Each terminal cell `(col, row)` packs two vertical pixels `(x, 2*row)` (fg)
 * and `(x, 2*row + 1)` (bg), guaranteeing exact `visibleWidth === widthCols`
 * on every rendered line with zero CJK/emoji width drift.
 */

export type Rgb = readonly [number, number, number];

function sameRgb(a: Rgb | null, b: Rgb | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

export class PixelCanvas {
  readonly width: number;
  readonly height: number;
  readonly rows: number;
  private readonly pixels: (Rgb | null)[];

  constructor(widthCols: number, heightRows: number, fill?: Rgb) {
    this.width = Math.max(8, Math.floor(widthCols));
    this.rows = Math.max(2, Math.floor(heightRows));
    this.height = this.rows * 2;
    this.pixels = new Array<Rgb | null>(this.width * this.height).fill(fill ?? null);
  }

  set(x: number, y: number, color: Rgb | null): void {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (ix < 0 || ix >= this.width || iy < 0 || iy >= this.height) return;
    this.pixels[iy * this.width + ix] = color;
  }

  fillRect(x: number, y: number, w: number, h: number, color: Rgb): void {
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.width, Math.floor(x + w));
    const y1 = Math.min(this.height, Math.floor(y + h));
    for (let py = y0; py < y1; py += 1) {
      const rowOffset = py * this.width;
      for (let px = x0; px < x1; px += 1) {
        this.pixels[rowOffset + px] = color;
      }
    }
  }

  drawHLine(x: number, y: number, len: number, color: Rgb): void {
    this.fillRect(x, y, len, 1, color);
  }

  drawVLine(x: number, y: number, len: number, color: Rgb): void {
    this.fillRect(x, y, 1, len, color);
  }

  drawRectBorder(x: number, y: number, w: number, h: number, color: Rgb): void {
    if (w <= 0 || h <= 0) return;
    this.drawHLine(x, y, w, color);
    this.drawHLine(x, y + h - 1, w, color);
    this.drawVLine(x, y, h, color);
    this.drawVLine(x + w - 1, y, h, color);
  }

  blitSprite(
    x: number,
    y: number,
    sprite: readonly string[],
    palette: Readonly<Record<string, Rgb>>,
  ): void {
    const baseX = Math.floor(x);
    const baseY = Math.floor(y);
    for (let sy = 0; sy < sprite.length; sy += 1) {
      const row = sprite[sy]!;
      for (let sx = 0; sx < row.length; sx += 1) {
        const ch = row[sx]!;
        if (ch === "." || ch === " ") continue;
        const color = palette[ch];
        if (color) this.set(baseX + sx, baseY + sy, color);
      }
    }
  }

  /** Encode pixel rows into compact 24-bit TrueColor ANSI lines using `▀`. */
  renderLines(): string[] {
    const out: string[] = [];
    for (let r = 0; r < this.rows; r += 1) {
      const topRow = r * 2;
      const botRow = topRow + 1;
      let line = "";
      let prevFg: Rgb | null | undefined = undefined;
      let prevBg: Rgb | null | undefined = undefined;

      for (let x = 0; x < this.width; x += 1) {
        const top = this.pixels[topRow * this.width + x] ?? null;
        const bot = this.pixels[botRow * this.width + x] ?? null;

        let ch: string;
        let fg: Rgb | null;
        let bg: Rgb | null;

        if (!top && !bot) {
          ch = " ";
          fg = null;
          bg = null;
        } else if (sameRgb(top, bot)) {
          // Matching top & bottom pixel: emit solid space with bg color.
          ch = " ";
          fg = prevFg ?? null;
          bg = top;
        } else if (top && !bot) {
          ch = "▀";
          fg = top;
          bg = null;
        } else if (!top && bot) {
          ch = "▄";
          fg = bot;
          bg = null;
        } else {
          ch = "▀";
          fg = top;
          bg = bot;
        }

        const codes: string[] = [];
        if (fg !== prevFg && !sameRgb(fg, prevFg ?? null)) {
          codes.push(fg ? `38;2;${fg[0]};${fg[1]};${fg[2]}` : "39");
          prevFg = fg;
        }
        if (bg !== prevBg && !sameRgb(bg, prevBg ?? null)) {
          codes.push(bg ? `48;2;${bg[0]};${bg[1]};${bg[2]}` : "49");
          prevBg = bg;
        }

        if (codes.length > 0) {
          line += `\x1b[${codes.join(";")}m`;
        }
        line += ch;
      }

      line += "\x1b[0m";
      out.push(line);
    }
    return out;
  }
}

export function blendRgb(a: Rgb, b: Rgb, t: number): Rgb {
  const clamped = Math.max(0, Math.min(1, t));
  return [
    Math.round(a[0] + (b[0] - a[0]) * clamped),
    Math.round(a[1] + (b[1] - a[1]) * clamped),
    Math.round(a[2] + (b[2] - a[2]) * clamped),
  ];
}
