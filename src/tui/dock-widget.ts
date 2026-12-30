/**
 * Below-editor live mini-ranch dock strip (quiet when inactive).
 * Displays cluster weather, paddock/herd counts, top alert pod, and CPU/MEM.
 * Left-clicking opens the `/rancher` Pixel Ranch panel immediately.
 */

import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { TuiMouseEvent, TuiMouseEventResult } from "@earendil-works/pi-tui";
import { DOCK_WIDGET_KEY, STATUS_KEY } from "../constants.js";
import { sanitizeInline } from "../fs-atomic.js";
import type { DockSnapshotState } from "../ranch-poller.js";
import { type TuiThemeLike, alignRow, isInteractiveTuiMode, normalizeTheme } from "./ui-kit.js";

export function renderRanchDockLines(
  dockState: DockSnapshotState,
  width: number,
  rawTheme?: TuiThemeLike,
): string[] {
  if (!dockState.active) return [];
  const theme = normalizeTheme(rawTheme);
  const snap = dockState.snapshot;

  if (!snap) {
    const msg = dockState.lastError
      ? theme.fg("error", `连接异常: ${sanitizeInline(dockState.lastError).slice(0, 48)}`)
      : theme.fg("muted", "同步牧场中…");
    return [
      alignRow(
        `  ${theme.bold(theme.fg("accent", "🐄 Rancher"))}  ${msg}`,
        theme.fg("dim", "/rancher · 点击打开"),
        width,
      ),
    ];
  }

  const s = snap.stats;
  const weatherIcon = s.weather === "sunny" ? "☀" : s.weather === "cloudy" ? "⛅" : "⛈";
  const weatherColor = s.weather === "sunny" ? "success" : s.weather === "cloudy" ? "warning" : "error";
  const modeTag = snap.source === "demo" ? theme.fg("dim", "[DEMO]") : theme.fg("success", "[RO]");
  const alertCount = s.errorPods + s.warningPods;
  const topAlertPod = snap.allPods.find((p) => p.health === "error" || p.health === "warning");

  const alertPart =
    alertCount > 0 && topAlertPod
      ? ` · ${theme.bold(theme.fg("error", `${alertCount} 告警`))} ${theme.fg("warning", `(${sanitizeInline(topAlertPod.name).slice(0, 24)} ${sanitizeInline(topAlertPod.statusReason)})`)}`
      : s.pendingPods > 0
        ? ` · ${theme.fg("warning", `${s.pendingPods} Pending`)}`
        : ` · ${theme.fg("success", "全群健康")}`;

  const left = `  ${theme.bold(theme.fg(weatherColor, `🐄 ${sanitizeInline(snap.cluster.name)}`))} ${modeTag}  ${theme.fg(weatherColor, weatherIcon)} ${s.readyNodes}/${s.totalNodes} 牧区 · ${s.healthyPods}/${s.totalPods} 牛群${alertPart}`;
  const right =
    width >= 96
      ? `${theme.fg("muted", `C:${s.cpuPercent}% M:${s.memPercent}%`)}  ${theme.fg("dim", "/rancher · 点击")}`
      : theme.fg("dim", "/rancher");

  return [alignRow(left, right, width)];
}

export function formatRanchStatusBadge(dockState: DockSnapshotState): string | undefined {
  if (!dockState.active || !dockState.snapshot) return undefined;
  const s = dockState.snapshot.stats;
  const alerts = s.errorPods + s.warningPods;
  return alerts > 0
    ? `🐄 ${sanitizeInline(dockState.snapshot.cluster.name)} ${alerts}⚠`
    : `🐄 ${sanitizeInline(dockState.snapshot.cluster.name)} ${s.healthyPods}/${s.totalPods}`;
}

export function syncRanchDockWidget(params: {
  readonly ctx: ExtensionContext | null;
  readonly state: DockSnapshotState;
  readonly subscribe: (listener: () => void) => () => void;
  readonly getState: () => DockSnapshotState;
  readonly onOpenRanch: () => void;
}): void {
  const { ctx, state, subscribe, getState, onOpenRanch } = params;
  if (!ctx) return;

  const ui = ctx.ui as {
    setStatus?: (key: string, text: string | undefined) => void;
    setWidget?: (
      key: string,
      content:
        | ((tui: { requestRender(): void }, theme: TuiThemeLike) => {
            render(width: number): string[];
            invalidate(): void;
            handleMouse?(ev: TuiMouseEvent): TuiMouseEventResult | undefined;
            dispose?(): void;
          })
        | undefined,
      options?: { placement?: "aboveEditor" | "belowEditor" },
    ) => void;
  };

  const canMountWidget = Boolean(isInteractiveTuiMode(ctx) && typeof ui.setWidget === "function");

  if (!state.active) {
    ui.setStatus?.(STATUS_KEY, undefined);
    if (canMountWidget) ui.setWidget?.(DOCK_WIDGET_KEY, undefined);
    return;
  }

  if (!canMountWidget) {
    ui.setStatus?.(STATUS_KEY, formatRanchStatusBadge(state));
    return;
  }

  ui.setStatus?.(STATUS_KEY, undefined);
  ui.setWidget?.(
    DOCK_WIDGET_KEY,
    (tui, theme) => {
      let disposed = false;
      const unsub = subscribe(() => {
        if (!disposed) tui.requestRender();
      });
      return {
        render(width: number): string[] {
          return renderRanchDockLines(getState(), width, theme);
        },
        invalidate(): void {},
        handleMouse(ev: TuiMouseEvent): TuiMouseEventResult | undefined {
          if (disposed) return undefined;
          if (ev.type === "click" && ev.button === "left" && ev.y === 0) {
            onOpenRanch();
            return { handled: true };
          }
          return undefined;
        },
        dispose(): void {
          disposed = true;
          unsub();
        },
      };
    },
    { placement: "belowEditor" },
  );
}
