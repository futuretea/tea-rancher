/**
 * Curated 16-bit pixel-farm color palettes supporting 3 lighting moods
 * (`day`, `sunset`, `night`) × 3 weather states (`sunny`, `cloudy`, `storm`),
 * load-tinted pastures, fences, barns, and micro-particles.
 */

import type { PaddockLoadTier, RanchWeather } from "../types.js";
import { type Rgb, blendRgb } from "./canvas.js";

export type SceneMood = "day" | "sunset" | "night";

export interface WeatherPalette {
  readonly skyTop: Rgb;
  readonly skyBottom: Rgb;
  readonly hillFar: Rgb;
  readonly hillNear: Rgb;
  readonly soilEdge: Rgb;
  readonly cloudLight: Rgb;
  readonly cloudShade: Rgb;
  readonly sunCore: Rgb;
  readonly sunGlow: Rgb;
  readonly lightning: Rgb;
  readonly rainDrop: Rgb;
  readonly rainHint: Rgb;
  readonly starBright: Rgb;
  readonly starDim: Rgb;
  readonly windStreak: Rgb;
}

export const WEATHER_PALETTES: Readonly<Record<RanchWeather, WeatherPalette>> = {
  sunny: {
    skyTop: [62, 146, 224],
    skyBottom: [158, 218, 248],
    hillFar: [86, 160, 104],
    hillNear: [64, 144, 78],
    soilEdge: [56, 108, 54],
    cloudLight: [250, 252, 255],
    cloudShade: [212, 230, 244],
    sunCore: [255, 238, 102],
    sunGlow: [253, 186, 56],
    lightning: [254, 249, 195],
    rainDrop: [147, 197, 253],
    rainHint: [191, 219, 254],
    starBright: [254, 249, 195],
    starDim: [148, 163, 184],
    windStreak: [224, 242, 254],
  },
  cloudy: {
    skyTop: [84, 112, 146],
    skyBottom: [152, 178, 200],
    hillFar: [82, 132, 96],
    hillNear: [64, 118, 76],
    soilEdge: [54, 92, 54],
    cloudLight: [222, 230, 238],
    cloudShade: [162, 176, 194],
    sunCore: [248, 220, 124],
    sunGlow: [214, 176, 98],
    lightning: [254, 240, 138],
    rainDrop: [148, 163, 184],
    rainHint: [203, 213, 225],
    starBright: [226, 232, 240],
    starDim: [100, 116, 139],
    windStreak: [206, 220, 232],
  },
  storm: {
    skyTop: [30, 40, 68],
    skyBottom: [64, 78, 112],
    hillFar: [48, 82, 74],
    hillNear: [38, 72, 58],
    soilEdge: [38, 56, 46],
    cloudLight: [104, 116, 142],
    cloudShade: [60, 70, 94],
    sunCore: [248, 113, 113],
    sunGlow: [239, 68, 68],
    lightning: [254, 243, 164],
    rainDrop: [125, 178, 226],
    rainHint: [86, 124, 168],
    starBright: [203, 213, 225],
    starDim: [71, 85, 105],
    windStreak: [148, 176, 206],
  },
};

export function resolveMoodWeatherPalette(weather: RanchWeather, mood: SceneMood): WeatherPalette {
  const base = WEATHER_PALETTES[weather];
  if (mood === "day") return base;

  if (mood === "sunset") {
    const isStorm = weather === "storm";
    return {
      ...base,
      skyTop: isStorm ? [52, 34, 62] : [92, 68, 134],
      skyBottom: isStorm ? [116, 68, 78] : [244, 146, 98],
      hillFar: isStorm ? [66, 62, 68] : [110, 94, 88],
      hillNear: isStorm ? [52, 56, 54] : [86, 104, 66],
      soilEdge: isStorm ? [46, 48, 44] : [68, 78, 48],
      cloudLight: isStorm ? [136, 98, 104] : [254, 206, 158],
      cloudShade: isStorm ? [82, 58, 74] : [196, 126, 122],
      sunCore: [255, 224, 122],
      sunGlow: [251, 146, 60],
      windStreak: [253, 210, 164],
    };
  }

  // Night mood: deep starry indigo, moonlit hills, warm fireflies
  const isStorm = weather === "storm";
  return {
    ...base,
    skyTop: isStorm ? [14, 18, 34] : [16, 24, 52],
    skyBottom: isStorm ? [34, 42, 68] : [36, 54, 96],
    hillFar: [30, 56, 66],
    hillNear: [24, 48, 52],
    soilEdge: [22, 38, 36],
    cloudLight: isStorm ? [66, 76, 104] : [78, 96, 132],
    cloudShade: isStorm ? [38, 46, 68] : [48, 62, 92],
    sunCore: [254, 249, 195], // crescent moon core
    sunGlow: [186, 230, 253], // moon halo
    windStreak: [120, 154, 194],
  };
}

export interface GrassPalette {
  readonly base: Rgb;
  readonly tuft: Rgb;
  readonly bright: Rgb;
  readonly accentA: Rgb;
  readonly accentB: Rgb;
}

export const GRASS_PALETTES: Readonly<Record<PaddockLoadTier, GrassPalette>> = {
  calm: {
    base: [74, 158, 78],
    tuft: [56, 134, 62],
    bright: [104, 188, 96],
    accentA: [250, 226, 96],
    accentB: [244, 182, 206],
  },
  busy: {
    base: [122, 166, 66],
    tuft: [96, 138, 52],
    bright: [152, 192, 86],
    accentA: [250, 214, 86],
    accentB: [232, 238, 176],
  },
  hot: {
    base: [186, 136, 62],
    tuft: [154, 106, 46],
    bright: [218, 166, 82],
    accentA: [245, 158, 11],
    accentB: [239, 106, 72],
  },
  offline: {
    base: [86, 92, 100],
    tuft: [68, 74, 82],
    bright: [108, 114, 124],
    accentA: [148, 154, 164],
    accentB: [198, 118, 118],
  },
};

export const INCUBATOR_GRASS: GrassPalette = {
  base: [74, 118, 148],
  tuft: [58, 96, 124],
  bright: [98, 148, 182],
  accentA: [125, 211, 252],
  accentB: [224, 242, 254],
};

/** Gently tint pasture grass for sunset warmth or moonlit night ambiance. */
export function tintGrassForMood(pal: GrassPalette, mood: SceneMood): GrassPalette {
  if (mood === "day") return pal;
  if (mood === "sunset") {
    const warm: Rgb = [176, 108, 64];
    return {
      base: blendRgb(pal.base, warm, 0.22),
      tuft: blendRgb(pal.tuft, warm, 0.22),
      bright: blendRgb(pal.bright, [242, 166, 94], 0.24),
      accentA: pal.accentA,
      accentB: pal.accentB,
    };
  }
  const moon: Rgb = [22, 34, 58];
  return {
    base: blendRgb(pal.base, moon, 0.42),
    tuft: blendRgb(pal.tuft, moon, 0.46),
    bright: blendRgb(pal.bright, [42, 68, 98], 0.35),
    accentA: blendRgb(pal.accentA, [190, 242, 100], 0.3),
    accentB: blendRgb(pal.accentB, [125, 211, 252], 0.35),
  };
}

export const FENCE_COLORS = {
  wood: [154, 104, 58] as Rgb,
  woodPost: [118, 76, 40] as Rgb,
  gate: [188, 136, 82] as Rgb,
  selected: [250, 204, 21] as Rgb,
  selectedBright: [254, 249, 195] as Rgb,
  selectedPost: [234, 179, 8] as Rgb,
  alert: [239, 68, 68] as Rgb,
  alertPost: [185, 28, 28] as Rgb,
  offline: [130, 136, 146] as Rgb,
  offlinePost: [94, 100, 110] as Rgb,
  incubator: [56, 189, 248] as Rgb,
  incubatorPost: [14, 116, 144] as Rgb,
} as const;

export const PARTICLE_COLORS = {
  butterflyA: [254, 240, 138] as Rgb,
  butterflyB: [244, 168, 212] as Rgb,
  butterflyC: [125, 211, 252] as Rgb,
  fireflyCore: [217, 249, 157] as Rgb,
  fireflyHalo: [132, 204, 22] as Rgb,
  chimneySmoke: [226, 232, 240] as Rgb,
  crashSmoke: [156, 163, 175] as Rgb,
  crashEmber: [251, 146, 60] as Rgb,
  beaconRed: [239, 68, 68] as Rgb,
  beaconBright: [254, 202, 202] as Rgb,
  waterA: [56, 189, 248] as Rgb,
  waterB: [186, 230, 253] as Rgb,
  troughWood: [120, 82, 46] as Rgb,
  antennaMetal: [196, 208, 222] as Rgb,
  antennaLed: [74, 222, 128] as Rgb,
} as const;

export const SPRITE_COLORS: Readonly<Record<string, Rgb>> = {
  // Cow (Deployment / ReplicaSet)
  W: [248, 250, 252],
  S: [42, 46, 56],
  P: [255, 165, 172],
  p: [137, 65, 79],
  H: [228, 208, 156],
  F: [72, 56, 44],

  // Bull / Yak (StatefulSet)
  B: [148, 84, 46],
  D: [96, 52, 26],
  G: [250, 204, 21],

  // Sheepdog (DaemonSet)
  O: [216, 156, 78],
  C: [248, 230, 194],
  T: [45, 212, 191],

  // Sheep (Job / CronJob)
  L: [242, 238, 224],
  V: [214, 208, 192],
  K: [64, 58, 70],

  // Hay Bale (Succeeded / Completed)
  Y: [234, 179, 8],
  y: [253, 224, 71],
  N: [161, 98, 7],

  // Pending Egg (Pending / ContainerCreating)
  E: [224, 242, 254],
  e: [147, 197, 253],
  Q: [56, 189, 248],

  // Sick / Warning / Terminating overlays
  R: [239, 68, 68],
  r: [185, 28, 28],
  A: [245, 158, 11],
  M: [156, 163, 175],
  m: [107, 114, 128],
  Z: [254, 240, 138],
  X: [255, 155, 153],

  // Barn & Windmill (Rancher HQ)
  U: [198, 64, 56],
  u: [142, 42, 36],
  I: [244, 232, 208],
  J: [78, 38, 30],
  g: [253, 224, 71], // lit night barn window glow
  a: [186, 164, 134],
  b: [138, 118, 92],
};
