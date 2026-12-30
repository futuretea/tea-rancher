/**
 * Compact Tea-native `renderCall` / `renderResult` components for all 3
 * strictly read-only `rancher_*` tools.
 */

import type { AgentToolResult } from "@earendil-works/pi-coding-agent";
import { sanitizeInline, sanitizeMultiline } from "../fs-atomic.js";
import { type TuiThemeLike, fitLine, normalizeTheme, wrapLine } from "./ui-kit.js";

function makeLinesComponent(build: (width: number) => string[]) {
  return {
    render: (width: number) => build(width),
    invalidate: () => {},
  };
}

function firstText(result: AgentToolResult<any>): string {
  const block = result.content?.find((c) => c.type === "text") as { text?: string } | undefined;
  return block?.text ?? "";
}

export function renderOverviewCall(args: Record<string, unknown>, rawTheme?: TuiThemeLike) {
  const theme = normalizeTheme(rawTheme);
  const action = String(args.action ?? "pasture");
  const cluster = args.cluster ? ` · ${sanitizeInline(String(args.cluster))}` : "";
  const labels: Readonly<Record<string, string>> = {
    clusters: "查询集群列表",
    projects: `查询项目列表${cluster}`,
    pasture: `巡检牧场概览${cluster}`,
    capacity: `查看节点容量水位${cluster}`,
    workloads: `检查工作负载健康${cluster}`,
  };
  const detail = labels[action] ?? `${sanitizeInline(action)}${cluster}`;
  return makeLinesComponent((width) => [
    fitLine(`${theme.bold(theme.fg("success", "🐄 Rancher"))} ${theme.fg("text", detail)}`, width),
  ]);
}

export function renderInspectCall(args: Record<string, unknown>, rawTheme?: TuiThemeLike) {
  const theme = normalizeTheme(rawTheme);
  const kind = sanitizeInline(String(args.kind ?? "pods"));
  const cluster = args.cluster ? `${sanitizeInline(String(args.cluster))} · ` : "";
  const ns = args.namespace ? `${sanitizeInline(String(args.namespace))}/` : "";
  const name = args.name ? sanitizeInline(String(args.name)) : args.alerts_only ? "仅异常" : "列表";
  return makeLinesComponent((width) => [
    fitLine(`${theme.bold(theme.fg("success", "🐄 Rancher 巡查"))} ${theme.fg("muted", cluster)}${theme.fg("text", `${kind} ${ns}${name}`)}`, width),
  ]);
}

export function renderLogsCall(args: Record<string, unknown>, rawTheme?: TuiThemeLike) {
  const theme = normalizeTheme(rawTheme);
  const ns = sanitizeInline(String(args.namespace ?? "default"));
  const pod = sanitizeInline(String(args.pod ?? ""));
  const prev = args.previous ? " --previous" : "";
  const grep = args.grep ? ` grep="${sanitizeInline(String(args.grep))}"` : "";
  return makeLinesComponent((width) => [
    fitLine(`${theme.bold(theme.fg("accent", "🐄 Rancher 日志"))} ${theme.fg("text", `${ns}/${pod}${prev}${grep}`)}`, width),
  ]);
}

export function renderRancherToolResult(
  result: AgentToolResult<any>,
  expanded: boolean,
  rawTheme?: TuiThemeLike,
) {
  const theme = normalizeTheme(rawTheme);
  const details = (result.details ?? {}) as Record<string, unknown>;
  const isError = Boolean((result as { isError?: boolean }).isError || details.isError);
  const rawText = firstText(result);

  if (expanded) {
    const safeText = sanitizeMultiline(rawText);
    return makeLinesComponent((width) => {
      const out: string[] = [];
      for (const line of safeText.split("\n")) {
        for (const wrapped of wrapLine(line, width)) {
          out.push(isError ? theme.fg("error", wrapped) : theme.fg("text", wrapped));
        }
      }
      return out.length > 0 ? out : [fitLine(theme.fg("dim", "(empty)"), width)];
    });
  }

  const firstLine = sanitizeInline(rawText.split("\n").find((l) => l.trim()) ?? "(empty)");
  const summary = typeof details.summary === "string" ? sanitizeInline(details.summary) : firstLine;
  return makeLinesComponent((width) => [
    fitLine(
      isError
        ? `${theme.fg("error", "✖")} ${theme.fg("error", summary)}`
        : `${theme.fg("success", "✓")} ${theme.fg("muted", summary)} ${theme.fg("dim", "(Ctrl+O 展开)")}`,
      width,
    ),
  ]);
}
