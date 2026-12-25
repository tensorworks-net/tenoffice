// What anyone may put into a workbook that is shared: as much as sheets, cells and their references have to be for a
// workbook to be made of it at all. Whether a color is one is for who draws it.
import { isPlainObject } from '../../core/edit/change.ts';
import type { Place } from '../../core/edit/check.ts';
import { MAX_COLUMNS, MAX_ROWS } from '../grid.ts';

type Test = (value: unknown) => boolean;

const never: Test = () => false;
const isText: Test = (value) => typeof value === 'string';
const isMaybeText: Test = (value) => value === undefined || isText(value);
const isBelow = (value: unknown, end: number): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) < end;
const isListOf = (test: Test): Test => (value) => value === undefined || (Array.isArray(value) && value.every(test));

export function isContent(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  const { formula, array, table } = value as Partial<Record<string, unknown>>;
  if (!isMaybeText(formula) || !isMaybeText(array)) return false;
  if (table === undefined) return true;
  if (!isPlainObject(table)) return false;
  const { range, rowInput, columnInput } = table as Partial<Record<string, unknown>>;
  return isText(range) && isMaybeText(rowInput) && isMaybeText(columnInput);
}

const isStretch = (end: number): Test => (value) =>
  Array.isArray(value) && value.length === 3 && isBelow(value[0], end) && isBelow(value[1] - 1, end - value[0]) && isPlainObject(value[2]);
const isCell: Test = (value) =>
  Array.isArray(value) && value.length === 3 && isBelow(value[0], MAX_ROWS) && isBelow(value[1], MAX_COLUMNS) && isContent(value[2]);

const isSheet: Test = (value) => {
  if (!isPlainObject(value)) return false;
  const { id, name, grid } = value as Partial<Record<string, unknown>>;
  if (!isText(id) || !isText(name) || !isPlainObject(grid)) return false;
  const { cells, rows, columns } = grid as Partial<Record<string, unknown>>;
  return isListOf(isCell)(cells) && isListOf(isStretch(MAX_ROWS))(rows) && isListOf(isStretch(MAX_COLUMNS))(columns);
};

// The list of sheets and the grid of one are never exchanged as a whole: they have edits of their own.
const PLACES: ReadonlyMap<string, Test> = new Map([
  ['sheets', never], ['sheets/*', (value) => value === undefined || isSheet(value)], // one can also be taken away
  ['sheets/*/grid', never], ['sheets/*/id', isText], ['sheets/*/name', isText],
]);

export const fits = (place: Place, value: unknown): boolean => place.length > 3 || (PLACES.get(place.join('/'))?.(value) ?? true);
