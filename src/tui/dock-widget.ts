/**
 * Below-editor live mini-ranch dock strip (quiet when inactive).
 * Displays cluster weather, paddock/herd counts, cleanly clipped top alert pod,
 * and CPU/MEM metrics. Left-clicking opens `/rancher` immediately.
 */

import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { type TuiMouseEvent, type TuiMouseEventResult, visibleWidth } from "@earendil-works/pi-tui";
import { DOCK_WIDGET_KEY, STATUS_KEY } from "../constants.js";
import { sanitizeInline } from "../fs-atomic.js";
import type { DockSnapshotState } from "../ranch-poller.js";
import { type TuiThemeLike, alignRow, isInteractiveTuiMode, normalizeTheme } from "./ui-kit.js";

function clipShort(text: string, maxChars: number): string {
  const clean = sanitizeInline(text);
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, Math.max(1, maxChars - 1))}…`;
}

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
      ? theme.fg("error", `连接异常: ${clipShort(dockState.lastError, 44)}`)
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

  const right =
    width >= 96
      ? `${theme.fg("muted", `C:${s.cpuPercent}% M:${s.memPercent}%`)} ${theme.fg("dim", "· /rancher")}`
      : theme.fg("dim", "/rancher");

  const baseLeft = `  ${theme.bold(theme.fg(weatherColor, `🐄 ${clipShort(snap.cluster.name, 20)}`))} ${modeTag} ${theme.fg(weatherColor, weatherIcon)} ${s.readyNodes}/${s.totalNodes}牧区 · ${s.healthyPods}/${s.totalPods}牛群`;

  let alertPart: string;
  if (alertCount > 0 && topAlertPod) {
    const alertHead = ` · ${theme.bold(theme.fg("error", `${alertCount} 告警`))}`;
    const maxLeftW = Math.max(0, width - visibleWidth(right) - 2);
    const remaining = maxLeftW - visibleWidth(baseLeft) - visibleWidth(alertHead);
    let detail = "";
    if (remaining >= 14) {
      // Reserve 3 cols for " ()"
      const innerBudget = remaining - 3;
      const reason = clipShort(topAlertPod.statusReason, Math.min(16, Math.max(8, Math.floor(innerBudget * 0.42))));
      const podBudget = innerBudget - reason.length - 3; // " · "
      const innerText =
        podBudget >= 6
          ? `${clipShort(topAlertPod.name, podBudget)} · ${reason}`
          : clipShort(topAlertPod.name, innerBudget);
      detail = ` ${theme.fg("warning", `(${innerText})`)}`;
    }
    alertPart = `${alertHead}${detail}`;
  } else if (s.pendingPods > 0) {
    alertPart = ` · ${theme.fg("warning", `${s.pendingPods} Pending`)}`;
  } else {
    alertPart = ` · ${theme.fg("success", "全群健康")}`;
  }

  const left = `${baseLeft}${alertPart}`;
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
