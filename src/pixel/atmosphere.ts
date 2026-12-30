/**
 * Atmospheric micro-effects layer for the Pixel Ranch:
 * - Sky gradient (day / sunset / starry night) with optional lightning sky-flash
 * - Pulsing sun, crescent moon + twinkling stars, 2-layer parallax clouds
 * - Red Barn with warm lit night windows, animated chimney smoke / storm beacon
 * - Cluster-load-paced 4-frame spinning windmill
 * - Weather micro-particles: storm rain streaks, cloudy breeze streaks,
 *   daytime butterflies, night fireflies, and hot-paddock shimmer embers
 */

import type { PaddockLoadTier, RanchWeather } from "../types.js";
import { PixelCanvas, type Rgb, blendRgb } from "./canvas.js";
import {
  PARTICLE_COLORS,
  SPRITE_COLORS,
  type SceneMood,
  type WeatherPalette,
} from "./palette.js";
import { BARN_SPRITE_DAY, BARN_SPRITE_NIGHT, WINDMILL_FRAMES } from "./sprites.js";

function drawCloud(canvas: PixelCanvas, x: number, y: number, light: Rgb, shade: Rgb): void {
  canvas.drawHLine(x + 2, y, 5, light);
  canvas.drawHLine(x + 1, y + 1, 8, light);
  canvas.drawHLine(x, y + 2, 10, shade);
  canvas.drawHLine(x + 1, y + 2, 7, light);
}

export function drawSkyAndHorizon(params: {
  readonly canvas: PixelCanvas;
  readonly skyHeightPx: number;
  readonly weather: RanchWeather;
  readonly mood: SceneMood;
  readonly pal: WeatherPalette;
  readonly animTick: number;
  readonly cpuPercent: number;
}): void {
  const { canvas, skyHeightPx, weather, mood, pal, animTick, cpuPercent } = params;
  const lightningStrike = weather === "storm" && animTick % 7 === 0 && skyHeightPx >= 8;

  // Sky gradient (brief subtle illumination flash on lightning strike)
  for (let y = 0; y < skyHeightPx; y += 1) {
    const t = skyHeightPx > 1 ? y / (skyHeightPx - 1) : 0;
    let rowColor = blendRgb(pal.skyTop, pal.skyBottom, t);
    if (lightningStrike) {
      rowColor = blendRgb(rowColor, pal.lightning, 0.14);
    }
    canvas.drawHLine(0, y, canvas.width, rowColor);
  }

  // Twinkling stars in night (and dusk upper sky)
  if ((mood === "night" || mood === "sunset") && skyHeightPx >= 6) {
    const starRows = mood === "night" ? Math.max(2, skyHeightPx - 3) : 2;
    for (let i = 0; i < Math.floor(canvas.width / 7); i += 1) {
      const sx = (i * 11 + 5) % Math.max(8, canvas.width - 2);
      const sy = (i * 3) % starRows;
      const phase = (animTick + i * 2) % 6;
      if (phase === 0 || phase === 1) {
        canvas.set(sx, sy, phase === 0 ? pal.starBright : pal.starDim);
      }
    }
  }

  // Rolling distant hills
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

  // Celestial body (sun / crescent moon) or storm cloud + lightning
  if (weather === "sunny") {
    const sx = 4;
    const sy = 1;
    if (mood === "night") {
      // Crescent moon
      canvas.set(sx + 2, sy, pal.sunCore);
      canvas.set(sx + 1, sy + 1, pal.sunCore);
      canvas.set(sx + 1, sy + 2, pal.sunCore);
      canvas.set(sx + 2, sy + 3, pal.sunCore);
      canvas.set(sx + 3, sy, pal.sunGlow);
      if (animTick % 4 === 0) canvas.set(sx, sy + 1, pal.sunGlow);
    } else {
      // Pulsing golden sun
      canvas.fillRect(sx + 1, sy + 1, 3, 2, pal.sunCore);
      const rayPulse = animTick % 4;
      canvas.set(sx + 2, sy, rayPulse === 0 ? pal.sunCore : pal.sunGlow);
      canvas.set(sx + 2, sy + 3, pal.sunGlow);
      canvas.set(sx, sy + 1, pal.sunGlow);
      canvas.set(sx + 4, sy + 2, pal.sunGlow);
      if (rayPulse < 2) {
        canvas.set(sx, sy, pal.sunGlow);
        canvas.set(sx + 4, sy, pal.sunGlow);
      } else {
        canvas.set(sx, sy + 3, pal.sunGlow);
        canvas.set(sx + 4, sy + 1, pal.sunGlow);
      }
    }
  } else {
    drawCloud(canvas, 3, 1, pal.cloudLight, pal.cloudShade);
    if (lightningStrike) {
      canvas.set(8, 3, pal.lightning);
      canvas.set(7, 4, pal.lightning);
      canvas.set(8, 5, pal.lightning);
      canvas.set(7, 6, pal.lightning);
      canvas.set(6, 7, pal.lightning);
    }
  }

  // Two-layer parallax drifting clouds
  if (canvas.width >= 44) {
    const span = Math.max(20, canvas.width - 30);
    const farX = (15 + Math.floor(animTick * 0.5)) % span;
    drawCloud(canvas, farX, 1, pal.cloudLight, pal.cloudShade);
  }
  if (canvas.width >= 76) {
    const span = Math.max(24, canvas.width - 28);
    const nearX = (Math.floor(canvas.width * 0.45) + animTick) % span;
    drawCloud(canvas, nearX, 2, pal.cloudLight, pal.cloudShade);
  }

  // Soft breeze streaks in cloudy weather
  if (weather === "cloudy" && skyHeightPx >= 6) {
    for (let i = 0; i < 3; i += 1) {
      const wx = (i * 29 + animTick * 3) % Math.max(12, canvas.width - 6);
      const wy = 2 + (i % Math.max(1, skyHeightPx - 4));
      canvas.drawHLine(wx, wy, 3, pal.windStreak);
    }
  }

  // Rancher Red Barn + chimney smoke / storm beacon + load-paced 4-frame Windmill
  if (canvas.width >= 56 && skyHeightPx >= 10) {
    const barnX = canvas.width - 26;
    const barnY = skyHeightPx - BARN_SPRITE_DAY.length;
    const barnSprite = mood === "night" ? BARN_SPRITE_NIGHT : BARN_SPRITE_DAY;
    canvas.blitSprite(barnX, barnY, barnSprite, SPRITE_COLORS);

    // Chimney smoke or storm red beacon on barn peak
    const peakX = barnX + 6;
    const peakY = Math.max(0, barnY - 1);
    if (weather === "storm") {
      const beacon = animTick % 2 === 0 ? PARTICLE_COLORS.beaconBright : PARTICLE_COLORS.beaconRed;
      canvas.set(peakX, peakY, beacon);
      canvas.set(peakX + 1, peakY, PARTICLE_COLORS.beaconRed);
    } else {
      const smokeShift = animTick % 3;
      canvas.set(peakX + smokeShift, Math.max(0, peakY - (smokeShift % 2)), PARTICLE_COLORS.chimneySmoke);
    }

    // Windmill rotates faster when cluster CPU utilization is high
    const millX = canvas.width - 11;
    const millY = skyHeightPx - WINDMILL_FRAMES[0]!.length;
    const step = cpuPercent >= 65 ? animTick : Math.floor(animTick / 2);
    const millFrame = WINDMILL_FRAMES[Math.abs(step) % WINDMILL_FRAMES.length]!;
    canvas.blitSprite(millX, millY, millFrame, SPRITE_COLORS);
  }
}

/** Draw subtle ambient particles over a paddock (butterflies, fireflies, rain, or hot embers). */
export function drawPaddockParticles(params: {
  readonly canvas: PixelCanvas;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly weather: RanchWeather;
  readonly mood: SceneMood;
  readonly pal: WeatherPalette;
  readonly loadTier: PaddockLoadTier;
  readonly animTick: number;
  readonly seed: number;
}): void {
  const { canvas, x, y, w, h, weather, mood, pal, loadTier, animTick, seed } = params;
  if (w < 10 || h < 6) return;

  // Storm rain streaks across paddock
  if (weather === "storm") {
    const dropCount = Math.max(2, Math.floor(w / 10));
    for (let i = 0; i < dropCount; i += 1) {
      const rx = x + 2 + ((seed + i * 13 + animTick * 2) % Math.max(1, w - 4));
      const ry = y + 1 + ((seed + i * 7 + animTick * 2) % Math.max(1, h - 3));
      canvas.set(rx, ry, pal.rainDrop);
      if (ry + 1 < y + h - 1 && rx - 1 > x) {
        canvas.set(rx - 1, ry + 1, pal.rainHint);
      }
    }
    return;
  }

  // Hot paddock rising ember shimmer
  if (loadTier === "hot") {
    const emberX = x + 3 + ((seed + animTick) % Math.max(1, w - 6));
    const emberY = y + h - 3 - ((animTick + (seed % 3)) % Math.max(2, h - 4));
    canvas.set(emberX, emberY, PARTICLE_COLORS.crashEmber);
    return;
  }

  // Calm / healthy paddocks: fireflies at night, fluttering butterflies in day/sunset
  if (loadTier === "calm") {
    if (mood === "night") {
      for (let i = 0; i < 2; i += 1) {
        const fx = x + 3 + ((seed + i * 17 + Math.round(Math.sin((animTick + i * 3) * 0.6) * 2 + 4)) % Math.max(1, w - 6));
        const fy = y + 2 + ((seed + i * 9 + ((animTick + i) % 3)) % Math.max(1, h - 4));
        const glow = (animTick + i) % 3 === 0 ? PARTICLE_COLORS.fireflyCore : PARTICLE_COLORS.fireflyHalo;
        canvas.set(fx, fy, glow);
      }
    } else if (weather === "sunny") {
      const bx = x + 3 + ((seed + animTick * 2) % Math.max(1, w - 7));
      const by = y + 2 + Math.abs(((animTick + seed) % 4) - 2);
      const wing = seed % 2 === 0 ? PARTICLE_COLORS.butterflyA : PARTICLE_COLORS.butterflyB;
      canvas.set(bx, Math.min(y + h - 2, by), wing);
      if (animTick % 2 === 0) {
        canvas.set(Math.min(x + w - 2, bx + 1), Math.min(y + h - 2, by), PARTICLE_COLORS.butterflyC);
      }
    }
  }
}

/** Draw subtle storm rain across the sky zone too for visual continuity. */
export function drawSkyRain(
  canvas: PixelCanvas,
  skyHeightPx: number,
  pal: WeatherPalette,
  animTick: number,
): void {
  const count = Math.max(4, Math.floor(canvas.width / 11));
  for (let i = 0; i < count; i += 1) {
    const rx = (i * 17 + animTick * 2) % Math.max(4, canvas.width - 2);
    const ry = (i * 5 + animTick * 2) % Math.max(2, skyHeightPx - 1);
    canvas.set(rx, ry, pal.rainDrop);
  }
}
