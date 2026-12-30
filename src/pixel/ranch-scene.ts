/**
 * Full Rancher Pixel Farm scene composer.
 *
 * Composes sky (sun / clouds / storm lightning), rolling hills, Rancher red barn,
 * spinning windmill, wooden-fenced Node paddocks (plus an Incubator paddock when
 * unscheduled Pending pods exist), and animated Kubernetes animal sprites with
 * windowed cursor selection and strictly canvas-bounded click hit-boxes.
 */

import type { PaddockLoadTier, PaddockSnapshot, PodInfo, RanchSnapshot, RanchWeather } from "../types.js";
import { PixelCanvas, type Rgb, blendRgb } from "./canvas.js";
import {
  FENCE_COLORS,
  GRASS_PALETTES,
  type GrassPalette,
  INCUBATOR_GRASS,
  SPRITE_COLORS,
  WEATHER_PALETTES,
} from "./palette.js";
import { BARN_SPRITE, CURSOR_CHEVRON, WINDMILL_FRAMES, selectPodSprite } from "./sprites.js";

export interface PaddockSlot {
  readonly id: string;
  readonly isIncubator: boolean;
  readonly paddock?: PaddockSnapshot;
  readonly pods: readonly PodInfo[];
  readonly label: string;
  readonly rolesLabel: string;
  readonly ready: boolean;
  readonly loadTier: PaddockLoadTier;
  readonly cpuPercent: number;
  readonly memPercent: number;
  readonly alertCount: number;
}

export interface RenderedPaddockMeta {
  readonly slotIndex: number;
  readonly slot: PaddockSlot;
  readonly xStart: number;
  readonly xEnd: number;
  readonly yRowStart: number;
  readonly yRowEnd: number;
  readonly visiblePodCount: number;
  readonly hiddenPodCount: number;
  readonly podWindowStart: number;
}

export interface AnimalHitBox {
  readonly slotIndex: number;
  readonly podIndex: number;
  readonly pod: PodInfo;
  readonly xStart: number;
  readonly xEnd: number;
  readonly yRowStart: number;
  readonly yRowEnd: number;
}

export interface RanchSceneRenderResult {
  readonly lines: readonly string[];
  readonly paddockMetas: readonly RenderedPaddockMeta[];
  readonly animalHits: readonly AnimalHitBox[];
  readonly totalSlots: number;
  readonly slotsPerPage: number;
  readonly pageIndex: number;
  readonly totalPages: number;
}

const CONTROL_PLANE_ROLES = new Set(["control-plane", "controlplane", "master"]);

export function buildPaddockSlots(snapshot: RanchSnapshot): PaddockSlot[] {
  const slots: PaddockSlot[] = snapshot.paddocks.map((p) => ({
    id: `node:${p.node.name}`,
    isIncubator: false,
    paddock: p,
    pods: p.pods,
    label: p.node.name,
    rolesLabel: p.node.roles.some((r) => CONTROL_PLANE_ROLES.has(r.toLowerCase())) ? "CP" : "WK",
    ready: p.node.ready,
    loadTier: p.loadTier,
    cpuPercent: p.cpuPercent,
    memPercent: p.memPercent,
    alertCount: p.alertCount,
  }));

  if (snapshot.unscheduledPods.length > 0) {
    slots.push({
      id: "incubator:unscheduled",
      isIncubator: true,
      pods: snapshot.unscheduledPods,
      label: "孵化栏 (Pending)",
      rolesLabel: "PEND",
      ready: true,
      loadTier: "calm",
      cpuPercent: 0,
      memPercent: 0,
      alertCount: snapshot.unscheduledPods.length,
    });
  }

  return slots;
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function computeSlotsPerPage(widthCols: number): number {
  if (widthCols >= 132) return 4;
  if (widthCols >= 92) return 3;
  if (widthCols >= 58) return 2;
  return 1;
}

function drawSkyAndHorizon(
  canvas: PixelCanvas,
  skyHeightPx: number,
  weather: RanchWeather,
  animTick: number,
): void {
  const pal = WEATHER_PALETTES[weather];
  for (let y = 0; y < skyHeightPx; y += 1) {
    const t = skyHeightPx > 1 ? y / (skyHeightPx - 1) : 0;
    const rowColor = blendRgb(pal.skyTop, pal.skyBottom, t);
    canvas.drawHLine(0, y, canvas.width, rowColor);
  }

  for (let x = 0; x < canvas.width; x += 1) {
    const farH = 1 + Math.round((Math.sin(x * 0.08) + 1) * 1.1);
    const nearH = 1 + Math.round((Math.cos(x * 0.11 + 1.4) + 1) * 0.7);
    for (let dy = 0; dy < farH; dy += 1) {
      canvas.set(x, skyHeightPx - 1 - dy, pal.hillFar);
    }
    for (let dy = 0; dy < nearH; dy += 1) {
      canvas.set(x, skyHeightPx - 1 - dy, pal.hillNear);
    }
  }

  if (weather === "sunny") {
    const sx = 4;
    const sy = 1;
    canvas.fillRect(sx + 1, sy + 1, 3, 2, pal.sunCore);
    canvas.set(sx + 2, sy, pal.sunGlow);
    canvas.set(sx + 2, sy + 3, pal.sunGlow);
    canvas.set(sx, sy + 1, pal.sunGlow);
    canvas.set(sx + 4, sy + 2, pal.sunGlow);
    if (animTick % 2 === 0) {
      canvas.set(sx, sy, pal.sunGlow);
      canvas.set(sx + 4, sy, pal.sunGlow);
    }
  } else {
    drawCloud(canvas, 3, 1, pal.cloudLight, pal.cloudShade);
    if (weather === "storm" && animTick % 3 === 0 && skyHeightPx >= 8) {
      canvas.set(8, 4, pal.lightning);
      canvas.set(7, 5, pal.lightning);
      canvas.set(8, 6, pal.lightning);
      canvas.set(7, 7, pal.lightning);
    }
  }

  if (canvas.width >= 44) {
    const drift1 = (16 + animTick * 2) % Math.max(20, canvas.width - 28);
    drawCloud(canvas, drift1, 1, pal.cloudLight, pal.cloudShade);
  }
  if (canvas.width >= 76) {
    const drift2 = (Math.floor(canvas.width * 0.48) + animTick) % Math.max(24, canvas.width - 24);
    drawCloud(canvas, drift2, 2, pal.cloudLight, pal.cloudShade);
  }

  if (canvas.width >= 56 && skyHeightPx >= 10) {
    const barnX = canvas.width - 26;
    const barnY = skyHeightPx - BARN_SPRITE.length;
    canvas.blitSprite(barnX, barnY, BARN_SPRITE, SPRITE_COLORS);

    const millX = canvas.width - 11;
    const millY = skyHeightPx - WINDMILL_FRAMES[0]!.length;
    const millFrame = WINDMILL_FRAMES[Math.abs(animTick) % 2]!;
    canvas.blitSprite(millX, millY, millFrame, SPRITE_COLORS);
  }
}

function drawCloud(canvas: PixelCanvas, x: number, y: number, light: Rgb, shade: Rgb): void {
  canvas.drawHLine(x + 2, y, 5, light);
  canvas.drawHLine(x + 1, y + 1, 8, light);
  canvas.drawHLine(x, y + 2, 10, shade);
  canvas.drawHLine(x + 1, y + 2, 7, light);
}

function drawPaddockGround(
  canvas: PixelCanvas,
  x: number,
  y: number,
  w: number,
  h: number,
  pal: GrassPalette,
  seed: number,
): void {
  canvas.fillRect(x, y, w, h, pal.base);
  for (let py = y + 1; py < y + h - 1; py += 1) {
    for (let px = x + 1; px < x + w - 1; px += 1) {
      const n = ((px * 73856093) ^ (py * 19349663) ^ seed) >>> 0;
      const mod = n % 37;
      if (mod === 0 || mod === 1) canvas.set(px, py, pal.tuft);
      else if (mod === 2) canvas.set(px, py, pal.bright);
      else if (mod === 3 && py > y + 2) canvas.set(px, py, pal.accentA);
      else if (mod === 4 && py > y + 2) canvas.set(px, py, pal.accentB);
    }
  }
}

function drawWoodenFence(
  canvas: PixelCanvas,
  x: number,
  y: number,
  w: number,
  h: number,
  rail: Rgb,
  post: Rgb,
): void {
  canvas.drawRectBorder(x, y, w, h, rail);
  for (let px = x; px < x + w; px += 4) {
    canvas.set(px, y, post);
    canvas.set(px, y + h - 1, post);
  }
  for (let py = y; py < y + h; py += 3) {
    canvas.set(x, py, post);
    canvas.set(x + w - 1, py, post);
  }
  canvas.set(x, y, post);
  canvas.set(x + w - 1, y, post);
  canvas.set(x, y + h - 1, post);
  canvas.set(x + w - 1, y + h - 1, post);
}

export function renderRanchScene(
  snapshot: RanchSnapshot,
  opts: {
    readonly widthCols: number;
    readonly canvasRows: number;
    readonly animTick: number;
    readonly selectedSlotIndex: number;
    readonly selectedPodIndex: number;
  },
): RanchSceneRenderResult {
  const widthCols = Math.max(24, Math.floor(opts.widthCols));
  const canvasRows = Math.max(6, Math.min(18, Math.floor(opts.canvasRows)));
  const totalPxH = canvasRows * 2;
  const skyHeightPx = canvasRows >= 12 ? 10 : canvasRows >= 9 ? 8 : 4;
  const pastureY = skyHeightPx;
  const pastureH = Math.max(8, totalPxH - pastureY);

  const canvas = new PixelCanvas(widthCols, canvasRows, WEATHER_PALETTES[snapshot.stats.weather].soilEdge);
  drawSkyAndHorizon(canvas, skyHeightPx, snapshot.stats.weather, opts.animTick);
  canvas.fillRect(0, pastureY, widthCols, pastureH, WEATHER_PALETTES[snapshot.stats.weather].soilEdge);

  const slots = buildPaddockSlots(snapshot);
  const slotsPerPage = computeSlotsPerPage(widthCols);
  const totalPages = Math.max(1, Math.ceil(Math.max(1, slots.length) / slotsPerPage));
  const clampedSlot = Math.max(0, Math.min(opts.selectedSlotIndex, Math.max(0, slots.length - 1)));
  const pageIndex = Math.min(totalPages - 1, Math.floor(clampedSlot / slotsPerPage));
  const pageStart = pageIndex * slotsPerPage;
  const visibleSlots = slots.slice(pageStart, pageStart + slotsPerPage);

  const paddockMetas: RenderedPaddockMeta[] = [];
  const animalHits: AnimalHitBox[] = [];

  if (visibleSlots.length > 0) {
    const gap = visibleSlots.length > 1 ? 2 : 0;
    const marginX = widthCols >= 48 ? 1 : 0;
    const usableW = Math.max(12, widthCols - marginX * 2 - gap * (visibleSlots.length - 1));
    const baseW = Math.floor(usableW / visibleSlots.length);
    let cursorX = marginX;

    for (let i = 0; i < visibleSlots.length; i += 1) {
      const slot = visibleSlots[i]!;
      const globalSlotIdx = pageStart + i;
      const isLast = i === visibleSlots.length - 1;
      const paddockW = isLast ? Math.max(12, widthCols - marginX - cursorX) : baseW;
      const paddockY = pastureY;
      const paddockH = Math.max(8, pastureH);
      const isSelectedPaddock = globalSlotIdx === clampedSlot;

      const grassPal = slot.isIncubator ? INCUBATOR_GRASS : GRASS_PALETTES[slot.loadTier];
      drawPaddockGround(canvas, cursorX, paddockY, paddockW, paddockH, grassPal, hashSeed(slot.id));

      // Interior coordinates strictly inside the wooden fence border.
      const innerX = cursorX + 2;
      const innerY = paddockY + 1;
      const innerW = Math.max(0, paddockW - 4);
      const innerH = Math.max(0, paddockH - 2);

      const cellW = 9;
      const cellH = 7;
      const cols = Math.max(1, Math.floor(innerW / cellW));
      const rows = Math.max(1, Math.floor(innerH / cellH));
      const maxAnimals = cols * rows;

      // Window pods around selectedPodIndex so navigating large herds keeps the cursor visible.
      const clampedPodIdx =
        slot.pods.length > 0 ? Math.max(0, Math.min(opts.selectedPodIndex, slot.pods.length - 1)) : 0;
      const podWindowStart =
        isSelectedPaddock && slot.pods.length > maxAnimals
          ? Math.floor(clampedPodIdx / maxAnimals) * maxAnimals
          : 0;
      const visiblePods = slot.pods.slice(podWindowStart, podWindowStart + maxAnimals);

      for (let localIdx = 0; localIdx < visiblePods.length; localIdx += 1) {
        const globalPodIdx = podWindowStart + localIdx;
        const pod = visiblePods[localIdx]!;
        const gx = localIdx % cols;
        const gy = Math.floor(localIdx / cols);
        const sprite = selectPodSprite(pod.animalKind, pod.health, opts.animTick + globalPodIdx);
        const spriteW = sprite[0]?.length ?? 7;
        const spriteH = sprite.length;
        const maxDrawX = Math.max(innerX, cursorX + paddockW - 2 - spriteW);
        const maxDrawY = Math.max(innerY, paddockY + paddockH - 2 - spriteH);
        const drawX = Math.min(maxDrawX, innerX + gx * cellW + Math.max(0, Math.floor((cellW - spriteW) / 2)));
        const rawY = innerY + gy * cellH + Math.max(0, cellH - spriteH - 1);
        const drawY = Math.max(innerY, Math.min(maxDrawY, rawY));

        const isSelectedPod = isSelectedPaddock && globalPodIdx === clampedPodIdx;
        if (isSelectedPod) {
          const underlineY = Math.min(paddockY + paddockH - 2, drawY + spriteH);
          canvas.drawHLine(drawX, underlineY, spriteW, FENCE_COLORS.selected);
          const bounce = opts.animTick % 2;
          const chevX = drawX + Math.max(0, Math.floor((spriteW - 5) / 2));
          const chevY = Math.max(paddockY + 1, drawY - 3 - bounce);
          if (drawY >= paddockY + 3) {
            canvas.blitSprite(chevX, chevY, CURSOR_CHEVRON, SPRITE_COLORS);
          }
        }

        canvas.blitSprite(drawX, drawY, sprite, SPRITE_COLORS);

        const hitYStart = Math.max(0, Math.min(canvasRows - 1, Math.floor(drawY / 2)));
        const hitYEnd = Math.max(hitYStart, Math.min(canvasRows - 1, Math.floor((drawY + spriteH - 1) / 2)));
        animalHits.push({
          slotIndex: globalSlotIdx,
          podIndex: globalPodIdx,
          pod,
          xStart: drawX,
          xEnd: Math.min(widthCols - 1, drawX + spriteW - 1),
          yRowStart: hitYStart,
          yRowEnd: hitYEnd,
        });
      }

      // Draw fence last so sprites/highlights never overwrite fence borders.
      let rail = FENCE_COLORS.wood;
      let post = FENCE_COLORS.woodPost;
      if (isSelectedPaddock) {
        rail = FENCE_COLORS.selected;
        post = FENCE_COLORS.selectedPost;
      } else if (slot.isIncubator) {
        rail = FENCE_COLORS.incubator;
        post = FENCE_COLORS.incubatorPost;
      } else if (!slot.ready) {
        rail = FENCE_COLORS.offline;
        post = FENCE_COLORS.offlinePost;
      } else if (slot.alertCount > 0) {
        rail = FENCE_COLORS.alert;
        post = FENCE_COLORS.alertPost;
      }
      drawWoodenFence(canvas, cursorX, paddockY, paddockW, paddockH, rail, post);

      paddockMetas.push({
        slotIndex: globalSlotIdx,
        slot,
        xStart: cursorX,
        xEnd: cursorX + paddockW - 1,
        yRowStart: Math.max(0, Math.min(canvasRows - 1, Math.floor(paddockY / 2))),
        yRowEnd: Math.max(0, Math.min(canvasRows - 1, Math.floor((paddockY + paddockH - 1) / 2))),
        visiblePodCount: visiblePods.length,
        hiddenPodCount: Math.max(0, slot.pods.length - visiblePods.length),
        podWindowStart,
      });

      cursorX += paddockW + gap;
    }
  }

  return {
    lines: canvas.renderLines(),
    paddockMetas,
    animalHits,
    totalSlots: slots.length,
    slotsPerPage,
    pageIndex,
    totalPages,
  };
}
