// Formats of cells made ready to draw: colors are paint, fonts have a size, nothing is left to inherit. Many cells share a
// format, so each is prepared once.
import { type ColorContext, resolveColor } from '../../core/color.ts';
import type { Fonts, TextOptions } from '../../core/fonts/fonts.ts';
import { type Font, type Paint, solid } from '../../core/paint/scene.ts';
import type { TextStyle } from '../../core/text/layout.ts';
import { settingOf } from '../../core/text/layout/setting.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { pixels } from '../../core/units.ts';
import type { Theme } from '../../core/drawing/theme.ts';
import { formatOf, formatOver, internFormat, mergeFormat, NORMAL, styleFormat } from '../format.ts';
import type { CellBorder, CellFont, CellFormat, Sheet, Workbook } from '../model.ts';
import { type FillPaint, fillPaintOf } from './fills.ts';
import { memoize } from './memo.ts';
import { type CellRules, cellRulesOf, type Room } from './cell-rules.ts';
import { inDots } from './print/in-dots.ts';
import { inPixels } from './in-pixels.ts';
import { type Digit, digitIn, type LineSize, normalFont, type Paper, printedRoom, SCREEN, fontOf } from './sizes.ts';
import type { TextLine } from './line.ts';

export interface Look {
  readonly format: CellFormat;
  readonly code: string;                   // the number format
  readonly text: TextStyle;
  readonly font: Font;
  readonly options: TextOptions;           // that its letters are measured and painted with
  readonly line: LineSize;
  readonly fill: FillPaint;
  readonly borders: { readonly [K in Side]?: BorderPaint } & { readonly diagonalUp?: BorderPaint; readonly diagonalDown?: BorderPaint } | undefined;
  readonly horizontal: 'general' | 'left' | 'center' | 'right' | 'fill' | 'justify' | 'centerContinuous' | 'distributed';
  readonly vertical: 'top' | 'center' | 'bottom' | 'justify' | 'distributed';
  readonly wrap: boolean;                  // lines are broken to the width, whatever asks for it
  readonly shrink: boolean;
  readonly rotation: number | 'stacked';
  readonly room: Room;                     // around the text
  readonly indent: number;                 // points
  readonly rtl: boolean | undefined;       // undefined: as the text is
  readonly lines: Map<string, Map<number | string | boolean, TextLine>>; // of values that were shown with it, for line.ts
}
export type Side = 'left' | 'right' | 'top' | 'bottom';
export interface BorderPaint {
  readonly style: CellBorder['style'] | 'hairline'; // the last without gaps
  readonly paint: Paint;
}

// Turned text makes a cell lean with it if there is a border on any side, and only then.
export const isSlanted = ({ rotation, borders }: Pick<Look, 'rotation' | 'borders'>): boolean =>
  typeof rotation === 'number' && rotation !== 0 && Math.abs(rotation) !== 90 && Boolean(borders?.left ?? borders?.right ?? borders?.top ?? borders?.bottom);

// What the cells of a workbook have in common.
export interface Looks {
  readonly colors: ColorContext;
  readonly fonts: Fonts;
  readonly digit: Digit;                   // of the default font
  readonly normal: LineSize;
  readonly rules: CellRules;
  readonly printing: boolean;
  line(font: Font, text?: string): LineSize;
  of(format: CellFormat): Look;            // a resolved one: see `resolved`
  resolved(format: CellFormat | undefined, under?: CellFormat): CellFormat; // `under` is what a table gives, which the cell's own format goes over
  style(font: CellFont | CharacterProps, base?: TextStyle): TextStyle;
}

export const looksOf = (workbook: Workbook, fonts: Fonts, paper: Paper = SCREEN): Looks =>
  makeLooks(fonts, workbook.styles, workbook.theme, workbook.palette ?? NO_PALETTE, cellRulesOf(workbook), paper, digitIn(workbook, fonts));

const NO_PALETTE: readonly string[] = [];
const NOTHING: CellFormat = internFormat({});

const makeLooks = memoize((
  fonts: Fonts, styles: Workbook['styles'], theme: Theme, palette: readonly string[], rules: CellRules, { rows, printer }: Paper, digit: Digit,
): Looks => {
  const colors: ColorContext = { theme: theme.colors, ...(palette.length && { palette }) };
  const font = normalFont({ styles, theme }), space = pixels(Math.round(fonts.width(' ', font) / pixels(1)));
  const letters = printer !== undefined ? inDots(fonts, printer) : rules.measuresAgain === 'elsewhere' ? inPixels(fonts) : fonts;
  const step = rules.indentStep(styles[NORMAL]?.format.font, space);
  const looks = new Map<CellFormat, Look>(), normal = styleFormat(styles);
  const paints = new Map<string, Paint>();
  const line = (font: Font, text?: string): LineSize => {
    const size = rules.line(fonts, font, text);
    return rows === 1 ? size : { ascent: size.ascent * rows, height: size.height * rows };
  };

  const paintOf = (color: CellFont['color']): Paint => {
    const rgba = resolveColor(color ?? { auto: true }, colors), key = rgba.join();
    let paint = paints.get(key);
    if (!paint) paints.set(key, (paint = solid(rgba)));
    return paint;
  };
  const style = (own: CellFont | CharacterProps, base?: TextStyle): TextStyle => {
    const props = 'link' in own && own.link ? { ...own, ...rules.link } : own as CharacterProps;
    const size = props.size ?? base?.size ?? font.size;
    const scheme = 'scheme' in own ? own.scheme : props.font?.role;
    const family = (scheme && theme[scheme].latin) || (props.font?.latin ?? props.font?.eastAsian ?? base?.font.latin ?? font.family);
    const underline = props.underline ?? base?.underline?.style, strike = props.strike ?? base?.strike, script = props.script;
    return {
      font: { ...(props.font ?? base?.font), latin: family }, size, fill: props.color || !base ? paintOf(props.color) : base.fill,
      ...((props.bold ?? base?.bold) && { bold: true }), ...((props.italic ?? base?.italic) && { italic: true }),
      ...(underline && underline !== 'none' && { underline: { style: underline, ...(props.underlineColor && { paint: paintOf(props.underlineColor) }) } }), ...(strike && strike !== 'none' && { strike }),
      ...(props.spacing && { spacing: props.spacing }), ...(props.emphasis && { emphasis: props.emphasis }), ...(props.caps && props.caps !== 'none' && { caps: props.caps }),
      ...rules.letters, ...(script === undefined ? base?.shift && { shift: base.shift } : script !== 'normal' && { shift: SHIFTS[script](size) }),
    };
  };
  const borderOf = (border: CellBorder | undefined): BorderPaint | undefined =>
    (border && border.style !== 'none' ? { style: border.solid && border.style === 'hair' ? 'hairline' : border.style, paint: paintOf(border.color) } : undefined);

  const make = (format: CellFormat): Look => {
    const { font: cellFont = {}, align = {}, borders = {} } = format, { horizontal = 'general', vertical = 'bottom', rotation = 0 } = align;
    const sides = Object.fromEntries((['left', 'right', 'top', 'bottom'] as const).map((side) => [side, borderOf(borders[side])]).filter(([, border]) => border));
    const diagonal = borderOf(borders.diagonal);
    const all = {
      ...sides, ...(diagonal && borders.diagonalUp && { diagonalUp: diagonal }), ...(diagonal && borders.diagonalDown && { diagonalDown: diagonal }),
    };
    const own = fontOf(cellFont, theme), text = style(cellFont);
    const breaks = align.wrap === true || horizontal === 'justify' || horizontal === 'distributed' || vertical === 'justify' || vertical === 'distributed';
    return {
      format, code: format.number ?? 'General', text, font: text.shift ? { ...own, size: own.size * text.shift.scale } : own, options: settingOf(text).options, line: line(own),
      fill: fillPaintOf(format.fill, colors, printer), borders: Object.keys(all).length ? all : undefined,
      horizontal, vertical, wrap: breaks, shrink: align.shrink === true && !breaks,
      rotation, room: rules.room(align.padding, digit, printer === undefined ? undefined : printedRoom(letters, own, printer)), indent: (align.indent ?? 0) * step,
      rtl: align.readingOrder === 'rtl' ? true : align.readingOrder === 'ltr' ? false : undefined,
      lines: new Map(),
    };
  };

  // What a format says of itself and through its style, but not through the usual style: that is what goes over a table's.
  const owns = memoize((format: CellFormat): CellFormat =>
    (format.style === undefined || format.style === NORMAL ? format : mergeFormat(formatOver(normal, styleFormat(styles, format.style)), format)));
  const resolved = memoize((format: CellFormat, under: CellFormat): CellFormat =>
    internFormat(mergeFormat(under === NOTHING ? normal : mergeFormat(normal, under), owns(format))));

  return {
    colors, fonts: letters, digit, normal: line(font), rules, printing: printer !== undefined, line, style,
    resolved: (format = NOTHING, under = NOTHING) => resolved(format, under),
    of(format) {
      let look = looks.get(format);
      if (!look) looks.set(format, (look = make(format)));
      return look;
    },
  };
});

// Raised and lowered letters.
const SHIFTS = {
  super: (size: number) => ({ raise: size * 0.33, scale: 0.66 }),
  sub: (size: number) => ({ raise: size * -0.14, scale: 0.66 }),
} as const;

export const cellFormat = (sheet: Pick<Sheet, 'grid'>, row: number, column: number): CellFormat | undefined => formatOf(sheet, row, column);
