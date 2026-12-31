import { visibleWidth } from "@earendil-works/pi-tui";
import { describe, expect, it, vi } from "vitest";
import { registerTeaRancherExtension } from "../src/index.js";
import type { HttpGetImpl, HttpGetResponse } from "../src/rancher-http.js";

const esc = "\x1b", down = "\x1b[B", enter = "\r";
const reply = (data: unknown, status = 200) => ({ status, body: JSON.stringify(data) });
const list = (items: unknown[], next = "") => reply({ items, metadata: { continue: next } });
const ns = (name: string) => ({ metadata: { name, uid: name } });
function pod(name: string, uid = name, namespace = "shop") {
  return {
    apiVersion: "v1", kind: "Pod", metadata: { name, uid, namespace },
    spec: { nodeName: "worker-a", containers: [{ name: "app" }, { name: "proxy" }] },
    status: { phase: "Running" },
  };
}

function deferred() {
  let resolve!: (response: HttpGetResponse) => void;
  const promise = new Promise<HttpGetResponse>((done) => { resolve = done; });
  return { promise, resolve };
}

// Drive the registered command and the actual component, not private state.
function open(args: string, httpGet?: HttpGetImpl, height = 16) {
  const env: NodeJS.ProcessEnv = httpGet ? { TEA_RANCHER_URL: "https://test.invalid", TEA_RANCHER_TOKEN: "fixture-value" }
    : { TEA_RANCHER_DEMO: "1" };
  const paths: string[] = [];
  let handler: any, component: any;
  const notify = vi.fn(), sendUserMessage = vi.fn();
  const pi: any = {
    on() {}, registerTool() {}, sendUserMessage,
    registerCommand(_name: string, cmd: any) { handler = cmd.handler; },
  };
  registerTeaRancherExtension(pi, {
    env, agentDir: "/tmp/nonexistent-tea-scope-ui",
    httpGet: async (req) => {
      const url = new URL(req.url);
      paths.push(url.pathname);
      if (url.pathname === "/v3/clusters") return reply({ data: [{ id: "c-test", name: "test" }] });
      if (!httpGet) throw new Error("unexpected network request");
      return httpGet(req);
    },
  });
  const custom = (factory: any) => new Promise((resolve) => {
    component = factory({ terminal: { rows: height }, requestRender() {} }, {}, {}, resolve);
  });
  const done = handler(`scope ${args}`, { mode: "tui", hasUI: true, ui: { custom, notify, setWidget() {}, setStatus() {} } });
  const screen = (width = 100) => {
    const lines: string[] = component?.render(width) ?? [];
    expect(lines.length).toBeLessThanOrEqual(height);
    for (const l of lines) expect(visibleWidth(l)).toBeLessThanOrEqual(width);
    return lines.join("\n");
  };
  const press = (...keys: string[]) => keys.forEach((key) => component.handleInput(key));
  const wait = (match: string) => vi.waitFor(() => expect(screen()).toContain(match), { interval: 5 });
  return { env, paths, screen, press, wait, done, sendUserMessage, notify };
}

describe("scoped navigation", () => {
  it.each([12, 16, 30])("returns to the filtered Demo list and directory at %i rows", async (height) => {
    const ui = open("", undefined, height);
    await ui.wait("shop");
    ui.press("/", "shop", enter, enter);
    await ui.wait("payment-worker");
    ui.press("/", "payment", enter);
    const before = ui.screen(40);
    ui.press("/", "missing");
    expect(ui.screen(40)).toContain("没有匹配");
    ui.press(esc, enter);
    await ui.wait("CrashLoopBackOff");
    expect(ui.screen(40)).toContain("Esc");
    ui.press("g");
    await ui.wait("OOMKilled");
    expect(ui.screen(40)).toContain("日志");
    ui.press(esc);
    expect(ui.screen(40)).toContain("详情");
    ui.press(esc);
    expect(ui.screen(40)).toBe(before);
    ui.press(esc);
    expect(ui.screen(40)).toContain("shop");
    ui.press(esc);
    await ui.done;
    expect(ui.paths).toEqual([]);
    expect(ui.sendUserMessage).not.toHaveBeenCalled();
  });

  it("direct demo opens both containers and returns without synthesizing a list", async () => {
    const ui = open("data postgres-primary-0");
    await ui.wait("postgres-primary-0");
    ui.press("l", "c");
    await ui.wait("pg-exporter");
    ui.press("p");
    await ui.wait("前次日志");
    ui.press("c");
    await ui.wait("当前日志");
    expect(ui.screen(40)).not.toContain("前次日志");
    ui.press(esc, esc);
    await ui.done;
    expect(ui.paths).toEqual([]);
  });

  it("keeps selection by UID across reordering and requires reselection after replacement", async () => {
    let version = 0;
    const ui = open("shop", async () => {
      if (++version === 1) return list([pod("a"), pod("b")]);
      if (version === 2) return list([pod("b"), pod("c")]);
      return list([pod("b", "new"), pod("d")]);
    });
    await ui.wait("共 2");
    ui.press(down, "r");
    await ui.wait("共 2");
    expect(ui.screen().split("\n").find((l) => l.startsWith("▸"))).toContain("b ");
    ui.press("r");
    await ui.wait("重新选择");
    ui.press(enter);
    expect(ui.paths).toHaveLength(4);
    ui.press(esc);
    await ui.done;
  });

  it.each([410, 413, 403, 0])("marks incomplete pages and refreshes from page one after %i", async (status) => {
    let tries = 0;
    const ui = open("shop", async ({ url }) => {
      if (++tries === 1) return list([pod("early")], "cursor");
      if (new URL(url).searchParams.has("continue")) {
        if (!status) throw new Error("Request timed out");
        return reply({ message: "hidden-error-body" }, status);
      }
      return list([pod("retry-result")]);
    });
    await ui.wait(status ? String(status) : "超时");
    expect(ui.screen()).not.toContain("hidden-error-body");
    expect(ui.screen()).toContain("未完成");
    if (status === 403) {
      expect(ui.screen()).not.toContain("early");
      expect(ui.screen()).toContain("list pods · shop");
      expect(ui.screen(40)).toContain("/rancher scope shop <pod>");
      expect(ui.screen()).not.toContain("Enter 详情");
      expect(ui.screen()).toContain("LIVE·RO");
      expect(ui.screen(100)).toContain("test (c-test)");
    }
    ui.press("r");
    await ui.wait("retry-result");
    expect(ui.screen()).not.toContain("early");
    expect(tries).toBe(3);
    ui.press(esc);
    await ui.done;
  });
});

describe("scope-late-result", () => {
  it("cancels partial lists and ignores A → B → A late pages without reloading the directory", async () => {
    const pending = deferred();
    let a = 0;
    const ui = open("", async ({ url }) => {
      const u = new URL(url);
      if (u.pathname.endsWith("/namespaces")) return list([ns("a"), ns("b")]);
      if (u.pathname.endsWith("/b/pods")) return list([pod("second", "2", "b")]);
      if (u.searchParams.has("continue")) return pending.promise;
      return ++a === 1 ? list([pod("early", "1", "a")], "more") : list([pod("now", "3", "a")]);
    });
    await ui.wait("共 2");
    ui.press(enter);
    await ui.wait("early");
    expect(ui.screen()).toContain("加载中");
    ui.press("r", esc, down, enter);
    await ui.wait("second");
    ui.press(esc, "\x1b[A", enter);
    await ui.wait("now");
    pending.resolve(list([pod("old", "4", "a")], "again"));
    await new Promise((r) => setImmediate(r));
    expect(ui.screen()).not.toContain("old");
    expect(ui.paths).toHaveLength(6);
    ui.press("\x03");
    await ui.done;
  });

  it.each(["gone", "replaced"])("invalidates details after failed logs when the Pod is %s", async (state) => {
    let reads = 0;
    const ui = open("shop api-0", async ({ url }) => {
      if (url.includes("/events?")) return list([]);
      if (url.includes("/log?")) return reply({}, 404);
      if (++reads === 3) return state === "gone" ? reply({}, 404) : reply(pod("api-0", "new"));
      return reply(pod("api-0"));
    });
    await ui.wait("worker-a");
    ui.press("l");
    await vi.waitFor(() => expect(reads).toBe(3));
    await ui.wait("重新选择");
    ui.press("a", esc);
    await ui.done;
    expect(ui.sendUserMessage).not.toHaveBeenCalled();
  });

  it.each(["加载中", "403 无权限", "已读取"])("reports selected termination and log status %s without log text", async (status) => {
    const pending = deferred();
    const ui = open("shop api-0", async ({ url }) => {
      if (url.includes("/events?")) return list([]);
      if (url.includes("/log?")) {
        if (status === "加载中") return pending.promise;
        return status === "已读取" ? { status: 200, body: "private logs" } : reply({}, 403);
      }
      return reply({ ...pod("api-0"), status: { phase: "Running", containerStatuses: [
        { name: "app", state: { running: {} } },
        { name: "proxy", state: { terminated: { reason: "ContainerCannotRun" } } },
      ] } });
    });
    await ui.wait("worker-a");
    ui.press("c", "l");
    await vi.waitFor(() => expect(ui.paths.at(-1)).toContain(status === "加载中" ? "/log" : "/pods/api-0"));
    if (status !== "加载中") await ui.wait(status === "已读取" ? "private logs" : "403");
    const requests = ui.paths.length;
    ui.press("a");
    await ui.done;
    pending.resolve({ status: 200, body: "private logs" });
    await new Promise((r) => setImmediate(r));
    expect(ui.paths).toHaveLength(requests);
    expect(requests).toBe(status === "加载中" ? 5 : 6);
    const msg = ui.sendUserMessage.mock.calls[0]![0];
    expect(msg).toContain('"terminated":"ContainerCannotRun"');
    expect(msg).toContain('"logs":"' + status + '"');
    expect(msg).not.toContain("private logs");
    expect(Array.from(msg).length).toBeLessThanOrEqual(2048);
  });

  it.each(["east", "west"])("makes long namespace and Pod identity readable at 40 columns: %s", async (suffix) => {
    const namespace = "n".repeat(55) + suffix;
    const name = "p".repeat(60) + "-worker";
    const ui = open(namespace + " " + name, async ({ url }) => url.includes("/events?") ? list([]) : reply(pod(name, "uid", namespace)), 12);
    await ui.wait("worker-a");
    const body = [];
    for (let i = 0; i < 4; i++) {
      const lines = ui.screen(40).split("\n");
      expect(lines[0]).toContain("LIVE");
      expect(lines[0]).toContain("c-test");
      expect(lines[1]).toContain("事件");
      expect(lines.at(-1)).toContain("Esc");
      body.push(...lines.slice(2, -2));
      ui.press("\x1b[6~");
    }
    expect(body.join("")).toContain(name);
    expect(body.join("")).toContain(namespace);
    ui.press(esc);
    await ui.done;
  });

  it("detaches previous container reads while evidence finishes independently", async () => {
    const app = deferred();
    const ui = open("shop api-0", async ({ url }) => {
      const u = new URL(url);
      if (u.pathname.endsWith("/events")) return reply({}, 403);
      if (u.pathname.endsWith("/log")) return u.searchParams.get("container") === "app" ? app.promise : { status: 200, body: "proxy output" };
      return reply(pod("api-0"));
    });
    await ui.wait("403");
    ui.press("g");
    await vi.waitFor(() => expect(ui.paths.some((p) => p.endsWith("/log"))).toBe(true));
    ui.press("c");
    await ui.wait("proxy output");
    app.resolve({ status: 200, body: "outdated" });
    await new Promise((r) => setImmediate(r));
    expect(ui.screen()).not.toContain("outdated");
    const requests = ui.paths.length;
    ui.press("a");
    await ui.done;
    expect(ui.paths).toHaveLength(requests);
    expect(ui.sendUserMessage).toHaveBeenCalledTimes(1);
    const msg = ui.sendUserMessage.mock.calls[0]![0];
    expect(msg).toContain("403");
    expect(msg).toContain("proxy");
    expect(msg).not.toContain("proxy output");
  });

  it("keeps a partial parent frozen, and waits for the last page before reporting no matches", async () => {
    const tail = deferred();
    let first = true;
    const ui = open("shop", async ({ url }) => {
      if (url.endsWith("/pods/early")) return reply(pod("early"));
      if (url.includes("/events?")) return list([]);
      if (url.includes("continue=")) return tail.promise;
      if (!first) return list([pod("fresh")]);
      first = false;
      return list([pod("early")], "more");
    });
    await ui.wait("early");
    ui.press("/", "late");
    expect(ui.screen()).not.toContain("没有匹配");
    ui.press(esc, enter);
    await ui.wait("worker-a");
    ui.press(esc);
    tail.resolve(list([pod("late")], "next"));
    await new Promise((r) => setImmediate(r));
    expect(ui.screen()).toContain("未完成");
    expect(ui.screen()).not.toContain("late");
    expect(ui.paths).toHaveLength(5);
    ui.press("r");
    await ui.wait("fresh");
    ui.press(esc);
    await ui.done;
  });

  it("shows the scope, evidence progress and shortcuts at 40 columns while filtering and inspecting", async () => {
    const pending = deferred();
    const ui = open("shop", async ({ url }) => {
      if (url.includes("/events?")) return pending.promise;
      if (url.endsWith("/pods/z")) return reply(pod("z"));
      if (url.includes("continue=")) return list([pod("z")]);
      return list(Array.from({ length: 200 }, (_, i) => pod("a-" + i)), "next");
    }, 12);
    await ui.wait("共 201");
    expect(ui.screen(40)).toContain("g 日志");
    ui.press("/", "Z", enter, enter);
    await ui.wait("worker-a");
    expect(ui.screen(40)).toContain("加载中");
    ui.press("a");
    await ui.done;
    expect(ui.sendUserMessage.mock.calls[0]).toHaveLength(1);
    expect(ui.sendUserMessage.mock.calls[0]![0]).toContain("加载中");
    pending.resolve(list([], "late"));
    await new Promise((r) => setImmediate(r));
    expect(ui.paths).toHaveLength(5);
  });

  it("uses the first regular container, keeps its selection by name and rejects a replacement during logs", async () => {
    let reads = 0;
    const ui = open("shop api-0", async ({ url }) => {
      if (url.includes("/events?")) return list([]);
      if (url.includes("/log?")) return { status: 200, body: "unverified-lines" };
      const obj = pod("api-0", ++reads === 4 ? "new" : "old");
      const containers = reads === 1 ? obj.spec.containers : obj.spec.containers.reverse();
      return reply({ ...obj, status: { ...obj.status, containerStatuses: containers, initContainerStatuses: [{ name: "setup" }] } });
    });
    await ui.wait("app ·");
    ui.press("c", "r");
    await ui.wait("2/3 proxy");
    ui.press("l");
    await ui.wait("身份已变化");
    expect(ui.screen()).not.toContain("unverified-lines");
    ui.press("a", esc);
    await ui.done;
    expect(ui.sendUserMessage).not.toHaveBeenCalled();
  });

  it.each(["TEA_RANCHER_TOKEN", "TEA_RANCHER_TLS_INSECURE", "TEA_RANCHER_DEMO"])("stops before the next page if %s changes", async (key) => {
    const pending = deferred();
    const ui = open("shop", () => pending.promise);
    await vi.waitFor(() => expect(ui.paths).toHaveLength(2));
    ui.env[key] = "1";
    pending.resolve(list([pod("late")], "next"));
    await ui.done;
    expect(ui.paths).toHaveLength(2);
    expect(ui.notify).toHaveBeenCalledWith(expect.stringContaining("连接已改变"), "warning");
    expect(ui.screen()).toBe("");
  });

  it("does not hand off after a connection change", async () => {
    const ui = open("shop api-0", async ({ url }) => url.includes("/events?") ? list([]) : reply(pod("api-0")));
    await ui.wait("详情");
    ui.env.TEA_RANCHER_URL = "https://different.invalid";
    ui.press("a");
    await ui.done;
    expect(ui.notify).toHaveBeenCalledWith(expect.stringContaining("连接已改变"), "warning");
    expect(ui.sendUserMessage).not.toHaveBeenCalled();
  });

  it("shows UTC Z timestamps, hides c on single-container detail, supports p previous logs, Esc labels, limits, and wrapped long-ns 403", async () => {
    // Direct single-container Demo Pod: Esc 关闭, no 'c 容器', MEM + limits, UTC Z time, '·' separators, p jumps to previous logs
    const ui = open("shop payment-worker-7c9d8f-x4k2p", undefined, 26);
    await ui.wait("CrashLoopBackOff");
    const detail100 = ui.screen(100);
    expect(detail100).toMatch(/\d{2}:\d{2}:\d{2}Z/);
    expect(detail100).toContain("MEM req 512Mi / lim 512Mi");
    expect(detail100).toContain("ghcr.io/example/payment-worker:3.2.0");
    expect(detail100).toContain("10.42.2.67");
    expect(detail100).not.toContain("容器 1/1");
    expect(detail100).not.toContain("c 容器");
    expect(detail100).toContain("Esc 关闭");
    expect(detail100).toContain(" · ");

    // Pressing 'p' directly in detail opens previous logs
    ui.press("p");
    await ui.wait("前次日志");
    expect(ui.screen(100)).toContain("Esc 回详情");
    ui.press(esc);
    expect(ui.screen(100)).toContain("Pod 详情");
    ui.press(esc);
    await ui.done;

    // Long namespace 403 at 40 cols wraps without losing <pod>
    const longNs = "ns-" + "a".repeat(38);
    const ui403 = open(longNs, async () => reply({ message: "secret-upstream-detail" }, 403), 16);
    await ui403.wait("403");
    const screen40 = ui403.screen(40);
    expect(screen40).not.toContain("secret-upstream-detail");
    expect(screen40.replace(/\n/g, "")).toContain(`${longNs} <pod>`);
    ui403.press(esc);
    await ui403.done;
  });
});
