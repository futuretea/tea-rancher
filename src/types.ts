/**
 * Domain types for `@futuretea/tea-rancher`.
 * All models represent strictly read-only views of Rancher clusters and Kubernetes resources.
 */

export type DataSourceMode = "live" | "demo";

export type RanchWeather = "sunny" | "cloudy" | "storm";

export type PaddockLoadTier = "calm" | "busy" | "hot" | "offline";

export type PodAnimalKind = "cow" | "bull" | "dog" | "sheep";

export type PodHealthStatus =
  | "healthy"
  | "warning"
  | "pending"
  | "error"
  | "succeeded"
  | "terminating";

export type WorkloadKind = "Deployment" | "StatefulSet" | "DaemonSet";

export type WorkloadHealthStatus = "healthy" | "progressing" | "degraded" | "down";

export interface RancherClusterSummary {
  readonly id: string;
  readonly name: string;
  readonly state: string;
  readonly provider: string;
  readonly k8sVersion: string;
  readonly nodeCount: number;
  readonly cpuAllocatableMillis: number;
  readonly cpuRequestedMillis: number;
  readonly memAllocatableBytes: number;
  readonly memRequestedBytes: number;
  readonly podCapacity: number;
  readonly podCount: number;
  readonly transitioningMessage?: string;
}

export interface RancherProjectSummary {
  readonly id: string;
  readonly name: string;
  readonly clusterId: string;
  readonly state: string;
  readonly description?: string;
}

export interface NodeConditionSummary {
  readonly type: string;
  readonly status: string;
  readonly reason?: string;
  readonly message?: string;
}

export interface NodeInfo {
  readonly name: string;
  readonly roles: readonly string[];
  readonly ready: boolean;
  readonly unschedulable: boolean;
  readonly status: string;
  readonly k8sVersion: string;
  readonly osImage: string;
  readonly kernelVersion: string;
  readonly createdAt: string;
  readonly age: string;
  readonly cpuCapacityMillis: number;
  readonly cpuAllocatableMillis: number;
  readonly cpuRequestedMillis: number;
  readonly cpuUsageMillis?: number;
  readonly memCapacityBytes: number;
  readonly memAllocatableBytes: number;
  readonly memRequestedBytes: number;
  readonly memUsageBytes?: number;
  readonly podCapacity: number;
  readonly podCount: number;
  readonly taints: readonly string[];
  readonly conditions: readonly NodeConditionSummary[];
  readonly labels: Readonly<Record<string, string>>;
}

export interface ContainerStatusInfo {
  readonly name: string;
  readonly image: string;
  readonly isInit?: boolean;
  readonly ready: boolean;
  readonly state: "running" | "waiting" | "terminated" | "unknown";
  readonly reason?: string;
  readonly message?: string;
  readonly restartCount: number;
  readonly lastStateReason?: string;
}

export interface PodInfo {
  readonly name: string;
  readonly namespace: string;
  readonly nodeName: string;
  readonly phase: string;
  readonly health: PodHealthStatus;
  readonly statusReason: string;
  readonly readyContainers: number;
  readonly totalContainers: number;
  readonly restarts: number;
  readonly ownerKind: string;
  readonly ownerName: string;
  readonly animalKind: PodAnimalKind;
  readonly podIP: string;
  readonly createdAt: string;
  readonly age: string;
  readonly cpuRequestMillis: number;
  readonly memRequestBytes: number;
  readonly cpuLimitMillis?: number;
  readonly memLimitBytes?: number;
  readonly cpuUsageMillis?: number;
  readonly memUsageBytes?: number;
  readonly containers: readonly ContainerStatusInfo[];
  readonly labels: Readonly<Record<string, string>>;
}

export interface WorkloadSummary {
  readonly kind: WorkloadKind;
  readonly name: string;
  readonly namespace: string;
  readonly desired: number;
  readonly ready: number;
  readonly updated: number;
  readonly available: number;
  readonly unavailable: number;
  readonly health: WorkloadHealthStatus;
  readonly createdAt: string;
  readonly age: string;
  readonly images: readonly string[];
}

export interface K8sEventInfo {
  readonly uid: string;
  readonly type: "Warning" | "Normal";
  readonly reason: string;
  readonly message: string;
  readonly count: number;
  readonly namespace: string;
  readonly involvedKind: string;
  readonly involvedName: string;
  readonly firstTimestamp: string;
  readonly lastTimestamp: string;
  readonly sourceComponent: string;
}

export interface ServiceInfo {
  readonly name: string;
  readonly namespace: string;
  readonly type: string;
  readonly clusterIP: string;
  readonly ports: readonly string[];
  readonly age: string;
}

export interface NamespaceInfo {
  readonly name: string;
  readonly status: string;
  readonly podCount: number;
  readonly alertPodCount: number;
  readonly age: string;
}

export interface PastureStats {
  readonly totalNodes: number;
  readonly readyNodes: number;
  readonly unschedulableNodes: number;
  readonly totalPods: number;
  readonly healthyPods: number;
  readonly pendingPods: number;
  readonly warningPods: number;
  readonly errorPods: number;
  readonly succeededPods: number;
  readonly terminatingPods: number;
  readonly warningEvents: number;
  readonly cpuAllocatableMillis: number;
  readonly cpuUsedMillis: number;
  readonly cpuUsageSource: "metrics" | "requests";
  readonly memAllocatableBytes: number;
  readonly memUsedBytes: number;
  readonly memUsageSource: "metrics" | "requests";
  readonly cpuPercent: number;
  readonly memPercent: number;
  readonly weather: RanchWeather;
}

export interface PaddockSnapshot {
  readonly node: NodeInfo;
  readonly pods: readonly PodInfo[];
  readonly healthyCount: number;
  readonly pendingCount: number;
  readonly alertCount: number;
  readonly cpuPercent: number;
  readonly memPercent: number;
  readonly loadTier: PaddockLoadTier;
}

export interface RanchSnapshot {
  readonly source: DataSourceMode;
  readonly cluster: RancherClusterSummary;
  readonly fetchedAt: number;
  readonly metricsAvailable: boolean;
  readonly paddocks: readonly PaddockSnapshot[];
  readonly unscheduledPods: readonly PodInfo[];
  readonly allPods: readonly PodInfo[];
  readonly workloads: readonly WorkloadSummary[];
  readonly events: readonly K8sEventInfo[];
  readonly namespaces: readonly NamespaceInfo[];
  readonly stats: PastureStats;
}

export interface PodLogsRequest {
  readonly clusterId: string;
  readonly namespace: string;
  readonly podName: string;
  readonly container?: string;
  readonly tailLines?: number;
  readonly sinceSeconds?: number;
  readonly timestamps?: boolean;
  readonly previous?: boolean;
  readonly grep?: string;
}

export interface PodLogsResult {
  readonly clusterId: string;
  readonly namespace: string;
  readonly podName: string;
  readonly container: string;
  readonly previous: boolean;
  readonly lines: readonly string[];
  readonly truncated: boolean;
}
