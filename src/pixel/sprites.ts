/**
 * Hand-crafted pixel-art sprites for the Rancher pixel farm:
 * living herd sprites (with multi-frame idle/alert animations),
 * day & lit-night Red Barn, smooth 4-frame Windmill, and cursor chevron.
 */

import type { PodAnimalKind, PodHealthStatus } from "../types.js";

// Front-facing portraits use the whole cell for a recognizable face. Only
// the ears or horns move, so the eyes stay aligned between idle frames.
export const COW_FRAMES: readonly (readonly string[])[] = [
  [
    "..H...H..",
    "SSWWWWWSS",
    ".WWWWWWW.",
    ".WSWWWSW.",
    ".WWWWWWW.",
    "..PPPPP..",
    "..PpPpP..",
  ],
  [
    "..H...H..",
    ".SWWWWWS.",
    "SSWWWWWSS",
    ".WSWWWSW.",
    ".WWWWWWW.",
    "..PPPPP..",
    "..PpPpP..",
  ],
  [
    "..H...H..",
    "SSWWWWWS.",
    ".SWWWWWSS",
    ".WSWWWSW.",
    ".WWWWWWW.",
    "..PPPPP..",
    "..PpPpP..",
  ],
];

export const BULL_FRAMES: readonly (readonly string[])[] = [
  [
    "H.......H",
    "HH.BBB.HH",
    ".HHBBBHH.",
    ".DBBBBBD.",
    ".BWBBBWB.",
    "..CCCCC..",
    "...DGD...",
  ],
  [
    ".........",
    "HH.BBB.HH",
    "HHHBBBHHH",
    ".DBBBBBD.",
    ".BWBBBWB.",
    "..CCCCC..",
    "...DGD...",
  ],
];

export const DOG_FRAMES: readonly (readonly string[])[] = [
  [
    ".D.....D.",
    ".DD...DD.",
    ".OOOCOOO.",
    ".OSOCOSO.",
    ".OOCCCOO.",
    "..CCSCC..",
    "...TTT...",
  ],
  [
    ".......D.",
    "DD....DD.",
    ".OOOCOOO.",
    ".OSOCOSO.",
    ".OOCCCOO.",
    "..CCSCC..",
    "...TTT...",
  ],
];

export const SHEEP_FRAMES: readonly (readonly string[])[] = [
  [
    "..LL.LL..",
    ".LLLLLLL.",
    "LLLLLLLLL",
    "KKKKKKKKK",
    ".LKWKWKL.",
    "..LKKKL..",
    "...LLL...",
  ],
  [
    "..LL.LL..",
    ".LLLLLLL.",
    "LLLLLLLLL",
    ".KKKKKKK.",
    "KLKWKWKLK",
    "..LKKKL..",
    "...LLL...",
  ],
];

// Tint the horns, ears or fleece without changing the face.
function sickFrames(frames: readonly (readonly string[])[], coat: string): string[][] {
  return frames.slice(0, 2).map((frame) => frame.map((row) => row.replaceAll(coat, "X")));
}

export const COW_WARNING_FRAMES: readonly (readonly string[])[] = COW_FRAMES.slice(0, 2).map(
  (frame) => frame.map((row) => row.replaceAll("H", "Z")),
);
export const COW_SICK_FRAMES: readonly (readonly string[])[] = sickFrames(COW_FRAMES, "H");
export const BULL_SICK_FRAMES: readonly (readonly string[])[] = sickFrames(BULL_FRAMES, "H");
export const DOG_SICK_FRAMES: readonly (readonly string[])[] = sickFrames(DOG_FRAMES, "D");
export const SHEEP_SICK_FRAMES: readonly (readonly string[])[] = sickFrames(SHEEP_FRAMES, "L");

export const EGG_FRAMES: readonly (readonly string[])[] = [
  [
    "..Q...",
    "..EE..",
    ".EEEe.",
    ".EEee.",
    ".EeeQ.",
    "..ee..",
  ],
  [
    "....Q.",
    "..EE..",
    ".QEEe.",
    ".EEee.",
    ".Eeee.",
    "..ee..",
  ],
  [
    "..Z...",
    ".EE...",
    ".EEEe.",
    ".EEee.",
    ".Eee..",
    "..eeQ.",
  ],
];

export const HAY_SPRITE: readonly string[] = [
  ".......",
  ".yyyyy.",
  "YYNYYNY",
  "YYNYYNY",
  ".YYYYY.",
];

export const TERMINATING_SPRITE: readonly string[] = [
  ".......",
  ".M..M..",
  "mMMMMm.",
  ".MmMMm.",
  ".m..m..",
];

export const BARN_SPRITE_DAY: readonly string[] = [
  ".....uuuu.....",
  "...uuUUUUuu...",
  "..uUUUUUUUUu..",
  ".uUIIUUUUIIUu.",
  ".UUIIUUUUIIUU.",
  ".UUUUIIIIUUUU.",
  ".UUUUJIIJUUUU.",
  ".UUUUJIIJUUUU.",
  ".uuuuJJJJuuuu.",
];

export const BARN_SPRITE_NIGHT: readonly string[] = [
  ".....uuuu.....",
  "...uuUUUUuu...",
  "..uUUUUUUUUu..",
  ".uUggUUUUggUu.",
  ".UUggUUUUggUU.",
  ".UUUUIIIIUUUU.",
  ".UUUUgIIgUUUU.",
  ".UUUUgIIgUUUU.",
  ".uuuuJJJJuuuu.",
];

/** Smooth 4-phase windmill sail rotation (`+`, `/`, `×`, `\`). */
export const WINDMILL_FRAMES: readonly (readonly string[])[] = [
  [
    "....I....",
    "....I....",
    ".IIIIIII.",
    "....I....",
    "...aIa...",
    "...aba...",
    "..aabaa..",
    "..aJJaa..",
    "..abbba..",
  ],
  [
    ".....I...",
    "....I....",
    "..IIIII..",
    "...I.I...",
    "..Ia.a...",
    "...aba...",
    "..aabaa..",
    "..aJJaa..",
    "..abbba..",
  ],
  [
    ".I.....I.",
    "..I...I..",
    "...III...",
    "..I.a.I..",
    ".I.aba.I.",
    "...aba...",
    "..aabaa..",
    "..aJJaa..",
    "..abbba..",
  ],
  [
    "...I.....",
    "....I....",
    "..IIIII..",
    "...I.I...",
    "...a.aI..",
    "...aba...",
    "..aabaa..",
    "..aJJaa..",
    "..abbba..",
  ],
];

export const CURSOR_CHEVRON: readonly string[] = [
  "GGGGG",
  ".GZG.",
  "..Z..",
];

export function selectPodSprite(
  animalKind: PodAnimalKind,
  health: PodHealthStatus,
  animFrame: number,
): readonly string[] {
  const f2 = Math.abs(animFrame) % 2;
  if (health === "pending") return EGG_FRAMES[Math.abs(animFrame) % EGG_FRAMES.length]!;
  if (health === "succeeded") return HAY_SPRITE;
  if (health === "terminating") return TERMINATING_SPRITE;

  if (health === "error") {
    if (animalKind === "bull") return BULL_SICK_FRAMES[f2]!;
    if (animalKind === "dog") return DOG_SICK_FRAMES[f2]!;
    if (animalKind === "sheep") return SHEEP_SICK_FRAMES[f2]!;
    return COW_SICK_FRAMES[f2]!;
  }

  if (health === "warning" && animalKind === "cow") {
    return COW_WARNING_FRAMES[f2]!;
  }

  if (animalKind === "bull") return BULL_FRAMES[f2]!;
  if (animalKind === "dog") return DOG_FRAMES[f2]!;
  if (animalKind === "sheep") return SHEEP_FRAMES[f2]!;
  return COW_FRAMES[Math.abs(animFrame) % COW_FRAMES.length]!;
}
