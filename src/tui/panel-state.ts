/**
 * State model for the `/rancher` Pixel Ranch interactive TUI panel.
 */

import { homedir } from "node:os";
import type { AuthSource } from "../config.js";
import { NOTICE_TTL_MS } from "../constants.js";
import { redactSecretText, sanitizeInline } from "../fs-atomic.js";
import type { SceneMood } from "../pixel/palette.js";
import { type PaddockSlot, buildPaddockSlots } from "../pixel/ranch-scene.js";
import type {
  DataSourceMode,
  K8sEventInfo,
  NodeInfo,
  PodInfo,
  PodLogsResult,
  RancherClusterSummary,
  RanchSnapshot,
  WorkloadSummary,
} from "../types.js";

export type PanelTab = "ranch" | "herd" | "events" | "connect";

export type HerdSubView = "pods" | "workloads";

export type PanelInputMode = "none" | "filter_herd" | "edit_url" | "edit_token";

export type PendingConfirmAction = "tls_insecure" | "disconnect" | null;

export interface PodInspectorState {
  readonly kind: "pod";
  pod: PodInfo;
  containerIndex: number;
  view: "overview" | "logs";
  previousLogs: boolean;
  logsLoading: boolean;
  logsError?: string;
  logs: PodLogsResult | null;
  logScroll: number;
  logMaxScroll: number;
  logPageSize: number;
}

export interface NodeInspectorState {
  readonly kind: "node";
  node: NodeInfo;
  pods: readonly PodInfo[];
  podCursor: number;
}

export type InspectorState = PodInspectorState | NodeInspectorState;

export interface NoticeMessage {
  readonly text: string;
  readonly tone: "info" | "success" | "warning" | "error";
  readonly expiresAt?: number;
}

const TAB_ORDER: readonly PanelTab[] = ["ranch", "herd", "events", "connect"];
const MOOD_ORDER: readonly SceneMood[] = ["day", "sunset", "night"];

export class RanchPanelState {
  tab: PanelTab;
  mode: DataSourceMode;
  configured: boolean;
  serverUrl: string;
  maskedToken: string;
  tlsInsecure: boolean;
  tlsFromEnv: boolean;
  authSource: AuthSource;
  configPath: string;
  dockEnabled: boolean;
  pendingConfirm: PendingConfirmAction = null;

  clusters: RancherClusterSummary[] = [];
  selectedClusterId: string;
  snapshot: RanchSnapshot | null = null;
  loading = false;
  error?: string;
  notice: NoticeMessage | null = null;

  // Pixel Ranch cursor, lighting mood & animation
  selectedSlotIndex = 0;
  selectedPodIndex = 0;
  sceneMood: SceneMood = "day";
  animTick = 0;
  animPaused = false;
  showHelp = false;

  // Herd (Pods / Workloads) tab
  herdSubView: HerdSubView = "pods";
  herdCursor = 0;
  workloadCursor = 0;
  herdFilter = "";
  herdAlertsOnly = false;
  herdNamespace = "";

  // Events tab
  eventsCursor = 0;
  eventsWarningsOnly = false;

  // Connect tab
  connectCursor = 0;

  // Inspector sub-view
  inspector: InspectorState | null = null;

  // Inline text input
  inputMode: PanelInputMode = "none";
  inputBuffer = "";

  // Pending AI diagnose prompt (returned when closing panel)
  diagnosePrompt: string | null = null;

  constructor(init: {
    readonly tab?: PanelTab;
    readonly mode: DataSourceMode;
    readonly configured: boolean;
    readonly serverUrl?: string;
    readonly maskedToken?: string;
    readonly tlsInsecure: boolean;
    readonly tlsFromEnv?: boolean;
    readonly authSource?: AuthSource;
    readonly configPath?: string;
    readonly dockEnabled: boolean;
    readonly selectedClusterId?: string;
  }) {
    this.tab = init.tab ?? "ranch";
    this.mode = init.mode;
    this.configured = init.configured;
    this.serverUrl = init.serverUrl ?? "";
    this.maskedToken = init.maskedToken ?? "";
    this.tlsInsecure = init.tlsInsecure;
    this.tlsFromEnv = init.tlsFromEnv ?? false;
    this.authSource = init.authSource ?? "none";
    this.configPath = init.configPath ?? "";
    this.dockEnabled = init.dockEnabled;
    this.selectedClusterId = init.selectedClusterId ?? "";
  }

  get shortConfigPath(): string {
    if (!this.configPath) return "(未设置)";
    const home = homedir();
    return home && this.configPath.startsWith(`${home}/`) ? `~${this.configPath.slice(home.length)}` : this.configPath;
  }

  cancelConfirm(): boolean {
    if (!this.pendingConfirm) return false;
    this.pendingConfirm = null;
    return true;
  }

  setNotice(text: string, tone: NoticeMessage["tone"] = "info", ttlMs = NOTICE_TTL_MS): void {
    this.notice = {
      text,
      tone,
      ...(ttlMs > 0 ? { expiresAt: Date.now() + ttlMs } : {}),
    };
  }

  expireNoticeIfNeeded(nowMs = Date.now()): boolean {
    if (this.notice?.expiresAt && nowMs >= this.notice.expiresAt) {
      this.notice = null;
      return true;
    }
    return false;
  }

  cycleSceneMood(): SceneMood {
    const idx = MOOD_ORDER.indexOf(this.sceneMood);
    const next = MOOD_ORDER[(idx + 1) % MOOD_ORDER.length]!;
    this.sceneMood = next;
    return next;
  }

  cycleTab(delta: 1 | -1): void {
    const idx = TAB_ORDER.indexOf(this.tab);
    const next = (idx + delta + TAB_ORDER.length) % TAB_ORDER.length;
    this.tab = TAB_ORDER[next]!;
    this.inspector = null;
    this.showHelp = false;
    this.pendingConfirm = null;
  }

  switchTab(next: PanelTab): void {
    this.tab = next;
    this.inspector = null;
    this.showHelp = false;
    this.pendingConfirm = null;
  }

  stepCluster(delta: -1 | 1): RancherClusterSummary | null {
    if (this.clusters.length <= 1) return null;
    const idx = Math.max(
      0,
      this.clusters.findIndex((c) => c.id === this.selectedClusterId),
    );
    const next = this.clusters[(idx + delta + this.clusters.length) % this.clusters.length]!;
    this.selectedClusterId = next.id;
    this.selectedSlotIndex = 0;
    this.selectedPodIndex = 0;
    this.inspector = null;
    this.pendingConfirm = null;
    return next;
  }

  get paddockSlots(): PaddockSlot[] {
    return this.snapshot ? buildPaddockSlots(this.snapshot) : [];
  }

  get currentSlot(): PaddockSlot | null {
    const slots = this.paddockSlots;
    if (slots.length === 0) return null;
    const idx = Math.max(0, Math.min(this.selectedSlotIndex, slots.length - 1));
    return slots[idx] ?? null;
  }

  get currentPod(): PodInfo | null {
    const slot = this.currentSlot;
    if (!slot || slot.pods.length === 0) return null;
    const idx = Math.max(0, Math.min(this.selectedPodIndex, slot.pods.length - 1));
    return slot.pods[idx] ?? null;
  }

  /** Jump straight to the next error/warning/pending animal across all paddocks. */
  jumpToNextAlert(): { readonly index: number; readonly total: number; readonly pod: PodInfo } | null {
    const slots = this.paddockSlots;
    const targets: Array<{ readonly slotIdx: number; readonly podIdx: number; readonly pod: PodInfo }> = [];
    for (let s = 0; s < slots.length; s += 1) {
      const pods = slots[s]!.pods;
      for (let p = 0; p < pods.length; p += 1) {
        const pod = pods[p]!;
        if (pod.health === "error" || pod.health === "warning" || pod.health === "pending") {
          targets.push({ slotIdx: s, podIdx: p, pod });
        }
      }
    }
    if (targets.length === 0) return null;

    const currentIdx = targets.findIndex(
      (t) => t.slotIdx === this.selectedSlotIndex && t.podIdx === this.selectedPodIndex,
    );
    const nextIdx = (currentIdx + 1) % targets.length;
    const chosen = targets[nextIdx]!;
    this.selectedSlotIndex = chosen.slotIdx;
    this.selectedPodIndex = chosen.podIdx;
    this.tab = "ranch";
    this.inspector = null;
    this.showHelp = false;
    this.pendingConfirm = null;
    return { index: nextIdx + 1, total: targets.length, pod: chosen.pod };
  }

  /** Extract a concise 1-line live root-cause clue for a troubled pod. */
  getPodClue(pod: PodInfo): string | null {
    if (pod.health === "healthy" || pod.health === "succeeded") return null;
    const unready = pod.containers.filter((c) => !c.ready);
    for (const c of unready) {
      if (c.lastStateReason) return `前次终止: ${c.lastStateReason}${c.message ? ` · ${c.message}` : ""}`;
      if (c.message) return c.message;
    }
    for (const c of pod.containers) {
      if (c.lastStateReason) return `前次终止: ${c.lastStateReason}`;
    }
    const ev = this.snapshot?.events.find(
      (e) => e.type === "Warning" && e.namespace === pod.namespace && e.involvedName === pod.name,
    );
    if (ev) return `${ev.reason}: ${ev.message}`;
    return null;
  }

  /** Clamp every tab/inspector cursor and clear stale namespace filters after refresh or cluster switch. */
  clampAllSelections(): void {
    const slots = this.paddockSlots;
    if (slots.length === 0) {
      this.selectedSlotIndex = 0;
      this.selectedPodIndex = 0;
    } else {
      this.selectedSlotIndex = Math.max(0, Math.min(this.selectedSlotIndex, slots.length - 1));
      const slot = slots[this.selectedSlotIndex]!;
      this.selectedPodIndex =
        slot.pods.length === 0 ? 0 : Math.max(0, Math.min(this.selectedPodIndex, slot.pods.length - 1));
    }

    if (this.herdNamespace && this.snapshot) {
      const exists = this.snapshot.namespaces.some((n) => n.name === this.herdNamespace);
      if (!exists) this.herdNamespace = "";
    }

    // A refresh during a search preview must not move the committed selection.
    const podsLen = this.matchPods(this.herdFilter).length;
    this.herdCursor = podsLen === 0 ? 0 : Math.max(0, Math.min(this.herdCursor, podsLen - 1));

    const wlLen = this.matchWorkloads(this.herdFilter).length;
    this.workloadCursor = wlLen === 0 ? 0 : Math.max(0, Math.min(this.workloadCursor, wlLen - 1));

    const eventsLen = this.filteredEvents.length;
    this.eventsCursor = eventsLen === 0 ? 0 : Math.max(0, Math.min(this.eventsCursor, eventsLen - 1));

    const clustersLen = this.clusters.length;
    this.connectCursor = clustersLen === 0 ? 0 : Math.max(0, Math.min(this.connectCursor, clustersLen - 1));

    if (this.inspector && this.snapshot) {
      if (this.inspector.kind === "pod") {
        const target = this.inspector.pod;
        const updated = this.snapshot.allPods.find(
          (p) => p.namespace === target.namespace && p.name === target.name,
        );
        if (updated) {
          const name = target.containers[this.inspector.containerIndex]?.name;
          const index = updated.containers.findIndex((c) => c.name === name);
          this.inspector.pod = updated;
          if (index < 0 && (name !== undefined || updated.containers.length > 0)) {
            this.openPodInspector(updated);
          } else {
            this.inspector.containerIndex = Math.max(0, index);
          }
        }
      } else {
        const targetName = this.inspector.node.name;
        const freshPad = this.snapshot.paddocks.find((p) => p.node.name === targetName);
        if (freshPad) {
          this.inspector.node = freshPad.node;
          this.inspector.pods = freshPad.pods;
          this.inspector.podCursor =
            freshPad.pods.length === 0
              ? 0
              : Math.max(0, Math.min(this.inspector.podCursor, freshPad.pods.length - 1));
        }
      }
    }
  }

  movePaddock(delta: -1 | 1): void {
    const slots = this.paddockSlots;
    if (slots.length === 0) return;
    this.selectedSlotIndex = (this.selectedSlotIndex + delta + slots.length) % slots.length;
    this.selectedPodIndex = 0;
    this.clampAllSelections();
  }

  moveAnimal(delta: -1 | 1): void {
    const slot = this.currentSlot;
    if (!slot || slot.pods.length === 0) return;
    this.selectedPodIndex = (this.selectedPodIndex + delta + slot.pods.length) % slot.pods.length;
  }

  get herdQuery(): string {
    return this.inputMode === "filter_herd" ? this.inputBuffer.trim() : this.herdFilter;
  }

  get filteredPods(): PodInfo[] {
    return this.matchPods(this.herdQuery);
  }

  private matchPods(query: string): PodInfo[] {
    const all = this.snapshot?.allPods ?? [];
    const q = query.trim().toLowerCase();
    return all.filter((p) => {
      if (this.herdAlertsOnly && (p.health === "healthy" || p.health === "succeeded")) return false;
      if (this.herdNamespace && p.namespace !== this.herdNamespace) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.namespace.toLowerCase().includes(q) ||
        p.nodeName.toLowerCase().includes(q) ||
        p.statusReason.toLowerCase().includes(q) ||
        p.ownerName.toLowerCase().includes(q)
      );
    });
  }

  get filteredWorkloads(): WorkloadSummary[] {
    return this.matchWorkloads(this.herdQuery);
  }

  private matchWorkloads(query: string): WorkloadSummary[] {
    const all = this.snapshot?.workloads ?? [];
    const q = query.trim().toLowerCase();
    return all.filter((w) => {
      if (this.herdAlertsOnly && w.health === "healthy") return false;
      if (this.herdNamespace && w.namespace !== this.herdNamespace) return false;
      if (!q) return true;
      return (
        w.name.toLowerCase().includes(q) ||
        w.namespace.toLowerCase().includes(q) ||
        w.kind.toLowerCase().includes(q)
      );
    });
  }

  get filteredEvents(): K8sEventInfo[] {
    const all = this.snapshot?.events ?? [];
    return this.eventsWarningsOnly ? all.filter((e) => e.type === "Warning") : [...all];
  }

  cycleNamespaceFilter(): void {
    const names = ["", ...(this.snapshot?.namespaces.map((n) => n.name) ?? [])];
    const idx = names.indexOf(this.herdNamespace);
    this.herdNamespace = names[(idx + 1) % names.length] ?? "";
    this.herdCursor = 0;
    this.workloadCursor = 0;
  }

  cycleContainer(): void {
    const current = this.inspector;
    if (current?.kind !== "pod" || current.pod.containers.length < 2) return;
    // A new inspector also detaches any pending response for the previous container.
    this.inspector = {
      ...current,
      containerIndex: (current.containerIndex + 1) % current.pod.containers.length,
      logs: null,
      logsLoading: false,
      logsError: undefined,
    };
  }

  openPodInspector(pod: PodInfo, initialView: "overview" | "logs" = "overview"): void {
    this.showHelp = false;
    this.pendingConfirm = null;
    this.inspector = {
      kind: "pod",
      pod,
      containerIndex: 0,
      view: initialView,
      previousLogs: false,
      logsLoading: false,
      logs: null,
      logScroll: Number.MAX_SAFE_INTEGER,
      logMaxScroll: 0,
      logPageSize: 1,
    };
  }

  openNodeInspector(node: NodeInfo, pods: readonly PodInfo[]): void {
    this.showHelp = false;
    this.pendingConfirm = null;
    this.inspector = {
      kind: "node",
      node,
      pods,
      podCursor: 0,
    };
  }

  buildDiagnosePrompt(knownSecrets: readonly (string | undefined)[] = []): string | null {
    const snap = this.snapshot;
    if (!snap) return null;
    const clusterLabel = `${snap.cluster.name} (${snap.cluster.id}, mode=${snap.source})`;
    const clean = (s: string) => sanitizeInline(redactSecretText(s, knownSecrets));

    let raw: string;
    if (this.inspector?.kind === "pod") {
      const p = this.inspector.pod;
      raw = `请用只读 Rancher 工具帮我诊断集群 ${clusterLabel} 中的 Pod ${p.namespace}/${p.name}（当前状态：${p.statusReason}，重启 ${p.restarts} 次，节点：${p.nodeName || "未调度"}）。请结合事件与容器日志给出根因分析和只读排查建议。`;
    } else if (this.inspector?.kind === "node") {
      const n = this.inspector.node;
      raw = `请用只读 Rancher 工具帮我诊断集群 ${clusterLabel} 中的节点 ${n.name}（状态：${n.status}，Pod 数：${n.podCount}）。请检查节点条件、压力指标、相关事件和受影响 Pod，并给出排查建议。`;
    } else if (this.tab === "ranch") {
      const pod = this.currentPod;
      if (pod) {
        raw = `请用只读 Rancher 工具帮我诊断集群 ${clusterLabel} 中的 Pod ${pod.namespace}/${pod.name}（状态：${pod.statusReason}，重启 ${pod.restarts} 次，所在节点：${pod.nodeName || "未调度"}）。请查相关事件与日志并分析根因。`;
      } else if (this.currentSlot?.paddock) {
        const slot = this.currentSlot;
        const n = slot.paddock!.node;
        raw = `请用只读 Rancher 工具帮我检查集群 ${clusterLabel} 中节点 ${n.name}（状态：${n.status}，CPU ${slot.cpuPercent}% / MEM ${slot.memPercent}%）的健康与事件。`;
      } else {
        raw = `请用只读 Rancher 工具帮我巡检集群 ${clusterLabel} 的整体健康状况，重点关注异常 Pod、节点压力与 Warning 事件，并给出排查优先级。`;
      }
    } else if (this.tab === "herd") {
      if (this.herdSubView === "workloads") {
        const wl = this.filteredWorkloads[this.workloadCursor];
        raw = wl
          ? `请用只读 Rancher 工具帮我诊断集群 ${clusterLabel} 中的 ${wl.kind} ${wl.namespace}/${wl.name}（状态：${wl.health}，就绪 ${wl.ready}/${wl.desired}）。请检查其关联 Pod、事件和容器日志并分析根因。`
          : `请用只读 Rancher 工具帮我巡检集群 ${clusterLabel} 的工作负载健康状态。`;
      } else {
        const pod = this.filteredPods[this.herdCursor];
        raw = pod
          ? `请用只读 Rancher 工具帮我诊断集群 ${clusterLabel} 中的 Pod ${pod.namespace}/${pod.name}（状态：${pod.statusReason}，重启 ${pod.restarts} 次）。请结合事件和日志分析根因。`
          : `请用只读 Rancher 工具帮我巡检集群 ${clusterLabel} 的整体健康状况。`;
      }
    } else if (this.tab === "events") {
      const ev = this.filteredEvents[this.eventsCursor];
      raw = ev
        ? `请用只读 Rancher 工具帮我分析集群 ${clusterLabel} 的告警事件：${ev.type} ${ev.reason} on ${ev.involvedKind} ${ev.namespace}/${ev.involvedName}（${ev.message}）。`
        : `请用只读 Rancher 工具帮我巡检集群 ${clusterLabel} 的告警事件。`;
    } else {
      raw = `请用只读 Rancher 工具帮我巡检集群 ${clusterLabel} 的整体健康状况，重点关注异常 Pod、节点压力与 Warning 事件，并给出排查优先级。`;
    }

    return clean(raw);
  }
}
