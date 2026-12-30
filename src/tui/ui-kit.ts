/**
 * Width-safe Tea-native TUI primitives (guaranteed `visibleWidth <= width`),
 * interactive TUI mode guard, and Kitty CSI-u + bracketed-paste key parser.
 */

import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  Key,
  decodePrintableKey,
  isKeyRelease,
  matchesKey,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { sanitizeInline } from "../fs-atomic.js";

export type TuiThemeColor =
  | "accent"
  | "border"
  | "borderAccent"
  | "borderMuted"
  | "success"
  | "error"
  | "warning"
  | "muted"
  | "dim"
  | "text";

export interface TuiThemeLike {
  fg?(color: TuiThemeColor, text: string): string;
  bold?(text: string): string;
}

export interface NormalizedTheme {
  fg(color: TuiThemeColor, text: string): string;
  bold(text: string): string;
}

export interface KeyHint {
  readonly key: string;
  readonly label: string;
  readonly primary?: boolean;
}

export interface MouseHitBox<T> {
  readonly xStart: number;
  readonly xEnd: number;
  readonly y: number;
  readonly value: T;
}

/** True only in interactive terminal TUI sessions (false in RPC/print/JSON modes). */
export function isInteractiveTuiMode(ctx: ExtensionContext | null | undefined): boolean {
  if (!ctx || !ctx.hasUI) return false;
  const mode = (ctx as { readonly mode?: unknown }).mode;
  return typeof mode !== "string" || mode === "tui";
}

export function normalizeTheme(theme?: TuiThemeLike): NormalizedTheme {
  return {
    fg(color: TuiThemeColor, text: string): string {
      if (typeof theme?.fg === "function") {
        try {
          return theme.fg(color, text);
        } catch {
          return text;
        }
      }
      return text;
    },
    bold(text: string): string {
      if (typeof theme?.bold === "function") {
        try {
          return theme.bold(text);
        } catch {
          return text;
        }
      }
      return text;
    },
  };
}

export function clampWidth(width: number, fallback = 80): number {
  return Math.max(1, Math.floor(Number.isFinite(width) && width > 0 ? width : fallback));
}

export function fitLine(text: string, width: number, ellipsis = "…"): string {
  const safeW = clampWidth(width);
  if (visibleWidth(text) <= safeW) return text;
  if (visibleWidth(ellipsis) > safeW) return truncateToWidth(text, safeW, "");
  return truncateToWidth(text, safeW, ellipsis);
}

export function padToWidth(text: string, width: number): string {
  const safeW = clampWidth(width);
  const clipped = fitLine(text, safeW);
  const gap = Math.max(0, safeW - visibleWidth(clipped));
  return `${clipped}${" ".repeat(gap)}`;
}

export function wrapLine(text: string, width: number): string[] {
  const safeW = clampWidth(width);
  if (!text) return [""];
  return wrapTextWithAnsi(text, safeW).map((l) => fitLine(l, safeW));
}

export function renderRule(
  width: number,
  theme: NormalizedTheme,
  char = "─",
  color: TuiThemeColor = "borderMuted",
): string {
  return theme.fg(color, char.repeat(clampWidth(width)));
}

/** Left/right aligned single row, guaranteed `visibleWidth <= width`. */
export function alignRow(left: string, right: string, width: number, minGap = 2): string {
  const safeW = clampWidth(width);
  const rightW = visibleWidth(right);
  if (rightW === 0) return fitLine(left, safeW);
  if (rightW + minGap >= safeW) return fitLine(left, safeW);
  const maxLeft = safeW - rightW - minGap;
  const clippedLeft = fitLine(left, maxLeft);
  const gap = Math.max(minGap, safeW - visibleWidth(clippedLeft) - rightW);
  return `${clippedLeft}${" ".repeat(gap)}${right}`;
}

export function renderHintsBar(hints: readonly KeyHint[], width: number, theme: NormalizedTheme): string {
  const safeW = clampWidth(width);
  const formatOne = (h: KeyHint): string => `${theme.bold(theme.fg("accent", h.key))} ${theme.fg("dim", h.label)}`;
  const sep = width < 60 ? "  " : theme.fg("borderMuted", " · ");
  const sepW = visibleWidth(sep);

  const chosen: string[] = [];
  let used = 2;
  const ordered = [...hints.filter((h) => h.primary), ...hints.filter((h) => !h.primary)];

  for (const h of ordered) {
    const rendered = formatOne(h);
    const w = visibleWidth(rendered);
    const extra = chosen.length > 0 ? sepW + w : w;
    if (used + extra > safeW) {
      if (h.primary && chosen.length === 0) {
        return fitLine(`  ${rendered}`, safeW);
      }
      continue;
    }
    chosen.push(rendered);
    used += extra;
  }
  return fitLine(`  ${chosen.join(sep)}`, safeW);
}

export function computeWindow(
  total: number,
  cursor: number,
  maxRows: number,
): { readonly start: number; readonly end: number } {
  const cap = Math.max(1, maxRows);
  if (total <= cap) return { start: 0, end: total };
  const clampedCursor = Math.max(0, Math.min(cursor, total - 1));
  const half = Math.floor(cap / 2);
  const start = Math.max(0, Math.min(clampedCursor - half, total - cap));
  return { start, end: Math.min(total, start + cap) };
}

export function renderMiniBar(percent: number, barWidth: number, theme: NormalizedTheme): string {
  const width = Math.max(4, Math.min(barWidth, 20));
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  const filled = Math.round((clamped / 100) * width);
  const color: TuiThemeColor = clamped >= 85 ? "error" : clamped >= 65 ? "warning" : "success";
  return `${theme.fg(color, "█".repeat(filled))}${theme.fg("borderMuted", "░".repeat(width - filled))}`;
}

export type ParsedKey =
  | { readonly kind: "up" }
  | { readonly kind: "down" }
  | { readonly kind: "left" }
  | { readonly kind: "right" }
  | { readonly kind: "pageUp" }
  | { readonly kind: "pageDown" }
  | { readonly kind: "enter" }
  | { readonly kind: "esc" }
  | { readonly kind: "tab" }
  | { readonly kind: "shiftTab" }
  | { readonly kind: "backspace" }
  | { readonly kind: "ctrlU" }
  | { readonly kind: "ctrlC" }
  | { readonly kind: "paste"; readonly value: string }
  | { readonly kind: "char"; readonly value: string };

const BRACKETED_PASTE_START = "\x1b[200~";
const BRACKETED_PASTE_END = "\x1b[201~";

/**
 * Parse legacy terminal keys, Kitty keyboard protocol (CSI-u) sequences, and
 * bracketed paste (`\x1b[200~...\x1b[201~`).
 */
export function parseTerminalKey(data: string): ParsedKey | null {
  if (!data) return null;

  // Handle bracketed paste payloads sent by Pi's terminal layer.
  if (data.startsWith(BRACKETED_PASTE_START)) {
    const inner = data.endsWith(BRACKETED_PASTE_END)
      ? data.slice(BRACKETED_PASTE_START.length, -BRACKETED_PASTE_END.length)
      : data.slice(BRACKETED_PASTE_START.length);
    const cleaned = sanitizeInline(inner);
    return cleaned ? { kind: "paste", value: cleaned } : null;
  }

  // Ignore Kitty key-release notifications.
  if (isKeyRelease(data)) return null;

  if (matchesKey(data, Key.ctrl("c")) || data === "\x03") return { kind: "ctrlC" };
  if (matchesKey(data, Key.ctrl("u")) || data === "\x15") return { kind: "ctrlU" };
  if (matchesKey(data, Key.enter) || matchesKey(data, Key.return) || data === "\r" || data === "\n") {
    return { kind: "enter" };
  }
  if (matchesKey(data, Key.shift("tab")) || data === "\x1b[Z") return { kind: "shiftTab" };
  if (matchesKey(data, Key.tab) || data === "\t") return { kind: "tab" };
  if (matchesKey(data, Key.escape) || data === "\x1b") return { kind: "esc" };
  if (matchesKey(data, Key.backspace) || data === "\x7f" || data === "\b") return { kind: "backspace" };
  if (matchesKey(data, Key.up) || data === "\x1b[A" || data === "\x1bOA") return { kind: "up" };
  if (matchesKey(data, Key.down) || data === "\x1b[B" || data === "\x1bOB") return { kind: "down" };
  if (matchesKey(data, Key.right) || data === "\x1b[C" || data === "\x1bOC") return { kind: "right" };
  if (matchesKey(data, Key.left) || data === "\x1b[D" || data === "\x1bOD") return { kind: "left" };
  if (matchesKey(data, Key.pageUp) || data === "\x1b[5~") return { kind: "pageUp" };
  if (matchesKey(data, Key.pageDown) || data === "\x1b[6~") return { kind: "pageDown" };
  if (matchesKey(data, Key.space)) return { kind: "char", value: " " };

  // Decode Kitty CSI-u printable keys and regular UTF-8 characters.
  const printable = decodePrintableKey(data);
  if (printable) return { kind: "char", value: printable };

  if (data.startsWith("\x1b")) return null;
  // Multi-character plain paste fallback (non-bracketed terminals)
  // eslint-disable-next-line no-control-regex
  const clean = data.replace(/[\u0000-\u001f\u007f]/g, "");
  return clean ? (clean.length > 1 ? { kind: "paste", value: clean } : { kind: "char", value: clean }) : null;
}
