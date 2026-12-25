// What of a thing can be seen while it comes in by a wipe, a circle, blinds…: animations of shapes and transitions of
// slides have the same ones. A mask is a path in the unit square, which stands for the thing's box, at a share of the
// way: nothing at 0, all at 1. Its parts do not overlap.
import type { PathCommand, PathData } from '../../core/paint/scene.ts';

export type Mask = (share: number) => PathData;

const rect = (x: number, y: number, width: number, height: number): PathCommand[] =>
  (width > 0 && height > 0 ? [['M', x, y], ['L', x + width, y], ['L', x + width, y + height], ['L', x, y + height], ['Z']] : []);
const polygon = (...points: readonly (readonly [number, number])[]): PathCommand[] => points.map(([x, y], i): PathCommand => [i ? 'L' : 'M', x, y]).concat([['Z']]);
// The same with across and down exchanged. That turns the way its outlines are wound, which has to be the same in all.
const swap = (mask: Mask): Mask => (share) => reverse(mask(share).map((command) => {
  const [letter, ...values] = command;
  return [letter, ...values.map((_, i) => values[i ^ 1])] as unknown as PathCommand;
}));
// All that a mask leaves out, for what goes and what comes in from the outside. Clips go by winding: the hole is wound the other way.
export const without = (path: PathData): PathData => [...rect(-1, -1, 3, 3), ...reverse(path)];
const inwards = (outwards: Mask): Mask => (share) => (share >= 1 ? rect(0, 0, 1, 1) : without(outwards(1 - share)));

function reverse(path: PathData): PathCommand[] {
  const parts: PathCommand[][] = [];
  for (const command of path) command[0] === 'M' ? parts.push([command]) : parts.at(-1)?.push(command);
  return parts.flatMap((part) => {
    const curves = part.filter((command) => command[0] !== 'Z'), ends = curves.map((command) => command.slice(-2) as unknown as [number, number]);
    const back: PathCommand[] = [['M', ...ends.at(-1)!]];
    for (let i = curves.length - 1; i > 0; i--) {
      const command = curves[i]!;
      back.push(command[0] === 'C' ? ['C', command[3], command[4], command[1], command[2], ...ends[i - 1]!] : ['L', ...ends[i - 1]!]);
    }
    return [...back, ['Z']];
  });
}

// ---- the kinds ----

const fromLeft: Mask = (share) => rect(0, 0, share, 1), fromRight: Mask = (share) => rect(1 - share, 0, share, 1);
const fromTop = swap(fromLeft), fromBottom = swap(fromRight);

const STRIPES = 6;
const blinds: Mask = (share) => Array.from({ length: STRIPES }, (_, i) => rect(i / STRIPES, 0, share / STRIPES, 1)).flat();

const SQUARES = 8;
const checkers: Mask = (share) => Array.from({ length: SQUARES * SQUARES }, (_, i) => {
  const row = Math.floor(i / SQUARES), column = i % SQUARES, odd = (row + column) % 2, own = Math.min(1, Math.max(0, share * 2 - odd));
  return rect(column / SQUARES, row / SQUARES, own / SQUARES, 1 / SQUARES);
}).flat();

const barnIn: Mask = (share) => [...rect(0, 0, share / 2, 1), ...rect(1 - share / 2, 0, share / 2, 1)];
const barnOut: Mask = (share) => rect(0.5 - share / 2, 0, share, 1);
const boxOut: Mask = (share) => rect(0.5 - share / 2, 0.5 - share / 2, share, share);

const KAPPA = 0.5522847498;
const circleOut: Mask = (share) => {
  const r = share * Math.SQRT1_2, k = r * KAPPA, c = 0.5;
  return r > 0 ? [['M', c + r, c], ['C', c + r, c + k, c + k, c + r, c, c + r], ['C', c - k, c + r, c - r, c + k, c - r, c], ['C', c - r, c - k, c - k, c - r, c, c - r], ['C', c + k, c - r, c + r, c - k, c + r, c], ['Z']] : [];
};
const diamondOut: Mask = (share) => (share > 0 ? polygon([0.5, 0.5 - share], [0.5 + share, 0.5], [0.5, 0.5 + share], [0.5 - share, 0.5]) : []);
const plusOut: Mask = (share) => {
  const a = 0.5 - share / 2, b = 0.5 + share / 2;
  return share > 0 ? polygon([a, 0], [b, 0], [b, a], [1, a], [1, b], [b, b], [b, 1], [a, 1], [a, b], [0, b], [0, a], [a, a]) : [];
};

// Stairs that go over the box in a diagonal.
const STEPS = 16;
const strips = (right: boolean, down: boolean): Mask => (share) => Array.from({ length: STEPS }, (_, i) => {
  const width = Math.min(1, Math.max(0, share * 2 - i / STEPS)), row = down ? i : STEPS - 1 - i;
  return rect(right ? 0 : 1 - width, row / STEPS, width, 1 / STEPS);
}).flat();

// The same order each time, that looks like none.
const shuffled = (count: number): number[] => {
  const order = Array.from({ length: count }, (_, i) => i);
  let seed = 12345;
  for (let i = count - 1; i > 0; i--) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const j = seed % (i + 1);
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  return order;
};
const BARS = shuffled(64), GRAIN = 32, GRAINS = shuffled(GRAIN * GRAIN);
const randomBars: Mask = (share) => BARS.slice(0, Math.round(share * BARS.length)).flatMap((bar) => rect(bar / BARS.length, 0, 1 / BARS.length, 1));
const dissolve: Mask = (share) => GRAINS.slice(0, Math.round(share * GRAINS.length)).flatMap((grain) => rect((grain % GRAIN) / GRAIN, Math.floor(grain / GRAIN) / GRAIN, 1 / GRAIN, 1 / GRAIN));

// A piece of pie from one angle on, in turns clockwise from the top, as far as the corners of the box.
function pie(from: number, turn: number): PathCommand[] {
  if (turn <= 0) return [];
  const points: [number, number][] = [[0.5, 0.5]], steps = Math.max(1, Math.ceil(turn * 24));
  for (let i = 0; i <= steps; i++) {
    const angle = (from + (turn * i) / steps) * 2 * Math.PI;
    points.push([0.5 + Math.sin(angle), 0.5 - Math.cos(angle)]);
  }
  return polygon(...points);
}
// Files may ask for any number of spokes.
export const wheel = (wanted: number, backwards = false): Mask => {
  const spokes = Math.min(32, Math.max(1, Math.round(wanted)));
  return (share) => (share >= 1 ? rect(0, 0, 1, 1) : Array.from({ length: spokes }, (_, i) => pie(backwards ? (i + 1 - share) / spokes : i / spokes, share / spokes)).flat());
};
const wedge: Mask = (share) => (share >= 1 ? rect(0, 0, 1, 1) : pie(-share / 2, share));

export const MASKS = {
  fromLeft, fromRight, fromTop, fromBottom,
  barnInVertical: barnIn, barnInHorizontal: swap(barnIn), barnOutVertical: barnOut, barnOutHorizontal: swap(barnOut),
  blindsVertical: blinds, blindsHorizontal: swap(blinds), checkerAcross: checkers, checkerDown: swap(checkers),
  boxOut, boxIn: inwards(boxOut), circleOut, circleIn: inwards(circleOut), diamondOut, diamondIn: inwards(diamondOut), plusOut, plusIn: inwards(plusOut),
  barsVertical: randomBars, barsHorizontal: swap(randomBars), dissolve, wedge,
  stripsRightDown: strips(true, true), stripsRightUp: strips(true, false), stripsLeftDown: strips(false, true), stripsLeftUp: strips(false, false),
} satisfies Record<string, Mask>;
