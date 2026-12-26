// What CSS says of a cell, as a cell's format. Office has properties of its own for what CSS cannot say (`mso-…`).
import type { Color } from '../../core/color.ts';
import { entryOf } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import { cssColor, cssFonts, cssLength, isTransparent, unquote } from '../../core/html/values.ts';
import { Styles, type Look, type Style, type Styled } from '../../core/html/style.ts';
import { internFormat } from '../format.ts';
import { namedCode } from '../number/index.ts';
import { isRichText } from '../../core/text/text.ts';
import type { CellAlign, CellBorder, CellBorders, CellFill, CellFont, CellFormat, CellValue } from '../model.ts';

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

// ---- numbers ----

// `"0\.00"`, `"\0022$\0022\#\,\#\#0"`, `Percent`: every sign stands behind a \, or as four digits.
export function numberCode(text: string | undefined): string | undefined {
  if (!text) return undefined;
  const code = namedCode(
    unquote(text.trim().replace(/\\([0-9a-f]{4})/gi, (_, digits: string) => String.fromCharCode(Number.parseInt(digits, 16)))),
  );
  return /^(?:general)?$/i.test(code.trim()) ? undefined : code;
}

// ---- fonts ----

// A table of a million cells has a dozen looks: what is worked out for one is kept.
const fonts = new WeakMap<Look, { readonly font: CellFont | undefined }>();
export function fontOf(styled: Styled): CellFont | undefined {
  let known = fonts.get(styled.look);
  if (!known) fonts.set(styled.look, (known = { font: readFont(styled) }));
  return known.font;
}

function readFont(styled: Styled): CellFont | undefined {
  const { style } = styled, font: Mutable<CellFont> = {}, lines = decorations(styled);
  const latin = style['font-family'] ? cssFonts(style['font-family'])[0] : undefined,
    color = cssColor(style.color),
    weight = style['font-weight'] ?? '',
    script = styled.own['vertical-align'];
  if (latin) font.font = { latin };
  if (style['font-size']) font.size = styled.size;
  if (/^bold|^[6-9]\d\d$/.test(weight)) font.bold = true;
  if (/^(?:italic|oblique)/.test(style['font-style'] ?? '')) font.italic = true;
  if (lines.has('underline')) font.underline = /double/.test(lines.get('underline')!) ? 'double' : 'single';
  if (lines.has('line-through')) font.strike = 'single';
  if (color && !('auto' in color)) font.color = color;
  if (script === 'super' || script === 'sub') font.script = script;
  return Object.keys(font).length ? font : undefined;
}

// Lines under and through text, with their styles. They are not inherited, but drawn along all that is inside.
function decorations(styled: Styled | undefined): Map<string, string> {
  const found = new Map<string, string>();
  for (let at = styled; at; at = at.parent)
    for (const line of (at.own['text-decoration-line'] ?? '').split(' '))
      if (line && !found.has(line)) found.set(line, at.own['text-underline-style'] ?? at.own['text-decoration-style'] ?? '');
  return found;
}

// ---- cells ----

const HORIZONTAL: Readonly<Record<string, CellAlign['horizontal']>> = {
  'left': 'left',
  'start': 'left',
  'right': 'right',
  'end': 'right',
  'center': 'center',
  'middle': 'center',
  'justify': 'justify',
  'char': 'right',
  'center-across': 'centerContinuous',
  'fill': 'fill',
  'distributed': 'distributed',
};
const VERTICAL: Readonly<Record<string, CellAlign['vertical']>> = {
  top: 'top', middle: 'center', center: 'center', bottom: 'bottom', justify: 'justify', distributed: 'distributed',
};
const PATTERNS: Readonly<Record<string, string>> = {
  'gray-50': 'mediumGray',
  'gray-75': 'darkGray',
  'gray-25': 'lightGray',
  'gray-125': 'gray125',
  'gray-0625': 'gray0625',
  'horz-stripe': 'darkHorizontal',
  'vert-stripe': 'darkVertical',
  'reverse-diag-stripe': 'darkDown',
  'diag-stripe': 'darkUp',
  'diag-cross': 'darkGrid',
  'thick-diag-cross': 'darkTrellis',
  'thin-horz-stripe': 'lightHorizontal',
  'thin-vert-stripe': 'lightVertical',
  'thin-reverse-diag-stripe': 'lightDown',
  'thin-diag-stripe': 'lightUp',
  'thin-horz-cross': 'lightGrid',
  'thin-diag-cross': 'lightTrellis',
};

const formats = [new WeakMap<Look, CellFormat>(), new WeakMap<Look, CellFormat>()] as const; // without breaks and with them
export function formatOfCell(styled: Styled, hasBreaks: boolean): CellFormat {
  const known = formats[hasBreaks ? 1 : 0];
  let format = known.get(styled.look);
  if (!format) known.set(styled.look, (format = internFormat(readFormat(styled, hasBreaks))));
  return format;
}

function readFormat(styled: Styled, hasBreaks: boolean): CellFormat {
  const { own, style } = styled,
    number = numberCode(own['mso-number-format'] ?? style['mso-number-format']),
    font = fontOf(styled),
    fill = fillOf(styled),
    borders = bordersOf(own),
    align = alignOf(style, own, hasBreaks, /^t[dh]$/.test(styled.element.name));
  const protection = own['mso-protection'] ?? '';
  return {
    ...(number !== undefined && { number }),
    ...(font && { font }),
    ...(fill && { fill }),
    ...(borders && { borders }),
    ...(align && { align }),
    ...(/unlocked/.test(protection) && { locked: false }),
    ...(/hidden/.test(protection) && { formulaHidden: true }),
  };
}

// A page says of every cell what is usual in the workbook that it becomes: its font, and the side on which such a value
// stands anyway. The cell then has no font and no side of its own.
export const USUAL_FONT: CellFont = { font: { latin: 'Calibri' }, size: 11, color: { rgb: '000000' } };
const PLAIN: CellFont = { ...USUAL_FONT, bold: false, italic: false };
const sideOf = (value: CellValue | undefined): 'left' | 'center' | 'right' | 'none' =>
  value === undefined ? 'none' : typeof value === 'number' ? 'right' : typeof value === 'string' || isRichText(value) ? 'left' : 'center';
const plainer = Object.fromEntries(['left', 'center', 'right', 'none'].map((side) => [side, new WeakMap<CellFormat, CellFormat>()]));
export function withoutUsual(format: CellFormat, value?: CellValue): CellFormat {
  const { font, align, ...rest } = format, side = sideOf(value), made = plainer[side]!;
  if (!font && !align) return internFormat(format);
  let result = made.get(format);
  if (!result) {
    const { horizontal, ...others } = align ?? {}, isUsual = horizontal === side && !align?.indent && !align?.readingOrder;
    const parts = {
      font: Object.entries(font ?? {}).filter(([key, said]) => !equal(said, PLAIN[key as keyof CellFont]) && !(key === 'color' && 'auto' in (said as Color))),
      align: Object.entries(isUsual ? others : align ?? {}),
    };
    result = internFormat({
      ...rest,
      ...(parts.font.length && { font: Object.fromEntries(parts.font) }), ...(parts.align.length && { align: Object.fromEntries(parts.align) }),
    });
    made.set(format, result);
  }
  return result;
}

// The background of the rows, sections and table that the cell is in is behind it.
function fillOf(styled: Styled): CellFill | undefined {
  for (let at: Styled | undefined = styled; at && at.element.name !== 'body'; at = at.parent) {
    const background = cssColor(at.own['background-color']);
    const words = (at.own['mso-pattern'] ?? '').split(/\s+/), name = words.find((word) => entryOf(PATTERNS, word));
    if (name) {
      const color = cssColor(words.find((word) => word !== name && cssColor(word)));
      return { type: 'pattern', pattern: entryOf(PATTERNS, name)!, ...(color && { color }), ...(background && { background }) };
    }
    if (background && !('auto' in background)) return { type: 'pattern', pattern: 'solid', color: background };
    if (at.own['background-color'] && !isTransparent(at.own['background-color'])) return undefined;
  }
  return undefined;
}

const LINES: Readonly<Record<string, readonly [CellBorder['style'], CellBorder['style'], CellBorder['style']]>> = {
  // thin, medium, thick
  'solid': ['thin', 'medium', 'thick'],
  'inset': ['thin', 'medium', 'thick'],
  'outset': ['thin', 'medium', 'thick'],
  'groove': ['thin', 'medium', 'thick'],
  'ridge': ['thin', 'medium', 'thick'],
  'double': ['double', 'double', 'double'],
  'dotted': ['dotted', 'mediumDashed', 'mediumDashed'],
  'dashed': ['dashed', 'mediumDashed', 'mediumDashed'],
  'hairline': ['hair', 'hair', 'hair'],
  'dot-dash': ['dashDot', 'mediumDashDot', 'mediumDashDot'],
  'dot-dot-dash': ['dashDotDot', 'mediumDashDotDot', 'mediumDashDotDot'],
  'dot-dash-slanted': ['slantDashDot', 'slantDashDot', 'slantDashDot'],
};
const NAMED_WIDTHS: Readonly<Record<string, number>> = { thin: 0, medium: 2, thick: 2 };

// Office has half a point for thin, one for medium and one and a half for thick lines; everyone else counts pixels.
const weightOf = (width: string): number =>
  entryOf(NAMED_WIDTHS, width) ??
  (/pt$/.test(width)
    ? Number.parseFloat(width) < 1
      ? 0
      : Number.parseFloat(width) < 1.5
        ? 1
        : 2
    : Math.min(2, Math.max(0, Math.round((cssLength(width) ?? 0.75) / 0.75) - 1)));

function borderOf(width = 'medium', style = 'none', color?: string): CellBorder | undefined {
  const kinds = entryOf(LINES, style.toLowerCase());
  if (!kinds || Number.parseFloat(width) === 0) return undefined;
  return { style: kinds[weightOf(width)]!, color: cssColor(color) ?? { auto: true } };
}

function bordersOf(own: Style): CellBorders | undefined {
  const borders: Mutable<CellBorders> = {};
  for (const side of ['left', 'right', 'top', 'bottom'] as const) {
    const border = borderOf(own[`border-${side}-width`], own[`border-${side}-style`], own[`border-${side}-color`]);
    if (border) borders[side] = border;
  }
  for (const [name, flag] of [['mso-diagonal-down', 'diagonalDown'], ['mso-diagonal-up', 'diagonalUp']] as const) {
    const [width, style, ...color] = (own[name] ?? 'none').split(/\s+/),
      border = borderOf(width, style, color.join(' ') || undefined);
    if (border) { borders.diagonal = border; borders[flag] = true; }
  }
  return Object.keys(borders).length ? borders : undefined;
}

function alignOf(style: Style, own: Style, hasBreaks: boolean, isCell: boolean): CellAlign | undefined {
  const align: Mutable<CellAlign> = {},
    rotation = Number.parseFloat(own['mso-rotate'] ?? ''),
    indent = Number.parseFloat(own['mso-char-indent-count'] ?? '');
  const horizontal = entryOf(HORIZONTAL, style['text-align']?.toLowerCase().replace('-webkit-', '') ?? ''),
    vertical = entryOf(VERTICAL, own['vertical-align']?.toLowerCase() ?? '');
  if (horizontal) align.horizontal = horizontal;
  if (vertical && vertical !== 'bottom') align.vertical = vertical;
  if (hasBreaks || (isCell && own['white-space'] === 'normal')) align.wrap = true;
  if (own['mso-text-control'] === 'shrinktofit') align.shrink = true;
  if (rotation) align.rotation = Math.max(-90, Math.min(90, rotation));
  else if (own['layout-flow'] === 'vertical') align.rotation = 'stacked';
  if (indent > 0) align.indent = Math.round(indent);
  if (own.direction === 'rtl' || own.direction === 'ltr') align.readingOrder = own.direction;
  return Object.keys(align).length ? align : undefined;
}

// The format that a list of declarations gives: 'color:red;background:yellow'.
export function formatOfCss(css: string): CellFormat {
  return formatOfCell(new Styles(NO_PAGE).of({ name: 'td', attributes: { style: css }, children: [] }), false);
}
const NO_PAGE = { name: 'html', attributes: {}, children: [] };
