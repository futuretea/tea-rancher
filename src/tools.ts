/**
 * Strictly read-only Pi/Tea Agent tools for Rancher multi-cluster observation:
 * - `rancher_overview`
 * - `rancher_inspect`
 * - `rancher_logs`
 *
 * Every tool carries `annotations: { readOnlyHint: true, openWorldHint: true }`
 * and `defaultActive: false` (zero prompt tokens when Rancher is unused).
 * No cluster write/mutate/delete/exec tools exist in this package.
 */

import { type ToolDefinition, defineTool } from "@earendil-works/pi-coding-agent";
import { TOOL_INSPECT, TOOL_LOGS, TOOL_OVERVIEW } from "./constants.js";
import {
  boundToolText,
  formatCapacityTable,
  formatClustersList,
  formatEventsList,
  formatNamespacesList,
  formatNodeDetail,
  formatPastureOverview,
  formatPodDetail,
  formatPodLogs,
  formatPodsList,
  formatProjectsList,
  formatServicesList,
  formatWorkloadsList,
} from "./formatters.js";
import { redactSecretText, sanitizeInline } from "./fs-atomic.js";
import type { RanchService } from "./ranch-service.js";
import { InspectParams, LogsParams, OverviewParams } from "./tool-schemas.js";
import {
  renderInspectCall,
  renderLogsCall,
  renderOverviewCall,
  renderRancherToolResult,
} from "./tui/tool-renderers.js";
import type { TuiThemeLike } from "./tui/ui-kit.js";

export function createRancherToolDefinitions(service: RanchService): ToolDefinition<any, any, any>[] {
  const ok = (text: string, summary: string, details: Record<string, unknown> = {}) => {
    const secrets = service.getKnownSecrets();
    const safeText = boundToolText(text, secrets);
    const safeSummary = sanitizeInline(redactSecretText(summary, secrets));
    return {
      content: [{ type: "text" as const, text: safeText }],
      details: { ...details, summary: safeSummary, isError: false },
    };
  };

  const fail = (message: string) => {
    const safe = sanitizeInline(redactSecretText(message, service.getKnownSecrets()));
    return {
      content: [{ type: "text" as const, text: safe }],
      isError: true,
      details: { summary: safe, isError: true },
    };
  };

  const overviewTool = defineTool({
    name: TOOL_OVERVIEW,
    label: "Rancher Overview",
    description:
      "Read-only overview of Rancher clusters, projects, pasture health summary, node CPU/MEM capacity, and workload health (Deployments, StatefulSets, DaemonSets).",
    promptSnippet: "Inspect Rancher clusters, overall cluster health, node capacity, and workload readiness (strictly read-only).",
    annotations: { readOnlyHint: true, openWorldHint: true },
    defaultActive: false,
    parameters: OverviewParams,
    renderCall: (args, theme) => renderOverviewCall(args as Record<string, unknown>, theme as TuiThemeLike),
    renderResult: (result, options, theme) => renderRancherToolResult(result, options.expanded, theme as TuiThemeLike),
    async execute(_id, params, signal) {
      if (signal?.aborted) return fail("Aborted.");
      try {
        if (params.action === "clusters") {
          const { mode, clusters } = await service.listClusters({ force: params.force, signal });
          return ok(formatClustersList(mode, clusters), `${clusters.length} clusters (${mode})`, {
            mode,
            count: clusters.length,
          });
        }

        if (params.action === "projects") {
          const { cluster, projects } = await service.listProjects(params.cluster, signal);
          return ok(formatProjectsList(cluster.id, projects), `${projects.length} projects in ${cluster.name}`, {
            cluster: cluster.id,
            count: projects.length,
          });
        }

        const snap = await service.getSnapshot(params.cluster, { force: params.force, signal });
        if (params.action === "capacity") {
          return ok(
            formatCapacityTable(snap),
            `${snap.cluster.name}: CPU ${snap.stats.cpuPercent}% MEM ${snap.stats.memPercent}%`,
            { cluster: snap.cluster.id, nodes: snap.paddocks.length },
          );
        }

        if (params.action === "workloads") {
          const filtered = params.namespace
            ? snap.workloads.filter((w) => w.namespace === params.namespace)
            : snap.workloads;
          const degraded = filtered.filter((w) => w.health !== "healthy").length;
          return ok(
            formatWorkloadsList(filtered),
            `${filtered.length} workloads (${degraded} degraded)`,
            {
              cluster: snap.cluster.id,
              count: filtered.length,
              degraded,
            },
          );
        }

        return ok(
          formatPastureOverview(snap),
          `${snap.cluster.name} [${snap.stats.weather}] ${snap.stats.healthyPods}/${snap.stats.totalPods} healthy`,
          {
            cluster: snap.cluster.id,
            mode: snap.source,
            weather: snap.stats.weather,
          },
        );
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  });

  const inspectTool = defineTool({
    name: TOOL_INSPECT,
    label: "Rancher Inspect",
    description:
      "Read-only inspection of Kubernetes pods, nodes, events, services, and namespaces in a Rancher cluster. Never modifies cluster state or reveals Secret values.",
    promptSnippet: "Inspect Kubernetes pods, nodes, events, services, and namespaces in Rancher (strictly read-only).",
    annotations: { readOnlyHint: true, openWorldHint: true },
    defaultActive: false,
    parameters: InspectParams,
    renderCall: (args, theme) => renderInspectCall(args as Record<string, unknown>, theme as TuiThemeLike),
    renderResult: (result, options, theme) => renderRancherToolResult(result, options.expanded, theme as TuiThemeLike),
    async execute(_id, params, signal) {
      if (signal?.aborted) return fail("Aborted.");
      try {
        if (params.kind === "services") {
          const { services: svcs } = await service.listServices(params.cluster, params.namespace, signal);
          const filtered = params.name
            ? svcs.filter((s) => s.name.toLowerCase().includes(params.name!.toLowerCase()))
            : svcs;
          return ok(formatServicesList(filtered), `${filtered.length} services`);
        }

        const snap = await service.getSnapshot(params.cluster, { signal });
        const limit = params.limit ?? 50;

        if (params.kind === "namespaces") {
          return ok(formatNamespacesList(snap.namespaces), `${snap.namespaces.length} namespaces in ${snap.cluster.name}`);
        }

        if (params.kind === "nodes") {
          const q = params.name?.trim().toLowerCase();
          const nodes = snap.paddocks.filter((p) => !q || p.node.name.toLowerCase().includes(q));
          const summary = `${nodes.length} nodes (${nodes.filter((p) => p.node.ready).length} ready)`;
          return ok(formatCapacityTable({ ...snap, paddocks: nodes }), summary);
        }

        if (params.kind === "node") {
          if (!params.name?.trim()) return fail("Parameter 'name' is required when kind='node'.");
          const pad = snap.paddocks.find((p) => p.node.name === params.name!.trim());
          if (!pad) return fail(`Node not found in ${snap.cluster.name}: ${sanitizeInline(params.name)}`);
          return ok(formatNodeDetail(pad.node, pad.pods, snap.events), `Node ${pad.node.name} (${pad.node.status})`);
        }

        if (params.kind === "events") {
          let events = [...snap.events];
          if (params.warnings_only) events = events.filter((e) => e.type === "Warning");
          if (params.namespace) events = events.filter((e) => e.namespace === params.namespace);
          if (params.name) {
            const q = params.name.trim().toLowerCase();
            events = events.filter(
              (e) =>
                e.involvedName.toLowerCase().includes(q) ||
                e.reason.toLowerCase().includes(q) ||
                e.message.toLowerCase().includes(q),
            );
          }
          return ok(formatEventsList(events, limit), `${events.length} events`);
        }

        if (params.kind === "pod") {
          if (!params.name?.trim()) return fail("Parameter 'name' is required when kind='pod'.");
          const matches = snap.allPods.filter(
            (p) =>
              p.name === params.name!.trim() &&
              (!params.namespace || p.namespace === params.namespace.trim()),
          );
          if (matches.length === 0) {
            return fail(
              `Pod not found in ${snap.cluster.name}: ${params.namespace ? `${sanitizeInline(params.namespace)}/` : ""}${sanitizeInline(params.name)}`,
            );
          }
          if (matches.length > 1) {
            return fail(
              `Pod "${sanitizeInline(params.name)}" exists in multiple namespaces (${matches.map((m) => m.namespace).join(", ")}). Please specify 'namespace'.`,
            );
          }
          const pod = matches[0]!;
          return ok(formatPodDetail(pod, snap.events), `${pod.namespace}/${pod.name} (${pod.statusReason})`);
        }

        // Default: kind === "pods"
        let pods = [...snap.allPods];
        if (params.namespace) pods = pods.filter((p) => p.namespace === params.namespace);
        if (params.alerts_only) pods = pods.filter((p) => p.health !== "healthy" && p.health !== "succeeded");
        if (params.name) {
          const q = params.name.trim().toLowerCase();
          pods = pods.filter((p) => p.name.toLowerCase().includes(q) || p.ownerName.toLowerCase().includes(q));
        }
        return ok(formatPodsList(pods, limit), `${pods.length} pods`);
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  });

  const logsTool = defineTool({
    name: TOOL_LOGS,
    label: "Rancher Logs",
    description:
      "Read-only retrieval of Kubernetes pod container logs (supports previous terminated logs for CrashLoopBackOff, tail_lines, timestamps, and keyword grep; secrets automatically redacted).",
    promptSnippet: "Read container logs for a Rancher Kubernetes pod (strictly read-only, secret-redacted).",
    annotations: { readOnlyHint: true, openWorldHint: true },
    defaultActive: false,
    parameters: LogsParams,
    renderCall: (args, theme) => renderLogsCall(args as Record<string, unknown>, theme as TuiThemeLike),
    renderResult: (result, options, theme) => renderRancherToolResult(result, options.expanded, theme as TuiThemeLike),
    async execute(_id, params, signal) {
      if (signal?.aborted) return fail("Aborted.");
      try {
        // Lightweight cluster resolution: does NOT fetch cluster-wide nodes/pods/events.
        const result = await service.getPodLogs(
          {
            clusterId: params.cluster ?? "",
            namespace: params.namespace,
            podName: params.pod,
            container: params.container,
            tailLines: params.tail_lines,
            sinceSeconds: params.since_seconds,
            timestamps: params.timestamps ?? true,
            previous: params.previous,
            grep: params.grep,
          },
          signal,
        );
        return ok(
          formatPodLogs(result),
          `${result.namespace}/${result.podName}: ${result.lines.length} log lines`,
          { lines: result.lines.length, truncated: result.truncated },
        );
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  });

  return [overviewTool, inspectTool, logsTool];
}
