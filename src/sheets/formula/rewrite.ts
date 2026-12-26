// Formulas written anew for another place: copied to another cell, or in R1C1 and back.
import { MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import { areaName, parseArea, prefixName, r1c1Name, scanPrefix, scanR1C1, type Area, type Place } from '../refs.ts';
import { rewrite, tokenize } from './tokens.ts';

// A formula ready to be copied: gives what it says so many rows and columns further. What has a $ stays, and a place
// that would leave the sheet is #REF!, or comes in again on the other side if it `wraps`: so it is in names, conditional
// formats and validations, whose formulas are written for one cell and meant for others.
export function copier(formula: string, wraps = false): (rows: number, columns: number) => string {
  const parts: (string | Area)[] = [];
  let text = '';
  for (const token of tokenize(formula)) {
    const area = token.type === 'area' ? parseArea(token.text) : undefined;
    if (!area || !isRelative(area)) text += token.text;
    else {
      parts.push(text, area);
      text = '';
    }
  }
  parts.push(text);
  if (parts.length === 1) return () => formula;
  return (rows, columns) =>
    rows || columns
      ? parts.map((part) => (typeof part === 'string' ? part : copiedArea(part, rows, columns, wraps))).join('')
      : formula;
}

export const copyFormula = (formula: string, rows: number, columns: number, wraps = false): string =>
  copier(formula, wraps)(rows, columns);

const isRelative = ({ from, to, whole }: Area): boolean =>
  [from, to].some((place) => place && ((whole !== 'columns' && !place.fixedRow) || (whole !== 'rows' && !place.fixedColumn)));

function copiedArea(area: Area, rows: number, columns: number, wraps: boolean): string {
  const around = (index: number, size: number): number => (wraps ? ((index % size) + size) % size : index);
  const move = (place: Place): Place => ({
    ...place,
    row: around(place.row + (place.fixedRow || area.whole === 'columns' ? 0 : rows), MAX_ROWS),
    column: around(place.column + (place.fixedColumn || area.whole === 'rows' ? 0 : columns), MAX_COLUMNS),
  });
  const isInside = ({ row, column }: Place): boolean => row >= 0 && row < MAX_ROWS && column >= 0 && column < MAX_COLUMNS;
  const from = move(area.from), to = area.to && move(area.to);
  if (!isInside(from) || (to && !isInside(to))) return `${area.sheet ? prefixName(area.sheet) : ''}#REF!`;
  return areaName({ ...area, from, ...(to && { to }) });
}

// A place without a sheet in the formula of a name is on the sheet that the name is used in: Excel writes it as '!$A$1'.
// Where a file has one sheet only, it is that one.
export const inName = (formula: string, sheet?: string): string => {
  const prefix = prefixName(sheet === undefined ? {} : { sheet });
  return rewrite(formula, ({ type, text }) => (type === 'area' && !text.includes('!') ? prefix + text : text));
};

interface Origin { readonly row: number; readonly column: number }

export const toR1C1 = (formula: string, origin: Origin): string =>
  tokenize(formula).map(({ type, text }) => (type === 'area' ? r1c1Name(parseArea(text)!, origin) : text)).join('');

export const fromR1C1 = (formula: string, origin: Origin): string =>
  tokenize(formula, { r1c1: true }).map(({ type, text }) => {
    if (type !== 'area') return text;
    const prefix = scanPrefix(text, 0);
    return areaName({ ...scanR1C1(text, prefix?.end ?? 0, origin)!.area, ...(prefix && { sheet: prefix.sheet }) });
  }).join('');
