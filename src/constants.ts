/**
 * Constants, environment variable names, tool identifiers, and hard bounds
 * for `@futuretea/tea-rancher` (strictly read-only).
 */

export const EXTENSION_NAME = "@futuretea/tea-rancher";
export const CONFIG_FILENAME = "tea-rancher.json";

export const CONFIG_ENV = "TEA_RANCHER_CONFIG";
export const URL_ENV_KEYS = [
  "TEA_RANCHER_URL",
  "RANCHER_SERVER_URL",
  "RANCHER_MCP_RANCHER_SERVER_URL",
] as const;
export const TOKEN_ENV_KEYS = [
  "TEA_RANCHER_TOKEN",
  "RANCHER_TOKEN",
  "RANCHER_MCP_RANCHER_TOKEN",
] as const;
export const TOKEN_FILE_ENV = "TEA_RANCHER_TOKEN_FILE";
export const ACCESS_KEY_ENV_KEYS = [
  "TEA_RANCHER_ACCESS_KEY",
  "RANCHER_ACCESS_KEY",
  "RANCHER_MCP_RANCHER_ACCESS_KEY",
] as const;
export const SECRET_KEY_ENV_KEYS = [
  "TEA_RANCHER_SECRET_KEY",
  "RANCHER_SECRET_KEY",
  "RANCHER_MCP_RANCHER_SECRET_KEY",
] as const;
export const TLS_INSECURE_ENV_KEYS = [
  "TEA_RANCHER_TLS_INSECURE",
  "RANCHER_TLS_INSECURE",
  "RANCHER_MCP_RANCHER_TLS_INSECURE",
] as const;
export const DEMO_ENV = "TEA_RANCHER_DEMO";

export const TOOL_OVERVIEW = "rancher_overview";
export const TOOL_INSPECT = "rancher_inspect";
export const TOOL_LOGS = "rancher_logs";
export const ALL_RANCHER_TOOLS = [TOOL_OVERVIEW, TOOL_INSPECT, TOOL_LOGS] as const;

export const STATUS_KEY = "tea-rancher-status";
export const DOCK_WIDGET_KEY = "tea-rancher-dock";

export const REQUEST_TIMEOUT_MS = 15_000;
export const SNAPSHOT_CACHE_TTL_MS = 15_000;
export const POLL_INTERVAL_MS = 20_000;
export const ANIMATION_TICK_MS = 360;
export const NOTICE_TTL_MS = 4_200;

export const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
export const MAX_LOG_BYTES = 256 * 1024;
export const DEFAULT_LOG_TAIL_LINES = 80;
export const MAX_LOG_TAIL_LINES = 500;
export const MAX_TOOL_OUTPUT_CHARS = 24_000;

export const FILE_LOCK_STALE_MS = 30_000;
export const FILE_LOCK_TIMEOUT_MS = 5_000;
