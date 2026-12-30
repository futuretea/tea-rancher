/**
 * TypeBox parameter schemas for the 3 strictly read-only `rancher_*` tools.
 */

import { Type } from "typebox";

export const OverviewParams = Type.Object({
  action: Type.Union([
    Type.Literal("clusters"),
    Type.Literal("projects"),
    Type.Literal("pasture"),
    Type.Literal("capacity"),
    Type.Literal("workloads"),
  ], {
    description:
      "Read-only overview action: clusters (list clusters), projects (list Rancher projects), pasture (overall cluster health & alerts), capacity (node CPU/MEM capacity & usage), workloads (Deployment/StatefulSet/DaemonSet health).",
  }),
  cluster: Type.Optional(
    Type.String({ description: "Cluster ID or name (defaults to active/default cluster)." }),
  ),
  namespace: Type.Optional(
    Type.String({ description: "Optional namespace filter (for workloads)." }),
  ),
  force: Type.Optional(
    Type.Boolean({ description: "Bypass 15s snapshot cache and fetch fresh read-only data." }),
  ),
});

export const InspectParams = Type.Object({
  kind: Type.Union([
    Type.Literal("pods"),
    Type.Literal("pod"),
    Type.Literal("nodes"),
    Type.Literal("node"),
    Type.Literal("events"),
    Type.Literal("services"),
    Type.Literal("namespaces"),
  ], {
    description: "Read-only resource kind to inspect (never exposes Secret values).",
  }),
  cluster: Type.Optional(
    Type.String({ description: "Cluster ID or name (defaults to active/default cluster)." }),
  ),
  namespace: Type.Optional(
    Type.String({ description: "Namespace filter (required with kind='pod' when ambiguous)." }),
  ),
  name: Type.Optional(
    Type.String({ description: "Exact resource name (for kind='pod' or kind='node') or substring filter." }),
  ),
  alerts_only: Type.Optional(
    Type.Boolean({ description: "When kind='pods', return only error/warning/pending pods." }),
  ),
  warnings_only: Type.Optional(
    Type.Boolean({ description: "When kind='events', return only Warning events." }),
  ),
  limit: Type.Optional(
    Type.Integer({ minimum: 1, maximum: 200, description: "Max items to return (default 50)." }),
  ),
});

export const LogsParams = Type.Object({
  cluster: Type.Optional(
    Type.String({ description: "Cluster ID or name (defaults to active/default cluster)." }),
  ),
  namespace: Type.String({ description: "Pod namespace." }),
  pod: Type.String({ description: "Pod name." }),
  container: Type.Optional(
    Type.String({ description: "Container name (optional for single-container pods)." }),
  ),
  tail_lines: Type.Optional(
    Type.Integer({ minimum: 1, maximum: 500, description: "Number of trailing lines (default 80, max 500)." }),
  ),
  since_seconds: Type.Optional(
    Type.Integer({ minimum: 1, description: "Only return logs newer than this many seconds." }),
  ),
  timestamps: Type.Optional(
    Type.Boolean({ description: "Include RFC3339 timestamps (default true)." }),
  ),
  previous: Type.Optional(
    Type.Boolean({ description: "Fetch logs from the previously terminated container instance (useful for CrashLoopBackOff)." }),
  ),
  grep: Type.Optional(
    Type.String({ description: "Optional case-insensitive substring filter applied after secret redaction." }),
  ),
});
