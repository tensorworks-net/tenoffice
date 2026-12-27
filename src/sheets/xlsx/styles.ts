// styles.xml. The file has lists of fonts, fills and borders, lists of cell formats that number them, and cells that number
// the formats. A cell's format there says all of its look, and which style it came from; the model has only what differs.
import { defined, entryOf, setEntry } from '../../core/entries.ts';
import { attribute, child, elements, xml, type XmlElement } from '../../core/package/xml.ts';
import { INDEXED_COLORS } from '../../core/color-names.ts';
import { append } from '../../core/lists.ts';
import { formatOver, internFormat, NORMAL, resolveFormat, styleFormat } from '../format.ts';
import type { CellFont, CellFormat, NamedStyle, TableStyle, Workbook } from '../model.ts';
import { builtinCode, builtinId, localeOfCharset } from '../number/builtin.ts';
import { markBox } from './checkboxes.ts';
import { leftover, mergeExtra, sorted, type Known } from './extra.ts';
import { escapeInline, flag, integer, number, readFields, unescape, writeFields, type Fields } from './fields.ts';
import { readFont, writeFont } from './font.ts';
import {
  PROTECTION, PROTECTION_IN_DIFFERENTIAL, readAlign, readBorders, readFill, writeAlign, writeBorders, writeFill,
} from './look.ts';

type Part = NonNullable<NamedStyle['applies']>[number];
// The attribute that says whether a style's part counts, and what of the format is meant.
const PARTS: readonly (readonly [attribute: string, part: Part, keys: readonly (keyof CellFormat)[]])[] = [
  ['applyNumberFormat', 'number', ['number']],
  ['applyFont', 'font', ['font']],
  ['applyFill', 'fill', ['fill']],
  ['applyBorder', 'borders', ['borders']],
  ['applyAlignment', 'align', ['align']],
  ['applyProtection', 'protection', ['locked', 'formulaHidden']],
];
const STYLE: Fields<NamedStyle> = {
  builtin: ['builtinId', number],
  level: ['iLevel', integer],
  hidden: ['hidden', flag],
  custom: ['customBuiltin', flag],
};
const FLAGS: Fields<CellFormat> = { quotePrefix: ['quotePrefix', flag], pivotButton: ['pivotButton', flag] };

export interface StyleSheet {
  readonly styles: Readonly<Record<string, NamedStyle>>;
  readonly formats: readonly (CellFormat | undefined)[];      // by the number that cells have
  readonly code: (id: number) => string | undefined;           // of a number format
  readonly font: (id: number) => CellFont | undefined;
  readonly differentials: readonly CellFormat[];
  readonly tableStyles?: Readonly<Record<string, TableStyle>>;
  readonly defaultTableStyle?: string;
  readonly palette?: readonly string[];
  readonly rest?: XmlElement;
}

// Of files that name none.
const USUAL_FONT = internFormat({ font: { font: { latin: 'Calibri' }, size: 11, family: 2 } }).font!;

const KNOWN: Known = {
  children: {
    'x:numFmts': true, 'x:fonts': true, 'x:fills': true, 'x:borders': true, 'x:cellStyleXfs': true, 'x:cellXfs': true,
    'x:cellStyles': true, 'x:dxfs': true,
    'x:tableStyles': { attributes: ['count', 'defaultTableStyle'], children: { 'x:tableStyle': true } },
    'x:colors': { children: { 'x:indexedColors': true } },
  },
};

// Hancom Office writes what it extends twice, once for itself and once for the others. The two are one entry of the list.
function inForce(element: XmlElement, name: string): XmlElement[] {
  if (element.name !== 'mc:AlternateContent') return element.name === name ? [element] : [];
  return [...elements(child(element, 'mc:Fallback') ?? child(element, 'mc:Choice'), name)];
}

// Excel puts the Japanese era tag in formatCode16. Its older formatCode
// has only [$], which cannot distinguish the era or show 元 in year one.
function formatCode(element: XmlElement | undefined): string | undefined {
  const extended = attribute(element, 'x16r2:formatCode16');
  return extended && /\[\$-ja-JP-x-gannen\]/i.test(extended) ? extended : attribute(element, 'formatCode');
}

// The stylesheet declares the extension once. An inline x14:dxf is in the worksheet instead.
function numberFormat(numFmtId: number, code: string, inline = false): XmlElement {
  const extended = escapeInline(code), legacy = extended.replace(/\[\$-ja-JP-x-gannen\]/gi, '[$]');
  return xml('x:numFmt', {
    numFmtId, formatCode: legacy,
    'mc:Ignorable': inline && legacy !== extended ? 'x16r2' : undefined,
    'x16r2:formatCode16': legacy !== extended ? extended : undefined,
  });
}

// `hasBox` says which formats have a box to tick.
export function readStyles(
  root: XmlElement | undefined,
  hasBox: (kind: 'format' | 'differential', format: XmlElement) => boolean = () => false,
): StyleSheet {
  const all = (list: string, name: string): XmlElement[] => [...elements(child(root, list))].flatMap((element) => inForce(element, name));
  const codes = new Map<number, string>();
  for (const format of all('x:numFmts', 'x:numFmt')) {
    const code = formatCode(format);
    if (code !== undefined) codes.set(Number(attribute(format, 'numFmtId')), unescape(code));
  }
  // The one object for all that are the same, from the start: thousands of formats have them.
  const fonts = all('x:fonts', 'x:font').map((element) => internFormat({ font: readFont(element) }).font!),
    fills = all('x:fills', 'x:fill').map((element) => internFormat(defined({ fill: readFill(element) }) as CellFormat).fill);
  const borders = all('x:borders', 'x:border').map((element) => internFormat({ borders: readBorders(element) }).borders!),
    place = localeOfCharset(fonts[0]?.charset);

  const codeOf = (id: number): string | undefined => codes.get(id) ?? builtinCode(id, place);

  // All that a format says, as if there were no styles.
  const readFormat = (xf: XmlElement): CellFormat => {
    const { numFmtId, fontId, fillId, borderId } = xf.attributes,
      align = child(xf, 'x:alignment');
    const code = codeOf(Number(numFmtId ?? 0));
    return defined<Partial<CellFormat>>({
      number: code === undefined || code.toLowerCase() === 'general' ? undefined : code,
      font: fonts[Number(fontId ?? 0)],
      fill: fills[Number(fillId ?? 0)],
      borders: borders[Number(borderId ?? 0)],
      align: align && readAlign(align),
      ...readFields(child(xf, 'x:protection'), PROTECTION),
      ...readFields(xf, FLAGS),
      checkbox: hasBox('format', xf) || undefined,
    } as CellFormat);
  };

  // Files that sheets were copied into for years have 50,000 styles, and few that differ in more than their names.
  const known = new Map<string, NamedStyle>();
  const styleOf = (look: XmlElement): NamedStyle => {
    const key = JSON.stringify(look);
    let style = known.get(key);
    if (!style) known.set(key, (style = { format: internFormat(clean(applied(look))), ...appliesOf(look) }));
    return style;
  };

  const looks = all('x:cellStyleXfs', 'x:xf'),
    styles: Record<string, NamedStyle> = {},
    names: string[] = [];
  for (const element of all('x:cellStyles', 'x:cellStyle')) {
    const id = Number(attribute(element, 'xfId') ?? 0),
      look = looks[id];
    const about = readFields(element, STYLE),
      name = about.builtin === 0 && !styles[NORMAL] ? NORMAL : unescape(attribute(element, 'name') ?? `Style ${id + 1}`);
    if (look && !Object.hasOwn(styles, name))
      setEntry(styles, name, { ...(name === NORMAL ? { format: internFormat(clean(readFormat(look))) } : styleOf(look)), ...about });
    if (Object.hasOwn(styles, name)) names[id] ??= name;
  }
  function applied(look: XmlElement): CellFormat {
    const format = readFormat(look),
      { applies } = appliesOf(look);
    if (!applies) return format;
    const keys = PARTS.filter(([, part]) => applies.includes(part)).flatMap(([, , own]) => own);
    return Object.fromEntries(Object.entries(format).filter(([key]) => (keys as string[]).includes(key))) as CellFormat;
  }
  if (!styles[NORMAL]) {
    styles[NORMAL] = { format: internFormat(clean(looks[0] ? readFormat(looks[0]) : { font: fonts[0] ?? {} })), builtin: 0 };
    names[0] ??= NORMAL;
  }
  const { format: normal } = styles[NORMAL];
  if (!normal.font?.font || !normal.font.size)
    styles[NORMAL] = { ...styles[NORMAL], format: internFormat({ ...normal, font: { ...USUAL_FONT, ...normal.font } }) };

  const bases = new Map<string, CellFormat>();
  const formats = all('x:cellXfs', 'x:xf').map((xf) => {
    const name = names[Number(attribute(xf, 'xfId') ?? 0)] ?? NORMAL;
    let base = bases.get(name);
    if (!base) bases.set(name, (base = styleFormat(styles, name)));
    const own = formatOver(base, readFormat(xf)),
      format = name === NORMAL ? own : { style: name, ...own };
    return Object.keys(format).length ? internFormat(format) : undefined;
  });

  const differentials = all('x:dxfs', 'x:dxf').map((dxf) =>
    hasBox('differential', dxf) ? internFormat({ ...readDifferential(dxf), checkbox: true }) : readDifferential(dxf),
  );
  const tableStyles = all('x:tableStyles', 'x:tableStyle').map((style): [string, TableStyle] => {
    const parts = [...elements(style, 'x:tableStyleElement')].map(({ attributes: { type = '', size, dxfId } }) => {
      const format = dxfId === undefined ? undefined : differentials[Number(dxfId)];
      return [type, { ...(format && { format }), ...(size !== undefined && { size: Number(size) }) }] as const;
    });
    const off = (name: string): boolean => attribute(style, name) === '0' || attribute(style, name) === 'false';
    return [
      unescape(attribute(style, 'name') ?? ''),
      { ...(off('table') && { table: false }), ...(off('pivot') && { pivot: false }), parts: Object.fromEntries(parts) },
    ];
  });
  const defaultTableStyle = attribute(child(root, 'x:tableStyles'), 'defaultTableStyle');
  const palette = [...elements(child(root, 'x:colors', 'x:indexedColors'), 'x:rgbColor')].map(({ attributes: { rgb = '' } }) =>
    rgb.slice(-6).toUpperCase().padStart(6, '0'),
  );
  const rest = leftover(root, KNOWN);
  return {
    styles, formats, differentials, code: codeOf,
    font: (id) => fonts[id],
    ...(tableStyles.length && { tableStyles: Object.fromEntries(tableStyles) }),
    ...(defaultTableStyle && { defaultTableStyle }),
    ...(palette.length && palette.some((color, i) => color !== INDEXED_COLORS[i]) && { palette }),
    ...(rest && { rest }),
  };
}

// Without what goes without saying: the look of a style is over nothing.
const clean = (format: CellFormat): CellFormat => formatOver({}, format);

function appliesOf(look: XmlElement): { applies?: Part[] } {
  const isOff = (value: string | undefined): boolean => value === '0' || value === 'false';
  const applies = PARTS.filter(([name]) => !isOff(attribute(look, name))).map(([, part]) => part);
  return applies.length === PARTS.length ? {} : { applies };
}

// What a condition, a table style or a filter changes.
export function readDifferential(dxf: XmlElement): CellFormat {
  const font = child(dxf, 'x:font'),
    code = formatCode(child(dxf, 'x:numFmt')),
    align = child(dxf, 'x:alignment'),
    borders = child(dxf, 'x:border');
  return internFormat(
    defined({
      font: font && readFont(font),
      number: code === undefined ? undefined : unescape(code),
      fill: readFill(child(dxf, 'x:fill'), true),
      align: align && readAlign(align, true),
      borders: borders && readBorders(borders),
      ...readFields(child(dxf, 'x:protection'), PROTECTION_IN_DIFFERENTIAL),
    } as CellFormat),
  );
}

export function writeDifferential(
  format: CellFormat,
  name = 'x:dxf',
  idOf: (code: string) => number = (code) => builtinId(code) ?? 164,
): XmlElement {
  const { font, number: code, fill, align, borders } = format,
    protection = writeFields(format, PROTECTION_IN_DIFFERENTIAL);
  return xml(
    name, null,
    font && writeFont(font),
    code !== undefined && numberFormat(idOf(code), code, name === 'x14:dxf'),
    fill && writeFill(fill, true),
    align && writeAlign(align, true),
    borders && writeBorders(borders, true),
    Object.keys(protection).length > 0 && xml('x:protection', protection),
  );
}

// ---- writing ----

// Numbers for things, each different thing once, in the order they are met.
class Numbers<T extends object> {
  readonly #ids = new Map<T, number>();
  readonly list: T[] = [];
  // These have their numbers already, though some may be the same.
  start(values: readonly T[]): void {
    append(this.list, values);
    values.forEach((value, i) => { if (!this.#ids.has(value)) this.#ids.set(value, i); });
  }
  of(value: T): number {
    let id = this.#ids.get(value);
    if (id === undefined) this.#ids.set(value, (id = this.list.push(value) - 1));
    return id;
  }
}

const NOTHING = internFormat({});
// These differ from country to country, so files say what they were.
const LOCAL = new Set([5, 6, 7, 8, 41, 42, 43, 44]);

export class StyleWriter {
  readonly #workbook: Workbook;
  readonly #fonts = new Numbers<object>();
  readonly #fills = new Numbers<object>();
  readonly #borders = new Numbers<object>();
  readonly #formats = new Map<CellFormat, number>();
  readonly #xfs: XmlElement[] = [];
  readonly #names: readonly string[];
  readonly #places: ReadonlyMap<string, number>; // of the names
  readonly #codes = new Map<string, number>();
  readonly #differentials = new Numbers<CellFormat>();
  readonly #styles: readonly XmlElement[];
  readonly boxes = new Set<'format' | 'differential'>(); // which kinds of formats have boxes to tick

  constructor(workbook: Workbook) {
    this.#workbook = workbook;
    this.#names = [NORMAL, ...Object.keys(workbook.styles).filter((name) => name !== NORMAL)];
    this.#places = new Map(this.#names.map((name, i) => [name, i]));
    for (const pattern of ['none', 'gray125']) this.#fills.of(internFormat({ fill: { type: 'pattern', pattern } }).fill!);
    const known = new Map<string, Map<CellFormat, XmlElement>>(); // by what applies: many styles are the same
    this.#styles = this.#names.map((name) => {
      const { format = NOTHING, applies } = entryOf(workbook.styles, name) ?? {}, own = internFormat(format);
      const kind = applies?.join() ?? 'all', alike = known.get(kind) ?? new Map<CellFormat, XmlElement>();
      let element = alike.get(own);
      if (!element) {
        element = this.#xf(
          applies ? internFormat(styleFormat(workbook.styles, name)) : own,
          null,
          applies && Object.fromEntries(PARTS.filter(([, part]) => !applies.includes(part)).map(([key]) => [key, false])),
        );
        known.set(kind, alike.set(own, element));
      }
      return element;
    });
    this.format(undefined);                // cells that say nothing have the first
    if (workbook.differentials) this.#differentials.start(workbook.differentials);
  }

  // The number for a cell's format.
  format(given: CellFormat = NOTHING): number {
    let id = this.#formats.get(given);
    if (id === undefined) {
      const format = internFormat(given);
      id = this.#formats.get(format);
      if (id !== undefined) return id;
      const full = resolveFormat(this.#workbook, format), style = this.#places.get(format.style ?? NORMAL) ?? 0;
      const applies = PARTS.filter(([, , keys]) => keys.some((key) => format[key] !== undefined)).map(([key]) => [key, true]);
      id = this.#xfs.push(this.#xf(full, style, Object.fromEntries(applies))) - 1;
      this.#formats.set(format, id);
    }
    return id;
  }

  differential(format: CellFormat): number {
    return this.#differentials.of(internFormat(format));
  }

  font(font: CellFont): number {
    return this.#fonts.of(internFormat({ font }).font!);
  }

  code(code: string): number {
    if (code.toLowerCase() === 'general') return 0;
    const id = builtinId(code);
    if (id !== undefined && !LOCAL.has(id)) return id;
    const known = this.#codes.get(code);
    if (known !== undefined) return known;
    const free = id ?? 164 + [...this.#codes.values()].filter((other) => other >= 164).length;
    this.#codes.set(code, free);
    return free;
  }

  #xf(format: CellFormat, style: number | null, attributes?: Record<string, boolean | undefined>): XmlElement {
    const { number: code = 'General', font = USUAL_FONT, fill, borders = {}, align } = format,
      protection = writeFields(format, PROTECTION);
    const alignment = align && writeAlign(align);
    if (format.checkbox) this.boxes.add('format');
    return xml(
      'x:xf',
      {
        numFmtId: this.code(code),
        fontId: this.#fonts.of(font),
        fillId: fill ? this.#fills.of(fill) : 0,
        borderId: this.#borders.of(internFormat({ borders: clean({ borders }).borders ?? {} }).borders!),
        ...(style !== null && { xfId: style }),
        ...writeFields(format, FLAGS),
        ...attributes,
      },
      alignment && Object.keys(alignment.attributes).length > 0 && alignment,
      Object.keys(protection).length > 0 && xml('x:protection', protection),
      format.checkbox && markBox('format'),
    );
  }

  // The element, when all formats are known. `rest` holds what the file had beside them.
  write(rest: XmlElement | undefined): XmlElement {
    const { styles, tableStyles, defaultTableStyle, palette } = this.#workbook;
    const list = (name: string, items: readonly XmlElement[]): XmlElement | undefined =>
      items.length ? xml(name, { count: items.length }, items) : undefined;
    const custom = Object.entries(tableStyles ?? {}).map(([name, { table, pivot, parts }]) =>
      xml(
        'x:tableStyle',
        {
          name: escapeInline(name),
          ...(table === false && { table: false }),
          ...(pivot === false && { pivot: false }),
          count: Object.keys(parts).length,
        },
        Object.entries(parts).map(([type, { format, size }]) =>
          xml('x:tableStyleElement', { type, size, dxfId: format && this.differential(format) }),
        ),
      ),
    );
    const named = this.#names.map((name, xfId) => {
      const style = entryOf(styles, name);
      return xml('x:cellStyle', { name: escapeInline(name), xfId, ...(style ? writeFields(style, STYLE) : { builtinId: 0 }) });
    });
    const differentials = this.#differentials.list.map((format) => { // before the codes are listed
      const element = writeDifferential(format, 'x:dxf', (code) => this.code(code));
      if (!format.checkbox) return element;
      this.boxes.add('differential');
      return { ...element, children: [...element.children, markBox('differential')] };
    });
    const formats = [...this.#codes].map(([code, numFmtId]) => numberFormat(numFmtId, code));
    const extended = formats.some((format) => attribute(format, 'x16r2:formatCode16') !== undefined);
    return mergeExtra(
      sorted(
        xml(
          'x:styleSheet', extended ? { 'mc:Ignorable': 'x16r2' } : null,
          list('x:numFmts', formats),
          list(
            'x:fonts',
            this.#fonts.list.map((font) => writeFont(font)),
          ),
          list(
            'x:fills',
            this.#fills.list.map((fill) => writeFill(fill as NonNullable<CellFormat['fill']>)),
          ),
          list(
            'x:borders',
            this.#borders.list.map((borders) => writeBorders(borders)),
          ),
          list('x:cellStyleXfs', this.#styles),
          list('x:cellXfs', this.#xfs),
          list('x:cellStyles', named),
          xml('x:dxfs', { count: differentials.length }, differentials),
          xml('x:tableStyles', { count: custom.length, defaultTableStyle }, custom),
          palette &&
            xml(
              'x:colors', null,
              xml(
                'x:indexedColors', null,
                palette.map((color) => xml('x:rgbColor', { rgb: `00${color}` })),
              ),
            ),
        ),
      ),
      rest,
    );
  }
}

