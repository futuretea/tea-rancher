import { sliceByColumn, visibleWidth } from "@earendil-works/pi-tui";
import { describe, expect, it } from "vitest";
import { PixelCanvas } from "../src/pixel/canvas.js";
import { FENCE_COLORS, SPRITE_COLORS } from "../src/pixel/palette.js";
import { selectPodSprite } from "../src/pixel/sprites.js";
import { renderRanchScene } from "../src/pixel/ranch-scene.js";
import { RanchService } from "../src/ranch-service.js";

describe("UTF-8 half-block pixel canvas & ranch scene", () => {
  it("renders exact visibleWidth on every line with clean ANSI resets", () => {
    const canvas = new PixelCanvas(40, 8, [60, 140, 80]);
    canvas.fillRect(4, 2, 10, 5, [240, 200, 60]);
    canvas.set(0, 0, null);
    const lines = canvas.renderLines();
    expect(lines).toHaveLength(8);
    for (const line of lines) {
      expect(visibleWidth(line)).toBe(40);
      expect(line.endsWith("\x1b[0m")).toBe(true);
    }
  });

  it("keeps every animal frame rectangular, distinct and fully colored", () => {
    for (const health of ["healthy", "error", "warning"] as const) {
      for (let tick = 0; tick < 6; tick++) {
        const shapes = new Set<string>();
        for (const kind of ["cow", "bull", "dog", "sheep"] as const) {
          const sprite = selectPodSprite(kind, health, tick);
          expect(sprite.every((row) => row.length === sprite[0]!.length)).toBe(true);
          expect([...sprite.join("")].every((p) => p === "." || SPRITE_COLORS[p])).toBe(true);
          shapes.add(sprite.join(""));
        }
        expect(shapes.size).toBe(4);
      }
    }
  });

  it("keeps error and warning marks inside distinct clickable animals across moods and frames", async () => {
    const service = new RanchService({ agentDir: "/tmp/nonexistent-tea-rancher-test", env: { TEA_RANCHER_DEMO: "1" } });
    const snap = await service.getSnapshot("demo-prod");
    const index = snap.paddocks.findIndex((p) => p.pods[0]?.health === "error");
    const pad = snap.paddocks[index]!;
    for (const animalKind of ["cow", "bull", "dog", "sheep"] as const) {
      const pods = pad.pods.map((pod) => ({ ...pod, animalKind }));
      const snapshot = { ...snap, paddocks: [{ ...pad, pods }] };
      for (const mood of ["day", "sunset", "night"] as const) {
        for (let animTick = 0; animTick < 6; animTick++) {
          const scene = renderRanchScene(snapshot, {
            widthCols: 40, canvasRows: 8, animTick, mood, selectedSlotIndex: 0, selectedPodIndex: animTick % 2,
          });
          const [error, warning] = scene.animalHits;
          expect(error?.pod.health).toBe("error");
          expect(warning?.pod.health).toBe("warning");
          for (const hit of [error!, warning!]) {
            const body = scene.lines.slice(hit.yRowStart, hit.yRowEnd + 1)
              .map((line) => sliceByColumn(line, hit.xStart, hit.xEnd - hit.xStart + 1)).join("");
            const mark = hit === error ? SPRITE_COLORS.r! : SPRITE_COLORS.Z!;
            expect(body).toContain(mark.join(";"));
          }
        }
      }
    }
  });

  it("keeps hit targets disjoint and every selected pod reachable across herd windows", async () => {
    const service = new RanchService({ agentDir: "/tmp/nonexistent-tea-rancher-test", env: { TEA_RANCHER_DEMO: "1" } });
    const snap = await service.getSnapshot("demo-prod");
    const selectedSlotIndex = 2;
    const pods = snap.paddocks[selectedSlotIndex]!.pods;
    for (const widthCols of [40, 58, 80, 92, 100, 132]) {
      for (const canvasRows of [6, 8, 11, 12, 15, 18]) {
        for (const [selectedPodIndex, pod] of pods.entries()) {
          const scene = renderRanchScene(snap, { widthCols, canvasRows, animTick: 3, selectedSlotIndex, selectedPodIndex });
          expect(scene.animalHits.some((hit) => hit.pod === pod && hit.podIndex === selectedPodIndex)).toBe(true);
          const meta = scene.paddockMetas.find((m) => m.slotIndex === selectedSlotIndex)!;
          expect(meta.visiblePodCount + meta.hiddenPodCount).toBe(pods.length);
          for (const a of scene.animalHits) {
            const overlap = scene.animalHits.some((b) => a !== b && a.xStart <= b.xEnd && b.xStart <= a.xEnd
              && a.yRowStart <= b.yRowEnd && b.yRowStart <= a.yRowEnd);
            expect(overlap).toBe(false);
          }
        }
      }
    }
  });

  it("renders all 3 Demo Ranch clusters width-safely across 40..160 columns", async () => {
    const service = new RanchService({
      agentDir: "/tmp/nonexistent-tea-rancher-test",
      env: { TEA_RANCHER_DEMO: "1" },
      now: () => Date.parse("2026-12-29T12:00:00Z"),
    });

    const clusterIds = ["demo-prod", "demo-staging", "demo-edge"] as const;
    const widths = [40, 60, 80, 100, 120, 160] as const;

    for (const clusterId of clusterIds) {
      const snap = await service.getSnapshot(clusterId);
      for (const width of widths) {
        const res = renderRanchScene(snap, {
          widthCols: width,
          canvasRows: 11,
          animTick: 3,
          selectedSlotIndex: 0,
          selectedPodIndex: 0,
        });
        expect(res.lines).toHaveLength(11);
        for (const line of res.lines) {
          expect(visibleWidth(line)).toBe(width);
        }
        expect(res.paddockMetas.length).toBeGreaterThan(0);
        expect(res.animalHits.length).toBeGreaterThan(0);
        for (const hit of res.animalHits) {
          expect(hit.yRowStart).toBeGreaterThanOrEqual(0);
          expect(hit.yRowEnd).toBeLessThan(11);
          expect(hit.xStart).toBeGreaterThanOrEqual(0);
          expect(hit.xEnd).toBeLessThan(width);
        }
      }
    }

    // Short canvas (7 rows) keeps hitboxes strictly within 0..6 and windows cursor on large herds
    const prod = await service.getSnapshot("demo-prod");
    const compact = renderRanchScene(prod, {
      widthCols: 80,
      canvasRows: 7,
      animTick: 0,
      selectedSlotIndex: 1,
      selectedPodIndex: 4,
    });
    expect(compact.lines).toHaveLength(7);
    for (const hit of compact.animalHits) {
      expect(hit.yRowEnd).toBeLessThan(7);
    }
    expect(compact.animalHits.some((h) => h.slotIndex === 1 && h.podIndex === 4)).toBe(true);

    // Prod demo cluster includes unscheduled incubator slot
    expect(prod.stats.weather).toBe("storm");
    expect(prod.unscheduledPods.length).toBeGreaterThan(0);
    const prodScene = renderRanchScene(prod, {
      widthCols: 140,
      canvasRows: 12,
      animTick: 0,
      selectedSlotIndex: 3,
      selectedPodIndex: 0,
    });
    expect(prodScene.paddockMetas.some((m) => m.slot.isIncubator)).toBe(true);

    // Staging demo cluster is sunny and renders cleanly across all 3 lighting moods
    const stg = await service.getSnapshot("demo-staging");
    expect(stg.stats.weather).toBe("sunny");
    for (const mood of ["day", "sunset", "night"] as const) {
      for (let tick = 0; tick < 8; tick += 1) {
        const res = renderRanchScene(stg, {
          widthCols: 100,
          canvasRows: 12,
          animTick: tick,
          mood,
          selectedSlotIndex: 0,
          selectedPodIndex: 0,
        });
        expect(res.lines).toHaveLength(12);
        for (const line of res.lines) {
          expect(visibleWidth(line)).toBe(100);
        }
      }
    }

    // Selected alerting paddock retains red alert fence posts on its own border corners
    const alertSlotIdx = prod.paddocks.findIndex((p) => p.alertCount > 0);
    const alertSelectedScene = renderRanchScene(prod, {
      widthCols: 100,
      canvasRows: 12,
      animTick: 0,
      selectedSlotIndex: alertSlotIdx,
      selectedPodIndex: 0,
    });
    const alertMeta = alertSelectedScene.paddockMetas.find((m) => m.slotIndex === alertSlotIdx)!;
    const cornerCell = sliceByColumn(alertSelectedScene.lines[alertMeta.yRowStart]!, alertMeta.xStart, 1);
    expect(cornerCell).toContain(FENCE_COLORS.alertPost.join(";"));
  });
});
