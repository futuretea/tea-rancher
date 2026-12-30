/**
 * Strictly GET-only HTTP/HTTPS transport for Rancher APIs.
 *
 * Security invariants:
 * - Only HTTP `GET` is exposed (no POST/PUT/PATCH/DELETE anywhere in transport).
 * - Per-request `tlsInsecure` via `node:https` `rejectUnauthorized` (never mutates process env).
 * - Handles IPv6 bracketed hostnames cleanly (e.g. `http://[::1]:8443`).
 * - Refuses HTTP redirects (prevents credential leakage across hosts).
 * - Enforces total deadline timeout, byte caps, `AbortSignal`, abrupt-close rejection, and secret redaction.
 */

import http from "node:http";
import https from "node:https";
import { MAX_RESPONSE_BYTES, REQUEST_TIMEOUT_MS } from "./constants.js";
import { redactSecretText, sanitizeInline } from "./fs-atomic.js";

export interface HttpGetRequest {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly tlsInsecure: boolean;
  readonly timeoutMs: number;
  readonly maxBytes: number;
  readonly signal?: AbortSignal;
}

export interface HttpGetResponse {
  readonly status: number;
  readonly body: string;
  readonly truncated?: boolean;
}

export type HttpGetImpl = (req: HttpGetRequest) => Promise<HttpGetResponse>;

export class RancherApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "RancherApiError";
    this.status = status;
  }
}

export interface RancherTransportConfig {
  readonly serverUrl: string;
  readonly token?: string;
  readonly accessKey?: string;
  readonly secretKey?: string;
  readonly tlsInsecure: boolean;
}

function buildAuthHeader(cfg: RancherTransportConfig): string {
  if (cfg.token) return `Bearer ${cfg.token}`;
  if (cfg.accessKey && cfg.secretKey) {
    const basic = Buffer.from(`${cfg.accessKey}:${cfg.secretKey}`, "utf8").toString("base64");
    return `Basic ${basic}`;
  }
  return "";
}

function knownSecretsOf(cfg: RancherTransportConfig | null): readonly (string | undefined)[] {
  return cfg ? [cfg.token, cfg.secretKey] : [];
}

/** Strip URL brackets from IPv6 hostnames (`[::1]` -> `::1`) for `http.request`. */
export function normalizeRequestHostname(hostname: string): string {
  return hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;
}

export function defaultNodeHttpGet(req: HttpGetRequest): Promise<HttpGetResponse> {
  if (req.signal?.aborted) {
    return Promise.reject(new Error("Request aborted."));
  }

  return new Promise<HttpGetResponse>((resolve, reject) => {
    const parsed = new URL(req.url);
    const isHttps = parsed.protocol === "https:";
    const mod = isHttps ? https : http;

    let settled = false;
    let deadlineTimer: ReturnType<typeof setTimeout> | null = null;

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      if (deadlineTimer) {
        clearTimeout(deadlineTimer);
        deadlineTimer = null;
      }
      req.signal?.removeEventListener("abort", onAbort);
      fn();
    };

    const options: https.RequestOptions = {
      method: "GET",
      hostname: normalizeRequestHostname(parsed.hostname),
      port: parsed.port || (isHttps ? 443 : 80),
      path: `${parsed.pathname}${parsed.search}`,
      headers: req.headers,
      timeout: req.timeoutMs,
      ...(isHttps ? { rejectUnauthorized: !req.tlsInsecure } : {}),
    };

    const clientReq = mod.request(options, (res) => {
      const status = res.statusCode ?? 0;
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      let truncated = false;

      res.on("data", (chunk: Buffer) => {
        if (totalBytes >= req.maxBytes) {
          truncated = true;
          res.destroy();
          return;
        }
        const remaining = req.maxBytes - totalBytes;
        if (chunk.length > remaining) {
          chunks.push(chunk.subarray(0, remaining));
          totalBytes += remaining;
          truncated = true;
          res.destroy();
          return;
        }
        chunks.push(chunk);
        totalBytes += chunk.length;
      });

      res.on("end", () => {
        finish(() => {
          resolve({
            status,
            body: Buffer.concat(chunks).toString("utf8"),
            truncated,
          });
        });
      });

      res.on("close", () => {
        if (settled) return;
        if (truncated) {
          finish(() => {
            resolve({
              status,
              body: Buffer.concat(chunks).toString("utf8"),
              truncated: true,
            });
          });
        } else if (!res.complete) {
          finish(() => reject(new Error("Connection closed prematurely before response completed.")));
        }
      });

      res.on("error", (err) => {
        if (truncated) {
          finish(() => {
            resolve({
              status,
              body: Buffer.concat(chunks).toString("utf8"),
              truncated: true,
            });
          });
          return;
        }
        finish(() => reject(err));
      });
    });

    const onAbort = () => {
      clientReq.destroy(new Error("Request aborted."));
    };
    req.signal?.addEventListener("abort", onAbort, { once: true });

    deadlineTimer = setTimeout(() => {
      clientReq.destroy(new Error(`Request timed out after ${req.timeoutMs}ms.`));
    }, req.timeoutMs);
    deadlineTimer.unref?.();

    clientReq.on("timeout", () => {
      clientReq.destroy(new Error(`Request timed out after ${req.timeoutMs}ms.`));
    });

    clientReq.on("error", (err) => {
      finish(() => reject(err));
    });

    clientReq.end();
  });
}

export class RancherHttpClient {
  private readonly getConfig: () => RancherTransportConfig | null;
  private readonly httpGet: HttpGetImpl;
  private readonly timeoutMs: number;

  constructor(params: {
    readonly getConfig: () => RancherTransportConfig | null;
    readonly httpGet?: HttpGetImpl;
    readonly timeoutMs?: number;
  }) {
    this.getConfig = params.getConfig;
    this.httpGet = params.httpGet ?? defaultNodeHttpGet;
    this.timeoutMs = params.timeoutMs ?? REQUEST_TIMEOUT_MS;
  }

  getKnownSecrets(): readonly (string | undefined)[] {
    return knownSecretsOf(this.getConfig());
  }

  getBasePath(): string {
    const serverUrl = this.getConfig()?.serverUrl;
    if (!serverUrl) return "";
    try {
      return new URL(serverUrl).pathname.replace(/\/+$/, "");
    } catch {
      return "";
    }
  }

  private requireConfig(): RancherTransportConfig {
    const cfg = this.getConfig();
    if (!cfg || !cfg.serverUrl) {
      throw new RancherApiError("Rancher is not configured. Run /rancher to connect or switch to Demo mode.", 0);
    }
    if (!cfg.token && !(cfg.accessKey && cfg.secretKey)) {
      throw new RancherApiError("Rancher credentials are missing. Run /rancher connect or set TEA_RANCHER_TOKEN.", 401);
    }
    return cfg;
  }

  async getText(
    pathAndQuery: string,
    opts: { readonly accept?: string; readonly maxBytes?: number; readonly signal?: AbortSignal } = {},
  ): Promise<{ readonly body: string; readonly truncated: boolean }> {
    const cfg = this.requireConfig();
    const secrets = knownSecretsOf(cfg);
    const authHeader = buildAuthHeader(cfg);
    const base = cfg.serverUrl.replace(/\/+$/, "");
    const suffix = pathAndQuery.startsWith("/") ? pathAndQuery : `/${pathAndQuery}`;
    const url = `${base}${suffix}`;

    let response: HttpGetResponse;
    try {
      response = await this.httpGet({
        url,
        headers: {
          Accept: opts.accept ?? "application/json",
          ...(authHeader ? { Authorization: authHeader } : {}),
          "User-Agent": "tea-rancher/0.1.0",
        },
        tlsInsecure: cfg.tlsInsecure,
        timeoutMs: this.timeoutMs,
        maxBytes: opts.maxBytes ?? MAX_RESPONSE_BYTES,
        signal: opts.signal,
      });
    } catch (err) {
      const msg = redactSecretText(err instanceof Error ? err.message : String(err), secrets);
      throw new RancherApiError(`Rancher request failed: ${sanitizeInline(msg)}`, 0);
    }

    if (response.status >= 300 && response.status < 400) {
      throw new RancherApiError(
        `Rancher API returned HTTP ${response.status} redirect (refused to prevent credential forwarding). Check server URL.`,
        response.status,
      );
    }

    if (response.status < 200 || response.status >= 300) {
      const detail = extractErrorDetail(response.body, secrets);
      throw new RancherApiError(
        `Rancher API HTTP ${response.status}${detail ? `: ${detail}` : ""}`,
        response.status,
      );
    }

    return { body: response.body, truncated: Boolean(response.truncated) };
  }

  async getJson<T = unknown>(
    pathAndQuery: string,
    opts: { readonly maxBytes?: number; readonly signal?: AbortSignal } = {},
  ): Promise<T> {
    const cfg = this.requireConfig();
    const cap = opts.maxBytes ?? MAX_RESPONSE_BYTES;
    const { body, truncated } = await this.getText(pathAndQuery, {
      accept: "application/json",
      maxBytes: cap,
      signal: opts.signal,
    });
    if (truncated) {
      throw new RancherApiError(
        `Rancher API response exceeded ${Math.round(cap / (1024 * 1024))} MiB safety limit (try narrowing by namespace).`,
        413,
      );
    }
    try {
      return JSON.parse(body) as T;
    } catch {
      const snippet = sanitizeInline(redactSecretText(body, knownSecretsOf(cfg))).slice(0, 160);
      throw new RancherApiError(`Rancher API returned invalid JSON: ${snippet}`, 502);
    }
  }
}

function extractErrorDetail(body: string, secrets: readonly (string | undefined)[]): string {
  const redacted = redactSecretText(body, secrets);
  try {
    const parsed = JSON.parse(redacted) as Record<string, unknown>;
    const msg =
      (typeof parsed.message === "string" && parsed.message) ||
      (typeof parsed.detail === "string" && parsed.detail) ||
      (typeof parsed.code === "string" && parsed.code) ||
      "";
    if (msg) return sanitizeInline(msg).slice(0, 200);
  } catch {
    // Plain text error body.
  }
  return sanitizeInline(redacted).slice(0, 200);
}
