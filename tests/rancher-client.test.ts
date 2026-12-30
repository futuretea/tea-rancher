import { describe, expect, it } from "vitest";
import { RanchService } from "../src/ranch-service.js";
import { RancherClient, normalizeEvent, normalizePod } from "../src/rancher-client.js";
import { type HttpGetRequest, RancherHttpClient, normalizeRequestHostname } from "../src/rancher-http.js";

describe("RancherHttpClient & RancherClient (strictly read-only)", () => {
  it("sends Bearer auth, parses Norman & K8s proxy endpoints, and gracefully handles missing metrics-server", async () => {
    const seen: HttpGetRequest[] = [];
    const http = new RancherHttpClient({
      getConfig: () => ({
        serverUrl: "https://rancher.example.com",
        token: "token-abc12:secret987654",
        tlsInsecure: false,
      }),
      httpGet: async (req) => {
        seen.push(req);
        if (req.url.endsWith("/v3/clusters")) {
          return {
            status: 200,
            body: JSON.stringify({
              data: [
                {
                  id: "c-prod1",
                  name: "prod-east",
                  state: "active",
                  provider: "rke2",
                  nodeCount: 1,
                  version: { gitVersion: "v1.31.2+rke2r1" },
                  allocatable: { cpu: "4", memory: "8Gi", pods: "110" },
                },
              ],
            }),
          };
        }
        if (req.url.includes("/apis/metrics.k8s.io/")) {
          return { status: 404, body: '{"message":"metrics not found"}' };
        }
        if (req.url.endsWith("/k8s/clusters/c-prod1/api/v1/nodes")) {
          return {
            status: 200,
            body: JSON.stringify({
              items: [
                {
                  metadata: {
                    name: "node-a",
                    creationTimestamp: "2026-12-20T00:00:00Z",
                    labels: { "node-role.kubernetes.io/worker": "true" },
                  },
                  status: {
                    allocatable: { cpu: "4", memory: "8Gi", pods: "110" },
                    capacity: { cpu: "4", memory: "8Gi", pods: "110" },
                    conditions: [
                      { type: "Ready", status: "True" },
                      { type: "EtcdIsVoter", status: "True" },
                    ],
                    nodeInfo: { kubeletVersion: "v1.31.2+rke2r1", osImage: "Ubuntu 24.04" },
                  },
                },
              ],
            }),
          };
        }
        if (req.url.endsWith("/k8s/clusters/c-prod1/api/v1/pods")) {
          return {
            status: 200,
            body: JSON.stringify({
              items: [
                {
                  metadata: {
                    name: "web-1",
                    namespace: "prod",
                    creationTimestamp: "2026-12-28T00:00:00Z",
                    ownerReferences: [{ kind: "ReplicaSet", name: "web-rs" }],
                  },
                  spec: {
                    nodeName: "node-a",
                    containers: [{ name: "web", image: "nginx:1.27", resources: { requests: { cpu: "200m", memory: "256Mi" } } }],
                  },
                  status: {
                    phase: "Running",
                    podIP: "10.0.0.5",
                    containerStatuses: [
                      {
                        name: "web",
                        image: "nginx:1.27",
                        ready: false,
                        restartCount: 6,
                        state: { waiting: { reason: "CrashLoopBackOff", message: "back-off" } },
                        lastState: { terminated: { reason: "OOMKilled" } },
                      },
                    ],
                  },
                },
              ],
            }),
          };
        }
        if (req.url.includes("/log?")) {
          return {
            status: 200,
            body: "INFO ok\nERROR auth header Bearer secret-jwt-123\nERROR OOMKilled container\n",
          };
        }
        return { status: 200, body: JSON.stringify({ items: [] }) };
      },
    });

    const client = new RancherClient(http, { now: () => Date.parse("2026-12-29T00:00:00Z") });
    const clusters = await client.listClusters();
    expect(clusters).toHaveLength(1);
    expect(clusters[0]!.name).toBe("prod-east");
    expect(seen[0]!.headers.Authorization).toBe("Bearer token-abc12:secret987654");

    const metrics = await client.getClusterMetrics("c-prod1");
    expect(metrics.available).toBe(false);

    const nodes = await client.listNodes("c-prod1", metrics);
    expect(nodes[0]!.ready).toBe(true);
    expect(nodes[0]!.status).toBe("Ready");
    expect(nodes[0]!.cpuAllocatableMillis).toBe(4000);

    const pods = await client.listPods("c-prod1", { metrics });
    expect(pods[0]!.health).toBe("error");
    expect(pods[0]!.statusReason).toBe("CrashLoopBackOff");
    expect(pods[0]!.animalKind).toBe("cow");

    const logs = await client.getPodLogs({
      clusterId: "c-prod1",
      namespace: "prod",
      podName: "web-1",
      grep: "error",
    });
    expect(seen.find((r) => r.url.includes("/log?"))?.headers.Accept).toBe("application/json, */*");
    expect(logs.lines).toHaveLength(2);
    expect(logs.lines.join("\n")).not.toContain("secret-jwt-123");
    expect(logs.lines.join("\n")).toContain("Bearer [REDACTED]");
  });

  it("refuses HTTP redirects and redacts credentials in error messages", async () => {
    const http = new RancherHttpClient({
      getConfig: () => ({
        serverUrl: "https://rancher.example.com",
        token: "token-leak1:supersecret9999",
        tlsInsecure: false,
      }),
      httpGet: async () => ({ status: 302, body: "redirect to https://evil.test" }),
    });

    await expect(http.getJson("/v3/clusters")).rejects.toThrow(/redirect/i);

    const failingHttp = new RancherHttpClient({
      getConfig: () => ({
        serverUrl: "https://rancher.example.com",
        token: "token-leak1:supersecret9999",
        tlsInsecure: false,
      }),
      httpGet: async () => ({
        status: 401,
        body: JSON.stringify({ message: "Unauthorized token-leak1:supersecret9999" }),
      }),
    });

    await expect(failingHttp.getJson("/v3/clusters")).rejects.toThrow(/\[REDACTED\]/);
  });

  it("handles IPv6 hostnames, initContainer failures, Evicted pods, event secret redaction, and lightweight logs/cluster resolution", async () => {
    expect(normalizeRequestHostname("[::1]")).toBe("::1");
    expect(normalizeRequestHostname("rancher.example.com")).toBe("rancher.example.com");

    const nowMs = Date.parse("2026-12-29T00:00:00Z");
    const initCrashPod = normalizePod(
      {
        metadata: { name: "migrate-1", namespace: "app", creationTimestamp: "2026-12-28T23:00:00Z" },
        spec: { nodeName: "n1", containers: [{ name: "app", image: "app:1" }] },
        status: {
          phase: "Pending",
          initContainerStatuses: [
            {
              name: "db-migrate",
              image: "migrate:1",
              ready: false,
              restartCount: 4,
              state: { waiting: { reason: "CrashLoopBackOff", message: "postgres://u:secretpw@db/app" } },
            },
          ],
          containerStatuses: [
            { name: "app", image: "app:1", ready: false, restartCount: 0, state: { waiting: { reason: "PodInitializing" } } },
          ],
        },
      },
      nowMs,
      undefined,
      ["secretpw"],
    );
    expect(initCrashPod.health).toBe("error");
    expect(initCrashPod.statusReason).toBe("Init:CrashLoopBackOff");
    expect(initCrashPod.restarts).toBe(4);
    expect(initCrashPod.containers[0]?.isInit).toBe(true);
    expect(initCrashPod.containers[0]?.message).not.toContain("secretpw");

    const evictedPod = normalizePod(
      {
        metadata: { name: "evicted-1", namespace: "app", creationTimestamp: "2026-12-28T23:00:00Z" },
        spec: { nodeName: "n1", containers: [{ name: "app", image: "app:1" }] },
        status: { phase: "Failed", reason: "Evicted" },
      },
      nowMs,
    );
    expect(evictedPod.health).toBe("error");
    expect(evictedPod.statusReason).toBe("Evicted");

    const unschedPod = normalizePod(
      {
        metadata: { name: "sched-1", namespace: "app", creationTimestamp: "2026-12-28T23:00:00Z" },
        spec: { containers: [{ name: "app", image: "app:1" }] },
        status: {
          phase: "Pending",
          conditions: [{ type: "PodScheduled", status: "False", reason: "Unschedulable" }],
        },
      },
      nowMs,
    );
    expect(unschedPod.health).toBe("pending");
    expect(unschedPod.statusReason).toBe("Unschedulable");

    const ev = normalizeEvent(
      {
        type: "Warning",
        reason: "FailedMount",
        message: "Failed with Authorization: Bearer super-secret-jwt-999",
        series: { count: 12, lastObservedTime: "2026-12-29T00:00:00Z" },
        involvedObject: { kind: "Pod", name: "app-1", namespace: "app" },
      },
      ["super-secret-jwt-999"],
    );
    expect(ev.count).toBe(12);
    expect(ev.message).not.toContain("super-secret-jwt-999");

    // Truncated JSON reports 413 size limit rather than invalid JSON
    const truncHttp = new RancherHttpClient({
      getConfig: () => ({ serverUrl: "https://rancher.example.com", token: "token-a:12345678", tlsInsecure: false }),
      httpGet: async () => ({ status: 200, body: '{"items":[', truncated: true }),
    });
    await expect(truncHttp.getJson("/v3/clusters")).rejects.toThrow(/safety limit/);

    // Explicit unknown cluster fails loudly; getPodLogs does NOT call /nodes or /pods
    const calledUrls: string[] = [];
    const svc = new RanchService({
      agentDir: "/tmp/nonexistent-rancher-svc",
      env: { TEA_RANCHER_URL: "https://rancher.example.com", TEA_RANCHER_TOKEN: "token-a:123456789" },
      httpGet: async (req) => {
        calledUrls.push(req.url);
        if (req.url.endsWith("/v3/clusters")) {
          return { status: 200, body: JSON.stringify({ data: [{ id: "c-1", name: "prod", state: "active" }] }) };
        }
        if (req.url.includes("/log?")) {
          return { status: 200, body: "hello log\n" };
        }
        throw new Error(`Unexpected extra fetch: ${req.url}`);
      },
    });
    await expect(svc.getSnapshot("nonexistent-cluster")).rejects.toThrow(/Cluster not found/);
    const logRes = await svc.getPodLogs({ clusterId: "c-1", namespace: "default", podName: "web-1" });
    expect(logRes.lines).toEqual(["hello log"]);
    expect(calledUrls.some((u) => u.includes("/api/v1/nodes"))).toBe(false);
  });
});
