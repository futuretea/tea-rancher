/**
 * Hand-crafted pixel-art sprites for the Rancher pixel farm:
 * living herd sprites (with multi-frame idle/alert animations),
 * day & lit-night Red Barn, smooth 4-frame Windmill, and cursor chevron.
 */

import type { PodAnimalKind, PodHealthStatus } from "../types.js";

export const COW_FRAMES: readonly (readonly string[])[] = [
  [
    ".H..H...",
    "WWWWWW..",
    "WSWWWSW.",
    "PWWWWWW.",
    ".WWSSWW.",
    ".F...F..",
  ],
  [
    "........",
    ".H..H...",
    "WWWWWW..",
    "PWWSSWW.",
    ".WSWWWSW",
    ".F...F..",
  ],
  [
    ".H..H...",
    "WWWWWW.W",
    "WSWWWSW.",
    "PWWWWWW.",
    ".WWSSWW.",
    ".F..F...",
  ],
];

export const COW_WARNING_FRAMES: readonly (readonly string[])[] = [
  [
    "...A....",
    ".H..H...",
    "WWWWWW..",
    "WSWWWSW.",
    "PWWSSWW.",
    ".F...F..",
  ],
  [
    "...Z....",
    ".H..H...",
    "WWWWWW..",
    "PWWSSWW.",
    ".WSWWWSW",
    ".F...F..",
  ],
];

export const COW_SICK_FRAMES: readonly (readonly string[])[] = [
  [
    "..M..R..",
    "...M.Z..",
    ".H..H...",
    "XXXXXX..",
    "XRXSXXR.",
    "PXXXXXF.",
  ],
  [
    "...M.Z..",
    "..m..R..",
    ".H..H...",
    "XXXXXX..",
    "XRXXSXR.",
    ".FXXXXP.",
  ],
];

export const BULL_FRAMES: readonly (readonly string[])[] = [
  [
    "H...H...",
    "DDBBBB..",
    "DBBBBBW.",
    "GDDDDDB.",
    ".BBBBBB.",
    ".F...F..",
  ],
  [
    "H...H...",
    "DDBBBB..",
    "GDDDDDB.",
    "DBBBBBW.",
    ".BBBBBB.",
    ".F..F...",
  ],
];

export const BULL_SICK_FRAMES: readonly (readonly string[])[] = [
  [
    "..M..R..",
    "...M.Z..",
    "H...H...",
    "DDBBBB..",
    "DRBBRBB.",
    ".F...F..",
  ],
  [
    "...M.Z..",
    "..m..R..",
    "H...H...",
    "DDBBBB..",
    "DBRBRBB.",
    ".F...F..",
  ],
];

export const DOG_FRAMES: readonly (readonly string[])[] = [
  [
    ".O..O..",
    ".OOOO..",
    "SOOOC.O",
    ".TTTOO.",
    ".O..O..",
    ".F..F..",
  ],
  [
    ".O..O..",
    ".OOOO.O",
    "SOOOC..",
    ".TTTOO.",
    ".O..O..",
    ".F..F..",
  ],
];

export const DOG_SICK_FRAMES: readonly (readonly string[])[] = [
  [
    "..M.R..",
    ".O..O..",
    "ROOOC..",
    ".TTTOO.",
    ".O..O..",
    ".F..F..",
  ],
  [
    "...mZ..",
    ".O..O..",
    "ROOOC..",
    ".TTTOO.",
    ".O..O..",
    ".F..F..",
  ],
];

export const SHEEP_FRAMES: readonly (readonly string[])[] = [
  [
    "..LLLL.",
    ".LLVLLL",
    "KKLLLLL",
    ".LVLLLL",
    "..F..F.",
  ],
  [
    "..LLLL.",
    ".LLLLVL",
    "KKLLLLL",
    ".LLLLVL",
    ".F..F..",
  ],
];

export const SHEEP_SICK_FRAMES: readonly (readonly string[])[] = [
  [
    "..M.R..",
    "..LLLL.",
    "KRLLVLL",
    ".LVLLLL",
    "..F..F.",
  ],
  [
    "...mZ..",
    "..LLLL.",
    "KRLLLLV",
    ".LLLLVL",
    "..F..F.",
  ],
];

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
