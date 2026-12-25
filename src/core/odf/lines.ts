// Outlines and lines: draw:stroke and its company among the graphic properties, with the dashes and arrowheads (markers)
// that they name (§16.40.8, §16.40.9) ↔ `Line`.
import type { Line, LineEnd } from '../drawing/model.ts';
import { entryOf } from '../entries.ts';
import { xml, type XmlElement } from '../package/xml.ts';
import type { OdfInput } from './context.ts';
import { usualColors } from './fills.ts';
import type { OdfOutput } from './output.ts';
import { color, complexColor, defined, integer, length, opacityOf, percent, round, toLength, toPercent, withOpacity, words, writeComplexColor, type Attributes } from './values.ts';

const CAP = words<NonNullable<Line['cap']>>({ butt: 'flat', round: 'round', square: 'square' });
const JOIN = words<NonNullable<Line['join']>>({ miter: 'miter', round: 'round', bevel: 'bevel' });

export function readLine(attributes: Attributes, element: XmlElement | undefined, input: OdfInput, usual?: 'solid'): Line | undefined {
  const stroke = attributes['draw:stroke'] ?? usual;
  if (stroke === undefined) return undefined;
  if (stroke === 'none') return { fill: { type: 'none' } };
  const base = complexColor(element, 'loext:stroke-complex-color') ?? color(attributes['svg:stroke-color']) ?? usualColors(input).line;
  const width = length(attributes['svg:stroke-width']) ?? 0, dash = stroke === 'dash' ? input.styles.named('draw:stroke-dash', attributes['draw:stroke-dash']) : undefined;
  return defined<Line>({
    fill: { type: 'solid', color: withOpacity(base, percent(attributes['svg:stroke-opacity'])) },
    width,
    dash: dash && readDash(dash.attributes, width),
    cap: CAP.read(attributes['svg:stroke-linecap']) ?? (dash?.attributes['draw:style'] === 'round' ? 'round' : undefined),
    join: JOIN.read(attributes['draw:stroke-linejoin']),
    head: readEnd(attributes, 'start', width, input),
    tail: readEnd(attributes, 'end', width, input),
  });
}

// ---- dashes ----

function readDash(attributes: Attributes, width: number): readonly number[] | undefined {
  const thick = Math.max(width, 0.5);
  const share = (text: string | undefined, otherwise: number): number => percent(text) ?? (length(text) === undefined ? otherwise : round(length(text)! / thick, 3)) ;
  const gap = share(attributes['draw:distance'], 1), dash: number[] = [];
  for (const part of ['1', '2']) {
    const count = Math.min(integer(attributes[`draw:dots${part}`]) ?? 0, 20), long = share(attributes[`draw:dots${part}-length`], 1);
    for (let i = 0; i < count; i++) dash.push(long || 1, gap);
  }
  return dash.length ? dash : undefined;
}

// DrawingML's own dashes, as dashes and gaps in widths of the line.
const DASHES: Readonly<Record<string, readonly number[]>> = {
  dot: [1, 3], dash: [4, 3], lgDash: [8, 3], dashDot: [4, 3, 1, 3], lgDashDot: [8, 3, 1, 3], lgDashDotDot: [8, 3, 1, 3, 1, 3], sysDash: [3, 1], sysDot: [1, 1], sysDashDot: [3, 1, 1, 1], sysDashDotDot: [3, 1, 1, 1, 1, 1],
};

function writeDash(dash: NonNullable<Line['dash']>, cap: Line['cap'], output: OdfOutput): string | undefined {
  const parts = typeof dash === 'string' ? entryOf(DASHES, dash) : dash;
  if (!parts?.length) return undefined;
  const marks = parts.filter((_, i) => i % 2 === 0), gap = parts[1] ?? parts[0]!;
  const first = marks[0]!, change = marks.findIndex((mark) => mark !== first), second = change < 0 ? undefined : marks[change]!;
  return output.define('Dash', (name, shown) => xml('draw:stroke-dash', {
    'draw:name': name, 'draw:display-name': shown, 'draw:style': cap === 'round' ? 'round' : 'rect', 'draw:dots1': change < 0 ? marks.length : change, 'draw:dots1-length': toPercent(first),
    'draw:dots2': second === undefined ? undefined : marks.length - change, 'draw:dots2-length': second === undefined ? undefined : toPercent(second), 'draw:distance': toPercent(gap),
  }));
}

// ---- arrowheads ----

type EndType = LineEnd['type'];
// By the names LibreOffice has given them over time; `ms…` ones stand for DrawingML's.
const ENDS: readonly (readonly [RegExp, EndType])[] = [
  [/^msArrowStealth|concave|spear|half arrow/i, 'stealth'], [/^msArrowDiamond|diamond|^square( 45)?$/i, 'diamond'], [/^msArrowOval|circle|dot/i, 'oval'], [/^msArrowOpen|line arrow|open|^linie/i, 'arrow'],
];
const SIZES = ['small', 'medium', 'large'] as const, FACTORS = [2, 3, 5] as const;
type Size = (typeof SIZES)[number];
const nearest = (factor: number): Size => (factor < 2.5 ? 'small' : factor < 4 ? 'medium' : 'large');

function readEnd(attributes: Attributes, end: 'start' | 'end', width: number, input: OdfInput): LineEnd | undefined {
  const name = attributes[`draw:marker-${end}`];
  const marker = name ? input.styles.named('draw:marker', name) : undefined;
  if (!marker) return undefined;
  const shown = marker.attributes['draw:display-name'] ?? name!.replaceAll('_20_', ' ');
  const type = ENDS.find(([pattern]) => pattern.test(shown))?.[1] ?? 'triangle';
  const numbered = /^msArrow\w+ (\d)$/.exec(shown)?.[1], across = length(attributes[`draw:marker-${end}-width`]);
  const [x = 1, y = 1] = (marker.attributes['svg:viewBox'] ?? '').split(/[\s,]+/).slice(2).map(Number);
  if (numbered) return { type, width: SIZES[(Number(numbered) - 1) % 3]!, length: SIZES[Math.floor((Number(numbered) - 1) / 3)]! };
  if (!across) return { type };
  const factor = across / Math.max(width, 2);
  return { type, width: nearest(factor), length: nearest((factor * (y || 1)) / (x || 1)) };
}

// Outlines pointing up, in a box of 10 by 10 for each unit of size
const OUTLINES: Readonly<Record<Exclude<EndType, 'none'>, (width: number, length: number) => string>> = {
  triangle: (w, l) => `M${w / 2} 0L${w} ${l}H0z`,
  stealth: (w, l) => `M${w / 2} 0L${w} ${l}L${w / 2} ${l * 0.6}L0 ${l}z`,
  diamond: (w, l) => `M${w / 2} 0L${w} ${l / 2}L${w / 2} ${l}L0 ${l / 2}z`,
  oval: (w, l) => `M${w} ${l / 2}C${w} ${l * 0.776} ${w * 0.776} ${l} ${w / 2} ${l}C${w * 0.224} ${l} 0 ${l * 0.776} 0 ${l / 2}C0 ${l * 0.224} ${w * 0.224} 0 ${w / 2} 0C${w * 0.776} 0 ${w} ${l * 0.224} ${w} ${l / 2}z`,
  arrow: (w, l) => `M${w / 2} 0L${w} ${l * 0.85}L${w * 0.85} ${l}L${w / 2} ${l * 0.35}L${w * 0.15} ${l}L0 ${l * 0.85}z`,
};
const NAMES: Readonly<Record<Exclude<EndType, 'none'>, string>> = { triangle: 'msArrowEnd', stealth: 'msArrowStealthEnd', diamond: 'msArrowDiamondEnd', oval: 'msArrowOvalEnd', arrow: 'msArrowOpenEnd' };

function writeEnd(end: LineEnd | undefined, place: 'start' | 'end', width: number, out: Record<string, string | undefined>, output: OdfOutput): void {
  if (!end) return;
  if (end.type === 'none') {
    out[`draw:marker-${place}`] = '';
    return;
  }
  const across = SIZES.indexOf(end.width ?? 'medium'), along = SIZES.indexOf(end.length ?? 'medium'), { type } = end;
  const [w, l] = [FACTORS[across]! * 100, FACTORS[along]! * 100];
  out[`draw:marker-${place}`] = output.define(`${NAMES[type]} ${along * 3 + across + 1}`, (name, shown) => xml('draw:marker', {
    'draw:name': name, 'draw:display-name': shown, 'svg:viewBox': `0 0 ${w} ${l}`, 'svg:d': OUTLINES[type](w, l),
  }));
  out[`draw:marker-${place}-width`] = toLength(FACTORS[across]! * Math.max(width, 2));
  out[`draw:marker-${place}-center`] = String(type === 'oval' || type === 'diamond');
}

export function writeLine(line: Line | undefined, out: Record<string, string | undefined>, output: OdfOutput, children: XmlElement[]): void {
  if (!line) return;
  const { fill, width, dash, cap, join } = line;
  if (fill?.type === 'none') {
    out['draw:stroke'] = 'none';
    return;
  }
  const dashed = dash && dash !== 'solid' ? writeDash(dash, cap, output) : undefined;
  if (fill || dash) out['draw:stroke'] = dashed ? 'dash' : 'solid';
  if (dashed) out['draw:stroke-dash'] = dashed;
  if (width !== undefined) out['svg:stroke-width'] = toLength(width);
  // Lines have one color here: of a gradient, that of its middle.
  const shown = fill?.type === 'solid' ? fill.color : fill?.type === 'gradient' ? fill.stops[Math.floor(fill.stops.length / 2)]?.color : fill?.type === 'pattern' ? fill.foreground : undefined;
  if (shown) {
    out['svg:stroke-color'] = `#${output.rgb(shown).toLowerCase()}`;
    if (opacityOf(shown) < 1) out['svg:stroke-opacity'] = toPercent(opacityOf(shown));
    const themed = writeComplexColor(shown, 'loext:stroke-complex-color', output.colors.map);
    if (themed) children.push(themed);
  }
  if (join) out['draw:stroke-linejoin'] = JOIN.write(join);
  if (cap) out['svg:stroke-linecap'] = CAP.write(cap);
  writeEnd(line.head, 'start', width ?? 0, out, output);
  writeEnd(line.tail, 'end', width ?? 0, out, output);
}
