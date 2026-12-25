// How cells look: formats that are shared by all cells that look alike, and the cascade that gives a cell its look: its
// own format, or its row's, or its column's, over the named style that one starts from.
//
// A format says only what differs from its style, property by property: a cell can be bold and still follow the style's
// font. Two groups go together: a font's name with what else identifies it, and an underline with its width.
import { entryOf, setEntry } from '../core/entries.ts';
import { equal } from '../core/equal.ts';
import type { CellAlign, CellBorders, CellFont, CellFormat, NamedStyle, Sheet, Workbook } from './model.ts';

export const NORMAL = 'Normal';            // the style of cells that name none

// ---- sharing ----

const ids = new WeakMap<object, number>();
const known = new Map<string, WeakRef<object>>();
const forget = new FinalizationRegistry<string>((key) => { if (!known.get(key)?.deref()) known.delete(key); });
let lastId = 0;

// The one object that stands for all with the same content. Its parts (font, borders…) are shared in the same way.
function intern<T>(value: T): T {
  if (typeof value !== 'object' || value === null || ids.has(value)) return value;
  const isList = Array.isArray(value), result: Record<string, unknown> = {};
  let key = isList ? '[' : '{';
  for (const name of Object.keys(value).sort()) {
    const inner = intern(entryOf(value as Record<string, unknown>, name));
    if (inner === undefined) continue;
    setEntry(result, name, inner);
    key += `${name}:${typeof inner === 'object' && inner !== null ? `#${ids.get(inner)}` : JSON.stringify(inner)},`;
  }
  const found = known.get(key)?.deref();
  if (found) return found as T;
  const made = Object.freeze(isList ? Object.values(result) : result);
  ids.set(made, ++lastId);
  known.set(key, new WeakRef(made));
  forget.register(made, key);
  return made as T;
}

export const internFormat = (format: CellFormat): CellFormat => intern(format);

// ---- the cascade ----

const NO_BORDER = { style: 'none' } as const;

// What stands for a property that nothing states.
const DEFAULT_FONT: CellFont = {
  bold: false, italic: false, underline: 'none', strike: 'none',
  color: { auto: true },
  script: 'normal', outline: false, shadow: false,
};
const DEFAULT_BORDERS: CellBorders = {
  left: NO_BORDER, right: NO_BORDER, top: NO_BORDER, bottom: NO_BORDER, diagonal: NO_BORDER, diagonalUp: false,
  diagonalDown: false, insideHorizontal: NO_BORDER, insideVertical: NO_BORDER,
};
const DEFAULT_ALIGN: CellAlign = {
  horizontal: 'general', vertical: 'bottom', wrap: false, shrink: false, rotation: 0, indent: 0, readingOrder: 'context',
  justifyLastLine: false,
};
const DEFAULT_FORMAT: CellFormat = {
  number: 'General', font: DEFAULT_FONT,
  fill: { type: 'pattern', pattern: 'none' },
  borders: DEFAULT_BORDERS, align: DEFAULT_ALIGN, locked: true, formulaHidden: false, quotePrefix: false, pivotButton: false,
  checkbox: false,
};
const PARTS = ['font', 'borders', 'align'] as const;   // objects whose properties count one by one

// A format over another. Used for styles, conditional formats and the parts of table styles alike.
export function mergeFormat(base: CellFormat, over: CellFormat): CellFormat {
  const result: CellFormat = {
    ...base, ...over,
    ...(base.font && over.font && { font: mergeFont(base.font, over.font) }),
    ...(base.borders && over.borders && { borders: { ...base.borders, ...over.borders } }),
    ...(base.align && over.align && { align: { ...base.align, ...over.align } }),
  };
  return result;
}

function mergeFont(base: CellFont, over: CellFont): CellFont {
  const { scheme, family, charset, accounting, ...rest } = base;
  return {
    ...rest,
    ...(over.font === undefined && {
      ...(scheme && { scheme }),
      ...(family !== undefined && { family }),
      ...(charset !== undefined && { charset }),
    }),
    ...(over.underline === undefined && accounting && { accounting }),
    ...over,
  };
}

// What to say over `base` to get `full`: mergeFormat(base, formatOver(base, full)) looks like `full`.
export function formatOver(base: CellFormat, full: CellFormat): CellFormat {
  const result: Record<string, unknown> = {};
  const compare = <T extends object>(out: Record<string, unknown>, from: T, to: T, defaults: T): void => {
    for (const key of new Set([...Object.keys(from), ...Object.keys(to)]) as Set<keyof T & string>) {
      const wanted = to[key] ?? defaults[key];
      if (wanted !== undefined && !equal(wanted, from[key] ?? defaults[key])) out[key] = wanted;
    }
  };
  const simple = ({ font, borders, align, style, ...rest }: CellFormat): CellFormat => rest;
  compare(result, simple(base), simple(full), DEFAULT_FORMAT);
  for (const part of PARTS) {
    const out: Record<string, unknown> = {}, from = base[part] ?? {}, to = full[part] ?? {};
    compare(out, from, to, DEFAULT_FORMAT[part]!);
    if (part === 'font') completeGroups(out, from as CellFont, to as CellFont);
    for (const _ in out) {
      result[part] = out;
      break;
    }
  }
  return result;
}

function completeGroups(out: Record<string, unknown>, from: CellFont, to: CellFont): void {
  if (to.font && (['font', 'scheme', 'family', 'charset'] as const).some((key) => !equal(from[key], to[key]))) {
    for (const key of ['font', 'scheme', 'family', 'charset'] as const) if (to[key] !== undefined) out[key] = to[key];
  }
  if (!from.accounting !== !to.accounting || 'underline' in out) {
    out['underline'] = to.underline ?? 'none';
    if (to.accounting) out['accounting'] = true;
  }
}

// What each of the things that a style applies is in a format.
export const APPLIES = {
  number: ['number'], font: ['font'], fill: ['fill'], borders: ['borders'], align: ['align'], protection: ['locked', 'formulaHidden'],
} as const;

// The look a named style gives: the usual one, with what the style applies.
export function styleFormat(styles: Workbook['styles'], name: string = NORMAL): CellFormat {
  const normal = styles[NORMAL]?.format ?? {}, style: NamedStyle | undefined = entryOf(styles, name);
  if (!style || name === NORMAL) return normal;
  if (!style.applies) return style.format;
  const result: Record<string, unknown> = { ...normal };
  for (const part of style.applies) {
    for (const key of APPLIES[part]) {
      if (style.format[key] === undefined) delete result[key];
      else result[key] = style.format[key];
    }
  }
  return result;
}

const resolved = new WeakMap<Workbook['styles'], Map<CellFormat | undefined, CellFormat>>();

// A format with all that its style says.
export function resolveFormat({ styles }: Pick<Workbook, 'styles'>, format: CellFormat | undefined): CellFormat {
  let memo = resolved.get(styles);
  if (!memo) resolved.set(styles, (memo = new Map()));
  let result = memo.get(format);
  if (!result) {
    const base = styleFormat(styles, format?.style);
    memo.set(format, (result = internFormat(format ? mergeFormat(base, format) : base)));
  }
  return result;
}

// The format a cell has of itself, or gets from its row or column. New cells are made with it.
export const formatOf = ({ grid }: Pick<Sheet, 'grid'>, row: number, column: number): CellFormat | undefined => {
  const cell = grid.cell(row, column);
  return cell ? cell.format : grid.row(row)?.format ?? grid.column(column)?.format;
};

// All that is said about how a cell looks, but for conditions and tables.
export const formatAt = (
  workbook: Pick<Workbook, 'styles'>,
  sheet: Pick<Sheet, 'grid'>,
  row: number, column: number,
): CellFormat => resolveFormat(workbook, formatOf(sheet, row, column));
