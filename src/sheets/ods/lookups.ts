// A numeric key in Calc may refer to a Boolean in the table, or vice versa. Excel distinguishes
// the two. Where the search line has one unambiguous kind, use that kind for an exact lookup.
import type { CallNode, Node } from '../formula/ast.ts';
import { tryParse } from '../formula/parse.ts';
import { print } from '../formula/print.ts';
import { MAX_COLUMNS, MAX_ROWS, type Grid } from '../grid.ts';
import type { Sheet, Workbook } from '../model.ts';
import { rangeOf } from '../refs.ts';

type Kind = 'logical' | 'number';

// Cache contiguous runs of the same kind. A header or a different table below the searched
// range need not prevent conversion. Unknown formula results end a run even with a numeric cache.
interface Run { readonly first: number; last: number; readonly kind: Kind | 'unknown' }
function kindsIn(grid: Grid, column: boolean, index: number): Run[] {
  const range = column ? { left: index, right: index, top: 0, bottom: MAX_ROWS - 1 }
    : { top: index, bottom: index, left: 0, right: MAX_COLUMNS - 1 };
  const runs: Run[] = [];
  for (const [row, col, { formula, value }] of grid.cells(range)) {
    let kind: Run['kind'];
    if (formula === undefined) {
      if (typeof value !== 'boolean' && typeof value !== 'number') continue;
      kind = typeof value === 'boolean' ? 'logical' : 'number';
    } else {
      const node = tryParse(formula);
      if (node?.type === 'logical' || (node?.type === 'binary' && /^(?:=|<>|[<>]=?)$/.test(node.operator))
        || (node?.type === 'call' && /^(?:TRUE|FALSE|AND|OR|XOR|NOT|IS(?:BLANK|ERR|ERROR|FORMULA|LOGICAL|NA|NONTEXT|NUMBER|REF|TEXT))$/i.test(node.name ?? '')))
        kind = 'logical';
      else kind = node?.type === 'number' ? 'number' : 'unknown';
    }
    const pos = column ? row : col, last = runs.at(-1);
    if (last?.kind === kind) last.last = pos;
    else runs.push({ first: pos, last: pos, kind });
  }
  return runs;
}

function kindOf(runs: readonly Run[], first: number, last: number): Kind | undefined {
  let low = 0, high = runs.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (runs[mid]!.last < first) low = mid + 1;
    else high = mid;
  }
  const run = runs[low], next = runs[low + 1];
  if (!run || run.first > last || run.kind === 'unknown' || (next && next.first <= last)) return undefined;
  return run.kind;
}

function bit(node: Node | undefined): boolean | undefined {
  if (node?.type === 'logical') return node.value;
  if (node?.type === 'number' && (node.value === 0 || node.value === 1)) return node.value === 1;
  if (node?.type === 'call' && !node.args.length && /^(?:TRUE|FALSE)$/i.test(node.name ?? ''))
    return node.name?.toUpperCase() === 'TRUE';
  return undefined;
}

export const LOOKUP_KEY = /\bLOOKUP\s*\(|\b(?:X?MATCH|[HVX]LOOKUP)\s*\(\s*(?:[01]|(?:TRUE|FALSE)(?:\(\))?)\s*,/i;
export const BLANK_TEST = /^\s*(?:\$?[A-Z]{1,3}\$?\d+\s*(?:=|<>)\s*""|""\s*(?:=|<>)\s*\$?[A-Z]{1,3}\$?\d+)\s*$/i;

// Both programs equate an empty result of LOOKUP with "" directly. Only Calc still does
// once the result has passed through another cell as 0. Keep the cell and its numeric value.
// Test the same vector inline on zero, without duplicating volatile or calculated arguments.
export function blankLookup(test: Node, sheet: Sheet): string | undefined {
  if (test.type !== 'binary' || (test.operator !== '=' && test.operator !== '<>')) return undefined;
  const cell = test.left.type === 'area' ? test.left : test.right;
  if (cell.type !== 'area' || cell.sheet || cell.to) return undefined;
  const formula = sheet.grid.cell(cell.from.row, cell.from.column)?.formula;
  if (!formula || !/^\s*LOOKUP\s*\(/i.test(formula)) return undefined;
  const call = tryParse(formula);
  if (call?.type !== 'call' || call.args.length !== 3 || call.args[2]?.type !== 'area') return undefined;
  if (call.args[0]?.type === 'area' && call.args[0].to) return undefined;
  if (call.args.some((arg) => arg.type === 'area' ? !!arg.sheet?.book || !!arg.sheet?.last
    : arg.type !== 'text' && arg.type !== 'number' && arg.type !== 'logical')) return undefined;
  const source = print(cell), direct = print(test, (node) => node === cell ? formula : undefined);
  return `IF(AND(ISFORMULA(${source}),${source}=0),${direct},${print(test)})`;
}

export function lookupKeys(book: Workbook, indexOf: (name: string) => number | undefined) {
  const kinds = new Map<string, Run[]>();
  return (call: CallNode, sheet: number): string | undefined => {
    const name = call.name?.toUpperCase(), [key, table] = call.args;
    if (!key || !table || !name) return undefined;
    if (name === 'LOOKUP') {
      const result = call.args[2];
      let blank = false;
      if (key.type === 'area' && !key.to && !key.sheet?.book && !key.sheet?.last) {
        const index = key.sheet?.sheet ? indexOf(key.sheet.sheet) : sheet;
        const grid = index === undefined ? undefined : book.sheets[index]?.grid;
        const cell = grid?.cell(key.from.row, key.from.column);
        blank = !!grid && cell?.value === undefined && !cell?.formula;
      }
      if (!blank && result?.type !== 'missing') return undefined;
      return print({ ...call, before: '', after: '' }, (node) => {
        if (node === result && node.type === 'missing') return '0';
        if (node === key && blank) return `IF(ISBLANK(${print(key)}),NA(),${print(key)})`;
        return undefined;
      });
    }
    if (!/^(?:X?MATCH|[HVX]LOOKUP)$/.test(name)) return undefined;
    const value = bit(key);
    if (value === undefined) return undefined;
    const mode = call.args[name === 'XLOOKUP' ? 4 : name === 'VLOOKUP' || name === 'HLOOKUP' ? 3 : 2];
    if (bit(mode) !== false && !(name.startsWith('X') && (!mode || mode.type === 'missing'))) return undefined;
    const offset = table.type === 'call' && table.name?.toUpperCase() === 'OFFSET' ? table.args : undefined;
    const area = offset ? offset[0] : table;
    if (area?.type !== 'area' || area.sheet?.book || area.sheet?.last) return undefined;
    const home = area.sheet?.sheet ? indexOf(area.sheet.sheet) : sheet;
    if (home === undefined) return undefined;
    const { from, to = from } = area;
    // A sliding OFFSET can vary along the line. A move across the line would search different keys.
    const down = name === 'VLOOKUP' || (name !== 'HLOOKUP' && (offset?.[4] ? bit(offset[4]) === true : from.column === to.column));
    if (!down && name !== 'HLOOKUP' && !(offset?.[3] ? bit(offset[3]) === true : from.row === to.row)) return undefined;
    if (offset && bit(offset[down ? 2 : 1]) !== false) return undefined;
    const range = rangeOf(area), index = down ? range.left : range.top;
    const id = home + (down ? 'C' : 'R') + index;
    let runs = kinds.get(id);
    if (!runs) kinds.set(id, (runs = kindsIn(book.sheets[home]!.grid, down, index)));
    const kind = offset ? kindOf(runs, 0, Infinity) : down ? kindOf(runs, range.top, range.bottom) : kindOf(runs, range.left, range.right);
    if (!kind || (kind === 'number') === (key.type === 'number')) return undefined;
    const replacement = kind === 'number' ? String(Number(value)) : value ? 'TRUE()' : 'FALSE()';
    return print({ ...call, before: '', after: '' }, (node) => node === key ? replacement : undefined);
  };
}
