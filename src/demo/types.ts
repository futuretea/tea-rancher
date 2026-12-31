import type {
  K8sEventInfo,
  NodeInfo,
  PodInfo,
  RancherClusterSummary,
  RancherProjectSummary,
  ServiceInfo,
  WorkloadSummary,
} from "../types.js";

export const GI = 1024 ** 3;
export const MI = 1024 ** 2;

export interface DemoClusterDataset {
  readonly cluster: RancherClusterSummary;
  readonly projects: readonly RancherProjectSummary[];
  readonly nodes: readonly NodeInfo[];
  readonly pods: readonly PodInfo[];
  readonly workloads: readonly WorkloadSummary[];
  readonly events: readonly K8sEventInfo[];
  readonly services: readonly ServiceInfo[];
  readonly logsByPod: Readonly<Record<string, readonly string[]>>;
  readonly previousLogsByPod: Readonly<Record<string, readonly string[]>>;
}

export function isoAgo(nowMs: number, minutesAgo: number): string {
  return new Date(nowMs - minutesAgo * 60_000).toISOString();
}

export function isoAgoSec(nowMs: number, secondsAgo: number): string {
  return new Date(nowMs - secondsAgo * 1_000).toISOString();
}

export function jitter(base: number, pct: number, seed: number): number {
  const wave = Math.sin(seed * 0.7) * pct;
  return Math.max(0, Math.round(base * (1 + wave)));
}
