import { validateClusterId, validateK8sSegment } from "./config.js";
import { DemoRanchProvider } from "./demo/index.js";
import { hasUnsafeControlChars, redactSecretText, sanitizeInline } from "./fs-atomic.js";
import type { RanchService } from "./ranch-service.js";
import { RancherClient } from "./rancher-client.js";
import { defaultNodeHttpGet, type HttpGetImpl, RancherApiError, RancherHttpClient } from "./rancher-http.js";
import { asObj, asStr, normalizeEvent, normalizePod } from "./rancher-normalizers.js";
import type { K8sEventInfo, PodInfo, PodLogsResult, RancherClusterSummary } from "./types.js";

export interface ScopeRow {
  uid: string;
  name: string;
  statusReason: string;
  nodeName: string;
  health?: PodInfo["health"];
  restarts: number;
  ready?: string;
  age?: string;
}

export interface ScopePod {
  uid: string;
  pod: PodInfo;
  owners: unknown;
  readAt: number;
}

const controllers = new Map([
  ["apps/v1:ReplicaSet", "replicasets"], ["apps/v1:Deployment", "deployments"],
  ["apps/v1:StatefulSet", "statefulsets"], ["apps/v1:DaemonSet", "daemonsets"],
  ["batch/v1:Job", "jobs"], ["batch/v1:CronJob", "cronjobs"],
]);

export class ScopeError extends Error {}
export class IdentityError extends ScopeError {}
export class ConnectionChanged extends ScopeError {}

export function denied(error: unknown): boolean {
  return error instanceof RancherApiError && [401, 403].includes(error.status);
}

// Never surface API error bodies (which can include request URLs and cursors).
// Optional `context` must only carry static client verbs and validated resource names.
export function scopeFailure(error: unknown, context?: string): string {
  if (error instanceof ScopeError) return error.message;
  if (!(error instanceof RancherApiError)) return "读取失败";
  const ctx = context ? `（${sanitizeInline(context)}）` : "";
  switch (error.status) {
    case 401: return `401 认证失败${ctx}`;
    case 403: return `403 无权限${ctx}`;
    case 404: return "404 目标或接口不可用";
    case 410: return "410 分页已过期";
    case 413: return "413 响应过大";
    case 0: return /timed? ?out/i.test(error.message) ? "请求超时" : "连接失败";
    default: return `请求失败 (${error.status})`;
  }
}

export function resourceName(value: unknown, namespace = false): string {
  const name = asStr(value);
  const parts = name.split(".");
  if (name.length > 253 || (namespace && (name.length > 63 || parts.length !== 1)) ||
      parts.some((p) => !/^[a-z0-9](?:[-a-z0-9]*[a-z0-9])?$/.test(p))) {
    throw new ScopeError(namespace ? "命名空间名称无效" : "资源名称无效");
  }
  return validateK8sSegment(name, "name");
}

function uidOf(meta: Record<string, unknown>): string {
  const uid = asStr(meta.uid);
  if (!uid || uid.trim() !== uid || hasUnsafeControlChars(uid)) throw new IdentityError("资源 UID 无效");
  return uid;
}

function podRow(p: PodInfo, uid: string): ScopeRow {
  const { name, statusReason, nodeName, health, restarts, readyContainers, totalContainers, age } = p;
  return { uid, name, statusReason, nodeName, health, restarts, ready: `${readyContainers}/${totalContainers}`, age };
}

function nsRow(name: string, uid: string, phase: string): ScopeRow {
  return { name, uid, statusReason: phase, nodeName: "", restarts: 0 };
}

/** One pinned transport per open scope. No global snapshot or poller writes. */
export class ScopeReader {
  private readonly config;
  private readonly http: RancherHttpClient;
  private readonly client: RancherClient;
  private readonly demo: DemoRanchProvider;
  readonly mode;
  cluster?: RancherClusterSummary;
  demoDefaulted = false;

  constructor(private readonly service: RanchService, httpGet: HttpGetImpl = defaultNodeHttpGet,
              readonly now: () => number = Date.now) {
    this.mode = service.getEffectiveMode();
    this.config = service.getResolvedConfig();
    const cfg = this.config;
    this.http = new RancherHttpClient({
      getConfig: () => cfg.configured && cfg.serverUrl ? { ...cfg, serverUrl: cfg.serverUrl } : null,
      httpGet: (req) => {
        this.check(req.signal);
        return httpGet(req);
      },
    });
    this.client = new RancherClient(this.http, { now });
    this.demo = new DemoRanchProvider(now);
  }

  check(signal?: AbortSignal): void {
    signal?.throwIfAborted();
    const cfg = this.service.getResolvedConfig();
    const keys = ["serverUrl", "token", "accessKey", "secretKey", "tlsInsecure"] as const;
    if (this.mode !== this.service.getEffectiveMode() || keys.some((key) => cfg[key] !== this.config[key])) {
      throw new ConnectionChanged("连接已改变，请重新打开 /rancher scope");
    }
  }

  clean(value: string): string {
    const { token, accessKey, secretKey } = this.config;
    return redactSecretText(sanitizeInline(value), [token, accessKey, secretKey]);
  }

  async connect(signal: AbortSignal): Promise<void> {
    this.check(signal);
    const live = this.mode === "live";
    const clusters = live ? await this.client.listClusters(signal) : this.demo.listClusters();
    this.check(signal);
    const target = this.config.defaultClusterId;
    const match = target && (clusters.find((c) => c.id === target) ?? clusters.find((c) => c.name === target));
    if (live && target && !match) throw new ScopeError("默认集群不可用，请检查 /rancher use");
    if (!clusters.length) throw new ScopeError("没有可用集群");
    this.demoDefaulted = !live && !!target && !match;
    // Pin the match: another cluster's display name may equal the selected ID.
    const selected = match || clusters[0]!;
    const { cluster } = await this.service.resolveCluster(match ? target : undefined, { preloadedClusters: [selected], signal });
    this.check(signal);
    validateClusterId(cluster.id);
    this.cluster = cluster;
  }

  private get base(): string {
    return `/k8s/clusters/${encodeURIComponent(validateClusterId(this.cluster!.id))}`;
  }

  private async get(path: string, signal: AbortSignal): Promise<Record<string, unknown>> {
    const result = await this.http.getJson(this.base + path, { signal });
    this.check(signal);
    return asObj(result);
  }

  private async pages(path: string, kind: string, signal: AbortSignal, append: (rows: Record<string, unknown>[]) => void,
                      selector?: string): Promise<void> {
    const query = new URLSearchParams({ limit: "200" });
    if (selector) query.set("fieldSelector", selector);
    const cursors = new Set<string>();
    const ids = new Set<string>();
    const names = new Set<string>();
    let revision: string | undefined;
    for (;;) {
      const page = await this.get(`${path}?${query}`, signal);
      if (!Array.isArray(page.items) || (page.kind !== undefined && page.kind !== `${kind}List`) ||
          (page.metadata !== undefined && asObj(page.metadata) !== page.metadata)) throw new ScopeError("列表格式无效");
      const meta = asObj(page.metadata);
      const next = meta.continue;
      if (next !== undefined && (typeof next !== "string" || cursors.has(next))) throw new ScopeError("分页标识无效或重复");
      if (meta.resourceVersion !== undefined) {
        if (typeof meta.resourceVersion !== "string" || (revision !== undefined && revision !== meta.resourceVersion)) {
          throw new ScopeError("列表版本不一致");
        }
        revision = meta.resourceVersion;
      }
      const items = page.items.map(asObj);
      for (const item of items) {
        const identity = asObj(item.metadata);
        const uid = uidOf(identity);
        if (kind !== "Event") {
          const name = asStr(identity.name);
          if (names.has(name)) throw new ScopeError("同名资源重复");
          names.add(name);
        }
        if (ids.has(uid) || (item.kind !== undefined && item.kind !== kind)) throw new ScopeError("资源重复或类型不符");
        ids.add(uid);
      }
      append(items);
      if (!next) return;
      cursors.add(next);
      query.set("continue", next);
    }
  }

  private livePod(raw: Record<string, unknown>, ns: string): PodInfo {
    const meta = asObj(raw.metadata);
    if (meta.namespace !== ns) throw new IdentityError("Pod 范围不符");
    resourceName(meta.name);
    return normalizePod(raw, this.now(), undefined, this.http.getKnownSecrets());
  }

  async list(namespace: string | undefined, signal: AbortSignal, append: (rows: ScopeRow[]) => void): Promise<void> {
    this.check(signal);
    const ns = namespace === undefined ? undefined : resourceName(namespace, true);
    if (this.mode === "demo") {
      const { pods } = this.demo.getDataset(this.cluster!.id);
      append(ns ? pods.filter((p) => p.namespace === ns).map((p) => podRow(p, `${ns}/${p.name}`))
        : [...new Set(pods.map((p) => p.namespace))].map((name) => nsRow(name, name, "Demo")));
      return;
    }
    const path = "/api/v1/namespaces" + (ns ? `/${encodeURIComponent(ns)}/pods` : "");
    await this.pages(path, ns ? "Pod" : "Namespace", signal, (items) => append(items.map((item) => {
      const meta = asObj(item.metadata);
      const uid = uidOf(meta);
      if (ns) return podRow(this.livePod(item, ns), uid);
      if (meta.namespace) throw new IdentityError("命名空间范围不符");
      return nsRow(resourceName(meta.name, true), uid, this.clean(asStr(asObj(item.status).phase, "Unknown")));
    })));
  }

  async controller(ns: string, ref: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
    const version = asStr(ref.apiVersion);
    const kind = asStr(ref.kind);
    const resource = controllers.get(`${version}:${kind}`);
    if (!resource) throw new ScopeError("仅引用：未支持的控制器类型");
    const name = resourceName(ref.name);
    const uid = uidOf(ref);
    const path = `/apis/${version}/namespaces/${encodeURIComponent(resourceName(ns, true))}/${resource}/${encodeURIComponent(name)}`;
    const raw = await this.get(path, signal);
    const meta = asObj(raw.metadata);
    if (raw.kind !== kind || raw.apiVersion !== version || meta.namespace !== ns || meta.name !== name || meta.uid !== uid) {
      throw new ScopeError("控制器身份不符");
    }
    return meta.ownerReferences;
  }

  async events(detail: ScopePod, signal: AbortSignal, accept: (ev: K8sEventInfo | null) => void): Promise<void> {
    this.check(signal);
    const { namespace: ns, name } = detail.pod;
    if (this.mode === "demo") {
      for (const ev of this.demo.getDataset(this.cluster!.id).events) {
        if (ev.namespace === ns && ev.involvedKind === "Pod" && ev.involvedName === name) accept(ev);
      }
      return;
    }
    const escaped = detail.uid.replace(/[\\,=]/g, "\\$&");
    const path = `/api/v1/namespaces/${encodeURIComponent(resourceName(ns, true))}/events`;
    const secrets = this.http.getKnownSecrets();
    await this.pages(path, "Event", signal, (items) => {
      for (const raw of items) {
        const obj = asObj(raw.involvedObject);
        const matches = asObj(raw.metadata).namespace === ns && obj.namespace === ns &&
          obj.kind === "Pod" && obj.name === name && obj.uid === detail.uid;
        accept(matches ? normalizeEvent(raw, secrets) : null);
      }
    }, `involvedObject.uid=${escaped}`);
  }

  async logs(detail: ScopePod, container: string, previous: boolean, signal: AbortSignal): Promise<PodLogsResult> {
    this.check(signal);
    const { name, namespace } = detail.pod;
    const request = { clusterId: this.cluster!.id, namespace, podName: name, container: resourceName(container),
      previous, tailLines: 120, timestamps: true };
    if (this.mode === "demo") return this.demo.getPodLogs(request);
    const verify = async () => {
      try {
        await this.pod(namespace, name, signal, detail.uid);
      } catch (error) {
        if (error instanceof RancherApiError && (error.status === 404 || denied(error))) {
          throw new IdentityError(`${scopeFailure(error)}，请重新选择 Pod`);
        }
        throw error;
      }
    };
    await verify();
    try {
      return await this.client.getPodLogs(request, signal);
    } finally {
      // A log error can also mean the Pod disappeared. Identity failure takes precedence.
      if (!signal.aborted) await verify();
    }
  }

  async pod(namespace: string, name: string, signal: AbortSignal, expectedUid?: string): Promise<ScopePod> {
    this.check(signal);
    const ns = resourceName(namespace, true);
    resourceName(name);
    if (this.mode === "demo") {
      const pod = this.demo.getDataset(this.cluster!.id).pods.find((p) => p.namespace === ns && p.name === name);
      if (!pod) throw new IdentityError("示例 Pod 不存在");
      return { uid: `${ns}/${name}`, pod, owners: [], readAt: this.now() };
    }
    const raw = await this.get(`/api/v1/namespaces/${encodeURIComponent(ns)}/pods/${encodeURIComponent(name)}`, signal);
    const meta = asObj(raw.metadata);
    const uid = uidOf(meta);
    if (raw.kind !== "Pod" || raw.apiVersion !== "v1" || meta.name !== name || (expectedUid && uid !== expectedUid)) {
      throw new IdentityError("Pod 身份已变化，请重新选择或重开");
    }
    for (const source of [asObj(raw.spec).containers, asObj(raw.status).containerStatuses, asObj(raw.status).initContainerStatuses]) {
      if (Array.isArray(source)) for (const container of source) resourceName(asObj(container).name);
    }
    const pod = this.livePod(raw, ns);
    return { uid, pod, owners: meta.ownerReferences, readAt: this.now() };
  }
}
