// How shapes and lines look: for those that are selected, or for what is about to be drawn.
import { resolveColor, toHex, type Color } from '../../../core/color.ts';
import type { Fill } from '../../../core/drawing/model.ts';
import { entryOf } from '../../../core/entries.ts';
import { clearLook, isLine, routeOf, setOpacity, type ShapeLook } from '../../../visio/edit/index.ts';
import type { Palette } from '../../kit/colors.ts';
import { menuOf, swatches } from '../../kit/content.ts';
import type { Control, Entries, Item, Look } from '../../kit/control.ts';
import { h, onPress } from '../../kit/dom.ts';
import * as icons from '../../kit/icons/visio.ts';
import { clear, painter, size as textSize } from '../../kit/icons/text.ts';
import { opacity } from '../../kit/icons/draw.ts';
import { fill as fillIcon } from '../../kit/icons/table.ts';
import type { ChartUi } from '../ui.ts';


// ---- colors ----

const INKS = ['1E1E1E', 'E03131', '2F9E44', '1971C2', 'F08C00', '9C36B5'], PAPERS = ['FFC9C9', 'B2F2BB', 'A5D8FF', 'FFEC99', 'EEBEFA', 'FFFFFF'];
const NAMES: Readonly<Record<string, string>> = {
  '1E1E1E': 'Black', E03131: 'Red', '2F9E44': 'Green', '1971C2': 'Blue', F08C00: 'Orange', '9C36B5': 'Purple', FFC9C9: 'Light red', B2F2BB: 'Light green', A5D8FF: 'Light blue', FFEC99: 'Yellow', EEBEFA: 'Light purple', FFFFFF: 'White',
};
// A sketch has few, as it always had.
const fewOf = ({ palette: { css } }: ChartUi, all: readonly string[]): Palette => ({ theme: [], standard: all.map((rgb) => ({ color: { rgb }, css: css({ rgb }), label: entryOf(NAMES, rgb)! })), css });
export const paletteFor = (ui: ChartUi, isPaper = false): Palette => (ui.isSketch ? fewOf(ui, isPaper ? PAPERS : INKS) : ui.palette);
export const plainColor = (color: Color): Color => { const [red, green, blue, alpha] = resolveColor(color); return { rgb: toHex([red, green, blue, 1]).slice(0, 6), ...(alpha < 1 && { changes: [['alpha', alpha]] }) }; };

export function colorsOf(ui: ChartUi, close: () => void, { none, current, isPaper = false, pick }: { readonly none?: string; readonly current?: string | undefined; readonly isPaper?: boolean; readonly pick: (color: Color | null) => void }): HTMLElement {
  const take = (color: Color | null): void => { close(); pick(color && plainColor(color)); }, row = none === undefined ? undefined : h('button', { class: 'to-item', type: 'button', role: 'menuitemradio', 'aria-checked': String(current === undefined) }, h('span', {}, none));
  if (row) onPress(row, () => { take(null); }, 'touch');
  return h('div', {}, row, swatches(paletteFor(ui, isPaper), current, take));
}

// ---- what applies ----

function roundingOf(ui: ChartUi): number {
  if (ui.isSketch && !ui.picked.length) {
    const { line, route, shape } = ui.fresh;
    if (ui.using?.id === 'shape-arrow') return line.rounding ?? Number(route === 'curved');
    return shape.rounding ?? Number(ui.sheet?.board?.roundness === 'round');
  }
  if (ui.isSketch && ui.lines.length && ui.lines.length === ui.picked.length) return Number(routeOf(ui.lines[0]!.view) === 'curved');
  return now(ui)?.rounding ?? 0;
}
const isStyling = (ui: ChartUi): Look => (ui.canStyle ? {} : { off: true });
const hasBody = (ui: ChartUi): boolean => (ui.picked.length ? ui.picked.some(({ view }) => !isLine(view)) : ui.using !== undefined && !/line|arrow/.test(ui.using.id));
const hasLines = (ui: ChartUi): boolean => (ui.picked.length ? ui.lines.length > 0 : ui.using !== undefined && /line|arrow/.test(ui.using.id));

const now = (ui: ChartUi) => (ui.picked.length ? ui.look : undefined);
const colorOf = (ui: ChartUi, color: Color | undefined): string | undefined => color && ui.palette.css(color);
const strokeNow = (ui: ChartUi): string | undefined => { const look = now(ui), { line } = ui.fresh.shape; return look ? look.line && colorOf(ui, look.line.color) : line?.fill?.type === 'solid' ? colorOf(ui, line.fill.color) : undefined; };
export const paperOf = (fill: Fill | undefined): Color | undefined => (fill?.type === 'solid' ? fill.color : fill?.type === 'pattern' ? fill.foreground : fill?.type === 'gradient' ? fill.stops[0]?.color : undefined);
const fillNow = (ui: ChartUi): Fill | undefined => (ui.picked.length ? ui.look?.fill : ui.fresh.shape.fill);

const row = <A>(label: string, on: boolean, run: (ui: A) => unknown, icon?: string): Item<A> => ({ label, on, one: true, run, ...(icon && { icon }) });

// ---- widths, dashes, what is at the ends ----

const WIDTHS = [0.25, 0.5, 0.75, 1, 1.5, 2.25, 3, 4.5, 6], THREE = [[0.75, 'Thin'], [1.5, 'Bold'], [3, 'Extra bold']] as const;
const DASHES: readonly (readonly [dash: string, label: string, icon: string])[] = [
  ['solid', 'Solid', 'M3 12h18'], ['dash', 'Dashed', 'M3 12h4M10 12h4M17 12h4'], ['dot', 'Dotted', 'M4 12v.01M8 12v.01M12 12v.01M16 12v.01M20 12v.01'],
  ['lgDash', 'Long dashes', 'M3 12h7M14 12h7'], ['dashDot', 'Dash and dot', 'M3 12h5M12 12v.01M16 12h5'], ['lgDashDotDot', 'Dash and two dots', 'M3 12h6M12.5 12v.01M16 12v.01M19.5 12h1.5'],
];
const SOLID = 'M3 12h18', TO_END = 'M3 12h18M16 7l5 5l-5 5', TO_START = 'M3 12h18M8 7l-5 5l5 5', TO_BOTH = 'M3 12h18M16 7l5 5l-5 5M8 7l-5 5l5 5';
const same = (a: number | undefined, b: number): boolean => a !== undefined && Math.abs(a - b) < 0.02;

// By Visio's numbers, those that people look for. Each is drawn at the end of a line.
const HEADS: readonly (readonly [number: number, label: string, path: string])[] = [
  [0, 'None', ''], [4, 'Arrow', 'M15 8l6 4l-6 4z'], [3, 'Open arrow', 'M15 7l6 5l-6 5'], [16, 'Hollow arrow', 'M14 7l7 5l-7 5z'], [5, 'Swept arrow', 'M13 7l8 5l-8 5l3-5z'], [39, 'Double arrow', 'M11 8l5 4l-5 4zM16 8l5 4l-5 4z'], [10, 'Dot', 'M17 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6M16 12h2'], [20, 'Circle', 'M18 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6'],
  [11, 'Square', 'M15 9h6v6h-6zM17 12h2'], [22, 'Diamond', 'M12 12l4.5-3.5l4.5 3.5l-4.5 3.5z'], [9, 'Slash', 'M15 17l6-10'], [24, 'One', 'M18 7v10'], [25, 'One and only one', 'M15 7v10M18 7v10'], [27, 'Many', 'M21 7l-6 5l6 5'], [28, 'One or many', 'M21 7l-6 5l6 5M14 7v10'], [29, 'None or many', 'M21 7l-6 5l6 5M12 9.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5'],
  [30, 'None or one', 'M18 7v10M12 9.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5'],
];
const SIZE_NAMES = ['Very small', 'Small', 'Medium', 'Large', 'Extra large', 'Jumbo', 'Colossal'];

function headEntries(ui: ChartUi): Entries<ChartUi> {
  const ends = now(ui)?.ends ?? ui.fresh.line.ends, begin = ends?.begin ?? 0, end = ends?.end ?? 0, { head } = ui.fresh, put = (to: NonNullable<ShapeLook['ends']>) => (on: ChartUi) => { on.style({ ends: to }); };
  const basic: Entries<ChartUi> = [
    row('None', !begin && !end, put({ begin: 0, end: 0 }), SOLID), row('End', !begin && end > 0, put({ begin: 0, end: end || begin || head }), TO_END), row('Start', begin > 0 && !end, put({ begin: begin || end || head, end: 0 }), TO_START),
    row('Both', begin > 0 && end > 0, put({ begin: begin || end || head, end: end || begin || head }), TO_BOTH),
  ];
  if (ui.isSketch) return basic;
  const kinds = (which: 'begin' | 'end', is: number): Entries<ChartUi> => HEADS.map(([number, label, path]) => row(label, is === number, put({ [which]: number }), `M3 12h${/^M(1[24])/.test(path) ? 9 : 18}${path}`));
  const sizes = (['begin', 'end'] as const).map((which) => ends?.[`${which}Size`] ?? 2);
  return [...basic, '-', { label: 'Start', menu: kinds('begin', begin) }, { label: 'End', menu: kinds('end', end) }, { label: 'Size', off: !begin && !end, menu: SIZE_NAMES.map((label, i) => row(label, sizes.every((one) => one === i), put({ beginSize: i, endSize: i }))) }];
}

// ---- fills ----

const HATCHED: readonly (readonly [preset: string | undefined, label: string, icon: string])[] = [
  [undefined, 'Solid', 'M4 4h16v16h-16zM5 6h14M5 8h14M5 10h14M5 12h14M5 14h14M5 16h14M5 18h14'], ['upDiag', 'Lines', 'M4 4h16v16h-16zM4 12l8-8M4 20l16-16M12 20l8-8'], ['diagCross', 'Cross-hatch', 'M4 4h16v16h-16zM4 12l8-8M4 20l16-16M12 20l8-8M12 4l8 8M4 4l16 16M4 12l8 8'],
];
const MORE_HATCHES: readonly (readonly [string, string])[] = [['horz', 'Lines across'], ['vert', 'Lines down'], ['cross', 'Grid'], ['dnDiag', 'Lines to the left'], ['pct10', 'Dots, few'], ['pct25', 'Dots'], ['pct50', 'Dots, many'], ['trellis', 'Trellis']];

const WHITE: Color = { rgb: 'FFFFFF', changes: [['alpha', 0]] };
export const filled = (color: Color, preset: string | undefined): Fill => (preset ? { type: 'pattern', preset, foreground: color, background: WHITE } as Fill : { type: 'solid', color });

function fillEntries(ui: ChartUi): Entries<ChartUi> {
  const fill = fillNow(ui), color = paperOf(fill) ?? { rgb: ui.isSketch ? 'A5D8FF' : 'D9E2F3' }, preset = fill?.type === 'pattern' ? fill.preset : undefined, put = (to: string | undefined) => (on: ChartUi) => { on.style({ fill: filled(plainColor(color), to) }); };
  const all = HATCHED.map(([to, label, icon]) => row<ChartUi>(label, fill?.type !== 'none' && fill?.type !== 'gradient' && preset === to, put(to), icon));
  if (ui.isSketch) return all;
  const shade = (label: string, angle: number | undefined): Item<ChartUi> => row(label, fill?.type === 'gradient' && (angle === undefined ? fill.path !== undefined : fill.path === undefined && Math.round(fill.angle ?? 0) === angle), (on) => {
    const from = plainColor(color), stops = [{ at: 0, color: { rgb: 'FFFFFF' } }, { at: 1, color: from }];
    on.style({ fill: angle === undefined ? { type: 'gradient', path: 'circle', focus: { left: 0.5, top: 0.5, right: 0.5, bottom: 0.5 }, stops } as Fill : { type: 'gradient', angle, stops } as Fill });
  });
  return [...all, { label: 'Pattern', menu: MORE_HATCHES.map(([to, label]) => row(label, preset === to, put(to))) }, { label: 'Gradient', menu: [shade('Down', 90), shade('Across', 0), shade('Corner to corner', 45), shade('From the middle', undefined)] }];
}

// ---- the text of a sketch ----

const TEXTS = [[12, 'Small'], [15, 'Medium'], [21, 'Large'], [27, 'Extra large']] as const;
const EFFECTS: readonly (readonly [string, ShapeLook])[] = [
  ['No effects', { shadow: null, glow: null, softEdge: 0 }], ['Shadow below', { shadow: { dx: 0, dy: 3, blur: 5, color: { rgb: '000000', changes: [['alpha', 0.4]] } } }], ['Shadow to the right', { shadow: { dx: 3, dy: 3, blur: 5, color: { rgb: '000000', changes: [['alpha', 0.4]] } } }],
  ['Shadow all around', { shadow: { dx: 0, dy: 0, blur: 9, color: { rgb: '000000', changes: [['alpha', 0.4]] } } }], ['Glow', { glow: { radius: 8, color: { rgb: '4472C4', changes: [['alpha', 0.4]] } } }], ['Soft edges', { softEdge: 5 }],
];

export const STYLE_CONTROLS: readonly Control<ChartUi>[] = [
  {
    id: 'stroke', label: 'Stroke', icon: icons.stroke, kind: 'panel', group: 'Style', words: 'line outline border color', look: (ui) => { const tint = ui.canStyle ? strokeNow(ui) : undefined; return { ...isStyling(ui), ...(tint && { tint }) }; },
    panel: (ui, close) => colorsOf(ui, close, { none: ui.isSketch ? undefined : 'No line', current: strokeNow(ui), pick: (color) => { ui.style({ line: { fill: color ? { type: 'solid', color } : { type: 'none' } } }); } } as Parameters<typeof colorsOf>[2]),
  },
  {
    id: 'fill', label: 'Fill', icon: fillIcon, kind: 'panel', group: 'Style', words: 'background color hachure pattern gradient', look: (ui) => { const color = ui.canStyle && hasBody(ui) ? paperOf(fillNow(ui)) : undefined, tint = colorOf(ui, color); return { off: !ui.canStyle || !hasBody(ui), ...(tint && { tint }) }; },
    panel(ui, close) {
      const fill = fillNow(ui), color = paperOf(fill), preset = fill?.type === 'pattern' ? fill.preset : undefined;
      return h('div', {}, colorsOf(ui, close, { none: 'No fill', current: color && ui.palette.css(color), isPaper: true, pick: (to) => { ui.style({ fill: to ? filled(to, preset) : { type: 'none' } }); } }), h('div', { class: 'to-line', role: 'separator' }), menuOf(ui.shell, fillEntries(ui)));
    },
  },
  {
    id: 'stroke-width', label: 'Stroke width', icon: 'M3 6h18M3 12h18M3 12.6h18M3 18h18M3 18.8h18M3 19.6h18', kind: 'menu', group: 'Style', words: 'line thickness weight', look: isStyling,
    entries(ui) {
      const width = now(ui)?.line?.width ?? (ui.picked.length ? undefined : ui.fresh.shape.line?.width), put = (to: number) => (on: ChartUi) => { on.style({ line: { width: to } }); };
      return ui.isSketch ? THREE.map(([to, label]) => row(label, same(width, to), put(to))) : WIDTHS.map((to) => row(`${to} pt`, same(width, to), put(to)));
    },
  },
  {
    id: 'stroke-style', label: 'Stroke style', icon: icons.dashes, kind: 'menu', group: 'Style', words: 'line dashed dotted', look: isStyling,
    entries(ui) { const dash = now(ui)?.line?.dash ?? 'solid', is = (one: string): boolean => one === dash || (one === 'dot' && dash === 'sysDot') || (one === 'dash' && dash === 'sysDash'); return DASHES.slice(0, ui.isSketch ? 3 : undefined).map(([to, label, icon]) => row(label, is(to), (on) => { on.style({ line: { dash: to as never } }); }, icon)); },
  },
  {
    id: 'edges', label: 'Edges', icon: icons.sharp, kind: 'menu', group: 'Style', words: 'corners round sharp', look: (ui) => ({ ...isStyling(ui), icon: roundingOf(ui) > 0 ? icons.round : icons.sharp }),
    entries(ui) {
      const { lines, isSketch } = ui, isLines = isSketch && lines.length > 0 && lines.length === ui.picked.length, rounding = roundingOf(ui), few = isSketch ? [9] : [4.5, 9, 18];
      // The lines of a sketch are round as a whole
      const put = (to: number) => (on: ChartUi) => { if (isSketch && lines.length) on.route(to ? 'curved' : 'straight'); if (!isLines) on.style({ rounding: to }); };
      return [row('Sharp', !rounding, put(0), icons.sharp), ...few.map((to, i) => row(few.length > 1 ? `Round, ${['small', 'medium', 'large'][i]}` : 'Round', few.length > 1 ? same(rounding, to) : rounding > 0, put(to), icons.round))];
    },
  },
  { id: 'arrowheads', label: 'Arrowheads', icon: icons.heads, kind: 'menu', group: 'Style', words: 'line ends', look: (ui) => ({ off: !hasLines(ui) }), entries: headEntries },
  {
    id: 'text-size', label: 'Text size', icon: textSize, kind: 'menu', group: 'Style', look: (ui) => ({ off: !ui.takesText && !hasBody(ui) || !ui.picked.length, gone: !ui.isSketch }),
    entries: (ui) => TEXTS.map(([to, label]) => row(label, ui.takesText && !ui.formatting.character.mixed.includes('size') && same(ui.formatting.character.props.size, to), (on) => { on.format({ size: to }); })),
  },
  {
    id: 'opacity', label: 'Opacity', icon: opacity, kind: 'menu', group: 'Style', words: 'transparency', look: (ui) => ({ off: !ui.picked.length }),
    entries: (ui) => [1, 0.75, 0.5, 0.25].map((to) => row(`${to * 100}%`, same(now(ui)?.opacity, to), (on) => { on.shapes((document, selection) => setOpacity(document, selection, to)); })),
  },
  { id: 'effects', label: 'Effects', icon: 'M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M13 12h5M13 15h4M13 18h1M13 9h4M13 6h1', kind: 'menu', group: 'Style', words: 'shadow glow soft edges', look: (ui) => ({ off: !ui.picked.length, gone: ui.isSketch }), entries: () => EFFECTS.map(([label, look]) => ({ label, run: (ui) => { ui.style(look); } })) },
  { id: 'clear-style', label: 'Clear style', icon: clear, group: 'Style', words: 'reset look', look: (ui) => ({ off: !ui.picked.length, gone: ui.isSketch }), run: (ui) => ui.shapes(clearLook) },
  { id: 'copy-style', label: 'Copy style to another shape', icon: painter, group: 'Style', words: 'format painter', look: (ui) => ({ off: !ui.picked.length, ...(ui.painter && { on: true }) }), run: async (ui) => { (await import('../painter.ts')).pickLook(ui); } },
];
