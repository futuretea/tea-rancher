/**
 * Rancher Norman & Kubernetes REST payload normalizers with mandatory
 * terminal sanitization and secret redaction on untrusted fields.
 */

import { redactSecretText, sanitizeInline } from "./fs-atomic.js";
import { formatAge, parseCpuMillis, parseMemoryBytes } from "./k8s-quantities.js";
import type {
  ContainerStatusInfo,
  K8sEventInfo,
  NodeConditionSummary,
  NodeInfo,
  PodAnimalKind,
  PodHealthStatus,
  PodInfo,
  RancherClusterSummary,
  ServiceInfo,
  WorkloadKind,
  WorkloadSummary,
} from "./types.js";

type Obj = Record<string, unknown>;

export function asObj(value: unknown): Obj {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Obj) : {};
}

export function asArr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function asStr(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

export function asNum(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

function asStringMap(value: unknown): Readonly<Record<string, string>> {
  const obj = asObj(value);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === "string") out[sanitizeInline(k)] = sanitizeInline(v);
  }
  return out;
}

function cleanUntrusted(raw: string, knownSecrets: readonly (string | undefined)[]): string {
  return sanitizeInline(redactSecretText(raw, knownSecrets));
}

export function classifyAnimalKind(ownerKind: string): PodAnimalKind {
  const k = ownerKind.toLowerCase();
  if (k === "statefulset") return "bull";
  if (k === "daemonset") return "dog";
  if (k === "job" || k === "cronjob" || k === "pod" || k === "") return "sheep";
  return "cow";
}

const NODE_PROBLEM_CONDITIONS = new Set([
  "MemoryPressure",
  "DiskPressure",
  "PIDPressure",
  "NetworkUnavailable",
]);

const ERROR_CONTAINER_REASONS = new Set([
  "CrashLoopBackOff",
  "ImagePullBackOff",
  "ErrImagePull",
  "OOMKilled",
  "CreateContainerConfigError",
  "CreateContainerError",
  "RunContainerError",
  "InvalidImageName",
  "Error",
]);

export function classifyPodHealth(params: {
  readonly phase: string;
  readonly statusReason?: string;
  readonly unschedulableReason?: string;
  readonly deleting: boolean;
  readonly readyContainers: number;
  readonly totalContainers: number;
  readonly restarts: number;
  readonly containers: readonly ContainerStatusInfo[];
}): { readonly health: PodHealthStatus; readonly reason: string } {
  const { phase, statusReason, unschedulableReason, deleting, readyContainers, totalContainers, restarts, containers } =
    params;
  if (deleting) return { health: "terminating", reason: "Terminating" };

  for (const c of containers) {
    const reason = c.reason ?? "";
    if (ERROR_CONTAINER_REASONS.has(reason)) {
      return { health: "error", reason: c.isInit ? `Init:${reason}` : reason };
    }
    if (c.isInit && c.state === "terminated" && reason && reason !== "Completed") {
      return { health: "error", reason: `Init:${reason}` };
    }
  }

  if (phase === "Failed") {
    const terminatedReason = statusReason || containers.find((c) => c.reason)?.reason;
    return { health: "error", reason: terminatedReason || "Failed" };
  }
  if (phase === "Succeeded") {
    return { health: "succeeded", reason: statusReason || "Completed" };
  }
  if (phase === "Pending") {
    const initWaiting = containers.find((c) => c.isInit && c.state === "waiting" && c.reason)?.reason;
    if (initWaiting) return { health: "pending", reason: `Init:${initWaiting}` };
    const waitingReason = containers.find((c) => !c.isInit && c.state === "waiting" && c.reason)?.reason;
    return { health: "pending", reason: waitingReason || unschedulableReason || statusReason || "Pending" };
  }
  if (phase === "Running") {
    if (totalContainers > 0 && readyContainers < totalContainers) {
      const waiting = containers.find((c) => !c.isInit && !c.ready && c.reason)?.reason;
      return { health: "warning", reason: waiting || `NotReady (${readyContainers}/${totalContainers})` };
    }
    if (restarts >= 4) {
      return { health: "warning", reason: "HighRestarts" };
    }
    return { health: "healthy", reason: "Running" };
  }

  return { health: "warning", reason: statusReason || phase || "Unknown" };
}

export function normalizeCluster(
  raw: unknown,
  knownSecrets: readonly (string | undefined)[] = [],
): RancherClusterSummary {
  const obj = asObj(raw);
  const version = asObj(obj.version);
  const allocatable = asObj(obj.allocatable);
  const requested = asObj(obj.requested);
  const capacity = asObj(obj.capacity);
  const transMsg = asStr(obj.transitioningMessage);

  return {
    id: sanitizeInline(asStr(obj.id)),
    name: sanitizeInline(asStr(obj.name) || asStr(obj.id)),
    state: sanitizeInline(asStr(obj.state) || "unknown"),
    provider: sanitizeInline(asStr(obj.provider) || asStr(obj.driver) || "k8s"),
    k8sVersion: sanitizeInline(asStr(version.gitVersion)),
    nodeCount: asNum(obj.nodeCount, 0),
    cpuAllocatableMillis: parseCpuMillis(allocatable.cpu ?? capacity.cpu),
    cpuRequestedMillis: parseCpuMillis(requested.cpu),
    memAllocatableBytes: parseMemoryBytes(allocatable.memory ?? capacity.memory),
    memRequestedBytes: parseMemoryBytes(requested.memory),
    podCapacity: asNum(allocatable.pods ?? capacity.pods, 0),
    podCount: asNum(requested.pods, 0),
    ...(transMsg ? { transitioningMessage: cleanUntrusted(transMsg, knownSecrets) } : {}),
  };
}

export function normalizeNode(
  raw: unknown,
  nowMs: number,
  usage?: { readonly cpuMillis: number; readonly memBytes: number },
  knownSecrets: readonly (string | undefined)[] = [],
): NodeInfo {
  const obj = asObj(raw);
  const meta = asObj(obj.metadata);
  const spec = asObj(obj.spec);
  const status = asObj(obj.status);
  const capacity = asObj(status.capacity);
  const allocatable = asObj(status.allocatable);
  const nodeInfo = asObj(status.nodeInfo);
  const labels = asStringMap(meta.labels);

  const roles: string[] = [];
  for (const key of Object.keys(labels)) {
    if (key.startsWith("node-role.kubernetes.io/")) {
      const role = sanitizeInline(key.slice("node-role.kubernetes.io/".length));
      if (role && !roles.includes(role)) roles.push(role);
    }
  }
  if (roles.length === 0) roles.push("worker");

  const conditions: NodeConditionSummary[] = asArr(status.conditions).map((c) => {
    const co = asObj(c);
    const reason = asStr(co.reason);
    const message = asStr(co.message);
    return {
      type: sanitizeInline(asStr(co.type)),
      status: sanitizeInline(asStr(co.status)),
      ...(reason ? { reason: sanitizeInline(reason) } : {}),
      ...(message ? { message: cleanUntrusted(message, knownSecrets) } : {}),
    };
  });

  const readyCond = conditions.find((c) => c.type === "Ready");
  const ready = readyCond?.status === "True";
  const unschedulable = Boolean(spec.unschedulable);
  const pressureConds = conditions
    .filter((c) => NODE_PROBLEM_CONDITIONS.has(c.type) && c.status === "True")
    .map((c) => c.type);

  const statusTokens = [ready ? "Ready" : "NotReady"];
  if (unschedulable) statusTokens.push("SchedulingDisabled");
  if (pressureConds.length > 0) statusTokens.push(...pressureConds);

  const taints = asArr(spec.taints).map((t) => {
    const to = asObj(t);
    const k = asStr(to.key);
    const v = asStr(to.value);
    const eff = asStr(to.effect);
    return sanitizeInline(`${k}${v ? `=${v}` : ""}${eff ? `:${eff}` : ""}`);
  });

  const createdAt = asStr(meta.creationTimestamp);

  return {
    name: sanitizeInline(asStr(meta.name)),
    roles,
    ready,
    unschedulable,
    status: statusTokens.join(","),
    k8sVersion: sanitizeInline(asStr(nodeInfo.kubeletVersion)),
    osImage: sanitizeInline(asStr(nodeInfo.osImage)),
    kernelVersion: sanitizeInline(asStr(nodeInfo.kernelVersion)),
    createdAt,
    age: formatAge(createdAt, nowMs),
    cpuCapacityMillis: parseCpuMillis(capacity.cpu),
    cpuAllocatableMillis: parseCpuMillis(allocatable.cpu ?? capacity.cpu),
    cpuRequestedMillis: 0,
    ...(usage ? { cpuUsageMillis: usage.cpuMillis } : {}),
    memCapacityBytes: parseMemoryBytes(capacity.memory),
    memAllocatableBytes: parseMemoryBytes(allocatable.memory ?? capacity.memory),
    memRequestedBytes: 0,
    ...(usage ? { memUsageBytes: usage.memBytes } : {}),
    podCapacity: asNum(allocatable.pods ?? capacity.pods, 110),
    podCount: 0,
    taints,
    conditions,
    labels,
  };
}

function parseContainerStatus(
  raw: unknown,
  isInit: boolean,
  knownSecrets: readonly (string | undefined)[],
): ContainerStatusInfo {
  const c = asObj(raw);
  const stateObj = asObj(c.state);
  const lastObj = asObj(c.lastState);
  let state: ContainerStatusInfo["state"] = "unknown";
  let reason: string | undefined;
  let message: string | undefined;

  if (stateObj.running) {
    state = "running";
  } else if (stateObj.waiting) {
    const w = asObj(stateObj.waiting);
    state = "waiting";
    reason = asStr(w.reason) || undefined;
    message = asStr(w.message) || undefined;
  } else if (stateObj.terminated) {
    const t = asObj(stateObj.terminated);
    state = "terminated";
    reason = asStr(t.reason) || undefined;
    message = asStr(t.message) || undefined;
  }

  const lastTerm = asObj(lastObj.terminated);
  const lastStateReason = asStr(lastTerm.reason) || undefined;

  return {
    name: sanitizeInline(asStr(c.name)),
    image: sanitizeInline(asStr(c.image)),
    ...(isInit ? { isInit: true } : {}),
    ready: Boolean(c.ready),
    state,
    ...(reason ? { reason: cleanUntrusted(reason, knownSecrets) } : {}),
    ...(message ? { message: cleanUntrusted(message, knownSecrets) } : {}),
    restartCount: asNum(c.restartCount, 0),
    ...(lastStateReason ? { lastStateReason: sanitizeInline(lastStateReason) } : {}),
  };
}

export function normalizePod(
  raw: unknown,
  nowMs: number,
  usage?: { readonly cpuMillis: number; readonly memBytes: number },
  knownSecrets: readonly (string | undefined)[] = [],
): PodInfo {
  const obj = asObj(raw);
  const meta = asObj(obj.metadata);
  const spec = asObj(obj.spec);
  const status = asObj(obj.status);
  const labels = asStringMap(meta.labels);
  const phase = sanitizeInline(asStr(status.phase) || "Unknown");
  const podStatusReason = asStr(status.reason) ? sanitizeInline(asStr(status.reason)) : undefined;

  const specContainers = asArr(spec.containers);
  let cpuRequestMillis = 0;
  let memRequestBytes = 0;
  let cpuLimitMillis = 0;
  let memLimitBytes = 0;
  let hasCpuLimit = false;
  let hasMemLimit = false;
  for (const sc of specContainers) {
    const res = asObj(asObj(sc).resources);
    const req = asObj(res.requests);
    const lim = asObj(res.limits);
    cpuRequestMillis += parseCpuMillis(req.cpu);
    memRequestBytes += parseMemoryBytes(req.memory);
    if (lim.cpu !== undefined && lim.cpu !== null && String(lim.cpu).trim() !== "") {
      hasCpuLimit = true;
      cpuLimitMillis += parseCpuMillis(lim.cpu);
    }
    if (lim.memory !== undefined && lim.memory !== null && String(lim.memory).trim() !== "") {
      hasMemLimit = true;
      memLimitBytes += parseMemoryBytes(lim.memory);
    }
  }

  const podScheduledCond = asArr(status.conditions)
    .map(asObj)
    .find((c) => asStr(c.type) === "PodScheduled" && asStr(c.status) === "False");
  const unschedulableReason = podScheduledCond ? sanitizeInline(asStr(podScheduledCond.reason)) || undefined : undefined;

  const initStatuses = asArr(status.initContainerStatuses).map((cs) =>
    parseContainerStatus(cs, true, knownSecrets),
  );
  const rawMainStatuses = asArr(status.containerStatuses);
  const mainStatuses: ContainerStatusInfo[] =
    rawMainStatuses.length > 0
      ? rawMainStatuses.map((cs) => parseContainerStatus(cs, false, knownSecrets))
      : specContainers.map((sc) => {
          const s = asObj(sc);
          const synthState: ContainerStatusInfo["state"] =
            phase === "Failed" || phase === "Succeeded" ? "terminated" : "waiting";
          const synthReason =
            phase === "Failed"
              ? podStatusReason || "Failed"
              : phase === "Succeeded"
                ? podStatusReason || "Completed"
                : unschedulableReason;
          return {
            name: sanitizeInline(asStr(s.name)),
            image: sanitizeInline(asStr(s.image)),
            ready: false,
            state: synthState,
            ...(synthReason ? { reason: synthReason } : {}),
            restartCount: 0,
          };
        });

  const containers = [...initStatuses, ...mainStatuses];
  const totalContainers = Math.max(mainStatuses.length, specContainers.length);
  const readyContainers = mainStatuses.filter((c) => c.ready).length;
  const restarts = containers.reduce((sum, c) => sum + c.restartCount, 0);

  const owners = asArr(meta.ownerReferences);
  const firstOwner = owners.length > 0 ? asObj(owners[0]) : {};
  const ownerKind = sanitizeInline(asStr(firstOwner.kind) || "Pod");
  const ownerName = sanitizeInline(asStr(firstOwner.name) || asStr(meta.name));

  const deleting = Boolean(meta.deletionTimestamp);
  const { health, reason } = classifyPodHealth({
    phase,
    statusReason: podStatusReason,
    unschedulableReason,
    deleting,
    readyContainers,
    totalContainers,
    restarts,
    containers,
  });

  const createdAt = asStr(meta.creationTimestamp);

  return {
    name: sanitizeInline(asStr(meta.name)),
    namespace: sanitizeInline(asStr(meta.namespace) || "default"),
    nodeName: sanitizeInline(asStr(spec.nodeName)),
    phase,
    health,
    statusReason: reason,
    readyContainers,
    totalContainers,
    restarts,
    ownerKind,
    ownerName,
    animalKind: classifyAnimalKind(ownerKind),
    podIP: sanitizeInline(asStr(status.podIP)),
    createdAt,
    age: formatAge(createdAt, nowMs),
    cpuRequestMillis,
    memRequestBytes,
    ...(hasCpuLimit ? { cpuLimitMillis } : {}),
    ...(hasMemLimit ? { memLimitBytes } : {}),
    ...(usage ? { cpuUsageMillis: usage.cpuMillis, memUsageBytes: usage.memBytes } : {}),
    containers,
    labels,
  };
}

export function normalizeWorkload(raw: unknown, kind: WorkloadKind, nowMs: number): WorkloadSummary {
  const obj = asObj(raw);
  const meta = asObj(obj.metadata);
  const spec = asObj(obj.spec);
  const status = asObj(obj.status);
  const templateSpec = asObj(asObj(spec.template).spec);

  const images = asArr(templateSpec.containers)
    .map((c) => sanitizeInline(asStr(asObj(c).image)))
    .filter(Boolean);

  let desired = 0;
  let ready = 0;
  let updated = 0;
  let available = 0;

  if (kind === "DaemonSet") {
    desired = asNum(status.desiredNumberScheduled, 0);
    ready = asNum(status.numberReady, 0);
    updated = asNum(status.updatedNumberScheduled, ready);
    available = asNum(status.numberAvailable, ready);
  } else {
    desired = asNum(spec.replicas, 1);
    ready = asNum(status.readyReplicas, 0);
    updated = asNum(status.updatedReplicas, ready);
    available = asNum(status.availableReplicas, ready);
  }

  const unavailable = Math.max(0, desired - ready);
  let health: WorkloadSummary["health"] = "healthy";
  if (desired > 0 && ready === 0) health = "down";
  else if (unavailable > 0) health = updated < desired ? "progressing" : "degraded";

  const createdAt = asStr(meta.creationTimestamp);

  return {
    kind,
    name: sanitizeInline(asStr(meta.name)),
    namespace: sanitizeInline(asStr(meta.namespace) || "default"),
    desired,
    ready,
    updated,
    available,
    unavailable,
    health,
    createdAt,
    age: formatAge(createdAt, nowMs),
    images,
  };
}

export function normalizeEvent(
  raw: unknown,
  knownSecrets: readonly (string | undefined)[] = [],
): K8sEventInfo {
  const obj = asObj(raw);
  const meta = asObj(obj.metadata);
  const involved = asObj(obj.involvedObject);
  const source = asObj(obj.source);
  const series = asObj(obj.series);
  const rawType = asStr(obj.type);
  const type: "Warning" | "Normal" = rawType === "Warning" ? "Warning" : "Normal";
  const count = Math.max(1, asNum(obj.count, asNum(series.count, 1)));
  const lastTimestamp =
    asStr(obj.lastTimestamp) ||
    asStr(series.lastObservedTime) ||
    asStr(obj.eventTime) ||
    asStr(meta.creationTimestamp);

  return {
    uid: sanitizeInline(asStr(meta.uid) || `${asStr(meta.namespace)}/${asStr(meta.name)}`),
    type,
    reason: sanitizeInline(asStr(obj.reason) || "Event"),
    message: cleanUntrusted(asStr(obj.message), knownSecrets),
    count,
    namespace: sanitizeInline(asStr(involved.namespace) || asStr(meta.namespace) || "default"),
    involvedKind: sanitizeInline(asStr(involved.kind) || "Object"),
    involvedName: sanitizeInline(asStr(involved.name) || asStr(meta.name)),
    firstTimestamp: asStr(obj.firstTimestamp) || asStr(obj.eventTime) || asStr(meta.creationTimestamp),
    lastTimestamp,
    sourceComponent: sanitizeInline(asStr(source.component) || asStr(obj.reportingComponent)),
  };
}

export function normalizeService(raw: unknown, nowMs: number): ServiceInfo {
  const obj = asObj(raw);
  const meta = asObj(obj.metadata);
  const spec = asObj(obj.spec);
  const ports = asArr(spec.ports).map((p) => {
    const po = asObj(p);
    const port = asNum(po.port, 0);
    const proto = asStr(po.protocol, "TCP");
    const target = po.targetPort !== undefined ? `->${String(po.targetPort)}` : "";
    return sanitizeInline(`${port}${target}/${proto}`);
  });
  const createdAt = asStr(meta.creationTimestamp);
  return {
    name: sanitizeInline(asStr(meta.name)),
    namespace: sanitizeInline(asStr(meta.namespace) || "default"),
    type: sanitizeInline(asStr(spec.type) || "ClusterIP"),
    clusterIP: sanitizeInline(asStr(spec.clusterIP) || "-"),
    ports,
    age: formatAge(createdAt, nowMs),
  };
}
