import { describe, expect, it } from "vitest";
import {
  formatAge,
  formatCpuMillis,
  formatMemoryBytes,
  parseCpuMillis,
  parseMemoryBytes,
  redactK8sSecretObject,
} from "../src/k8s-quantities.js";

describe("k8s quantities & Secret masking", () => {
  it("parses CPU and memory quantities accurately", () => {
    expect(parseCpuMillis("500m")).toBe(500);
    expect(parseCpuMillis("2")).toBe(2000);
    expect(parseCpuMillis("1.5")).toBe(1500);
    expect(parseCpuMillis("250000000n")).toBe(250);
    expect(formatCpuMillis(450)).toBe("450m");
    expect(formatCpuMillis(2500)).toBe("2.5c");

    expect(parseMemoryBytes("256Mi")).toBe(256 * 1024 * 1024);
    expect(parseMemoryBytes("2Gi")).toBe(2 * 1024 * 1024 * 1024);
    expect(parseMemoryBytes("500M")).toBe(500_000_000);
    expect(parseMemoryBytes("1e9")).toBe(1_000_000_000);
    expect(parseMemoryBytes("512e6")).toBe(512_000_000);
    expect(formatMemoryBytes(2 * 1024 ** 3)).toBe("2.0Gi");
    expect(formatMemoryBytes(256 * 1024 ** 2)).toBe("256Mi");

    const now = Date.parse("2026-12-29T12:00:00Z");
    expect(formatAge("2026-12-29T11:55:00Z", now)).toBe("5m");
    expect(formatAge("2026-12-27T12:00:00Z", now)).toBe("2d");
  });

  it("unconditionally masks Secret and SecretList items (even when items omit kind)", () => {
    const secretList = {
      kind: "SecretList",
      items: [
        {
          metadata: {
            name: "db-creds",
            annotations: {
              "kubectl.kubernetes.io/last-applied-configuration": '{"data":{"password":"plain"}}',
              "other": "keep",
            },
          },
          data: { password: "c2VjcmV0", tlsKey: "a2V5" },
          stringData: { apiKey: "sk_live_123" },
        },
      ],
    };

    const masked = redactK8sSecretObject(secretList);
    const item = masked.items[0]!;
    expect(item.data.password).toBe("***");
    expect(item.data.tlsKey).toBe("***");
    expect(item.stringData.apiKey).toBe("***");
    expect(item.metadata.annotations["kubectl.kubernetes.io/last-applied-configuration"]).toBe("***");
    expect(item.metadata.annotations.other).toBe("keep");
  });
});
