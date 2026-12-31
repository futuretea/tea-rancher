import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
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

  it("reports passive demo fallback, AI tool activation state, default cluster, and actionable CLI errors", async () => {
    const dir = makeTempDir();
    const mock = createMockPi();
    registerTeaRancherExtension(mock.pi, { agentDir: dir, env: {} });

    const notifications: Array<{ msg: string; tone?: string }> = [];
    const ctx: any = {
      hasUI: true,
      ui: {
        notify: (msg: string, tone?: string) => notifications.push({ msg, tone }),
        setStatus: vi.fn(),
        setWidget: vi.fn(),
        input: async () => "",
      },
    };
    const cmd = mock.commands.get("rancher");

    for (const fn of mock.handlers.get("session_start") ?? []) fn({}, ctx);

    // Unconfigured status clearly shows passive Demo fallback and silent AI tools
    await cmd.handler("status", ctx);
    expect(notifications.at(-1)?.msg).toContain("未配置自动回退");
    expect(notifications.at(-1)?.msg).toContain("静默");

    // Enabling Demo switches status to forced Demo with active AI tools
    await cmd.handler("demo on", ctx);
    await cmd.handler("status", ctx);
    expect(notifications.at(-1)?.msg).toContain("强制模拟");
    expect(notifications.at(-1)?.msg).toContain("已激活");

    // Disabling forced Demo while unconfigured explicitly notes fallback to Demo
    await cmd.handler("demo off", ctx);
    expect(notifications.at(-1)?.msg).toContain("自动回退");
    await cmd.handler("status", ctx);
    expect(notifications.at(-1)?.msg).toContain("未配置自动回退");
    expect(notifications.at(-1)?.msg).toContain("静默");

    // Empty token connect explicitly states config is unchanged and mentions env vars
    await cmd.handler("connect https://rancher.example.com", ctx);
    expect(notifications.at(-1)?.msg).toContain("未修改");
    expect(notifications.at(-1)?.msg).toContain("TEA_RANCHER_TOKEN_FILE");

    // Invalid cluster use lists `name (id)`
    await cmd.handler("use nonexistent", ctx);
    expect(notifications.at(-1)?.msg).toContain("prod-meadow (demo-prod)");

    // Clusters output marks the effective default cluster
    await cmd.handler("clusters", ctx);
    expect(notifications.at(-1)?.msg).toContain("prod-meadow (id=demo-prod) [默认]");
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

describe("scope command", () => {
  it("completes scope and never opens a global snapshot for invalid or non-interactive scope", async () => {
    const mock = createMockPi();
    const httpGet = vi.fn();
    registerTeaRancherExtension(mock.pi, { agentDir: makeTempDir(), env: {}, httpGet });
    const cmd = mock.commands.get("rancher");
    const ui = { notify: vi.fn(), custom: vi.fn() };
    await cmd.handler("scope shop", { mode: "rpc", hasUI: true, ui });
    expect(ui.notify).toHaveBeenCalledWith(expect.stringContaining("TUI"), "warning");
    for (const input of ["scope ../ns", "scope shop bad%2fpod", "scope shop pod extra"]) {
      await cmd.handler(input, { mode: "tui", hasUI: true, ui });
    }
    expect(ui.notify).toHaveBeenCalledTimes(4);
    expect(cmd.getArgumentCompletions("sco")[0].value).toBe("scope");
    expect(ui.custom).not.toHaveBeenCalled();
    expect(httpGet).not.toHaveBeenCalled();
  });

  it.each(["missing", "named", "redirect", "denied"])("honors live discovery and directory errors: %s", async (mode) => {
    const agentDir = makeTempDir();
    const mock = createMockPi();
    const paths: string[] = [];
    const defaultClusterId = mode === "missing" ? "missing" : "test";
    writeFileSync(join(agentDir, "tea-rancher.json"), JSON.stringify({ defaultClusterId }));
    registerTeaRancherExtension(mock.pi, {
      agentDir, env: { TEA_RANCHER_URL: "https://example.invalid", TEA_RANCHER_TOKEN: "fixture-only" },
      httpGet: async ({ url }) => {
        const path = new URL(url).pathname;
        paths.push(path);
        if (path === "/v3/clusters") return { status: 200, body: JSON.stringify({ data: [
          { id: "c-wrong", name: "c-right" }, { id: "c-right", name: "test" },
        ] }) };
        return { status: mode === "redirect" ? 302 : mode === "denied" ? 403 : 200,
          body: JSON.stringify({ items: [{ metadata: { name: "empty-ns", uid: "empty" } }] }) };
      },
    });
    const ctx = { hasUI: true, mode: "tui", ui: {
      setWidget: vi.fn(), setStatus: vi.fn(), notify: vi.fn(),
      custom: async (factory: any) => {
        const panel = factory({ terminal: { rows: 12 }, requestRender() {} }, {}, {}, () => {});
        const expected = mode === "missing" ? "默认集群不可用" : mode === "redirect" ? "302" : mode === "denied" ? "403" : "empty-ns";
        await vi.waitFor(() => expect(panel.render(40).join("\n")).toContain(expected));
        if (mode === "denied") expect(panel.render(40).join("\n")).toContain("/rancher scope <namespace>");
        panel.handleInput("\x1b");
      },
    } };
    await mock.commands.get("rancher").handler("scope", ctx);
    expect(paths).toEqual(mode === "missing" ? ["/v3/clusters"] : ["/v3/clusters", "/k8s/clusters/c-right/api/v1/namespaces"]);
  });

  it("keeps the Dock isolated and closes an in-flight scope on session switch", async () => {
    const mock = createMockPi();
    const mounts: boolean[] = [];
    let panel: any;
    const ctx: any = { hasUI: true, mode: "tui", ui: {
      notify: vi.fn(), setStatus: vi.fn(),
      setWidget: (_key: string, value: unknown) => mounts.push(value !== undefined),
      custom: vi.fn((factory) => new Promise((resolve) => {
        panel = factory({ terminal: { rows: 16 }, requestRender() {} }, {}, {}, resolve);
      })),
    } };
    registerTeaRancherExtension(mock.pi, { agentDir: makeTempDir(), env: { TEA_RANCHER_DEMO: "1" } });
    const cmd = mock.commands.get("rancher");
    await cmd.handler("dock on", ctx);
    const open = cmd.handler("scope shop", ctx);
    await vi.waitFor(() => expect(panel.render(80).join("\n")).toContain("payment-worker"));
    await cmd.handler("", ctx);
    expect(ctx.ui.custom).toHaveBeenCalledTimes(1);
    expect(mounts.at(-1)).toBe(false);
    panel.handleInput("\x1b");
    await open;
    expect(mounts.at(-1)).toBe(true);
    const pending = cmd.handler("scope", ctx);
    for (const fn of mock.handlers.get("session_tree") ?? []) fn({}, ctx);
    await pending;
    expect(panel.render(80)).toEqual([]);
    expect(mock.sentMessages).toEqual([]);
    for (const fn of mock.handlers.get("session_shutdown") ?? []) fn({}, ctx);
  });

  it.each([false, true])("scope-handoff respects session invalidation before delivery (switch=%s)", async (switchSession) => {
    const mock = createMockPi();
    registerTeaRancherExtension(mock.pi, { agentDir: makeTempDir(), env: { TEA_RANCHER_DEMO: "1" } });
    const ctx: any = { hasUI: true, mode: "tui", isIdle: () => false, ui: {
      notify: vi.fn(), setWidget: vi.fn(), setStatus: vi.fn(),
      custom: async (factory: any) => {
        let result: unknown;
        const component = factory({ terminal: { rows: 30 }, requestRender() {} }, {}, {}, (value: unknown) => { result = value; });
        await vi.waitFor(() => expect(component.render(100).join("\n")).toContain("OOMKilled"));
        component.handleInput("a");
        if (switchSession) for (const fn of mock.handlers.get("session_tree") ?? []) fn({}, ctx);
        return result;
      },
    } };
    await mock.commands.get("rancher").handler("scope shop payment-worker-7c9d8f-x4k2p", ctx);
    expect(mock.sentMessages).toHaveLength(switchSession ? 0 : 1);
    if (!switchSession) {
      expect(mock.sentMessages[0]!.opts).toEqual({ deliverAs: "followUp" });
      expect(mock.sentMessages[0]!.msg).toContain("DEMO");
      expect(mock.sentMessages[0]!.msg).toContain("OOMKilled");
    }
  });
});
