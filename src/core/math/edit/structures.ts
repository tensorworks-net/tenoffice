// Commands on the structure one is in: its properties, the rows and columns of a matrix, and structures to insert.
import { equal } from '../../equal.ts';
import type { Matrix, MathRun, Row, RowPath, Structure } from '../model.ts';
import { rowAt, structureAt } from '../model.ts';
import { selectedRange } from '../caret.ts';
import { replaceStructure } from './typing.ts';
import { caret, rowOf, slice, type MathChange, type MathState } from './rows.ts';

export interface StructurePlace {
  readonly row: RowPath;                   // which it stands in
  readonly offset: number;
  readonly structure: Structure;
  readonly part?: number;                  // that the place asked for is in
}

// The structures around the selection, from the inside out; a selected one comes first.
export function structuresAround({ equation, selection }: MathState): StructurePlace[] {
  const range = selectedRange(selection), found: StructurePlace[] = [];
  const own = range.end === range.start + 1 ? structureAt(rowOf({ equation, selection }, range), range.start) : undefined;
  if (own) found.push({ row: range.row, offset: range.start, structure: own });
  for (let row = range.row; row.length > 2; row = row.slice(0, -2)) {
    const outer = row.slice(0, -2), offset = row.at(-2)!, structure = structureAt(rowAt(equation, outer) ?? [], offset);
    if (structure) found.push({ row: outer, offset, structure, part: row.at(-1)! });
  }
  return found;
}

// Other properties for the innermost structure of a type: the kind of a fraction, where limits are, which brackets. One that
// is null is taken away. Its parts are not changed so.
export const setStructure = <T extends Structure['type']>(type: T, props: { readonly [K in keyof Extract<Structure, { type: T }>]?: Extract<Structure, { type: T }>[K] | null }): MathChange => (state) => {
  const place = structuresAround(state).find(({ structure }) => structure.type === type);
  if (!place) return state;
  const changed = Object.fromEntries(Object.entries({ ...place.structure, ...props, type }).filter(([, value]) => value !== null && value !== undefined)) as unknown as Structure;
  return equal(changed, place.structure) ? state : { ...state, equation: replaceStructure(state, place.row, place.offset, changed) };
};

// ---- matrices ----

type Cell = StructurePlace & { readonly structure: Matrix; readonly r: number; readonly c: number };

function cellAt(state: MathState): Cell | undefined {
  for (const place of structuresAround(state)) {
    if (place.structure.type !== 'matrix' || place.part === undefined) continue;
    let c = place.part, r = 0;
    while (c >= place.structure.rows[r]!.length) c -= place.structure.rows[r++]!.length;
    return { ...place, structure: place.structure, r, c };
  }
  return undefined;
}

function toCell({ equation, selection }: MathState, { row, offset }: Cell, matrix: Matrix, r: number, c: number): MathState {
  const at = Math.min(r, matrix.rows.length - 1), before = matrix.rows.slice(0, at).reduce((sum, { length }) => sum + length, 0);
  return { equation: replaceStructure({ equation }, row, offset, matrix), selection: matrix.rows.length ? caret([...row, offset, before + Math.min(c, matrix.rows[at]!.length - 1)], 0) : selection };
}
// The columns of a matrix one by one, as they are described in groups.
const columnsOf = ({ columns = [] }: Matrix): Matrix['columns'] => columns.flatMap(({ count = 1, ...column }) => Array.from({ length: Math.min(count, 64) }, () => column));
const withColumns = (matrix: Matrix, columns: Matrix['columns'], rows: Matrix['rows']): Matrix => {
  const grouped: { count: number; align?: 'left' | 'center' | 'right' }[] = [];
  for (const column of columns ?? []) {
    const last = grouped.at(-1);
    if (last && last.align === column.align) last.count++;
    else grouped.push({ ...column, count: 1 });
  }
  return { ...matrix, columns: grouped, rows };
};

export const insertCells = (side: 'above' | 'below' | 'left' | 'right'): MathChange => (state) => {
  const cell = cellAt(state);
  if (!cell) return state;
  const { structure: matrix, r, c } = cell, after = side === 'below' || side === 'right' ? 1 : 0;
  if (side === 'above' || side === 'below') {
    return toCell(state, cell, { ...matrix, rows: matrix.rows.toSpliced(r + after, 0, matrix.rows[r]!.map((): Row => [])) }, r + after, c);
  }
  const columns = columnsOf(matrix)!;
  return toCell(state, cell, withColumns(matrix, columns.toSpliced(c + after, 0, columns[c] ?? { align: 'center' }), matrix.rows.map((row) => row.toSpliced(c + after, 0, []))), r, c + after);
};

// The last row and the last column stay: then the matrix is to be deleted.
export const deleteCells = (which: 'row' | 'column'): MathChange => (state) => {
  const cell = cellAt(state);
  if (!cell) return state;
  const { structure: matrix, r, c } = cell;
  if (which === 'row') return matrix.rows.length > 1 ? toCell(state, cell, { ...matrix, rows: matrix.rows.toSpliced(r, 1) }, r, c) : state;
  if (matrix.rows[r]!.length < 2) return state;
  return toCell(state, cell, withColumns(matrix, columnsOf(matrix)!.toSpliced(c, 1), matrix.rows.map((row) => row.toSpliced(c, 1))), r, c);
};

export const alignColumn = (align: 'left' | 'center' | 'right'): MathChange => (state) => {
  const cell = cellAt(state);
  if (!cell) return state;
  const { structure: matrix, c } = cell, columns = [...columnsOf(matrix)!], count = Math.max(...matrix.rows.map(({ length }) => length));
  while (columns.length < count) columns.push({ align: 'center' });
  return { ...state, equation: replaceStructure(state, cell.row, cell.offset, withColumns(matrix, columns.with(c, { ...columns[c], align }), matrix.rows)) };
};

// ---- structures to insert ----

const upright = (text: string): MathRun => ({ type: 'run', text, style: 'plain' });
const grid = (rows: number, columns: number): Row[][] => Array.from({ length: rows }, () => Array.from({ length: columns }, (): Row => []));

export const fraction = (kind?: 'noBar' | 'skewed' | 'linear'): Structure => ({ type: 'fraction', ...(kind && { kind }), numerator: [], denominator: [] });
export const script = (which: 'sup' | 'sub' | 'both'): Structure => ({ type: 'script', base: [], ...(which !== 'sup' && { sub: [] }), ...(which !== 'sub' && { sup: [] }) });
export const preScript = (): Structure => ({ type: 'preScript', sub: [], sup: [], base: [] });
export const radical = (degree?: string | true): Structure => ({ type: 'radical', ...(!degree && { hideDegree: true }), degree: typeof degree === 'string' ? [{ type: 'run', text: degree }] : [], base: [] });
export const nary = (operator: string, limits: 'none' | 'sub' | 'both' = 'both', where?: 'beside' | 'stacked'): Structure =>
  ({ type: 'nary', operator, ...(where && { limits: where }), ...(limits === 'none' && { hideSub: true }), ...(limits !== 'both' && { hideSup: true }), sub: [], sup: [], base: [] });
export const delimiter = (open = '(', close = ')', parts = 1): Structure => ({ type: 'delimiter', open, close, parts: Array.from({ length: parts }, (): Row => []) });
export const matrix = (rows: number, columns: number): Structure => ({ type: 'matrix', columns: [{ count: columns, align: 'center' }], rows: grid(rows, columns) });
export const array = (rows: number): Structure => ({ type: 'array', rows: Array.from({ length: rows }, (): Row => []) });
export const accent = (mark: string): Structure => ({ type: 'accent', mark, base: [] });
export const bar = (position: 'top' | 'bottom'): Structure => ({ type: 'bar', position, base: [] });
export const group = (mark: string, position: 'top' | 'bottom'): Structure => ({ type: 'group', mark, position, ...(position === 'top' && { align: 'bottom' }), base: [] });
export const frame = (): Structure => ({ type: 'borderBox', base: [] });
export const functionOf = (name: string): Structure => ({ type: 'function', name: [upright(name)], base: [] });
export const limit = (name: string, position: 'below' | 'above' = 'below'): Structure =>
  ({ type: 'function', name: [{ type: 'limit', position, base: [upright(name)], limit: [] }], base: [] });

export const selectedNodes = (state: MathState): Row => {
  const range = selectedRange(state.selection);
  return slice(rowOf(state, range), range.start, range.end);
};
