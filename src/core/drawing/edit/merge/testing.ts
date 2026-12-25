// For tests of merging: how large an area is, exactly, and random outlines.
import type { PathData } from '../../../paint/scene.ts';
import { pathOf, subpaths, type Point, type Segment } from '../../geometry/path.ts';
import { pointAt } from './curves.ts';

// Half the integral of x dy - y dx, in five places of each curve, which is exact for cubic ones.
const NODES = [[0.04691007703066802, 0.11846344252809454], [0.23076534494715845, 0.23931433524968324], [0.5, 0.28444444444444444], [0.7692346550528415, 0.23931433524968324], [0.9530899229693319, 0.11846344252809454]] as const;

export function areaOf(paths: readonly PathData[]): number {
  let sum = 0;
  for (const { segments } of paths.flatMap((path) => subpaths(path))) {
    const start = segments[0]![0]!, end = segments.at(-1)!.at(-1)!;
    for (const segment of [...segments, [end, start]]) {
      const degree = segment.length - 1, speed: Segment = segment.slice(1).map(([x, y], i): Point => [(x - segment[i]![0]) * degree, (y - segment[i]![1]) * degree]);
      for (const [t, weight] of NODES) {
        const [x, y] = pointAt(segment, t), [dx, dy] = degree === 1 ? speed[0]! : pointAt(speed, t);
        sum += ((x * dy - y * dx) * weight) / 2;
      }
    }
  }
  return sum;
}

export const lengthOf = (paths: readonly PathData[]): number => paths.flatMap((path) => subpaths(path)).flatMap(({ segments }) => segments)
  .reduce((sum, segment) => sum + segment.slice(1).reduce((all, [x, y], i) => all + Math.hypot(x - segment[i]![0], y - segment[i]![1]), 0), 0);

const ARC = 0.5522847498;

export const box = (x: number, y: number, width: number, height: number): PathData => [['M', x, y], ['L', x + width, y], ['L', x + width, y + height], ['L', x, y + height], ['Z']];

// Four curves, beginning at an angle, either way round.
export function oval(x: number, y: number, a: number, b: number, angle = 0, backwards = false): PathData {
  const cos = Math.cos(angle), sin = Math.sin(angle), at = (u: number, v: number): Point => [x + a * (u * cos - v * sin), y + b * (u * sin + v * cos)];
  const segments: Segment[] = [[1, 0], [0, 1], [-1, 0], [0, -1]].map(([u, v]) => [at(u!, v!), at(u! - v! * ARC, v! + u! * ARC), at(-v! + u! * ARC, u! + v! * ARC), at(-v!, u!)]);
  return pathOf({ segments: backwards ? segments.map((segment) => segment.toReversed()).reverse() : segments, closed: true });
}

export const polygon = (...points: readonly Point[]): PathData => [['M', ...points[0]!], ...points.slice(1).map((point) => ['L', ...point] as const), ['Z']];

const choose = <T>(roll: () => number, all: readonly T[]): T => all[Math.floor(roll() * all.length)]!;

// On a coarse grid, so that much touches, coincides and crosses in one point.
export function randomOutline(roll: () => number): PathData {
  const on = (): number => Math.floor(roll() * 9) * 10, some = (): Point => [on(), on()], size = (): number => 10 + Math.floor(roll() * 5) * 10;
  return choose<() => PathData>(roll, [
    () => box(on(), on(), size(), size()),
    () => oval(on(), on(), size(), size(), choose(roll, [0, 0, Math.PI / 2, 0.3, Math.PI / 4]), roll() < 0.3),
    () => polygon(...Array.from({ length: 3 + Math.floor(roll() * 4) }, some)),
    () => { const [x, y, r] = [on(), on(), size()]; return [...oval(x, y, r, r), ...oval(x, y, r / 2, r / 2, 0, true)]; },
    () => { const [x, y] = some(), angle = roll() * 6, [c, s] = [Math.cos(angle) * 30, Math.sin(angle) * 30]; return polygon([x, y], [x + c, y + s], [x + c - s, y + s + c], [x - s, y + c]); },
    () => { // curves at random, that may cross themselves
      const start = some(), path: PathData[number][] = [['M', ...start]];
      for (let i = 0; i < 3; i++) path.push(roll() < 0.3 ? ['Q', ...some(), ...some()] : ['C', ...some(), ...some(), ...(i === 2 ? start : some())]);
      return [...path, ['Z']];
    },
  ])();
}
