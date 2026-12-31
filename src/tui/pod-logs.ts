import { visibleWidth } from "@earendil-works/pi-tui";
import { sanitizeInline } from "../fs-atomic.js";
import type { PodInspectorState } from "./panel-state.js";
import { alignRow, type NormalizedTheme, type TuiThemeColor, wrapLine } from "./ui-kit.js";

export function renderPodLogs(
  inspector: PodInspectorState,
  width: number,
  rows: number,
  theme: NormalizedTheme,
  cleanName: (value: string) => string = (value) => value,
): string[] {
  const container = inspector.pod.containers[inspector.containerIndex];
  const name = container ? (container.isInit ? "init:" : "") + cleanName(container.name) : "(default)";
  const mode = inspector.previousLogs ? theme.fg("warning", "前次日志") : theme.fg("accent", "当前日志");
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
  const range = `${start + 1}-${end}/${wrapped.length}`;
  const wideProgress = wrapped.length > cap ? `↑↓/PgUpDn ${range}` : `${logs?.lines.length ?? 0} 行`;
  const compactProgress = wrapped.length > cap ? `↑↓ ${range}` : `${logs?.lines.length ?? 0} 行`;
  const warning = logs?.truncated ? theme.fg("warning", "已截断") : "";
  const fullWide = warning ? `${warning} ${wideProgress}` : wideProgress;
  const fullCompact = warning ? `${warning} ${compactProgress}` : compactProgress;
  const titleW = visibleWidth(title);
  const status =
    titleW + visibleWidth(fullWide) + 2 <= width
      ? fullWide
      : titleW + visibleWidth(fullCompact) + 2 <= width
        ? fullCompact
        : warning || (wrapped.length > cap ? "↑↓" : "");
  const lines = [alignRow(title, warning ? status : theme.fg("dim", status), width)];
  if (!wrapped.length) lines.push(theme.fg("dim", "  暂无日志输出 · r 刷新"));
  for (const { text, tone, continuation } of wrapped.slice(start, end)) {
    const prefix = continuation ? theme.fg("dim", "↳ ") : "  ";
    lines.push(prefix + theme.fg(tone, text));
  }
  return lines;
}
