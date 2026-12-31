/**
 * Interactive inline `ctx.ui.custom` host for `/rancher` Pixel Ranch.
 *
 * - Strictly gated by `isInteractiveTuiMode(ctx)` (never hijacks RPC mode).
 * - Sets `capturesViewportInput = true` (inline panel, never `overlay: true`).
 * - Supports Kitty CSI-u keys, bracketed paste, 1-4 quick tabs, `!` alert jump,
 *   `g` direct-to-logs, `v` day/sunset/night mood switch, `?` inline guide,
 *   mouse click on tabs/mood/cluster switcher/paddocks/animals, and
 *   streaming-safe AI diagnosis handoff.
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { TuiMouseEvent, TuiMouseEventResult } from "@earendil-works/pi-tui";
import { writeTeaRancherConfig } from "../config.js";
import { ANIMATION_TICK_MS } from "../constants.js";
import { maskToken, redactSecretText, sanitizeInline } from "../fs-atomic.js";
import { type PanelActionDeps, RanchPanelActions } from "./panel-actions.js";
import { type PanelActionHitKind, type PanelHitMap, renderRanchPanel } from "./panel-render.js";
import { type PanelTab, RanchPanelState } from "./panel-state.js";
import { type ParsedKey, type TuiThemeLike, isInteractiveTuiMode, parseTerminalKey } from "./ui-kit.js";

export interface OpenRanchPanelParams extends PanelActionDeps {
  readonly pi: ExtensionAPI;
  readonly ctx: ExtensionContext;
  readonly initialTab?: PanelTab;
  readonly initialClusterId?: string;
  readonly onRegisterCloser?: (closer: (() => void) | null) => void;
  readonly isSessionValid?: () => boolean;
}

interface TuiLike {
  requestRender(): void;
  readonly terminal?: { readonly rows?: number };
}

const MOOD_LABELS = {
  day: "☀ 昼间牧场",
  sunset: "🌇 晚霞牧场",
  night: "🌙 星夜牧场",
} as const;

const TAB_KEYS: Readonly<Record<string, PanelTab>> = {
  "1": "ranch",
  "2": "herd",
  "3": "events",
  "4": "connect",
};

class RanchPanelComponent {
  focused = false;
  readonly capturesViewportInput = true;
  readonly state: RanchPanelState;

  private readonly params: OpenRanchPanelParams;
  private readonly actions: RanchPanelActions;
  private readonly tui: TuiLike;
  private readonly theme: TuiThemeLike;
  private readonly onDone: (diagnosePrompt: string | null) => void;

  private closed = false;
  private hitMap: PanelHitMap | null = null;
  private animTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    params: OpenRanchPanelParams,
    tui: TuiLike,
    theme: TuiThemeLike,
    onDone: (diagnosePrompt: string | null) => void,
  ) {
    this.params = params;
    this.tui = tui;
    this.theme = theme;
    this.onDone = onDone;

    const cfg = params.service.getResolvedConfig();
    this.state = new RanchPanelState({
      tab: params.initialTab ?? "ranch",
      mode: params.service.getEffectiveMode(),
      configured: cfg.configured,
      serverUrl: cfg.serverUrl,
      maskedToken: cfg.token ? maskToken(cfg.token) : cfg.accessKey ? `${sanitizeInline(cfg.accessKey)}:***` : "",
      tlsInsecure: cfg.tlsInsecure,
      tlsFromEnv: Boolean(cfg.tlsFromEnv),
      authSource: cfg.authSource,
      configPath: cfg.configPath,
      dockEnabled: cfg.dockEnabled || params.poller.getState().active,
      selectedClusterId: params.initialClusterId ?? cfg.defaultClusterId,
    });
    this.actions = new RanchPanelActions({ deps: params, state: this.state, isClosed: () => this.closed, repaint: () => this.repaint() });
    this.startAnimationTimer();
    void this.actions.loadData(false);
  }

  private repaint(): void {
    if (!this.closed) this.tui.requestRender();
  }

  private startAnimationTimer(): void {
    if (this.animTimer) return;
    this.animTimer = setInterval(() => {
      if (this.closed) return;
      const noticeCleared = this.state.expireNoticeIfNeeded();
      if (!this.state.animPaused && this.state.tab === "ranch" && !this.state.inspector && !this.state.showHelp && this.state.snapshot) {
        this.state.animTick = (this.state.animTick + 1) % 10_000;
        this.repaint();
      } else if (noticeCleared) {
        this.repaint();
      }
    }, ANIMATION_TICK_MS);
    this.animTimer.unref?.();
  }

  private triggerAiDiagnose(): void {
    const prompt = this.state.buildDiagnosePrompt(this.params.service.getKnownSecrets());
    if (!prompt) {
      this.state.setNotice("当前没有可诊断的牧场对象。", "warning");
      this.repaint();
      return;
    }
    this.state.diagnosePrompt = prompt;
    this.close();
  }

  private triggerMoodCycle(): void {
    const mood = this.state.cycleSceneMood();
    this.state.setNotice(`已切换光影氛围：${MOOD_LABELS[mood]}`, "info");
    this.repaint();
  }

  private triggerClusterStep(delta: -1 | 1): void {
    const next = this.state.stepCluster(delta);
    if (!next) {
      this.state.setNotice("当前仅发现 1 个集群。", "info");
      this.repaint();
      return;
    }
    this.state.setNotice(`正在切换牧场：${next.name}`, "info");
    void this.actions.loadData(false);
  }

  private triggerJumpToNextAlert(): void {
    if (!this.state.snapshot) {
      this.state.setNotice("尚未加载牧场数据。", "warning");
      return this.repaint();
    }
    const hit = this.state.jumpToNextAlert();
    if (!hit) {
      this.state.setNotice("☀️ 当前牧场全群健康，无告警对象。", "success");
    } else {
      this.state.setNotice(
        `⚡ 待处理 ${hit.index}/${hit.total}（异常+Pending）: ${hit.pod.namespace}/${hit.pod.name} (${hit.pod.statusReason})`,
        hit.pod.health === "error" ? "error" : "warning",
      );
    }
    this.repaint();
  }

  private openPodLogsDirect(pod: NonNullable<RanchPanelState["currentPod"]>): void {
    this.state.openPodInspector(pod, "logs");
    this.repaint();
    void this.actions.loadPodLogs();
  }

  private handleTextInput(data: string): void {
    const key = parseTerminalKey(data);
    if (!key) return;
    if (key.kind === "ctrlC" || key.kind === "esc") {
      this.state.inputMode = "none";
      this.state.inputBuffer = "";
    } else if (key.kind === "ctrlU") {
      this.state.inputBuffer = "";
    } else if (key.kind === "backspace") {
      this.state.inputBuffer = Array.from(this.state.inputBuffer).slice(0, -1).join("");
    } else if (key.kind === "enter") {
      const mode = this.state.inputMode;
      const val = this.state.inputBuffer.trim();
      this.state.inputMode = "none";
      this.state.inputBuffer = "";
      if (mode === "filter_herd") {
        if (this.state.herdFilter !== val) {
          this.state.herdFilter = val;
          this.state.herdCursor = 0;
          this.state.workloadCursor = 0;
        }
      } else if (mode === "edit_url") {
        void this.actions.saveServerUrl(val);
        return;
      } else if (mode === "edit_token") {
        void this.actions.saveToken(val);
        return;
      }
    } else if (key.kind === "char" || key.kind === "paste") {
      this.state.inputBuffer += key.value;
    }
    this.repaint();
  }

  private handlePendingConfirm(key: ParsedKey): void {
    const action = this.state.pendingConfirm!;
    this.state.pendingConfirm = null;
    if (key.kind === "enter" || (key.kind === "char" && key.value.toLowerCase() === "y")) {
      void (action === "tls_insecure" ? this.actions.setTlsInsecure(true) : this.actions.clearCredentials());
      return;
    }
    this.state.setNotice(action === "tls_insecure" ? "已取消修改 TLS 校验。" : "已取消清除本地凭证。", "info");
    this.repaint();
  }

  handleInput(data: string): void {
    if (this.closed) return;
    if (this.state.inputMode !== "none") return this.handleTextInput(data);
    const key = parseTerminalKey(data);
    if (!key) return;
    if (key.kind === "ctrlC") return this.close();
    if (this.state.pendingConfirm) return this.handlePendingConfirm(key);

    if (this.state.showHelp) {
      if (key.kind === "esc" || (key.kind === "char" && key.value === "?")) {
        this.state.showHelp = false;
        this.repaint();
      }
      return;
    }
    if (this.state.inspector) return this.handleInspectorKey(key);
    if (key.kind === "esc") return this.close();
    if (key.kind === "tab" || key.kind === "shiftTab") {
      this.state.cycleTab(key.kind === "tab" ? 1 : -1);
      return this.repaint();
    }

    if (key.kind === "char") {
      const tabTarget = TAB_KEYS[key.value];
      if (tabTarget) { this.state.switchTab(tabTarget); return this.repaint(); }
      if (key.value === "?") { this.state.showHelp = true; return this.repaint(); }
      if (key.value === "!") return this.triggerJumpToNextAlert();
      if (key.value === "[") return this.triggerClusterStep(-1);
      if (key.value === "]") return this.triggerClusterStep(1);
      if (key.value.toLowerCase() === "v") return this.triggerMoodCycle();
    }

    if (this.state.tab === "ranch") this.handleRanchKey(key);
    else if (this.state.tab === "herd") this.handleHerdKey(key);
    else if (this.state.tab === "events") this.handleEventsKey(key);
    else this.handleConnectKey(key);
  }

  private handleInspectorKey(key: ParsedKey): void {
    const insp = this.state.inspector!;
    if (key.kind === "char" && TAB_KEYS[key.value]) {
      this.actions.cancelPodLogs();
      this.state.switchTab(TAB_KEYS[key.value]!);
      return this.repaint();
    }
    if (key.kind === "esc") {
      if (insp.kind === "pod" && insp.view === "logs") {
        this.actions.cancelPodLogs();
        insp.view = "overview";
        insp.previousLogs = false;
        insp.logs = null;
        insp.logsError = undefined;
      } else {
        this.state.inspector = null;
      }
      return this.repaint();
    }
    if (key.kind === "char" && key.value.toLowerCase() === "a") return this.triggerAiDiagnose();

    if (insp.kind === "node") {
      if (key.kind === "up") insp.podCursor = Math.max(0, insp.podCursor - 1);
      else if (key.kind === "down") insp.podCursor = Math.min(Math.max(0, insp.pods.length - 1), insp.podCursor + 1);
      else if (key.kind === "enter" && insp.pods[insp.podCursor]) this.state.openPodInspector(insp.pods[insp.podCursor]!, "overview");
      else if (key.kind === "char" && key.value.toLowerCase() === "g" && insp.pods[insp.podCursor]) return this.openPodLogsDirect(insp.pods[insp.podCursor]!);
      else if (key.kind === "char" && key.value.toLowerCase() === "r") return void this.actions.loadData(true);
      return this.repaint();
    }

    if (insp.view === "logs") {
      if (key.kind === "up") insp.logScroll = Math.max(0, insp.logScroll - 1);
      else if (key.kind === "down") insp.logScroll = Math.min(insp.logMaxScroll, insp.logScroll + 1);
      else if (key.kind === "pageUp") insp.logScroll = Math.max(0, insp.logScroll - insp.logPageSize);
      else if (key.kind === "pageDown") insp.logScroll = Math.min(insp.logMaxScroll, insp.logScroll + insp.logPageSize);
    }

    if (key.kind === "char") {
      const ch = key.value.toLowerCase();
      if (ch === "l" || (ch === "g" && insp.view === "overview")) {
        if (insp.view === "logs") {
          this.actions.cancelPodLogs();
          insp.view = "overview";
          insp.previousLogs = false;
          insp.logs = null;
          insp.logsError = undefined;
        } else {
          insp.view = "logs";
          if ((!insp.logs || insp.logs.previous !== insp.previousLogs) && !insp.logsLoading) {
            void this.actions.loadPodLogs();
          }
        }
        return this.repaint();
      }
      if (ch === "p") {
        insp.previousLogs = !insp.previousLogs;
        insp.view = "logs";
        return void this.actions.loadPodLogs();
      }
      if (ch === "c" && insp.pod.containers.length > 1) {
        this.state.cycleContainer();
        if (insp.view === "logs") void this.actions.loadPodLogs();
      }
      if (ch === "r") return void (insp.view === "logs" ? this.actions.loadPodLogs() : this.actions.loadData(true));
    }
    this.repaint();
  }

  private handleRanchKey(key: ParsedKey): void {
    if (key.kind === "left") this.state.movePaddock(-1);
    else if (key.kind === "right") this.state.movePaddock(1);
    else if (key.kind === "up") this.state.moveAnimal(-1);
    else if (key.kind === "down") this.state.moveAnimal(1);
    else if (key.kind === "enter") {
      if (this.state.currentPod) this.state.openPodInspector(this.state.currentPod, "overview");
      else if (this.state.currentSlot?.paddock) this.state.openNodeInspector(this.state.currentSlot.paddock.node, this.state.currentSlot.paddock.pods);
    } else if (key.kind === "char") {
      const ch = key.value.toLowerCase();
      if (ch === "h") this.state.movePaddock(-1);
      else if (ch === "l") this.state.movePaddock(1);
      else if (ch === "k") this.state.moveAnimal(-1);
      else if (ch === "j") this.state.moveAnimal(1);
      else if (ch === " ") {
        this.state.animPaused = !this.state.animPaused;
        this.state.setNotice(this.state.animPaused ? "牧场动画已暂停" : "牧场动画已恢复", "info");
      } else if (ch === "g" && this.state.currentPod) return this.openPodLogsDirect(this.state.currentPod);
      else if (ch === "i" && this.state.currentSlot?.paddock) this.state.openNodeInspector(this.state.currentSlot.paddock.node, this.state.currentSlot.paddock.pods);
      else if (ch === "a") return this.triggerAiDiagnose();
      else if (ch === "r") return void this.actions.loadData(true);
      else if (ch === "c") return this.triggerClusterStep(1);
    }
    this.repaint();
  }

  private handleHerdKey(key: ParsedKey): void {
    const isWl = this.state.herdSubView === "workloads";
    const listLen = isWl ? this.state.filteredWorkloads.length : this.state.filteredPods.length;
    const stepCursor = (delta: number) => {
      if (isWl) {
        this.state.workloadCursor = Math.max(0, Math.min(Math.max(0, listLen - 1), this.state.workloadCursor + delta));
      } else {
        this.state.herdCursor = Math.max(0, Math.min(Math.max(0, listLen - 1), this.state.herdCursor + delta));
      }
    };

    if (key.kind === "up") stepCursor(-1);
    else if (key.kind === "down") stepCursor(1);
    else if (key.kind === "pageUp") stepCursor(-8);
    else if (key.kind === "pageDown") stepCursor(8);
    else if (key.kind === "enter") {
      if (isWl) {
        const wl = this.state.filteredWorkloads[this.state.workloadCursor];
        if (wl) {
          this.state.herdSubView = "pods";
          this.state.herdNamespace = wl.namespace;
          this.state.herdFilter = wl.name;
          this.state.herdCursor = 0;
          this.state.setNotice(`已筛出 ${wl.kind} ${wl.namespace}/${wl.name} 关联 Pods`, "info");
        }
      } else {
        const pod = this.state.filteredPods[this.state.herdCursor];
        if (pod) this.state.openPodInspector(pod, "overview");
      }
    } else if (key.kind === "char") {
      const ch = key.value.toLowerCase();
      if (key.value === "/") {
        this.state.inputMode = "filter_herd";
        this.state.inputBuffer = this.state.herdFilter;
      } else if (ch === "w") {
        this.state.herdSubView = isWl ? "pods" : "workloads";
      } else if (ch === "f") {
        this.state.herdAlertsOnly = !this.state.herdAlertsOnly;
        this.state.herdCursor = 0;
        this.state.workloadCursor = 0;
      } else if (ch === "n") {
        this.state.cycleNamespaceFilter();
      } else if (ch === "g" && !isWl && this.state.filteredPods[this.state.herdCursor]) {
        return this.openPodLogsDirect(this.state.filteredPods[this.state.herdCursor]!);
      } else if (ch === "a") {
        return this.triggerAiDiagnose();
      } else if (ch === "r") {
        return void this.actions.loadData(true);
      }
    }
    this.repaint();
  }

  private handleEventsKey(key: ParsedKey): void {
    const list = this.state.filteredEvents;
    if (key.kind === "up") this.state.eventsCursor = Math.max(0, this.state.eventsCursor - 1);
    else if (key.kind === "down") this.state.eventsCursor = Math.min(Math.max(0, list.length - 1), this.state.eventsCursor + 1);
    else if (key.kind === "enter" && list[this.state.eventsCursor]) {
      const ev = list[this.state.eventsCursor]!;
      const pod = this.state.snapshot?.allPods.find((p) => p.namespace === ev.namespace && p.name === ev.involvedName);
      if (pod) this.state.openPodInspector(pod, "overview");
      else {
        const pad = this.state.snapshot?.paddocks.find((p) => p.node.name === ev.involvedName);
        if (pad) this.state.openNodeInspector(pad.node, pad.pods);
        else this.state.setNotice(`事件对象 ${ev.involvedKind}/${ev.involvedName} 无独立详情页，可按 a 交由 AI 分析。`, "info");
      }
    } else if (key.kind === "char") {
      const ch = key.value.toLowerCase();
      if (ch === "w") { this.state.eventsWarningsOnly = !this.state.eventsWarningsOnly; this.state.eventsCursor = 0; }
      else if (ch === "a") return this.triggerAiDiagnose();
      else if (ch === "r") return void this.actions.loadData(true);
    }
    this.repaint();
  }

  private handleConnectKey(key: ParsedKey): void {
    const list = this.state.clusters;
    if (key.kind === "up") this.state.connectCursor = Math.max(0, this.state.connectCursor - 1);
    else if (key.kind === "down") this.state.connectCursor = Math.min(Math.max(0, list.length - 1), this.state.connectCursor + 1);
    else if (key.kind === "enter" && list[this.state.connectCursor]) {
      const target = list[this.state.connectCursor]!;
      this.state.selectedClusterId = target.id;
      this.state.selectedSlotIndex = 0;
      this.state.selectedPodIndex = 0;
      void writeTeaRancherConfig(this.params.agentDir, { defaultClusterId: target.id }, this.params.env).catch(() => {});
      this.state.switchTab("ranch");
      return void this.actions.loadData(false);
    } else if (key.kind === "char") {
      const ch = key.value.toLowerCase();
      if (ch === "u") { this.state.inputMode = "edit_url"; this.state.inputBuffer = this.state.serverUrl; }
      else if (ch === "t") { this.state.inputMode = "edit_token"; this.state.inputBuffer = ""; }
      else if (ch === "d") return void this.actions.toggleDemoMode();
      else if (ch === "k") {
        if (this.state.tlsFromEnv) this.state.setNotice("当前 TLS 校验由环境变量锁定，请在外部修改环境变量。", "warning");
        else if (!this.state.tlsInsecure) this.state.pendingConfirm = "tls_insecure";
        else return void this.actions.setTlsInsecure(false);
      } else if (ch === "x") this.state.pendingConfirm = "disconnect";
      else if (ch === "w") return void this.actions.toggleDock();
      else if (ch === "p") return void this.actions.probeLive();
      else if (ch === "r") return void this.actions.loadData(true);
    }
    this.repaint();
  }

  private handleActionHit(action: PanelActionHitKind): void {
    if (action === "cycle_mood") return this.triggerMoodCycle();
    if (action === "cluster_prev") return this.triggerClusterStep(-1);
    if (action === "cluster_next") return this.triggerClusterStep(1);
    if (action === "toggle_help") { this.state.showHelp = !this.state.showHelp; this.repaint(); }
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (this.closed || this.state.inputMode !== "none") return undefined;
    if (event.type === "wheel" && event.wheelDelta) {
      if (this.state.cancelConfirm()) this.state.setNotice("已取消待确认操作。", "info");
      this.handleInput(event.wheelDelta > 0 ? "\x1b[B" : "\x1b[A");
      return { handled: true };
    }
    if (event.type !== "click") return undefined;
    const clearedConfirm = this.state.cancelConfirm();
    if (clearedConfirm) this.state.setNotice("已取消待确认操作。", "info");
    if (event.button !== "left" || !this.hitMap) {
      if (clearedConfirm) { this.repaint(); return { handled: true }; }
      return undefined;
    }

    const hitTab = this.hitMap.tabHits.find((h) => h.y === event.y && event.x >= h.xStart && event.x <= h.xEnd);
    if (hitTab) { this.actions.cancelPodLogs(); this.state.switchTab(hitTab.value); this.repaint(); return { handled: true }; }

    const hitAction = this.hitMap.actionHits.find((h) => h.y === event.y && event.x >= h.xStart && event.x <= h.xEnd);
    if (hitAction) { this.handleActionHit(hitAction.value); return { handled: true }; }

    if (this.state.tab === "ranch" && !this.state.inspector && !this.state.showHelp && this.hitMap.canvasOffsetY >= 0) {
      const localY = event.y - this.hitMap.canvasOffsetY;
      const animalHit = this.hitMap.animalHits.find(
        (h) => event.x >= h.xStart && event.x <= h.xEnd && localY >= h.yRowStart && localY <= h.yRowEnd,
      );
      if (animalHit) {
        const same =
          this.state.selectedSlotIndex === animalHit.slotIndex &&
          this.state.selectedPodIndex === animalHit.podIndex;
        this.state.selectedSlotIndex = animalHit.slotIndex;
        this.state.selectedPodIndex = animalHit.podIndex;
        if (same) this.state.openPodInspector(animalHit.pod, "overview");
        this.repaint();
        return { handled: true };
      }

      const paddockHit = this.hitMap.paddockMetas.find(
        (m) => event.x >= m.xStart && event.x <= m.xEnd && localY >= m.yRowStart && localY <= m.yRowEnd,
      );
      if (paddockHit) {
        this.state.selectedSlotIndex = paddockHit.slotIndex;
        this.state.selectedPodIndex = 0;
        this.state.clampAllSelections();
        this.repaint();
        return { handled: true };
      }
    }

    const rowIdx = this.hitMap.rowMap.get(event.y);
    if (rowIdx !== undefined) {
      if (this.state.inspector?.kind === "node") this.state.inspector.podCursor = rowIdx;
      else if (this.state.tab === "herd") {
        if (this.state.herdSubView === "workloads") this.state.workloadCursor = rowIdx;
        else this.state.herdCursor = rowIdx;
      } else if (this.state.tab === "events") this.state.eventsCursor = rowIdx;
      else if (this.state.tab === "connect") this.state.connectCursor = rowIdx;
      this.repaint();
      return { handled: true };
    }

    if (clearedConfirm) { this.repaint(); return { handled: true }; }
    return undefined;
  }

  render(width: number): string[] {
    return renderRanchPanel(this.state, width, this.theme, {
      terminalRows: this.tui.terminal?.rows ?? process.stdout.rows,
      onHitMap: (map) => {
        this.hitMap = map;
      },
    });
  }

  invalidate(): void {}

  forceClose(): void {
    this.state.diagnosePrompt = null;
    this.close();
  }

  dispose(): void {
    this.closed = true;
    this.actions.dispose();
    if (this.animTimer) {
      clearInterval(this.animTimer);
      this.animTimer = null;
    }
  }

  private close(): void {
    if (this.closed) return;
    const prompt = this.state.diagnosePrompt;
    this.dispose();
    this.onDone(prompt);
  }
}

export async function openRanchPanel(params: OpenRanchPanelParams): Promise<boolean> {
  if (!isInteractiveTuiMode(params.ctx) || typeof params.ctx.ui.custom !== "function") {
    return false;
  }
  const diagnosePrompt = await params.ctx.ui.custom<string | null>((tui, theme, _kb, done) => {
    const comp = new RanchPanelComponent(params, tui as TuiLike, theme as TuiThemeLike, (prompt) => {
      params.onRegisterCloser?.(null);
      done(prompt);
    });
    params.onRegisterCloser?.(() => comp.forceClose());
    return comp;
  });

  if (
    diagnosePrompt &&
    (!params.isSessionValid || params.isSessionValid()) &&
    typeof params.pi.sendUserMessage === "function"
  ) {
    const safePrompt = sanitizeInline(redactSecretText(diagnosePrompt, params.service.getKnownSecrets()));
    const isIdle = typeof params.ctx.isIdle === "function" ? params.ctx.isIdle() : true;
    if (isIdle) {
      params.pi.sendUserMessage(safePrompt);
    } else {
      params.pi.sendUserMessage(safePrompt, { deliverAs: "followUp" });
    }
  }
  return true;
}
