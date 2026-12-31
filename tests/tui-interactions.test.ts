import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { visibleWidth } from "@earendil-works/pi-tui";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readTeaRancherConfig, writeTeaRancherConfig } from "../src/config.js";
import { RanchPoller } from "../src/ranch-poller.js";
import { RanchService } from "../src/ranch-service.js";
import { openRanchPanel, type OpenRanchPanelParams } from "../src/tui/panel-host.js";
import { renderRanchPanel, type PanelHitMap } from "../src/tui/panel-render.js";
import type { RanchPanelState } from "../src/tui/panel-state.js";
import type { PodLogsRequest, PodLogsResult } from "../src/types.js";

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "tea-rancher-tui-int-"));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

interface TestPanel {
  state: RanchPanelState;
  handleInput(data: string): void;
  handleMouse(event: { type: "click"; button: "left" | "right"; x: number; y: number } | { type: "wheel"; wheelDelta: number }): { handled: boolean };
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

  it("requires 2-step confirmation for TLS insecure (above errors, non-expiring, mouse-safe, env-locked)", async () => {
    const dir = makeTempDir();
    await writeTeaRancherConfig(dir, {
      serverUrl: "https://rancher.example.com",
      token: "token-abc12:secretvalue999",
      tlsInsecure: false,
      demoMode: true,
    });
    const service = new RanchService({ agentDir: dir, env: {} });
    const poller = new RanchPoller({ service });
    let closed = false;

    const custom = async (factory: (...args: unknown[]) => TestPanel) => {
      const panel = factory({ requestRender() {}, terminal: { rows: 24 } }, {}, {}, () => {
        closed = true;
      });
      try {
        await vi.waitFor(() => expect(panel.state.snapshot?.cluster.id).toBe("demo-prod"));
        press(panel, "4");
        panel.state.error = "self-signed certificate in certificate chain";
        // Single 'k' enters pendingConfirm without persisting and overrides error banner
        press(panel, "k");
        expect(readTeaRancherConfig(dir, {}).tlsInsecure).toBe(false);
        expect(panel.state.expireNoticeIfNeeded(Number.MAX_SAFE_INTEGER)).toBe(false);
        let screen = panel.render(100).join("\n");
        expect(screen).toContain("确认跳过 TLS");
        expect(screen).toContain("y/Enter");

        // Esc cancels confirmation WITHOUT closing panel or persisting
        press(panel, "\x1b");
        expect(closed).toBe(false);
        expect(readTeaRancherConfig(dir, {}).tlsInsecure).toBe(false);

        // Mouse click on cluster row clears pendingConfirm so Enter does NOT persist TLS
        press(panel, "k");
        let hits!: PanelHitMap;
        renderRanchPanel(panel.state, 100, undefined, { terminalRows: 24, onHitMap: (m) => { hits = m; } });
        const firstRowY = [...hits.rowMap.keys()][0]!;
        panel.handleMouse({ type: "click", button: "left", x: 4, y: firstRowY });
        press(panel, "\r");
        await new Promise((r) => setTimeout(r, 20));
        expect(readTeaRancherConfig(dir, {}).tlsInsecure).toBe(false);

        // Mouse wheel also clears pendingConfirm so subsequent Enter does NOT persist TLS
        press(panel, "4", "k");
        panel.handleMouse({ type: "wheel", wheelDelta: 1 });
        press(panel, "\r");
        await new Promise((r) => setTimeout(r, 20));
        expect(readTeaRancherConfig(dir, {}).tlsInsecure).toBe(false);

        // Confirming with k + y persists tlsInsecure=true; subsequent k restores strict TLS in 1 step
        press(panel, "4", "k", "y");
        await vi.waitFor(() => expect(readTeaRancherConfig(dir, {}).tlsInsecure).toBe(true));
        press(panel, "k");
        await vi.waitFor(() => expect(readTeaRancherConfig(dir, {}).tlsInsecure).toBe(false));
      } finally {
        panel.dispose();
      }
      return null;
    };

    await openRanchPanel({
      agentDir: dir, env: {}, service, poller, syncToolsActive() {},
      pi: {} as OpenRanchPanelParams["pi"],
      ctx: { hasUI: true, ui: { custom } } as unknown as OpenRanchPanelParams["ctx"],
    });

    // Bidirectional env lock (both true and false) stays visible even when state.error is non-empty
    for (const envVal of ["true", "false"] as const) {
      const envLocked = { TEA_RANCHER_TLS_INSECURE: envVal, TEA_RANCHER_DEMO: "1" };
      const envService = new RanchService({ agentDir: dir, env: envLocked });
      const envPoller = new RanchPoller({ service: envService });
      await openRanchPanel({
        agentDir: dir, env: envLocked, service: envService, poller: envPoller, syncToolsActive() {},
        pi: {} as OpenRanchPanelParams["pi"],
        ctx: {
          hasUI: true,
          ui: {
            custom: async (factory: (...args: unknown[]) => TestPanel) => {
              const panel = factory({ requestRender() {}, terminal: { rows: 24 } }, {}, {}, () => {});
              try {
                await vi.waitFor(() => expect(panel.state.snapshot).not.toBeNull());
                press(panel, "4");
                panel.state.error = "TLS handshake failed";
                press(panel, "k");
                expect(panel.render(100).join("\n")).toContain("环境变量");
                expect(readTeaRancherConfig(dir, {}).tlsInsecure).toBe(false);
              } finally {
                panel.dispose();
              }
              return null;
            },
          },
        } as unknown as OpenRanchPanelParams["ctx"],
      });
    }
  });

  it("confirms Connect tab credential clear (x), stops poller without restarting, preserves notices, and deactivates tools", async () => {
    const dir = makeTempDir();
    await writeTeaRancherConfig(dir, {
      serverUrl: "https://rancher.example.com",
      token: "token-abc12:secretvalue999",
      defaultClusterId: "demo-prod",
      dockEnabled: true,
      demoMode: false,
    });
    const service = new RanchService({ agentDir: dir, env: {} });
    const poller = new RanchPoller({ service });
    poller.start("demo-prod");
    const syncSpy = vi.fn();

    await openRanchPanel({
      agentDir: dir, env: {}, service, poller, syncToolsActive: syncSpy,
      pi: {} as OpenRanchPanelParams["pi"],
      ctx: {
        hasUI: true,
        ui: {
          custom: async (factory: (...args: unknown[]) => TestPanel) => {
            const panel = factory({ requestRender() {}, terminal: { rows: 24 } }, {}, {}, () => {});
            try {
              press(panel, "4", "x", "\x1b");
              expect(readTeaRancherConfig(dir, {}).token).toBe("token-abc12:secretvalue999");

              press(panel, "x", "y");
              await vi.waitFor(() => expect(readTeaRancherConfig(dir, {}).token).toBeUndefined());
              await vi.waitFor(() => expect(panel.state.snapshot?.cluster.id).toBe("demo-prod"));
              expect(poller.getState().active).toBe(false);
              expect(syncSpy).toHaveBeenCalledWith(false);
              expect(panel.render(100).join("\n")).toContain("已清除本地保存的 Rancher 连接配置与凭证");
            } finally {
              panel.dispose();
            }
            return null;
          },
        },
      } as unknown as OpenRanchPanelParams["ctx"],
    });

    // When env credentials remain active after clearing local config, reload must NOT overwrite the env-active warning
    const envDir = makeTempDir();
    await writeTeaRancherConfig(envDir, {
      serverUrl: "https://stored.invalid",
      token: "token-stored:secret1111",
    });
    const liveEnv = { TEA_RANCHER_URL: "https://env.invalid", TEA_RANCHER_TOKEN: "token-env:secret2222" };
    const envSvc = new RanchService({
      agentDir: envDir,
      env: liveEnv,
      httpGet: async ({ url }) => {
        const p = new URL(url).pathname;
        if (p === "/v3/clusters") return { status: 200, body: JSON.stringify({ data: [{ id: "c-env", name: "env-cluster", state: "active" }] }) };
        return { status: 200, body: JSON.stringify({ items: [] }) };
      },
    });
    const envPoller = new RanchPoller({ service: envSvc });
    await openRanchPanel({
      agentDir: envDir, env: liveEnv, service: envSvc, poller: envPoller, syncToolsActive() {},
      pi: {} as OpenRanchPanelParams["pi"],
      ctx: {
        hasUI: true,
        ui: {
          custom: async (factory: (...args: unknown[]) => TestPanel) => {
            const panel = factory({ requestRender() {}, terminal: { rows: 24 } }, {}, {}, () => {});
            try {
              await vi.waitFor(() => expect(panel.state.snapshot?.cluster.id).toBe("c-env"));
              press(panel, "4", "x", "y");
              await vi.waitFor(() => expect(readTeaRancherConfig(envDir, {}).token).toBeUndefined());
              await vi.waitFor(() => expect(panel.state.loading).toBe(false));
              const rendered = panel.render(100).join("\n");
              expect(rendered).toContain("环境变量");
              expect(rendered).not.toContain("已刷新牧场");
            } finally {
              panel.dispose();
            }
            return null;
          },
        },
      } as unknown as OpenRanchPanelParams["ctx"],
    });

    // Corrupt JSON config must fail safely AND display error notice even when state.error is already set
    const badDir = makeTempDir();
    const corruptPath = join(badDir, "tea-rancher.json");
    writeFileSync(corruptPath, "{ invalid", { mode: 0o600 });
    const badSvc = new RanchService({ agentDir: badDir, env: { TEA_RANCHER_DEMO: "1" } });
    const badPoller = new RanchPoller({ service: badSvc });
    await openRanchPanel({
      agentDir: badDir, env: { TEA_RANCHER_DEMO: "1" }, service: badSvc, poller: badPoller, syncToolsActive() {},
      pi: {} as OpenRanchPanelParams["pi"],
      ctx: {
        hasUI: true,
        ui: {
          custom: async (factory: (...args: unknown[]) => TestPanel) => {
            const panel = factory({ requestRender() {}, terminal: { rows: 24 } }, {}, {}, () => {});
            try {
              await vi.waitFor(() => expect(panel.state.snapshot?.cluster.id).toBe("demo-prod"));
              press(panel, "4");
              panel.state.error = "previous network error";
              press(panel, "x", "y");
              await vi.waitFor(() => expect(panel.render(100).join("\n")).toContain("清除凭证失败"));
            } finally {
              panel.dispose();
            }
            return null;
          },
        },
      } as unknown as OpenRanchPanelParams["ctx"],
    });
  });

  it("supports hierarchical Esc from logs (reloading current logs after previous), 1-4 tab switching, g logs, and distinct alert counts", () =>
    withPanel(async (panel, service) => {
      const getLogs = vi.spyOn(service, "getPodLogs").mockImplementation(async (req) =>
        response(req, [req.previous ? "PREVIOUS_CRASH_LINE" : "CURRENT_LIVE_LINE"]));
      // Distinct 3 alert counts at 80 cols + Space pause animation label
      const wide80 = panel.render(80).join("\n");
      expect(wide80).toContain("2 牧群(2异常)");
      expect(wide80).toContain("3 告警(4事件)");
      expect(panel.render(120).join("\n")).toContain("暂停动画");

      press(panel, "!");
      expect(panel.render(100).join("\n")).toContain("待处理 1/3（异常+Pending）");

      press(panel, " ");
      expect(panel.render(120).join("\n")).toContain("续动动画");

      // Open Pod details -> g enters logs -> p loads previous -> Esc resets logs -> g reloads current logs (never stale previous)
      press(panel, "\r");
      expect(panel.state.inspector?.kind).toBe("pod");
      press(panel, "g");
      await vi.waitFor(() => expect(panel.render(80).join("\n")).toContain("CURRENT_LIVE_LINE"));
      expect(panel.render(80).join("\n")).toContain("当前日志");
      expect(panel.render(80).join("\n")).toContain("Esc 回详情");
      press(panel, "p");
      await vi.waitFor(() => expect(panel.render(80).join("\n")).toContain("PREVIOUS_CRASH_LINE"));
      expect(panel.render(80).join("\n")).toContain("前次日志");
      press(panel, "\x1b");
      expect(panel.state.inspector?.kind).toBe("pod");
      if (panel.state.inspector?.kind === "pod") {
        expect(panel.state.inspector.view).toBe("overview");
        expect(panel.state.inspector.previousLogs).toBe(false);
      }
      press(panel, "g");
      await vi.waitFor(() => expect(panel.render(80).join("\n")).toContain("CURRENT_LIVE_LINE"));
      expect(panel.render(80).join("\n")).toContain("当前日志");
      expect(panel.render(80).join("\n")).not.toContain("PREVIOUS_CRASH_LINE");
      expect(getLogs).toHaveBeenLastCalledWith(expect.objectContaining({ previous: false }), expect.anything());

      press(panel, "\x1b", "2");
      expect(panel.state.inspector).toBeNull();
      expect(panel.state.tab).toBe("herd");
    }));
});
