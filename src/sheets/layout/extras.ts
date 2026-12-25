// What a sheet attaches to single cells: notes, filter buttons, links, validations. Found by cell.
import type { AutoFilter, CellComment, Sheet, SheetTable, SortState, Validation } from '../model.ts';
import { parseCell, parseRange, parseRanges } from '../refs.ts';
import type { FilterState } from './marks.ts';
import { memoize } from './memo.ts';
import { RangeIndex, type RangeEntry } from './ranges.ts';

// ---- notes ----

const commentsOf = memoize((comments: readonly CellComment[]): ReadonlyMap<string, CellComment> => new Map(
  comments.filter(({ parent }) => parent === undefined).map((comment) => {
    const place = parseCell(comment.cell);
    return [place ? `${place.row},${place.column}` : '', comment] as const;
  })));

// The note of a cell, or the first of its thread.
export const commentAt = ({ comments }: Sheet, row: number, column: number): CellComment | undefined =>
  (comments?.length ? commentsOf(comments).get(`${row},${column}`) : undefined);

// ---- filter buttons ----

const NO_TABLES: readonly SheetTable[] = [], NO_FILTER = {};

const sortedAs = (sort: SortState | undefined, column: number): FilterState['sorted'] => {
  const key = sort?.keys.find(({ range }) => parseRange(range)?.left === column);
  return key && (key.descending ? 'descending' : 'ascending');
};

type Buttons = ReadonlyMap<string, FilterState>;
const buttonsOf = memoize((filter: AutoFilter | typeof NO_FILTER, tables: readonly SheetTable[], sort: SortState | typeof NO_FILTER): Buttons => {
  const found = new Map<string, FilterState>();
  const add = ({ range: name, columns, sort: own }: AutoFilter, sorted: SortState | undefined): void => {
    const range = parseRange(name);
    if (!range) return;
    for (let column = range.left; column <= range.right; column++) {
      const { type = 'none', hiddenButton } = columns?.[column - range.left] ?? {}, order = sortedAs(own ?? sorted, column);
      if (!hiddenButton) found.set(`${range.top},${column}`, { ...(type !== 'none' && { filtered: true }), ...(order && { sorted: order }) });
    }
  };
  const isSort = (value: SortState | typeof NO_FILTER): value is SortState => 'keys' in value;
  if ('range' in filter) add(filter, isSort(sort) ? sort : undefined);
  for (const { filter: own, sort: order, header } of tables) if (own && header !== false) add(own, order);
  return found;
});

export function buttonAt(sheet: Sheet, row: number, column: number, pivot = false): FilterState | undefined {
  const { filter, tables = NO_TABLES, sort } = sheet;
  return (filter || tables.length ? buttonsOf(filter ?? NO_FILTER, tables, sort ?? NO_FILTER).get(`${row},${column}`) : undefined) ?? (pivot ? {} : undefined);
}

// ---- links and validations ----

type Link = NonNullable<Sheet['links']>[number];

const linksOf = memoize((links: readonly Link[]): RangeIndex<Link> => new RangeIndex(links.flatMap((link): RangeEntry<Link>[] => {
  const range = parseRange(link.range);
  return range ? [{ range, value: link }] : [];
})));
const NO_LINKS: readonly Link[] = [];
export const linksIn = ({ links }: Sheet): RangeIndex<Link> => linksOf(links ?? NO_LINKS);

const validationsOf = memoize((validations: readonly Validation[]): RangeIndex<Validation> =>
  new RangeIndex(validations.flatMap((value) => parseRanges(value.ranges).map((range) => ({ range, value })))));
const NO_VALIDATIONS: readonly Validation[] = [];
export const validationAt = ({ validations }: Sheet, row: number, column: number): Validation | undefined =>
  validationsOf(validations ?? NO_VALIDATIONS).at(row, column)[0]?.value;
export const hasList = (validation: Validation | undefined): boolean => validation?.type === 'list' && validation.dropdown !== false;
