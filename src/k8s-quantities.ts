/**
 * Kubernetes resource quantity parsers/formatters (CPU millicores, memory bytes),
 * relative age formatter, and mandatory Kubernetes Secret data masking.
 */

const BINARY_UNITS: Readonly<Record<string, number>> = {
  Ki: 1024,
  Mi: 1024 ** 2,
  Gi: 1024 ** 3,
  Ti: 1024 ** 4,
  Pi: 1024 ** 5,
  Ei: 1024 ** 6,
};

const DECIMAL_UNITS: Readonly<Record<string, number>> = {
  k: 1e3,
  M: 1e6,
  G: 1e9,
  T: 1e12,
  P: 1e15,
  E: 1e18,
};

/** Parse Kubernetes CPU quantity (e.g., `500m`, `2`, `250000000n`, `1.5`) into millicores. */
export function parseCpuMillis(raw: unknown): number {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return Math.max(0, Math.round(raw * 1000));
  }
  if (typeof raw !== "string") return 0;
  const s = raw.trim();
  if (!s) return 0;

  if (s.endsWith("n")) {
    const n = Number(s.slice(0, -1));
    return Number.isFinite(n) && n >= 0 ? Math.round(n / 1_000_000) : 0;
  }
  if (s.endsWith("u")) {
    const n = Number(s.slice(0, -1));
    return Number.isFinite(n) && n >= 0 ? Math.round(n / 1_000) : 0;
  }
  if (s.endsWith("m")) {
    const n = Number(s.slice(0, -1));
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0;
  }
  const cores = Number(s);
  return Number.isFinite(cores) && cores >= 0 ? Math.round(cores * 1000) : 0;
}

/** Parse Kubernetes memory quantity (e.g., `256Mi`, `4Gi`, `1024Ki`, `500M`, `1e9`) into bytes. */
export function parseMemoryBytes(raw: unknown): number {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return Math.max(0, Math.round(raw));
  }
  if (typeof raw !== "string") return 0;
  const s = raw.trim();
  if (!s) return 0;

  const match = /^([0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)\s*([A-Za-z]*)$/.exec(s);
  if (!match) return 0;
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value < 0) return 0;
  const suffix = match[2] ?? "";
  if (!suffix) return Math.round(value);
  if (suffix === "m") return Math.round(value / 1000);
  if (suffix in BINARY_UNITS) return Math.round(value * BINARY_UNITS[suffix]!);
  if (suffix in DECIMAL_UNITS) return Math.round(value * DECIMAL_UNITS[suffix]!);
  return 0;
}

export function formatCpuMillis(millis: number): string {
  if (!Number.isFinite(millis) || millis <= 0) return "0m";
  if (millis < 1000) return `${Math.round(millis)}m`;
  const cores = millis / 1000;
  return cores >= 10 ? `${cores.toFixed(0)}c` : `${cores.toFixed(1)}c`;
}

export function formatMemoryBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0Mi";
  const gi = 1024 ** 3;
  const mi = 1024 ** 2;
  if (bytes >= gi) {
    const val = bytes / gi;
    return val >= 10 ? `${val.toFixed(0)}Gi` : `${val.toFixed(1)}Gi`;
  }
  if (bytes >= mi) return `${Math.round(bytes / mi)}Mi`;
  return `${Math.max(1, Math.round(bytes / 1024))}Ki`;
}

export function formatPercent(used: number, total: number): number {
  if (!Number.isFinite(used) || !Number.isFinite(total) || total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((used / total) * 100)));
}

export function formatAge(isoTimestamp: string | undefined, nowMs = Date.now()): string {
  if (!isoTimestamp) return "-";
  const parsed = Date.parse(isoTimestamp);
  if (!Number.isFinite(parsed)) return "-";
  const diffSec = Math.max(0, Math.floor((nowMs - parsed) / 1000));
  if (diffSec < 60) return `${diffSec}s`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 48) return `${diffHours}h`;
  return `${Math.floor(diffHours / 24)}d`;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Unconditionally mask Kubernetes Secret payloads (`data` and `stringData`)
 * and strip `last-applied-configuration` annotations from Secret objects,
 * including `SecretList` items that omit per-item `kind`.
 */
export function redactK8sSecretObject<T>(input: T, assumeSecret = false): T {
  if (Array.isArray(input)) {
    return input.map((item) => redactK8sSecretObject(item, assumeSecret)) as unknown as T;
  }
  if (!isPlainRecord(input)) return input;

  const kind = typeof input.kind === "string" ? input.kind : "";
  const isSecret = assumeSecret || kind === "Secret";
  const isSecretList = kind === "SecretList";
  const out: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(input)) {
    if (isSecret && (key === "data" || key === "stringData") && isPlainRecord(value)) {
      const masked: Record<string, string> = {};
      for (const secretKey of Object.keys(value)) {
        masked[secretKey] = "***";
      }
      out[key] = masked;
      continue;
    }
    if (isSecret && key === "metadata" && isPlainRecord(value)) {
      const meta: Record<string, unknown> = { ...value };
      if (isPlainRecord(meta.annotations)) {
        const cleanAnnotations: Record<string, unknown> = {};
        for (const [ak, av] of Object.entries(meta.annotations)) {
          cleanAnnotations[ak] =
            ak === "kubectl.kubernetes.io/last-applied-configuration" ? "***" : av;
        }
        meta.annotations = cleanAnnotations;
      }
      out[key] = meta;
      continue;
    }
    if (key === "items" && Array.isArray(value)) {
      out[key] = value.map((item) => redactK8sSecretObject(item, isSecretList));
      continue;
    }
    out[key] = value;
  }

  return out as T;
}
