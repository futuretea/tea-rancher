import { mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  normalizeRancherServerUrl,
  readTeaRancherConfig,
  resolveRancherConfig,
  validateClusterId,
  validateK8sSegment,
  writeTeaRancherConfig,
} from "../src/config.js";
import { maskToken, redactSecretText, sanitizeInline, sanitizeMultiline } from "../src/fs-atomic.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "tea-rancher-cfg-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("config & security invariants", () => {
  it("normalizes https URLs and strips /v3 while rejecting unsafe URLs", () => {
    expect(normalizeRancherServerUrl("https://rancher.example.com/v3/")).toEqual({
      url: "https://rancher.example.com",
    });
    expect(normalizeRancherServerUrl("http://127.0.0.1:8443/v3")).toEqual({
      url: "http://127.0.0.1:8443",
    });
    expect(normalizeRancherServerUrl("http://rancher.example.com").error).toMatch(/https:\/\//);
    expect(normalizeRancherServerUrl("http://rancher.example.com").error).toMatch(/必须使用/);
    expect(normalizeRancherServerUrl("https://user:pass@rancher.example.com").error).toMatch(/内嵌账号密码/);
    expect(normalizeRancherServerUrl("https://rancher.example.com?foo=bar").error).toMatch(/查询参数/);
    expect(normalizeRancherServerUrl("https://rancher.example.com\x1b[31m").error).toMatch(/控制字符/);
    expect(normalizeRancherServerUrl("not a url").error).toMatch(/格式无效/);
  });

  it("rejects path traversal and injection in cluster IDs and k8s segments", () => {
    expect(validateClusterId("c-m-abc123")).toBe("c-m-abc123");
    expect(() => validateClusterId("")).toThrow();
    expect(() => validateClusterId("../local")).toThrow();
    expect(() => validateClusterId("c-123/foo")).toThrow();
    expect(() => validateClusterId("c-123?admin=1")).toThrow();
    expect(() => validateClusterId("c-123%2fother")).toThrow();
    expect(() => validateK8sSegment("../kube-system", "namespace")).toThrow();
  });

  it("persists config atomically with 0600 permissions and refuses symlinks", async () => {
    const dir = makeTempDir();
    const path = await writeTeaRancherConfig(dir, {
      serverUrl: "https://rancher.example.com",
      token: "token-abc12:supersecretvalue999",
      tlsInsecure: true,
      defaultClusterId: "c-prod1",
    });

    const st = statSync(path);
    expect(st.mode & 0o777).toBe(0o600);

    const read = readTeaRancherConfig(dir, {});
    expect(read.serverUrl).toBe("https://rancher.example.com");
    expect(read.token).toBe("token-abc12:supersecretvalue999");
    expect(read.tlsInsecure).toBe(true);
    expect(read.defaultClusterId).toBe("c-prod1");

    const resolved = resolveRancherConfig(dir, {});
    expect(resolved.configured).toBe(true);
    expect(resolved.authSource).toBe("stored");
    expect(resolved.tlsFromEnv).toBe(false);

    // Env overrides stored credentials
    const envResolved = resolveRancherConfig(dir, {
      TEA_RANCHER_TOKEN: "token-env99:overridevalue888",
      TEA_RANCHER_TLS_INSECURE: "false",
    });
    expect(envResolved.authSource).toBe("env-token");
    expect(envResolved.token).toBe("token-env99:overridevalue888");
    expect(envResolved.tlsInsecure).toBe(false);
    expect(envResolved.tlsFromEnv).toBe(true);

    // Symlink target must be refused
    const targetFile = join(dir, "real.json");
    writeFileSync(targetFile, "{}\n");
    const linkPath = join(dir, "link.json");
    symlinkSync(targetFile, linkPath);
    await expect(
      writeTeaRancherConfig(dir, { token: "token-x:12345678" }, { TEA_RANCHER_CONFIG: linkPath }),
    ).rejects.toThrow(/symbolic link/);

    // Corrupt JSON config must NOT be wiped
    const corruptPath = join(dir, "corrupt.json");
    writeFileSync(corruptPath, "{ invalid json", { mode: 0o600 });
    await expect(
      writeTeaRancherConfig(dir, { dockEnabled: true }, { TEA_RANCHER_CONFIG: corruptPath }),
    ).rejects.toThrow(/corrupt JSON/);
    const nonObjPath = join(dir, "array.json");
    writeFileSync(nonObjPath, "[1, 2, 3]\n", { mode: 0o600 });
    await expect(
      writeTeaRancherConfig(dir, { dockEnabled: true }, { TEA_RANCHER_CONFIG: nonObjPath }),
    ).rejects.toThrow(/non-object JSON/);
  });

  it("reads token from regular file env var and rejects symlink token file", () => {
    const dir = makeTempDir();
    const tokenFile = join(dir, "tok");
    writeFileSync(tokenFile, "token-file1:secretvalue1234\n", { mode: 0o600 });

    const ok = resolveRancherConfig(dir, {
      TEA_RANCHER_URL: "https://rancher.local",
      TEA_RANCHER_TOKEN_FILE: tokenFile,
    });
    expect(ok.configured).toBe(true);
    expect(ok.authSource).toBe("env-token-file");

    const linkTok = join(dir, "tok-link");
    symlinkSync(tokenFile, linkTok);
    const blocked = resolveRancherConfig(dir, {
      TEA_RANCHER_URL: "https://rancher.local",
      TEA_RANCHER_TOKEN_FILE: linkTok,
    });
    expect(blocked.configured).toBe(false);
    expect(blocked.warning).toMatch(/不是普通文件/);
  });

  it("masks tokens and redacts bearer/basic/rancher/PEM secrets and ANSI/BiDi escapes", () => {
    expect(maskToken("token-abc12:verysecret123")).toBe("token-abc12:***");
    const pkcs8Pem = [
      ["-----BEGIN", " PRIVATE KEY-----"].join(""),
      "MIIEvQIBADANBg",
      ["-----END", " PRIVATE KEY-----"].join(""),
    ].join("\n");
    const rsaPem = [
      ["-----BEGIN", " RSA ", "PRIVATE KEY-----"].join(""),
      "RSABODY12345",
      ["-----END", " RSA ", "PRIVATE KEY-----"].join(""),
    ].join("\n");
    const syntheticRancherToken = ["token-xyz99", ["abcdef", "gh123456"].join("")].join(":");
    const dirty = [
      "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig",
      "Authorization: Basic dXNlcjpwYXNz",
      syntheticRancherToken,
      "https://admin:hunter2@rancher.example.com/v3",
      pkcs8Pem,
      rsaPem,
      "postgres://dbadmin:superpass@db.internal:5432/app",
      "redis://:redispass123@cache.internal:6379/0",
      "AKIAIOSFODNN7EXAMPLE",
      "ghp_1234567890abcdefghijklmnopqrstuvwxyz1234",
      "customSecretValue999",
    ].join("\n");

    const redacted = redactSecretText(dirty, ["customSecretValue999"]);
    expect(redacted).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(redacted).not.toContain("dXNlcjpwYXNz");
    expect(redacted).not.toContain("abcdefgh123456");
    expect(redacted).not.toContain("hunter2");
    expect(redacted).not.toContain("MIIEvQIBADANBg");
    expect(redacted).not.toContain("RSABODY12345");
    expect(redacted).not.toContain("superpass");
    expect(redacted).not.toContain("redispass123");
    expect(redacted).not.toContain("AKIAIOSFODNN7EXAMPLE");
    expect(redacted).not.toContain("ghp_1234567890");
    expect(redacted).not.toContain("customSecretValue999");

    expect(sanitizeInline("pod-\x1b[31mred\x1b[0m\x1b[>1u\x1bOP\u202e\nnext")).toBe("pod-red next");
    expect(sanitizeMultiline("line1\x1b]0;title\x07\r\n\tline2\u202e")).toBe("line1\n  line2");
  });
});
