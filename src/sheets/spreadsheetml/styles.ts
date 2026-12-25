// The styles of SpreadsheetML 2003: named ones, and those that cells have.
import { resolveColor, toHex, type Color, type ColorContext } from '../../core/color.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import { cssColor } from '../../core/html/values.ts';
import { child, elements, xml, type XmlElement } from '../../core/package/xml.ts';
import { formatOver, internFormat, mergeFormat, NORMAL, resolveFormat, styleFormat } from '../format.ts';
import type { CellAlign, CellBorder, CellBorders, CellFill, CellFont, CellFormat, NamedStyle, Workbook } from '../model.ts';
import { codeName, namedCode } from '../number/index.ts';
import { FAMILIES, HORIZONTAL, LINE_OF, LINES, PATTERNS, turned, VERTICAL } from './tables.ts';

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

// Some leave the prefix out, which Excel does not mind.
export const said = (element: XmlElement | undefined, name: string, prefix = 'ss'): string | undefined =>
  element?.attributes[`${prefix}:${name}`] ?? entryOf(element?.attributes, name);
export const isTrue = (value: string | undefined): boolean | undefined =>
  value === undefined ? undefined : /^(?:1|true)$/i.test(value.trim());
const numberOf = (value: string | undefined): number | undefined => {
  const number = value === undefined || value.trim() === '' ? NaN : Number(value);
  return Number.isFinite(number) ? number : undefined;
};

const colorOf = (value: string | undefined): Color | undefined =>
  value === undefined ? undefined : /^automatic$/i.test(value) ? { auto: true } : cssColor(value);

export function readStyles(root: XmlElement): {
  readonly styles: Workbook['styles'];
  readonly formats: ReadonlyMap<string, CellFormat>;
} {
  const styles: Record<string, NamedStyle> = {},
    names = new Map<string, string>(),
    own = new Map<string, readonly [XmlElement, CellFormat]>();
  for (const element of elements(child(root, 'ss:Styles'), 'ss:Style')) {
    const id = said(element, 'ID') ?? '',
      name = said(element, 'Name') ?? (id === 'Default' ? NORMAL : undefined);
    own.set(id, [element, readFormat(element)]);
    if (name !== undefined) names.set(id, name);
  }
  const normal = own.get('Default')?.[1] ?? {};
  styles[NORMAL] = {
    format: internFormat({ ...normal, font: { font: { latin: 'Arial' }, size: 10, ...normal.font } }),
    builtin: 0,
  };
  for (const [id, name] of names)
    if (name !== NORMAL)
      setEntry(styles, name, { format: internFormat(mergeFormat(styles[NORMAL].format, own.get(id)![1])), custom: true });
  const formats = new Map(
    [...own].map(([id, [element, format]]): [string, CellFormat] => {
      const name = names.get(id) ?? names.get(said(element, 'Parent') ?? 'Default') ?? NORMAL;
      return [
        id,
        internFormat({
          ...(name !== NORMAL && { style: name }),
          ...(names.has(id) ? {} : formatOver(styleFormat(styles, name), mergeFormat(styleFormat(styles, name), format))),
        }),
      ];
    }),
  );
  return { styles, formats };
}

function readFormat(element: XmlElement): CellFormat {
  const number = said(child(element, 'ss:NumberFormat'), 'Format'),
    protection = child(element, 'ss:Protection'),
    locked = isTrue(said(protection, 'Protected')),
    hidden = isTrue(protection?.attributes['xvml:HideFormula']);
  const font = child(element, 'ss:Font'),
    align = readAlign(child(element, 'ss:Alignment')),
    borders = readBorders(child(element, 'ss:Borders')),
    fill = readFill(child(element, 'ss:Interior'));
  return {
    ...(number !== undefined && !/^(?:general|)$/i.test(number) && { number: namedCode(number) }),
    ...(font && Object.keys(font.attributes).length && { font: readFont(font) }),
    ...(align && { align }),
    ...(borders && { borders }),
    ...(fill && { fill }),
    ...(locked === false && { locked }),
    ...(hidden && { formulaHidden: hidden }),
  };
}

export function readFont(element: XmlElement): CellFont {
  const font: Mutable<CellFont> = {},
    name = said(element, 'FontName'),
    size = numberOf(said(element, 'Size')),
    color = colorOf(said(element, 'Color')),
    underline = said(element, 'Underline'),
    script = said(element, 'VerticalAlign');
  const family = entryOf(FAMILIES, element.attributes['xvml:Family'] ?? ''),
    charset = numberOf(element.attributes['xvml:CharSet']);
  if (name) font.font = { latin: name };
  if (size !== undefined) font.size = size;
  for (const [key, attribute] of [
    ['bold', 'Bold'],
    ['italic', 'Italic'],
    ['shadow', 'Shadow'],
    ['outline', 'Outline'],
  ] as const)
    if (isTrue(said(element, attribute))) font[key] = true;
  if (isTrue(said(element, 'StrikeThrough'))) font.strike = 'single';
  if (underline && underline !== 'None') font.underline = underline.startsWith('Double') ? 'double' : 'single';
  if (underline?.endsWith('Accounting')) font.accounting = true;
  if (script === 'Superscript' || script === 'Subscript') font.script = script === 'Superscript' ? 'super' : 'sub';
  if (color && !('auto' in color)) font.color = color;
  if (family) font.family = family;
  if (charset !== undefined) font.charset = charset;
  return font;
}

function readAlign(element: XmlElement | undefined): CellAlign | undefined {
  const align: Mutable<CellAlign> = {},
    horizontal = entryOf(HORIZONTAL, said(element, 'Horizontal') ?? ''),
    vertical = entryOf(VERTICAL, said(element, 'Vertical') ?? ''),
    rotation = numberOf(said(element, 'Rotate')),
    indent = numberOf(said(element, 'Indent'));
  const order = said(element, 'ReadingOrder');
  if (horizontal && horizontal !== 'general') align.horizontal = horizontal;
  if (vertical && vertical !== 'bottom') align.vertical = vertical;
  if (isTrue(said(element, 'WrapText'))) align.wrap = true;
  if (isTrue(said(element, 'ShrinkToFit'))) align.shrink = true;
  if (isTrue(said(element, 'VerticalText'))) align.rotation = 'stacked';
  else if (rotation) align.rotation = Math.max(-90, Math.min(90, rotation));
  if (indent) align.indent = indent;
  if (order === 'RightToLeft' || order === 'LeftToRight') align.readingOrder = order === 'RightToLeft' ? 'rtl' : 'ltr';
  return Object.keys(align).length ? align : undefined;
}

const SIDES = { Left: 'left', Right: 'right', Top: 'top', Bottom: 'bottom' } as const;

function readBorders(element: XmlElement | undefined): CellBorders | undefined {
  const borders: Mutable<CellBorders> = {};
  for (const line of elements(element, 'ss:Border')) {
    const position = said(line, 'Position') ?? '',
      style = entryOf(LINES, said(line, 'LineStyle') ?? 'None')?.[Math.max(0, Math.min(3, numberOf(said(line, 'Weight')) ?? 0))];
    if (!style || style === 'none') continue;
    const border: CellBorder = { style, color: colorOf(said(line, 'Color')) ?? { auto: true } };
    if (Object.hasOwn(SIDES, position)) borders[SIDES[position as keyof typeof SIDES]] = border;
    else if (position === 'DiagonalLeft') { borders.diagonal = border; borders.diagonalDown = true; }
    else if (position === 'DiagonalRight') { borders.diagonal = border; borders.diagonalUp = true; }
  }
  return Object.keys(borders).length ? borders : undefined;
}

function readFill(element: XmlElement | undefined): CellFill | undefined {
  const pattern = entryOf(PATTERNS, said(element, 'Pattern') ?? ''),
    color = colorOf(said(element, 'Color')),
    other = colorOf(said(element, 'PatternColor'));
  if (!pattern || pattern === 'none') return undefined;
  if (pattern === 'solid') return { type: 'pattern', pattern, ...(color && { color }) };
  return { type: 'pattern', pattern, ...(other && { color: other }), ...(color && { background: color }) };
}

// ---- writing ----

const HORIZONTAL_NAMES = turned(HORIZONTAL),
  VERTICAL_NAMES = turned(VERTICAL),
  PATTERN_NAMES = turned(PATTERNS),
  FAMILY_NAMES = turned(FAMILIES);

export class StyleWriter {
  readonly #workbook: Workbook;
  readonly #colors: ColorContext;
  readonly #ids = new Map<CellFormat, string>();
  readonly #named = new Map<string, string>();
  readonly #elements: XmlElement[] = [];

  constructor(workbook: Workbook) {
    const { theme, palette, styles } = (this.#workbook = workbook);
    this.#colors = { theme: theme.colors, ...(palette && { palette }) };
    this.#named.set(NORMAL, 'Default');
    this.#elements.push(this.#style({ 'ss:ID': 'Default', 'ss:Name': NORMAL }, styleFormat(styles)));
    for (const name in styles) {
      if (name === NORMAL) continue;
      const id = `m${this.#named.size}`;
      this.#named.set(name, id);
      this.#elements.push(this.#style({ 'ss:ID': id, 'ss:Name': name }, styleFormat(styles, name)));
    }
  }

  element(): XmlElement {
    return xml('ss:Styles', null, this.#elements);
  }

  color(color: Color): string {
    return `#${toHex(resolveColor(color, this.#colors)).slice(0, 6)}`;
  }

  // The style of a cell. The one it starts from is its parent, and whatever is said replaces a part of that as a whole.
  id(format: CellFormat | undefined): string | undefined {
    if (!format || !Object.keys(format).length) return undefined;
    let id = this.#ids.get(format);
    if (id === undefined) {
      const parent = this.#named.get(format.style ?? NORMAL),
        full = resolveFormat(this.#workbook, format),
        keys = Object.keys(format).filter((key) => key !== 'style') as (keyof CellFormat)[];
      if (!keys.length && parent) id = parent;
      else {
        id = `s${this.#ids.size + 1}`;
        const own = Object.fromEntries(keys.map((key) => [key, full[key]])) as CellFormat;
        this.#elements.push(this.#style({ 'ss:ID': id, ...(parent && parent !== 'Default' && { 'ss:Parent': parent }) }, own));
      }
      this.#ids.set(format, id);
    }
    return id;
  }

  font(font: CellFont): XmlElement {
    const { underline, accounting } = font,
      line =
        underline && underline !== 'none'
          ? `${underline === 'double' ? 'Double' : 'Single'}${accounting ? 'Accounting' : ''}`
          : undefined;
    return xml('ss:Font', {
      'ss:FontName': font.font?.latin,
      'xvml:CharSet': font.charset,
      'xvml:Family': font.family ? FAMILY_NAMES.get(String(font.family)) : undefined,
      'ss:Size': font.size,
      'ss:Color': font.color && this.color(font.color),
      'ss:Bold': font.bold || undefined,
      'ss:Italic': font.italic || undefined,
      'ss:Outline': font.outline || undefined,
      'ss:Shadow': font.shadow ? true : undefined,
      'ss:StrikeThrough': font.strike && font.strike !== 'none' ? true : undefined,
      'ss:Underline': line,
      'ss:VerticalAlign': font.script === 'super' ? 'Superscript' : font.script === 'sub' ? 'Subscript' : undefined,
    });
  }

  #style(
    attributes: Record<string, string>,
    { align, borders, font, fill, number, locked, formulaHidden }: CellFormat,
  ): XmlElement {
    const { horizontal, vertical, rotation, readingOrder } = align ?? {};
    return xml(
      'ss:Style', attributes,
      align &&
        xml('ss:Alignment', {
          'ss:Horizontal': horizontal && HORIZONTAL_NAMES.get(horizontal),
          'ss:Vertical': VERTICAL_NAMES.get(vertical ?? 'bottom')?.replace('Automatic', 'Bottom'),
          'ss:Indent': align.indent || undefined,
          'ss:ReadingOrder':
            readingOrder && (readingOrder === 'rtl' ? 'RightToLeft' : readingOrder === 'ltr' ? 'LeftToRight' : 'Context'),
          'ss:Rotate': typeof rotation === 'number' && rotation ? rotation : undefined,
          'ss:ShrinkToFit': align.shrink || undefined,
          'ss:VerticalText': rotation === 'stacked' || undefined,
          'ss:WrapText': align.wrap || undefined,
        }),
      borders && xml('ss:Borders', null, this.#borders(borders)),
      font && this.font(font),
      fill && this.#fill(fill),
      number !== undefined && xml('ss:NumberFormat', number === 'General' ? null : { 'ss:Format': codeName(number) }),
      (locked !== undefined || formulaHidden !== undefined) &&
        xml('ss:Protection', {
          'ss:Protected': locked === undefined ? undefined : locked,
          'xvml:HideFormula': formulaHidden || undefined,
        }),
    );
  }

  #borders(borders: CellBorders): XmlElement[] {
    const places: [string, CellBorder | undefined][] = [
      ['Bottom', borders.bottom],
      ...(borders.diagonalDown ? [['DiagonalLeft', borders.diagonal] as [string, CellBorder | undefined]] : []),
      ...(borders.diagonalUp ? [['DiagonalRight', borders.diagonal] as [string, CellBorder | undefined]] : []),
      ['Left', borders.left],
      ['Right', borders.right],
      ['Top', borders.top],
    ];
    return places.flatMap(([position, border]) => {
      if (!border || border.style === 'none') return [];
      const [line, weight] = LINE_OF[border.style];
      return [
        xml('ss:Border', {
          'ss:Position': position,
          'ss:LineStyle': line,
          'ss:Weight': weight,
          'ss:Color': border.color && !('auto' in border.color) ? this.color(border.color) : undefined,
        }),
      ];
    });
  }

  // There are no gradients: the first color of one has to do.
  #fill(fill: CellFill): XmlElement {
    if (fill.type === 'gradient')
      return xml('ss:Interior', { 'ss:Color': fill.stops[0] && this.color(fill.stops[0].color), 'ss:Pattern': 'Solid' });
    const isSolid = fill.pattern === 'solid',
      back = isSolid ? fill.color : fill.background,
      front = isSolid ? undefined : fill.color;
    return fill.pattern === 'none'
      ? xml('ss:Interior')
      : xml('ss:Interior', {
          'ss:Color': back && this.color(back),
          'ss:Pattern': PATTERN_NAMES.get(fill.pattern) ?? 'Solid',
          'ss:PatternColor': front && !('auto' in front) ? this.color(front) : undefined,
        });
  }
}
