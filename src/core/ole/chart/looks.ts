// How parts of a chart look: lines, areas, markers and text, each with colors as RGB and as a number of the palette.
import { readFill } from '../art/fill.ts';
import { readProperties, type ArtProps } from '../art/index.ts';
import { records } from '../records.ts';
import type { ChartLook, ManualLayout, Marker, MarkerSymbol, PictureOptions, TextLook } from '../../chart/model.ts';
import type { Color } from '../../color.ts';
import type { Fill, Line } from '../../drawing/model.ts';
import type { CharacterProps } from '../../text/properties.ts';
import type { ArtHost } from '../art/index.ts';
import type { ReadContext } from '../../drawing/ooxml/context.ts';
import { MARKER, NEWER_SYMBOLS, newerLook, newerProperties, PROPERTIES } from './newer.ts';
import { C, inside, type Node } from './records.ts';

export type FontList = (index: number) => CharacterProps | undefined; // all that a font says, for text that may look otherwise

export interface LookNeeds {
  readonly font: FontList;
  readonly usualFont?: CharacterProps | undefined;             // where a text names none, if that is not the chart's
  readonly art: Pick<ArtHost, 'pictures' | 'scheme'>;
  readonly color: (index: number) => Color | undefined;        // of the palette
  // for a chart in another document: its text's color and background, which take the place of the window's
  readonly window?: (index: number) => Color | undefined;
  readonly newer?: ReadContext | undefined;                    // if what newer versions say beside the records counts
}

export const DASHES = [undefined, 'lgDash', 'sysDash', 'lgDashDot', 'lgDashDotDot'] as const, NO_LINE = 5;
export const GRAYS = ['pct75', 'pct50', 'pct25'] as const;            // for the line styles 6 to 8
export const LINE_WIDTHS = [0.25, 1, 2, 3] as const;           // points, from -1
const WHITE: Color = { rgb: 'FFFFFF' };
const hex = (value: number): string =>
  [value, value >> 8, value >> 16].map((part) => (part & 255).toString(16).padStart(2, '0').toUpperCase()).join('');
export const hexColor = (value: number): Color => ({ rgb: hex(value) });

// Colors are given twice, as what they were and as a number, which for those of the window says more. The two agree in all
// files of Excel's; other programs leave the first black and mean the second.
const WINDOW_TEXT = 77, WINDOW_NEUTRAL = 79, FIRST_COLOR = 8, LAST_COLOR = 63;
type ColorNeeds = Pick<LookNeeds, 'window' | 'color'>;
export function colorOf(rgb: number, index: number, needs?: ColorNeeds): Color {
  if (index >= WINDOW_TEXT && index <= WINDOW_NEUTRAL) return needs?.window?.(index) ?? hexColor(rgb);
  return (rgb === 0 && index >= FIRST_COLOR && index <= LAST_COLOR ? needs?.color(index) : undefined) ?? hexColor(rgb);
}

// "Automatic" means other things than today: thin black lines around white, and what is drawn from data has thicker ones, in
// colors of the palette. (Excel says so where it writes an old chart in a new file.)
export const THIN: Line = { fill: { type: 'solid', color: { rgb: '000000' } }, width: 0.25 };
export const DRAWN: Line = { ...THIN, width: 1 };
export const PAPER = { type: 'solid', color: { rgb: 'FFFFFF' } } as const satisfies Fill;
export const BOX: ChartLook = { fill: PAPER, line: THIN };

// An automatic line, in the color that the window has for these.
export function asInWindow(line: Line, needs?: ColorNeeds): Line {
  const color = needs?.window?.(WINDOW_NEUTRAL);
  return color ? { ...line, fill: { type: 'solid', color } } : line;
}

export function readLine(node: Node | undefined, automatic?: Line, needs?: ColorNeeds): Line | undefined {
  if (!node) return undefined;
  const reader = node.data(), rgb = reader.u32(), style = reader.u16(), weight = reader.i16(), flags = reader.u16();
  const color = colorOf(rgb, reader.u16(), needs);
  if (flags & 1) return automatic && asInWindow(automatic, needs);
  if (style === NO_LINE) return { fill: { type: 'none' } };
  const dash = DASHES[style], gray = GRAYS[style - 6], width = LINE_WIDTHS[weight + 1] ?? 1;
  return {
    fill: gray ? { type: 'pattern', preset: gray, foreground: color, background: WHITE } : { type: 'solid', color }, width,
    ...(dash && { dash }),
  };
}

// By number, from the second on.
export const PATTERNS = [
  'pct50', 'pct75', 'pct25', 'dkHorz', 'dkVert', 'dkDnDiag', 'dkUpDiag', 'smCheck', 'trellis', 'ltHorz', 'ltVert', 'ltDnDiag',
  'ltUpDiag', 'smGrid', 'diagCross', 'pct20', 'pct10', 'pct5',
];

export function readArea(node: Node, needs: LookNeeds, automatic?: Fill): Fill | undefined {
  const { art } = needs;
  const gel = inside(node, C.GelFrame), area = inside(node, C.AreaFormat);
  let exact: ArtProps | undefined;         // the color of the record is the nearest of the palette
  if (gel) {
    const { data, at, end } = gel.data();
    exact = Object.assign({}, ...records(data.subarray(at, end)).map((record) => readProperties(record))) as ArtProps;
    if (exact.fFilled === false) return { type: 'none' };
    if (exact.fillType) {
      const fill = readFill(exact, art);
      return fill.type === 'image' && fill.tile ? { ...fill, tile: { ...fill.tile, align: 'tl' } } : fill;
    }
  }
  if (!area) return undefined;
  const reader = area.data(), colors = [reader.u32(), reader.u32()] as const, pattern = reader.u16(), flags = reader.u16();
  const [front, back] = colors.map((rgb) => colorOf(rgb, reader.u16(), needs)) as [Color, Color];
  if (flags & 1) return automatic;
  if (!pattern) return { type: 'none' };
  if (pattern === 1 && exact?.fillColor !== undefined) return readFill(exact, art);
  const preset = PATTERNS[pattern - 2];
  return preset ? { type: 'pattern', preset, foreground: front, background: back } : { type: 'solid', color: front };
}

// The line and area in a node, such as a Frame's.
export function readLook(node: Node | undefined, needs: LookNeeds, automatic: Pick<ChartLook, 'fill' | 'line'> = {}): ChartLook {
  if (!node) return {};
  const line = readLine(inside(node, C.LineFormat), automatic.line, needs), fill = readArea(node, needs, automatic.fill);
  return newerLook(node, needs.newer, 0, fill) ?? { ...(fill && { fill }), ...(line && { line }) };
}

export const invertsNegative = (node: Node | undefined): boolean => {
  const area = inside(node, C.AreaFormat);
  return area !== undefined && (area.data().skip(10).u16() & 2) !== 0;
};

export const SYMBOLS: readonly MarkerSymbol[] = [
  'none', 'square', 'diamond', 'triangle', 'x', 'star', 'dot', 'dash', 'circle', 'plus',
];

export const MARKER_SIZE = 5;              // of an automatic one
export function readMarker(node: Node | undefined, needs?: ColorNeeds & Pick<LookNeeds, 'newer'>): Marker | undefined {
  const found = inside(node, C.MarkerFormat), look = newerLook(node, needs?.newer, MARKER);
  if (!found) return undefined;
  const reader = found.data(), colors = [reader.u32(), reader.u32()] as const, known = reader.u16();
  const flags = reader.u16(), newer = newerProperties(node, needs?.newer).get(PROPERTIES.symbol);
  const symbol = (newer !== undefined && NEWER_SYMBOLS[newer]) || (flags & 1 ? 'auto' : SYMBOLS[known] ?? 'auto');
  const [front, back] = colors.map((rgb) => colorOf(rgb, reader.u16(), needs)) as [Color, Color];
  const size = Math.max(2, Math.min(72, Math.round(reader.u32() / 20) || MARKER_SIZE));
  if (symbol === 'auto') {                 // the size that newer files say, or one beside no symbol, is nobody's
    const own: Omit<Marker, 'symbol'> = { ...look, ...(newer === undefined && known && size !== MARKER_SIZE && { size }) };
    return Object.keys(own).length ? { symbol, ...own } : undefined;
  }
  if (symbol === 'none') return { symbol };
  return {
    symbol, size, ...(look ?? {
      fill: flags & 0x10 ? { type: 'none' } : { type: 'solid', color: back },
      line: { fill: flags & 0x20 ? { type: 'none' } : { type: 'solid', color: front } },
    }),
  };
}

export const PICTURE_FORMATS = [undefined, 'stretch', 'stack', 'stackScale'] as const;

export function readPicture(node: Node | undefined): PictureOptions | undefined {
  const found = inside(inside(node, C.GelFrame), C.PicF);
  if (!found) return undefined;
  const reader = found.data(), format = PICTURE_FORMATS[reader.u16()], flags = reader.skip(2).u16(), unit = reader.f64();
  return {
    ...(format && { format }), ...(format === 'stackScale' && { unit }), ...(!(flags & 0x200) && { end: false }),
    ...(!(flags & 0x400) && { front: false }), ...(!(flags & 0x800) && { sides: false }),
  };
}

// ---- text ----

// Up to 90 degrees against the clock, then so many above 90 with it.
export function readTurn(turn: number): TextLook['body'] {
  if (turn === 255) return { direction: 'stacked' };
  return turn > 0 && turn <= 180 ? { rotation: turn <= 90 ? -turn : turn - 90 } : undefined;
}

export function readFont(node: Node | undefined, needs: LookNeeds, color?: Color): CharacterProps | undefined {
  const found = inside(node, C.FontX), font = found ? needs.font(found.data().u16()) : needs.usualFont;
  if (!font && !color) return undefined;
  return { ...font, ...(color && { color }) };
}

// ---- places ----

export const PARTS = 4000;                 // of the chart's width and height
export const EDGE = 2;

// Up to Excel 2003 every part said where it was, in parts of the chart, whether it had been put there or not. Newer versions
// leave the parts of such a chart there.
export type Place = ManualLayout & { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
const FULL = 1.02;                         // with what is lost by rounding
export function placeAt(reader: ReturnType<Node['data']>): Place | undefined {
  if (reader.left < 16) return undefined;
  const [x, y, width, height] = [reader.i32() / PARTS, reader.i32() / PARTS, reader.i32() / PARTS, reader.i32() / PARTS];
  const isWithin = width > 0 && height > 0 && x >= 0 && y >= 0 && x + width <= FULL && y + height <= FULL;
  return isWithin ? { x, y, width, height, xEdge: true, yEdge: true } : undefined;
}

// What newer programs say of the place, in which nothing means an automatic one; `side` is that of a legend.
export function readLayout(node: Node | undefined): { layout?: ManualLayout; side: number } | undefined {
  const reader = inside(node, C.CrtLayout12)?.data();
  if (!reader) return undefined;
  const flags = reader.skip(16).u16(), layout = layoutOf(reader);
  return { side: (flags >> 1) & 15, ...(layout && { layout }) };
}
export function readPlotLayout(node: Node | undefined): { layout?: ManualLayout } | undefined {
  const reader = inside(node, C.CrtLayout12A)?.data();
  if (!reader) return undefined;
  const flags = reader.skip(16).u16(), layout = layoutOf(reader.skip(8));
  return layout ? { layout: { ...layout, ...(flags & 1 && { inner: true }) } } : {};
}

function layoutOf(reader: ReturnType<Node['data']>): ManualLayout | undefined {
  const [xMode, yMode, widthMode, heightMode] = [reader.u16(), reader.u16(), reader.u16(), reader.u16()];
  const [x, y, width, height] = [reader.f64(), reader.f64(), reader.f64(), reader.f64()];
  if (!xMode && !yMode && !widthMode && !heightMode) return undefined;
  return {
    ...(xMode && { x, ...(xMode === EDGE && { xEdge: true }) }), ...(yMode && { y, ...(yMode === EDGE && { yEdge: true }) }),
    ...(widthMode && { width, ...(widthMode === EDGE && { rightEdge: true }) }),
    ...(heightMode && { height, ...(heightMode === EDGE && { bottomEdge: true }) }),
  };
}
