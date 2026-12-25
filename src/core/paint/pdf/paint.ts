// Gradients and patterns as PDF has them: shadings, which are functions of one or two numbers that give a color.
import type { Rgba } from '../../color.ts';
import { inflate } from '../bounds.ts';
import type { GradientPaint, GradientStop, Rect } from '../scene.ts';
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

function colorProgram([from, ...rest]: readonly GradientStop[], channels: Channels): string {
  const [to] = rest, here = channels(from!.color);
  if (!to) return `pop ${numbers(...here)}`;
  const there = channels(to.color), slope = here.map((value, i) => (to.at > from!.at ? (there[i]! - value) / (to.at - from!.at) : 0));
  const line = here.map((value, i) => `${i < here.length - 1 ? 'dup ' : ''}${number(slope[i]!)} mul ${number(value)} add${i < here.length - 1 ? ' exch' : ''}`).join(' ');
  return `dup ${number(to.at)} lt { ${number(from!.at)} sub dup 0 lt { pop 0 } if ${line} } { ${colorProgram(rest, channels)} } ifelse`;
}

export const rectangle = ({ x, y, width, height }: Rect): PdfValue => raw(`[${numbers(x, y, x + width, y + height)}]`);
