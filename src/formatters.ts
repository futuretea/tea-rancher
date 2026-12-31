/**
 * Compact, secret-redacted text formatters for read-only Rancher tools and
 * `/rancher` non-interactive summaries.
 */

import { MAX_TOOL_OUTPUT_CHARS } from "./constants.js";
import { redactSecretText, sanitizeInline } from "./fs-atomic.js";
import { formatCpuMillis, formatMemoryBytes } from "./k8s-quantities.js";
import type {
  DataSourceMode,
  K8sEventInfo,
  NamespaceInfo,
  NodeInfo,
  PodInfo,
  PodLogsResult,
  RancherClusterSummary,
  RancherProjectSummary,
  RanchSnapshot,
  ServiceInfo,
  WorkloadSummary,
} from "./types.js";

export function boundToolText(
  raw: string,
  knownSecrets: readonly (string | undefined)[] = [],
): string {
  const redacted = redactSecretText(raw, knownSecrets);
  if (redacted.length <= MAX_TOOL_OUTPUT_CHARS) return redacted;
  const head = redacted.slice(0, Math.floor(MAX_TOOL_OUTPUT_CHARS * 0.7));
  const tail = redacted.slice(-Math.floor(MAX_TOOL_OUTPUT_CHARS * 0.25));
  return `${head}\n\n... [truncated ${redacted.length - head.length - tail.length} chars] ...\n\n${tail}`;
}

export function formatClustersList(
  mode: DataSourceMode,
  clusters: readonly RancherClusterSummary[],
  opts: { readonly defaultClusterId?: string } = {},
): string {
  if (clusters.length === 0) return `No clusters found (mode=${mode}).`;
  const effectiveDefault =
    opts.defaultClusterId && clusters.some((c) => c.id === opts.defaultClusterId || c.name === opts.defaultClusterId)
      ? clusters.find((c) => c.id === opts.defaultClusterId || c.name === opts.defaultClusterId)?.id
      : opts.defaultClusterId === undefined
        ? undefined
        : clusters[0]?.id;
  const lines = [
    `Rancher clusters (mode=${mode}, read-only, count=${clusters.length}):`,
    ...clusters.map((c) => {
      const defMark = effectiveDefault && c.id === effectiveDefault ? " [默认]" : "";
      const note = c.transitioningMessage ? ` | note=${sanitizeInline(c.transitioningMessage)}` : "";
      return `- ${sanitizeInline(c.name)} (id=${sanitizeInline(c.id)})${defMark} | state=${sanitizeInline(c.state)} | provider=${sanitizeInline(c.provider)} | k8s=${sanitizeInline(c.k8sVersion || "-")} | nodes=${c.nodeCount} | pods=${c.podCount}${note}`;
    }),
  ];
  return boundToolText(lines.join("\n"));
}

export function formatProjectsList(clusterId: string, projects: readonly RancherProjectSummary[]): string {
  if (projects.length === 0) return `No projects found in cluster ${sanitizeInline(clusterId)}.`;
  const lines = [
    `Rancher projects in ${sanitizeInline(clusterId)} (${projects.length}):`,
    ...projects.map(
      (p) =>
        `- ${sanitizeInline(p.name)} (id=${sanitizeInline(p.id)}, state=${sanitizeInline(p.state)})${p.description ? ` — ${sanitizeInline(p.description)}` : ""}`,
    ),
  ];
  return boundToolText(lines.join("\n"));
}

export function formatPastureOverview(snap: RanchSnapshot): string {
  const s = snap.stats;
  const weatherText = s.weather === "sunny" ? "sunny (healthy)" : s.weather === "cloudy" ? "cloudy (elevated)" : "storm (alerting)";
  const lines: string[] = [
    `Cluster: ${snap.cluster.name} (id=${snap.cluster.id}, mode=${snap.source}, read-only)`,
    `Weather: ${weatherText} | Nodes: ${s.readyNodes}/${s.totalNodes} Ready${s.unschedulableNodes > 0 ? ` (${s.unschedulableNodes} cordoned)` : ""}`,
    `Pods: ${s.totalPods} total (${s.healthyPods} healthy, ${s.errorPods} error, ${s.warningPods} warning, ${s.pendingPods} pending, ${s.succeededPods} completed)`,
    `Resources (${s.cpuUsageSource}): CPU ${formatCpuMillis(s.cpuUsedMillis)}/${formatCpuMillis(s.cpuAllocatableMillis)} (${s.cpuPercent}%) | MEM ${formatMemoryBytes(s.memUsedBytes)}/${formatMemoryBytes(s.memAllocatableBytes)} (${s.memPercent}%)`,
    `Warning events: ${s.warningEvents}`,
  ];

  const badNodes = snap.paddocks.filter((p) => !p.node.ready || p.node.unschedulable || p.loadTier === "hot");
  if (badNodes.length > 0) {
    lines.push("", "Attention nodes:");
    for (const p of badNodes.slice(0, 8)) {
      lines.push(
        `- ${p.node.name} [${p.node.status}] CPU=${p.cpuPercent}% MEM=${p.memPercent}% pods=${p.pods.length} alerts=${p.alertCount}`,
      );
    }
  }

  const alertPods = snap.allPods.filter((p) => p.health === "error" || p.health === "warning" || p.health === "pending");
  if (alertPods.length > 0) {
    lines.push("", `Attention pods (${alertPods.length}):`);
    for (const p of alertPods.slice(0, 15)) {
      lines.push(
        `- ${p.namespace}/${p.name} | ${p.statusReason} | ready=${p.readyContainers}/${p.totalContainers} | restarts=${p.restarts} | node=${p.nodeName || "unscheduled"} | age=${p.age}`,
      );
    }
  }

  const topWarns = snap.events.filter((e) => e.type === "Warning").slice(0, 6);
  if (topWarns.length > 0) {
    lines.push("", "Top Warning events:");
    for (const ev of topWarns) {
      lines.push(`- [×${ev.count}] ${ev.reason} on ${ev.involvedKind} ${ev.namespace}/${ev.involvedName}: ${ev.message}`);
    }
  }

  return boundToolText(lines.join("\n"));
}

export function formatCapacityTable(snap: RanchSnapshot): string {
  const lines = [
    `Node capacity & utilization for ${snap.cluster.name} (metrics=${snap.metricsAvailable ? "live" : "requests-only"}):`,
    ...snap.paddocks.map((p) => {
      const n = p.node;
      const cpuUsed = n.cpuUsageMillis ?? n.cpuRequestedMillis;
      const memUsed = n.memUsageBytes ?? n.memRequestedBytes;
      return `- ${n.name} [${n.roles.join(",")}] ${n.status} | CPU ${formatCpuMillis(cpuUsed)}/${formatCpuMillis(n.cpuAllocatableMillis)} (${p.cpuPercent}%) | MEM ${formatMemoryBytes(memUsed)}/${formatMemoryBytes(n.memAllocatableBytes)} (${p.memPercent}%) | Pods ${n.podCount}/${n.podCapacity}`;
    }),
  ];
  return boundToolText(lines.join("\n"));
}

export function formatWorkloadsList(workloads: readonly WorkloadSummary[], namespace?: string): string {
  const filtered = namespace ? workloads.filter((w) => w.namespace === namespace) : workloads;
  if (filtered.length === 0) return "No workloads found.";
  const lines = [
    `Workloads (${filtered.length}):`,
    ...filtered.slice(0, 80).map(
      (w) =>
        `- [${w.health.toUpperCase()}] ${w.kind} ${w.namespace}/${w.name} | ready=${w.ready}/${w.desired} | unavailable=${w.unavailable} | age=${w.age}`,
    ),
  ];
  return boundToolText(lines.join("\n"));
}

export function formatPodsList(pods: readonly PodInfo[], limit = 60): string {
  if (pods.length === 0) return "No matching pods found.";
  const sliced = pods.slice(0, limit);
  const lines = [
    `Pods (showing ${sliced.length}/${pods.length}):`,
    ...sliced.map(
      (p) =>
        `- ${p.namespace}/${p.name} | ${p.statusReason} | ready=${p.readyContainers}/${p.totalContainers} | restarts=${p.restarts} | node=${p.nodeName || "unscheduled"} | age=${p.age}`,
    ),
  ];
  return boundToolText(lines.join("\n"));
}

export function formatPodDetail(pod: PodInfo, events: readonly K8sEventInfo[]): string {
  const lines = [
    `Pod: ${pod.namespace}/${pod.name}`,
    `Status: ${pod.statusReason} (phase=${pod.phase}, health=${pod.health}, ready=${pod.readyContainers}/${pod.totalContainers}, restarts=${pod.restarts})`,
    `Node: ${pod.nodeName || "unscheduled"} | IP: ${pod.podIP || "-"} | Owner: ${pod.ownerKind}/${pod.ownerName} | Age: ${pod.age}`,
    `CPU: req=${formatCpuMillis(pod.cpuRequestMillis)}${pod.cpuLimitMillis !== undefined ? ` lim=${formatCpuMillis(pod.cpuLimitMillis)}` : ""}${pod.cpuUsageMillis !== undefined ? ` actual=${formatCpuMillis(pod.cpuUsageMillis)}` : ""} | MEM: req=${formatMemoryBytes(pod.memRequestBytes)}${pod.memLimitBytes !== undefined ? ` lim=${formatMemoryBytes(pod.memLimitBytes)}` : ""}${pod.memUsageBytes !== undefined ? ` actual=${formatMemoryBytes(pod.memUsageBytes)}` : ""}`,
    "",
    "Containers:",
    ...pod.containers.map(
      (c) =>
        `- ${c.name} (${c.image}) | ready=${c.ready} | state=${c.state}${c.reason ? ` (${c.reason})` : ""}${c.lastStateReason ? ` | last=${c.lastStateReason}` : ""} | restarts=${c.restartCount}${c.message ? ` | ${c.message}` : ""}`,
    ),
  ];

  const related = events.filter((e) => e.namespace === pod.namespace && e.involvedName === pod.name);
  if (related.length > 0) {
    lines.push("", `Related events (${related.length}):`);
    for (const ev of related.slice(0, 15)) {
      lines.push(`- [${ev.type} ×${ev.count}] ${ev.reason}: ${ev.message}`);
    }
  }
  return boundToolText(lines.join("\n"));
}

export function formatNodeDetail(node: NodeInfo, pods: readonly PodInfo[], events: readonly K8sEventInfo[]): string {
  const lines = [
    `Node: ${node.name} [${node.roles.join(",")}]`,
    `Status: ${node.status} | Kubelet: ${node.k8sVersion || "-"} | OS: ${node.osImage || "-"} | Age: ${node.age}`,
    `CPU: alloc=${formatCpuMillis(node.cpuAllocatableMillis)} req=${formatCpuMillis(node.cpuRequestedMillis)}${node.cpuUsageMillis !== undefined ? ` actual=${formatCpuMillis(node.cpuUsageMillis)}` : ""}`,
    `MEM: alloc=${formatMemoryBytes(node.memAllocatableBytes)} req=${formatMemoryBytes(node.memRequestedBytes)}${node.memUsageBytes !== undefined ? ` actual=${formatMemoryBytes(node.memUsageBytes)}` : ""}`,
    `Pods: ${pods.length}/${node.podCapacity}`,
  ];
  if (node.taints.length > 0) lines.push(`Taints: ${node.taints.join(", ")}`);
  if (node.conditions.length > 0) {
    lines.push("", "Conditions:");
    for (const c of node.conditions) {
      lines.push(`- ${c.type}=${c.status}${c.reason ? ` (${c.reason})` : ""}${c.message ? `: ${c.message}` : ""}`);
    }
  }
  const related = events.filter((e) => e.involvedKind === "Node" && e.involvedName === node.name);
  if (related.length > 0) {
    lines.push("", "Node events:");
    for (const ev of related.slice(0, 10)) {
      lines.push(`- [${ev.type} ×${ev.count}] ${ev.reason}: ${ev.message}`);
    }
  }
  if (pods.length > 0) {
    lines.push("", `Pods on node (${pods.length}):`);
    for (const p of pods.slice(0, 30)) {
      lines.push(`- ${p.namespace}/${p.name} | ${p.statusReason} | restarts=${p.restarts}`);
    }
  }
  return boundToolText(lines.join("\n"));
}

export function formatEventsList(events: readonly K8sEventInfo[], limit = 50): string {
  if (events.length === 0) return "No matching events found.";
  const sliced = events.slice(0, limit);
  const lines = [
    `Events (showing ${sliced.length}/${events.length}):`,
    ...sliced.map(
      (ev) =>
        `- [${ev.type} ×${ev.count}] ${ev.reason} | ${ev.involvedKind} ${ev.namespace}/${ev.involvedName} | ${ev.message}`,
    ),
  ];
  return boundToolText(lines.join("\n"));
}

export function formatServicesList(services: readonly ServiceInfo[]): string {
  if (services.length === 0) return "No matching services found.";
  const lines = [
    `Services (${services.length}):`,
    ...services.slice(0, 60).map(
      (s) => `- ${s.namespace}/${s.name} | ${s.type} | clusterIP=${s.clusterIP} | ports=${s.ports.join(",") || "-"} | age=${s.age}`,
    ),
  ];
  return boundToolText(lines.join("\n"));
}

export function formatNamespacesList(namespaces: readonly NamespaceInfo[]): string {
  if (namespaces.length === 0) return "No namespaces found.";
  const lines = [
    `Namespaces (${namespaces.length}):`,
    ...namespaces.map((n) => `- ${n.name} | pods=${n.podCount} | alerts=${n.alertPodCount}`),
  ];
  return boundToolText(lines.join("\n"));
}

export function formatPodLogs(result: PodLogsResult): string {
  const header = `Logs for ${result.namespace}/${result.podName} (container=${result.container}${result.previous ? ", previous=true" : ""}, lines=${result.lines.length}${result.truncated ? ", truncated" : ""}):`;
  if (result.lines.length === 0) return `${header}\n(no matching log lines)`;
  return boundToolText(`${header}\n${result.lines.join("\n")}`);
}
