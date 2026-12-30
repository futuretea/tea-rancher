/**
 * Configuration and credential persistence (`<agentDir>/tea-rancher.json`, 0600).
 *
 * Resolution precedence:
 * 1. Environment variables (`TEA_RANCHER_*`, `RANCHER_*`, `RANCHER_MCP_RANCHER_*`)
 * 2. Stored `<agentDir>/tea-rancher.json`
 * 3. Built-in Demo Ranch mode (when explicitly enabled or when no live server is configured)
 */

import { lstatSync, readFileSync } from "node:fs";
import { lstat, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import {
  ACCESS_KEY_ENV_KEYS,
  CONFIG_ENV,
  CONFIG_FILENAME,
  DEMO_ENV,
  SECRET_KEY_ENV_KEYS,
  TLS_INSECURE_ENV_KEYS,
  TOKEN_ENV_KEYS,
  TOKEN_FILE_ENV,
  URL_ENV_KEYS,
} from "./constants.js";
import { atomicWriteTextFile, hasUnsafeControlChars, parseJsonc, withFileLock } from "./fs-atomic.js";

export interface TeaRancherConfig {
  readonly serverUrl?: string;
  readonly token?: string;
  readonly accessKey?: string;
  readonly secretKey?: string;
  readonly tlsInsecure?: boolean;
  readonly defaultClusterId?: string;
  readonly demoMode?: boolean;
  readonly dockEnabled?: boolean;
}

export type AuthSource = "env-token" | "env-token-file" | "env-keys" | "stored" | "none";

export interface ResolvedRancherConfig {
  readonly serverUrl?: string;
  readonly token?: string;
  readonly accessKey?: string;
  readonly secretKey?: string;
  readonly tlsInsecure: boolean;
  readonly authSource: AuthSource;
  readonly configured: boolean;
  readonly demoMode: boolean;
  readonly defaultClusterId?: string;
  readonly dockEnabled: boolean;
  readonly configPath: string;
  readonly warning?: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function expandTilde(filePath: string): string {
  if (filePath === "~") return homedir();
  if (filePath.startsWith("~/")) return join(homedir(), filePath.slice(2));
  return filePath;
}

function firstEnv(env: NodeJS.ProcessEnv, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const val = env[key]?.trim();
    if (val) return val;
  }
  return undefined;
}

function parseBoolEnv(raw: string | undefined): boolean | undefined {
  if (!raw) return undefined;
  const lower = raw.trim().toLowerCase();
  if (lower === "1" || lower === "true" || lower === "yes" || lower === "on") return true;
  if (lower === "0" || lower === "false" || lower === "no" || lower === "off") return false;
  return undefined;
}

function isLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === "localhost" || lower === "127.0.0.1" || lower === "::1" || lower === "[::1]";
}

/**
 * Validate and normalize a Rancher server URL:
 * - Requires `https:` (or `http:` strictly for loopback hosts)
 * - Rejects embedded userinfo (`user:pass@`), query strings, fragments, and control chars
 * - Strips trailing `/` and trailing `/v3`
 */
export function normalizeRancherServerUrl(raw: string | undefined): { readonly url?: string; readonly error?: string } {
  const trimmed = raw?.trim();
  if (!trimmed) return {};
  if (hasUnsafeControlChars(trimmed)) {
    return { error: "Rancher server URL contains unsafe control characters." };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { error: "Invalid Rancher server URL (expected https://rancher.example.com)." };
  }
  if (parsed.username || parsed.password) {
    return { error: "Rancher server URL must not include embedded credentials." };
  }
  if (parsed.search || parsed.hash) {
    return { error: "Rancher server URL must not include query parameters or fragments." };
  }
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopbackHost(parsed.hostname))) {
    return { error: "Rancher server URL must use https:// (http:// is allowed only for localhost/loopback)." };
  }
  let pathname = parsed.pathname.replace(/\/+$/, "");
  if (pathname.endsWith("/v3")) {
    pathname = pathname.slice(0, -3).replace(/\/+$/, "");
  }
  return { url: `${parsed.origin}${pathname}` };
}

export function resolveConfigPath(agentDir: string, env: NodeJS.ProcessEnv = process.env): string {
  const override = env[CONFIG_ENV]?.trim();
  return override ? expandTilde(override) : join(agentDir, CONFIG_FILENAME);
}

export function readTeaRancherConfig(
  agentDir: string,
  env: NodeJS.ProcessEnv = process.env,
): TeaRancherConfig {
  try {
    const filePath = resolveConfigPath(agentDir, env);
    const st = lstatSync(filePath);
    if (st.isSymbolicLink() || !st.isFile()) return {};
    const parsed = parseJsonc(readFileSync(filePath, "utf8"));
    if (!isPlainObject(parsed)) return {};
    return {
      ...(typeof parsed.serverUrl === "string" && parsed.serverUrl.trim()
        ? { serverUrl: parsed.serverUrl.trim() }
        : {}),
      ...(typeof parsed.token === "string" && parsed.token.trim() ? { token: parsed.token.trim() } : {}),
      ...(typeof parsed.accessKey === "string" && parsed.accessKey.trim()
        ? { accessKey: parsed.accessKey.trim() }
        : {}),
      ...(typeof parsed.secretKey === "string" && parsed.secretKey.trim()
        ? { secretKey: parsed.secretKey.trim() }
        : {}),
      ...(typeof parsed.tlsInsecure === "boolean" ? { tlsInsecure: parsed.tlsInsecure } : {}),
      ...(typeof parsed.defaultClusterId === "string" && parsed.defaultClusterId.trim()
        ? { defaultClusterId: parsed.defaultClusterId.trim() }
        : {}),
      ...(typeof parsed.demoMode === "boolean" ? { demoMode: parsed.demoMode } : {}),
      ...(typeof parsed.dockEnabled === "boolean" ? { dockEnabled: parsed.dockEnabled } : {}),
    };
  } catch {
    return {};
  }
}

export async function writeTeaRancherConfig(
  agentDir: string,
  patch: Partial<{
    serverUrl: string | null;
    token: string | null;
    accessKey: string | null;
    secretKey: string | null;
    tlsInsecure: boolean | null;
    defaultClusterId: string | null;
    demoMode: boolean | null;
    dockEnabled: boolean | null;
  }>,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string> {
  const filePath = resolveConfigPath(agentDir, env);
  await withFileLock(filePath, async () => {
    let current: Record<string, unknown> = {};
    let exists = false;
    try {
      const st = await lstat(filePath);
      if (st.isSymbolicLink()) {
        throw new Error(`Refusing to operate on symbolic link: ${filePath}`);
      }
      if (!st.isFile()) {
        throw new Error(`Refusing to overwrite non-regular file: ${filePath}`);
      }
      exists = true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") {
        throw err;
      }
    }

    if (exists) {
      const raw = await readFile(filePath, "utf8");
      let parsed: unknown;
      try {
        parsed = parseJsonc(raw);
      } catch (err) {
        throw new Error(
          `Refusing to overwrite corrupt JSON config ${filePath}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      if (!isPlainObject(parsed)) {
        throw new Error(`Refusing to overwrite non-object JSON config: ${filePath}`);
      }
      current = { ...parsed };
    }

    for (const [key, value] of Object.entries(patch)) {
      if (value === null) {
        delete current[key];
      } else if (value !== undefined) {
        current[key] = value;
      }
    }

    await atomicWriteTextFile(filePath, `${JSON.stringify(current, null, 2)}\n`, { mode: 0o600 });
  });
  return filePath;
}

export function resolveRancherConfig(
  agentDir: string,
  env: NodeJS.ProcessEnv = process.env,
): ResolvedRancherConfig {
  const configPath = resolveConfigPath(agentDir, env);
  const stored = readTeaRancherConfig(agentDir, env);

  const rawUrl = firstEnv(env, URL_ENV_KEYS) ?? stored.serverUrl;
  const normalizedUrl = normalizeRancherServerUrl(rawUrl);
  const tlsEnv = parseBoolEnv(firstEnv(env, TLS_INSECURE_ENV_KEYS));
  const tlsInsecure = tlsEnv ?? stored.tlsInsecure ?? false;
  const demoEnv = parseBoolEnv(env[DEMO_ENV]);
  const dockEnabled = stored.dockEnabled ?? false;

  let warning = normalizedUrl.error;
  let token: string | undefined;
  let accessKey: string | undefined;
  let secretKey: string | undefined;
  let authSource: AuthSource = "none";

  const envToken = firstEnv(env, TOKEN_ENV_KEYS);
  const envTokenFile = env[TOKEN_FILE_ENV]?.trim();
  const envAccess = firstEnv(env, ACCESS_KEY_ENV_KEYS);
  const envSecret = firstEnv(env, SECRET_KEY_ENV_KEYS);

  if (envToken) {
    token = envToken;
    authSource = "env-token";
  } else if (envTokenFile) {
    const resolvedFile = resolve(expandTilde(envTokenFile));
    try {
      const st = lstatSync(resolvedFile);
      if (st.isSymbolicLink() || !st.isFile()) {
        warning = `${TOKEN_FILE_ENV} is not a regular file: ${resolvedFile}`;
      } else {
        const fileToken = readFileSync(resolvedFile, "utf8").trim();
        if (fileToken) {
          token = fileToken;
          authSource = "env-token-file";
        } else {
          warning = `${TOKEN_FILE_ENV} is empty: ${resolvedFile}`;
        }
      }
    } catch (err) {
      warning = `Failed to read ${TOKEN_FILE_ENV}: ${err instanceof Error ? err.message : String(err)}`;
    }
  } else if (envAccess && envSecret) {
    accessKey = envAccess;
    secretKey = envSecret;
    authSource = "env-keys";
  } else if (stored.token) {
    token = stored.token;
    authSource = "stored";
  } else if (stored.accessKey && stored.secretKey) {
    accessKey = stored.accessKey;
    secretKey = stored.secretKey;
    authSource = "stored";
  }

  const configured = Boolean(normalizedUrl.url && (token || (accessKey && secretKey)));
  const demoMode = demoEnv ?? stored.demoMode ?? false;

  return {
    serverUrl: normalizedUrl.url,
    token,
    accessKey,
    secretKey,
    tlsInsecure,
    authSource,
    configured,
    demoMode,
    defaultClusterId: stored.defaultClusterId,
    dockEnabled,
    configPath,
    ...(warning ? { warning } : {}),
  };
}

/** Validate a Rancher cluster ID to prevent URL path injection / traversal. */
export function validateClusterId(clusterId: string): string {
  const trimmed = clusterId.trim();
  if (!trimmed) {
    throw new Error("Cluster ID must not be empty.");
  }
  if (trimmed === "." || trimmed === ".." || /[/?#%\s\\]/.test(trimmed) || hasUnsafeControlChars(trimmed)) {
    throw new Error(`Invalid Rancher cluster ID: ${trimmed.slice(0, 48)}`);
  }
  return trimmed;
}

/** Validate a Kubernetes namespace or resource name segment. */
export function validateK8sSegment(value: string, label: string): string {
  const trimmed = value.trim();
  if (!trimmed || trimmed === "." || trimmed === ".." || /[/?#%\s\\]/.test(trimmed) || hasUnsafeControlChars(trimmed)) {
    throw new Error(`Invalid Kubernetes ${label}: ${trimmed.slice(0, 64)}`);
  }
  return trimmed;
}
