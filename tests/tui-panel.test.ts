import { visibleWidth } from "@earendil-works/pi-tui";
import { describe, expect, it } from "vitest";
import { RanchService } from "../src/ranch-service.js";
import { renderRanchDockLines } from "../src/tui/dock-widget.js";
import { renderRanchPanel } from "../src/tui/panel-render.js";
import { type PanelTab, RanchPanelState } from "../src/tui/panel-state.js";
import { parseTerminalKey } from "../src/tui/ui-kit.js";

describe("Pixel Ranch TUI panel & dock widget", () => {
  it("renders all tabs, inspectors, and dock bar within strict width bounds (40..160 cols)", async () => {
    const service = new RanchService({
      agentDir: "/tmp/nonexistent-tea-rancher-tui",
      env: { TEA_RANCHER_DEMO: "1" },
      now: () => Date.parse("2026-12-29T12:00:00Z"),
    });
    const { clusters } = await service.listClusters();
    const snap = await service.getSnapshot("demo-prod");
    const logs = await service.getPodLogs({
      clusterId: "demo-prod",
      namespace: "shop",
      podName: "payment-worker-7c9d8f-x4k2p",
    });

    const state = new RanchPanelState({
      mode: "demo",
      configured: false,
      tlsInsecure: false,
      dockEnabled: true,
      selectedClusterId: snap.cluster.id,
    });
    state.clusters = clusters;
    state.snapshot = snap;

    const widths = [40, 60, 80, 100, 120, 160] as const;
    const heights = [18, 30, 50] as const;
    const tabs: readonly PanelTab[] = ["ranch", "herd", "events", "connect"];

    for (const width of widths) {
      for (const tab of tabs) {
        state.inspector = null;
        state.switchTab(tab);
        for (const terminalRows of heights) {
          const lines = renderRanchPanel(state, width, undefined, { terminalRows });
          expect(lines.length).toBeGreaterThan(5);
          for (const line of lines) {
            expect(visibleWidth(line)).toBeLessThanOrEqual(width);
          }
        }
      }

      // Pod inspector (overview + logs)
      const sickPod = snap.allPods.find((p) => p.health === "error")!;
      state.openPodInspector(sickPod, "overview");
      for (const line of renderRanchPanel(state, width, undefined, { terminalRows: 28 })) {
        expect(visibleWidth(line)).toBeLessThanOrEqual(width);
      }
      if (state.inspector?.kind === "pod") {
        state.inspector.view = "logs";
        state.inspector.logs = logs;
      }
      for (const line of renderRanchPanel(state, width, undefined, { terminalRows: 28 })) {
        expect(visibleWidth(line)).toBeLessThanOrEqual(width);
      }

      // Node inspector
      const firstPad = snap.paddocks[0]!;
      state.openNodeInspector(firstPad.node, firstPad.pods);
      for (const line of renderRanchPanel(state, width, undefined, { terminalRows: 28 })) {
        expect(visibleWidth(line)).toBeLessThanOrEqual(width);
      }

      // Dock widget
      const dockLines = renderRanchDockLines(
        { active: true, clusterId: snap.cluster.id, snapshot: snap, updatedAt: snap.fetchedAt },
        width,
      );
      expect(dockLines).toHaveLength(1);
      expect(visibleWidth(dockLines[0]!)).toBeLessThanOrEqual(width);
    }

    // Quiet when dock inactive
    expect(renderRanchDockLines({ active: false, snapshot: null, updatedAt: 0 }, 120)).toEqual([]);
  });

  it("navigates paddocks/animals and builds structured AI diagnosis prompts", async () => {
    const service = new RanchService({
      agentDir: "/tmp/nonexistent-tea-rancher-nav",
      env: { TEA_RANCHER_DEMO: "1" },
      now: () => Date.parse("2026-12-29T12:00:00Z"),
    });
    const snap = await service.getSnapshot("demo-prod");
    const state = new RanchPanelState({
      mode: "demo",
      configured: false,
      tlsInsecure: false,
      dockEnabled: false,
      selectedClusterId: snap.cluster.id,
    });
    state.snapshot = snap;

    state.movePaddock(1);
    expect(state.selectedSlotIndex).toBe(1);
    state.moveAnimal(1);
    expect(state.selectedPodIndex).toBe(1);

    const prompt = state.buildDiagnosePrompt();
    expect(prompt).toContain("只读 Rancher 工具");
    expect(prompt).toContain("prod-meadow");
    expect(prompt).toContain(state.currentPod!.name);

    // Empty ranch tab renders dedicated ranch retry view, not Connect tab
    const emptyState = new RanchPanelState({
      mode: "live",
      configured: true,
      tlsInsecure: false,
      dockEnabled: false,
    });
    emptyState.error = "connection refused";
    const emptyLines = renderRanchPanel(emptyState, 80, undefined, { terminalRows: 16 });
    expect(emptyLines.length).toBeLessThanOrEqual(16);
    expect(emptyLines.join("\n")).toContain("未能加载牧场数据");
    expect(emptyLines.join("\n")).not.toContain("当前数据源:");

    // Short 16-row and paginated 20-row viewports stay bounded with live ranch snapshot
    const shortLines = renderRanchPanel(state, 80, undefined, { terminalRows: 16 });
    expect(shortLines.length).toBeLessThanOrEqual(16);
    const medLines = renderRanchPanel(state, 80, undefined, { terminalRows: 20 });
    expect(medLines.length).toBeLessThanOrEqual(20);

    // Jump to next alert (`!`), root-cause clue, mood cycling, Workloads sub-view, Help view, and auto-fade notice
    const hit1 = state.jumpToNextAlert();
    expect(hit1).not.toBeNull();
    expect(hit1!.total).toBeGreaterThanOrEqual(3);
    expect(hit1!.pod.health === "error" || hit1!.pod.health === "warning" || hit1!.pod.health === "pending").toBe(true);
    const sickPod = snap.allPods.find((p) => p.health === "error")!;
    expect(state.getPodClue(sickPod)).toContain("OOMKilled");

    expect(state.cycleSceneMood()).toBe("sunset");
    expect(state.cycleSceneMood()).toBe("night");
    expect(state.cycleSceneMood()).toBe("day");

    // Workloads sub-view & inline Help guide stay strictly width-bounded
    state.switchTab("herd");
    state.herdSubView = "workloads";
    for (const line of renderRanchPanel(state, 96, undefined, { terminalRows: 28 })) {
      expect(visibleWidth(line)).toBeLessThanOrEqual(96);
    }
    state.showHelp = true;
    const helpLines = renderRanchPanel(state, 96, undefined, { terminalRows: 28 });
    expect(helpLines.join("\n")).toContain("像素牧场图鉴");
    for (const line of helpLines) {
      expect(visibleWidth(line)).toBeLessThanOrEqual(96);
    }
    state.showHelp = false;

    // Clickable action pills emitted on wide screens
    let capturedHitMap: any = null;
    renderRanchPanel(state, 120, undefined, {
      terminalRows: 28,
      onHitMap: (m) => {
        capturedHitMap = m;
      },
    });
    expect(capturedHitMap.actionHits.some((h: any) => h.value === "cycle_mood")).toBe(true);
    expect(capturedHitMap.actionHits.some((h: any) => h.value === "toggle_help")).toBe(true);

    // Notice auto-expires after TTL
    state.setNotice("ephemeral toast", "info", 100);
    expect(state.expireNoticeIfNeeded(Date.now() + 500)).toBe(true);
    expect(state.notice).toBeNull();

    // Dock bar cleanly closes alert parentheses across all viewport widths
    for (const w of [60, 80, 96, 110, 120, 160]) {
      const dockLine = renderRanchDockLines(
        { active: true, clusterId: snap.cluster.id, snapshot: snap, updatedAt: snap.fetchedAt },
        w,
      )[0]!;
      expect(visibleWidth(dockLine)).toBeLessThanOrEqual(w);
      const strippedDock = dockLine.replace(/\x1b\[[0-9;]*m/g, "");
      const openParens = (strippedDock.match(/\(/g) ?? []).length;
      const closeParens = (strippedDock.match(/\)/g) ?? []).length;
      expect(openParens).toBe(closeParens);
    }

    // Summary bar accounts for succeeded pods (total conservation), pagination hint, overflow (+N), limits, wrapped events & Connect tab metadata
    state.switchTab("ranch");
    const ranch120 = renderRanchPanel(state, 120, undefined, { terminalRows: 28 }).join("\n");
    expect(ranch120).toContain("🌾1");
    expect(ranch120).toContain("←→翻页");
    expect(ranch120).toContain("(+1)");
    expect(ranch120).toContain("i 节点");

    state.openPodInspector(sickPod, "overview");
    for (const w of [80, 100] as const) {
      const podDetailLines = renderRanchPanel(state, w, undefined, { terminalRows: 28 });
      const joined = podDetailLines.map((l) => l.replace(/\x1b\[[0-9;]*m/g, "").trim()).join(" ");
      expect(joined).toContain("lim 512Mi");
      expect(joined).toContain("Z");
      expect(joined).toContain("exit code 137 / OOMKilled");
      expect(joined).toContain("limit:524288kB");
    }

    state.switchTab("connect");
    state.clusters = [snap.cluster];
    const connect100 = renderRanchPanel(state, 100, undefined, { terminalRows: 24 }).join("\n");
    expect(connect100).toContain("[当前]");
    expect(connect100).not.toContain(" ●");
    expect(connect100).toContain("认证来源");
  });

  it("decodes Kitty CSI-u keys and bracketed paste payloads cleanly", () => {
    expect(parseTerminalKey("\x1b[27u")).toEqual({ kind: "esc" });
    expect(parseTerminalKey("\x1b[99;5u")).toEqual({ kind: "ctrlC" });
    expect(parseTerminalKey("\x1b[13u")).toEqual({ kind: "enter" });
    expect(parseTerminalKey("\x1b[9u")).toEqual({ kind: "tab" });
    expect(parseTerminalKey("\x1b[9;2u")).toEqual({ kind: "shiftTab" });
    expect(parseTerminalKey("\x1b[127u")).toEqual({ kind: "backspace" });
    expect(parseTerminalKey("\x1b[117;5u")).toEqual({ kind: "ctrlU" });
    expect(parseTerminalKey("\x1b[200~https://rancher.example.com\r\n\x1b[201~")).toEqual({
      kind: "paste",
      value: "https://rancher.example.com",
    });
  });
});
