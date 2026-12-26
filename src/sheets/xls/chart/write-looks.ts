// Lines, areas, markers, text and places of a chart as records: the opposite of looks.ts.
import { AUTOMATIC_SYMBOLS } from '../../../core/chart/paint/series-look.ts';
import type { ChartLook, ManualLayout, Marker, PictureOptions } from '../../../core/chart/model.ts';
import { resolveColor, type Color } from '../../../core/color.ts';
import type { Fill, Line, ShapeLook } from '../../../core/drawing/model.ts';
import { entryOf } from '../../../core/entries.ts';
import { fillOf, writeProperties, type ArtPictureStore } from '../../../core/ole/art/index.ts';
import { concat } from '../../../core/ole/records.ts';
import { Writer } from '../../../core/ole/biff/bytes.ts';
import { RECORD, Records, RecordWriter } from '../../../core/ole/biff/records.ts';
import type { Palette } from '../write/palette.ts';
import { future } from '../write/styles.ts';
import { placeOfLine } from '../../../core/ole/chart/automatic.ts';
import { EDGE, GRAYS, NO_LINE, PATTERNS, PICTURE_FORMATS, SYMBOLS } from '../../../core/ole/chart/looks.ts';
import { PROPERTIES } from '../../../core/ole/chart/newer.ts';
import { C } from '../../../core/ole/chart/records.ts';
import { writeOwnLook, type NewerTarget } from './write-newer.ts';

export interface LookTarget extends Pick<NewerTarget, 'records' | 'media'> {
  readonly palette: Palette;
  readonly pictures: ArtPictureStore;
}

const TEXT = 0x4d, BACKGROUND = 0x4e;      // the numbers of the window's colors
const BLACK: Color = { rgb: '000000' }, WHITE: Color = { rgb: 'FFFFFF' };
const TERTIARY = 0xf122;                   // a second table of properties

// A record with others in it, which are told where it begins.
export function writeNode(
  records: RecordWriter, type: number, write: ((out: Writer) => void) | undefined, inside: (start: number) => void,
): void {
  const start = records.out.length;
  records.record(type, write);
  records.record(C.Begin);
  inside(start);
  records.record(C.End);
}

// Records where programs of their time did not expect them: they stand in those of a later version, which are passed over.
const WRAPPED: ReadonlySet<number> = new Set([
  RECORD.Font, RECORD.Continue, C.LineFormat, C.AreaFormat, C.SeriesText, C.DefaultText, C.Text, C.FontX, C.ObjectLink, C.Frame, C.Begin,
  C.End, C.PicF, C.Pos, C.AlRuns, C.BRAI, C.Fbi, C.GelFrame,
]);
const LEAST_WRAPPED = 12;                  // bytes that one has at least
export function writeWrapped(records: RecordWriter, write: (inner: RecordWriter) => void): void {
  const inner = new RecordWriter();
  write(inner);
  for (const all = new Records(inner.out.done); all.move();) {
    const whole = all.data.subarray(all.at - 4, all.end);
    if (!WRAPPED.has(all.number)) records.out.bytes(whole);
    else {
      records.record(C.FrtWrapper,
        (out) => out.u16(C.FrtWrapper).u16(0).bytes(whole).zeros(Math.max(0, LEAST_WRAPPED - 4 - whole.length)));
    }
  }
}

// The opposite of `newerProperties`: what the records have no place for, all of a kind of thing. Excel writes four bytes more.
export const PROPERTY_OF = { valueAxis: 0x01, chartSheet: 0x02, categoryAxis: 0x04, legend: 0x0f, text: 0x19, view: 0x37 } as const;
const SWITCH = 2, DOUBLE = 3, WHOLE_NUMBER = 4;
const WHOLE_NUMBERS: ReadonlySet<string> = new Set(['style', 'perspective'] satisfies (keyof typeof PROPERTIES)[]);
export function writeNewer(
  records: RecordWriter, of: number, values: Partial<Record<keyof typeof PROPERTIES, boolean | number | undefined>>, always = false,
): void {
  const chain = new Writer().u16(0).u16(of), known = Object.entries(values).filter(([, value]) => value !== undefined && value !== false);
  for (const [name, value] of known) {
    const isWhole = WHOLE_NUMBERS.has(name);
    chain.u8(isWhole ? WHOLE_NUMBER : typeof value === 'number' ? DOUBLE : SWITCH).u8(0).u16(PROPERTIES[name as keyof typeof PROPERTIES]);
    if (isWhole) chain.u32(Number(value));
    else if (typeof value === 'number') chain.u32(0).f64(value);
    else chain.u16(1);
  }
  if (known.length || always) future(records, C.CrtMlFrt, (out) => out.u32(chain.length).bytes(chain.copy()).u32(0));
}

export const rgbNumber = (color: Color, { palette }: Pick<LookTarget, 'palette'>): number => {
  const [red, green, blue] = resolveColor(color, palette.context);
  return red | (green << 8) | (blue << 16);
};

export const colorOf = (fill: Fill | undefined): Color | undefined =>
  (fill?.type === 'solid' ? fill.color : fill?.type === 'gradient' ? fill.stops[0]?.color : fill?.type === 'pattern'
    ? fill.foreground : undefined);

// Those that there are not become what is nearest.
const NUMBERS: Readonly<Record<string, number>> = {
  dash: 1, lgDash: 1, sysDash: 2, dot: 2, sysDot: 2, dashDot: 3, lgDashDot: 3, sysDashDot: 3, lgDashDotDot: 4, sysDashDotDot: 4,
};
// `flags` has a bit for the line of an axis.
export function writeLine(target: LookTarget, line: Line | undefined, flags = 0): void {
  const { records, palette } = target, color = line?.fill?.type === 'none' ? undefined : colorOf(line?.fill) ?? BLACK;
  const width = line?.width ?? 0.75;
  records.record(C.LineFormat, (out) => {
    if (!color) return out.u32(0).u16(NO_LINE).u16(0xffff).u16(8 | flags).u16(TEXT);
    const gray = line?.fill?.type === 'pattern' ? GRAYS.indexOf(line.fill.preset as (typeof GRAYS)[number]) + 6 : 0;
    const dash = gray > 5 ? gray : (typeof line?.dash === 'string' && entryOf(NUMBERS, line.dash)) || 0;
    const number = palette.number(color, TEXT);
    return out.u32(rgbNumber(color, target)).u16(dash).u16((width <= 0.5 ? -1 : width <= 1.5 ? 0 : width <= 2.5 ? 1 : 2) & 0xffff)
      .u16(flags | (number === TEXT ? 8 : 0)).u16(number);
  });
}

// The records AreaFormat and, for what that cannot say, GelFrame, which has places of its own: gives what writes it.
export function writeArea(
  target: LookTarget, fill: Fill | undefined,
  {
    inverts = false, automatic = false, picture,
  }: { readonly inverts?: boolean; readonly automatic?: boolean; readonly picture?: PictureOptions } = {},
): () => void {
  const { records, palette, pictures } = target;
  const pattern = fill?.type === 'pattern' ? Math.max(0, PATTERNS.indexOf(fill.preset)) + 2 : fill?.type === 'none' || !fill ? 0
    : 1;
  const [front, back] = fill?.type === 'pattern' ? [fill.foreground, fill.background] : [colorOf(fill) ?? WHITE, WHITE];
  const flags = inverts ? 2 : 0;
  records.record(C.AreaFormat, (out) => {
    if (automatic) return out.u32(0xffffff).u32(0).u16(1).u16(1 | flags).u16(BACKGROUND).u16(TEXT);
    return out.u32(rgbNumber(front, target)).u32(rgbNumber(back, target)).u16(pattern).u16(flags).u16(palette.number(front,
      BACKGROUND)).u16(palette.number(back, TEXT));
  });
  if (automatic || !fill || fill.type === 'none' || fill.type === 'group'
    || (fill.type === 'solid' && resolveColor(fill.color, palette.context)[3] === 1)) return () => {};
  return () => {
    records.pieces(C.GelFrame,
      concat([writeProperties(fillOf(fill, { pictures, colors: palette.context })), writeProperties({}, TERTIARY)]));
    if (fill.type !== 'image') return;
    const { format = 'stretch', unit = 1, end = true, front = true, sides = true } = picture ?? {};
    records.record(C.Begin);
    records.record(C.PicF,
      (out) => out.u16(PICTURE_FORMATS.indexOf(format)).u16(0).u16((end ? 0x200 : 0) | (front ? 0x400 : 0) | (sides ? 0x800 : 0))
        .f64(unit));
    records.record(C.End);
  };
}

// `own` is what of the look is not automatic.
export function writeFrame(target: LookTarget, look: ChartLook, own: ChartLook | undefined, automaticPlace = true): void {
  writeNode(target.records, C.Frame, (out) => out.u16(look.effects ? 4 : 0).u16(automaticPlace ? 3 : 0), (start) => {
    writeLine(target, look.line ?? NONE);
    writeArea(target, look.fill)();
    writeOwnLook(target, start, own);
  });
}
const NONE: Line = { fill: { type: 'none' } };

// `series` is what the marker goes by if it is an automatic one, and `at` what Excel would go by.
export function writeMarker(
  target: LookTarget, { symbol = 'auto', size = 5, fill, line }: Marker, usual: Color, series: number, at: number,
): void {
  const { records, palette } = target, inner = colorOf(fill) ?? usual, border = colorOf(line?.fill) ?? usual;
  const automatic = { indexed: placeOfLine(at) };
  const isAutomatic = (color: Color): boolean => rgbNumber(color, target) === rgbNumber(automatic, target);
  const isAuto = symbol === 'auto' && series === at && fill?.type !== 'none' && isAutomatic(inner) && isAutomatic(border);
  const number = symbol === 'picture' || isAuto ? 1
    : SYMBOLS.indexOf(symbol === 'auto' ? AUTOMATIC_SYMBOLS[series % AUTOMATIC_SYMBOLS.length]! : symbol);
  records.record(C.MarkerFormat, (out) => {
    out.u32(rgbNumber(border, target)).u32(rgbNumber(inner, target)).u16(number).u16((isAuto ? 1 : 0)
      | (fill?.type === 'none' ? 0x10 : 0) | (line?.fill?.type === 'none' ? 0x20 : 0));
    out.u16(palette.number(border, TEXT)).u16(palette.number(inner, TEXT)).u32(Math.max(40,
      Math.min(1440, Math.round(size * 20))));
  });
}

// What a look is with the style of the theme it may refer to.
export function spelled({ fill, line, style }: ShapeLook): ChartLook {
  const solid = (color: Color | undefined): Fill | undefined => color && { type: 'solid', color };
  const inner = fill ?? solid(style?.fill?.color), stroke = line?.fill ?? solid(style?.line?.color);
  return { ...(inner && { fill: inner }), ...((line || stroke) && { line: { ...line, ...(stroke && { fill: stroke }) } }) };
}
export const over = (automatic: ChartLook, own: ChartLook | undefined): ChartLook => ({
  ...automatic, ...own, ...(own?.line && { line: { ...automatic.line, ...own.line } }),
});

// ---- text and places ----

// Up to 90 degrees against the clock, then so many above 90 with it.
export function turnOf(
  { rotation, direction }: { readonly rotation?: number; readonly direction?: string } = {},
): number | undefined {
  if (direction === 'stacked' || direction === 'stackedRtl') return 255;
  if (direction === 'rotated90') return 180;
  if (direction === 'rotated270') return 90;
  return rotation === undefined || Math.abs(rotation) > 90 ? undefined : Math.round(rotation <= 0 ? -rotation : 90 + rotation);
}

const mode = (value: number | undefined, isEdge: boolean | undefined): number => (value === undefined ? 0 : isEdge ? EDGE : 1);

export function writeLayout(out: Writer, { x, y, width, height, xEdge, yEdge, rightEdge, bottomEdge }: ManualLayout): void {
  out.u16(mode(x, xEdge)).u16(mode(y, yEdge)).u16(mode(width, rightEdge)).u16(mode(height, bottomEdge)).f64(x ?? 0).f64(y ?? 0)
    .f64(width ?? 0).f64(height ?? 0).u16(0);
}
