// How light falls on a body: which share of its own color a side has by the way it faces, and how much white shines on it.
//
// The numbers are PowerPoint's as far as its pictures tell them: the thumbnails of files with sides in all directions, six
// materials and three lights have been taken apart into ambient light, lights far away and a shine (Blinn and Phong's, on
// the values of sRGB as they are). They give what is in these pictures to within some 4 of 255.
import type { Rgba } from '../../../color.ts';
import { axes, dot, within, type Vector, type View } from './camera.ts';
import type { Depth, Turn } from './scene.ts';

export interface Lit {
  readonly share: number;                  // of the color of the material; more than 1 is brighter
  readonly shine: number;                  // of white over that, 0–1
}

interface Rig {
  readonly ambient: number;
  readonly lights: readonly (readonly [toward: Vector, strength: number])[]; // toward the light, y downwards
}

// As they stand with light "from the top". What the others look like is not known: they count as the three points.
const RIGS: Readonly<Record<string, Rig>> = {
  threePt: { ambient: 0.05, lights: [[[-0.35, -0.68, 0.64], 1.02], [[0.19, 0.73, 0.66], 0.5], [[-0.19, 0.53, -0.83], 1.19]] },
  twoPt: { ambient: 0.22, lights: [[[-0.42, 0.55, 0.72], 0.85], [[0.14, -0.97, 0.22], 0.67]] },
  harsh: { ambient: 0.45, lights: [[[-0.86, -0.33, 0.38], 1.02], [[-0.46, 0.84, -0.29], 0.5]] },
  flat: { ambient: 1, lights: [] },
};

interface Material {
  readonly ambient: number;
  readonly diffuse: number;
  readonly shine: number;
  readonly power: number;                  // how small the shine is
}

const WARM: Material = { ambient: 1, diffuse: 1, shine: 0.42, power: 26 }, MATTE: Material = { ambient: 1.15, diffuse: 0.9, shine: 0, power: 1 };
const PLASTIC: Material = { ambient: 1.1, diffuse: 0.97, shine: 0.57, power: 24 }, METAL: Material = { ambient: 1.2, diffuse: 0.92, shine: 0.7, power: 20 };
const MATERIALS: Readonly<Record<string, Material>> = {
  warmMatte: WARM, matte: MATTE, legacyMatte: MATTE, powder: MATTE, translucentPowder: MATTE,
  plastic: PLASTIC, legacyPlastic: PLASTIC, softEdge: PLASTIC, clear: PLASTIC,
  metal: METAL, softmetal: METAL, legacyMetal: { ambient: 0.69, diffuse: 0.68, shine: 0.75, power: 29 }, dkEdge: { ambient: 1.03, diffuse: 0.78, shine: 0.87, power: 54 },
};

const FROM: Readonly<Record<string, number>> = { t: 0, tr: 45, r: 90, br: 135, b: 180, bl: 225, l: 270, tl: 315 };

// The light on what faces `normal`, as seen from `toward`: directions on the page.
export type Lighting = (normal: Vector, toward: Vector) => Lit;

export function lightingOf({ light, lightFrom, lightTurn, material }: Depth, view: View): Lighting {
  const { ambient, lights } = RIGS[light] ?? RIGS['threePt']!, own = MATERIALS[material] ?? WARM;
  if (material === 'flat') return () => ({ share: 1, shine: 0 });
  const from = axes([0, 0, FROM[lightFrom] ?? 0]), turned = axes(lightTurn ?? STRAIGHT);
  const placed = (vector: Vector): Vector => within(from, within(turned, view.toLight(vector)));
  return (normal, toward) => {
    const facing = placed(normal), seen = placed(unit(toward));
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
  const [red, green, blue] = share < 1 ? [0, 0, 0] : near.map((value) => Math.min(255, 2 * value)) as unknown as Rgba; // twice as bright: laid over by a half, 1.5 times
  const own = Math.min(1, Math.abs(1 - share)), alpha = 1 - (1 - own) * (1 - shine);
  const mixed = (value: number): number => (alpha ? (value * own * (1 - shine) + 255 * shine) / alpha : 0);
  return [mixed(red), mixed(green), mixed(blue), alpha];
}
