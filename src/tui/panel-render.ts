/**
 * Top-level `/rancher` Pixel Ranch TUI panel renderer.
 *
 * Strictly width-bounded across 40–160+ columns and dynamically scaled to
 * terminal row height (including short 16–20 row panes). Emits mouse hit-boxes
 * for tabs, cluster/mood pills, paddocks, individual pixel animals, and rows.
 */

import { visibleWidth } from "@earendil-works/pi-tui";
import { sanitizeInline } from "../fs-atomic.js";
import { formatCpuMillis, formatMemoryBytes } from "../k8s-quantities.js";
import type { SceneMood } from "../pixel/palette.js";
import {
  type AnimalHitBox,
  type RenderedPaddockMeta,
  buildPaddockSlots,
  computeSlotsPerPage,
  renderRanchScene,
} from "../pixel/ranch-scene.js";
import type { RanchWeather } from "../types.js";
import {
  animalBadge,
  healthColor,
  renderConnectTab,
  renderEventsTab,
  renderHelpView,
  renderHerdTab,
  renderNodeInspector,
  renderPodInspector,
} from "./panel-render-views.js";
import type { PanelTab, RanchPanelState } from "./panel-state.js";
import {
  type KeyHint,
  type MouseHitBox,
  type NormalizedTheme,
  type TuiThemeLike,
  alignRow,
  clampWidth,
  fitLine,
  normalizeTheme,
  padToWidth,
  renderHintsBar,
  renderMiniBar,
  renderRule,
} from "./ui-kit.js";

export type PanelActionHitKind = "cluster_prev" | "cluster_next" | "cycle_mood" | "toggle_help";

export interface PanelHitMap {
  readonly tabHits: readonly MouseHitBox<PanelTab>[];
  readonly actionHits: readonly MouseHitBox<PanelActionHitKind>[];
  readonly rowMap: ReadonlyMap<number, number>;
  readonly canvasOffsetY: number;
  readonly paddockMetas: readonly RenderedPaddockMeta[];
  readonly animalHits: readonly AnimalHitBox[];
}

function weatherBadge(weather: RanchWeather, theme: NormalizedTheme): string {
  if (weather === "sunny") return theme.fg("success", "☀ 晴朗健康");
  if (weather === "cloudy") return theme.fg("warning", "⛅ 偏忙/提醒");
  return theme.bold(theme.fg("error", "⛈ 雷雨告警"));
}

function moodBadge(mood: SceneMood): string {
  if (mood === "sunset") return "🌇 晚霞";
  if (mood === "night") return "🌙 星夜";
  return "☀ 晴昼";
}

function renderTabsRow(
  state: RanchPanelState,
  width: number,
  y: number,
  theme: NormalizedTheme,
): {
  readonly line: string;
  readonly tabHits: MouseHitBox<PanelTab>[];
  readonly actionHits: MouseHitBox<PanelActionHitKind>[];
} {
  const warnCount = state.snapshot?.stats.warningEvents ?? 0;
  const alertPods = (state.snapshot?.stats.errorPods ?? 0) + (state.snapshot?.stats.warningPods ?? 0);
  const tabs: readonly { readonly id: PanelTab; readonly num: string; readonly label: string }[] = [
    { id: "ranch", num: "1", label: "牧场" },
    { id: "herd", num: "2", label: alertPods > 0 ? `牧群(${alertPods}!)` : "牧群" },
    { id: "events", num: "3", label: warnCount > 0 ? `告警(${warnCount})` : "告警" },
    { id: "connect", num: "4", label: "连接" },
  ];

  const tabHits: MouseHitBox<PanelTab>[] = [];
  const actionHits: MouseHitBox<PanelActionHitKind>[] = [];
  let left = "  ";
  let col = 2;

  for (const t of tabs) {
    const isActive = t.id === state.tab && !state.showHelp;
    const rawText = isActive ? `[${t.num} ${t.label}]` : ` ${t.num} ${t.label} `;
    const w = visibleWidth(rawText);
    if (col + w > width) break;
    tabHits.push({ xStart: col, xEnd: col + w - 1, y, value: t.id });
    left += isActive ? theme.bold(theme.fg("accent", rawText)) : theme.fg("muted", rawText);
    col += w;
  }

  // Right-aligned clickable quick pills (mood + cluster prev/next) when width allows
  const pills: Array<{ readonly styled: string; readonly rawW: number; readonly action?: PanelActionHitKind }> = [];
  if (width >= 78) {
    const moodText = `[${moodBadge(state.sceneMood)}]`;
    pills.push({ styled: theme.fg("accent", moodText), rawW: visibleWidth(moodText), action: "cycle_mood" });
  }
  if (state.clusters.length > 1 && width >= 96) {
    const idx = Math.max(
      0,
      state.clusters.findIndex((c) => c.id === state.selectedClusterId),
    );
    const prevTxt = "◀";
    const midTxt = ` ${idx + 1}/${state.clusters.length} `;
    const nextTxt = "▶";
    pills.push({ styled: " ", rawW: 1 });
    pills.push({ styled: theme.fg("muted", prevTxt), rawW: visibleWidth(prevTxt), action: "cluster_prev" });
    pills.push({ styled: theme.fg("dim", midTxt), rawW: visibleWidth(midTxt) });
    pills.push({ styled: theme.fg("muted", nextTxt), rawW: visibleWidth(nextTxt), action: "cluster_next" });
  }
  if (width >= 68) {
    const helpTxt = state.showHelp ? "[?]" : " ? ";
    pills.push({ styled: " ", rawW: 1 });
    pills.push({
      styled: state.showHelp ? theme.bold(theme.fg("accent", helpTxt)) : theme.fg("dim", helpTxt),
      rawW: visibleWidth(helpTxt),
      action: "toggle_help",
    });
  }

  const rightTotalW = pills.reduce((sum, p) => sum + p.rawW, 0);
  if (rightTotalW === 0 || col + 2 + rightTotalW > width) {
    return { line: fitLine(left, width), tabHits, actionHits };
  }

  const rightStart = width - rightTotalW;
  let rx = rightStart;
  let rightStr = "";
  for (const p of pills) {
    if (p.action) {
      actionHits.push({ xStart: rx, xEnd: rx + p.rawW - 1, y, value: p.action });
    }
    rightStr += p.styled;
    rx += p.rawW;
  }

  const gap = Math.max(2, rightStart - col);
  return { line: fitLine(`${left}${" ".repeat(gap)}${rightStr}`, width), tabHits, actionHits };
}

function renderPaddockCaptions(
  metas: readonly RenderedPaddockMeta[],
  selectedSlotIndex: number,
  width: number,
  theme: NormalizedTheme,
): string[] {
  if (metas.length === 0) return [];
  const rowA: string[] = [];
  const rowB: string[] = [];
  let cursorX = 0;

  for (const meta of metas) {
    const padBefore = Math.max(0, meta.xStart - cursorX);
    if (padBefore > 0) {
      rowA.push(" ".repeat(padBefore));
      rowB.push(" ".repeat(padBefore));
    }
    const segW = Math.max(8, meta.xEnd - meta.xStart + 1);
    const slot = meta.slot;
    const isSel = meta.slotIndex === selectedSlotIndex;
    const icon = slot.isIncubator ? "🥚" : !slot.ready ? "⚠" : slot.isControlPlane ? "📡" : "🏡";
    const titleRaw = `${isSel ? "▸" : " "}${icon} ${slot.label}`;
    const titleStyled = isSel
      ? theme.bold(theme.fg("accent", titleRaw))
      : !slot.ready
        ? theme.fg("error", titleRaw)
        : theme.fg("text", titleRaw);
    rowA.push(padToWidth(titleStyled, segW));

    const more = meta.hiddenPodCount > 0 ? ` +${meta.hiddenPodCount}` : "";
    let detailStyled: string;
    if (slot.isIncubator) {
      detailStyled = theme.fg("warning", ` ${slot.pods.length} 待调度${more}`);
    } else {
      const peak = Math.max(slot.cpuPercent, slot.memPercent);
      const miniBar = segW >= 30 ? `${renderMiniBar(peak, 4, theme)} ` : "";
      const alertSeg = slot.alertCount > 0 ? ` ${theme.bold(theme.fg("error", `!${slot.alertCount}`))}` : "";
      detailStyled = ` ${miniBar}${theme.fg("dim", `C${slot.cpuPercent}% M${slot.memPercent}% · ${slot.pods.length}p${more}`)}${alertSeg}`;
    }
    rowB.push(padToWidth(detailStyled, segW));

    cursorX = meta.xEnd + 1;
  }

  return [fitLine(rowA.join(""), width), fitLine(rowB.join(""), width)];
}

function renderRanchHud(state: RanchPanelState, width: number, theme: NormalizedTheme): string[] {
  const lines: string[] = [];
  const slot = state.currentSlot;
  const pod = state.currentPod;

  if (pod && slot) {
    const pos = `[${state.selectedPodIndex + 1}/${slot.pods.length}]`;
    const cpu = pod.cpuUsageMillis !== undefined ? formatCpuMillis(pod.cpuUsageMillis) : `req ${formatCpuMillis(pod.cpuRequestMillis)}`;
    const mem = pod.memUsageBytes !== undefined ? formatMemoryBytes(pod.memUsageBytes) : `req ${formatMemoryBytes(pod.memRequestBytes)}`;
    lines.push(
      alignRow(
        `  ${animalBadge(pod)} ${theme.bold(pod.name)} ${theme.fg("muted", `(${pod.namespace})`)} ${theme.fg("dim", pos)}`,
        `${theme.bold(theme.fg(healthColor(pod.health), pod.statusReason))} · ↻${pod.restarts} · ${pod.age}`,
        width,
      ),
    );
    const clue = state.getPodClue(pod);
    const subLeft = clue
      ? `  ${theme.fg(pod.health === "error" ? "error" : "warning", `↳ ${sanitizeInline(clue)}`)}`
      : `  ${theme.fg("dim", `Owner ${pod.ownerKind}/${pod.ownerName} · CPU ${cpu} · MEM ${mem}`)}`;
    const subRight = theme.fg("accent", "Enter 详情 · g 日志 · a AI诊断");
    lines.push(alignRow(subLeft, subRight, width));
  } else if (slot?.paddock) {
    const n = slot.paddock.node;
    lines.push(
      alignRow(
        `  🏡 牧区 ${theme.bold(n.name)} ${theme.fg("muted", `[${n.roles.join(",")}]`)}`,
        theme.bold(theme.fg(n.ready ? "success" : "error", n.status)),
        width,
      ),
    );
    lines.push(
      alignRow(
        `  ${theme.fg("dim", `CPU ${slot.cpuPercent}% · MEM ${slot.memPercent}% · ${n.k8sVersion}`)}`,
        theme.fg("accent", "i 节点详情 · a AI诊断"),
        width,
      ),
    );
  } else {
    lines.push(fitLine(`  ${theme.fg("dim", "空牧场 — 暂无可巡检的节点或 Pod。")}`, width));
    lines.push(fitLine(`  ${theme.fg("dim", "按 4 切到「连接」切换集群或接入 Rancher。")}`, width));
  }

  return lines;
}

function buildFooterHints(state: RanchPanelState): KeyHint[] {
  if (state.inputMode !== "none") {
    return [
      { key: "Enter", label: "确认", primary: true },
      { key: "Esc", label: "取消", primary: true },
      { key: "Ctrl+U", label: "清空" },
    ];
  }
  if (state.showHelp) {
    return [
      { key: "?", label: "关闭图鉴", primary: true },
      { key: "Esc", label: "返回", primary: true },
    ];
  }
  if (state.inspector?.kind === "pod") {
    return [
      { key: "l", label: state.inspector.view === "logs" ? "切详情" : "看日志", primary: true },
      { key: "a", label: "AI诊断", primary: true },
      { key: "p", label: "前次日志" },
      { key: "c", label: "切容器" },
      { key: "r", label: "刷新" },
      { key: "Esc", label: "返回", primary: true },
    ];
  }
  if (state.inspector?.kind === "node") {
    return [
      { key: "↑↓", label: "选Pod", primary: true },
      { key: "Enter", label: "看Pod", primary: true },
      { key: "a", label: "AI诊断", primary: true },
      { key: "r", label: "刷新" },
      { key: "Esc", label: "返回", primary: true },
    ];
  }
  if (state.tab === "ranch") {
    return [
      { key: "←→", label: "牧区", primary: true },
      { key: "↑↓", label: "牛羊", primary: true },
      { key: "Enter", label: "详情", primary: true },
      { key: "!", label: "找告警", primary: true },
      { key: "g", label: "日志" },
      { key: "a", label: "AI诊断", primary: true },
      { key: "v", label: "昼夜" },
      { key: "c", label: "集群" },
      { key: "Space", label: state.animPaused ? "续动" : "暂停" },
      { key: "?", label: "图鉴" },
      { key: "Esc", label: "关闭" },
    ];
  }
  if (state.tab === "herd") {
    return [
      { key: "↑↓", label: "选择", primary: true },
      { key: "Enter", label: state.herdSubView === "workloads" ? "看Pods" : "详情", primary: true },
      { key: "w", label: state.herdSubView === "workloads" ? "切Pods" : "切负载", primary: true },
      { key: "a", label: "AI诊断", primary: true },
      { key: "/", label: "搜索" },
      { key: "f", label: "仅异常" },
      { key: "n", label: "命名空间" },
      { key: "Esc", label: "关闭" },
    ];
  }
  if (state.tab === "events") {
    return [
      { key: "↑↓", label: "选择", primary: true },
      { key: "Enter", label: "定位对象", primary: true },
      { key: "a", label: "AI诊断", primary: true },
      { key: "w", label: "仅Warning" },
      { key: "r", label: "刷新" },
      { key: "Esc", label: "关闭" },
    ];
  }
  return [
    { key: "Enter", label: "切集群", primary: true },
    { key: "u", label: "改URL", primary: true },
    { key: "t", label: "改Token", primary: true },
    { key: "d", label: state.mode === "demo" ? "切直连" : "切Demo" },
    { key: "k", label: "TLS" },
    { key: "w", label: "底部条" },
    { key: "p", label: "测连接" },
    { key: "Esc", label: "关闭" },
  ];
}

export function renderRanchPanel(
  state: RanchPanelState,
  rawWidth: number,
  rawTheme?: TuiThemeLike,
  opts: { readonly terminalRows?: number; readonly onHitMap?: (map: PanelHitMap) => void } = {},
): string[] {
  const width = clampWidth(rawWidth);
  const theme = normalizeTheme(rawTheme);
  const termRows = Math.max(12, Math.floor(opts.terminalRows && opts.terminalRows > 0 ? opts.terminalRows : 30));
  const targetMaxRows = Math.max(12, Math.min(36, termRows - (termRows >= 22 ? 4 : 0)));

  const lines: string[] = [];
  const rowMap = new Map<number, number>();
  let canvasOffsetY = -1;
  let paddockMetas: readonly RenderedPaddockMeta[] = [];
  let animalHits: readonly AnimalHitBox[] = [];

  // Top border & header
  lines.push(renderRule(width, theme, "━", "borderAccent"));
  const snap = state.snapshot;
  const srcBadge =
    state.mode === "live"
      ? theme.bold(theme.fg("success", "LIVE·RO"))
      : theme.bold(theme.fg("accent", "DEMO"));
  const clusterName = snap
    ? sanitizeInline(snap.cluster.name)
    : sanitizeInline(state.selectedClusterId) || "Rancher";
  const headerLeft = `  ${theme.bold(theme.fg("accent", "🐄 TEA RANCHER"))}  ${theme.bold(clusterName)}  [${srcBadge}]`;
  const headerRight = snap
    ? `${weatherBadge(snap.stats.weather, theme)}  ${theme.fg("dim", `C:${snap.stats.cpuPercent}% M:${snap.stats.memPercent}%`)}`
    : state.loading
      ? theme.fg("muted", "巡场同步中…")
      : theme.fg("dim", "严格只读");
  lines.push(alignRow(headerLeft, headerRight, width));

  // Tabs + clickable mood/cluster/help pills
  const tabY = lines.length;
  const { line: tabLine, tabHits, actionHits } = renderTabsRow(state, width, tabY, theme);
  lines.push(tabLine);
  lines.push(renderRule(width, theme, "─", "borderMuted"));

  // Inline input bar when typing
  if (state.inputMode !== "none") {
    const promptLabels: Readonly<Record<string, string>> = {
      filter_herd: "筛选 Pod / Workload / 状态: ",
      edit_url: "Rancher Server URL (支持直接粘贴): ",
      edit_token: "Rancher Token (隐藏回显，支持粘贴): ",
    };
    const prompt = promptLabels[state.inputMode] ?? "> ";
    const displayVal =
      state.inputMode === "edit_token"
        ? "•".repeat(Math.min(32, state.inputBuffer.length))
        : sanitizeInline(state.inputBuffer);
    lines.push(fitLine(`  ${theme.bold(theme.fg("accent", prompt))}${displayVal}▌`, width));
    lines.push(renderRule(width, theme, "─", "borderMuted"));
  }

  const chromeBottomRows = (state.notice || state.error ? 1 : 0) + 2;
  const bodyBudget = Math.max(6, targetMaxRows - lines.length - chromeBottomRows);

  if (state.showHelp) {
    lines.push(...renderHelpView(width, bodyBudget, theme));
  } else if (state.loading && !snap && !state.inspector) {
    lines.push(fitLine(`  ${theme.fg("muted", "正在加载 Rancher 像素牧场数据…")}`, width));
  } else if (state.inspector?.kind === "pod") {
    lines.push(...renderPodInspector(state.inspector, state, width, bodyBudget, theme));
  } else if (state.inspector?.kind === "node") {
    lines.push(...renderNodeInspector(state.inspector, width, bodyBudget, theme, rowMap, lines.length));
  } else if (state.tab === "ranch") {
    if (!snap) {
      lines.push(fitLine(`  ${theme.bold(theme.fg("warning", "未能加载牧场数据"))}`, width));
      lines.push(
        fitLine(
          `  ${theme.fg("muted", "按 r 重新拉取，或按 4 切到「连接」配置 Rancher URL/Token 或切换 Demo 模拟牧场。")}`,
          width,
        ),
      );
    } else {
      const s = snap.stats;
      const showSummaryRow = bodyBudget >= 14;
      const showLegendRow = bodyBudget >= 15 && width >= 68;
      const hasPagination = buildPaddockSlots(snap).length > computeSlotsPerPage(width);
      const showPageRow = !showLegendRow && hasPagination && bodyBudget >= 13;
      const compactHud = bodyBudget <= 10;
      const baseNonCanvas =
        (showSummaryRow ? 1 : 0) + 2 + (showLegendRow || showPageRow ? 1 : 0) + (compactHud ? 2 : 3);
      const canvasRows = Math.max(6, Math.min(16, bodyBudget - baseNonCanvas));

      if (showSummaryRow) {
        const barW = width >= 100 ? 10 : 6;
        const alertTotal = s.errorPods + s.warningPods;
        const alertBadge = alertTotal > 0 ? theme.bold(theme.fg("error", `⚠${alertTotal}`)) : theme.fg("dim", "⚠0");
        const summaryLeft = `  牧区 ${s.readyNodes}/${s.totalNodes}  🐄${s.healthyPods}  ${alertBadge}  🥚${s.pendingPods}`;
        const summaryRight =
          width >= 72
            ? `CPU ${renderMiniBar(s.cpuPercent, barW, theme)} ${s.cpuPercent}%  MEM ${renderMiniBar(s.memPercent, barW, theme)} ${s.memPercent}%`
            : `C${s.cpuPercent}% M${s.memPercent}%`;
        lines.push(alignRow(summaryLeft, summaryRight, width));
      }

      canvasOffsetY = lines.length;
      const scene = renderRanchScene(snap, {
        widthCols: width,
        canvasRows,
        animTick: state.animTick,
        mood: state.sceneMood,
        selectedSlotIndex: state.selectedSlotIndex,
        selectedPodIndex: state.selectedPodIndex,
      });
      paddockMetas = scene.paddockMetas;
      animalHits = scene.animalHits;
      lines.push(...scene.lines);

      lines.push(...renderPaddockCaptions(scene.paddockMetas, state.selectedSlotIndex, width, theme));
      if (showPageRow) {
        lines.push(
          fitLine(
            `  ${theme.fg("dim", `牧区分页 ${scene.pageIndex + 1}/${scene.totalPages} · ←/→ 翻页 · ! 瞬移告警 · ? 图鉴`)}`,
            width,
          ),
        );
      } else if (showLegendRow) {
        const pagePrefix = scene.totalPages > 1 ? `分页 ${scene.pageIndex + 1}/${scene.totalPages} · ` : "";
        lines.push(
          fitLine(
            `  ${theme.fg("dim", `${pagePrefix}图例: 🐄Deploy · 🐃Sts · 🐕DS · 🐑Job · 🌾Done · 🥚Pending · 🚨故障 · ? 展开完整图鉴`)}`,
            width,
          ),
        );
      }

      lines.push(renderRule(width, theme, "─", "borderMuted"));
      const hudLines = renderRanchHud(state, width, theme);
      lines.push(...(compactHud ? hudLines.slice(0, 1) : hudLines));
    }
  } else if (state.tab === "herd") {
    lines.push(...renderHerdTab(state, width, bodyBudget, theme, rowMap, lines.length));
  } else if (state.tab === "events") {
    lines.push(...renderEventsTab(state, width, bodyBudget, theme, rowMap, lines.length));
  } else {
    lines.push(...renderConnectTab(state, width, bodyBudget, theme, rowMap, lines.length));
  }

  if (state.error) {
    lines.push(fitLine(`  ${theme.fg("error", `✖ ${sanitizeInline(state.error)}`)}`, width));
  } else if (state.notice) {
    const toneColor = state.notice.tone === "info" ? "muted" : state.notice.tone;
    lines.push(fitLine(`  ${theme.fg(toneColor, sanitizeInline(state.notice.text))}`, width));
  }

  lines.push(renderRule(width, theme, "─", "borderMuted"));
  lines.push(renderHintsBar(buildFooterHints(state), width, theme));

  opts.onHitMap?.({ tabHits, actionHits, rowMap, canvasOffsetY, paddockMetas, animalHits });
  return lines.map((line) => fitLine(line, width));
}
