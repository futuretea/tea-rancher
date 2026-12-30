/**
 * Built-in Demo Ranch provider aggregating all 3 realistic sample clusters.
 */

import { DEFAULT_LOG_TAIL_LINES, MAX_LOG_TAIL_LINES } from "../constants.js";
import type { PodLogsRequest, PodLogsResult, RancherClusterSummary } from "../types.js";
import { makeEdgeDataset } from "./edge.js";
import { makeProdDataset } from "./prod.js";
import { makeStagingDataset } from "./staging.js";
import { type DemoClusterDataset, isoAgo } from "./types.js";

export type { DemoClusterDataset } from "./types.js";

export class DemoRanchProvider {
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  private datasets(): readonly DemoClusterDataset[] {
    const nowMs = this.now();
    return [makeProdDataset(nowMs), makeStagingDataset(nowMs), makeEdgeDataset(nowMs)];
  }

  listClusters(): RancherClusterSummary[] {
    return this.datasets().map((d) => d.cluster);
  }

  getDataset(clusterId?: string): DemoClusterDataset {
    const all = this.datasets();
    if (clusterId) {
      const found = all.find((d) => d.cluster.id === clusterId || d.cluster.name === clusterId);
      if (found) return found;
    }
    return all[0]!;
  }

  getPodLogs(req: PodLogsRequest): PodLogsResult {
    const ds = this.getDataset(req.clusterId);
    const key = `${req.namespace}/${req.podName}`;
    const tailLines = Math.max(1, Math.min(req.tailLines ?? DEFAULT_LOG_TAIL_LINES, MAX_LOG_TAIL_LINES));
    const sourceLines = req.previous
      ? ds.previousLogsByPod[key] ?? [`(demo) No previous terminated container logs for ${key}`]
      : ds.logsByPod[key] ?? [
          `${isoAgo(this.now(), 3)} INFO  ${req.podName} healthy heartbeat OK`,
          `${isoAgo(this.now(), 2)} INFO  serving requests cleanly (p99=12ms)`,
          `${isoAgo(this.now(), 1)} INFO  readiness probe passed`,
        ];

    const grep = req.grep?.trim().toLowerCase();
    let lines = grep ? sourceLines.filter((l) => l.toLowerCase().includes(grep)) : [...sourceLines];
    if (lines.length > tailLines) lines = lines.slice(-tailLines);

    return {
      clusterId: ds.cluster.id,
      namespace: req.namespace,
      podName: req.podName,
      container: req.container?.trim() || "(default)",
      previous: Boolean(req.previous),
      lines,
      truncated: false,
    };
  }
}
