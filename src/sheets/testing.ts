// For tests: whether a file in a format with few words still has every value of a workbook where it was.
import { isRichText, plainText } from '../core/text/text.ts';
import type { CellRange } from './grid.ts';
import { asItLooked } from './looked.ts';
import type { CellValue, Sheet, Workbook } from './model.ts';
import { cellName, parseRange } from './refs.ts';

const ONE_SHEET: ReadonlySet<string> = new Set(['csv', 'tsv', 'slk', 'dif', 'dbf']); // the active one

const said = (value: CellValue): string =>
  isRichText(value) ? plainText(value) : typeof value === 'object' ? value.error : typeof value === 'boolean' ? String(value).toUpperCase() : String(value);

// What a format has no words for: control characters in XML, and in DIF which error it is.
const CONTROLS = /[\0-\x08\v\f\x0e-\x1f\ufffe\uffff]/g;
const asNumber = (value: string): string => (value.trim() && Number.isFinite(Number(value)) ? String(Number(value)) : value); // 1E+20
const WORDLESS: Readonly<Record<string, (value: string) => string>> = {
  'csv': asNumber,
  'tsv': asNumber,
  'xml-excel2003': (value) => value.replace(CONTROLS, ''),
  'html': (value) => value.replace(CONTROLS, ''),
  'dif': (value) => (/^#(?!N\/A)[A-Z\d/_]+[!?]?$/.test(value) ? '#VALUE!' : value),
};

// The first value that is lost, new or another one in what was read from the file; undefined if there is none. Of CSV it
// should be read without looking for numbers.
export function lostValue(before: Workbook, after: Workbook, format: string): string | undefined {
  const isPage = format === 'html',
    sheets = ONE_SHEET.has(format)
      ? [before.sheets[before.activeSheet ?? 0]!]
      : before.sheets.filter(
          (sheet) =>
            ((sheet.type ?? 'worksheet') === 'worksheet' || format !== 'xml-excel2003') &&
            (!isPage || ((sheet.state ?? 'visible') === 'visible' && isOnPage(sheet))),
        );
  const as = (value: string): string => (WORDLESS[format] ?? String)(value.replace(/\r\n?/g, '\n')); // a line end is one
  if (isPage && sheets.length > 1) {
    // One below the other, with their names between them
    const expected = sheets.flatMap((sheet) => [sheet.name, ...onPage(sheet).values()]).map(as).filter(Boolean),
      found = [...valuesOf(after.sheets[0]).values()].map(as).filter(Boolean);
    const at = Array.from({ length: Math.max(expected.length, found.length) }, (_, i) => i).find((i) => expected[i] !== found[i]);
    return at === undefined ? undefined : `value ${at}: ${JSON.stringify(expected[at])} → ${JSON.stringify(found[at])}`;
  }
  for (const [i, sheet] of sheets.entries()) {
    const expected = isPage ? onPage(sheet) : valuesOf(sheet, format === 'xml-excel2003'), found = valuesOf(after.sheets[i]);
    for (const name of new Set([...expected.keys(), ...found.keys()])) {
      const [one, other] = [as(expected.get(name) ?? ''), as(found.get(name) ?? '')];
      if (one !== other) return `${sheet.name}!${name}: ${JSON.stringify(one)} → ${JSON.stringify(other)}`;
    }
  }
  return undefined;
}

// In 2003's XML there is no place for what is behind merged cells.
function valuesOf(sheet: Sheet | undefined, isSeen = false): Map<string, string> {
  const values = new Map<string, string>(), ranges = isSeen ? rangesOf(sheet?.merges) : [];
  for (const [row, column, { value }] of sheet?.grid.cells() ?? [])
    if (value !== undefined && value !== '' && !isBehind(mergedAt(ranges, row, column), row, column)) values.set(cellName(row, column), said(value));
  return values;
}

const rangesOf = (merges: readonly string[] = []): CellRange[] => merges.flatMap((name) => parseRange(name) ?? []);
const mergedAt = (ranges: readonly CellRange[], row: number, column: number): CellRange | undefined =>
  ranges.find(({ top, left, bottom, right }) => row >= top && row <= bottom && column >= left && column <= right);
const isBehind = (range: CellRange | undefined, row: number, column: number): boolean =>
  range !== undefined && (row > range.top || column > range.left);

// Also a sheet with no more than a picture has a table there, and with two tables both have a heading.
const isOnPage = ({ grid, merges = [], comments = [], drawings = [] }: Sheet): boolean =>
  grid.used !== undefined || merges.length > 0 || comments.length > 0 || drawings.some((item) => asItLooked(item).type === 'picture');

// A page leaves out what is hidden, and what is behind merged cells. What these hold is in the first of them that is seen.
function onPage({ grid, merges }: Sheet): Map<string, string> {
  const values: (readonly [row: number, column: number, value: string])[] = [];
  const ranges = rangesOf(merges), { bottom, right } = grid.used ?? { bottom: -1, right: -1 };
  const rows = shown(Math.max(bottom, ...ranges.map((range) => range.bottom)), (at) => grid.row(at)?.hidden),
    columns = shown(Math.max(right, ...ranges.map((range) => range.right)), (at) => grid.column(at)?.hidden);
  for (const [row, column, { value }] of grid.cells()) {
    if (value === undefined || value === '') continue;
    const range = mergedAt(ranges, row, column);
    if (isBehind(range, row, column)) continue;
    const y = firstOf(rows, row, range?.bottom ?? row), x = firstOf(columns, column, range?.right ?? column);
    if (y !== undefined && x !== undefined) values.push([y, x, said(value)]);
  }
  return new Map(values.sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(([row, column, value]) => [cellName(row, column), value]));
}

// Where rows or columns are when the hidden ones are left out.
function shown(last: number, isHidden: (at: number) => boolean | undefined): ReadonlyMap<number, number> {
  const places = new Map<number, number>();
  for (let at = 0; at <= last; at++) if (!isHidden(at)) places.set(at, places.size);
  return places;
}
function firstOf(places: ReadonlyMap<number, number>, from: number, to: number): number | undefined {
  for (let at = from; at <= to; at++) if (places.has(at)) return places.get(at);
  return undefined;
}
