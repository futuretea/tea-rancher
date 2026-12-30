/**
 * Unified read-only Ranch Service facade: switches cleanly between Live Rancher
 * APIs and the built-in Demo Ranch, caches cluster snapshots with TTL, computes
 * paddock load tiers and overall ranch weather.
 */

import { type ResolvedRancherConfig, resolveRancherConfig } from "./config.js";
import { SNAPSHOT_CACHE_TTL_MS } from "./constants.js";
import { DemoRanchProvider } from "./demo/index.js";
import { sanitizeInline } from "./fs-atomic.js";
import { formatPercent } from "./k8s-quantities.js";
import { type ClusterMetricsMap, RancherClient } from "./rancher-client.js";
import { type HttpGetImpl, RancherHttpClient } from "./rancher-http.js";
import type {
  DataSourceMode,
  K8sEventInfo,
  NamespaceInfo,
  NodeInfo,
  PaddockLoadTier,
  PaddockSnapshot,
  PastureStats,
  PodHealthStatus,
  PodInfo,
  PodLogsRequest,
  PodLogsResult,
  RancherClusterSummary,
  RancherProjectSummary,
  RanchSnapshot,
  RanchWeather,
  ServiceInfo,
  WorkloadSummary,
} from "./types.js";

const HEALTH_PRIORITY: Readonly<Record<PodHealthStatus, number>> = {
  error: 0,
  warning: 1,
  pending: 2,
  terminating: 3,
  healthy: 4,
  succeeded: 5,
};

function sortPodsForPasture(pods: readonly PodInfo[]): PodInfo[] {
  return [...pods].sort((a, b) => {
    const pa = HEALTH_PRIORITY[a.health] ?? 9;
    const pb = HEALTH_PRIORITY[b.health] ?? 9;
    if (pa !== pb) return pa - pb;
    if (a.restarts !== b.restarts) return b.restarts - a.restarts;
    return a.name.localeCompare(b.name);
  });
}

function resolvePaddockLoadTier(ready: boolean, unschedulable: boolean, cpuPct: number, memPct: number): PaddockLoadTier {
  if (!ready || unschedulable) return "offline";
  const peak = Math.max(cpuPct, memPct);
  if (peak >= 80) return "hot";
  if (peak >= 55) return "busy";
  return "calm";
}

function resolveRanchWeather(params: {
  readonly readyNodes: number;
  readonly totalNodes: number;
  readonly errorPods: number;
  readonly warningPods: number;
  readonly pendingPods: number;
  readonly warningEvents: number;
  readonly cpuPercent: number;
  readonly memPercent: number;
}): RanchWeather {
  if (params.errorPods > 0 || (params.totalNodes > 0 && params.readyNodes < params.totalNodes)) {
    return "storm";
  }
  if (
    params.warningPods > 0 ||
    params.pendingPods > 0 ||
    params.warningEvents > 0 ||
    params.cpuPercent >= 75 ||
    params.memPercent >= 75
  ) {
    return "cloudy";
  }
  return "sunny";
}

function applyMetrics(
  nodes: readonly NodeInfo[],
  pods: readonly PodInfo[],
  metrics: ClusterMetricsMap,
): { readonly nodes: NodeInfo[]; readonly pods: PodInfo[] } {
  if (!metrics.available) return { nodes: [...nodes], pods: [...pods] };
  const mergedNodes = nodes.map((n) => {
    const u = metrics.nodes.get(n.name);
    return u ? { ...n, cpuUsageMillis: u.cpuMillis, memUsageBytes: u.memBytes } : n;
  });
  const mergedPods = pods.map((p) => {
    const u = metrics.pods.get(`${p.namespace}/${p.name}`);
    return u ? { ...p, cpuUsageMillis: u.cpuMillis, memUsageBytes: u.memBytes } : p;
  });
  return { nodes: mergedNodes, pods: mergedPods };
}

export function buildRanchSnapshot(input: {
  readonly source: DataSourceMode;
  readonly cluster: RancherClusterSummary;
  readonly fetchedAt: number;
  readonly metricsAvailable: boolean;
  readonly nodes: readonly NodeInfo[];
  readonly pods: readonly PodInfo[];
  readonly workloads: readonly WorkloadSummary[];
  readonly events: readonly K8sEventInfo[];
}): RanchSnapshot {
  const knownNodes = new Set(input.nodes.map((n) => n.name));
  const podsByNode = new Map<string, PodInfo[]>();
  const unscheduledPods: PodInfo[] = [];

  for (const pod of input.pods) {
    if (!pod.nodeName || !knownNodes.has(pod.nodeName)) {
      unscheduledPods.push(pod);
      continue;
    }
    const list = podsByNode.get(pod.nodeName) ?? [];
    list.push(pod);
    podsByNode.set(pod.nodeName, list);
  }

  let totalCpuAlloc = 0;
  let totalCpuUsed = 0;
  let totalMemAlloc = 0;
  let totalMemUsed = 0;
  let hasCpuMetrics = false;
  let hasMemMetrics = false;

  const paddocks: PaddockSnapshot[] = input.nodes.map((node) => {
    const rawPods = podsByNode.get(node.name) ?? [];
    const sortedPods = sortPodsForPasture(rawPods);
    // Only non-terminal pods hold Kubernetes scheduler resource requests.
    const activePods = sortedPods.filter((p) => p.phase !== "Succeeded" && p.phase !== "Failed");

    const cpuRequested = activePods.reduce((sum, p) => sum + p.cpuRequestMillis, 0);
    const memRequested = activePods.reduce((sum, p) => sum + p.memRequestBytes, 0);
    const enrichedNode: NodeInfo = {
      ...node,
      cpuRequestedMillis: Math.max(node.cpuRequestedMillis, cpuRequested),
      memRequestedBytes: Math.max(node.memRequestedBytes, memRequested),
      podCount: sortedPods.length,
    };

    const cpuUsed = enrichedNode.cpuUsageMillis ?? enrichedNode.cpuRequestedMillis;
    const memUsed = enrichedNode.memUsageBytes ?? enrichedNode.memRequestedBytes;
    if (enrichedNode.cpuUsageMillis !== undefined) hasCpuMetrics = true;
    if (enrichedNode.memUsageBytes !== undefined) hasMemMetrics = true;

    totalCpuAlloc += enrichedNode.cpuAllocatableMillis;
    totalCpuUsed += cpuUsed;
    totalMemAlloc += enrichedNode.memAllocatableBytes;
    totalMemUsed += memUsed;

    const cpuPercent = formatPercent(cpuUsed, enrichedNode.cpuAllocatableMillis);
    const memPercent = formatPercent(memUsed, enrichedNode.memAllocatableBytes);

    let healthyCount = 0;
    let pendingCount = 0;
    let alertCount = 0;
    for (const pod of sortedPods) {
      if (pod.health === "healthy" || pod.health === "succeeded") healthyCount += 1;
      else if (pod.health === "pending") pendingCount += 1;
      else alertCount += 1;
    }

    return {
      node: enrichedNode,
      pods: sortedPods,
      healthyCount,
      pendingCount,
      alertCount,
      cpuPercent,
      memPercent,
      loadTier: resolvePaddockLoadTier(enrichedNode.ready, enrichedNode.unschedulable, cpuPercent, memPercent),
    };
  });

  const sortedAllPods = sortPodsForPasture(input.pods);
  const sortedUnscheduled = sortPodsForPasture(unscheduledPods);

  let healthyPods = 0;
  let pendingPods = 0;
  let warningPods = 0;
  let errorPods = 0;
  let succeededPods = 0;
  let terminatingPods = 0;

  const nsCounts = new Map<string, { total: number; alerts: number }>();
  for (const pod of sortedAllPods) {
    if (pod.health === "healthy") healthyPods += 1;
    else if (pod.health === "pending") pendingPods += 1;
    else if (pod.health === "warning") warningPods += 1;
    else if (pod.health === "error") errorPods += 1;
    else if (pod.health === "succeeded") succeededPods += 1;
    else if (pod.health === "terminating") terminatingPods += 1;

    const entry = nsCounts.get(pod.namespace) ?? { total: 0, alerts: 0 };
    entry.total += 1;
    if (pod.health === "error" || pod.health === "warning" || pod.health === "pending") {
      entry.alerts += 1;
    }
    nsCounts.set(pod.namespace, entry);
  }

  const namespaces: NamespaceInfo[] = [...nsCounts.entries()]
    .map(([name, c]) => ({
      name,
      status: "Active",
      podCount: c.total,
      alertPodCount: c.alerts,
      age: "-",
    }))
    .sort((a, b) => b.alertPodCount - a.alertPodCount || b.podCount - a.podCount || a.name.localeCompare(b.name));

  const readyNodes = paddocks.filter((p) => p.node.ready).length;
  const unschedulableNodes = paddocks.filter((p) => p.node.unschedulable).length;
  const warningEvents = input.events.filter((e) => e.type === "Warning").length;
  const cpuPercent = formatPercent(totalCpuUsed, totalCpuAlloc);
  const memPercent = formatPercent(totalMemUsed, totalMemAlloc);

  const stats: PastureStats = {
    totalNodes: paddocks.length,
    readyNodes,
    unschedulableNodes,
    totalPods: sortedAllPods.length,
    healthyPods,
    pendingPods,
    warningPods,
    errorPods,
    succeededPods,
    terminatingPods,
    warningEvents,
    cpuAllocatableMillis: totalCpuAlloc,
    cpuUsedMillis: totalCpuUsed,
    cpuUsageSource: hasCpuMetrics ? "metrics" : "requests",
    memAllocatableBytes: totalMemAlloc,
    memUsedBytes: totalMemUsed,
    memUsageSource: hasMemMetrics ? "metrics" : "requests",
    cpuPercent,
    memPercent,
    weather: resolveRanchWeather({
      readyNodes,
      totalNodes: paddocks.length,
      errorPods,
      warningPods,
      pendingPods,
      warningEvents,
      cpuPercent,
      memPercent,
    }),
  };

  return {
    source: input.source,
    cluster: {
      ...input.cluster,
      nodeCount: paddocks.length,
      podCount: sortedAllPods.length,
    },
    fetchedAt: input.fetchedAt,
    metricsAvailable: input.metricsAvailable,
    paddocks,
    unscheduledPods: sortedUnscheduled,
    allPods: sortedAllPods,
    workloads: [...input.workloads].sort((a, b) => {
      if (a.unavailable !== b.unavailable) return b.unavailable - a.unavailable;
      return `${a.namespace}/${a.name}`.localeCompare(`${b.namespace}/${b.name}`);
    }),
    events: input.events,
    namespaces,
    stats,
  };
}

export class RanchService {
  private readonly agentDir: string;
  private readonly env: NodeJS.ProcessEnv;
  private readonly now: () => number;
  private readonly cacheTtlMs: number;
  private readonly demo: DemoRanchProvider;
  private readonly httpClient: RancherHttpClient;
  private readonly liveClient: RancherClient;

  private snapshotCache = new Map<string, RanchSnapshot>();
  private clustersCache: { readonly mode: DataSourceMode; readonly fetchedAt: number; readonly items: RancherClusterSummary[] } | null = null;
  private sessionModeOverride: DataSourceMode | null = null;

  constructor(params: {
    readonly agentDir: string;
    readonly env?: NodeJS.ProcessEnv;
    readonly httpGet?: HttpGetImpl;
    readonly now?: () => number;
    readonly cacheTtlMs?: number;
  }) {
    this.agentDir = params.agentDir;
    this.env = params.env ?? process.env;
    this.now = params.now ?? Date.now;
    this.cacheTtlMs = params.cacheTtlMs ?? SNAPSHOT_CACHE_TTL_MS;
    this.demo = new DemoRanchProvider(this.now);

    this.httpClient = new RancherHttpClient({
      getConfig: () => {
        const cfg = this.getResolvedConfig();
        if (!cfg.configured || !cfg.serverUrl) return null;
        return {
          serverUrl: cfg.serverUrl,
          token: cfg.token,
          accessKey: cfg.accessKey,
          secretKey: cfg.secretKey,
          tlsInsecure: cfg.tlsInsecure,
        };
      },
      httpGet: params.httpGet,
    });

    this.liveClient = new RancherClient(this.httpClient, { now: this.now });
  }

  getResolvedConfig(): ResolvedRancherConfig {
    return resolveRancherConfig(this.agentDir, this.env);
  }

  getKnownSecrets(): readonly (string | undefined)[] {
    return this.httpClient.getKnownSecrets();
  }

  /** Effective source mode: explicit session override > demo config > live if configured > demo fallback. */
  getEffectiveMode(): DataSourceMode {
    if (this.sessionModeOverride) return this.sessionModeOverride;
    const cfg = this.getResolvedConfig();
    if (cfg.demoMode) return "demo";
    return cfg.configured ? "live" : "demo";
  }

  setSessionMode(mode: DataSourceMode | null): void {
    this.sessionModeOverride = mode;
    this.clearCache();
  }

  clearCache(): void {
    this.snapshotCache.clear();
    this.clustersCache = null;
  }

  async probeLiveConnection(signal?: AbortSignal): Promise<{ readonly ok: boolean; readonly clustersCount: number }> {
    return this.liveClient.probeConnection(signal);
  }

  async listClusters(opts: { readonly force?: boolean; readonly signal?: AbortSignal } = {}): Promise<{
    readonly mode: DataSourceMode;
    readonly clusters: RancherClusterSummary[];
  }> {
    const mode = this.getEffectiveMode();
    if (mode === "demo") {
      return { mode, clusters: this.demo.listClusters() };
    }

    if (
      !opts.force &&
      this.clustersCache &&
      this.clustersCache.mode === mode &&
      this.now() - this.clustersCache.fetchedAt < this.cacheTtlMs
    ) {
      return { mode, clusters: this.clustersCache.items };
    }

    const clusters = await this.liveClient.listClusters(opts.signal);
    this.clustersCache = { mode, fetchedAt: this.now(), items: clusters };
    return { mode, clusters };
  }

  /**
   * Lightweight cluster selection backed only by `/v3/clusters` (no full snapshot).
   * Fails loudly if an explicit `clusterRef` does not match any available cluster.
   */
  async resolveCluster(
    clusterRef?: string,
    opts: {
      readonly force?: boolean;
      readonly signal?: AbortSignal;
      readonly preloadedClusters?: readonly RancherClusterSummary[];
    } = {},
  ): Promise<{ readonly mode: DataSourceMode; readonly cluster: RancherClusterSummary }> {
    const mode = this.getEffectiveMode();
    const clusters = opts.preloadedClusters
      ? [...opts.preloadedClusters]
      : (await this.listClusters({ force: opts.force, signal: opts.signal })).clusters;
    if (clusters.length === 0) {
      throw new Error("No Rancher clusters found for this account.");
    }

    const explicit = clusterRef?.trim();
    if (explicit) {
      const matched = clusters.find((c) => c.id === explicit || c.name === explicit);
      if (!matched) {
        const available = clusters.map((c) => `${c.name} (${c.id})`).join(", ");
        throw new Error(`Cluster not found: "${sanitizeInline(explicit)}". Available: ${available}`);
      }
      return { mode, cluster: matched };
    }

    const defaultRef = this.getResolvedConfig().defaultClusterId;
    const fallback =
      (defaultRef ? clusters.find((c) => c.id === defaultRef || c.name === defaultRef) : undefined) ??
      clusters[0]!;
    return { mode, cluster: fallback };
  }

  async listProjects(clusterRef?: string, signal?: AbortSignal): Promise<{
    readonly cluster: RancherClusterSummary;
    readonly projects: RancherProjectSummary[];
  }> {
    const { mode, cluster } = await this.resolveCluster(clusterRef, { signal });
    const projects =
      mode === "demo"
        ? [...this.demo.getDataset(cluster.id).projects]
        : await this.liveClient.listProjects(cluster.id, signal);
    return { cluster, projects };
  }

  async listServices(
    clusterRef?: string,
    namespace?: string,
    signal?: AbortSignal,
  ): Promise<{ readonly cluster: RancherClusterSummary; readonly services: ServiceInfo[] }> {
    const { mode, cluster } = await this.resolveCluster(clusterRef, { signal });
    if (mode === "demo") {
      const svcs = this.demo.getDataset(cluster.id).services;
      return {
        cluster,
        services: namespace ? svcs.filter((s) => s.namespace === namespace) : [...svcs],
      };
    }
    return {
      cluster,
      services: await this.liveClient.listServices(cluster.id, namespace, signal),
    };
  }

  async getSnapshot(
    clusterId?: string,
    opts: {
      readonly force?: boolean;
      readonly signal?: AbortSignal;
      readonly preloadedClusters?: readonly RancherClusterSummary[];
    } = {},
  ): Promise<RanchSnapshot> {
    const { mode, cluster: selected } = await this.resolveCluster(clusterId, opts);
    const cacheKey = `${mode}:${selected.id}`;

    if (!opts.force) {
      const cached = this.snapshotCache.get(cacheKey);
      if (cached && this.now() - cached.fetchedAt < this.cacheTtlMs) {
        return cached;
      }
    }

    if (mode === "demo") {
      const ds = this.demo.getDataset(selected.id);
      const snap = buildRanchSnapshot({
        source: "demo",
        cluster: ds.cluster,
        fetchedAt: this.now(),
        metricsAvailable: true,
        nodes: ds.nodes,
        pods: ds.pods,
        workloads: ds.workloads,
        events: ds.events,
      });
      this.snapshotCache.set(cacheKey, snap);
      return snap;
    }

    // Fetch metrics concurrently alongside core cluster resources.
    const [metrics, rawNodes, rawPods, workloads, events] = await Promise.all([
      this.liveClient.getClusterMetrics(selected.id, opts.signal),
      this.liveClient.listNodes(selected.id, undefined, opts.signal),
      this.liveClient.listPods(selected.id, {}, opts.signal),
      this.liveClient.listWorkloads(selected.id, undefined, opts.signal),
      this.liveClient.listEvents(selected.id, undefined, opts.signal),
    ]);

    const { nodes, pods } = applyMetrics(rawNodes, rawPods, metrics);

    const snap = buildRanchSnapshot({
      source: "live",
      cluster: selected,
      fetchedAt: this.now(),
      metricsAvailable: metrics.available,
      nodes,
      pods,
      workloads,
      events,
    });
    this.snapshotCache.set(cacheKey, snap);
    return snap;
  }

  async getPodLogs(req: PodLogsRequest, signal?: AbortSignal): Promise<PodLogsResult> {
    const { mode, cluster } = await this.resolveCluster(req.clusterId || undefined, { signal });
    const resolvedReq: PodLogsRequest = { ...req, clusterId: cluster.id };
    if (mode === "demo") {
      return this.demo.getPodLogs(resolvedReq);
    }
    return this.liveClient.getPodLogs(resolvedReq, signal);
  }
}
