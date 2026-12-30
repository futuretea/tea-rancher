/**
 * Atomic 0600 filesystem writes (symlink-refusing, directory-locked),
 * JSONC parsing, terminal escape/BiDi sanitization, and high-confidence secret redaction.
 */

import { chmod, lstat, mkdir, rename, rmdir, unlink, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { FILE_LOCK_STALE_MS, FILE_LOCK_TIMEOUT_MS } from "./constants.js";

// Covers OSC, DCS/SOS/PM/APC (BEL or ST terminated), ECMA-48 CSI (including private bytes < = > ?),
// SS3 (\x1bO...), and 2-byte Fe escapes.
// eslint-disable-next-line no-control-regex
const TERMINAL_ESC_SEQ_RE =
  /\x1b(?:\][^\x07\x1b]*(?:\x07|\x1b\\)|[PX^_][^\x07\x1b]*(?:\x07|\x1b\\)|\[[0-?]*[ -/]*[@-~]|O[@-~]|[@-Z\\-_])/g;
// eslint-disable-next-line no-control-regex
const CONTROL_AND_BIDI_RE = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;
// eslint-disable-next-line no-control-regex
const MULTILINE_CONTROL_AND_BIDI_RE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;

const BEARER_RE = /(Bearer\s+)[A-Za-z0-9._~+/:-]+=*/gi;
const BASIC_RE = /(Basic\s+)[A-Za-z0-9+/]+=*/gi;
const RANCHER_TOKEN_RE = /\btoken-[a-z0-9]{4,}:[A-Za-z0-9_-]{8,}\b/gi;
const SCHEME_USERINFO_RE = /([a-z][a-z0-9+.-]*:\/\/)[^/@\s]+@/gi;
const PEM_BLOCK_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g;
const PEM_HEADER_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*/g;
const AWS_KEY_RE = /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g;
const GITHUB_TOKEN_RE = /\bgh[pousr]_[A-Za-z0-9_]{36,}\b/g;
const API_SK_KEY_RE = /\bsk-(?:ant-[A-Za-z0-9_-]{20,}|proj-[A-Za-z0-9_-]{20,}|[A-Za-z0-9]{32,})\b/g;
const GROQ_KEY_RE = /\bgsk_[A-Za-z0-9]{20,}\b/g;
const SLACK_TOKEN_RE = /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g;

const inProcessLocks = new Map<string, Promise<void>>();

export function stripAnsi(text: string): string {
  if (!text.includes("\x1b")) return text;
  let current = text;
  while (current.includes("\x1b")) {
    const next = current.replace(TERMINAL_ESC_SEQ_RE, "");
    if (next === current) break;
    current = next;
  }
  return current.includes("\x1b") ? stripTerminalSequences(current) : current;
}

export function sanitizeInline(text: string): string {
  return stripAnsi(text)
    .replace(/\r\n|\r|\n|\t/g, " ")
    .replace(CONTROL_AND_BIDI_RE, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function sanitizeMultiline(text: string, tabReplacement = "  "): string {
  return stripAnsi(text)
    .replace(/\r\n?/g, "\n")
    .replace(MULTILINE_CONTROL_AND_BIDI_RE, "")
    .replace(/\t/g, tabReplacement)
    .trimEnd();
}

export function hasUnsafeControlChars(text: string): boolean {
  CONTROL_AND_BIDI_RE.lastIndex = 0;
  return text.includes("\x1b") || CONTROL_AND_BIDI_RE.test(text);
}

/** Mask a Rancher token or access key for display. Never reveals full secret. */
export function maskToken(token: string): string {
  const trimmed = sanitizeInline(token);
  if (!trimmed) return "(none)";
  const colonIdx = trimmed.indexOf(":");
  if (colonIdx > 0 && colonIdx <= 20) {
    return `${trimmed.slice(0, colonIdx)}:***`;
  }
  if (trimmed.length <= 10) return "***";
  return `${trimmed.slice(0, 6)}…${trimmed.slice(-2)}`;
}

/**
 * Redact auth headers, Rancher tokens, URL/DSN userinfo credentials, PEM blocks,
 * high-confidence cloud/API tokens, and caller-provided secrets.
 * Always call BEFORE truncation.
 */
export function redactSecretText(text: string, knownSecrets: readonly (string | undefined)[] = []): string {
  let out = text
    .replace(PEM_BLOCK_RE, "[REDACTED PRIVATE KEY]")
    .replace(PEM_HEADER_RE, "[REDACTED PRIVATE KEY]")
    .replace(BEARER_RE, "$1[REDACTED]")
    .replace(BASIC_RE, "$1[REDACTED]")
    .replace(RANCHER_TOKEN_RE, "token-[REDACTED]")
    .replace(SCHEME_USERINFO_RE, "$1***@")
    .replace(AWS_KEY_RE, "[REDACTED:aws-key]")
    .replace(GITHUB_TOKEN_RE, "[REDACTED:github-token]")
    .replace(API_SK_KEY_RE, "[REDACTED:api-key]")
    .replace(GROQ_KEY_RE, "[REDACTED:groq-key]")
    .replace(SLACK_TOKEN_RE, "[REDACTED:slack-token]");

  for (const secret of knownSecrets) {
    const trimmed = secret?.trim();
    if (trimmed && trimmed.length >= 6) {
      out = out.split(trimmed).join("[REDACTED]");
    }
  }
  return out;
}

export function parseJsonc(text: string): unknown {
  return JSON.parse(stripJsonComments(text.replace(/^\uFEFF/, "")));
}

function stripJsonComments(text: string): string {
  let out = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i += 1;
      if (i < text.length) out += "\n";
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i += 1;
      i += 1;
      continue;
    }
    out += ch;
  }
  return out;
}

async function assertPathNotSymlink(filePath: string, expected: "file" | "dir"): Promise<number | undefined> {
  try {
    const st = await lstat(filePath);
    if (st.isSymbolicLink()) {
      throw new Error(`Refusing to operate on symbolic link: ${filePath}`);
    }
    if (expected === "file" && !st.isFile()) {
      throw new Error(`Expected regular file path: ${filePath}`);
    }
    if (expected === "dir" && !st.isDirectory()) {
      throw new Error(`Expected directory path: ${filePath}`);
    }
    return st.mode & 0o777;
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return undefined;
    throw err;
  }
}

async function ensureSafeParentDir(filePath: string): Promise<void> {
  const parent = dirname(resolve(filePath));
  const mode = await assertPathNotSymlink(parent, "dir");
  if (mode === undefined) {
    await mkdir(parent, { recursive: true, mode: 0o700 });
    await assertPathNotSymlink(parent, "dir");
  }
}

async function acquireDirectoryLock(lockDir: string): Promise<() => Promise<void>> {
  const deadline = Date.now() + FILE_LOCK_TIMEOUT_MS;
  let delayMs = 15;

  for (;;) {
    try {
      await mkdir(lockDir, { mode: 0o700 });
      const owned = await lstat(lockDir);
      return async () => {
        try {
          const current = await lstat(lockDir);
          if (current.ino === owned.ino && current.mtimeMs === owned.mtimeMs) {
            await rmdir(lockDir);
          }
        } catch {
          // Lock already cleared.
        }
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== "EEXIST") throw err;
      try {
        const st = await lstat(lockDir);
        if (st.isDirectory() && Date.now() - st.mtimeMs > FILE_LOCK_STALE_MS) {
          await rmdir(lockDir).catch(() => {});
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for lock: ${lockDir}`);
      }
      await new Promise((r) => setTimeout(r, delayMs));
      delayMs = Math.min(delayMs * 2, 120);
    }
  }
}

export async function withFileLock<T>(filePath: string, fn: () => Promise<T>): Promise<T> {
  const resolved = resolve(filePath);
  const lockDir = `${resolved}.lock`;
  await ensureSafeParentDir(resolved);

  const prev = inProcessLocks.get(resolved) ?? Promise.resolve();
  let releaseInProcess!: () => void;
  const current = new Promise<void>((r) => {
    releaseInProcess = r;
  });
  const chained = prev.then(() => current);
  inProcessLocks.set(resolved, chained);

  await prev;
  let releaseDir: (() => Promise<void>) | undefined;
  try {
    releaseDir = await acquireDirectoryLock(lockDir);
    return await fn();
  } finally {
    if (releaseDir) await releaseDir();
    releaseInProcess();
    if (inProcessLocks.get(resolved) === chained) {
      inProcessLocks.delete(resolved);
    }
  }
}

export async function atomicWriteTextFile(
  filePath: string,
  content: string,
  options: { readonly mode?: number } = {},
): Promise<void> {
  const resolved = resolve(filePath);
  await ensureSafeParentDir(resolved);
  const existingMode = await assertPathNotSymlink(resolved, "file");
  const mode = options.mode ?? existingMode ?? 0o600;
  const tmpPath = `${resolved}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;

  try {
    await writeFile(tmpPath, content, { encoding: "utf8", mode, flag: "wx" });
    await chmod(tmpPath, mode);
    await assertPathNotSymlink(resolved, "file");
    await rename(tmpPath, resolved);
  } catch (err) {
    await unlink(tmpPath).catch(() => {});
    throw err;
  }
}
