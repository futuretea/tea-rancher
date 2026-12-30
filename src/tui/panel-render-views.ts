/**
 * Secondary tab, help guide, and inspector renderers for `/rancher`:
 * - Herd tab (Pods & Workloads sub-views)
 * - Events stream
 * - Connect / Clusters management
 * - Pod & Node Inspector sub-views
 * - Inline Ranch Legend & Shortcut Guide (`?`)
 */

import { visibleWidth } from "@earendil-works/pi-tui";
import { sanitizeInline } from "../fs-atomic.js";
import { formatCpuMillis, formatMemoryBytes } from "../k8s-quantities.js";
import type { PodHealthStatus, PodInfo, WorkloadSummary } from "../types.js";
import type { NodeInspectorState, PodInspectorState, RanchPanelState } from "./panel-state.js";
import {
  type NormalizedTheme,
  type TuiThemeColor,
  alignRow,
  computeWindow,
  fitLine,
  renderMiniBar,
  renderRule,
  wrapLine,
} from "./ui-kit.js";

export function healthColor(health: PodHealthStatus): TuiThemeColor {
  if (health === "error") return "error";
  if (health === "warning" || health === "pending") return "warning";
  if (health === "healthy") return "success";
  return "muted";
}

function workloadHealthColor(health: WorkloadSummary["health"]): TuiThemeColor {
  if (health === "down") return "error";
  if (health === "degraded" || health === "progressing") return "warning";
  return "success";
}

export function animalBadge(pod: PodInfo): string {
  if (pod.health === "pending") return "🥚";
  if (pod.health === "succeeded") return "🌾";
  if (pod.health === "error") return "🚨";
  if (pod.animalKind === "bull") return "🐃";
  if (pod.animalKind === "dog") return "🐕";
  if (pod.animalKind === "sheep") return "🐑";
  return "🐄";
}

export function renderHelpView(width: number, bodyRows: number, theme: NormalizedTheme): string[] {
  const title = `  ${theme.bold(theme.fg("accent", "🐄 像素牧场图鉴"))}`;
  if (width < 100) {
    return [
      title,
      "  🐄 Deploy/RS  🐃 StatefulSet  🐕 DS",
      "  🐑 Job/Pod  🌾 完成  🥚 等待  🚨 故障",
      "  草地：绿 轻松 · 黄 偏忙 · 灰 隔离",
      `  ${theme.bold("1-4")} 标签  [ ] 集群  ! 下个告警`,
      "  ←→ 牧区  ↑↓ 选 Pod  i 节点详情",
      "  Enter 详情  g 日志  a AI 诊断",
      "  牧群：/ 搜索  f 异常  w 切负载",
      "  详情：l 日志  c 容器  p 前次日志",
      "  v 昼夜  Space 暂停  r 刷新  Esc 返回",
    ].slice(0, bodyRows);
  }
  const entries = [
    title,
    `  · ${theme.bold("动物映射")}: 🐄 Deploy/RS · 🐃 StatefulSet · 🐕 DaemonSet · 🐑 Job/Pod · 🌾完成 · 🥚待调度 · 🚨故障`,
    `  · ${theme.bold("草地水位")}: 翠绿(<55%) · 浅黄(55–79%) · 焦黄微热(≥80%) · 灰石(NotReady/隔离) · 蓝栏(孵化栏)`,
    `  · ${theme.bold("牧场道具")}: 📡 CP 天线绿灯 · 💧 Worker 饮水槽 · 🏚 红谷仓(夜亮暖灯/告警红灯) · 风车随负载变速`,
    `  · ${theme.bold("天气昼夜")}: ☀晴朗(蝴蝶/萤火虫) · ⛅偏忙(微风) · ⛈告警(斜雨闪电) · 按 ${theme.bold(theme.fg("accent", "v"))} 切 ☀晴昼/🌇晚霞/🌙星夜`,
    `  ${theme.bold(theme.fg("accent", "⌨ 高效快捷键"))}`,
    `  · ${theme.bold("1-4")} 直达标签 · ${theme.bold("←/→")} 切牧区 · ${theme.bold("↑/↓")} 选牛羊 · ${theme.bold("!")} 一键瞬移到下一处告警`,
    `  · ${theme.bold("Enter")} 详情 · ${theme.bold("g")} 直达 Pod 日志 · ${theme.bold("i")} 节点详情 · ${theme.bold("a")} 一键交给 Tea Agent AI 诊断`,
    `  · ${theme.bold("[ / ]")} 切换集群 · ${theme.bold("Space")} 暂停/续动 · ${theme.bold("r")} 刷新 · ${theme.bold("Esc")} 返回或关闭`,
    `  · ${theme.bold("牧群")} / 搜索 · f 仅异常 · w 切负载    ${theme.bold("详情")} l 日志 · c 切容器 · p 前次日志`,
  ];
  return entries.slice(0, Math.max(4, bodyRows)).map((line) => fitLine(line, width));
}

export function renderHerdTab(
  state: RanchPanelState,
  width: number,
  bodyRows: number,
  theme: NormalizedTheme,
  rowMap: Map<number, number>,
  startLineY: number,
): string[] {
  const lines: string[] = [];
  const isWorkloads = state.herdSubView === "workloads";
  const podsTotal = state.snapshot?.allPods.length ?? 0;
  const wlTotal = state.snapshot?.workloads.length ?? 0;

  const subToggle = isWorkloads
    ? `${theme.fg("dim", `Pods(${podsTotal})`)} ${theme.bold(theme.fg("accent", `[Workloads(${wlTotal})]`))}`
    : `${theme.bold(theme.fg("accent", `[Pods(${podsTotal})]`))} ${theme.fg("dim", `Workloads(${wlTotal})`)}`;
  const preview = state.herdQuery !== state.herdFilter;
  const filters = [
    state.herdAlertsOnly ? theme.fg("warning", "仅异常") : "",
    state.herdNamespace ? `ns=${sanitizeInline(state.herdNamespace)}` : "",
    state.herdQuery && state.inputMode !== "filter_herd" ? `/${sanitizeInline(state.herdQuery)}` : "",
  ].filter(Boolean);
  const workloads = isWorkloads ? state.filteredWorkloads : [];
  const pods = isWorkloads ? [] : state.filteredPods;
  const total = isWorkloads ? workloads.length : pods.length;
  const count = width < 56 ? `${total} 项` : `w 切换 · ${total} 项`;
  lines.push(alignRow(`  ${subToggle}`, theme.fg("dim", count), width));
  lines.push(filters.length
    ? fitLine(`  ${filters.join(" · ")}`, width)
    : renderRule(width, theme, "─", "borderMuted"));

  const listCap = Math.max(3, bodyRows - 3);
  if (total === 0) {
    let hint = "r 刷新";
    if (state.inputMode === "filter_herd") hint = "Ctrl+U 清空 · Esc 取消";
    else if (state.herdQuery) hint = "按 / 修改或清空搜索";
    else if (state.herdNamespace) hint = "n 切换命名空间";
    else if (state.herdAlertsOnly) hint = "f 查看全部";
    lines.push(fitLine(`  ${theme.fg("muted", `暂无结果 · ${hint}`)}`, width));
    return lines;
  }

  if (isWorkloads) {
    const cursor = preview ? 0 : Math.max(0, Math.min(state.workloadCursor, workloads.length - 1));
    const win = computeWindow(workloads.length, cursor, listCap);
    for (let i = win.start; i < win.end; i += 1) {
      const w = workloads[i]!;
      const selected = i === cursor;
      const prefix = selected ? theme.bold(theme.fg("accent", "▸ ")) : "  ";
      const icon = w.kind === "StatefulSet" ? "🐃" : w.kind === "DaemonSet" ? "🐕" : "🐄";
      const ratio = theme.bold(theme.fg(workloadHealthColor(w.health), `${w.ready}/${w.desired} ${w.health.toUpperCase()}`));
      const left = `${prefix}${icon} ${theme.fg("dim", w.kind.slice(0, 3))} ${theme.fg("muted", `${w.namespace}/`)}${selected ? theme.bold(w.name) : w.name}`;
      const right = width >= 84 ? `${ratio}  ${theme.fg("dim", w.age)}` : ratio;
      rowMap.set(startLineY + lines.length, i);
      lines.push(alignRow(left, right, width));
    }
    if (workloads.length > listCap) {
      lines.push(fitLine(`  ${theme.fg("dim", `显示 ${win.start + 1}-${win.end} / 共 ${workloads.length} 个工作负载 · Enter 筛出对应 Pods`)}`, width));
    }
    return lines;
  }

  const cursor = preview ? 0 : Math.max(0, Math.min(state.herdCursor, pods.length - 1));
  const win = computeWindow(pods.length, cursor, listCap);

  for (let i = win.start; i < win.end; i += 1) {
    const pod = pods[i]!;
    const selected = i === cursor;
    const prefix = selected ? theme.bold(theme.fg("accent", "▸ ")) : "  ";
    const statusText = theme.fg(healthColor(pod.health), pod.statusReason);
    const restartsText = pod.restarts > 0 ? theme.fg("warning", ` ↻${pod.restarts}`) : "";
    const left = `${prefix}${animalBadge(pod)} ${theme.fg("muted", `${pod.namespace}/`)}${selected ? theme.bold(pod.name) : pod.name}`;
    const right =
      width >= 84
        ? `${statusText}${restartsText}  ${theme.fg("dim", pod.nodeName || "unscheduled")}  ${theme.fg("dim", pod.age)}`
        : `${statusText}${restartsText}`;
    rowMap.set(startLineY + lines.length, i);
    lines.push(alignRow(left, right, width));
  }

  if (pods.length > listCap) {
    lines.push(fitLine(`  ${theme.fg("dim", `显示 ${win.start + 1}-${win.end} / 共 ${pods.length} 个 Pod`)}`, width));
  }
  return lines;
}

export function renderEventsTab(
  state: RanchPanelState,
  width: number,
  bodyRows: number,
  theme: NormalizedTheme,
  rowMap: Map<number, number>,
  startLineY: number,
): string[] {
  const lines: string[] = [];
  const events = state.filteredEvents;
  const total = state.snapshot?.events.length ?? 0;
  const modeBadge = state.eventsWarningsOnly ? theme.fg("warning", "[仅 Warning]") : theme.fg("dim", "[全部事件]");
  lines.push(
    alignRow(
      `  ${theme.bold("告警与集群事件")}  ${modeBadge}`,
      theme.fg("dim", `${events.length}/${total} 条`),
      width,
    ),
  );
  lines.push(renderRule(width, theme, "─", "borderMuted"));

  const listCap = Math.max(3, bodyRows - 5);
  if (events.length === 0) {
    lines.push(fitLine(`  ${theme.fg("success", "当前牧场风平浪静，暂无匹配事件。")}`, width));
    return lines;
  }

  const cursor = Math.max(0, Math.min(state.eventsCursor, events.length - 1));
  const win = computeWindow(events.length, cursor, listCap);

  for (let i = win.start; i < win.end; i += 1) {
    const ev = events[i]!;
    const selected = i === cursor;
    const prefix = selected ? theme.bold(theme.fg("accent", "▸ ")) : "  ";
    const typeTag = ev.type === "Warning" ? theme.bold(theme.fg("warning", "WARN")) : theme.fg("dim", "NORM");
    const left = `${prefix}${typeTag} ${theme.bold(ev.reason)} ${theme.fg("muted", `${ev.involvedKind}/${ev.namespace}/${ev.involvedName}`)}`;
    const right = theme.fg("dim", `×${ev.count}`);
    rowMap.set(startLineY + lines.length, i);
    lines.push(alignRow(left, right, width));
  }

  const activeEv = events[cursor];
  if (activeEv) {
    lines.push(renderRule(width, theme, "─", "borderMuted"));
    const wrapped = wrapLine(`  ${theme.fg("text", sanitizeInline(activeEv.message))}`, width);
    lines.push(...wrapped.slice(0, 2));
  }
  return lines;
}

export function renderConnectTab(
  state: RanchPanelState,
  width: number,
  bodyRows: number,
  theme: NormalizedTheme,
  rowMap: Map<number, number>,
  startLineY: number,
): string[] {
  const lines: string[] = [];
  const modeLabel =
    state.mode === "live"
      ? theme.bold(theme.fg("success", "LIVE 直连 Rancher (严格只读 GET)"))
      : theme.bold(theme.fg("accent", "DEMO 内置模拟牧场"));

  lines.push(
    alignRow(
      `  当前数据源: ${modeLabel}`,
      theme.fg("dim", state.dockEnabled ? "底部牧场条: 开" : "底部牧场条: 关"),
      width,
    ),
  );
  lines.push(
    fitLine(
      `  Server: ${theme.fg("text", state.serverUrl || "(未配置)")}   Token: ${theme.fg("muted", state.maskedToken || "(未设置)")}   TLS: ${theme.fg(state.tlsInsecure ? "warning" : "success", state.tlsInsecure ? "跳过校验" : "严格校验")}`,
      width,
    ),
  );
  lines.push(renderRule(width, theme, "─", "borderMuted"));
  lines.push(
    alignRow(
      `  ${theme.bold("可用牧场 (Clusters)")}`,
      theme.fg("dim", `${state.clusters.length} 个 · Enter 切换`),
      width,
    ),
  );

  const listCap = bodyRows - lines.length;
  if (state.clusters.length === 0) {
    lines.push(
      fitLine(`  ${theme.fg("dim", "暂无集群列表。按 u 配置 Server URL、t 配置 Token（支持直接粘贴），或按 d 体验模拟牧场。")}`, width),
    );
    return lines;
  }

  const cursor = Math.max(0, Math.min(state.connectCursor, state.clusters.length - 1));
  const win = computeWindow(state.clusters.length, cursor, listCap);
  for (let i = win.start; i < win.end; i += 1) {
    const c = state.clusters[i]!;
    const selected = i === cursor;
    const active = c.id === state.selectedClusterId;
    const prefix = selected ? theme.bold(theme.fg("accent", "▸ ")) : "  ";
    const activeMark = active ? theme.fg("success", " ●") : "";
    const left = `${prefix}${selected ? theme.bold(c.name) : c.name}${activeMark} ${theme.fg("dim", `(${c.id})`)}`;
    const details = width < 60 ? `${c.nodeCount} 节点` : `${c.provider} · ${c.k8sVersion || c.state} · ${c.nodeCount}n`;
    const right = theme.fg("muted", details);
    rowMap.set(startLineY + lines.length, i);
    lines.push(alignRow(left, right, width));
  }
  return lines;
}

function renderPodLogs(
  inspector: PodInspectorState,
  width: number,
  rows: number,
  theme: NormalizedTheme,
): string[] {
  const container = inspector.pod.containers[inspector.containerIndex];
  const name = container ? (container.isInit ? "init:" : "") + container.name : "(default)";
  const mode = inspector.previousLogs ? theme.fg("warning", "前次日志") : "容器日志";
  const position = inspector.pod.containers.length > 1 ? ` #${inspector.containerIndex + 1}` : "";
  const title = `  ${mode}${position}: ${theme.bold(name)}`;
  if (inspector.logsLoading) return [title, theme.fg("muted", "  正在拉取只读容器日志…")];
  if (inspector.logsError) {
    const message = `  r 重试 · ${sanitizeInline(inspector.logsError)}`;
    return [title, ...wrapLine(message, width).slice(0, rows - 1).map((line) => theme.fg("error", line))];
  }

  const logs = inspector.logs;
  const wrapped = (logs?.lines ?? []).flatMap((raw) => {
    const clean = sanitizeInline(raw);
    const tone: TuiThemeColor = /\b(fatal|error|oom|panic|exception)\b/i.test(clean)
      ? "error" : /\bwarn/i.test(clean) ? "warning" : "text";
    return wrapLine(clean, width - 2).map((text, i) => ({ text, tone, continuation: i > 0 }));
  });
  const cap = Math.max(1, rows - 1);
  const atTail = inspector.logScroll >= inspector.logMaxScroll;
  inspector.logPageSize = cap;
  inspector.logMaxScroll = Math.max(0, wrapped.length - cap);
  const start = atTail ? inspector.logMaxScroll : Math.min(inspector.logScroll, inspector.logMaxScroll);
  inspector.logScroll = start;
  const end = Math.min(start + cap, wrapped.length);
  const progress = wrapped.length > cap ? `↑↓ ${start + 1}-${end}/${wrapped.length}` : `${logs?.lines.length ?? 0} 行`;
  const warning = logs?.truncated ? theme.fg("warning", "已截断") : "";
  const fullStatus = warning ? `${warning} ${progress}` : progress;
  const status = visibleWidth(title) + visibleWidth(fullStatus) + 2 <= width
    ? fullStatus : warning || (wrapped.length > cap ? "↑↓" : "");
  const lines = [alignRow(title, warning ? status : theme.fg("dim", status), width)];
  if (!wrapped.length) lines.push(theme.fg("dim", "  暂无日志输出 · r 刷新"));
  for (const { text, tone, continuation } of wrapped.slice(start, end)) {
    const prefix = continuation ? theme.fg("dim", "↳ ") : "  ";
    lines.push(prefix + theme.fg(tone, text));
  }
  return lines;
}

export function renderPodInspector(
  inspector: PodInspectorState,
  state: RanchPanelState,
  width: number,
  bodyRows: number,
  theme: NormalizedTheme,
): string[] {
  const lines: string[] = [];
  const pod = inspector.pod;

  lines.push(
    alignRow(
      `  ${animalBadge(pod)} ${theme.bold(pod.name)} ${theme.fg("muted", `(${pod.namespace})`)}`,
      `${theme.bold(theme.fg(healthColor(pod.health), pod.statusReason))} · ↻${pod.restarts}`,
      width,
    ),
  );
  if (inspector.view === "logs") {
    lines.push(renderRule(width, theme));
    return [...lines, ...renderPodLogs(inspector, width, bodyRows - lines.length, theme)];
  }
  lines.push(
    fitLine(
      `  Node: ${theme.fg("text", pod.nodeName || "unscheduled")}  Owner: ${theme.fg("muted", `${pod.ownerKind}/${pod.ownerName}`)}  IP: ${theme.fg("muted", pod.podIP || "-")}  Age: ${pod.age}`,
      width,
    ),
  );

  const cpuInfo = pod.cpuUsageMillis !== undefined
    ? `${formatCpuMillis(pod.cpuUsageMillis)} / req ${formatCpuMillis(pod.cpuRequestMillis)}`
    : `req ${formatCpuMillis(pod.cpuRequestMillis)}`;
  const memInfo = pod.memUsageBytes !== undefined
    ? `${formatMemoryBytes(pod.memUsageBytes)} / req ${formatMemoryBytes(pod.memRequestBytes)}`
    : `req ${formatMemoryBytes(pod.memRequestBytes)}`;
  lines.push(
    alignRow(
      `  CPU: ${theme.fg("accent", cpuInfo)}   MEM: ${theme.fg("accent", memInfo)}`,
      width >= 72 ? theme.fg("dim", "[详情视图 · l 看日志]") : "",
      width,
    ),
  );
  lines.push(renderRule(width, theme, "─", "borderMuted"));

  const contentRows = bodyRows - lines.length;
  const total = pod.containers.length;
  const selection = total > 1 ? theme.fg("accent", `c 切换 ${inspector.containerIndex + 1}/${total}`) : "";
  lines.push(alignRow(`  ${theme.bold("容器状态")} (${pod.readyContainers}/${pod.totalContainers} Ready)`, selection, width));
  const win = computeWindow(total, inspector.containerIndex, Math.floor(contentRows / 2));
  for (let i = win.start; i < win.end; i++) {
    const c = pod.containers[i]!;
    const marker = i === inspector.containerIndex ? theme.fg("accent", "▸ ") : "  ";
    const icon = c.ready ? theme.fg("success", "●") : theme.fg("error", "●");
    const initTag = c.isInit ? theme.fg("dim", "init:") : "";
    const previous = c.lastStateReason ? `prev:${c.lastStateReason}` : "";
    const reason = [c.reason, previous].filter(Boolean).join(" · ");
    const detail = width < 60 ? previous || c.reason || c.state : reason ? `${c.state} (${reason})` : c.state;
    lines.push(
      alignRow(
        `${marker}${icon} ${initTag}${theme.bold(c.name)} ${theme.fg("dim", c.image)}`,
        `${theme.fg(c.ready ? "success" : "warning", detail)} ↻${c.restartCount}`,
        width,
      ),
    );
  }

  const relatedEvents = (state.snapshot?.events ?? []).filter(
    (e) => e.namespace === pod.namespace && e.involvedName === pod.name,
  );
  lines.push(fitLine(`  ${theme.bold("关联事件")} (${relatedEvents.length})`, width));
  const remRows = bodyRows - lines.length;
  if (remRows <= 0) return lines;
  if (relatedEvents.length === 0) {
    lines.push(fitLine(`    ${theme.fg("dim", "近期无相关事件。")}`, width));
  } else {
    for (const ev of relatedEvents.slice(0, remRows)) {
      const badge = ev.type === "Warning" ? theme.fg("warning", "WARN") : theme.fg("dim", "NORM");
      lines.push(fitLine(`    ${badge} ${theme.bold(ev.reason)} ×${ev.count}: ${sanitizeInline(ev.message)}`, width));
    }
  }
  return lines;
}

export function renderNodeInspector(
  inspector: NodeInspectorState,
  width: number,
  bodyRows: number,
  theme: NormalizedTheme,
  rowMap: Map<number, number>,
  startLineY: number,
): string[] {
  const lines: string[] = [];
  const n = inspector.node;
  const cpuUsed = n.cpuUsageMillis ?? n.cpuRequestedMillis;
  const memUsed = n.memUsageBytes ?? n.memRequestedBytes;
  const cpuPct = n.cpuAllocatableMillis > 0 ? Math.round((cpuUsed / n.cpuAllocatableMillis) * 100) : 0;
  const memPct = n.memAllocatableBytes > 0 ? Math.round((memUsed / n.memAllocatableBytes) * 100) : 0;

  lines.push(
    alignRow(
      `  🏡 牧区节点 ${theme.bold(n.name)} ${theme.fg("muted", `[${n.roles.join(",")}]`)}`,
      theme.bold(theme.fg(n.ready ? "success" : "error", n.status)),
      width,
    ),
  );
  lines.push(
    fitLine(
      `  Kubelet: ${theme.fg("text", n.k8sVersion || "-")}  OS: ${theme.fg("muted", n.osImage || "-")}  Age: ${n.age}`,
      width,
    ),
  );
  lines.push(
    fitLine(
      `  CPU ${renderMiniBar(cpuPct, 10, theme)} ${cpuPct}% (${formatCpuMillis(cpuUsed)}/${formatCpuMillis(n.cpuAllocatableMillis)})   MEM ${renderMiniBar(memPct, 10, theme)} ${memPct}% (${formatMemoryBytes(memUsed)}/${formatMemoryBytes(n.memAllocatableBytes)})`,
      width,
    ),
  );
  if (n.taints.length > 0) {
    lines.push(fitLine(`  Taints: ${theme.fg("warning", n.taints.join(", "))}`, width));
  }
  lines.push(renderRule(width, theme, "─", "borderMuted"));
  lines.push(fitLine(`  ${theme.bold(`节点上的牧群 (${inspector.pods.length} Pods · Enter 查看 Pod 详情)`)}`, width));

  const listCap = bodyRows - lines.length;
  if (inspector.pods.length === 0) {
    lines.push(fitLine(`  ${theme.fg("dim", "该节点暂无运行中的 Pod。")}`, width));
    return lines;
  }

  const cursor = Math.max(0, Math.min(inspector.podCursor, inspector.pods.length - 1));
  const win = computeWindow(inspector.pods.length, cursor, listCap);
  for (let i = win.start; i < win.end; i += 1) {
    const pod = inspector.pods[i]!;
    const selected = i === cursor;
    const prefix = selected ? theme.bold(theme.fg("accent", "▸ ")) : "  ";
    rowMap.set(startLineY + lines.length, i);
    lines.push(
      alignRow(
        `${prefix}${animalBadge(pod)} ${theme.fg("muted", `${pod.namespace}/`)}${selected ? theme.bold(pod.name) : pod.name}`,
        `${theme.fg(healthColor(pod.health), pod.statusReason)}  ↻${pod.restarts}`,
        width,
      ),
    );
  }
  return lines;
}
