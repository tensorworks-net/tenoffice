// Pieces of text on a chart (Text records): titles, and the labels of points. What a text belongs to is behind it.
import type { ChartData, ChartTitle, DataLabel, LabelLook, LabelPosition, Legend } from '../../chart/model.ts';
import type { RichText } from '../../text/text.ts';
import { readRuns, textWithFonts, UNICODE, type TextFormat } from '../biff/text.ts';
import { C, inside, type Node } from './records.ts';
import { colorOf, PAPER, PARTS, THIN, readFont, readLayout, readLook, readTurn, type LookNeeds } from './looks.ts';

export interface TextNeeds extends LookNeeds {
  readonly text: TextFormat;
  readonly data: (node: Node) => ChartData | undefined;        // what a BRAI refers to
  // How long the axes are in parts of the chart, which is what texts are moved by. `isTurned`: categories go up.
  readonly along?: { readonly width: number; readonly height: number; readonly isTurned: boolean };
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
  const color = colorOf(rgb, reader.left >= 2 ? reader.u16() : 0, needs), place = reader.left >= 2 ? reader.u16() : 0;
  const turn = reader.left >= 2 ? reader.u16() : 0;
  const font = readFont(node, needs, flags & AUTO_COLOR ? undefined : color), found = inside(node, C.SeriesText);
  const ai = inside(node, C.BRAI), runs = inside(node, C.AlRuns);
  const string = found ? needs.text.short(found.data().skip(2)) : '', source = ai && needs.data(ai), body = readTurn(turn);
  const layout = readLayout(node) ?? moved(node, needs);
  const list = runs ? readRuns(runs.data().skip(2), Math.floor((runs.data().left - 2) / 4)) : [];
  return {
    flags, position: place & 15,
    look: {
      ...readLook(inside(node, C.Frame), needs), ...(font && { font }), ...(body && { body }),
      ...(align && { paragraph: { align } }), ...(layout && { layout }),
    },
    ...(string && { text: textWithFonts(string, list, needs.font) }),
    ...(source?.formula && { source: string ? { ...source, values: [string] } : source }),
  };
}

// In parts of the chart from where it would be. The title is moved in these, the others in thousandths of the axes.
function moved(node: Node, { along }: TextNeeds): ChartTitle['layout'] {
  const link = inside(node, C.ObjectLink)?.data().u16(), pos = inside(node, C.Pos);
  if (!pos || link === undefined) return undefined;
  const reader = pos.data().skip(4), x = reader.i16(), y = reader.skip(2).i16();
  if (!x && !y) return undefined;
  if (link === TITLE) return { x: x / PARTS, y: y / PARTS };
  if (!along || (link !== POINTS && link !== VALUE_AXIS && link !== CATEGORY_AXIS)) return undefined;
  const { width, height, isTurned } = along, up = link === POINTS ? -1 : 1; // labels are moved down by what titles are moved up
  return isTurned ? { x: (up * y * width) / 1000, y: (-x * height) / 1000 }
    : { x: (x * width) / 1000, y: (-up * y * height) / 1000 };
}
export const TITLE = 1, VALUE_AXIS = 2, CATEGORY_AXIS = 3, POINTS = 4, SERIES_AXIS = 7, UNITS = 12; // what texts are of

export function readTitle(node: Node, needs: TextNeeds): ChartTitle | undefined {
  const { flags, text, source, look } = readParts(node, needs);
  if (flags & DELETED) return undefined;
  return { ...look, ...(source ? { source } : text && !(flags & AUTO_TEXT) ? { text } : {}) };
}

export function readLabel(node: Node, needs: TextNeeds, format?: (node: Node) => string | undefined): DataLabel {
  const { flags, position, text, source, look } = readParts(node, needs), place = POSITIONS[position];
  const own = inside(node, C.DataLabExtContents);
  if (flags & DELETED) return { hidden: true };
  const ai = inside(node, C.BRAI), code = ai && format?.(ai), shows = own ? readContents(own) : {
    showValue: (flags & SHOW_VALUE) !== 0, showCategory: (flags & (LABEL | LABEL_AND_PERCENT)) !== 0,
    showPercent: (flags & (PERCENT | LABEL_AND_PERCENT)) !== 0, showSize: (flags & SIZES) !== 0, showSeries: false,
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
export function readAttached(node: Node | undefined): LabelLook | undefined {
  const found = inside(node, C.AttachedLabel);
  if (!found) return undefined;
  const flags = found.data().u16();
  if (!(flags & 0x77)) return undefined;
  return {
    showValue: (flags & 1) !== 0, showPercent: (flags & 6) !== 0, showCategory: (flags & 0x14) !== 0,
    showSize: (flags & 0x20) !== 0, showSeries: (flags & 0x40) !== 0, showLegendKey: false,
  };
}

export const SIDES = ['bottom', 'topRight', 'top', 'right', 'left'] as const, FREE = 7; // where legends are

export function readLegend(node: Node, needs: TextNeeds): Legend {
  const size = node.data().skip(8), type = node.data().skip(16).u8(), position = SIDES[type], text = inside(node, C.Text);
  const own = text && readParts(text, needs).look;
  const pos = inside(node, C.Pos), place = pos?.data().skip(4), layout = readLayout(node);
  const [width, height] = [size.u32() / PARTS, size.u32() / PARTS];
  const corner = !layout && type === FREE && place
    ? {
      x: place.i16() / PARTS, y: place.skip(2).i16() / PARTS, xEdge: true, yEdge: true,
      ...(width > 0 && height > 0 && { width, height }),
    } : undefined, given = layout ?? corner;
  return {
    ...readLook(inside(node, C.Frame), needs, { fill: PAPER, line: THIN }), ...(own?.font && { font: own.font }),
    ...(position && { position }), ...(given && { layout: given }),
  };
}
