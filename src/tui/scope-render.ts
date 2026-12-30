import { formatCpuMillis, formatMemoryBytes } from "../k8s-quantities.js";
import type { ScopeReader } from "../scope-reader.js";
import { animalBadge, healthColor } from "./panel-render-views.js";
import { renderPodLogs } from "./pod-logs.js";
import type { Detail, Directory } from "./scope-panel.js";
import { alignRow, computeWindow, fitLine, type NormalizedTheme, wrapLine } from "./ui-kit.js";

function time(at?: number): string {
  return at === undefined ? "" : new Date(at).toTimeString().slice(0, 8);
}

function directory(reader: ScopeReader, page: Directory, width: number, available: number, theme: NormalizedTheme) {
  const { index, rows, selected } = page.selection();
  const count = page.rows.length;
  const status = page.loading ? `已读 ${count} · 加载中` : page.error ? `已读 ${count} · 未完成` : `共 ${count}`;
  const filter = page.editing ? `/${page.query}▏` : [page.alerts && "仅异常", page.query && `/${page.query}`].filter(Boolean).join(" ");
  const lines = [alignRow(theme.fg(page.error ? "warning" : "muted", status), time(page.readAt), width)];
  if (page.error) lines.push(theme.fg("error", page.error + (page.error.startsWith("413") ? " · 可直接指定 Pod" : "")));
  if (page.error?.startsWith("403")) {
    lines.push(page.ns ? "可用 /rancher scope <namespace> <pod>" : "可用 /rancher scope <namespace>");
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
    const info = width >= 74 && page.ns ? `  ↻ ${row.restarts}  ${fitLine(reader.clean(row.nodeName), 24)}` : "";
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
  add(c ? `容器 ${inspector.containerIndex + 1}/${pod.containers.length}  ${c.isInit ? "init:" : ""}${c.name} · ${c.state}` : "无可选容器，无法读取日志");
  if (c?.state === "terminated" && c.reason) add(`终止原因  ${c.reason}`);
  if (c?.lastStateReason) add(`上次终止  ${c.lastStateReason}`);
  add(`节点  ${pod.nodeName || "未调度"}`);
  if (chain?.verified.length) add(`已核实  ${chain.verified.join(" → ")}`);
  if (chain?.reference) add(`仅引用  ${chain.reference}`);
  if (!chain || chain.note) add(`归属  ${chain?.note ?? "加载中"}`);
  add(`申请量  ${formatCpuMillis(pod.cpuRequestMillis)} CPU · ${formatMemoryBytes(pod.memRequestBytes)}`);
  add(`命名空间  ${pod.namespace}`);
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
  if (page.chain.reference || page.events.skipped) return "部分未核实";
  return "事件 " + page.events.total + " · 警告 " + page.events.warnings;
}

function shortcuts(page?: Directory, detail?: Detail): string {
  if (detail?.inspector?.view === "logs") return "↑↓浏览 c 容器 p 前次/当前 a 交给 AI";
  if (detail) return detail.data ? "↑↓ 浏览  c 容器  g 日志  a 交给 AI" : "";
  if (!page) return "";
  if (page.editing) return "Enter 确认  Esc 撤销  Ctrl+U 清空";
  return page.ns ? "↑↓选 / 搜索 f 异常 Enter 详情 g 日志" : "↑↓ 选择  / 搜索  Enter 查看 Pod";
}

export function renderScope(reader: ScopeReader, page: Directory | undefined, detail: Detail | undefined,
                            failure: string | undefined, args: string[], width: number, height: number, theme: NormalizedTheme) {
  const ns = detail?.ns ?? page?.ns ?? args[0];
  const logs = detail?.inspector?.view === "logs";
  const title = logs ? "日志" : detail ? "Pod 详情" : page?.ns ? "Pods" : page ? "命名空间" : "连接";
  const mode = reader.mode === "demo" ? `DEMO 示例范围${reader.demoDefaulted ? " · 默认未匹配" : ""}` : "LIVE";
  const cluster = reader.clean(reader.cluster?.id ?? "…");
  const lines = [alignRow(theme.bold(theme.fg("accent", `${mode}  ${cluster}`)), title, width)];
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
  lines.push(theme.fg("accent", shortcuts(page, detail)));
  lines.push(alignRow(page?.editing && !detail ? "Ctrl+C 退出" : "Esc 返回  r 刷新  Ctrl+C 退出", more, width));
  return lines.slice(0, height).map((l) => fitLine(l, width));
}
