// What a chart looks like where it does not say: ISO 29500's tables for the 48 chart styles (part 1, §21.2.3.46). Eight
// styles go together, a row in Excel's old gallery: one in grays, one in the theme's accents, and one in shades of each
// accent. The six rows differ in effects, outlines and how rich the fills are.
import type { Color, ColorChange, ThemeColorName } from '../../color.ts';
import type { ShapeLook, StyleReference } from '../../drawing/model.ts';
import type { Theme } from '../../drawing/theme.ts';
import { entryOf } from '../../entries.ts';
import type { CharacterProps } from '../../text/properties.ts';
import { isEmpty } from '../../text/text.ts';
import type { StyleSheet } from '../model.ts';
import { NEWER, USUAL, type Measures } from './measures.ts';

// The markers of series that say none, in turn
export const AUTOMATIC_SYMBOLS = ['diamond', 'square', 'triangle', 'x', 'star', 'circle', 'plus', 'dot', 'dash'] as const;

export interface Automatic {
  readonly text: Color;
  readonly measures: Measures;
  readonly fonts: Readonly<Record<'all' | 'title' | 'axisTitle', CharacterProps>> & Readonly<Partial<Record<'axis' | 'legend' | 'label', CharacterProps>>>;
  readonly axis: ShapeLook;
  readonly majorGridlines: ShapeLook;
  readonly minorGridlines: ShapeLook;
  readonly area: ShapeLook;
  readonly plotArea: ShapeLook;
  readonly walls: ShapeLook;
  readonly floor: ShapeLook;
  readonly dataTable: ShapeLook;
  readonly lines: ShapeLook;               // drop lines, error bars, trendlines…
  readonly upBars: ShapeLook;
  readonly downBars: ShapeLook;
  color(index: number, count: number): Color;
  filled(index: number, count: number, threeD?: boolean): ShapeLook; // bars, areas, slices
  line(index: number, count: number): ShapeLook;
  marker(index: number, count: number): ShapeLook;
}

const NONE = { type: 'none' } as const;
const NO_LINE = { fill: NONE } as const;
const SUBTLE = 1, INTENSE = 3; // which of the theme's three

const themed = (theme: ThemeColorName, change?: 'tint' | 'shade', value = 1): Color => (change ? { theme, changes: [[change, value]] } : { theme });
const accent = (n: number): ThemeColorName => `accent${n}` as ThemeColorName;
const line = (color: Color | undefined, width?: number): ShapeLook => (color ? { style: { line: { index: SUBTLE, color } }, ...(width && { line: { width } }) } : { line: NO_LINE });
const solid = (color: Color): ShapeLook['fill'] => ({ type: 'solid', color });

const ACCENTS = [1, 2, 3, 4, 5, 6].map((n) => themed(accent(n)));
const DARK_ACCENTS = [1, 2, 3, 4, 5, 6].map((n) => themed(accent(n), 'shade', 0.5));
const grays = (first: number, last: number): Color[] => [first, 0.55, 0.78, last, 0.7, 0.3].map((tint) => themed('dk1', 'tint', tint));
const GRAYS = grays(0.885, 0.925), DARK_GRAYS = grays(0.05, 0.15);

// By row: which of the theme's fills and effects, how many times as wide as the theme's thin line lines are.
const ROWS = [
  { fill: SUBTLE, effect: 0, width: 3 }, { fill: SUBTLE, effect: 1, width: 5 }, { fill: INTENSE, effect: 2, width: 5 },
  { fill: INTENSE, effect: 3, width: 7 }, { fill: SUBTLE, effect: 0, width: 5 }, { fill: INTENSE, effect: 3, width: 5 },
] as const;

// Beyond six, the colors come again, all of them darker to start with and lighter towards the end.
function vary(from: readonly Color[], index: number, count: number): Color {
  const base = from[index % from.length]!, rounds = Math.ceil(Math.max(count, index + 1) / from.length);
  const shift = -0.7 + (1.4 * (Math.floor(index / from.length) + 1)) / (rounds + 1);
  return Math.abs(shift) < 1e-9 ? base : changed(base, [shift < 0 ? ['shade', 1 + shift] : ['tint', 1 - shift]]);
}
const changed = (color: Color, changes: readonly ColorChange[]): Color => ({ ...color, changes: [...(color.changes ?? []), ...changes] });

export function automatic(style = 2, theme: Theme, transparent = false): Automatic {
  const number = style > 100 ? style - 100 : style, known = number >= 1 && number <= 48 ? Math.round(number) : 2;
  const row = Math.ceil(known / 8), column = ((known - 1) % 8) + 1, dark = row === 6;
  const { fill, effect, width } = ROWS[row - 1]!;
  const text = row < 5 ? 'tx1' : dark ? 'lt1' : 'dk1';
  const thin = (theme.lines[0]?.width ?? 0.75) * width;

  const colors = column === 1 ? (dark ? DARK_GRAYS : GRAYS) : column === 2 ? ACCENTS : [themed(accent(column - 2))];
  const outlines = (index: number, count: number): Color | undefined => (row === 2 ? themed('lt1') : row !== 5 ? undefined
    : column === 1 ? themed('dk1', 'shade', 0.5) : vary(column === 2 ? DARK_ACCENTS : [themed(accent(column - 2), 'shade', 0.5)], index, count));
  const effects: { readonly effect?: StyleReference } = effect ? { effect: { index: effect, color: themed('dk1') } } : {};

  const background = row < 5 ? themed('bg1') : dark ? themed('dk1') : themed('lt1');
  const border = row < 5 ? themed('tx1', 'tint', 0.75) : dark ? undefined : themed('dk1', 'tint', 0.75);
  const plot = row < 5 ? background : dark ? themed('dk1', 'tint', 0.95) : column <= 2 ? themed('dk1', 'tint', 0.2) : themed(accent(column - 2), 'tint', 0.2);
  const bar = (up: boolean): ShapeLook => {
    const color = row === 5 && up ? themed('lt1')
      : column > 2 ? (up && row !== 5 ? themed(accent(column - 2), 'tint', 0.25) : themed(accent(column - 2), 'shade', 0.25))
        : column === 2 && dark ? themed(up ? 'lt1' : 'dk1') : themed('dk1', 'tint', column === 1 ? (up ? 0.25 : 0.85) : up ? 0.05 : 0.95);
    const outline = row < 3 ? themed('tx1') : row === 5 ? (column <= 2 ? themed('dk1') : themed(accent(column - 2), 'shade', 0.25)) : undefined;
    return { style: { fill: { index: row < 3 || row === 5 ? SUBTLE : INTENSE, color }, ...(outline && { line: { index: SUBTLE, color: outline } }), ...effects }, ...(!outline && { line: NO_LINE }) };
  };

  return {
    text: themed(text), measures: USUAL, fonts: { all: { size: 10 }, title: { size: 18, bold: true }, axisTitle: { bold: true } },
    axis: line(themed(row < 5 ? 'tx1' : 'dk1', 'tint', 0.75)),
    majorGridlines: line(themed(row < 5 ? 'tx1' : 'dk1', 'tint', 0.75)),
    minorGridlines: line(themed(row < 5 ? 'tx1' : 'dk1', 'tint', dark ? 0.9 : 0.5)),
    area: transparent ? { fill: NONE, line: NO_LINE } : { fill: solid(background), ...line(border) },
    plotArea: { fill: transparent && row < 5 ? NONE : solid(plot), line: NO_LINE },
    walls: { fill: row < 5 ? NONE : solid(plot), line: NO_LINE },
    floor: { fill: row < 5 ? NONE : solid(plot), ...line(border) },
    dataTable: line(border ?? themed('lt1')),
    lines: line(dark ? themed('lt1') : row < 5 ? themed('tx1') : column <= 2 ? themed('dk1') : themed('dk1', 'shade', 0.25)),
    upBars: bar(true),
    downBars: bar(false),
    color: (index, count) => vary(colors, index, count),
    filled(index, count, threeD) {
      const color = vary(colors, index, count), outline = outlines(index, count);
      const rich = threeD && (row === 3 || row === 4) && column !== 2 ? SUBTLE : fill;
      return { style: { fill: { index: rich, color }, ...(outline && { line: { index: SUBTLE, color: outline } }), ...effects }, ...(!outline && { line: NO_LINE }) };
    },
    line(index, count) {
      return { style: { line: { index: SUBTLE, color: vary(colors, index, count) } }, line: { width: thin, cap: 'round', join: 'round' } }; // without the effects the standard has for it
    },
    marker(index, count) {
      const color = vary(colors, index, count);
      return { style: { fill: { index: fill, color }, line: { index: SUBTLE, color }, ...effects } };
    },
  };
}

// The newer kinds of charts have no numbered style. They look like all of Excel's charts since 2013: flat, thin and gray.
const mixed = (theme: ThemeColorName, part: number): Color => ({ theme, changes: [['lumMod', part], ['lumOff', 1 - part]] });

export function modern(transparent = false, sheet?: StyleSheet): Automatic {
  const color = (index: number, count: number): Color => {
    const base = themed(accent((index % 6) + 1)), round = Math.floor(index / 6);
    if (!round || count <= 6) return base;
    return { ...base, changes: round % 2 ? [['lumMod', 0.6]] : [['lumMod', 0.8], ['lumOff', 0.2]] };
  };
  const thin = (part: number): ShapeLook => ({ line: { width: 0.75, fill: solid(mixed('tx1', part)) } }), bare = { fill: NONE, line: NO_LINE };
  const filled = (index: number, count: number): ShapeLook => ({ fill: solid(color(index, count)), line: NO_LINE });
  const auto: Automatic = {
    text: mixed('tx1', 0.65), measures: NEWER, fonts: { all: { size: 9 }, title: { size: 14 }, axisTitle: { size: 10 } },
    axis: thin(0.15), majorGridlines: thin(0.15), minorGridlines: thin(0.05), area: transparent ? bare : { fill: solid(themed('bg1')), ...thin(0.15) },
    plotArea: bare, walls: bare, floor: bare, dataTable: thin(0.15), lines: thin(0.65), upBars: filled(0, 1), downBars: filled(1, 2),
    color, filled, line: (index, count) => ({ line: { width: 2.25, cap: 'round', join: 'round', fill: solid(color(index, count)) } }), marker: filled,
  };
  return sheet ? styled(auto, sheet) : auto;
}

// ---- a style of its own ----

function styled(auto: Automatic, { looks, colors, variations, method }: StyleSheet): Automatic {
  const color = (index: number, count: number): Color => {
    if (!colors.length) return auto.color(index, count);
    if (method) return vary(colors, method.endsWith('Reversed') ? count - 1 - index : index, count);
    const round = Math.floor(index / colors.length), base = colors[index % colors.length]!;
    return variations.length ? changed(base, variations[round % variations.length]!) : base;
  };
  const look = (name: string, usual: ShapeLook): ShapeLook => {
    const { font: _, body: __, paragraph: ___, extra: ____, ...found } = entryOf(looks, name) ?? {};
    return isEmpty(found) ? usual : { ...(!found.style?.fill && { fill: NONE }), ...(!found.style?.line && { line: NO_LINE }), ...found };
  };
  const font = (name: string, usual?: CharacterProps): CharacterProps => ({ ...usual, ...entryOf(looks, name)?.font });
  const colored = (name: string, usual: Automatic['filled']): Automatic['filled'] => (index, count) => {
    const found = look(name, NOTHING);
    return found === NOTHING ? usual(index, count) : withColor(found, color(index, count));
  };
  return {
    ...auto, color,
    fonts: {
      all: font('chartArea', auto.fonts.all), title: font('title', auto.fonts.title), axisTitle: font('axisTitle', auto.fonts.axisTitle),
      axis: font('valueAxis'), legend: font('legend'), label: font('dataLabel'),
    },
    area: look('chartArea', auto.area), plotArea: look('plotArea', auto.plotArea),
    axis: look('categoryAxis', auto.axis), majorGridlines: look('gridlineMajor', auto.majorGridlines), minorGridlines: look('gridlineMinor', auto.minorGridlines),
    filled: colored('dataPoint', (index, count) => ({ fill: solid(color(index, count)), line: NO_LINE })),
    line: colored('dataPointLine', (index, count) => ({ line: { width: 2.25, cap: 'round', join: 'round', fill: solid(color(index, count)) } })),
    marker: colored('dataPointMarker', auto.marker),
  };
}

const NOTHING: ShapeLook = {};

// The look with a color in place of 'phClr', wherever in it that is.
function withColor(look: ShapeLook, color: Color): ShapeLook {
  const replaced = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(replaced);
    if (typeof value !== 'object' || value === null) return value;
    if ('theme' in value && value.theme === 'phClr') return changed(color, 'changes' in value ? (value as Color).changes ?? [] : []);
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, replaced(inner)]));
  };
  return replaced(look) as ShapeLook;
}
