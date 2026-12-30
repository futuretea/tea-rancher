import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ALL_RANCHER_TOOLS, TOOL_INSPECT, TOOL_LOGS, TOOL_OVERVIEW } from "../src/constants.js";
import { registerTeaRancherExtension } from "../src/index.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "tea-rancher-ext-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function createMockPi() {
  const tools = new Map<string, any>();
  const commands = new Map<string, any>();
  const handlers = new Map<string, Array<(...args: any[]) => any>>();
  const sentMessages: Array<{ msg: string; opts?: unknown }> = [];
  let activeTools: string[] = ["read", "bash"];

  const pi: any = {
    registerTool(tool: any) {
      tools.set(tool.name, tool);
    },
    registerCommand(name: string, cmd: any) {
      commands.set(name, cmd);
    },
    on(event: string, fn: (...args: any[]) => any) {
      const list = handlers.get(event) ?? [];
      list.push(fn);
      handlers.set(event, list);
    },
    getActiveTools() {
      return [...activeTools];
    },
    setActiveTools(next: string[]) {
      activeTools = [...next];
    },
    sendUserMessage(msg: string, opts?: unknown) {
      sentMessages.push({ msg, opts });
    },
  };

  return { pi, tools, commands, handlers, sentMessages, getActive: () => activeTools };
}

describe("tea-rancher extension lifecycle, strict read-only tools & commands", () => {
  it("registers strictly read-only tools inactive by default and cleans up on shutdown", async () => {
    const dir = makeTempDir();
    const mock = createMockPi();
    registerTeaRancherExtension(mock.pi, { agentDir: dir, env: {} });

    expect([...mock.tools.keys()].sort()).toEqual([...ALL_RANCHER_TOOLS].sort());
    for (const tool of mock.tools.values()) {
      expect(tool.annotations?.readOnlyHint).toBe(true);
      expect(tool.defaultActive).toBe(false);
    }

    const notifications: string[] = [];
    const widgetCalls: Array<{ key: string; mounted: boolean }> = [];
    const ctx: any = {
      hasUI: true,
      ui: {
        notify: (msg: string) => notifications.push(msg),
        setStatus: vi.fn(),
        setWidget: (key: string, content: unknown) => {
          widgetCalls.push({ key, mounted: content !== undefined });
        },
      },
    };

    // Unconfigured session_start keeps tools inactive (zero prompt tokens)
    for (const fn of mock.handlers.get("session_start") ?? []) fn({}, ctx);
    expect(mock.getActive()).toEqual(["read", "bash"]);

    // `/rancher demo on` activates read-only tools
    const cmd = mock.commands.get("rancher");
    expect(cmd).toBeDefined();
    expect(cmd.getArgumentCompletions("de")?.[0]?.value).toBe("demo");

    await cmd.handler("demo on", ctx);
    expect(mock.getActive()).toEqual(expect.arrayContaining([...ALL_RANCHER_TOOLS]));

    // Execute all 3 strictly read-only tools against Demo Ranch
    const ov = await mock.tools.get(TOOL_OVERVIEW).execute("1", { action: "pasture" });
    expect(ov.isError).toBeUndefined();
    expect(ov.content[0].text).toContain("prod-meadow");
    expect(ov.content[0].text).toContain("payment-worker-7c9d8f-x4k2p");

    const insp = await mock.tools.get(TOOL_INSPECT).execute("2", {
      kind: "pod",
      namespace: "shop",
      name: "payment-worker-7c9d8f-x4k2p",
    });
    expect(insp.isError).toBeUndefined();
    expect(insp.content[0].text).toContain("CrashLoopBackOff");
    expect(insp.content[0].text).toContain("OOMKilled");

    const logs = await mock.tools.get(TOOL_LOGS).execute("3", {
      namespace: "shop",
      pod: "payment-worker-7c9d8f-x4k2p",
      previous: true,
    });
    expect(logs.isError).toBeUndefined();
    expect(logs.content[0].text).toContain("BATCH_PRELOAD=true");

    // Mount dock and verify shutdown cleanly unmounts it
    await cmd.handler("dock on", ctx);
    expect(widgetCalls.some((c) => c.mounted)).toBe(true);

    for (const fn of mock.handlers.get("session_shutdown") ?? []) fn({}, ctx);
    expect(widgetCalls[widgetCalls.length - 1]?.mounted).toBe(false);
  });

  it("opens interactive pixel ranch panel and hands off AI diagnosis via 'a'", async () => {
    const dir = makeTempDir();
    const mock = createMockPi();
    registerTeaRancherExtension(mock.pi, { agentDir: dir, env: { TEA_RANCHER_DEMO: "1" } });

    const ctx: any = {
      hasUI: true,
      ui: {
        notify: vi.fn(),
        setStatus: vi.fn(),
        setWidget: vi.fn(),
        custom: async (factory: any) => {
          return await new Promise((resolve) => {
            const comp = factory(
              { requestRender: () => {}, terminal: { rows: 32 } },
              {},
              {},
              (result: unknown) => resolve(result),
            );
            expect(comp.capturesViewportInput).toBe(true);
            setTimeout(() => {
              const lines = comp.render(100);
              expect(lines.length).toBeGreaterThan(8);
              comp.handleInput("a");
            }, 30);
          });
        },
      },
    };

    const cmd = mock.commands.get("rancher");
    await cmd.handler("", ctx);

    expect(mock.sentMessages).toHaveLength(1);
    expect(mock.sentMessages[0]!.msg).toContain("prod-meadow");
    expect(mock.sentMessages[0]!.msg).toContain("只读 Rancher 工具");
    expect(mock.sentMessages[0]!.opts).toBeUndefined();
  });

  it("uses followUp delivery when streaming, respects RPC mode fallback, and closes panel on session_tree", async () => {
    const dir = makeTempDir();
    const mock = createMockPi();
    registerTeaRancherExtension(mock.pi, { agentDir: dir, env: { TEA_RANCHER_DEMO: "1" } });
    const cmd = mock.commands.get("rancher");

    // 1. Streaming session (`isIdle() === false`) sends followUp
    const streamingCtx: any = {
      hasUI: true,
      mode: "tui",
      isIdle: () => false,
      ui: {
        notify: vi.fn(),
        setStatus: vi.fn(),
        setWidget: vi.fn(),
        custom: async (factory: any) =>
          await new Promise((resolve) => {
            const comp = factory({ requestRender: () => {}, terminal: { rows: 28 } }, {}, {}, resolve);
            setTimeout(() => comp.handleInput("a"), 25);
          }),
      },
    };
    await cmd.handler("", streamingCtx);
    expect(mock.sentMessages).toHaveLength(1);
    expect(mock.sentMessages[0]!.opts).toEqual({ deliverAs: "followUp" });

    // 2. RPC mode (`mode: "rpc"`) falls back to text summary instead of invoking no-op ui.custom
    const rpcNotes: string[] = [];
    const rpcCustom = vi.fn();
    const rpcCtx: any = {
      hasUI: true,
      mode: "rpc",
      ui: {
        notify: (m: string) => rpcNotes.push(m),
        setStatus: vi.fn(),
        setWidget: vi.fn(),
        custom: rpcCustom,
      },
    };
    await cmd.handler("", rpcCtx);
    expect(rpcCustom).not.toHaveBeenCalled();
    expect(rpcNotes.some((n) => n.includes("prod-meadow"))).toBe(true);

    // 3. `session_tree` closes an open panel cleanly without sending stale diagnose prompt
    let resolvedViaTree = false;
    const treeCtx: any = {
      hasUI: true,
      mode: "tui",
      ui: {
        notify: vi.fn(),
        setStatus: vi.fn(),
        setWidget: vi.fn(),
        custom: async (factory: any) =>
          await new Promise((resolve) => {
            factory({ requestRender: () => {}, terminal: { rows: 28 } }, {}, {}, (res: unknown) => {
              resolvedViaTree = true;
              resolve(res);
            });
            setTimeout(() => {
              for (const fn of mock.handlers.get("session_tree") ?? []) fn({}, treeCtx);
            }, 20);
          }),
      },
    };
    await cmd.handler("", treeCtx);
    expect(resolvedViaTree).toBe(true);
    expect(mock.sentMessages).toHaveLength(1);
  });
});
