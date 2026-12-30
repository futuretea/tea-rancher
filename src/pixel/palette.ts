/**
 * Cozy 16-bit pixel-farm color palettes for weather skies, pastures, fences,
 * barns, windmills, and Kubernetes herd sprites.
 */

import type { PaddockLoadTier, RanchWeather } from "../types.js";
import type { Rgb } from "./canvas.js";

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
}

export const WEATHER_PALETTES: Readonly<Record<RanchWeather, WeatherPalette>> = {
  sunny: {
    skyTop: [72, 152, 224],
    skyBottom: [152, 212, 246],
    hillFar: [90, 162, 102],
    hillNear: [68, 146, 78],
    soilEdge: [62, 114, 58],
    cloudLight: [248, 250, 252],
    cloudShade: [216, 232, 244],
    sunCore: [255, 232, 92],
    sunGlow: [253, 186, 56],
    lightning: [254, 249, 195],
  },
  cloudy: {
    skyTop: [88, 116, 148],
    skyBottom: [148, 174, 196],
    hillFar: [86, 134, 96],
    hillNear: [68, 120, 76],
    soilEdge: [58, 96, 56],
    cloudLight: [218, 226, 234],
    cloudShade: [164, 178, 194],
    sunCore: [245, 216, 118],
    sunGlow: [214, 176, 98],
    lightning: [254, 240, 138],
  },
  storm: {
    skyTop: [36, 46, 74],
    skyBottom: [68, 82, 114],
    hillFar: [54, 88, 76],
    hillNear: [44, 78, 62],
    soilEdge: [42, 62, 50],
    cloudLight: [108, 120, 144],
    cloudShade: [66, 76, 98],
    sunCore: [248, 113, 113],
    sunGlow: [239, 68, 68],
    lightning: [254, 240, 138],
  },
};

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
    accentA: [250, 226, 96], // dandelion
    accentB: [244, 182, 206], // wildflower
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

export const FENCE_COLORS = {
  wood: [154, 104, 58] as Rgb,
  woodPost: [118, 76, 40] as Rgb,
  selected: [250, 204, 21] as Rgb,
  selectedPost: [234, 179, 8] as Rgb,
  alert: [239, 68, 68] as Rgb,
  alertPost: [185, 28, 28] as Rgb,
  offline: [130, 136, 146] as Rgb,
  offlinePost: [94, 100, 110] as Rgb,
  incubator: [56, 189, 248] as Rgb,
  incubatorPost: [14, 116, 144] as Rgb,
} as const;

export const SPRITE_COLORS: Readonly<Record<string, Rgb>> = {
  // Cow (Deployment / ReplicaSet)
  W: [248, 250, 252], // crisp white coat
  S: [42, 46, 56], // cow spots & eye
  P: [244, 158, 176], // pink muzzle
  H: [228, 208, 156], // horn / ivory
  F: [72, 56, 44], // hooves

  // Bull / Yak (StatefulSet)
  B: [148, 84, 46], // chestnut coat
  D: [96, 52, 26], // dark mane / shade
  G: [250, 204, 21], // gold nose ring / sun accent

  // Sheepdog (DaemonSet)
  O: [216, 156, 78], // golden coat
  C: [248, 230, 194], // cream chest
  T: [45, 212, 191], // teal collar

  // Sheep (Job / CronJob)
  L: [242, 238, 224], // wool
  V: [214, 208, 192], // wool shade
  K: [64, 58, 70], // sheep face

  // Hay Bale (Succeeded / Completed)
  Y: [234, 179, 8], // straw
  y: [253, 224, 71], // bright straw
  N: [161, 98, 7], // twine tie

  // Pending Egg (Pending / ContainerCreating)
  E: [224, 242, 254], // egg shell
  e: [147, 197, 253], // egg shade
  Q: [56, 189, 248], // hatching glow

  // Sick / Warning / Terminating overlays
  R: [239, 68, 68], // error red
  r: [185, 28, 28], // deep red
  A: [245, 158, 11], // warning amber
  M: [156, 163, 175], // smoke / muted ghost
  m: [107, 114, 128], // dark smoke
  Z: [254, 240, 138], // bright alert highlight
  X: [236, 210, 210], // flushed sick coat

  // Barn & Windmill (Rancher HQ)
  U: [198, 64, 56], // barn red
  u: [142, 42, 36], // barn shadow / roof
  I: [244, 232, 208], // barn trim / windmill sails
  J: [78, 38, 30], // barn interior
  a: [186, 164, 134], // windmill tower
  b: [138, 118, 92], // windmill shade
};
