import { createServer } from "node:http";
import { once } from "node:events";
import { describe, expect, it } from "vitest";
import { RanchService } from "../src/ranch-service.js";
import type { HttpGetImpl } from "../src/rancher-http.js";
import { ScopeReader } from "../src/scope-reader.js";

const signal = new AbortController().signal;
const clusters = { data: [{ id: "c-test", name: "test" }] };
const base = "/k8s/clusters/c-test/api/v1/namespaces";
const ns = (name: string) => ({ metadata: { name, uid: `uid-${name}` }, status: { phase: "Active" } });
function pod(name: string, namespace = "shop") {
  return {
    apiVersion: "v1", kind: "Pod", metadata: { ...ns(name).metadata, namespace },
    spec: { nodeName: "worker-1", containers: [{ name: "main" }] }, status: { phase: "Running" },
  };
}
const response = (obj: unknown) => ({ status: 200, body: JSON.stringify(obj) });
function fixture(httpGet?: HttpGetImpl, url = "https://example.invalid") {
  const env = { TEA_RANCHER_URL: url, TEA_RANCHER_TOKEN: "fixture-only" };
  const service = new RanchService({ agentDir: "/tmp/nonexistent-scope-reader", env, httpGet });
  return { reader: new ScopeReader(service, httpGet), env };
}

describe("scope-pages", () => {
  it("reads only the requested directory, namespace or pod through the real HTTP transport", async () => {
    const requests: string[] = [];
    const server = createServer((req, res) => {
      requests.push(`${req.method} ${req.url}`);
      const path = req.url!.split("?")[0];
      if (path === "/v3/clusters") res.end(JSON.stringify(clusters));
      else if (path === base) res.end(JSON.stringify({ items: Array.from({ length: 200 }, (_, i) => ns(`ns-${i}`)) }));
      else if (path === `${base}/ns-0/pods`) res.end(JSON.stringify({ items: Array.from({ length: 50 }, (_, i) => pod(`p-${i}`, "ns-0")) }));
      else if (path === `${base}/ns-0/pods/p-0`) res.end(JSON.stringify(pod("p-0", "ns-0")));
      else res.writeHead(404).end();
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      const addr = server.address();
      if (!addr || typeof addr === "string") throw new Error("expected local TCP port");
      const { reader } = fixture(undefined, `http://127.0.0.1:${addr.port}`);
      await reader.connect(signal);
      const names: string[] = [];
      await reader.list(undefined, signal, (rows) => names.push(...rows.map((r) => r.name)));
      expect(names).toHaveLength(200);
      expect(names).toContain("ns-199");
      const pods: string[] = [];
      await reader.list("ns-0", signal, (rows) => pods.push(...rows.map((r) => r.name)));
      expect(pods).toHaveLength(50);
      expect((await reader.pod("ns-0", "p-0", signal)).uid).toBe("uid-p-0");
      expect(requests).toEqual(["GET /v3/clusters", `GET ${base}?limit=200`, `GET ${base}/ns-0/pods?limit=200`, `GET ${base}/ns-0/pods/p-0`]);
    } finally {
      server.close();
    }
  });

  it("delivers the first page before the tail, including empty pages with opaque continuations", async () => {
    const seen: string[] = [];
    const progress: number[] = [];
    let bytes = 0;
    const { reader } = fixture(async ({ url }) => {
      const { pathname, searchParams } = new URL(url);
      if (pathname === "/v3/clusters") return response(clusters);
      expect(pathname).toBe(`${base}/shop/pods`);
      expect(searchParams.get("limit")).toBe("200");
      const cursor = searchParams.get("continue");
      seen.push(cursor ?? "first");
      if (cursor === "a?+&= /%") {
        expect(progress).toEqual([200]);
        return response({ metadata: { continue: "200" }, items: [] });
      }
      const offset = Number(cursor ?? 0);
      const items = Array.from({ length: 200 }, (_, i) => ({ ...pod(`p-${offset + i}`), padding: "x".repeat(1800) }));
      const next = offset === 0 ? "a?+&= /%" : offset === 9800 ? "" : String(offset + 200);
      const page = response({ items, metadata: { continue: next, resourceVersion: "rv" } });
      bytes += Buffer.byteLength(page.body);
      return page;
    });
    await reader.connect(signal);
    const names: string[] = [];
    const start = performance.now();
    let first = 0;
    await reader.list("shop", signal, (rows) => {
      if (!names.length) first = performance.now() - start;
      names.push(...rows.map((r) => r.name));
      progress.push(names.length);
    });
    expect(names).toHaveLength(10000);
    expect(names.at(-1)).toBe("p-9999");
    expect(seen).toHaveLength(51);
    expect(bytes).toBeGreaterThan(16 * 1024 * 1024);
    console.info("synthetic namespaced pods", { requests: seen.length, bytes, firstMs: first, totalMs: performance.now() - start, processPeakKiB: process.resourceUsage().maxRSS });
  });

  it.each([
    { items: null }, { items: [pod("a", "other")] }, { items: [pod("a")] },
    { items: [{ ...pod("a"), metadata: { ...pod("a").metadata, uid: "another" } }] },
    { items: [], metadata: { continue: 123 } }, { items: [], metadata: { continue: "next" } },
    { items: [], metadata: { resourceVersion: "v2" } }, { items: [pod("bad/name")] },
  ])("rejects inconsistent pages without publishing them %#", async (bad) => {
    let count = 0;
    const { reader } = fixture(async ({ url }) => url.endsWith("/v3/clusters") ? response(clusters)
      : response(count++ === 0 ? { items: [pod("a")], metadata: { continue: "next", resourceVersion: "v1" } } : bad));
    await reader.connect(signal);
    const results: string[] = [];
    await expect(reader.list("shop", signal, (rows) => results.push(...rows.map((r) => r.name)))).rejects.toThrow();
    expect(results).toEqual(["a"]);
    expect(count).toBe(2);
  });
});

import { controllerChain, eventEvidence, summarize } from "../src/scope-evidence.js";

const rs = { apiVersion: "apps/v1", kind: "ReplicaSet", controller: true, name: "api-rs", uid: "rs1" };
const deployment = { ...rs, kind: "Deployment", name: "api", uid: "d1" };
const ref = { kind: "Pod", namespace: "shop", name: "api-0", uid: "uid-api-0" };
function event(i: number, involvedObject = ref) {
  return {
    metadata: { name: "ev-" + i, namespace: "shop", uid: "event-" + i }, involvedObject,
    type: "Warning", reason: "BackOff", message: "private text", count: i,
    lastTimestamp: new Date(1770000000000 + i * 1000).toISOString(),
  };
}

async function inspect(get: (url: URL) => ReturnType<typeof response>, owners: unknown[] = [rs]) {
  const { reader } = fixture(async ({ url }) => {
    if (url.endsWith("/v3/clusters")) return response(clusters);
    if (url.endsWith("/pods/api-0")) {
      const obj = pod("api-0");
      return response({ ...obj, metadata: { ...obj.metadata, ownerReferences: owners } });
    }
    return get(new URL(url));
  });
  await reader.connect(signal);
  const detail = await reader.pod("shop", "api-0", signal);
  return { reader, detail };
}

describe("scope-identity", () => {
  it("follows only the controller and preserves the verified prefix if the parent changed", async () => {
    const paths: string[] = [];
    const { reader, detail } = await inspect(({ pathname }) => {
      paths.push(pathname);
      const owner = pathname.endsWith("api-rs") ? rs : { ...deployment, uid: "recreated" };
      return response({ apiVersion: owner.apiVersion, kind: owner.kind, metadata: { ...owner, namespace: "shop", ownerReferences: [deployment] } });
    }, [{ ...deployment, controller: false }, rs]);
    const chain = await controllerChain(reader, detail, signal);
    expect(paths).toEqual(["replicasets/api-rs", "deployments/api"].map((p) => "/k8s/clusters/c-test/apis/apps/v1/namespaces/shop/" + p));
    expect(chain.verified).toEqual(["ReplicaSet/api-rs"]);
    expect(chain.note).toContain("不符");
  });

  it.each([[rs, rs], [{ ...rs, kind: "Secret" }], [{ ...rs, uid: "" }], [{ ...rs, name: "bad/owner" }]])(
    "never follows ambiguous or unsupported references %#", async (...owners) => {
      const paths: string[] = [];
      const { reader, detail } = await inspect(({ pathname }) => { paths.push(pathname); return response({}); }, owners);
      const result = await controllerChain(reader, detail, signal);
      expect(result.verified).toEqual([]);
      expect(result.note).toBeTruthy();
      expect(paths).toEqual([]);
    });

  it("counts only this pod's events and keeps the newest twenty", async () => {
    const { reader, detail } = await inspect(({ searchParams }) => {
      expect(searchParams.get("fieldSelector")).toBe("involvedObject.uid=uid-api-0");
      const items = Array.from({ length: 24 }, (_, i) => event(i + 1));
      items.push(event(25, { ...ref, uid: "old" }), event(26, { ...ref, kind: "Service" }));
      return response({ items });
    });
    const result = await eventEvidence(reader, detail, signal);
    expect(result.total).toBe(24);
    expect(result.warnings).toBe(24);
    expect(result.skipped).toBe(2);
    expect(result.recent).toHaveLength(20);
    expect(result.recent[0]!.count).toBe(24);
  });

  it("keeps a confirmed Job when CronJob access is denied and clears denied event pages", async () => {
    const job = { ...rs, apiVersion: "batch/v1", kind: "Job" };
    const parent = { ...job, kind: "CronJob", uid: "c1", name: "cron" };
    const { reader, detail } = await inspect(({ pathname, searchParams }) => {
      if (pathname.endsWith("/jobs/api-rs")) return response({ ...job, metadata: { ...job, namespace: "shop", ownerReferences: [parent] } });
      if (pathname.endsWith("/events") && !searchParams.has("continue")) return response({ items: [event(1)], metadata: { continue: "next" } });
      return { status: 403, body: "body withheld" };
    }, [job]);
    const chain = await controllerChain(reader, detail, signal);
    expect(chain.verified).toEqual(["Job/api-rs"]);
    expect(chain.note).toContain("403");
    const events = await eventEvidence(reader, detail, signal);
    expect(events.error).toContain("403");
    expect(events.total).toBe(0);
    expect(events.recent).toHaveLength(0);
  });

  it("discards log output if the same pod name now belongs to another UID", async () => {
    let reads = 0;
    const { reader } = fixture(async ({ url }) => {
      if (url.endsWith("/v3/clusters")) return response(clusters);
      if (url.includes("/log?")) return { status: 200, body: "never display" };
      const obj = pod("api-0");
      if (++reads === 3) obj.metadata.uid = "recreated";
      return response(obj);
    });
    await reader.connect(signal);
    const detail = await reader.pod("shop", "api-0", signal);
    await expect(reader.logs(detail, "main", false, signal)).rejects.toThrow(/身份/);
    expect(reads).toBe(3);
  });
});

describe("scope-handoff", () => {
  it("redacts external values and removes oldest evidence first when nearing the message limit", async () => {
    const { reader, detail } = await inspect(() => response({ items: [event(3), event(2), event(1)] }));
    const events = await eventEvidence(reader, detail, signal);
    const large = "a".repeat(250);
    const data = { ...detail, uid: large, pod: { ...detail.pod, name: large, nodeName: large,
      statusReason: "external free text", containers: [{ ...detail.pod.containers[0]!, name: large }] } };
    const msg = summarize(reader, data, large, { verified: ["ReplicaSet/" + large, "Deployment/" + large], note: "" }, {
      ...events, recent: events.recent.map((ev) => ({ ...ev, reason: "R".repeat(64) })),
    });
    expect(Array.from(msg).length).toBeLessThanOrEqual(2048);
    expect(msg).toContain('"omitted":true');
    expect(msg).toContain('"uid":"' + large);
    expect(msg).not.toContain("external free text");
    const clean = summarize(reader, { ...detail, pod: { ...detail.pod, nodeName: "fixture-only" } }, "main", undefined,
      { ...events, recent: [{ ...events.recent[0]!, reason: "bad text\x1b[31m" }] });
    expect(clean).not.toMatch(/fixture-only|bad text|private text|\x1b/);
  });

  it("includes only confirmed and bounded evidence without raw text or extra requests", async () => {
    const { reader, detail } = await inspect(() => response({ items: [event(1), event(2), event(3), event(4)] }));
    const events = await eventEvidence(reader, detail, signal);
    const msg = summarize(reader, detail, "main", { verified: ["ReplicaSet/api-rs"], note: "403 无权限" }, events);
    expect(msg).toContain("ReplicaSet/api-rs");
    expect(msg).toContain("uid-api-0");
    expect(msg).toContain("403");
    expect(msg.match(/BackOff/g)).toHaveLength(3);
    expect(msg).not.toContain("private text");
    expect(Array.from(msg).length).toBeLessThanOrEqual(2048);
  });

  it("includes allowlisted unverifiedOwnerRef, rejects malicious owner refs, and marks Demo events as simulated", async () => {
    const { reader, detail } = await inspect(() => response({ items: [event(1)] }));
    const events = await eventEvidence(reader, detail, signal);

    // Valid allowlisted unverified owner reference is surfaced separately from verified owners
    const withValidRef = summarize(
      reader,
      detail,
      "main",
      { verified: [], reference: "ReplicaSet/payment-worker-7c9d8f", note: "403 无权限" },
      events,
    );
    expect(withValidRef).toContain('"owners":[]');
    expect(withValidRef).toContain('"unverifiedOwnerRef":"ReplicaSet/payment-worker-7c9d8f"');
    expect(withValidRef).toContain("不含日志正文");

    // Disallowed kind or injected characters must be rejected
    const withMaliciousRef = summarize(
      reader,
      detail,
      "main",
      { verified: [], reference: "Secret/leak\x1b[31m text", note: "仅引用" },
      events,
    );
    expect(withMaliciousRef).not.toContain("unverifiedOwnerRef");
    expect(withMaliciousRef).not.toContain("Secret/leak");

    // Demo mode marks simulated events clearly instead of "已完成"
    const demoSvc = new RanchService({
      agentDir: "/tmp/nonexistent-scope-demo",
      env: { TEA_RANCHER_DEMO: "1" },
      now: () => Date.parse("2026-12-29T12:00:00Z"),
    });
    const demoReader = new ScopeReader(demoSvc, undefined, () => Date.parse("2026-12-29T12:00:00Z"));
    await demoReader.connect(signal);
    const demoPod = await demoReader.pod("shop", "payment-worker-7c9d8f-x4k2p", signal);
    const demoChain = await controllerChain(demoReader, demoPod, signal);
    const demoEvents = await eventEvidence(demoReader, demoPod, signal);
    const demoMsg = summarize(demoReader, demoPod, "worker", demoChain, demoEvents);
    expect(demoMsg).toContain("模拟数据（未核实）");
    expect(demoMsg).toContain('"unverifiedOwnerRef":"ReplicaSet/payment-worker-7c9d8f"');
  });
});
