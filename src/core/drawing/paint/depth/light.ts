// How light falls on a body: which share of its own color a side has by the way it faces, and how much white shines on it.
//
// The numbers are PowerPoint's as far as its pictures tell them: the thumbnails of files with sides in all directions, six
// materials and three lights have been taken apart into ambient light, lights far away and a shine (Blinn and Phong's, on
// the values of sRGB as they are). They give what is in these pictures to within some 4 of 255.
import type { Rgba } from '../../../color.ts';
import { entryOf } from '../../../entries.ts';
import { axes, dot, within, type Axes, type Vector, type View } from './camera.ts';
import type { Depth, Turn } from './scene.ts';

export interface Lit {
  readonly share: number;                  // of the color of the material; more than 1 is brighter
  readonly shine: number;                  // of white over that, 0–1
  readonly tint?: Tint;                    // what is left of the red, green and blue of its color in this light. Absent: all
}
type Tint = readonly [red: number, green: number, blue: number];

interface Rig {
  readonly ambient: number;
  readonly lights: readonly (readonly [toward: Vector, strength: number, gloss?: number])[]; // y downwards; `gloss`: the share that shines, usually all
  readonly tint?: Tint;
}

// As they stand with light "from the top". What the others look like is not known: they count as the three points.
const RIGS: Readonly<Record<string, Rig>> = {
  threePt: { ambient: 0, lights: [[[-0.32, -0.76, 0.56], 0.97], [[0.23, 0.66, 0.72], 0.71, 0.34], [[-0.27, 0.52, -0.81], 1.17]] },
  twoPt: { ambient: 0.21, lights: [[[-0.43, 0.58, 0.69], 0.89], [[0.15, -0.96, 0.24], 0.68]] },
  harsh: { ambient: 0.44, lights: [[[-0.86, -0.33, 0.38], 1.01], [[-0.5, 0.81, -0.3], 0.52]] },
  // After a few pictures each: a face in the first keeps its color in metal as in warm matte, and in the last is lighter than
  // that. The morning is warm (Preservation.pptx, two colors).
  contrasting: { ambient: 0.36, lights: [[[-0.945, 0, 0.327], 0.985], [[0.945, 0, 0.327], 0.985]] },
  balanced: { ambient: 0, lights: [[[-0.32, -0.76, 0.56], 0.88], [[0.23, 0.66, 0.72], 0.65, 0.34], [[-0.27, 0.52, -0.81], 1.06]] },
  morning: { ambient: 0, lights: [[[-0.32, -0.76, 0.56], 0.905], [[0.23, 0.66, 0.72], 0.67, 0.34], [[-0.27, 0.52, -0.81], 1.09]], tint: [1, 0.975, 0.89] },
  glow: { ambient: 0.5, lights: [[[0, -0.5, 0.866], 0.6]] },
  flat: { ambient: 1, lights: [] },
  // Those of old files, whose names have a number after them. With their material a face is as bright as its color is, or
  // nearly. After the previews that old versions of PowerPoint left in their files; "normal" has not been seen.
  legacyHarsh: { ambient: 0.52, lights: [[[0, 0, 1], 0.46]] },
  legacyFlat: { ambient: 0.55, lights: [[[1, 0, 0], 0.35], [[-1, 0, 0], 0.35], [[0, 0, 1], 0.21]] },
  legacyNormal: { ambient: 0.55, lights: [[[1, 0, 0], 0.35], [[-1, 0, 0], 0.35], [[0, 0, 1], 0.21]] },
};

interface Material {
  readonly ambient: number;
  readonly diffuse: number;
  readonly shine: number;
  readonly power: number;                  // how small the shine is
  readonly edge?: number;                  // darker the more a side turns away from the viewer: faster with less of this
}

const WARM: Material = { ambient: 1, diffuse: 1, shine: 0.29, power: 24 }, MATTE: Material = { ambient: 1.15, diffuse: 0.87, shine: 0, power: 1 };
const PLASTIC: Material = { ambient: 1.09, diffuse: 0.93, shine: 0.55, power: 26 }, METAL: Material = { ambient: 1.2, diffuse: 0.89, shine: 0.66, power: 20 };
const MATERIALS: Readonly<Record<string, Material>> = {
  warmMatte: WARM, matte: MATTE, legacyMatte: MATTE, powder: MATTE, translucentPowder: MATTE,
  plastic: PLASTIC, legacyPlastic: PLASTIC, softEdge: PLASTIC, clear: PLASTIC,
  metal: METAL, softmetal: METAL, legacyMetal: { ambient: 0.68, diffuse: 0.64, shine: 0.71, power: 30 }, dkEdge: { ambient: 1, diffuse: 1, shine: 0.84, power: 55, edge: 2.5 },
};

const FROM: Readonly<Record<string, number>> = { t: 0, tr: 45, r: 90, br: 135, b: 180, bl: 225, l: 270, tl: 315 };

// The light on what faces `normal`, as seen from `toward`: directions on the page.
export type Lighting = (normal: Vector, toward: Vector) => Lit;

export function lightingOf({ light, lightFrom, lightTurn, material }: Depth, view: View): Lighting {
  const { ambient, lights, tint } = entryOf(RIGS, light.replace(/\d$/, '')) ?? RIGS['threePt']!, own = entryOf(MATERIALS, material) ?? WARM;
  if (material === 'flat') return () => ({ share: 1, shine: 0 });
  const from = axes([0, 0, entryOf(FROM, lightFrom) ?? 0]), turned = axes(lightTurn ?? STRAIGHT);
  const [right, down, near] = ([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as const).map((one) => within(from, within(turned, view.toLight(one)))) as [Vector, Vector, Vector];
  const places: Axes = [[right[0], down[0], near[0]], [right[1], down[1], near[1]], [right[2], down[2], near[2]]]; // all of these at once
  // Where a light shines most is halfway between it and the viewer, who is in the same place for thousands of sides.
  let viewer: Vector | undefined, eye: Vector = STRAIGHT, halves: readonly Vector[] = [];
  const watch = (toward: Vector): void => {
    const [x, y, z] = eye = within(places, unit(toward));
    [viewer, halves] = [toward, lights.map(([[dx, dy, dz]]) => unit([dx + x, dy + y, dz + z]))];
  };
  return (normal, toward) => {
    if (toward !== viewer) watch(toward);
    const facing = within(places, normal);
    let share = own.ambient * ambient, shine = 0;
    for (const [i, [direction, strength, gloss = 1]] of lights.entries()) {
      const falls = dot(facing, direction);
      if (falls <= 0) continue;
      share += own.diffuse * strength * falls;
      if (own.shine) shine += own.shine * strength * gloss * Math.max(0, dot(facing, halves[i]!)) ** own.power;
    }
    if (own.edge) share *= 1 - Math.max(0, 1 - Math.max(0, dot(facing, eye))) ** own.edge;
    return { share, shine: Math.min(1, shine), ...(tint && { tint }) };
  };
}

const STRAIGHT: Turn = [0, 0, 0];
export const unit = ([x, y, z]: Vector): Vector => {
  const length = Math.hypot(x, y, z) || 1;
  return [x / length, y / length, z / length];
};

const ALL: Tint = [1, 1, 1];

export function colorIn({ share, shine, tint = ALL }: Lit, [red, green, blue, alpha]: Rgba): Rgba {
  const lit = (value: number, left: number): number => Math.min(255, value * share * left + 255 * shine);
  return [lit(red, tint[0]), lit(green, tint[1]), lit(blue, tint[2]), alpha];
}

// What laid over any color near this one makes it look so lit.
export function veil({ share, shine, tint = ALL }: Lit, [red, green, blue]: Rgba): Rgba {
  const own = Math.min(1, Math.abs(1 - share)), alpha = 1 - (1 - own) * (1 - shine), brighter = share < 1 ? 0 : 2; // twice as bright: laid over by a half, 1.5 times
  const mixed = (value: number, left: number): number => (alpha ? (Math.min(255, brighter * value * left) * own * (1 - shine) + 255 * shine) / alpha : 0);
  return [mixed(red, tint[0]), mixed(green, tint[1]), mixed(blue, tint[2]), alpha];
}
