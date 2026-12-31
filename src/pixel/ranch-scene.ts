/**
 * Full Rancher Pixel Farm scene composer with atmospheric micro-effects,
 * day/sunset/night moods, living staggered herd micro-motion, paddock props
 * (control-plane antenna, worker water trough, wooden gate), breathing golden
 * selection spotlight, and strictly canvas-bounded click hit-boxes.
 */

import type { PaddockLoadTier, PaddockSnapshot, PodInfo, RanchSnapshot } from "../types.js";
import { drawPaddockParticles, drawSkyAndHorizon, drawSkyRain } from "./atmosphere.js";
import { PixelCanvas, type Rgb, blendRgb } from "./canvas.js";
import {
  FENCE_COLORS,
  GRASS_PALETTES,
  type GrassPalette,
  INCUBATOR_GRASS,
  PARTICLE_COLORS,
  SPRITE_COLORS,
  type SceneMood,
  resolveMoodWeatherPalette,
  tintGrassForMood,
} from "./palette.js";
import { selectPodSprite } from "./sprites.js";

export interface PaddockSlot {
  readonly id: string;
  readonly isIncubator: boolean;
  readonly paddock?: PaddockSnapshot;
  readonly pods: readonly PodInfo[];
  readonly label: string;
  readonly rolesLabel: string;
  readonly isControlPlane: boolean;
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
  const slots: PaddockSlot[] = snapshot.paddocks.map((p) => {
    const isCp = p.node.roles.some((r) => CONTROL_PLANE_ROLES.has(r.toLowerCase()));
    return {
      id: `node:${p.node.name}`,
      isIncubator: false,
      paddock: p,
      pods: p.pods,
      label: p.node.name,
      rolesLabel: isCp ? "CP" : "WK",
      isControlPlane: isCp,
      ready: p.node.ready,
      loadTier: p.loadTier,
      cpuPercent: p.cpuPercent,
      memPercent: p.memPercent,
      alertCount: p.alertCount,
    };
  });

  if (snapshot.unscheduledPods.length > 0) {
    slots.push({
      id: "incubator:unscheduled",
      isIncubator: true,
      pods: snapshot.unscheduledPods,
      label: "孵化栏 (Pending)",
      rolesLabel: "PEND",
      isControlPlane: false,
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

function drawPaddockGround(
  canvas: PixelCanvas,
  x: number,
  y: number,
  w: number,
  h: number,
  pal: GrassPalette,
  seed: number,
  animTick: number,
): void {
  canvas.fillRect(x, y, w, h, pal.base);
  const shimmerPhase = Math.floor(animTick / 3);
  for (let py = y + 1; py < y + h - 1; py += 1) {
    for (let px = x + 1; px < x + w - 1; px += 1) {
      const n = ((px * 73856093) ^ (py * 19349663) ^ seed) >>> 0;
      const mod = n % 127;
      if (mod === 0 || mod === 1) canvas.set(px, py, pal.tuft);
      else if (mod === 2) canvas.set(px, py, pal.bright);
      else if (mod === 3 && py > y + 2) {
        canvas.set(px, py, (n + shimmerPhase) % 5 === 0 ? pal.bright : pal.accentA);
      } else if (mod === 4 && py > y + 2) {
        canvas.set(px, py, pal.accentB);
      }
    }
  }
}

/** Draw subtle role-specific prop inside paddock corner (CP beacon antenna or worker water trough). */
function drawPaddockProps(
  canvas: PixelCanvas,
  x: number,
  y: number,
  w: number,
  h: number,
  slot: PaddockSlot,
  animTick: number,
): void {
  if (w < 20 || h < 8 || slot.isIncubator) return;
  if (slot.pods.length > 0 && h < 14) return;

  if (slot.isControlPlane) {
    // Tiny control-plane radio antenna in top-right interior corner
    const ax = x + w - 3;
    const ay = y + 1;
    canvas.set(ax, ay + 1, PARTICLE_COLORS.antennaMetal);
    canvas.set(ax, ay + 2, PARTICLE_COLORS.antennaMetal);
    const led = !slot.ready
      ? PARTICLE_COLORS.beaconRed
      : animTick % 3 === 0
        ? PARTICLE_COLORS.antennaLed
        : PARTICLE_COLORS.antennaMetal;
    canvas.set(ax, ay, led);
  } else if (slot.ready) {
    // Cozy wooden water trough with gentle rippling water in bottom-right corner
    const tx = x + w - 6;
    const ty = y + h - 3;
    canvas.drawHLine(tx, ty + 1, 4, PARTICLE_COLORS.troughWood);
    const ripple = animTick % 2 === 0;
    canvas.set(tx, ty, PARTICLE_COLORS.troughWood);
    canvas.set(tx + 1, ty, ripple ? PARTICLE_COLORS.waterB : PARTICLE_COLORS.waterA);
    canvas.set(tx + 2, ty, ripple ? PARTICLE_COLORS.waterA : PARTICLE_COLORS.waterB);
    canvas.set(tx + 3, ty, PARTICLE_COLORS.troughWood);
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
  isSelected: boolean,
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
  // Wooden paddock gate centered along bottom rail
  if (w >= 16) {
    const gateW = 4;
    const gx = x + Math.floor((w - gateW) / 2);
    const gateColor = isSelected ? FENCE_COLORS.selectedBright : FENCE_COLORS.gate;
    canvas.drawHLine(gx, y + h - 1, gateW, gateColor);
    canvas.set(gx - 1, y + h - 1, post);
    canvas.set(gx + gateW, y + h - 1, post);
  }
  canvas.set(x, y, post);
  canvas.set(x + w - 1, y, post);
  canvas.set(x, y + h - 1, post);
  canvas.set(x + w - 1, y + h - 1, post);
}

/** Staggered deterministic micro-wander (`0` or `1` px) so animals feel alive without colliding. */
function computeIdleWanderX(pod: PodInfo, seed: number, animTick: number): number {
  if (pod.health === "succeeded" || pod.health === "terminating") return 0;
  if (pod.health === "pending") {
    // Gentle hatching egg wobble every sixth tick
    return (animTick + seed) % 6 === 0 ? 1 : 0;
  }
  const cycle = Math.floor((animTick + (seed % 11)) / 3) % 6;
  return cycle === 2 || cycle === 3 ? 1 : 0;
}

// Reserve a separate column of grass between the portrait and the badge.
const CELL_W = 13;
const CELL_H = 8;
const ERROR_MARK = ["rRr", "RWR", "RWR", "RRR", "rWr"];
const WARNING_MARK = ["AZA", "ZFZ", "ZFZ", "ZZZ", "AFA"];

function drawAnimal(
  canvas: PixelCanvas,
  pod: PodInfo,
  x: number,
  y: number,
  width: number,
  tick: number,
  selected: boolean,
  grass: Rgb,
): Pick<AnimalHitBox, "xStart" | "xEnd"> {
  const seed = hashSeed(`${pod.namespace}/${pod.name}`);
  const frame = Math.floor((tick + (seed % 7)) / 2);
  const sprite = selectPodSprite(pod.animalKind, pod.health, frame);
  const spriteW = sprite[0]!.length;
  const mark = pod.health === "error" ? ERROR_MARK : pod.health === "warning" ? WARNING_MARK : null;
  const hitWidth = spriteW + 1 + (mark ? mark[0]!.length : 0);
  const xStart = x + Math.floor((width - hitWidth) / 2);
  const left = xStart + (mark ? 0 : computeIdleWanderX(pod, seed, tick));
  const floor = y + CELL_H - 1;
  // Clear busy textures and rain behind the face and its status marker.
  canvas.fillRect(xStart, y, hitWidth, CELL_H, grass);
  canvas.blitSprite(left, floor - sprite.length, sprite, SPRITE_COLORS);

  if (mark) {
    const markX = left + spriteW + 1;
    canvas.blitSprite(markX, y + 1, mark, SPRITE_COLORS);
    if (pod.health === "error") {
      const phase = (tick + seed) % 3;
      canvas.set(markX + phase, y, phase === 0 ? PARTICLE_COLORS.crashEmber : PARTICLE_COLORS.crashSmoke);
    }
  }
  if (selected) {
    const glow = blendRgb(FENCE_COLORS.selected, FENCE_COLORS.selectedBright, (Math.sin(tick * 0.9) + 1) / 2);
    canvas.drawHLine(left, floor, spriteW, glow);
    canvas.set(left, floor - 1, glow);
    canvas.set(left + spriteW - 1, floor - 1, glow);
  }
  // Keep the clickable area still as the animal wanders, including the badge.
  return { xStart, xEnd: xStart + hitWidth - 1 };
}

function drawHerd(
  canvas: PixelCanvas,
  paddock: Pick<RenderedPaddockMeta, "slot" | "slotIndex" | "xStart" | "xEnd" | "yRowStart">,
  selectedIndex: number | undefined,
  tick: number,
  grass: Rgb,
  hits: AnimalHitBox[],
): Pick<RenderedPaddockMeta, "visiblePodCount" | "hiddenPodCount" | "podWindowStart"> {
  const { slot, slotIndex, xStart, xEnd } = paddock;
  const x = xStart + 1;
  const width = xEnd - x;
  const y = paddock.yRowStart * 2 + 1;
  const height = canvas.height - y - 1;
  const cols = Math.floor(width / CELL_W);
  const capacity = cols * Math.floor(height / CELL_H);
  const count = slot.pods.length;
  const selected = selectedIndex === undefined ? -1 : Math.max(0, Math.min(selectedIndex, count - 1));
  const start = selected < 0 ? 0 : Math.floor(selected / capacity) * capacity;
  const visible = Math.min(capacity, count - start);
  const rows = Math.ceil(visible / cols);
  const cellWidth = Math.floor(width / cols);
  const stride = height - rows * CELL_H >= (rows - 1) * 2 ? CELL_H + 2 : CELL_H;
  const top = y + Math.floor((height - (rows - 1) * stride - CELL_H) / 2);

  for (let i = 0; i < visible; i++) {
    const podIndex = start + i;
    const pod = slot.pods[podIndex]!;
    const row = Math.floor(i / cols);
    const inRow = Math.min(cols, visible - row * cols);
    const left = x + Math.floor((width - inRow * cellWidth) / 2) + (i % cols) * cellWidth;
    const rowY = top + row * stride;
    const bounds = drawAnimal(canvas, pod, left, rowY, cellWidth, tick, selected === podIndex, grass);
    hits.push({
      slotIndex, podIndex, pod, ...bounds,
      yRowStart: Math.floor(rowY / 2),
      // Give a shared half-block to the next face rather than the focus bar.
      yRowEnd: Math.floor((rowY + CELL_H - 2) / 2),
    });
  }
  return { visiblePodCount: visible, hiddenPodCount: count - visible, podWindowStart: start };
}

export function renderRanchScene(
  snapshot: RanchSnapshot,
  opts: {
    readonly widthCols: number;
    readonly canvasRows: number;
    readonly animTick: number;
    readonly mood?: SceneMood;
    readonly selectedSlotIndex: number;
    readonly selectedPodIndex: number;
  },
): RanchSceneRenderResult {
  const widthCols = Math.max(24, Math.floor(opts.widthCols));
  const canvasRows = Math.max(6, Math.min(18, Math.floor(opts.canvasRows)));
  const mood: SceneMood = opts.mood ?? "day";
  const totalPxH = canvasRows * 2;
  // Budget space for the fence, the herd and the gap between rows before the sky.
  const pastureMin = canvasRows >= 11 ? 2 * CELL_H + 4 : CELL_H + 4;
  const skyHeightPx = Math.max(canvasRows === 6 ? 2 : 4, Math.min(10, totalPxH - pastureMin));
  const pastureY = skyHeightPx;
  const pastureH = totalPxH - pastureY;

  const weatherPal = resolveMoodWeatherPalette(snapshot.stats.weather, mood);
  const canvas = new PixelCanvas(widthCols, canvasRows, weatherPal.soilEdge);

  drawSkyAndHorizon({
    canvas,
    skyHeightPx,
    weather: snapshot.stats.weather,
    mood,
    pal: weatherPal,
    animTick: opts.animTick,
    cpuPercent: snapshot.stats.cpuPercent,
  });

  if (snapshot.stats.weather === "storm") {
    drawSkyRain(canvas, skyHeightPx, weatherPal, opts.animTick);
  }

  canvas.fillRect(0, pastureY, widthCols, pastureH, weatherPal.soilEdge);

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
    // At 58–59 columns the side margins would hide the second animal.
    const marginX = widthCols >= 60 ? 1 : 0;
    const usableW = Math.max(12, widthCols - marginX * 2 - gap * (visibleSlots.length - 1));
    const baseW = Math.floor(usableW / visibleSlots.length);
    let cursorX = marginX;

    for (let i = 0; i < visibleSlots.length; i += 1) {
      const slot = visibleSlots[i]!;
      const globalSlotIdx = pageStart + i;
      const isLast = i === visibleSlots.length - 1;
      const paddockW = isLast ? Math.max(12, widthCols - marginX - cursorX) : baseW;
      const paddockY = pastureY;
      const paddockH = pastureH;
      const isSelectedPaddock = globalSlotIdx === clampedSlot;
      const seed = hashSeed(slot.id);

      const rawGrass = slot.isIncubator ? INCUBATOR_GRASS : GRASS_PALETTES[slot.loadTier];
      const grassPal = tintGrassForMood(rawGrass, mood);
      drawPaddockGround(canvas, cursorX, paddockY, paddockW, paddockH, grassPal, seed, opts.animTick);
      drawPaddockProps(canvas, cursorX, paddockY, paddockW, paddockH, slot, opts.animTick);

      // Ambient weather/mood micro-particles (butterflies, fireflies, storm rain, hot embers)
      drawPaddockParticles({
        canvas,
        x: cursorX,
        y: paddockY,
        w: paddockW,
        h: paddockH,
        weather: snapshot.stats.weather,
        mood,
        pal: weatherPal,
        loadTier: slot.loadTier,
        animTick: opts.animTick,
        seed,
      });

      const paddock = {
        slotIndex: globalSlotIdx,
        slot,
        xStart: cursorX,
        xEnd: cursorX + paddockW - 1,
        yRowStart: paddockY / 2,
        yRowEnd: canvasRows - 1,
      };
      // Animals and their badges stay above weather, even in a storm.
      const herd = drawHerd(
        canvas, paddock, isSelectedPaddock ? opts.selectedPodIndex : undefined,
        opts.animTick, grassPal.base, animalHits,
      );

      // Draw fence last so sprites & particles never break fence rails
      let rail = FENCE_COLORS.wood;
      let post = FENCE_COLORS.woodPost;
      if (isSelectedPaddock) {
        const pulse = (Math.sin(opts.animTick * 0.7) + 1) / 2;
        rail = blendRgb(FENCE_COLORS.wood, FENCE_COLORS.selected, 0.4 + pulse * 0.12);
        post = slot.isIncubator
          ? FENCE_COLORS.incubatorPost
          : !slot.ready
            ? FENCE_COLORS.offlinePost
            : slot.alertCount > 0
              ? FENCE_COLORS.alertPost
              : FENCE_COLORS.selectedPost;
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
      drawWoodenFence(canvas, cursorX, paddockY, paddockW, paddockH, rail, post, isSelectedPaddock);

      paddockMetas.push({ ...paddock, ...herd });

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
