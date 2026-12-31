/**
 * Async network & configuration controller for the `/rancher` TUI panel.
 *
 * Uses per-operation AbortControllers and monotonic sequence IDs (`loadSeq`,
 * `logsSeq`) so rapid cluster/container/`--previous` switches never race or
 * overwrite newer state with stale responses.
 */

import { normalizeRancherServerUrl, writeTeaRancherConfig } from "../config.js";
import { maskToken, sanitizeInline } from "../fs-atomic.js";
import type { RanchPoller } from "../ranch-poller.js";
import type { RanchService } from "../ranch-service.js";
import type { RanchPanelState } from "./panel-state.js";

export interface PanelActionDeps {
  readonly service: RanchService;
  readonly poller: RanchPoller;
  readonly agentDir: string;
  readonly env: NodeJS.ProcessEnv;
  readonly syncToolsActive: (activateForSession?: boolean) => void;
}

export class RanchPanelActions {
  private readonly deps: PanelActionDeps;
  private readonly state: RanchPanelState;
  private readonly isClosed: () => boolean;
  private readonly repaint: () => void;

  private loadSeq = 0;
  private logsSeq = 0;
  private loadAbort: AbortController | null = null;
  private logsAbort: AbortController | null = null;
  private probeAbort: AbortController | null = null;

  constructor(params: {
    readonly deps: PanelActionDeps;
    readonly state: RanchPanelState;
    readonly isClosed: () => boolean;
    readonly repaint: () => void;
  }) {
    this.deps = params.deps;
    this.state = params.state;
    this.isClosed = params.isClosed;
    this.repaint = params.repaint;
  }

  dispose(): void {
    this.loadSeq += 1;
    this.logsSeq += 1;
    this.loadAbort?.abort();
    this.logsAbort?.abort();
    this.probeAbort?.abort();
    this.loadAbort = null;
    this.logsAbort = null;
    this.probeAbort = null;
  }

  syncConfigView(): void {
    const cfg = this.deps.service.getResolvedConfig();
    this.state.mode = this.deps.service.getEffectiveMode();
    this.state.configured = cfg.configured;
    this.state.serverUrl = cfg.serverUrl ?? "";
    this.state.maskedToken = cfg.token
      ? maskToken(cfg.token)
      : cfg.accessKey
        ? `${sanitizeInline(cfg.accessKey)}:***`
        : "";
    this.state.tlsInsecure = cfg.tlsInsecure;
    this.state.tlsFromEnv = Boolean(cfg.tlsFromEnv);
    this.state.authSource = cfg.authSource;
    this.state.configPath = cfg.configPath;
  }

  cancelPodLogs(): void {
    this.logsSeq += 1;
    this.logsAbort?.abort();
    this.logsAbort = null;
    if (this.state.inspector?.kind === "pod") {
      this.state.inspector.logsLoading = false;
    }
  }

  async loadData(force: boolean): Promise<void> {
    if (this.isClosed()) return;
    this.loadSeq += 1;
    const seq = this.loadSeq;
    this.loadAbort?.abort();
    const ctrl = new AbortController();
    this.loadAbort = ctrl;

    this.state.loading = true;
    this.state.error = undefined;
    this.repaint();

    try {
      const { mode, clusters } = await this.deps.service.listClusters({
        force,
        signal: ctrl.signal,
      });
      if (this.isClosed() || seq !== this.loadSeq || ctrl.signal.aborted) return;
      this.state.mode = mode;
      this.state.clusters = clusters;

      const requestedId =
        this.state.selectedClusterId &&
        clusters.some((c) => c.id === this.state.selectedClusterId || c.name === this.state.selectedClusterId)
          ? this.state.selectedClusterId
          : undefined;

      const snap = await this.deps.service.getSnapshot(requestedId, {
        force,
        signal: ctrl.signal,
        preloadedClusters: clusters,
      });
      if (this.isClosed() || seq !== this.loadSeq || ctrl.signal.aborted) return;
      this.state.snapshot = snap;
      this.state.selectedClusterId = snap.cluster.id;
      this.state.clampAllSelections();
      this.deps.poller.pushSnapshot(snap, this.state.dockEnabled);
      if (force) {
        this.state.setNotice(`已刷新牧场 ${snap.cluster.name} (${snap.stats.totalPods} Pods)`, "success");
      }
    } catch (err) {
      if (this.isClosed() || seq !== this.loadSeq || ctrl.signal.aborted) return;
      this.state.notice = null;
      this.state.error = err instanceof Error ? err.message : String(err);
    } finally {
      if (!this.isClosed() && seq === this.loadSeq) {
        this.state.loading = false;
        this.repaint();
      }
    }
  }

  async loadPodLogs(): Promise<void> {
    const insp = this.state.inspector;
    const snap = this.state.snapshot;
    if (!insp || insp.kind !== "pod" || !snap || this.isClosed()) return;

    this.logsSeq += 1;
    const seq = this.logsSeq;
    this.logsAbort?.abort();
    const ctrl = new AbortController();
    this.logsAbort = ctrl;

    const container = insp.pod.containers[insp.containerIndex]?.name;
    insp.logs = null;
    insp.logsLoading = true;
    insp.logsError = undefined;
    this.repaint();

    try {
      const result = await this.deps.service.getPodLogs(
        {
          clusterId: snap.cluster.id,
          namespace: insp.pod.namespace,
          podName: insp.pod.name,
          container,
          previous: insp.previousLogs,
          tailLines: 120,
          timestamps: true,
        },
        ctrl.signal,
      );
      if (this.isClosed() || seq !== this.logsSeq || ctrl.signal.aborted || this.state.inspector !== insp) return;
      insp.logs = result;
      // Sentinel value resolved to live tail bottom during render.
      insp.logScroll = Number.MAX_SAFE_INTEGER;
    } catch (err) {
      if (this.isClosed() || seq !== this.logsSeq || ctrl.signal.aborted || this.state.inspector !== insp) return;
      insp.logsError = err instanceof Error ? err.message : String(err);
    } finally {
      if (!this.isClosed() && seq === this.logsSeq && this.state.inspector === insp) {
        insp.logsLoading = false;
        this.repaint();
      }
    }
  }

  async saveServerUrl(raw: string): Promise<void> {
    if (!raw) {
      this.state.setNotice("未修改 Server URL。", "info");
      this.repaint();
      return;
    }
    const norm = normalizeRancherServerUrl(raw);
    if (norm.error || !norm.url) {
      this.state.setNotice(norm.error ?? "Server URL 无效。", "error");
      this.repaint();
      return;
    }
    try {
      await writeTeaRancherConfig(this.deps.agentDir, { serverUrl: norm.url }, this.deps.env);
      this.deps.service.clearCache();
      this.syncConfigView();
      this.deps.syncToolsActive();
      this.state.setNotice(`已保存 Server URL: ${norm.url}`, "success");
      this.repaint();
    } catch (err) {
      this.state.setNotice(`保存失败: ${err instanceof Error ? err.message : String(err)}`, "error");
      this.repaint();
    }
  }

  async saveToken(raw: string): Promise<void> {
    if (!raw) {
      this.state.setNotice("未修改 Token。", "info");
      this.repaint();
      return;
    }
    try {
      await writeTeaRancherConfig(
        this.deps.agentDir,
        { token: raw, accessKey: null, secretKey: null, demoMode: false },
        this.deps.env,
      );
      this.deps.service.setSessionMode(null);
      this.syncConfigView();
      this.deps.syncToolsActive();
      this.state.setNotice(`已安全保存 Token (0600): ${maskToken(raw)}`, "success");
      this.repaint();
      if (this.state.configured) {
        void this.loadData(true);
      }
    } catch (err) {
      this.state.setNotice(`保存失败: ${err instanceof Error ? err.message : String(err)}`, "error");
      this.repaint();
    }
  }

  async toggleDemoMode(): Promise<void> {
    const nextMode = this.state.mode === "demo" ? "live" : "demo";
    if (nextMode === "live" && !this.state.configured) {
      this.state.setNotice("尚未配置 Rancher URL/Token，请先按 u 和 t 配置，再切回直连。", "warning");
      this.repaint();
      return;
    }
    this.deps.service.setSessionMode(nextMode === "demo" ? "demo" : null);
    this.state.mode = nextMode;
    this.state.selectedClusterId = "";
    this.state.selectedSlotIndex = 0;
    this.state.selectedPodIndex = 0;
    try {
      await writeTeaRancherConfig(this.deps.agentDir, { demoMode: nextMode === "demo" }, this.deps.env);
    } catch (err) {
      this.state.setNotice(`保存模式失败: ${err instanceof Error ? err.message : String(err)}`, "error");
      this.repaint();
      return;
    }
    this.deps.syncToolsActive();
    this.state.setNotice(nextMode === "demo" ? "已切换为 Demo 模拟牧场" : "已切换为 Live Rancher 直连", "success");
    void this.loadData(true);
  }

  async setTlsInsecure(nextTls: boolean): Promise<void> {
    try {
      await writeTeaRancherConfig(this.deps.agentDir, { tlsInsecure: nextTls }, this.deps.env);
      this.deps.service.clearCache();
      this.syncConfigView();
      this.state.setNotice(
        this.state.tlsInsecure
          ? "当前 TLS 状态: 跳过自签名证书校验 (tlsInsecure=true)"
          : "当前 TLS 状态: 已恢复严格校验服务器证书",
        this.state.tlsInsecure ? "warning" : "success",
      );
    } catch (err) {
      this.state.setNotice(`更新 TLS 配置失败: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
    this.repaint();
  }

  async toggleTlsInsecure(): Promise<void> {
    await this.setTlsInsecure(!this.state.tlsInsecure);
  }

  async clearCredentials(): Promise<void> {
    try {
      await writeTeaRancherConfig(
        this.deps.agentDir,
        { serverUrl: null, token: null, accessKey: null, secretKey: null, defaultClusterId: null },
        this.deps.env,
      );
    } catch (err) {
      this.state.setNotice(`清除凭证失败: ${err instanceof Error ? err.message : String(err)}`, "error");
      this.repaint();
      return;
    }
    this.deps.service.clearCache();
    this.deps.poller.stop();
    this.state.dockEnabled = false;
    this.deps.syncToolsActive(false);
    this.syncConfigView();
    this.state.selectedClusterId = "";
    this.state.snapshot = null;
    this.state.clusters = [];
    this.state.selectedSlotIndex = 0;
    this.state.selectedPodIndex = 0;
    this.state.connectCursor = 0;
    this.state.error = undefined;
    this.state.setNotice(
      this.state.configured
        ? "已清除本地配置；当前仍由环境变量生效。"
        : "已清除本地保存的 Rancher 连接配置与凭证。",
      this.state.configured ? "warning" : "info",
    );
    // Cache was already cleared above; use force=false so loadData does not overwrite this notice.
    void this.loadData(false);
  }

  async toggleDock(): Promise<void> {
    const nextDock = !this.state.dockEnabled;
    try {
      await writeTeaRancherConfig(this.deps.agentDir, { dockEnabled: nextDock }, this.deps.env);
      this.state.dockEnabled = nextDock;
      if (nextDock) {
        if (this.state.snapshot) this.deps.poller.pushSnapshot(this.state.snapshot, true);
        else this.deps.poller.start(this.state.selectedClusterId || undefined);
        this.state.setNotice("已开启底部迷你牧场状态条", "success");
      } else {
        this.deps.poller.stop();
        this.state.setNotice("已关闭底部迷你牧场状态条", "info");
      }
    } catch (err) {
      this.state.setNotice(`保存底部条开关失败: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
    this.repaint();
  }

  async probeLive(): Promise<void> {
    if (!this.state.configured) {
      this.state.setNotice("请先按 u 设置 Rancher URL 并按 t 设置 Token。", "warning");
      this.repaint();
      return;
    }
    this.probeAbort?.abort();
    const ctrl = new AbortController();
    this.probeAbort = ctrl;
    this.state.setNotice("正在探测 Rancher /v3/clusters 连通性…", "info");
    this.repaint();
    try {
      const res = await this.deps.service.probeLiveConnection(ctrl.signal);
      if (this.isClosed() || ctrl.signal.aborted) return;
      this.state.setNotice(`连接成功！发现 ${res.clustersCount} 个 Rancher 集群。`, "success");
      if (this.state.mode === "live") {
        void this.loadData(true);
      } else {
        this.repaint();
      }
    } catch (err) {
      if (this.isClosed() || ctrl.signal.aborted) return;
      this.state.setNotice(`连接失败: ${err instanceof Error ? err.message : String(err)}`, "error");
      this.repaint();
    }
  }
}
