/**
 * Built-in Demo Ranch dataset #2: `demo-staging` (`sunny-pasture`) — Sunny,
 * healthy staging cluster where every herd animal grazes calmly.
 */

import { formatAge } from "../k8s-quantities.js";
import type { NodeInfo, PodInfo } from "../types.js";
import { type DemoClusterDataset, GI, MI, isoAgo, jitter } from "./types.js";

export function makeStagingDataset(nowMs: number): DemoClusterDataset {
  const tick = Math.floor(nowMs / 10_000);
  const created8d = isoAgo(nowMs, 8 * 24 * 60);
  const created4h = isoAgo(nowMs, 240);

  const nodes: NodeInfo[] = [
    {
      name: "stg-pasture-01",
      roles: ["control-plane", "worker"],
      ready: true,
      unschedulable: false,
      status: "Ready",
      k8sVersion: "v1.31.4+k3s1",
      osImage: "Rocky Linux 9.4",
      kernelVersion: "5.14.0-427",
      createdAt: created8d,
      age: formatAge(created8d, nowMs),
      cpuCapacityMillis: 4000,
      cpuAllocatableMillis: 3900,
      cpuRequestedMillis: 1100,
      cpuUsageMillis: jitter(1050, 0.06, tick + 11),
      memCapacityBytes: 8 * GI,
      memAllocatableBytes: Math.round(7.6 * GI),
      memRequestedBytes: Math.round(2.4 * GI),
      memUsageBytes: jitter(Math.round(2.6 * GI), 0.04, tick + 12),
      podCapacity: 110,
      podCount: 5,
      taints: [],
      conditions: [{ type: "Ready", status: "True", reason: "KubeletReady" }],
      labels: { env: "staging" },
    },
    {
      name: "stg-pasture-02",
      roles: ["worker"],
      ready: true,
      unschedulable: false,
      status: "Ready",
      k8sVersion: "v1.31.4+k3s1",
      osImage: "Rocky Linux 9.4",
      kernelVersion: "5.14.0-427",
      createdAt: created8d,
      age: formatAge(created8d, nowMs),
      cpuCapacityMillis: 4000,
      cpuAllocatableMillis: 3900,
      cpuRequestedMillis: 1350,
      cpuUsageMillis: jitter(1290, 0.07, tick + 13),
      memCapacityBytes: 8 * GI,
      memAllocatableBytes: Math.round(7.6 * GI),
      memRequestedBytes: Math.round(2.8 * GI),
      memUsageBytes: jitter(Math.round(3.0 * GI), 0.05, tick + 14),
      podCapacity: 110,
      podCount: 5,
      taints: [],
      conditions: [{ type: "Ready", status: "True", reason: "KubeletReady" }],
      labels: { env: "staging" },
    },
  ];

  const makeHealthyPod = (
    name: string,
    namespace: string,
    nodeName: string,
    ownerKind: string,
    ownerName: string,
    animalKind: PodInfo["animalKind"],
    cpuReq: number,
    memMi: number,
    ip: string,
  ): PodInfo => ({
    name,
    namespace,
    nodeName,
    phase: "Running",
    health: "healthy",
    statusReason: "Running",
    readyContainers: 1,
    totalContainers: 1,
    restarts: 0,
    ownerKind,
    ownerName,
    animalKind,
    podIP: ip,
    createdAt: created4h,
    age: formatAge(created4h, nowMs),
    cpuRequestMillis: cpuReq,
    memRequestBytes: memMi * MI,
    cpuLimitMillis: cpuReq * 2,
    memLimitBytes: memMi * 2 * MI,
    cpuUsageMillis: Math.round(cpuReq * 0.65),
    memUsageBytes: Math.round(memMi * 0.72 * MI),
    containers: [{ name: ownerName, image: `ghcr.io/example/${ownerName}:staging`, ready: true, state: "running", restartCount: 0 }],
    labels: { app: ownerName, env: "staging" },
  });

  const pods: PodInfo[] = [
    makeHealthyPod("web-front-5b9d-a1b2c", "staging", "stg-pasture-01", "ReplicaSet", "web-front", "cow", 250, 256, "10.42.10.11"),
    makeHealthyPod("web-front-5b9d-d3e4f", "staging", "stg-pasture-02", "ReplicaSet", "web-front", "cow", 250, 256, "10.42.11.11"),
    makeHealthyPod("checkout-api-8c1a-k7m2p", "staging", "stg-pasture-01", "ReplicaSet", "checkout-api", "cow", 300, 512, "10.42.10.15"),
    makeHealthyPod("checkout-api-8c1a-q9r4s", "staging", "stg-pasture-02", "ReplicaSet", "checkout-api", "cow", 300, 512, "10.42.11.15"),
    makeHealthyPod("postgres-stg-0", "staging", "stg-pasture-01", "StatefulSet", "postgres-stg", "bull", 500, 1024, "10.42.10.20"),
    makeHealthyPod("redis-stg-0", "staging", "stg-pasture-02", "StatefulSet", "redis-stg", "bull", 250, 512, "10.42.11.20"),
    makeHealthyPod("fluent-bit-s01", "logging", "stg-pasture-01", "DaemonSet", "fluent-bit", "dog", 50, 96, "10.42.10.30"),
    makeHealthyPod("fluent-bit-s02", "logging", "stg-pasture-02", "DaemonSet", "fluent-bit", "dog", 50, 96, "10.42.11.30"),
    makeHealthyPod("smoke-check-441", "staging", "stg-pasture-01", "Job", "smoke-check", "sheep", 100, 128, "10.42.10.45"),
    makeHealthyPod("canary-worker-9e2b-t5u6v", "staging", "stg-pasture-02", "ReplicaSet", "canary-worker", "cow", 200, 256, "10.42.11.45"),
  ];

  return {
    cluster: {
      id: "demo-staging",
      name: "sunny-pasture",
      state: "active",
      provider: "k3s",
      k8sVersion: "v1.31.4+k3s1",
      nodeCount: 2,
      cpuAllocatableMillis: 7800,
      cpuRequestedMillis: 2450,
      memAllocatableBytes: Math.round(15.2 * GI),
      memRequestedBytes: Math.round(5.2 * GI),
      podCapacity: 220,
      podCount: pods.length,
    },
    projects: [
      { id: "demo-staging:p-stg", name: "Staging Pasture", clusterId: "demo-staging", state: "active" },
    ],
    nodes,
    pods,
    workloads: [
      { kind: "Deployment", name: "web-front", namespace: "staging", desired: 2, ready: 2, updated: 2, available: 2, unavailable: 0, health: "healthy", createdAt: created8d, age: formatAge(created8d, nowMs), images: ["ghcr.io/example/web-front:staging"] },
      { kind: "Deployment", name: "checkout-api", namespace: "staging", desired: 2, ready: 2, updated: 2, available: 2, unavailable: 0, health: "healthy", createdAt: created8d, age: formatAge(created8d, nowMs), images: ["ghcr.io/example/checkout-api:staging"] },
      { kind: "StatefulSet", name: "postgres-stg", namespace: "staging", desired: 1, ready: 1, updated: 1, available: 1, unavailable: 0, health: "healthy", createdAt: created8d, age: formatAge(created8d, nowMs), images: ["postgres:16.4-alpine"] },
      { kind: "DaemonSet", name: "fluent-bit", namespace: "logging", desired: 2, ready: 2, updated: 2, available: 2, unavailable: 0, health: "healthy", createdAt: created8d, age: formatAge(created8d, nowMs), images: ["fluent/fluent-bit:3.1"] },
    ],
    events: [
      {
        uid: "ev-stg-1",
        type: "Normal",
        reason: "ScalingReplicaSet",
        message: "Scaled up replica set web-front-5b9d to 2",
        count: 1,
        namespace: "staging",
        involvedKind: "Deployment",
        involvedName: "web-front",
        firstTimestamp: isoAgo(nowMs, 240),
        lastTimestamp: isoAgo(nowMs, 240),
        sourceComponent: "deployment-controller",
      },
    ],
    services: [
      { name: "web-front", namespace: "staging", type: "ClusterIP", clusterIP: "10.43.80.12", ports: ["80->3000/TCP"], age: formatAge(created8d, nowMs) },
    ],
    logsByPod: {},
    previousLogsByPod: {},
  };
}
