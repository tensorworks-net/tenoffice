// How parts of a chart look: lines, areas, markers and text, each with colors as RGB and as a number of the palette.
import { readFill } from '../art/fill.ts';
import { readProperties, type ArtProps } from '../art/index.ts';
import { records } from '../records.ts';
import type { ChartLook, ManualLayout, Marker, MarkerSymbol, PictureOptions, TextLook } from '../../chart/model.ts';
import type { Color } from '../../color.ts';
import type { Fill, Line } from '../../drawing/model.ts';
import type { CharacterProps } from '../../text/properties.ts';
import type { ArtHost } from '../art/index.ts';
import { C, inside, type Node } from './records.ts';

export type FontList = (index: number) => CharacterProps | undefined; // all that a font says, for text that may look otherwise

export interface LookNeeds {
  readonly font: FontList;
  readonly art: Pick<ArtHost, 'pictures' | 'scheme'>;
  readonly color: (index: number) => Color | undefined;        // of the palette
  // for a chart in another document: its text's color and background, which take the place of the window's
  readonly window?: (index: number) => Color | undefined;
}

export const DASHES = [undefined, 'dash', 'dot', 'dashDot', 'lgDashDotDot'] as const, NO_LINE = 5;
export const GRAYS = ['pct75', 'pct50', 'pct25'] as const;            // for the line styles 6 to 8
export const LINE_WIDTHS = [0.25, 1, 2, 3] as const;           // points, from -1
const WHITE: Color = { rgb: 'FFFFFF' };
const hex = (value: number): string =>
  [value, value >> 8, value >> 16].map((part) => (part & 255).toString(16).padStart(2, '0').toUpperCase()).join('');
export const hexColor = (value: number): Color => ({ rgb: hex(value) });

// Colors are given twice, as what they were and as a number, which for those of the window says more.
const WINDOW_TEXT = 77, WINDOW_NEUTRAL = 79;
export const colorOf = (rgb: number, index: number, needs?: Pick<LookNeeds, 'window'>): Color =>
  (index >= WINDOW_TEXT && index <= WINDOW_NEUTRAL ? needs?.window?.(index) : undefined) ?? hexColor(rgb);

// "Automatic" means other things than today: thin black lines around white. Series and points have colors of the palette.
export const THIN: Line = { fill: { type: 'solid', color: { rgb: '000000' } }, width: 0.25 };
export const PAPER: Fill = { type: 'solid', color: WHITE };

export function readLine(node: Node | undefined, automatic?: Line, needs?: Pick<LookNeeds, 'window'>): Line | undefined {
  if (!node) return undefined;
  const reader = node.data(), rgb = reader.u32(), style = reader.u16(), weight = reader.i16(), flags = reader.u16();
  const color = colorOf(rgb, reader.left >= 2 ? reader.u16() : 0, needs), usual = needs?.window?.(WINDOW_NEUTRAL);
  if (flags & 1) return automatic && usual ? { ...automatic, fill: { type: 'solid', color: usual } } : automatic;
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
  if (gel) {
    const { data, at, end } = gel.data();
    const props = Object.assign({}, ...records(data.subarray(at, end)).map((record) => readProperties(record))) as ArtProps;
    if (props.fFilled === false) return { type: 'none' };
    if (props.fillType) return readFill(props, art);
  }
  if (!area) return undefined;
  const reader = area.data(), colors = [reader.u32(), reader.u32()] as const, pattern = reader.u16(), flags = reader.u16();
  const [front, back] = colors.map((rgb) => colorOf(rgb, reader.left >= 2 ? reader.u16() : 0, needs)) as [Color, Color];
  if (flags & 1) return automatic;
  if (!pattern) return { type: 'none' };
  const preset = PATTERNS[pattern - 2];
  return preset ? { type: 'pattern', preset, foreground: front, background: back } : { type: 'solid', color: front };
}

// The line and area in a node, such as a Frame's.
export function readLook(node: Node | undefined, needs: LookNeeds, automatic: Pick<ChartLook, 'fill' | 'line'> = {}): ChartLook {
  if (!node) return {};
  const line = readLine(inside(node, C.LineFormat), automatic.line, needs), fill = readArea(node, needs, automatic.fill);
  return { ...(fill && { fill }), ...(line && { line }) };
}

export const invertsNegative = (node: Node | undefined): boolean => {
  const area = inside(node, C.AreaFormat);
  return area !== undefined && (area.data().skip(10).u16() & 2) !== 0;
};

export const SYMBOLS: readonly MarkerSymbol[] = [
  'none', 'square', 'diamond', 'triangle', 'x', 'star', 'dot', 'dash', 'circle', 'plus',
];

export function readMarker(node: Node | undefined, needs?: Pick<LookNeeds, 'window'>): Marker | undefined {
  const found = inside(node, C.MarkerFormat);
  if (!found) return undefined;
  const reader = found.data(), colors = [reader.u32(), reader.u32()] as const, symbol = SYMBOLS[reader.u16()] ?? 'auto';
  const flags = reader.u16();
  if (flags & 1) return undefined;
  if (symbol === 'none') return { symbol };
  const [front, back] = colors.map((rgb) => colorOf(rgb, reader.left >= 2 ? reader.u16() : 0, needs)) as [Color, Color];
  const size = reader.left >= 4 ? reader.u32() / 20 : 5;
  return {
    symbol, size: Math.max(2, Math.min(72, Math.round(size))),
    fill: flags & 0x10 ? { type: 'none' } : { type: 'solid', color: back },
    line: { fill: flags & 0x20 ? { type: 'none' } : { type: 'solid', color: front } },
  };
}

export const PICTURE_FORMATS = [undefined, 'stretch', 'stack', 'stackScale'] as const;

export function readPicture(node: Node | undefined): PictureOptions | undefined {
  const found = inside(node, C.PicF);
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
  const found = inside(node, C.FontX), font = found && needs.font(found.data().u16());
  if (!font && !color) return undefined;
  return { ...font, ...(color && { color }) };
}

// ---- places ----

export const PARTS = 4000;                 // of the chart's width and height
export const EDGE = 2;

export function readLayout(node: Node | undefined): ManualLayout | undefined {
  const found = inside(node, C.CrtLayout12);
  return found && layoutOf(found.data().skip(18));
}
export function readPlotLayout(node: Node | undefined): ManualLayout | undefined {
  const found = inside(node, C.CrtLayout12A);
  if (!found) return undefined;
  const reader = found.data(), flags = reader.skip(16).u16(), layout = layoutOf(reader.skip(8));
  return layout && { ...layout, ...(flags & 1 && { inner: true }) };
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
