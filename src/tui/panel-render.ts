/**
 * Top-level `/rancher` Pixel Ranch TUI panel renderer.
 *
 * Strictly width-bounded across 40–160+ columns and dynamically scaled to
 * terminal row height (including short 16–20 row panes). Emits mouse hit-boxes
 * for tabs, cluster/mood pills, paddocks, individual pixel animals, and rows.
 */

import { sliceByColumn, visibleWidth } from "@earendil-works/pi-tui";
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
  return "☀ 昼间";
}

const TAB_NAMES: Readonly<Record<PanelTab, string>> = {
  ranch: "牧场",
  herd: "牧群",
  events: "告警",
  connect: "连接",
};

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
  const tabs = [
    { id: "ranch", label: "牧场", count: "" },
    { id: "herd", label: "牧群", count: alertPods > 0 ? `(${alertPods}异常)` : "" },
    { id: "events", label: "告警", count: warnCount > 0 ? `(${warnCount}事件)` : "" },
    { id: "connect", label: "连接", count: "" },
  ] as const;

  const tabHits: MouseHitBox<PanelTab>[] = [];
  const actionHits: MouseHitBox<PanelActionHitKind>[] = [];
  let left = "  ";
  let col = 2;

  // Drop counters before dropping a navigation target, including its mouse hit box.
  const compact = col + tabs.reduce((sum, t) => sum + visibleWidth(t.label + t.count) + 4, 0) + 6 > width;
  for (const [index, t] of tabs.entries()) {
    const isActive = t.id === state.tab && !state.showHelp;
    const label = `${index + 1} ${t.label}${compact ? "" : t.count}`;
    const rawText = isActive ? `[${label}]` : ` ${label} `;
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
  if (width >= 40) {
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
  compact: boolean,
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
    const alerts = slot.alertCount && !slot.isIncubator ? theme.bold(theme.fg("error", `!${slot.alertCount}`)) : "";
    const load = `C${slot.cpuPercent}% M${slot.memPercent}%`;
    const compactLoad = compact && !slot.isIncubator ? theme.fg("muted", load) : "";
    const right = [compactLoad, alerts].filter(Boolean).join(" ");
    rowA.push(padToWidth(alignRow(titleStyled, right, segW), segW));

    const count = meta.hiddenPodCount
      ? `${meta.visiblePodCount}/${slot.pods.length}(+${meta.hiddenPodCount})`
      : String(slot.pods.length);
    let detailStyled: string;
    if (slot.isIncubator) {
      detailStyled = theme.fg("warning", ` ${count} 待调度`);
    } else {
      const peak = Math.max(slot.cpuPercent, slot.memPercent);
      const miniBar = segW >= 30 ? `${renderMiniBar(peak, 4, theme)} ` : "";
      detailStyled = ` ${miniBar}${theme.fg("dim", `${load} · ${count} Pods`)}`;
    }
    rowB.push(padToWidth(detailStyled, segW));

    cursorX = meta.xEnd + 1;
  }

  return [fitLine(rowA.join(""), width), fitLine(rowB.join(""), width)];
}

function renderRanchHud(state: RanchPanelState, width: number, theme: NormalizedTheme, rows: number): string[] {
  const lines: string[] = [];
  const slot = state.currentSlot;
  const pod = state.currentPod;

  if (pod && slot) {
    const pos = `[${state.selectedPodIndex + 1}/${slot.pods.length}]`;
    if (computeSlotsPerPage(width) === 1) {
      const name = `  ${animalBadge(pod)} ${theme.bold(pod.name)}`;
      const status = theme.bold(theme.fg(healthColor(pod.health), pod.statusReason));
      if (rows === 1) return [alignRow(name, status, width)];
      const previous = pod.containers.find((c) => !c.ready && c.lastStateReason)?.lastStateReason;
      const clue = previous
        ? theme.fg("warning", `前次 ${sanitizeInline(previous)}`) : theme.fg("muted", pod.namespace);
      return [
        alignRow(name, theme.fg("dim", pos), width),
        alignRow(`  ${status} · ${clue}`, theme.fg("dim", `↻${pod.restarts}`), width),
      ];
    }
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
    const subRight = theme.fg("accent", "Enter 详情 · g 日志 · i 节点 · a AI诊断");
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
  if (state.pendingConfirm) {
    return [
      { key: "y/Enter", label: state.pendingConfirm === "tls_insecure" ? "确认跳过TLS" : "确认清除凭证", primary: true },
      { key: "Esc", label: "取消", primary: true },
    ];
  }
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
    const inLogs = state.inspector.view === "logs";
    return [
      { key: inLogs ? "l" : "l/g", label: inLogs ? "切详情" : "看日志", primary: true },
      ...(state.inspector.pod.containers.length > 1 ? [{ key: "c", label: "切容器", primary: true }] : []),
      { key: "Esc", label: inLogs ? "回详情" : `回${TAB_NAMES[state.tab]}`, primary: true },
      { key: "p", label: state.inspector.previousLogs ? "当前日志" : "前次日志", primary: true },
      { key: "a", label: "AI诊断" },
      { key: "r", label: "刷新" },
    ];
  }
  if (state.inspector?.kind === "node") {
    return [
      { key: "↑↓", label: "选Pod", primary: true },
      { key: "Enter", label: "看Pod", primary: true },
      { key: "a", label: "AI诊断", primary: true },
      { key: "r", label: "刷新" },
      { key: "Esc", label: `回${TAB_NAMES[state.tab]}`, primary: true },
    ];
  }
  if (state.tab === "ranch") {
    return [
      { key: "←→", label: "牧区", primary: true },
      { key: "↑↓", label: "牛羊", primary: true },
      { key: "Enter", label: "详情", primary: true },
      { key: "!", label: "找告警", primary: true },
      { key: "g", label: "日志" },
      { key: "i", label: "节点" },
      { key: "a", label: "AI诊断", primary: true },
      { key: "v", label: "昼夜" },
      { key: "c", label: "集群" },
      { key: "Space", label: state.animPaused ? "续动动画" : "暂停动画" },
      { key: "?", label: "图鉴" },
      { key: "Esc", label: "关闭" },
    ];
  }
  if (state.tab === "herd") {
    return [
      { key: "↑↓", label: "选择", primary: true },
      { key: "Enter", label: state.herdSubView === "workloads" ? "看Pods" : "详情", primary: true },
      { key: "/", label: "搜索", primary: true },
      { key: "w", label: state.herdSubView === "workloads" ? "切Pods" : "切负载", primary: true },
      { key: "a", label: "AI诊断", primary: true },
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
    { key: "↑↓", label: "选集群", primary: true },
    { key: "Enter", label: "切集群", primary: true },
    { key: "u", label: "设URL", primary: true },
    { key: "t", label: "设Token", primary: true },
    { key: "x", label: "清除凭证" },
    { key: "d", label: state.mode === "demo" ? "切直连" : "切Demo" },
    { key: "k", label: state.tlsInsecure ? "严格TLS" : "跳过TLS" },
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
  const short = targetMaxRows < 16;
  const onPasture = state.tab === "ranch" && !!state.snapshot && !state.inspector && !state.showHelp;
  const single = computeSlotsPerPage(width) === 1;
  const showSummaryRow = onPasture && !single && targetMaxRows >= 19;
  if (!short) lines.push(renderRule(width, theme, "━", "borderAccent"));
  const snap = state.snapshot;
  const srcBadge =
    (snap?.source ?? state.mode) === "live"
      ? theme.bold(theme.fg("success", "LIVE·RO"))
      : theme.bold(theme.fg("accent", "DEMO"));
  const clusterName = snap
    ? sanitizeInline(snap.cluster.name)
    : sanitizeInline(state.selectedClusterId) || "Rancher";
  const brand = width >= 72 ? theme.bold(theme.fg("accent", "🐄 TEA RANCHER  ")) : "";
  const headerLeft = `  ${brand}[${srcBadge}] ${theme.bold(clusterName)}`;
  const metrics = snap && width >= 72 && !showSummaryRow
    ? theme.fg("dim", `  C:${snap.stats.cpuPercent}% M:${snap.stats.memPercent}%`) : "";
  const headerRight = state.loading
    ? theme.fg("muted", snap ? "刷新中…" : "巡场同步中…")
    : snap ? weatherBadge(snap.stats.weather, theme) + metrics : theme.fg("dim", "严格只读");
  lines.push(alignRow(headerLeft, headerRight, width));

  // Tabs + clickable mood/cluster/help pills
  const tabY = lines.length;
  const { line: tabLine, tabHits, actionHits } = renderTabsRow(state, width, tabY, theme);
  lines.push(tabLine);
  if (!short && !onPasture) lines.push(renderRule(width, theme, "─", "borderMuted"));

  // Inline input bar when typing
  if (state.inputMode !== "none") {
    const promptLabels: Readonly<Record<string, string>> = {
      filter_herd: state.herdSubView === "pods" ? "筛选 Pod: " : "筛选负载: ",
      edit_url: width < 64 ? "Server URL: " : "Rancher Server URL (支持直接粘贴): ",
      edit_token: width < 64 ? "Token (隐藏): " : "Rancher Token (隐藏回显，支持粘贴): ",
    };
    const prompt = promptLabels[state.inputMode] ?? "> ";
    const displayVal =
      state.inputMode === "edit_token"
        ? "•".repeat(Math.min(32, state.inputBuffer.length))
        : sanitizeInline(state.inputBuffer);
    const available = Math.max(1, width - visibleWidth(prompt) - 3);
    const offset = visibleWidth(displayVal) - available;
    const tail = offset > 0 ? "…" + sliceByColumn(displayVal, offset + 1, available - 1, true) : displayVal;
    lines.push(fitLine(`  ${theme.bold(theme.fg("accent", prompt))}${tail}▌`, width));
    lines.push(renderRule(width, theme, "─", "borderMuted"));
  }

  // A notice replaces the footer rule so it never shifts the scene or list cursor.
  const chromeBottomRows = 2;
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
      const showLegendRow = bodyBudget >= 15 && width >= 68;
      const hasPagination = buildPaddockSlots(snap).length > computeSlotsPerPage(width);
      const showPageRow = !single && !showLegendRow && hasPagination && bodyBudget >= 13;
      const captionRows = bodyBudget < 10 || (single && bodyBudget < 12) ? 1 : 2;
      const hudRows = bodyBudget >= 9 ? 2 : 1;
      const baseNonCanvas = Number(showSummaryRow) + captionRows + Number(showLegendRow || showPageRow) + hudRows;
      const canvasRows = Math.min(18, bodyBudget - baseNonCanvas);

      if (showSummaryRow) {
        const barW = width >= 100 ? 10 : 6;
        const alertTotal = s.errorPods + s.warningPods;
        const alertBadge = alertTotal > 0 ? theme.bold(theme.fg("error", `⚠${alertTotal}`)) : theme.fg("dim", "⚠0");
        const donePart = s.succeededPods > 0 ? `  🌾${s.succeededPods}` : "";
        const termPart = s.terminatingPods > 0 ? `  ⏳${s.terminatingPods}` : "";
        const totalPart = width >= 108 ? `  ${theme.fg("dim", `共${s.totalPods}`)}` : "";
        const summaryLeft = `  牧区 ${s.readyNodes}/${s.totalNodes}  🐄${s.healthyPods}  ${alertBadge}  🥚${s.pendingPods}${donePart}${termPart}${totalPart}`;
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

      const captions = renderPaddockCaptions(
        scene.paddockMetas, state.selectedSlotIndex, captionRows === 1, width, theme,
      );
      if (single && captions.length && captionRows > 1) {
        const page = theme.fg("dim", `${scene.pageIndex + 1}/${scene.totalPages}`);
        captions[1] = alignRow(captions[1]!.trimEnd(), `牧区 ${page}`, width);
      }
      lines.push(...captions.slice(0, captionRows));
      if (showPageRow) {
        lines.push(
          fitLine(
            `  ${theme.fg("dim", `牧区分页 ${scene.pageIndex + 1}/${scene.totalPages} · ←/→ 翻页 · ! 瞬移告警 · ? 图鉴`)}`,
            width,
          ),
        );
      } else if (showLegendRow) {
        const pagePrefix = scene.totalPages > 1 ? `分页 ${scene.pageIndex + 1}/${scene.totalPages} (←→翻页) · ` : "";
        lines.push(
          fitLine(
            `  ${theme.fg("dim", pagePrefix)}${theme.fg("error", "红 ! 故障")} · ${theme.fg("warning", "黄 ! 提醒")} · 金线 选中 · ? 图鉴`,
            width,
          ),
        );
      }

      lines.push(...renderRanchHud(state, width, theme, hudRows).slice(0, hudRows));
    }
  } else if (state.tab === "herd") {
    lines.push(...renderHerdTab(state, width, bodyBudget, theme, rowMap, lines.length));
  } else if (state.tab === "events") {
    lines.push(...renderEventsTab(state, width, bodyBudget, theme, rowMap, lines.length));
  } else {
    lines.push(...renderConnectTab(state, width, bodyBudget, theme, rowMap, lines.length));
  }

  if (state.pendingConfirm) {
    const confirmText =
      state.pendingConfirm === "tls_insecure"
        ? "⚠ 确认跳过 TLS 证书校验（存在中间人风险）？按 y/Enter 确认，Esc 或其他键取消"
        : "⚠ 确认清除本地保存的 Rancher URL 与 Token？按 y/Enter 确认，Esc 或其他键取消";
    lines.push(fitLine(`  ${theme.bold(theme.fg("warning", confirmText))}`, width));
  } else if (state.notice) {
    const toneColor = state.notice.tone === "info" ? "muted" : state.notice.tone;
    lines.push(fitLine(`  ${theme.fg(toneColor, sanitizeInline(state.notice.text))}`, width));
  } else if (state.error) {
    lines.push(fitLine(`  ${theme.fg("error", `✖ ${sanitizeInline(state.error)}`)}`, width));
  } else {
    lines.push(renderRule(width, theme, "─", "borderMuted"));
  }
  lines.push(renderHintsBar(buildFooterHints(state), width, theme));

  opts.onHitMap?.({ tabHits, actionHits, rowMap, canvasOffsetY, paddockMetas, animalHits });
  return lines.map((line) => fitLine(line, width));
}
