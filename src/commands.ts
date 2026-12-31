/**
 * `/rancher` slash command dispatcher and Tab completion builder.
 */

import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { normalizeRancherServerUrl, writeTeaRancherConfig } from "./config.js";
import { formatClustersList, formatPastureOverview } from "./formatters.js";
import { maskToken, sanitizeInline } from "./fs-atomic.js";
import type { RanchPoller } from "./ranch-poller.js";
import type { RanchService } from "./ranch-service.js";
import type { PanelTab } from "./tui/panel-state.js";

export interface RanchCommandRuntime {
  readonly pi: ExtensionAPI;
  readonly service: RanchService;
  readonly poller: RanchPoller;
  readonly agentDir: string;
  readonly env: NodeJS.ProcessEnv;
  readonly syncToolsActive: (activateForSession?: boolean) => void;
  readonly getToolsActive?: () => boolean;
  readonly openPanel: (ctx: ExtensionCommandContext, initialTab: PanelTab, initialClusterId?: string) => Promise<boolean>;
}

const SUBCOMMANDS = [
  { value: "scope", description: "定向排障: /rancher scope [namespace [pod]]" },
  { value: "ranch", description: "打开像素牧场 TUI 面板（默认）" },
  { value: "herd", description: "直接打开牧群 (Pods) 列表标签" },
  { value: "events", description: "直接打开告警与事件标签" },
  { value: "connect", description: "直连配置: /rancher connect <url> [--insecure]" },
  { value: "disconnect", description: "清除已保存的 Rancher 连接与凭证" },
  { value: "demo", description: "切换内置模拟牧场: /rancher demo [on|off]" },
  { value: "clusters", description: "列出当前可用集群" },
  { value: "use", description: "切换默认集群: /rancher use <cluster>" },
  { value: "dock", description: "开关底部迷你牧场状态条: /rancher dock [on|off]" },
  { value: "status", description: "查看当前只读连接、模式与状态" },
  { value: "help", description: "显示 /rancher 使用帮助" },
] as const;

export function buildRancherCompletions(
  prefix: string,
): Array<{ value: string; label: string; description?: string }> | null {
  const trimmed = prefix.trimStart();
  if (trimmed.includes(" ")) return null;
  const lower = trimmed.toLowerCase();
  const matches = SUBCOMMANDS.filter((s) => s.value.startsWith(lower)).map((s) => ({
    value: s.value,
    label: s.value,
    description: s.description,
  }));
  return matches.length > 0 ? matches : null;
}

function notify(ctx: ExtensionCommandContext, message: string, tone: "info" | "warning" | "error" = "info"): void {
  if (typeof ctx.ui?.notify === "function") {
    ctx.ui.notify(message, tone);
  }
}

function renderHelpText(): string {
  return [
    "🐄 /rancher — Rancher 像素牧场（严格只读）",
    "  /rancher                           打开像素牧场 TUI 面板（默认未配集群时自动进入内置模拟牧场）",
    "  /rancher scope [namespace [pod]]    按命名空间或 Pod 定向排障（仅 TUI）",
    "  /rancher herd | events             直接进入「牧群」或「告警」视图",
    "  /rancher demo [on|off]             启用或退出内置 3 集群模拟牧场",
    "  /rancher connect <url> [--insecure]  交互输入 Token 并保存配置 (0600)，探测连通性",
    "  /rancher disconnect                清除已保存的 Rancher URL/Token",
    "  /rancher clusters                  查看当前可用集群列表",
    "  /rancher use <cluster-id|name>     设置默认巡检集群",
    "  /rancher dock [on|off]             开关输入框下方迷你牧场状态条",
    "  /rancher status                    查看当前连接状态（Token 脱敏）",
    "",
    "环境变量兼容: TEA_RANCHER_URL / RANCHER_SERVER_URL, TEA_RANCHER_TOKEN / TEA_RANCHER_TOKEN_FILE, TEA_RANCHER_TLS_INSECURE",
  ].join("\n");
}

async function openPanelOrSummarize(
  ctx: ExtensionCommandContext,
  runtime: RanchCommandRuntime,
  initialTab: PanelTab,
  initialClusterId?: string,
): Promise<void> {
  runtime.syncToolsActive(true);
  const opened = await runtime.openPanel(ctx, initialTab, initialClusterId);
  if (!opened) {
    try {
      const snap = await runtime.service.getSnapshot(initialClusterId);
      notify(ctx, formatPastureOverview(snap), "info");
    } catch (err) {
      notify(ctx, `Rancher 查询失败: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
  }
}

export async function dispatchRancherCommand(
  rawArgs: string,
  ctx: ExtensionCommandContext,
  runtime: RanchCommandRuntime,
): Promise<void> {
  const tokens = rawArgs.trim() ? rawArgs.trim().split(/\s+/) : [];
  const sub = (tokens[0] ?? "").toLowerCase();
  const rest = tokens.slice(1);

  if (!sub || sub === "ranch" || sub === "open") {
    await openPanelOrSummarize(ctx, runtime, "ranch", rest[0]);
    return;
  }

  if (sub === "herd" || sub === "pods" || sub === "workloads") {
    await openPanelOrSummarize(ctx, runtime, "herd", rest[0]);
    return;
  }

  if (sub === "events" || sub === "alerts") {
    await openPanelOrSummarize(ctx, runtime, "events", rest[0]);
    return;
  }

  if (sub === "settings") {
    await openPanelOrSummarize(ctx, runtime, "connect");
    return;
  }

  if (sub === "help" || sub === "-h" || sub === "--help") {
    notify(ctx, renderHelpText(), "info");
    return;
  }

  if (sub === "status") {
    const cfg = runtime.service.getResolvedConfig();
    const mode = runtime.service.getEffectiveMode();
    const modeText =
      mode === "live"
        ? "LIVE（直连）"
        : cfg.demoMode || cfg.configured
          ? "DEMO（强制模拟）"
          : "DEMO（未配置自动回退）";
    const dock = runtime.poller.getState().active ? "on" : "off";
    const cred = cfg.token
      ? maskToken(cfg.token)
      : cfg.accessKey
        ? `${sanitizeInline(cfg.accessKey)}:***`
        : "(none)";
    const tlsText = `${cfg.tlsInsecure ? "跳过" : "严格"}${cfg.tlsFromEnv ? "（环境变量）" : ""}`;
    const toolsActive = runtime.getToolsActive
      ? runtime.getToolsActive()
      : Boolean(cfg.configured || cfg.demoMode);
    const toolsText = toolsActive
      ? "已激活 (rancher_overview / rancher_inspect / rancher_logs)"
      : "静默（运行 /rancher、/rancher demo on 或 /rancher connect 后激活）";
    notify(
      ctx,
      [
        `🐄 Tea Rancher 状态（严格只读 GET）`,
        `模式: ${modeText}  |  认证来源: ${cfg.authSource}  |  底部牧场条: ${dock}`,
        `Server: ${cfg.serverUrl ?? "(未配置)"}  |  凭证: ${cred}  |  TLS校验: ${tlsText}`,
        `AI 只读工具: ${toolsText}`,
        `默认集群: ${sanitizeInline(cfg.defaultClusterId ?? "(自动)")}  |  配置文件: ${cfg.configPath}`,
        ...(cfg.warning ? [`警告: ${sanitizeInline(cfg.warning)}`] : []),
      ].join("\n"),
      "info",
    );
    return;
  }

  if (sub === "demo") {
    const arg = (rest[0] ?? "").toLowerCase();
    if (arg === "off") {
      runtime.service.setSessionMode(null);
      await writeTeaRancherConfig(runtime.agentDir, { demoMode: false }, runtime.env);
      runtime.syncToolsActive(false);
      const cfg = runtime.service.getResolvedConfig();
      if (runtime.poller.getState().active) {
        if (cfg.configured) runtime.poller.start(cfg.defaultClusterId);
        else runtime.poller.stop();
      }
      notify(
        ctx,
        cfg.configured
          ? "已关闭强制 Demo 模拟牧场模式，已恢复 Live Rancher 直连。"
          : "已关闭强制 Demo 模式；由于尚未配置 Live Rancher，运行 /rancher 仍将自动回退到内置 Demo 模拟牧场（可运行 /rancher connect <url> 接入真实集群）。",
        "info",
      );
      return;
    }
    runtime.service.setSessionMode("demo");
    await writeTeaRancherConfig(runtime.agentDir, { demoMode: true }, runtime.env);
    runtime.syncToolsActive(true);
    if (runtime.poller.getState().active) {
      runtime.poller.start("demo-prod");
    }
    if (arg === "on") {
      notify(ctx, "已启用内置 Demo 模拟牧场（3 个集群：prod-meadow / sunny-pasture / edge-outpost）。输入 /rancher 开始巡场。", "info");
      return;
    }
    await openPanelOrSummarize(ctx, runtime, "ranch");
    return;
  }

  if (sub === "connect") {
    const insecure = rest.includes("--insecure");
    const positional = rest.filter((t) => t !== "--insecure");
    const rawUrl = positional[0];
    const rawToken = positional[1];

    if (!rawUrl) {
      await openPanelOrSummarize(ctx, runtime, "connect");
      return;
    }

    const norm = normalizeRancherServerUrl(rawUrl);
    if (norm.error || !norm.url) {
      notify(ctx, norm.error ?? "Rancher URL 无效。", "error");
      return;
    }

    let token = rawToken;
    if (!token && ctx.hasUI && typeof ctx.ui?.input === "function") {
      const entered = await ctx.ui.input(
        "输入 Rancher Bearer Token (例如 token-xxxxx:yyyyy)",
        "留空则取消",
      );
      token = entered?.trim() || undefined;
    }
    if (!token) {
      notify(
        ctx,
        "未提供 Token，原有配置未修改。推荐用法: /rancher connect https://rancher.example.com [--insecure]（随后交互输入 Token），或设置环境变量 TEA_RANCHER_TOKEN_FILE / TEA_RANCHER_TOKEN。",
        "warning",
      );
      return;
    }

    await writeTeaRancherConfig(
      runtime.agentDir,
      {
        serverUrl: norm.url,
        token,
        accessKey: null,
        secretKey: null,
        tlsInsecure: insecure,
        demoMode: false,
      },
      runtime.env,
    );
    runtime.service.setSessionMode(null);
    runtime.syncToolsActive(true);

    try {
      const probe = await runtime.service.probeLiveConnection();
      if (runtime.poller.getState().active) {
        runtime.poller.start(runtime.service.getResolvedConfig().defaultClusterId);
      }
      notify(
        ctx,
        `✅ 已连接 Rancher (${norm.url})，发现 ${probe.clustersCount} 个集群（严格只读，凭证已以 0600 保存）。输入 /rancher 开始巡场。`,
        "info",
      );
    } catch (err) {
      notify(
        ctx,
        `已保存配置 (${norm.url})，但连通探测失败: ${err instanceof Error ? err.message : String(err)}`,
        "warning",
      );
    }
    return;
  }

  if (sub === "disconnect" || sub === "logout") {
    await writeTeaRancherConfig(
      runtime.agentDir,
      { serverUrl: null, token: null, accessKey: null, secretKey: null, defaultClusterId: null },
      runtime.env,
    );
    runtime.service.clearCache();
    runtime.poller.stop();
    runtime.syncToolsActive(false);
    notify(ctx, "已清除本地保存的 Rancher 连接配置与凭证。", "info");
    return;
  }

  if (sub === "clusters") {
    try {
      const { mode, clusters } = await runtime.service.listClusters({ force: true });
      const defaultClusterId = runtime.service.getResolvedConfig().defaultClusterId ?? clusters[0]?.id;
      notify(ctx, formatClustersList(mode, clusters, { defaultClusterId }), "info");
    } catch (err) {
      notify(ctx, `获取集群失败: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
    return;
  }

  if (sub === "use") {
    const target = rest[0]?.trim();
    if (!target) {
      notify(ctx, "用法: /rancher use <cluster-id-or-name>", "warning");
      return;
    }
    try {
      const { clusters } = await runtime.service.listClusters({ force: true });
      const found = clusters.find((c) => c.id === target || c.name === target);
      if (!found) {
        notify(
          ctx,
          `未找到集群 "${sanitizeInline(target)}"。可用集群: ${clusters.map((c) => `${c.name} (${c.id})`).join(", ")}`,
          "error",
        );
        return;
      }
      await writeTeaRancherConfig(runtime.agentDir, { defaultClusterId: found.id }, runtime.env);
      runtime.service.clearCache();
      if (runtime.poller.getState().active) {
        runtime.poller.start(found.id);
      }
      notify(ctx, `已切换默认牧场集群为 ${found.name} (${found.id})。`, "info");
    } catch (err) {
      notify(ctx, `切换集群失败: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
    return;
  }

  if (sub === "dock" || sub === "watch") {
    const toggle = (rest[0] ?? "").toLowerCase();
    const currentlyActive = runtime.poller.getState().active;
    const enable = toggle === "on" ? true : toggle === "off" ? false : !currentlyActive;
    await writeTeaRancherConfig(runtime.agentDir, { dockEnabled: enable }, runtime.env);
    if (enable) {
      runtime.poller.start();
      notify(ctx, "已开启底部迷你牧场状态条（点击状态条可直接打开 /rancher）。", "info");
    } else {
      runtime.poller.stop();
      notify(ctx, "已关闭底部迷你牧场状态条。", "info");
    }
    return;
  }

  notify(ctx, `未知子命令 "${sanitizeInline(sub)}"。\n${renderHelpText()}`, "warning");
}
