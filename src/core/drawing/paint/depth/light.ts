// How light falls on a body: which share of its own color a side has by the way it faces, and how much white shines on it.
//
// The numbers are those of PowerPoint 2021. Its pictures of half spheres, which face everywhere at once, gray and black, have
// been taken apart into ambient light, lights far away and a shine (Blinn and Phong's, on the values of sRGB as they are).
// They give what is in these pictures to within some 3 of 255, but at the rim, where a coarse net blurs PowerPoint's shine.
import type { Rgba } from '../../../color.ts';
import { entryOf } from '../../../entries.ts';
import { axes, dot, within, type Axes, type Vector, type View } from './camera.ts';
import type { Depth, Turn } from './scene.ts';

type Rgb = readonly [red: number, green: number, blue: number];
export interface Lit {
  readonly share: Rgb;                     // of the color of the material; more than 1 is brighter
  readonly shine: Rgb;                     // on top of that, 1 being white
  readonly opacity: number;
}

type Light = readonly [toward: Vector, strength: number | Rgb, gloss?: number | Rgb]; // y downwards; `gloss`: what shines, usually as strong
interface Rig {
  readonly ambient: number;
  readonly lights: readonly Light[];
}

// The sun, low at the left, what comes back from the right, and the sky: they stand alike at several times of the day.
const SUN: Vector = [-0.69, 0.67, 0.27], BACK: Vector = [0.97, -0.18, -0.19], SKY: Vector = [-0.44, -0.11, 0.89];
// As they stand with light "from the top".
const RIGS: Readonly<Record<string, Rig>> = {
  threePt: { ambient: 0, lights: [[[-0.26, -0.65, 0.71], 1.13], [[0.26, 0.85, 0.45], 0.5], [[-0.3, 0.59, -0.75], 0.9]] },
  twoPt: { ambient: 0.25, lights: [[[-0.4, 0.54, 0.74], 0.83], [[0.25, -0.89, 0.39], 0.3]] },
  balanced: { ambient: 0.13, lights: [[[-0.41, 0.54, 0.74], 1.04], [[0.35, -0.94, 0.05], 1], [[0.77, 0.09, -0.63], 0.46]] },
  soft: { ambient: 0.6, lights: [[[0.1, -0.56, 0.82], 0.34, 0], [[0.27, -0.71, 0.65], 0.13, 0.8], [[0.96, 0.15, -0.24], 0.1, 0]] },
  harsh: { ambient: 0.27, lights: [[[-0.74, -0.59, 0.33], 0.88], [[-0.67, 0.68, 0.31], 0.87]] },
  flood: { ambient: 0.13, lights: [[[-0.77, 0.57, 0.3], 1.1], [[-0.96, -0.24, 0.16], 1.08], [[0.14, -0.9, 0.42], 0.55]] },
  contrasting: { ambient: 1, lights: [[[1, 0, 0], 0, 1.08], [[-1, 0, 0], 0, 1.08]] },
  morning: { ambient: 0, lights: [[SUN, [1.44, 1.38, 1.31], 0.65], [BACK, [0.87, 0.81, 0.68], [1.03, 0.96, 0.82]], [SKY, [0.52, 0.52, 0.46], 0]] },
  sunrise: { ambient: 0.03, lights: [[SUN, [1.36, 1.22, 1.06], [0.68, 0.64, 0.53]], [BACK, [1.45, 1.27, 0.95], 0], [SKY, [0.48, 0.49, 0.39], 0]] },
  sunset: { ambient: 0, lights: [[SUN, [1.45, 0.8, 0.68], [0.67, 0.16, 0.16]], [[0.89, -0.41, -0.17], [0.65, 0.57, 0.31], 0], [[-0.2, 0.09, 0.98], [0.47, 0.5, 0.37], 0]] },
  chilly: { ambient: 0.1, lights: [[[-0.64, 0.68, 0.37], [1.2, 1.2, 1.33], 0.29], [[0.79, -0.59, -0.15], [0.51, 0.55, 0.57]], [[-0.32, -0.15, 0.93], 0.48, 0]] },
  freezing: { ambient: 0.01, lights: [[SUN, [1.08, 1.08, 1.44], [0.54, 0.58, 0.68]], [BACK, [0.94, 1.16, 1.3], [1.1, 1.35, 1.55]], [SKY, [0.42, 0.53, 0.52], 0]] },
  flat: { ambient: 1, lights: [[[-0.15, -0.96, 0.24], 0, 0.87], [[-0.73, 0.67, 0.17], 0, 4.9], [[0.83, 0.03, -0.56], 0, [3.5, 4.3, 4.9]]] },
  glow: { ambient: 1, lights: [[[-1, 0, 0], 1], [[1, 0, 0], 0.7]] },
  brightRoom: { ambient: 1, lights: [[[-0.99, 0.12, -0.06], 1.28, 0], [[0.96, 0.24, -0.13], 0.79, 0], [[0.07, -0.99, -0.16], 0.4, 0], [[-0.18, 0.84, 0.51], 0, 1.06]] },
  // Those of old files: from the front, from the upper left, from the left and from the lower left.
  legacyFlat1: { ambient: 0.6, lights: [[[0, 0, 1], 0.85, 0.59]] }, legacyFlat2: { ambient: 0.49, lights: [[[-0.65, -0.75, 0.13], 0.55], [[0.85, 0, 0.52], 0.35, 0]] },
  legacyFlat3: { ambient: 0.69, lights: [[[-0.97, 0, 0.22], 0.27, 0.6], [[0.99, 0, -0.11], 0.23, 0]] }, legacyFlat4: { ambient: 0.49, lights: [[[-0.65, 0.75, 0.13], 0.55], [[0.85, 0, 0.52], 0.35, 0]] },
  legacyNormal1: { ambient: 0.32, lights: [[[0, 0, 1], 0.86, 0.68]] }, legacyNormal2: { ambient: 0.27, lights: [[[-0.67, -0.73, 0.13], 0.65], [[0.85, 0, 0.53], 0.22, 0]] },
  legacyNormal3: { ambient: 0.38, lights: [[[-0.97, 0, 0.22], 0.47, 0.7], [[0.99, 0, -0.12], 0.15, 0]] }, legacyNormal4: { ambient: 0.27, lights: [[[-0.67, 0.73, 0.13], 0.65], [[0.85, 0, 0.53], 0.22, 0]] },
  legacyHarsh1: { ambient: 0.04, lights: [[[0, 0, 1], 1.02, 0.8]] }, legacyHarsh2: { ambient: 0.05, lights: [[[-0.7, -0.7, 0.15], 0.8], [[0.98, 0, 0.2], 0.22, 0]] },
  legacyHarsh3: { ambient: 0.05, lights: [[[-0.98, 0, 0.2], 0.8], [[0.98, 0, 0.2], 0.22, 0]] }, legacyHarsh4: { ambient: 0.05, lights: [[[-0.7, 0.7, 0.15], 0.8], [[0.98, 0, 0.2], 0.22, 0]] },
};

// All materials take the light alike. What is said here comes on top of that.
interface Material {
  readonly shine?: number;
  readonly power?: number;                 // how small the shine is, usually 32
  readonly own?: number;                   // shine in the color of the material
  readonly white?: number;                 // the share of white in its color
  readonly dim?: number;                   // the share of the light that it takes, usually all
  readonly isBright?: true;                // it has its own color whatever the light
  readonly edge?: readonly [power: number, white: number]; // what turns away from the viewer goes over into black, or white, sooner with less of the first
  readonly opacity?: readonly [face: number, side: number]; // of what faces the viewer and of what is seen from the side
}

const MATTE: Material = {}, WARM: Material = { shine: 0.29 };
const MATERIALS: Readonly<Record<string, Material>> = {
  matte: MATTE, legacyMatte: MATTE, warmMatte: WARM, plastic: { shine: 0.6, power: 45 }, legacyPlastic: { shine: 0.95 },
  metal: { shine: 1.35, power: 46, edge: [3.5, 1] }, legacyMetal: { dim: 0.66, own: 0.97 }, softmetal: { shine: 0.48, own: 0.52 },
  softEdge: { shine: 0.87, power: 110, edge: [3.7, 1] }, dkEdge: { shine: 0.87, power: 110, edge: [2, 0] }, flat: { isBright: true, shine: 0.7, power: 130, edge: [3.8, 0] },
  powder: { white: 0.5, shine: 0.28, power: 10, edge: [2.1, 1] }, translucentPowder: { shine: 0.47, power: 10, edge: [1.7, 1], opacity: [0.7, 0] }, clear: { shine: 2, power: 60, opacity: [0.1, 1] },
};

const FROM: Readonly<Record<string, number>> = { t: 0, tr: 45, r: 90, br: 135, b: 180, bl: 225, l: 270, tl: 315 };

// The light on what faces `normal`, as seen from `toward`: directions on the page.
export type Lighting = (normal: Vector, toward: Vector) => Lit;

export function lightingOf({ light, lightFrom, lightTurn, material }: Depth, view: View): Lighting {
  const { ambient, lights } = entryOf(RIGS, light) ?? RIGS['threePt']!, { shine = 0, power = 32, own = 0, white = 0, dim = 1, isBright = false, edge, opacity = OPAQUE } = entryOf(MATERIALS, material) ?? WARM;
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
    const facing = within(places, normal), near = Math.max(0, Math.min(1, dot(facing, eye))), [soft, rim] = edge ?? [1, 0], turnedAway = edge ? (1 - near) ** soft : 0;
    const falls = lights.map(([direction]) => Math.max(0, dot(facing, direction))), shines = lights.map((_, i) => (falls[i] ? Math.max(0, dot(facing, halves[i]!)) ** power : 0));
    const lit = RGB.map((channel) => {
      const total = (shares: readonly number[], of: 1 | 2): number => lights.reduce((sum, light, i) => sum + shares[i]! * strengthOf(light[of] ?? light[1], channel), 0);
      const light = isBright ? 1 : dim * (ambient + total(falls, 1)), gloss = total(shines, 2);
      return [(1 - white) * (light + own * gloss) * (1 - turnedAway), (white * light + shine * gloss) * (1 - turnedAway) + rim * turnedAway] as const;
    });
    return { share: lit.map(([share]) => share) as unknown as Rgb, shine: lit.map(([, shine]) => shine) as unknown as Rgb, opacity: opacity[1] + (opacity[0] - opacity[1]) * near };
  };
}

const STRAIGHT: Turn = [0, 0, 0];
export const unit = ([x, y, z]: Vector): Vector => {
  const length = Math.hypot(x, y, z) || 1;
  return [x / length, y / length, z / length];
};

const RGB = [0, 1, 2] as const, OPAQUE = [1, 1] as const;
const strengthOf = (strength: number | Rgb, channel: 0 | 1 | 2): number => (typeof strength === 'number' ? strength : strength[channel]);

export function colorIn({ share, shine, opacity }: Lit, [red, green, blue, alpha]: Rgba): Rgba {
  const lit = (value: number, channel: 0 | 1 | 2): number => Math.min(255, value * share[channel] + 255 * shine[channel]);
  return [lit(red, 0), lit(green, 1), lit(blue, 2), alpha * opacity];
}

// What laid over any color near this one makes it look so lit: no more of it than must be, and no transparency.
export function veil({ share, shine }: Lit, color: Rgba): Rgba {
  const kept = (1 - Math.min(1, Math.max(...share.map((one) => Math.abs(1 - one))))) * (1 - Math.min(1, Math.max(...shine))), lit = colorIn({ share, shine, opacity: 1 }, color);
  const [red, green, blue] = RGB.map((channel) => (kept < 1 ? Math.max(0, Math.min(255, (lit[channel] - kept * color[channel]) / (1 - kept))) : 0)) as [number, number, number];
  return [red, green, blue, 1 - kept];
}
