/**
 * `@futuretea/tea-rancher` — Strictly read-only Rancher multi-cluster pixel ranch
 * extension for `@futuretea/tea` and Pi.
 */

import {
  getAgentDir,
  type ExtensionAPI,
  type ExtensionCommandContext,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { type RanchCommandRuntime, buildRancherCompletions, dispatchRancherCommand } from "./commands.js";
import { ALL_RANCHER_TOOLS } from "./constants.js";
import { RanchPoller } from "./ranch-poller.js";
import { RanchService } from "./ranch-service.js";
import type { HttpGetImpl } from "./rancher-http.js";
import { createRancherToolDefinitions } from "./tools.js";
import { syncRanchDockWidget } from "./tui/dock-widget.js";
import { openRanchPanel, type OpenRanchPanelParams } from "./tui/panel-host.js";
import { openScopePanel } from "./tui/scope-panel.js";
import { resourceName } from "./scope-reader.js";
import type { PanelTab } from "./tui/panel-state.js";
import { isInteractiveTuiMode } from "./tui/ui-kit.js";

export * from "./commands.js";
export * from "./config.js";
export * from "./constants.js";
export * from "./demo/index.js";
export * from "./formatters.js";
export * from "./fs-atomic.js";
export * from "./k8s-quantities.js";
export * from "./mock-ranch.js";
export * from "./pixel/atmosphere.js";
export * from "./pixel/canvas.js";
export * from "./pixel/palette.js";
export * from "./pixel/ranch-scene.js";
export * from "./pixel/sprites.js";
export * from "./ranch-poller.js";
export * from "./ranch-service.js";
export * from "./rancher-client.js";
export * from "./rancher-http.js";
export * from "./rancher-normalizers.js";
export * from "./tool-schemas.js";
export * from "./tools.js";
export * from "./tui/dock-widget.js";
export * from "./tui/panel-actions.js";
export * from "./tui/panel-host.js";
export * from "./tui/panel-render-views.js";
export * from "./tui/panel-render.js";
export * from "./tui/panel-state.js";
export * from "./tui/tool-renderers.js";
export * from "./tui/ui-kit.js";
export * from "./types.js";

export interface ExtensionDeps {
  readonly agentDir?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly httpGet?: HttpGetImpl;
  readonly now?: () => number;
  readonly pollIntervalMs?: number;
}

const RANCHER_TOOL_SET = new Set<string>(ALL_RANCHER_TOOLS);

function syncActiveRancherTools(pi: ExtensionAPI, shouldBeActive: boolean): void {
  if (typeof pi.getActiveTools !== "function" || typeof pi.setActiveTools !== "function") return;
  const current = pi.getActiveTools();
  if (shouldBeActive) {
    const missing = ALL_RANCHER_TOOLS.filter((name) => !current.includes(name));
    if (missing.length > 0) pi.setActiveTools([...current, ...missing]);
    return;
  }
  const filtered = current.filter((name) => !RANCHER_TOOL_SET.has(name));
  if (filtered.length !== current.length) pi.setActiveTools(filtered);
}

/** Register `@futuretea/tea-rancher` on a Pi ExtensionAPI instance. */
export function registerTeaRancherExtension(pi: ExtensionAPI, deps: ExtensionDeps = {}): void {
  const env = deps.env ?? process.env;
  const agentDir = deps.agentDir ?? getAgentDir();
  const now = deps.now ?? Date.now;

  const service = new RanchService({
    agentDir,
    env,
    httpGet: deps.httpGet,
    now,
  });

  const poller = new RanchPoller({
    service,
    intervalMs: deps.pollIntervalMs,
    now,
  });

  let activeCtx: ExtensionContext | null = null;
  let sessionToolsActivated = false;
  let dockMounted = false;
  let panelOpen = false;
  let activePanelCloser: (() => void) | null = null;
  let sessionEpoch = 0;
  let unsubPoller: (() => void) | null = null;

  const syncToolsActive = (activateForSession?: boolean): void => {
    if (activateForSession !== undefined) {
      sessionToolsActivated = activateForSession;
    }
    const cfg = service.getResolvedConfig();
    const shouldBeActive = Boolean(cfg.configured || cfg.demoMode || sessionToolsActivated);
    syncActiveRancherTools(pi, shouldBeActive);
  };

  const getToolsActive = (): boolean => {
    if (typeof pi.getActiveTools === "function") {
      const current = pi.getActiveTools();
      return ALL_RANCHER_TOOLS.every((name) => current.includes(name));
    }
    const cfg = service.getResolvedConfig();
    return Boolean(cfg.configured || cfg.demoMode || sessionToolsActivated);
  };

  const syncDock = (force = false, targetCtx?: ExtensionContext | null): void => {
    const ctx = targetCtx ?? activeCtx;
    if (!ctx) return;
    const dockState = poller.getState();
    const shouldShowDock = dockState.active && !panelOpen;
    const canMountWidget = Boolean(
      isInteractiveTuiMode(ctx) && typeof (ctx.ui as { setWidget?: unknown }).setWidget === "function",
    );

    // Non-widget status badges must refresh on every snapshot update; widgets subscribe directly.
    if (!force && canMountWidget && shouldShowDock === dockMounted) return;
    dockMounted = shouldShowDock;

    syncRanchDockWidget({
      ctx,
      state: shouldShowDock ? dockState : { active: false, snapshot: null, updatedAt: dockState.updatedAt },
      subscribe: (listener) => poller.subscribe(listener),
      getState: () => poller.getState(),
      onOpenRanch: openFromDock,
    });
  };

  const ensurePollerSubscription = (): void => {
    if (unsubPoller) return;
    unsubPoller = poller.subscribe(() => syncDock(false));
  };

  const openPanelSingle = async (
    ctx: ExtensionContext,
    initialTab: PanelTab = "ranch",
    initialClusterId?: string,
    scope?: string[],
  ): Promise<boolean> => {
    if (panelOpen) return true;
    if (!isInteractiveTuiMode(ctx) || typeof ctx.ui.custom !== "function") {
      return false;
    }
    const openEpoch = sessionEpoch;
    panelOpen = true;
    syncDock(true, ctx);
    try {
      const params: OpenRanchPanelParams = {
        pi,
        ctx,
        service,
        poller,
        agentDir,
        env,
        syncToolsActive: (activateForSession?: boolean) => syncToolsActive(activateForSession),
        initialTab,
        initialClusterId,
        onRegisterCloser: (closer) => {
          if (sessionEpoch === openEpoch) activePanelCloser = closer;
        },
        isSessionValid: () => sessionEpoch === openEpoch,
      };
      return scope ? await openScopePanel(params, scope, deps.httpGet, now) : await openRanchPanel(params);
    } finally {
      if (sessionEpoch === openEpoch) {
        activePanelCloser = null;
        panelOpen = false;
        syncDock(true, activeCtx ?? ctx);
      }
    }
  };

  const openFromDock = (): void => {
    if (!activeCtx || panelOpen) return;
    syncToolsActive(true);
    void openPanelSingle(activeCtx, "ranch", poller.getState().clusterId);
  };

  ensurePollerSubscription();

  for (const tool of createRancherToolDefinitions(service)) {
    pi.registerTool(tool);
  }

  const runtime: RanchCommandRuntime = {
    pi,
    service,
    poller,
    agentDir,
    env,
    syncToolsActive,
    getToolsActive,
    openPanel: (ctx, tab, clusterId) => openPanelSingle(ctx, tab, clusterId),
  };

  pi.registerCommand("rancher", {
    description: "Rancher pixel ranch workbench (strictly read-only): pasture view, pods, events, logs & AI diagnosis",
    getArgumentCompletions: (prefix) => buildRancherCompletions(prefix),
    handler: async (args, ctx) => {
      activeCtx = ctx;
      const [sub, ...scope] = args.trim().split(/\s+/);
      if (sub?.toLowerCase() === "scope") {
        try {
          if (scope.length > 2) throw new Error("Unexpected arguments");
          scope.forEach((part, index) => resourceName(part, index === 0));
        } catch {
          ctx.ui?.notify?.("用法: /rancher scope [namespace [pod]]，请使用有效的资源名。", "warning");
          return;
        }
        if (!isInteractiveTuiMode(ctx) || typeof ctx.ui.custom !== "function") {
          ctx.ui?.notify?.("/rancher scope 仅支持交互式 TUI。", "warning");
          return;
        }
        syncToolsActive(true);
        await openPanelSingle(ctx, "ranch", undefined, scope);
        return;
      }
      await dispatchRancherCommand(args, ctx as ExtensionCommandContext, runtime);
    },
  });

  const handleSessionAttach = (_event: unknown, ctx: ExtensionContext): void => {
    sessionEpoch += 1;
    activePanelCloser?.();
    activePanelCloser = null;
    panelOpen = false;
    activeCtx = ctx;
    ensurePollerSubscription();
    const cfg = service.getResolvedConfig();
    syncToolsActive();
    if (cfg.dockEnabled && !poller.getState().active) {
      poller.start(cfg.defaultClusterId);
    }
    syncDock(true, ctx);
  };

  pi.on("session_start", handleSessionAttach);
  pi.on("session_tree", handleSessionAttach);

  pi.on("session_shutdown", (_event, ctx) => {
    sessionEpoch += 1;
    activePanelCloser?.();
    activePanelCloser = null;
    panelOpen = false;
    unsubPoller?.();
    unsubPoller = null;
    poller.shutdown();
    service.setSessionMode(null);
    const teardownCtx = ctx ?? activeCtx;
    if (teardownCtx) {
      dockMounted = false;
      syncRanchDockWidget({
        ctx: teardownCtx,
        state: { active: false, snapshot: null, updatedAt: 0 },
        subscribe: () => () => {},
        getState: () => ({ active: false, snapshot: null, updatedAt: 0 }),
        onOpenRanch: () => {},
      });
    }
    activeCtx = null;
    sessionToolsActivated = false;
  });
}

export default function teaRancherExtension(pi: ExtensionAPI): void {
  registerTeaRancherExtension(pi);
}
