import { visibleWidth } from "@earendil-works/pi-tui";
import { describe, expect, it, vi } from "vitest";
import { RanchPoller } from "../src/ranch-poller.js";
import { RanchService } from "../src/ranch-service.js";
import { openRanchPanel, type OpenRanchPanelParams } from "../src/tui/panel-host.js";
import { renderRanchPanel, type PanelHitMap } from "../src/tui/panel-render.js";
import type { RanchPanelState } from "../src/tui/panel-state.js";
import type { PodLogsRequest, PodLogsResult } from "../src/types.js";

interface TestPanel {
  state: RanchPanelState;
  handleInput(data: string): void;
  handleMouse(event: { type: "click"; button: "left"; x: number; y: number }): { handled: boolean };
  render(width: number): string[];
  dispose(): void;
}

async function withPanel(check: (panel: TestPanel, service: RanchService) => Promise<void> | void) {
  const agentDir = "/tmp/nonexistent-tea-rancher-interactions";
  const env = { TEA_RANCHER_DEMO: "1" };
  const service = new RanchService({ agentDir, env });
  const poller = new RanchPoller({ service });
  const custom = async (factory: (...args: unknown[]) => TestPanel) => {
    const panel = factory({ requestRender() {}, terminal: { rows: 16 } }, {}, {}, () => {});
    try {
      await vi.waitFor(() => expect(panel.state.snapshot?.cluster.id).toBe("demo-prod"));
      await check(panel, service);
    } finally {
      panel.dispose();
    }
    return null;
  };
  await openRanchPanel({
    agentDir, env, service, poller, syncToolsActive() {},
    pi: {} as OpenRanchPanelParams["pi"],
    ctx: { hasUI: true, ui: { custom } } as unknown as OpenRanchPanelParams["ctx"],
  });
}

function press(panel: TestPanel, ...keys: string[]) {
  for (const key of keys) panel.handleInput(key);
}

function response(req: PodLogsRequest, lines: string[]): PodLogsResult {
  return { ...req, lines, container: req.container!, previous: !!req.previous, truncated: false };
}

describe("Pixel Ranch panel interactions", () => {
  it("keeps all tabs clickable, the cluster identifiable, and the scene stable during notices", () =>
    withPanel((panel) => {
      const { state } = panel;
      const before = panel.render(40);
      press(panel, "!");
      let hits!: PanelHitMap;
      const lines = renderRanchPanel(state, 40, undefined, {
        terminalRows: 16, onHitMap: (map) => { hits = map; },
      });
      expect(lines).toHaveLength(before.length);
      expect(lines.length).toBeLessThanOrEqual(16);
      expect(lines[1]).toContain("[DEMO] prod-meadow");
      expect(lines.join("\n")).toContain("CrashLoopBackOff");
      expect(hits.tabHits.map((h) => h.value)).toEqual(["ranch", "herd", "events", "connect"]);
      const connect = hits.tabHits[3]!;
      const tabs = lines[connect.y]!;
      expect(visibleWidth(tabs.slice(0, tabs.indexOf("4 连接")))).toBe(connect.xStart + 1);
      expect(connect.xEnd).toBeLessThan(40);
      expect(state.expireNoticeIfNeeded(Number.MAX_SAFE_INTEGER)).toBe(true);
      expect(panel.render(40)).toHaveLength(lines.length);
      press(panel, "?");
      for (const width of [40, 80, 100, 120]) {
        const help = panel.render(width);
        expect(help.join("\n")).toContain("p 前次日志");
        expect(help.join("\n")).not.toContain("…");
        expect(help.length).toBeLessThanOrEqual(16);
      }
    }));

  it("shows the failing pod and its cause at 40 columns and opens the clicked warning instead", () =>
    withPanel((panel) => {
      press(panel, "!");
      const { state } = panel;
      const lines = panel.render(40);
      expect(lines.join("\n")).toContain(state.currentPod!.name);
      expect(lines.join("\n")).toContain("CrashLoopBackOff");
      expect(lines.join("\n")).toContain("OOMKilled");
      let map!: PanelHitMap;
      renderRanchPanel(state, 40, undefined, { terminalRows: 16, onHitMap: (hits) => { map = hits; } });
      const warning = map.animalHits.find((hit) => hit.pod.health === "warning")!;
      const click = () => panel.handleMouse({
        type: "click", button: "left", x: warning.xEnd, y: map.canvasOffsetY + warning.yRowStart + 1,
      });
      expect(click().handled).toBe(true);
      expect(state.currentPod).toBe(warning.pod);
      expect(panel.render(40).join("\n")).toContain("HighRestarts");
      expect(click().handled).toBe(true);
      expect(state.inspector).toMatchObject({ kind: "pod", pod: warning.pod });
    }));

  it.each(["pods", "workloads"])("previews and cancels %s searches without losing the selection", (view) =>
    withPanel((panel) => {
      press(panel, "2");
      if (view === "workloads") press(panel, "w");
      press(panel, "/", "shop", "\r", "\x1b[B");
      const selected = () => panel.render(100).find((line) => line.startsWith("▸"));
      const initial = selected();
      expect(initial).toContain("shop/");
      press(panel, "/", "\x15", "\x1b[200~" + "宽".repeat(32) + "tail🐄\x1b[201~", "\x7f");
      expect(panel.render(40).join("\n")).toContain("tail▌");
      expect(panel.render(40).join("\n")).toContain("暂无结果");
      panel.state.clampAllSelections();
      press(panel, "\x1b");
      expect(selected()).toBe(initial);
      expect(panel.state.herdFilter).toBe("shop");
      press(panel, "/", "\x15", "postgres");
      expect(selected()).toContain("postgres");
      press(panel, "\r");
      expect(selected()).toContain("postgres");
      expect(panel.render(40).join("\n")).toContain("/postgres");
      press(panel, "/", "-missing", "\r");
      expect(panel.render(40).join("\n")).toContain("按 / 修改或清空搜索");
      press(panel, "/", "\x15", "\r");
      expect(panel.state.herdFilter).toBe("");
    }));

  it("bounds short views and keeps prior termination details visible even with many events", () =>
    withPanel(({ state }) => {
      const snapshot = state.snapshot!;
      const pod = snapshot.allPods.find((p) => p.health === "error")!;
      const event = snapshot.events.find((e) => e.involvedName === pod.name)!;
      state.snapshot = { ...snapshot, events: Array(30).fill(event) };
      state.setNotice("刷新完成");
      for (const terminalRows of [12, 13, 14, 15, 16]) {
        for (const width of [40, 60, 80]) {
          const render = () => renderRanchPanel(state, width, undefined, { terminalRows });
          for (const tab of ["ranch", "herd", "events", "connect"] as const) {
            state.switchTab(tab);
            expect(render().length).toBeLessThanOrEqual(terminalRows);
          }
          state.openPodInspector(pod);
          const lines = render();
          expect(lines.length).toBeLessThanOrEqual(terminalRows);
          expect(lines.join("\n")).toContain("prev:OOMKilled");
          expect(lines.join("\n")).toContain("关联事件 (30)");
        }
      }
    }));

  it("keeps container names ahead of verbose scroll counters on narrow screens", () =>
    withPanel(({ state }) => {
      const pod = state.snapshot!.allPods.find((p) => p.containers.length > 1)!;
      const containers = ["sidecar-metrics", "sidecar-proxy"].map((name) => ({ ...pod.containers[0]!, name }));
      state.openPodInspector({ ...pod, containers }, "logs");
      for (const { name } of containers) {
        if (state.inspector?.kind !== "pod") throw new Error("expected pod inspector");
        const req = { clusterId: "demo-prod", namespace: pod.namespace, podName: pod.name, container: name };
        state.inspector.logs = { ...response(req, Array(1100).fill("row")), truncated: true };
        const lines = renderRanchPanel(state, 40, undefined, { terminalRows: 16 });
        expect(lines.find((line) => line.includes("已截断"))).toContain(name);
        state.cycleContainer();
      }
    }));

  it("loads the highlighted container's logs after switching in the overview", () =>
    withPanel(async (panel, service) => {
      const getLogs = vi.spyOn(service, "getPodLogs").mockImplementation(async (req) =>
        response(req, [`output of ${req.container}`]));
      press(panel, "2", "/", "postgres", "\r", "g");
      await vi.waitFor(() => expect(panel.render(40).join("\n")).toContain("output of postgres"));
      press(panel, "l", "c");
      expect(panel.render(40).find((line) => line.startsWith("▸"))).toContain("pg-exporter");
      press(panel, "l");
      expect(panel.render(40).join("\n")).not.toContain("output of postgres");
      await vi.waitFor(() => expect(panel.render(40).join("\n")).toContain("output of pg-exporter"));
      expect(getLogs).toHaveBeenCalledTimes(2);
    }));

  it("keeps the selected container visible across refreshes and drops logs if it disappears", () =>
    withPanel(async (panel) => {
      const { state } = panel;
      const snapshot = state.snapshot!;
      const pod = snapshot.allPods.find((p) => p.containers.length > 1)!;
      const sidecar = pod.containers[1]!;
      const containers = Array.from({ length: 6 }, (_, i) => ({ ...sidecar, name: `sidecar-${i}` }));
      state.openPodInspector({ ...pod, containers });
      press(panel, "c", "c", "c", "c", "c");
      const selected = () => panel.render(40).find((line) => line.startsWith("▸"));
      expect(selected()).toContain("sidecar-5");
      state.snapshot = { ...snapshot, allPods: [{ ...pod, containers: [...containers].reverse() }] };
      state.clampAllSelections();
      expect(selected()).toContain("sidecar-5");
      press(panel, "l");
      await vi.waitFor(() => expect(panel.render(80).join("\n")).toContain("heartbeat"));
      state.snapshot = snapshot;
      state.clampAllSelections();
      expect(selected()).toContain("postgres");
      expect(panel.render(80).join("\n")).not.toContain("heartbeat");
    }));

  it("discards late responses even while the new container is still in overview", () =>
    withPanel(async (panel, service) => {
      let finish!: () => void;
      vi.spyOn(service, "getPodLogs").mockImplementationOnce((req) => new Promise((resolve) => {
        finish = () => resolve(response(req, ["old container output"]));
      }));
      press(panel, "2", "/", "postgres", "\r", "g", "l", "c");
      finish();
      await Promise.resolve();
      press(panel, "l");
      await vi.waitFor(() => expect(panel.render(80).join("\n")).toContain("heartbeat"));
      expect(panel.render(80).join("\n")).not.toContain("old container output");
    }));

  it("distinguishes empty, failed and truncated log reads across retries", () =>
    withPanel(async (panel, service) => {
      vi.spyOn(service, "getPodLogs")
        .mockImplementationOnce(async (req) => response(req, []))
        .mockRejectedValueOnce(new Error("no previous instance"))
        .mockImplementationOnce(async (req) => ({ ...response(req, ["recovered"]), truncated: true }));
      press(panel, "!", "g");
      const screen = () => panel.render(40).join("\n");
      await vi.waitFor(() => expect(screen()).toContain("暂无日志输出"));
      press(panel, "p");
      expect(screen()).toContain("正在拉取");
      await vi.waitFor(() => expect(screen()).toContain("no previous instance"));
      expect(screen()).toContain("r 重试");
      press(panel, "r");
      await vi.waitFor(() => expect(screen()).toContain("recovered"));
      expect(screen()).toContain("已截断");
      expect(screen()).toContain("前次日志");
      expect(screen()).not.toContain("no previous instance");
    }));

  it("wraps long log lines, follows the tail on resize and pages without skipping rows", () =>
    withPanel(async (panel, service) => {
      const entries = Array.from({ length: 14 }, (_, i) => `entry ${i}`);
      vi.spyOn(service, "getPodLogs").mockImplementation(async (req) =>
        response(req, [...entries, `ERROR ${"内存".repeat(22)} OOMKilled`]));
      press(panel, "!", "g");
      await vi.waitFor(() => expect(panel.render(100).join("\n")).toContain("OOMKilled"));
      const tail = panel.render(40);
      expect(tail.length).toBeLessThanOrEqual(16);
      for (const line of tail) expect(visibleWidth(line)).toBeLessThanOrEqual(40);
      expect(tail.join("\n")).toContain("OOMKilled");
      expect(tail.join("\n")).toContain("↳");
      const first = Number(tail.find((line) => line.includes("entry "))!.trim().split(" ")[1]);
      press(panel, "\x1b[5~");
      const previous = panel.render(40).filter((line) => line.includes("entry "));
      expect(previous.at(-1)?.trim()).toBe(`entry ${first - 1}`);
      press(panel, "\x1b[6~");
      expect(panel.render(40)).toEqual(tail);
    }));
});
