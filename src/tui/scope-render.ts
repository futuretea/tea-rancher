import { visibleWidth } from "@earendil-works/pi-tui";
import { formatCpuMillis, formatMemoryBytes } from "../k8s-quantities.js";
import type { ScopeReader } from "../scope-reader.js";
import { animalBadge, healthColor } from "./panel-render-views.js";
import { renderPodLogs } from "./pod-logs.js";
import type { Detail, Directory } from "./scope-panel.js";
import { alignRow, computeWindow, fitLine, type NormalizedTheme, wrapLine } from "./ui-kit.js";

function time(at?: number): string {
  return at === undefined ? "" : `${new Date(at).toISOString().slice(11, 19)}Z`;
}

function directory(reader: ScopeReader, page: Directory, width: number, available: number, theme: NormalizedTheme) {
  const { index, rows, selected } = page.selection();
  const count = page.rows.length;
  const status = page.loading ? `已读 ${count} · 加载中` : page.error ? `已读 ${count} · 未完成` : `共 ${count}`;
  const filter = page.editing ? `/${page.query}▏` : [page.alerts && "仅异常", page.query && `/${page.query}`].filter(Boolean).join(" ");
  const lines = [alignRow(theme.fg(page.error ? "warning" : "muted", status), time(page.readAt), width)];
  if (page.error) {
    const errText = page.error + (page.error.startsWith("413") ? " · 可直接指定 Pod" : "");
    lines.push(...wrapLine(errText, width).slice(0, 2).map((l) => theme.fg("error", l)));
  }
  if (page.error?.startsWith("403")) {
    const hint = page.ns
      ? `可用 /rancher scope ${reader.clean(page.ns)} <pod>`
      : "可用 /rancher scope <namespace>";
    lines.push(...wrapLine(hint, width).slice(0, 3));
  }
  if (filter) lines.push(alignRow(reader.clean(filter), `匹配 ${rows.length}`, width));
  if (page.anchor && !selected && !page.loading && !page.error) lines.push(theme.fg("warning", "原对象已不在列表 · ↑↓ 重新选择"));
  if (!rows.length && !page.error) {
    lines.push(page.loading ? "等待更多结果…" : filter ? "没有匹配项" : page.ns ? "此范围没有 Pod" : "目录为空");
  }
  page.pageSize = Math.max(1, available - lines.length);
  const { start, end } = computeWindow(rows.length, index, page.pageSize);
  for (const row of rows.slice(start, end)) {
    const focus = row === selected;
    const mark = focus ? theme.fg("accent", "▸ ") : "  ";
    const name = reader.clean(row.name);
    const label = mark + (focus ? theme.bold(theme.fg("accent", name)) : name);
    let info = "";
    if (page.ns && width >= 90) {
      const ready = row.ready ? `  ${row.ready}` : "";
      const age = row.age ? `  ${row.age}` : "";
      info = `${ready}  ↻ ${row.restarts}${age}  ${fitLine(reader.clean(row.nodeName), 22)}`;
    } else if (page.ns && width >= 74) {
      const ready = row.ready ? `  ${row.ready}` : "";
      info = `${ready}  ↻ ${row.restarts}  ${fitLine(reader.clean(row.nodeName), 20)}`;
    }
    const tone = row.health ? healthColor(row.health) : "muted";
    const state = theme.fg(tone, fitLine(reader.clean(row.statusReason), Math.floor(width / 2)));
    lines.push(alignRow(label, state + info, width));
  }
  return lines;
}

function overview(reader: ScopeReader, page: Detail, width: number, available: number, theme: NormalizedTheme) {
  if (!page.data || !page.inspector) return [reader.clean(page.name), page.error ? theme.fg("error", page.error) : "核对 Pod 身份中…"];
  const { pod, uid, readAt } = page.data;
  const { chain, events, inspector } = page;
  const c = pod.containers[inspector.containerIndex];
  const lines: string[] = [];
  const add = (s: string) => lines.push(...wrapLine(reader.clean(s), width));
  add(pod.name);
  lines.push(alignRow(`${animalBadge(pod)} ${theme.fg(healthColor(pod.health), reader.clean(pod.statusReason))}  ↻ ${pod.restarts}`, time(readAt), width));
  if (c) {
    const pos = pod.containers.length > 1 ? ` ${inspector.containerIndex + 1}/${pod.containers.length}` : "";
    const readyText = `${c.ready ? "就绪" : "未就绪"} · ${pod.readyContainers}/${pod.totalContainers} Ready`;
    add(`容器${pos}  ${c.isInit ? "init:" : ""}${c.name} · ${c.state} (${readyText})`);
    if (c.image) add(`镜像  ${c.image}`);
  } else {
    add("无可选容器，无法读取日志");
  }
  if (c?.state === "terminated" && c.reason) add(`终止原因  ${c.reason}`);
  if (c?.lastStateReason) add(`上次终止  ${c.lastStateReason}`);
  add(`位置  命名空间 ${pod.namespace} · 节点 ${pod.nodeName || "未调度"} · IP ${pod.podIP || "-"} · 存活 ${pod.age}`);
  if (chain?.verified.length) add(`已核实  ${chain.verified.join(" → ")}`);
  if (chain?.reference) add(`未核实引用  ${chain.reference}`);
  if (!chain || chain.note) add(`归属  ${chain?.note ?? "加载中"}`);
  const cpuLim = pod.cpuLimitMillis !== undefined ? ` / lim ${formatCpuMillis(pod.cpuLimitMillis)}` : "";
  const memLim = pod.memLimitBytes !== undefined ? ` / lim ${formatMemoryBytes(pod.memLimitBytes)}` : "";
  add(`资源  CPU req ${formatCpuMillis(pod.cpuRequestMillis)}${cpuLim} · MEM req ${formatMemoryBytes(pod.memRequestBytes)}${memLim}`);
  if (reader.mode === "live") add(`UID  ${uid}`);
  if (!events) add("事件  加载中");
  else {
    const status = events.error ? `未完成 · ${events.error}` : `共 ${events.total} · 警告 ${events.warnings}`;
    add(`${reader.mode === "demo" ? "模拟" : ""}事件  ${status}`);
    if (events.skipped) add(`${events.skipped} 条无法核实，未计入`);
    for (const e of events.recent) {
      add(`${e.type === "Warning" ? "!" : "·"} ${e.reason} ×${e.count}  ${e.lastTimestamp}`);
      if (e.message) add(e.message);
    }
  }
  page.pageSize = Math.max(1, available);
  page.maxScroll = Math.max(0, lines.length - page.pageSize);
  page.scroll = Math.min(page.scroll, page.maxScroll);
  return lines.slice(page.scroll, page.scroll + page.pageSize);
}

function evidenceState(page: Detail) {
  if (!page.chain || !page.events) return "证据加载中";
  if (page.events.error) return "事件未完成 · " + page.events.error;
  if (page.chain.reference || page.events.skipped) return "部分证据未核实";
  return "事件 " + page.events.total + " · 警告 " + page.events.warnings;
}

function shortcuts(page?: Directory, detail?: Detail, width = 80): string {
  const multi = (detail?.inspector?.pod.containers.length ?? 0) > 1;
  const sep = width < 48 ? "·" : " · ";
  if (detail?.inspector?.view === "logs") {
    return (width < 48
      ? ["↑↓滚", multi ? "c容器" : "", "p前/当前", "a交AI"]
      : ["↑↓ 滚动", multi ? "c 容器" : "", "p 前次/当前", "a 交给 AI"]
    ).filter(Boolean).join(sep);
  }
  if (detail) {
    if (!detail.data) return "";
    return (width < 48
      ? ["↑↓滚", multi ? "c容器" : "", "g日志", "p前次", "a交AI"]
      : ["↑↓ 滚动", multi ? "c 容器" : "", "g 日志", "p 前次", "a 交给 AI"]
    ).filter(Boolean).join(sep);
  }
  if (!page) return "";
  if (page.editing) return ["Enter 确认", "Esc 撤销", "Ctrl+U 清空"].join(sep);
  if (page.error && page.rows.length === 0) return "";
  if (page.ns) {
    return width < 48
      ? "↑↓选·/搜·f异常·Enter详情·g 日志"
      : "↑↓ 选 · / 搜索 · f 异常 · Enter 详情 · g 日志";
  }
  return ["↑↓ 选择", "/ 搜索", "Enter 查看 Pod"].join(sep);
}

function formatClusterLabel(reader: ScopeReader, modeWidth: number, titleWidth: number, width: number): string {
  const id = reader.clean(reader.cluster?.id ?? "…");
  const name = reader.cluster?.name ? reader.clean(reader.cluster.name) : "";
  if (!name || name === id) return id;
  const full = `${name} (${id})`;
  return modeWidth + 2 + visibleWidth(full) + 2 + titleWidth <= width ? full : id;
}

export function renderScope(reader: ScopeReader, page: Directory | undefined, detail: Detail | undefined,
                            failure: string | undefined, args: string[], width: number, height: number,
                            theme: NormalizedTheme, hasParent = false) {
  const ns = detail?.ns ?? page?.ns ?? args[0];
  const logs = detail?.inspector?.view === "logs";
  const title = logs ? "日志" : detail ? "Pod 详情" : page?.ns ? "Pods" : page ? "命名空间" : "连接";
  const isLive = reader.mode === "live";
  const modeRaw = isLive ? "LIVE·RO" : `DEMO 示例范围${reader.demoDefaulted ? " · 默认未匹配" : ""}`;
  const modeStyled = theme.bold(theme.fg(isLive ? "success" : "accent", modeRaw));
  const cluster = formatClusterLabel(reader, visibleWidth(modeRaw), visibleWidth(title), width);
  const lines = [alignRow(`${modeStyled}  ${theme.bold(cluster)}`, title, width)];
  if (ns) {
    const scope = reader.clean(logs ? ns + " / " + detail!.name : ns);
    const progress = detail?.data && !logs ? evidenceState(detail) : "";
    lines.push(alignRow(theme.fg("muted", scope), progress, width));
  }
  const available = Math.max(2, height - lines.length - 4);
  let content: string[];
  if (logs) {
    content = renderPodLogs(detail!.inspector!, width, available, theme, (value) => reader.clean(value));
  } else if (detail) content = overview(reader, detail, width, available, theme);
  else if (page) content = directory(reader, page, width, available, theme);
  else content = [failure ? theme.fg("error", failure) : "正在解析集群…"];
  lines.push(...content.slice(0, available));
  while (lines.length < available + (ns ? 2 : 1)) lines.push("");
  const more = logs ? time(detail?.logAt) : detail?.maxScroll ? `${detail.scroll + 1}/${detail.maxScroll + 1}` : "";
  lines.push(theme.fg("accent", shortcuts(page, detail, width)));
  const escLabel = logs ? "Esc 回详情" : hasParent ? "Esc 返回" : "Esc 关闭";
  const refreshLabel = page?.error && !detail ? "r 重试" : "r 刷新";
  const bottomLeft = page?.editing && !detail
    ? "Ctrl+C 退出"
    : width < 52
      ? `${escLabel} · ${refreshLabel}`
      : `${escLabel} · ${refreshLabel} · Ctrl+C 退出`;
  lines.push(alignRow(bottomLeft, more, width));
  return lines.slice(0, height).map((l) => fitLine(l, width));
}
