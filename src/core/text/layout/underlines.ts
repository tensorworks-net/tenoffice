// The lines under text. Word has its own ones; in drawings, as on slides, they are others.
import type { Item, Paint, PathCommand } from '../../paint/scene.ts';
import type { UnderlineStyle } from '../properties.ts';

export interface Underlined {
  readonly from: number;
  readonly to: number;
  readonly y: number;                      // the middle of a single line
  readonly thickness: number;              // of the font's line, or what the text says itself
  readonly isOwn: boolean;                 // it is the text's: none is any stronger then
  readonly paint: Paint;
}
type Style = Exclude<UnderlineStyle, 'none'>;

export const underlines = (style: Style, stretch: Underlined, inDrawing: boolean): Item[] => (inDrawing ? drawn(DRAWN[style] ?? ONE, stretch) : word(WORD[style] ?? {}, stretch));

const HEAVY = { dottedHeavy: 'dotted', dashedHeavy: 'dash', dashLongHeavy: 'dashLong', dashDotHeavy: 'dotDash', dashDotDotHeavy: 'dotDotDash' } as const satisfies Partial<Record<Style, Style>>;
const heavy = <T extends object>(looks: Partial<Record<Style, T>>, more: Partial<T>): Partial<Record<Style, T>> =>
  Object.fromEntries(Object.entries(HEAVY).map(([name, of]) => [name, { ...looks[of]!, ...more }]));

// ---- in Word ----

interface WordLook {
  readonly weight?: number;                // times the font's own
  readonly dash?: readonly number[];       // in thicknesses
  readonly double?: true;
  readonly wave?: true;
}
const DASHED: Partial<Record<Style, WordLook>> = { dotted: { dash: [1, 1] }, dash: { dash: [4, 2] }, dashLong: { dash: [9, 4] }, dotDash: { dash: [4, 2, 1, 2] }, dotDotDash: { dash: [4, 2, 1, 2, 1, 2] } };
const WORD: Partial<Record<Style, WordLook>> = {
  double: { double: true }, thick: { weight: 2 }, ...DASHED, ...heavy(DASHED, { weight: 2 }), wave: { wave: true }, wavyHeavy: { wave: true, weight: 2 }, wavyDouble: { wave: true, double: true },
};

function word({ weight = 1, dash, double, wave }: WordLook, { from, to, y, thickness: own, isOwn, paint }: Underlined): Item[] {
  const thickness = own * (isOwn ? 1 : weight), stroke = { paint, width: wave && double ? thickness * 0.75 : thickness, ...(dash && !wave && { dash: dash.map((part) => part * thickness), dashOffset: 0 }) };
  return (double ? [0, wave ? 2.5 : 2] : [0]).map((by): Item => ({ type: 'path', path: wave ? curly(from, to, y + by * thickness, thickness) : straight(from, to, y + by * thickness), stroke }));
}

const straight = (from: number, to: number, y: number): PathCommand[] => [['M', from, y], ['L', to, y]];

function curly(from: number, to: number, y: number, thickness: number): PathCommand[] {
  const half = Math.max(1, 2 * thickness), path: PathCommand[] = [['M', from, y]];
  for (let x = from, up = true; x < to; x += half, up = !up) path.push(['Q', x + half / 2, y + (up ? -half : half), Math.min(to, x + half), y]);
  return path;
}

// ---- in drawings ----

// Measured in PowerPoint 2021, all in thicknesses of the font's line: how far the top of each line is below that of a single one, how
// strong it is, and how high it goes up and down, which it does at 45 degrees.
interface DrawnLook { readonly lines: readonly (readonly [top: number, width: number, height?: number])[]; readonly dash?: readonly number[] }
const ONE: DrawnLook = { lines: [[0, 1]] }, HAIR = 0.12;
const PARTED: Partial<Record<Style, DrawnLook>> = {
  dotted: { ...ONE, dash: [1, 1] }, dash: { ...ONE, dash: [3, 2] }, dashLong: { ...ONE, dash: [7, 4] }, dotDash: { ...ONE, dash: [3, 2, 1, 2] }, dotDotDash: { ...ONE, dash: [3, 2, 1, 2, 1, 2] },
};
const STRONG: Pick<DrawnLook, 'lines'> = { lines: [[-1, 1.5]] };
const DRAWN: Partial<Record<Style, DrawnLook>> = {
  double: { lines: [[-1, 0.5], [0.5, 0.5]] }, thick: STRONG, ...PARTED, ...heavy(PARTED, STRONG),
  wave: { lines: [[-0.4, HAIR, 1.9]] }, wavyHeavy: { lines: [[-0.4, 0.5, 1.4]] }, wavyDouble: { lines: [[-1, HAIR, 0.9], [0, HAIR, 0.9]] },
};

function drawn({ lines, dash }: DrawnLook, { from, to, y, thickness, paint }: Underlined): Item[] {
  return lines.map(([top, width, height]): Item => {
    const at = y + (top - 0.5 + width / 2) * thickness;
    return {
      type: 'path', path: height ? zigzag(from, to, at, height * thickness) : straight(from, to, at),
      stroke: { paint, width: width * thickness, ...(dash && { dash: dash.map((part) => part * thickness), dashOffset: 0 }) },
    };
  });
}

function zigzag(from: number, to: number, y: number, height: number): PathCommand[] {
  const path: PathCommand[] = [['M', from, y]], step = Math.max(height, 0.5);
  for (let i = 1, x = from; x < to; i++) {
    const next = Math.min(to, from + i * step), part = (next - x) / step;
    path.push(['L', next, y + height * (i % 2 ? part : 1 - part)]);
    x = next;
  }
  return path;
}
