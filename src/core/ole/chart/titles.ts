// Pieces of text on a chart (Text records): titles, and the labels of points. What a text belongs to is behind it.
import type { Chart, ChartData, ChartTitle, DataLabel, LabelLook, LabelPosition, Legend, TextLook } from '../../chart/model.ts';
import type { CharacterProps } from '../../text/properties.ts';
import type { RichText } from '../../text/text.ts';
import { readRuns, textWithFonts, UNICODE, type TextFormat } from '../biff/text.ts';
import { moveOf, type PlotSpace } from './moves.ts';
import { newerProperties, newerRich, newerText, PROPERTIES } from './newer.ts';
import { C, inside, POINTS, type Node } from './records.ts';
import { BOX, colorOf, PARTS, placeAt, readFont, readLayout, readLook, readTurn, type LookNeeds } from './looks.ts';

export interface TextNeeds extends LookNeeds {
  readonly text: TextFormat;
  readonly data: (node: Node) => ChartData | undefined;        // what a BRAI refers to
  readonly space?: PlotSpace;              // which texts are moved by
  readonly angle?: (series: number, point: number) => number | undefined; // of the middle of a slice
}

export const AUTO_COLOR = 1, SHOW_KEY = 2, SHOW_VALUE = 4, AUTO_TEXT = 0x10, DELETED = 0x40, LABEL_AND_PERCENT = 0x800;
export const PERCENT = 0x1000, SIZES = 0x2000, LABEL = 0x4000;
export const POSITIONS: readonly (LabelPosition | undefined)[] = [
  undefined, 'outsideEnd', 'insideEnd', 'center', 'insideBase', 'top', 'bottom', 'left', 'right', 'bestFit',
];

interface TextParts {
  readonly flags: number;
  readonly position: number;
  readonly text?: RichText;
  readonly source?: ChartData;
  readonly look: ChartTitle;
}

function readParts(node: Node, needs: TextNeeds): TextParts {
  const reader = node.data(), align = ([undefined, undefined, undefined, 'right', 'justify'] as const)[reader.u8()];
  const rgb = reader.skip(3).u32(), flags = reader.skip(16).u16();
  const color = colorOf(rgb, reader.u16(), needs), place = reader.u16();
  const turn = reader.u16();
  const font = readFont(node, needs, flags & AUTO_COLOR ? undefined : color), found = inside(node, C.SeriesText);
  const ai = inside(node, C.BRAI), runs = inside(node, C.AlRuns);
  const string = found ? needs.text.short(found.data().skip(2)) : '', source = ai && needs.data(ai), body = readTurn(turn);
  const { layout } = (needs.newer && readLayout(node)) ?? { layout: moved(node, needs) };
  const list = runs ? readRuns(runs.data().skip(2), Math.floor((runs.data().left - 2) / 4)) : [];
  const newer: (TextLook & { readonly text?: RichText }) | undefined = newerRich(node, needs.newer, string) ?? newerText(node, needs.newer);
  const { text: rich, ...given } = {
    text: undefined, ...(body && { body }), ...(newer ?? { ...(font && { font }), ...(align && { paragraph: { align } }) }),
  };
  return {
    flags, position: place & 15,
    look: {
      ...readLook(inside(node, C.Frame), needs, BOX), ...given, ...(layout && { layout }),
      ...(newerProperties(node, needs.newer).get(PROPERTIES.overlay) && { overlay: true }),
    },
    ...(string && { text: rich ?? textWithFonts(string, list, needs.font) }),
    ...(source?.formula && { source: string ? { ...source, values: [string] } : source }),
  };
}

// Where the text was, whose own size counts.
function cornerOf(node: Node): ChartTitle['layout'] {
  const { x, y } = placeAt(node.data().skip(8)) ?? {};
  return x === undefined ? undefined : { x, y: y!, xEdge: true, yEdge: true };
}

function moved(node: Node, { space, angle, newer }: TextNeeds): ChartTitle['layout'] {
  const link = inside(node, C.ObjectLink)?.data(), pos = inside(node, C.Pos)?.data().skip(4), what = link?.u16();
  if (!link || what === undefined) return undefined;
  const place = newer || what === POINTS ? undefined : cornerOf(node);
  return place ?? (pos && moveOf(what, [pos.i16(), pos.skip(2).i16()], space, angle?.(link.u16(), link.u16())));
}

export const fontOf = (node: Node, needs: TextNeeds): CharacterProps | undefined => readParts(node, needs).look.font;

// Of a trend line: with its equation, if no other text was typed. `moved` ones have the place they were given. None if it
// was deleted, whatever the line says of an equation.
export function readTrendLabel(node: Node, needs: TextNeeds, format?: (node: Node) => string | undefined): ChartTitle | undefined {
  const { flags, text, look: { layout, ...look } } = readParts(node, needs), pos = inside(node, C.Pos)?.data().skip(4);
  if (flags & DELETED) return undefined;
  const isMoved = pos !== undefined && (pos.i16() !== 0 || pos.skip(2).i16() !== 0), ai = inside(node, C.BRAI), code = ai && format?.(ai);
  const place = needs.newer ? layout : isMoved ? cornerOf(node) : undefined;
  return { ...look, ...(place && { layout: place }), ...(code && { format: code }), ...(text && !(flags & AUTO_TEXT) && { text }) };
}

export function readTitle(node: Node, needs: TextNeeds): ChartTitle | undefined {
  const { flags, text, source, look } = readParts(node, needs);
  if (flags & DELETED) return undefined;
  return { ...look, ...(source ? { source } : text && !(flags & AUTO_TEXT) ? { text } : {}) };
}

// The name that labels of an area show is that of the series, where nothing newer says what they show.
export function readLabel(node: Node, needs: TextNeeds, format?: (node: Node) => string | undefined, isArea = false): DataLabel {
  const { flags, position, text, source, look: { overlay: _, ...look } } = readParts(node, needs), place = POSITIONS[position];
  const own = inside(node, C.DataLabExtContents);
  if (flags & DELETED) return { hidden: true };
  const ai = inside(node, C.BRAI), code = ai && format?.(ai), shows = own ? readContents(own) : {
    showValue: (flags & SHOW_VALUE) !== 0, showCategory: !isArea && (flags & (LABEL | LABEL_AND_PERCENT)) !== 0,
    showPercent: (flags & (PERCENT | LABEL_AND_PERCENT)) !== 0, showSize: (flags & SIZES) !== 0, showSeries: isArea && (flags & LABEL) !== 0,
  };
  return {
    ...look, ...shows, showLegendKey: (flags & SHOW_KEY) !== 0, ...(place && { position: place }), ...(code && { format: code }),
    ...(source ? { source } : text && !(flags & AUTO_TEXT) ? { text } : {}),
  };
}

function readContents(node: Node): LabelLook {
  const reader = node.data().skip(12), flags = reader.u16(), separator = reader.left > 2 ? UNICODE.long(reader) : '';
  return {
    showSeries: (flags & 1) !== 0, showCategory: (flags & 2) !== 0, showValue: (flags & 4) !== 0, showPercent: (flags & 8) !== 0,
    showSize: (flags & 16) !== 0, ...(separator && { separator }),
  };
}

// What a series' or point's look says about its labels, where nothing more is said of them.
export function readAttached(node: Node | undefined, isArea = false): LabelLook | undefined {
  const found = inside(node, C.AttachedLabel);
  if (!found) return undefined;
  const flags = found.data().u16();
  if (!(flags & 0x77)) return undefined;
  return {
    showValue: (flags & 1) !== 0, showPercent: (flags & 6) !== 0, showCategory: !isArea && (flags & 0x14) !== 0,
    showSize: (flags & 0x20) !== 0, showSeries: (flags & (isArea ? 0x50 : 0x40)) !== 0, showLegendKey: false,
  };
}

export const SIDES = ['bottom', 'topRight', 'top', 'right', 'left'] as const, FREE = 7; // where legends are

const OWN_SIZE = 1, UPRIGHT = 0x10; // of Pos: it has a size of its own; of Legend: one entry below the other

function placeOfLegend(node: Node, type: number, isNewer: boolean): ChartTitle['layout'] {
  const pos = inside(node, C.Pos)?.data(), size = node.data().skip(8), mode = pos?.skip(2).u16();
  const stored = (isNewer ? undefined : placeAt(node.data()))
    ?? (type === FREE && pos ? { x: pos.i16() / PARTS, y: pos.skip(2).i16() / PARTS, width: size.u32() / PARTS, height: size.u32() / PARTS, xEdge: true, yEdge: true } : undefined);
  if (!stored) return undefined;
  // One that was as large as its entries is so again: that is nearly the old box, which today's may be too large for. A row
  // of them at a free place has to say how wide it is, though.
  const isAutomatic = mode !== undefined && mode !== OWN_SIZE && (type !== FREE || (node.data().skip(18).u16() & UPRIGHT) !== 0);
  return isAutomatic || !stored.width || !stored.height ? { x: stored.x, y: stored.y, xEdge: true, yEdge: true } : stored;
}

// In a low box the old programs moved rows together, until they were a little closer than the size of their letters. Today's
// lines are LINE times that, and entries without room are left out: the box is made higher for as many rows as it had.
const CLOSEST = 0.95, LINE = 1.2207, USUAL_SIZE = 10;
export function withRoomForLegend(chart: Chart, height: number): Chart {
  const { legend, series, plots, font } = chart, layout = legend?.layout;
  if (!legend || !layout?.height || !(height > 0)) return chart;
  const letters = (legend.font?.size ?? font?.size ?? USUAL_SIZE) / height, lines = series.reduce((sum, { trendlines = [] }) => sum + 1 + trendlines.length, 0);
  const points = plots.some(({ varyColors }) => varyColors) ? Math.max(0, ...series.map(({ values }) => values?.values.length ?? 0)) : 0;
  const needed = Math.min(Math.max(lines, points), Math.floor(layout.height / letters / CLOSEST)) * letters * LINE;
  if (needed <= layout.height) return chart;
  const y = layout.y === undefined ? {} : { y: Math.max(0, Math.min(layout.y, 1 - needed)) };
  return { ...chart, legend: { ...legend, layout: { ...layout, ...y, height: needed } } };
}

export function readLegend(node: Node, needs: TextNeeds): Legend {
  const type = node.data().skip(16).u8(), text = inside(node, C.Text);
  const newer = needs.newer && readLayout(node), position = SIDES[newer?.side ?? type];
  const own = newerText(node, needs.newer) ?? (text && readParts(text, needs).look);
  const given = newer ? newer.layout : placeOfLegend(node, type, needs.newer !== undefined);
  const frame = inside(node, C.Frame);     // also if it says nothing of its frame, it has one
  return {
    ...(frame ? readLook(frame, needs, BOX) : BOX), ...(own?.font && { font: own.font }),
    ...(position && { position }), ...(given && { layout: given }),
    ...(newerProperties(node, needs.newer).get(PROPERTIES.overlay) && { overlay: true }),
  };
}
