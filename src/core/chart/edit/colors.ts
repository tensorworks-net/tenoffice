// The colors of series: which one a series has, whatever it is that has it, and the same look in another color.
import type { Color, ColorChange, ThemeColorName } from '../../color.ts';
import { equal } from '../../equal.ts';
import type { ShapeLook } from '../../drawing/model.ts';
import type { Series, StyleSheet } from '../model.ts';

const solidOf = (look: Pick<ShapeLook, 'fill' | 'line'> | undefined, of: 'fill' | 'line'): Color | undefined => {
  const fill = of === 'fill' ? look?.fill : look?.line?.fill;
  // Of a gradient, the one that the others are lighter or darker than.
  if (fill?.type === 'gradient') return fill.stops.map(({ color }) => color).toSorted((a, b) => (a.changes?.length ?? 0) - (b.changes?.length ?? 0))[0];
  return fill?.type === 'solid' ? fill.color : undefined;
};

// Undefined if the series leaves its color to the chart.
export const colorOf = (series: Pick<Series, 'fill' | 'line' | 'marker'>): Color | undefined => {
  const color = solidOf(series, 'fill') ?? solidOf(series, 'line') ?? solidOf(series.marker, 'fill') ?? solidOf(series.marker, 'line');
  const changes = color?.changes?.filter(([name]) => name !== 'alpha');
  if (!color || changes?.length === color.changes?.length) return color;
  const { changes: _, ...base } = color;
  return changes?.length ? { ...base, changes } : base;
};

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null && !ArrayBuffer.isView(value);
const NAMES = ['rgb', 'theme', 'preset', 'indexed', 'system'];

// Everywhere in a look, a color in place of another. Lighter and darker ones of the old one are those of the new.
export function recolored<T>(look: T, from: Color, to: Color): T {
  const { changes: old = [], ...base } = from;
  const visit = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(visit);
    if (!isObject(value)) return value;
    if (NAMES.some((name) => Object.hasOwn(value, name))) {
      const { changes = [], ...own } = value as Color & { readonly changes?: readonly ColorChange[] };
      if (!equal(own, base) || !equal(changes.slice(0, old.length), old)) return value;
      const all = [...(to.changes ?? []), ...changes.slice(old.length)], { changes: _, ...next } = to;
      return all.length ? { ...next, changes: all } : next;
    }
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, visit(inner)]));
  };
  return visit(look) as T;
}

// ---- palettes ----

const ROUNDS: readonly (readonly ColorChange[])[] = [
  [], [['lumMod', 0.6]], [['lumMod', 0.8], ['lumOff', 0.2]], [['lumMod', 0.8]], [['lumMod', 0.6], ['lumOff', 0.4]], [['lumMod', 0.5]], [['lumMod', 0.7], ['lumOff', 0.3]], [['lumMod', 0.7]], [['lumMod', 0.5], ['lumOff', 0.5]],
];
const accents = (...order: readonly number[]) => (index: number): Color => {
  const theme = `accent${order[index % order.length]!}` as ThemeColorName, changes = ROUNDS[Math.floor(index / order.length) % ROUNDS.length]!;
  return changes.length ? { theme, changes } : { theme };
};
// One color, from dark to light or the other way round, in as many steps as there are series.
const shades = (theme: ThemeColorName, darkFirst: boolean) => (index: number, count: number): Color => {
  const part = count < 2 ? 0.5 : index / (count - 1), at = darkFirst ? part : 1 - part;     // 0: darkest
  if (Math.abs(at - 0.5) < 0.01) return { theme };
  const by = Math.round(Math.abs(at - 0.5) * 100) / 100;
  return { theme, changes: at < 0.5 ? [['lumMod', 1 - by]] : [['lumMod', 1 - by * 1.1], ['lumOff', by * 1.1]].map(([name, value]) => [name as string, Math.round((value as number) * 100) / 100] as const) };
};

const COLORFUL = { colorful1: [1, 2, 3, 4, 5, 6], colorful2: [1, 3, 5], colorful3: [2, 4, 6], colorful4: [6, 5, 4] } as const;

// "Change colors": those of the theme in several orders, and shades of each.
export const CHART_COLORS: Readonly<Record<string, (index: number, count: number) => Color>> = {
  ...Object.fromEntries(Object.entries(COLORFUL).map(([name, order]) => [name, accents(...order)])),
  ...Object.fromEntries(([1, 2, 3, 4, 5, 6] as const).flatMap((n) => [[`accent${n}Dark`, shades(`accent${n}`, true)], [`accent${n}Light`, shades(`accent${n}`, false)]])),
  gray: (index, count) => { const part = 0.75 - (count < 2 ? 0.3 : (index / (count - 1)) * 0.55); return { theme: 'tx1', changes: [['lumMod', Math.round(part * 100) / 100], ['lumOff', Math.round((1 - part) * 100) / 100]] }; },
};

// The same as a rule rather than one by one: the newer kinds of charts have it beside them, and color themselves by it.
export function colorRule(palette: string | readonly Color[]): Pick<StyleSheet, 'colors' | 'variations' | 'method'> | undefined {
  if (typeof palette !== 'string') return palette.length ? { colors: palette, variations: ROUNDS } : undefined;
  const order = COLORFUL[palette as keyof typeof COLORFUL] as readonly number[] | undefined, [, theme, way] = /^(accent[1-6])(Dark|Light)$/.exec(palette) ?? [];
  if (order) return { colors: order.map((n): Color => ({ theme: `accent${n}` as ThemeColorName })), variations: ROUNDS };
  if (palette === 'gray') return { colors: [{ theme: 'tx1', changes: [['lumMod', 0.5], ['lumOff', 0.5]] }], variations: ROUNDS, method: 'withinLinear' };
  return theme ? { colors: [{ theme: theme as ThemeColorName }], variations: ROUNDS, method: way === 'Dark' ? 'withinLinear' : 'withinLinearReversed' } : undefined;
}
