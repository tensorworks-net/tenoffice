// Outlines put together: what is in any of several areas, in all of them, in the first alone, or every piece into which
// they cut each other. Curves stay curves, and pieces that are next to each other have the same points between them.
import type { PathCommand, PathData } from '../../../paint/scene.ts';
import { areaOf, distance, isInside, subpaths, type Point, type Segment } from '../../geometry/path.ts';
import { arrange, TooMuch, type Outline, type OutlineCurve, type Stretch } from './arrange.ts';
import { isLine, straightened, stretch } from './curves.ts';

export type Merging = 'union' | 'combine' | 'fragment' | 'intersect' | 'subtract';

// Whether a place that is in these areas, of so many, is in what they are merged into.
const RULES: Readonly<Record<Exclude<Merging, 'fragment'>, (inside: ReadonlySet<number>, count: number) => boolean>> = {
  union: ({ size }) => size > 0,
  intersect: ({ size }, count) => size === count,
  combine: ({ size }) => size % 2 === 1,
  subtract: (inside) => inside.size === 1 && inside.has(0),
};

// Each area is what one or more paths fill, applying the rule per path. Gives the paths of the areas there are now: at most
// one, but for fragments, which come from the top left to the bottom right. Undefined if that would take too long, or
// make so many fragments that nobody could use them.
export function mergeOutlines(areas: readonly (readonly PathData[])[], how: Merging, rule: Outline['rule'] = 'nonzero'): PathData[] | undefined {
  try {
    const made = merged(areas, how, rule);
    return made.length > MOST_FRAGMENTS ? undefined : made;
  } catch (error) {
    if (error instanceof TooMuch) return undefined;
    throw error;
  }
}
const MOST_FRAGMENTS = 5000;

function merged(areas: readonly (readonly PathData[])[], how: Merging, fill: Outline['rule']): PathData[] {
  const curves: OutlineCurve[] = [], outlines: Outline[] = [];
  for (const [area, paths] of areas.entries()) {
    for (const path of paths) {
      for (const segment of closedSegments(path)) curves.push({ segment, outline: outlines.length });
      outlines.push({ area, rule: fill });
    }
  }
  if (how !== 'fragment') {
    const rule = RULES[how], { points, edges } = arrange(curves, outlines, (inside) => rule(inside, areas.length));
    const loops = loopsOf(edges.flatMap((edge) => (edge.left === edge.right ? [] : [stepOf(edge, edge.right)])), points);
    return loops.length ? [loops.flatMap((loop) => pathOf(loop, points, curves))] : [];
  }
  const { points, edges } = arrange(curves, outlines, (inside) => [...inside].sort((a, b) => a - b).join()), around = new Map<string, Step[]>();
  for (const edge of edges) {
    if (edge.left === edge.right) continue;
    for (const key of [edge.left, edge.right]) {
      const steps = around.get(key), step = stepOf(edge, key === edge.right);
      if (steps) steps.push(step);
      else if (key) around.set(key, [step]);
    }
  }
  const pieces = [...around.values()].flatMap((steps) => separated(loopsOf(steps, points)));
  const corner = (loops: readonly Loop[]): Point => loops[0]!.places.reduce(([x, y], place) => [Math.min(x, place[0]), Math.min(y, place[1])]);
  return pieces.map((loops) => ({ loops, at: corner(loops) })).sort((a, b) => a.at[1] - b.at[1] || a.at[0] - b.at[0]).map(({ loops }) => loops.flatMap((loop) => pathOf(loop, points, curves)));
}

export function closedSegments(path: PathData): Segment[] {
  return subpaths(path).flatMap(({ segments, closed }): Segment[] => {
    const start = segments[0]![0]!, end = segments.at(-1)!.at(-1)!, all = closed || distance(start, end) < 1e-9 ? segments : [...segments, [end, start]];
    return all.map(straightened).filter((segment) => !isLine(segment) || distance(segment[0]!, segment[1]!) > 0);
  });
}

// ---- around an area ----

export interface Step {
  readonly from: number;
  readonly to: number;
  readonly stretches: readonly Stretch[];
}

export interface Loop {
  readonly steps: readonly Step[];
  readonly places: readonly Point[];
  readonly area: number;                   // negative for a hole
}

export const stepOf = ({ from, to, stretches }: Step, forwards = true): Step =>
  (forwards ? { from, to, stretches } : { from: to, to: from, stretches: stretches.map(({ curve, from: start, to: end }) => ({ curve, from: end, to: start })) });

const THIN = 0.01;                         // a loop is left out if its area is less than this times its length: rounding made it

// The loops around what is inside, which is to their right: clockwise, and holes the other way.
export function loopsOf(all: readonly Step[], points: readonly Point[], thin = THIN): Loop[] {
  const leaving = new Map<number, Step[]>();
  for (const step of all) {
    const others = leaving.get(step.from);
    if (others) others.push(step);
    else leaving.set(step.from, [step]);
  }
  const angle = ({ from, to }: Step): number => Math.atan2(points[to]![1] - points[from]![1], points[to]![0] - points[from]![0]);
  // Where several leave, the one that turns most to the right has the same piece of the inside beside it.
  const next = (step: Step): Step => {
    const ways = leaving.get(step.to)!;
    if (ways.length === 1) return ways[0]!;
    const back = angle(step) + Math.PI, turns = ways.map((way) => (way.to === step.from ? 7 : (back - angle(way) + 2 * Math.PI) % (2 * Math.PI))); // back only if there is no other
    return ways[turns.indexOf(Math.min(...turns))]!;
  };
  const loops: Loop[] = [], seen = new Set<Step>();
  for (const first of all) {
    const steps: Step[] = [];
    for (let step = first; !seen.has(step); step = next(step)) {
      seen.add(step);
      steps.push(step);
    }
    if (!steps.length) continue;
    const places = steps.map(({ from }) => points[from]!), length = places.reduce((sum, place, i) => sum + distance(place, places.at(i - 1)!), 0), area = areaOf(places);
    if (Math.abs(area) > thin * length) loops.push({ steps, places, area });
  }
  return loops;
}

// Each outer loop with the holes in it.
export function separated(loops: readonly Loop[]): Loop[][] {
  const outer = loops.filter(({ area }) => area > 0).sort((a, b) => a.area - b.area).map((loop) => [loop]);
  for (const hole of loops.filter(({ area }) => area < 0)) {
    const [a, b] = [hole.places[0]!, hole.places[1]!], middle: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    outer.find(([loop]) => loop!.area > -hole.area && isInside([{ points: loop!.places, closed: true }], middle))?.push(hole);
  }
  return outer;
}

// ---- curves again ----

interface Run {
  readonly from: number;
  readonly to: number;
  readonly along: Stretch;
}

const follows = (a: Stretch, b: Stretch): boolean => a.curve === b.curve && Math.abs(a.to - b.from) < 1e-9 && (a.to > a.from) === (b.to > b.from);

// Steps along the same curve are one.
function runsOf(steps: readonly Step[]): Run[] {
  const start = steps.findIndex((step, i) => !step.stretches.some((stretch) => steps.at(i - 1)!.stretches.some((before) => follows(before, stretch)))), first = Math.max(0, start);
  const runs: { from: number; to: number; ways: readonly Stretch[] }[] = [];
  for (const { from, to, stretches } of [...steps.slice(first), ...steps.slice(0, first)]) {
    const run = runs.at(-1), ways = run?.ways.flatMap((way) => {
      const one = stretches.find((stretch) => follows(way, stretch)); // one, or the ways would double with every step along a curve that is there twice
      return one ? [{ ...way, to: one.to }] : [];
    }) ?? [];
    if (run && ways.length) runs[runs.length - 1] = { from: run.from, to, ways };
    else runs.push({ from, to, ways: stretches });
  }
  return runs.map(({ from, to, ways }) => ({ from, to, along: ways[0]! }));
}

const STRAIGHT = 0.002;

// The lines and curves along some steps, as few as there can be.
export function segmentsAlong(steps: readonly Step[], points: readonly Point[], curves: readonly OutlineCurve[]): Segment[] {
  const pieces = runsOf(steps).map(({ from, to, along }): Segment => {
    const a = points[from]!, b = points[to]!, { segment } = curves[along.curve]!;
    if (isLine(segment)) return [a, b];
    // Its ends go to the points where it was cut, and its control points with them.
    const part = stretch(segment, along.from, along.to), [start, end] = [part[0]!, part.at(-1)!];
    const by = ([x, y]: Point, share: number): Point => [x + (a[0] - start[0]) * (1 - share) + (b[0] - end[0]) * share, y + (a[1] - start[1]) * (1 - share) + (b[1] - end[1]) * share];
    return part.map((point, i) => (i === 0 ? a : i === part.length - 1 ? b : by(point, i / (part.length - 1))));
  });
  const lines: Segment[] = [];
  for (const piece of pieces) {
    const last = lines.at(-1);
    if (last && isStraight(last, piece)) lines[lines.length - 1] = [last[0]!, piece[1]!];
    else lines.push(piece);
  }
  return lines;
}

// A closed outline that begins in the middle of a line begins at its corner instead.
export function startAtCorner(lines: Segment[]): void {
  if (lines.length > 3 && isStraight(lines.at(-1)!, lines[0]!)) lines[0] = [lines.pop()![0]!, lines[0]![1]!];
}

// Lines that go on in the same direction are one line.
function isStraight(one: Segment, other: Segment): boolean {
  if (!isLine(one) || !isLine(other)) return false;
  const [a, b, c] = [one[0]!, one[1]!, other[1]!], [dx, dy] = [c[0] - a[0], c[1] - a[1]], length = Math.hypot(dx, dy), along = (b[0] - a[0]) * dx + (b[1] - a[1]) * dy;
  return length > 0 && along > 0 && along < length * length && Math.abs((b[0] - a[0]) * dy - (b[1] - a[1]) * dx) <= STRAIGHT * length;
}

export function pathOf({ steps }: Pick<Loop, 'steps'>, points: readonly Point[], curves: readonly OutlineCurve[]): PathCommand[] {
  const lines = segmentsAlong(steps, points, curves);
  startAtCorner(lines);
  // From the topmost corner on. Closing the path draws the last line.
  const corners = lines.map(([start]) => start!), top = corners.reduce((best, [x, y], i) => (y < corners[best]![1] || (y === corners[best]![1] && x < corners[best]![0]) ? i : best), 0);
  const all = [...lines.slice(top), ...lines.slice(0, top)], open = isLine(all.at(-1)!) ? all.slice(0, -1) : all;
  return [['M', ...all[0]![0]!], ...open.map(([, ...rest]) => [rest.length === 1 ? 'L' : rest.length === 2 ? 'Q' : 'C', ...rest.flat()] as unknown as PathCommand), ['Z']];
}
