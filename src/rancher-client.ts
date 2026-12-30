/**
 * Strictly read-only Rancher Norman (`/v3`) and Kubernetes Proxy
 * (`/k8s/clusters/<id>/...`) REST client.
 */

import { validateClusterId, validateK8sSegment } from "./config.js";
import { DEFAULT_LOG_TAIL_LINES, MAX_LOG_BYTES, MAX_LOG_TAIL_LINES } from "./constants.js";
import { redactSecretText, sanitizeInline, sanitizeMultiline } from "./fs-atomic.js";
import { parseCpuMillis, parseMemoryBytes } from "./k8s-quantities.js";
import { RancherApiError, RancherHttpClient } from "./rancher-http.js";
import {
  asArr,
  asObj,
  asStr,
  normalizeCluster,
  normalizeEvent,
  normalizeNode,
  normalizePod,
  normalizeService,
  normalizeWorkload,
} from "./rancher-normalizers.js";
import type {
  K8sEventInfo,
  NodeInfo,
  PodInfo,
  PodLogsRequest,
  PodLogsResult,
  RancherClusterSummary,
  RancherProjectSummary,
  ServiceInfo,
  WorkloadSummary,
} from "./types.js";

export {
  classifyAnimalKind,
  classifyPodHealth,
  normalizeCluster,
  normalizeEvent,
  normalizeNode,
  normalizePod,
  normalizeService,
  normalizeWorkload,
} from "./rancher-normalizers.js";

export interface ClusterMetricsMap {
  readonly available: boolean;
  readonly nodes: ReadonlyMap<string, { readonly cpuMillis: number; readonly memBytes: number }>;
  readonly pods: ReadonlyMap<string, { readonly cpuMillis: number; readonly memBytes: number }>;
}

const MAX_NORMAN_PAGES = 20;

interface NormanCollection {
  readonly data?: unknown[];
  readonly pagination?: { readonly next?: string };
}

function extractRelativeNextPath(nextUrl: string | undefined, basePath = ""): string | null {
  if (!nextUrl?.trim()) return null;
  let pathWithQuery: string | null = null;
  try {
    const parsed = new URL(nextUrl);
    pathWithQuery = `${parsed.pathname}${parsed.search}`;
  } catch {
    pathWithQuery = nextUrl.startsWith("/") ? nextUrl : null;
  }
  if (!pathWithQuery) return null;
  if (basePath && (pathWithQuery === basePath || pathWithQuery.startsWith(`${basePath}/`))) {
    pathWithQuery = pathWithQuery.slice(basePath.length) || "/";
  }
  return pathWithQuery;
}

export class RancherClient {
  private readonly http: RancherHttpClient;
  private readonly now: () => number;

  constructor(http: RancherHttpClient, opts: { readonly now?: () => number } = {}) {
    this.http = http;
    this.now = opts.now ?? Date.now;
  }

  private clusterBase(clusterId: string): string {
    return `/k8s/clusters/${encodeURIComponent(validateClusterId(clusterId))}`;
  }

  private async fetchNormanAll(initialPath: string, signal?: AbortSignal): Promise<unknown[]> {
    const all: unknown[] = [];
    const seenPaths = new Set<string>();
    const basePath = this.http.getBasePath();
    let path: string | null = initialPath;
    for (let page = 0; page < MAX_NORMAN_PAGES && path && !seenPaths.has(path); page += 1) {
      seenPaths.add(path);
      const res: NormanCollection = await this.http.getJson<NormanCollection>(path, { signal });
      all.push(...asArr(res.data));
      path = extractRelativeNextPath(res.pagination?.next, basePath);
    }
    return all;
  }

  async probeConnection(signal?: AbortSignal): Promise<{ readonly ok: boolean; readonly clustersCount: number }> {
    const clusters = await this.listClusters(signal);
    return { ok: true, clustersCount: clusters.length };
  }

  async listClusters(signal?: AbortSignal): Promise<RancherClusterSummary[]> {
    const secrets = this.http.getKnownSecrets();
    const rawItems = await this.fetchNormanAll("/v3/clusters", signal);
    return rawItems
      .map((item) => normalizeCluster(item, secrets))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async listProjects(clusterId: string, signal?: AbortSignal): Promise<RancherProjectSummary[]> {
    const validId = validateClusterId(clusterId);
    const secrets = this.http.getKnownSecrets();
    const rawItems = await this.fetchNormanAll(`/v3/projects?clusterId=${encodeURIComponent(validId)}`, signal);
    return rawItems
      .map((item) => {
        const obj = asObj(item);
        const desc = asStr(obj.description);
        return {
          id: sanitizeInline(asStr(obj.id)),
          name: sanitizeInline(asStr(obj.name) || asStr(obj.id)),
          clusterId: sanitizeInline(asStr(obj.clusterId) || validId),
          state: sanitizeInline(asStr(obj.state) || "active"),
          ...(desc ? { description: sanitizeInline(redactSecretText(desc, secrets)) } : {}),
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async getClusterMetrics(clusterId: string, signal?: AbortSignal): Promise<ClusterMetricsMap> {
    if (signal?.aborted) throw new Error("Request aborted.");
    const base = this.clusterBase(clusterId);
    try {
      const [nodeMetricsRaw, podMetricsRaw] = await Promise.all([
        this.http.getJson<{ items?: unknown[] }>(`${base}/apis/metrics.k8s.io/v1beta1/nodes`, { signal }),
        this.http.getJson<{ items?: unknown[] }>(`${base}/apis/metrics.k8s.io/v1beta1/pods`, { signal }),
      ]);

      const nodes = new Map<string, { readonly cpuMillis: number; readonly memBytes: number }>();
      for (const item of asArr(nodeMetricsRaw.items)) {
        const obj = asObj(item);
        const name = sanitizeInline(asStr(asObj(obj.metadata).name));
        const usage = asObj(obj.usage);
        if (name) {
          nodes.set(name, {
            cpuMillis: parseCpuMillis(usage.cpu),
            memBytes: parseMemoryBytes(usage.memory),
          });
        }
      }

      const pods = new Map<string, { readonly cpuMillis: number; readonly memBytes: number }>();
      for (const item of asArr(podMetricsRaw.items)) {
        const obj = asObj(item);
        const meta = asObj(obj.metadata);
        const ns = sanitizeInline(asStr(meta.namespace) || "default");
        const name = sanitizeInline(asStr(meta.name));
        let cpuMillis = 0;
        let memBytes = 0;
        for (const c of asArr(obj.containers)) {
          const usage = asObj(asObj(c).usage);
          cpuMillis += parseCpuMillis(usage.cpu);
          memBytes += parseMemoryBytes(usage.memory);
        }
        if (name) pods.set(`${ns}/${name}`, { cpuMillis, memBytes });
      }

      return { available: true, nodes, pods };
    } catch (err) {
      if (signal?.aborted) throw err;
      return { available: false, nodes: new Map(), pods: new Map() };
    }
  }

  async listNodes(clusterId: string, metrics?: ClusterMetricsMap, signal?: AbortSignal): Promise<NodeInfo[]> {
    const base = this.clusterBase(clusterId);
    const res = await this.http.getJson<{ items?: unknown[] }>(`${base}/api/v1/nodes`, { signal });
    const nowMs = this.now();
    const secrets = this.http.getKnownSecrets();
    return asArr(res.items)
      .map((item) => {
        const name = sanitizeInline(asStr(asObj(asObj(item).metadata).name));
        return normalizeNode(item, nowMs, metrics?.nodes.get(name), secrets);
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async listPods(
    clusterId: string,
    opts: { readonly namespace?: string; readonly labelSelector?: string; readonly metrics?: ClusterMetricsMap } = {},
    signal?: AbortSignal,
  ): Promise<PodInfo[]> {
    const base = this.clusterBase(clusterId);
    const nsPart = opts.namespace
      ? `/namespaces/${encodeURIComponent(validateK8sSegment(opts.namespace, "namespace"))}`
      : "";
    const qs = opts.labelSelector ? `?labelSelector=${encodeURIComponent(opts.labelSelector)}` : "";
    const res = await this.http.getJson<{ items?: unknown[] }>(`${base}/api/v1${nsPart}/pods${qs}`, { signal });
    const nowMs = this.now();
    const secrets = this.http.getKnownSecrets();
    return asArr(res.items).map((item) => {
      const meta = asObj(asObj(item).metadata);
      const key = `${sanitizeInline(asStr(meta.namespace) || "default")}/${sanitizeInline(asStr(meta.name))}`;
      return normalizePod(item, nowMs, opts.metrics?.pods.get(key), secrets);
    });
  }

  private async safeListOptional(
    path: string,
    signal?: AbortSignal,
  ): Promise<unknown[]> {
    try {
      const res = await this.http.getJson<{ items?: unknown[] }>(path, { signal });
      return asArr(res.items);
    } catch (err) {
      if (signal?.aborted) throw err;
      if (err instanceof RancherApiError && (err.status === 403 || err.status === 404)) {
        return [];
      }
      throw err;
    }
  }

  async listWorkloads(
    clusterId: string,
    namespace?: string,
    signal?: AbortSignal,
  ): Promise<WorkloadSummary[]> {
    const base = this.clusterBase(clusterId);
    const nsPart = namespace ? `/namespaces/${encodeURIComponent(validateK8sSegment(namespace, "namespace"))}` : "";
    const nowMs = this.now();

    const [deploys, sts, ds] = await Promise.all([
      this.safeListOptional(`${base}/apis/apps/v1${nsPart}/deployments`, signal),
      this.safeListOptional(`${base}/apis/apps/v1${nsPart}/statefulsets`, signal),
      this.safeListOptional(`${base}/apis/apps/v1${nsPart}/daemonsets`, signal),
    ]);

    return [
      ...deploys.map((it) => normalizeWorkload(it, "Deployment", nowMs)),
      ...sts.map((it) => normalizeWorkload(it, "StatefulSet", nowMs)),
      ...ds.map((it) => normalizeWorkload(it, "DaemonSet", nowMs)),
    ];
  }

  async listEvents(
    clusterId: string,
    namespace?: string,
    signal?: AbortSignal,
  ): Promise<K8sEventInfo[]> {
    const base = this.clusterBase(clusterId);
    const nsPart = namespace ? `/namespaces/${encodeURIComponent(validateK8sSegment(namespace, "namespace"))}` : "";
    const items = await this.safeListOptional(`${base}/api/v1${nsPart}/events`, signal);
    const secrets = this.http.getKnownSecrets();
    return items
      .map((item) => normalizeEvent(item, secrets))
      .sort((a, b) => {
        if (a.type !== b.type) return a.type === "Warning" ? -1 : 1;
        return b.lastTimestamp.localeCompare(a.lastTimestamp);
      });
  }

  async listServices(clusterId: string, namespace?: string, signal?: AbortSignal): Promise<ServiceInfo[]> {
    const base = this.clusterBase(clusterId);
    const nsPart = namespace ? `/namespaces/${encodeURIComponent(validateK8sSegment(namespace, "namespace"))}` : "";
    const res = await this.http.getJson<{ items?: unknown[] }>(`${base}/api/v1${nsPart}/services`, { signal });
    const nowMs = this.now();
    return asArr(res.items).map((it) => normalizeService(it, nowMs));
  }

  async getPodLogs(req: PodLogsRequest, signal?: AbortSignal): Promise<PodLogsResult> {
    const base = this.clusterBase(req.clusterId);
    const ns = validateK8sSegment(req.namespace, "namespace");
    const pod = validateK8sSegment(req.podName, "pod");
    const tailLines = Math.max(1, Math.min(req.tailLines ?? DEFAULT_LOG_TAIL_LINES, MAX_LOG_TAIL_LINES));
    const params = new URLSearchParams();
    params.set("tailLines", String(tailLines));
    if (req.container?.trim()) params.set("container", validateK8sSegment(req.container, "container"));
    if (req.sinceSeconds && req.sinceSeconds > 0) params.set("sinceSeconds", String(Math.floor(req.sinceSeconds)));
    if (req.timestamps) params.set("timestamps", "true");
    if (req.previous) params.set("previous", "true");

    // Kubernetes apiserver rejects strict `Accept: text/plain` with HTTP 406;
    // match client-go by advertising `application/json, */*` for log streams.
    const { body, truncated } = await this.http.getText(
      `${base}/api/v1/namespaces/${encodeURIComponent(ns)}/pods/${encodeURIComponent(pod)}/log?${params.toString()}`,
      { accept: "application/json, */*", maxBytes: MAX_LOG_BYTES, signal },
    );

    // Always redact configured & pattern secrets BEFORE splitting or filtering.
    const clean = sanitizeMultiline(redactSecretText(body, this.http.getKnownSecrets()));
    let lines = clean ? clean.split("\n") : [];
    const grep = req.grep?.trim().toLowerCase();
    if (grep) {
      lines = lines.filter((line) => line.toLowerCase().includes(grep));
    }

    return {
      clusterId: req.clusterId,
      namespace: ns,
      podName: pod,
      container: req.container?.trim() || "(default)",
      previous: Boolean(req.previous),
      lines,
      truncated,
    };
  }
}
