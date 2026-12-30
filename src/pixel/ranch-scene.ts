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
import { CURSOR_CHEVRON, selectPodSprite } from "./sprites.js";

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
      const mod = n % 37;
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
    // Gentle hatching egg wobble every 4th tick
    return (animTick + seed) % 6 === 0 ? 1 : 0;
  }
  if (pod.health === "error") return 0;
  const cycle = Math.floor((animTick + (seed % 11)) / 3) % 6;
  return cycle === 2 || cycle === 3 ? 1 : 0;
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
  const skyHeightPx = canvasRows >= 12 ? 10 : canvasRows >= 9 ? 8 : 4;
  const pastureY = skyHeightPx;
  const pastureH = Math.max(8, totalPxH - pastureY);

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
      const seed = hashSeed(slot.id);

      const rawGrass = slot.isIncubator ? INCUBATOR_GRASS : GRASS_PALETTES[slot.loadTier];
      const grassPal = tintGrassForMood(rawGrass, mood);
      drawPaddockGround(canvas, cursorX, paddockY, paddockW, paddockH, grassPal, seed, opts.animTick);
      drawPaddockProps(canvas, cursorX, paddockY, paddockW, paddockH, slot, opts.animTick);

      const innerX = cursorX + 2;
      const innerY = paddockY + 1;
      const innerW = Math.max(0, paddockW - 4);
      const innerH = Math.max(0, paddockH - 2);

      const cellW = 9;
      const cellH = 7;
      const cols = Math.max(1, Math.floor(innerW / cellW));
      const rows = Math.max(1, Math.floor(innerH / cellH));
      const maxAnimals = cols * rows;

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
        const podSeed = hashSeed(`${pod.namespace}/${pod.name}`);
        const gx = localIdx % cols;
        const gy = Math.floor(localIdx / cols);
        const staggeredFrame = Math.floor((opts.animTick + (podSeed % 7)) / 2);
        const sprite = selectPodSprite(pod.animalKind, pod.health, staggeredFrame);
        const spriteW = sprite[0]?.length ?? 7;
        const spriteH = sprite.length;

        const maxDrawX = Math.max(innerX, cursorX + paddockW - 2 - spriteW);
        const maxDrawY = Math.max(innerY, paddockY + paddockH - 2 - spriteH);
        const wanderX = computeIdleWanderX(pod, podSeed, opts.animTick);
        const baseCellX = innerX + gx * cellW + Math.max(0, Math.floor((cellW - spriteW) / 2));
        const drawX = Math.max(innerX, Math.min(maxDrawX, baseCellX + wanderX));
        const rawY = innerY + gy * cellH + Math.max(0, cellH - spriteH - 1);
        const drawY = Math.max(innerY, Math.min(maxDrawY, rawY));

        const isSelectedPod = isSelectedPaddock && globalPodIdx === clampedPodIdx;
        if (isSelectedPod) {
          // Smooth breathing golden spotlight underneath selected animal
          const breathe = (Math.sin(opts.animTick * 0.9) + 1) / 2;
          const glowColor = blendRgb(FENCE_COLORS.selected, FENCE_COLORS.selectedBright, breathe);
          const underlineY = Math.min(paddockY + paddockH - 2, drawY + spriteH);
          canvas.drawHLine(drawX, underlineY, spriteW, glowColor);

          const bounce = opts.animTick % 2;
          const chevX = drawX + Math.max(0, Math.floor((spriteW - 5) / 2));
          const chevY = Math.max(paddockY + 1, drawY - 3 - bounce);
          if (drawY >= paddockY + 3) {
            canvas.blitSprite(chevX, chevY, CURSOR_CHEVRON, SPRITE_COLORS);
          }
        }

        canvas.blitSprite(drawX, drawY, sprite, SPRITE_COLORS);

        // Rising animated smoke puff above crashing/error pods
        if (pod.health === "error" && drawY > paddockY + 1) {
          const puffPhase = (opts.animTick + podSeed) % 3;
          const smokeX = Math.min(cursorX + paddockW - 2, drawX + 2 + puffPhase);
          const smokeY = Math.max(paddockY + 1, drawY - 1 - (puffPhase % 2));
          canvas.set(smokeX, smokeY, puffPhase === 0 ? PARTICLE_COLORS.crashEmber : PARTICLE_COLORS.crashSmoke);
        }

        const hitYStart = Math.max(0, Math.min(canvasRows - 1, Math.floor(drawY / 2)));
        const hitYEnd = Math.max(hitYStart, Math.min(canvasRows - 1, Math.floor((drawY + spriteH - 1) / 2)));
        animalHits.push({
          slotIndex: globalSlotIdx,
          podIndex: globalPodIdx,
          pod,
          xStart: Math.max(0, baseCellX),
          xEnd: Math.min(widthCols - 1, baseCellX + spriteW),
          yRowStart: hitYStart,
          yRowEnd: hitYEnd,
        });
      }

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

      // Draw fence last so sprites & particles never break fence rails
      let rail = FENCE_COLORS.wood;
      let post = FENCE_COLORS.woodPost;
      if (isSelectedPaddock) {
        const pulse = (Math.sin(opts.animTick * 0.7) + 1) / 2;
        rail = blendRgb(FENCE_COLORS.selected, FENCE_COLORS.selectedBright, pulse * 0.45);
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
      drawWoodenFence(canvas, cursorX, paddockY, paddockW, paddockH, rail, post, isSelectedPaddock);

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
