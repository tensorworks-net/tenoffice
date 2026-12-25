// How light falls on a body: which share of its own color a side has by the way it faces, and how much white shines on it.
//
// The numbers are PowerPoint's as far as its pictures tell them: the thumbnails of files with sides in all directions, six
// materials and three lights have been taken apart into ambient light, lights far away and a shine (Blinn and Phong's, on
// the values of sRGB as they are). They give what is in these pictures to within some 4 of 255.
import type { Rgba } from '../../../color.ts';
import { axes, dot, type Vector, type View } from './camera.ts';
import type { Depth, Turn } from './scene.ts';

export interface Lit {
  readonly share: number;                  // of the color of the material; more than 1 is brighter
  readonly shine: number;                  // of white over that, 0–1
}

interface Rig {
  readonly ambient: number;
  readonly lights: readonly (readonly [toward: Vector, strength: number])[]; // toward the light, y downwards
}

// With light "from the top", which is how they stand. TODO of nobody: the others are not known and lit as by three points.
const RIGS: Readonly<Record<string, Rig>> = {
  threePt: { ambient: 0.05, lights: [[[0.14, 0.58, 0.8], 0.62], [[-0.36, -0.75, 0.55], 0.9], [[-0.24, 0.54, -0.81], 1.21]] },
  twoPt: { ambient: 0.2, lights: [[[-0.44, 0.59, 0.68], 0.9], [[0.16, -0.96, 0.24], 0.68]] },
  harsh: { ambient: 0.44, lights: [[[-0.85, -0.35, 0.39], 0.98], [[-0.53, 0.8, -0.29], 0.53]] },
  flat: { ambient: 1, lights: [] },
};

interface Material {
  readonly ambient: number;
  readonly diffuse: number;
  readonly shine: number;
  readonly power: number;                  // how small the shine is
}

const WARM: Material = { ambient: 1, diffuse: 1, shine: 0.25, power: 24 }, MATTE: Material = { ambient: 1.15, diffuse: 0.87, shine: 0, power: 1 };
const PLASTIC: Material = { ambient: 1.08, diffuse: 0.91, shine: 0.53, power: 24 }, METAL: Material = { ambient: 1.19, diffuse: 0.88, shine: 0.65, power: 20 };
const MATERIALS: Readonly<Record<string, Material>> = {
  warmMatte: WARM, matte: MATTE, legacyMatte: MATTE, powder: MATTE, translucentPowder: MATTE,
  plastic: PLASTIC, legacyPlastic: PLASTIC, softEdge: PLASTIC, clear: PLASTIC,
  metal: METAL, softmetal: METAL, legacyMetal: { ambient: 0.68, diffuse: 0.63, shine: 0.7, power: 29 }, dkEdge: { ambient: 1.02, diffuse: 0.74, shine: 0.84, power: 57 },
};

const FROM: Readonly<Record<string, number>> = { t: 0, tr: 45, r: 90, br: 135, b: 180, bl: 225, l: 270, tl: 315 };

// The light on what faces `normal`, both this and the way to the viewer being those of the shape. Lights stand about the
// shape and turn with it, but those of the old cameras keep their places about the viewer.
export type Lighting = (normal: Vector, toward: Vector) => Lit;

export function lightingOf({ light, lightFrom, lightTurn, camera, material }: Depth, view: View): Lighting {
  const { ambient, lights } = RIGS[light] ?? RIGS['threePt']!, own = MATERIALS[material] ?? WARM, isLegacy = camera.startsWith('legacy');
  if (material === 'flat') return () => ({ share: 1, shine: 0 });
  const from = axes([0, 0, -(FROM[lightFrom] ?? 0)]), turned = axes(lightTurn ?? STRAIGHT);
  const placed = (vector: Vector): Vector => within(from, within(turned, isLegacy ? view.turned(vector) : view.upright(vector)));
  return (normal, toward) => {
    const facing = placed(normal), seen = isLegacy ? within(from, within(turned, [0, 0, 1])) : placed(unit(toward));
    let share = own.ambient * ambient, shine = 0;
    for (const [direction, strength] of lights) {
      const falls = dot(facing, direction);
      if (falls <= 0) continue;
      share += own.diffuse * strength * falls;
      shine += own.shine * strength * Math.max(0, dot(facing, unit([direction[0] + seen[0], direction[1] + seen[1], direction[2] + seen[2]]))) ** own.power;
    }
    return { share, shine: Math.min(1, shine) };
  };
}

const STRAIGHT: Turn = [0, 0, 0];
const within = ([x, y, z]: readonly [Vector, Vector, Vector], vector: Vector): Vector => [dot(x, vector), dot(y, vector), dot(z, vector)];
export const unit = ([x, y, z]: Vector): Vector => {
  const length = Math.hypot(x, y, z) || 1;
  return [x / length, y / length, z / length];
};

export function colorIn({ share, shine }: Lit, [red, green, blue, alpha]: Rgba): Rgba {
  const lit = (value: number): number => Math.min(255, value * share + 255 * shine);
  return [lit(red), lit(green), lit(blue), alpha];
}

// What laid over any color near this one makes it look so lit.
export function veil({ share, shine }: Lit, near: Rgba): Rgba {
  if (share < 1) {
    const dark = 1 - share, alpha = 1 - (1 - dark) * (1 - shine), white = alpha ? (255 * shine) / alpha : 0;
    return [white, white, white, alpha];
  }
  const target = colorIn({ share, shine }, near), alpha = Math.min(1, Math.max(shine, (share - 1) * 0.75 + shine));
  const [red, green, blue] = target.map((value, i) => (alpha ? Math.min(255, Math.max(0, near[i]! + (value - near[i]!) / alpha)) : value)) as [number, number, number];
  return [red, green, blue, alpha];
}
