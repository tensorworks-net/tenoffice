// Outlines cut where they meet, as Visio does it: every area that lines close in, whether or not a shape covers it
// (Fragment), and every stretch of a line from one meeting point to the next (Trim). PowerPoint's fragments are in
// outlines.ts: they are of areas that are filled, and lines alone are nothing there.
import type { PathData } from '../../../paint/scene.ts';
import { distance, pathOf as pathAlong, subpaths, type Point, type Segment } from '../../geometry/path.ts';
import { cutCurves, TooMuch, type CurvePiece, type OutlineCurve } from './arrange.ts';
import { isLine, nearest, straightened } from './curves.ts';
import { loopsOf, pathOf, segmentsAlong, separated, stepOf, type Loop, type Step } from './outlines.ts';

const FINEST = 1 / 1024, COARSEST = 1 / 32; // of a point: finer than this are only rounding errors, and coarser would bend small curves
const SAME = 1e-4;                         // where a path ends this near to its start it is closed
const MOST = 5000;                         // pieces

// What is narrower than `narrow`, in points, is left out. Undefined if it would take too long.
export function enclosedAreas(paths: readonly PathData[], narrow = 0): PathData[] | undefined {
  return unlessTooMuch(() => {
    const { curves } = curvesOf(paths), { points, pieces } = cutCurves(curves, finely(narrow));
    let steps = [...edgesOf(pieces).values()].map(({ step }) => step);
    // An edge that has the same area on both of its sides closes nothing in: the end of a line, or one between two islands.
    const both = around(steps, points, -1), bridges = new Set<Step>();
    for (const { steps: own } of both.loops) {
      const seen = new Set<Step>();
      for (const step of own) {
        const edge = both.edge.get(step)!;
        if (seen.has(edge)) bridges.add(edge);
        seen.add(edge);
      }
    }
    steps = steps.filter((step) => !bridges.has(step));
    const loops = around(steps, points, narrow / 8).loops, top = ([loop]: readonly Loop[]): Point => loop!.places.reduce(([x, y], place) => [Math.min(x, place[0]), Math.min(y, place[1])]);
    return separated(loops).map((loops) => ({ at: top(loops), path: loops.flatMap((loop) => pathOf(loop, points, curves)) }))
      .sort((a, b) => a.at[1] - b.at[1] || a.at[0] - b.at[0]).map(({ path }) => path);
  });
}

// All loops there are with both sides of every edge, those without an area too if `thin` is negative.
function around(edges: readonly Step[], points: readonly Point[], thin: number): { loops: Loop[]; edge: Map<Step, Step> } {
  const edge = new Map<Step, Step>();
  for (const step of edges) {
    edge.set(stepOf(step), step);
    edge.set(stepOf(step, false), step);
  }
  return { loops: loopsOf([...edge.keys()], points, thin), edge };
}

export interface CutOutline {
  readonly path: PathData;
  readonly isRound?: boolean;              // it begins nowhere, as an ellipse: a cut outline is otherwise cut at its start too
}
export interface OutlinePiece {
  readonly path: PathData;
  readonly outline: number;                // which of those that were given it was
  readonly isWhole?: true;                 // nothing cuts it
}

// Undefined if it would take too long, or make so many pieces that nobody could use them.
export function cutOutlines(outlines: readonly CutOutline[], narrow = 0): OutlinePiece[] | undefined {
  return unlessTooMuch(() => {
    const { curves, parts } = curvesOf(outlines.map(({ path }) => path)), { points, pieces } = cutCurves(curves, finely(narrow));
    const meeting = meetingAt(edgesOf(pieces).values()), touches = touchesIn(meeting, points, curves);
    const isCut = (point: number): boolean => {
      const [one, other, ...more] = meeting.get(point)!;
      return touches.get(point) ?? (!other || more.length > 0 || one!.lines.size !== other.lines.size || [...one!.lines].some((line) => !other.lines.has(line)));
    };
    const own = new Map<number, CurvePiece[]>();
    for (const piece of pieces) { const all = own.get(piece.outline); if (all) all.push(piece); else own.set(piece.outline, [piece]); }
    return parts.flatMap(({ outline, path, closed }, i): OutlinePiece[] => {
      const all = own.get(i), isRound = outlines[outline]!.isRound, whole = { path, outline, isWhole: true as const };
      if (!all) return [];
      const cuts = all.flatMap(({ a }, k) => ((k || closed) && isCut(a) ? [k] : []));
      if (!cuts.length || (closed && cuts.length === 1 && (isRound || cuts[0] === 0))) return [whole];
      if (!closed || (!isRound && cuts[0] !== 0)) cuts.unshift(0);
      return cuts.map((from, k): OutlinePiece => {
        const to = cuts[k + 1] ?? all.length, some = [...all.slice(from, to), ...(k === cuts.length - 1 ? all.slice(0, cuts[0]) : [])];
        const steps = some.map(({ a, b, curve, from: start, to: end }) => stepOf({ from: a, to: b, stretches: [{ curve, from: start, to: end }] }));
        return { path: pathAlong({ segments: segmentsAlong(steps, points, curves), closed: false }), outline };
      });
    });
  });
}

// A long ellipse that touches a line runs along it for a while, as near as makes no difference. It meets it only once,
// though, where it is nearest. Says of the points of such stretches whether they are that one.
function touchesIn(meeting: ReadonlyMap<number, readonly SharedEdge[]>, points: readonly Point[], curves: readonly OutlineCurve[]): Map<number, boolean> {
  const isTouch = ({ step: { stretches }, lines }: SharedEdge): boolean => lines.size > 1 && stretches.some(({ curve }) => isLine(curves[curve]!.segment)) && stretches.some(({ curve }) => !isLine(curves[curve]!.segment));
  const found = new Map<number, boolean>(), seen = new Set<number>();
  for (const [first, there] of meeting) {
    if (seen.has(first) || !there.some(isTouch)) continue;
    const some = [first], edges = new Set<SharedEdge>();
    seen.add(first);
    for (const point of some) {
      for (const edge of meeting.get(point)!) {
        if (!isTouch(edge)) continue;
        edges.add(edge);
        for (const next of [edge.step.from, edge.step.to]) if (!seen.has(next)) { seen.add(next); some.push(next); }
      }
    }
    const lines = new Set([...edges].flatMap((edge) => [...edge.lines])), along = new Map<number, number>();
    for (const { step } of edges) for (const { curve, from, to } of step.stretches) along.set(curve, (along.get(curve) ?? 0) + Math.abs(to - from));
    const bent = [...along.keys()].filter((curve) => !isLine(curves[curve]!.segment));
    if (bent.some((curve) => along.get(curve)! > 1 - 1e-6)) continue; // all of it is as good as straight
    const away = some.map((point) => Math.max(...[...along.keys()].map((curve) => nearest(curves[curve]!.segment, points[point]!).away)));
    const touch = some[away.indexOf(Math.min(...away))];
    for (const point of some) {
      const others = meeting.get(point)!.filter((edge) => !edges.has(edge));
      if (point === touch) found.set(point, true);
      else if (others.length < 3 && others.every((edge) => [...edge.lines].every((line) => lines.has(line)))) found.set(point, false);
    }
  }
  return found;
}

const finely = (narrow: number): number => Math.min(COARSEST, Math.max(FINEST, narrow));

function unlessTooMuch<T>(make: () => T[]): T[] | undefined {
  try {
    const made = make();
    return made.length > MOST ? undefined : made;
  } catch (error) {
    if (error instanceof TooMuch) return undefined;
    throw error;
  }
}

interface Part {
  readonly outline: number;
  readonly path: PathData;
  readonly closed: boolean;
}

// Each part of a path that is drawn in one go is an outline here.
function curvesOf(paths: readonly PathData[]): { curves: OutlineCurve[]; parts: Part[] } {
  const curves: OutlineCurve[] = [], parts: Part[] = [];
  for (const [outline, path] of paths.entries()) {
    for (const { segments, closed } of subpaths(path)) {
      const drawn = segments.map(straightened).filter((segment) => !isLine(segment) || distance(segment[0]!, segment[1]!) > 0);
      if (!drawn.length) continue;
      const isBack = closed || distance(drawn[0]![0]!, drawn.at(-1)!.at(-1)!) < SAME;
      for (const segment of drawn) curves.push({ segment, outline: parts.length });
      parts.push({ outline, path: pathAlong({ segments: drawn, closed: isBack }), closed: isBack });
    }
  }
  return { curves, parts };
}

interface SharedEdge {
  readonly step: Step;
  readonly lines: Set<number>;             // the outlines that go along here
}

function meetingAt(edges: Iterable<SharedEdge>): Map<number, SharedEdge[]> {
  const meeting = new Map<number, SharedEdge[]>();
  for (const edge of edges) for (const point of [edge.step.from, edge.step.to]) { const there = meeting.get(point); if (there) there.push(edge); else meeting.set(point, [edge]); }
  return meeting;
}

// Pieces between the same two points are one edge.
function edgesOf(pieces: readonly CurvePiece[]): Map<string, SharedEdge> {
  const edges = new Map<string, SharedEdge>();
  for (const { a, b, curve, from, to, outline } of pieces) {
    const key = Math.min(a, b) + ' ' + Math.max(a, b), known = edges.get(key);
    if (!known) { edges.set(key, { step: { from: a, to: b, stretches: [{ curve, from, to }] }, lines: new Set([outline]) }); continue; }
    known.lines.add(outline);
    (known.step.stretches as CurvePiece[]).push({ curve, ...(known.step.from === a ? { from, to } : { from: to, to: from }) } as CurvePiece);
  }
  return edges;
}

// Whether an outline crosses or touches itself anywhere.
export function crossesItself(segments: readonly Segment[]): boolean {
  const { pieces } = cutCurves(segments.map((segment) => ({ segment, outline: 0 })));
  return [...meetingAt(edgesOf(pieces).values()).values()].some(({ length }) => length > 2);
}
