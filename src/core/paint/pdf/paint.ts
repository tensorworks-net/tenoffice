// Paths and gradients as PDF has them. These are shadings: functions of one or two numbers that give a color.
import type { Rgba } from '../../color.ts';
import { inflate } from '../bounds.ts';
import type { GradientPaint, GradientStop, PathData, Rect } from '../scene.ts';
import { name, number, numbers, type PdfDictionary, type PdfValue, raw } from './file.ts';

type Channels = (color: Rgba) => readonly number[];
export const inColor: Channels = ([red, green, blue]) => [red / 255, green / 255, blue / 255];
export const inAlpha: Channels = ([, , , alpha]) => [alpha];

// The gradient's colors, or how opaque they are, as a gray.
export function shading(paint: GradientPaint, channels: Channels): PdfDictionary {
  const { stops } = paint;
  const common = { ColorSpace: name(channels === inColor ? 'DeviceRGB' : 'DeviceGray') };
  if (paint.type === 'box') {
    // What is beyond the bounds has the color of their edge.
    const { x, y, width, height } = inflate(paint.bounds, Math.max(paint.bounds.width, paint.bounds.height));
    return { ...common, ShadingType: 1, Domain: [x, x + width, y, y + height] };
  }
  const coordinates = paint.type === 'linear' ? [...paint.from, ...paint.to] : [...paint.focus ?? paint.center, 0, ...paint.center, paint.radius];
  return { ...common, ShadingType: paint.type === 'linear' ? 2 : 3, Coords: coordinates, Function: along(stops, channels), Extend: [true, true] };
}

// Between two stops a straight line; and those stitched together. Two stops at one place make a step between lines.
function along(stops: readonly GradientStop[], channels: Channels): PdfValue {
  const first = stops[0]!, last = stops.at(-1)!;
  const all = [...first.at > 0 ? [{ ...first, at: 0 }] : [], ...stops, ...last.at < 1 ? [{ ...last, at: 1 }] : []];
  const lines = all.slice(1).flatMap((to, i) => (to.at > all[i]!.at ? [{ from: all[i]!, to }] : []));
  const functions = lines.map(({ from, to }) => ({ FunctionType: 2, Domain: [0, 1], C0: channels(from.color), C1: channels(to.color), N: 1 }));
  if (functions.length === 1) return functions[0]!;
  return { FunctionType: 3, Domain: [0, 1], Functions: functions, Bounds: lines.slice(1).map(({ from }) => from.at), Encode: lines.flatMap(() => [0, 1]) };
}

// A box gradient has no shading of its own. This is the program that works out its color at x and y.
export function boxProgram({ bounds, focus, stops }: GradientPaint & { type: 'box' }, channels: Channels): string {
  const right = focus.x + focus.width, bottom = focus.y + focus.height;
  // How far along the way from the focus to each side; the furthest counts. The stack holds x, y and the most so far.
  const side = (operand: 1 | 2, from: number, to: number): string =>
    (from === to ? '' : `${operand} index ${number(from)} sub ${number(1 / (to - from))} mul 2 copy lt { exch } if pop `);
  const most = `0 ${side(2, focus.x, bounds.x)}${side(2, right, bounds.x + bounds.width)}${side(1, focus.y, bounds.y)}${side(1, bottom, bounds.y + bounds.height)}`;
  return `{ ${most}3 1 roll pop pop ${colorProgram(stops, channels)} }`;
}

// Looks for the two stops by halving, for programs can only be nested so deep.
function colorProgram(stops: readonly GradientStop[], channels: Channels): string {
  if (stops.length > 2) {
    const middle = stops.length >> 1, [before, after] = [stops.slice(0, middle + 1), stops.slice(middle)].map((half) => colorProgram(half, channels));
    return `dup ${number(stops[middle]!.at)} lt { ${before} } { ${after} } ifelse`;
  }
  const from = stops[0]!, to = stops.at(-1)!, here = channels(from.color), there = channels(to.color), way = to.at - from.at;
  if (!(way > 0)) return `pop ${numbers(...there)}`;
  const line = here.map((value, i) => {
    const isLast = i === here.length - 1;
    return `${isLast ? '' : 'dup '}${number((there[i]! - value) / way)} mul ${number(value)} add${isLast ? '' : ' exch'}`;
  });
  return `${number(from.at)} sub dup 0 lt { pop 0 } if dup ${number(way)} gt { pop ${number(way)} } if ${line.join(' ')}`;
}

export const rectangle = ({ x, y, width, height }: Rect): PdfValue => raw(`[${numbers(x, y, x + width, y + height)}]`);

export function pathOperators(path: PathData): string {
  const [a, b, c, d, end] = path;
  if (path.length === 5 && a![0] === 'M' && b![0] === 'L' && c![0] === 'L' && d![0] === 'L' && end![0] === 'Z' && a![2] === b![2] && b![1] === c![1] && c![2] === d![2] && d![1] === a![1]) {
    return `${numbers(a![1], a![2], b![1]! - a![1]!, c![2]! - b![2]!)} re`;
  }
  const operators: string[] = [];
  let x = 0, y = 0;
  for (const command of path) {
    switch (command[0]) {
      case 'M': operators.push(`${numbers(command[1], command[2])} m`); break;
      case 'L': operators.push(`${numbers(command[1], command[2])} l`); break;
      case 'C': operators.push(`${numbers(...command.slice(1) as number[])} c`); break;
      case 'Q': {                          // which PDF has only as a cubic curve
        const [, x1, y1, toX, toY] = command, third = (from: number, by: number) => from + (by - from) * (2 / 3);
        operators.push(`${numbers(third(x, x1), third(y, y1), third(toX, x1), third(toY, y1), toX, toY)} c`);
        break;
      }
      case 'Z': operators.push('h'); break;
    }
    if (command[0] !== 'Z') [x, y] = command.slice(-2) as [number, number];
  }
  return operators.join(' ');
}
