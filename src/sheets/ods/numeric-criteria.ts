// Calc compares logical values as numbers. A numeric criterion ignores numeric
// strings, but a text criterion can match a number and also its literal spelling.
import type { AreaNode, CallNode, Node } from '../formula/ast.ts';
import { tryParse } from '../formula/parse.ts';
import { print } from '../formula/print.ts';
import { MAX_ROWS, type Grid } from '../grid.ts';
import type { Cell, Workbook } from '../model.ts';
import { rangeOf } from '../refs.ts';

export const SINGLE_TEST = /\b(?:COUNT|SUM)IF\s*\(/i;
const NUMBER = /^(?:TRUE|FALSE|[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][-+]?\d+)?)$/i;
const LOGICAL = /^(?:TRUE|FALSE)$/i;

function mixed({ formula, value }: Cell): boolean {
  if (typeof value === 'boolean' || (typeof value === 'string' && NUMBER.test(value.trim()))) return true;
  return !!formula && /^(?:TRUE|FALSE)\s*\(/i.test(formula);
}

// Index relevant rows once per column. Searching the range of each successive
// running count from the beginning would make importing a long list quadratic.
function mixedRanges() {
  const grids = new Map<Grid, Map<number, number[]>>();
  return (grid: Grid, area: AreaNode): boolean => {
    const span = rangeOf(area);
    if (span.right - span.left > 64) return true;
    if (span.top === span.bottom) {
      for (const [, , cell] of grid.cells(span)) if (mixed(cell)) return true;
      return false;
    }
    let columns = grids.get(grid);
    if (!columns) grids.set(grid, columns = new Map());
    for (let i = span.left; i <= span.right; i++) {
      let rows = columns.get(i);
      if (!rows) {
        columns.set(i, rows = []);
        for (const [row, , cell] of grid.cells({ left: i, right: i, top: 0, bottom: MAX_ROWS - 1 }))
          if (mixed(cell)) rows.push(row);
      }
      let lo = 0, hi = rows.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (rows[mid]! < span.top) lo = mid + 1;
        else hi = mid;
      }
      if (lo < rows.length && rows[lo]! <= span.bottom) return true;
    }
    return false;
  };
}

type Name = 'COUNTIF' | 'SUMIF';
function translated(name: Name, area: AreaNode, key: Node): string | undefined {
  const sum = name === 'SUMIF', cells = sum ? '_twSumCells' : '_twCountCells';
  const args = [cells, print(area), '_twTest', print(key)];
  let op = '=', text = false;
  if (key.type === 'text') {
    if (key.value === '<>' && sum) return `LET(${args},SUMIF(${cells},_twTest)+COUNTIF(${cells},TRUE()))`;
    const sign = /^(?:<>|[<>]=?|=)/.exec(key.value)?.[0] ?? '';
    const literal = key.value.slice(sign.length);
    if (literal.length > 128 || !NUMBER.test(literal)) return undefined;
    text = true;
    op = sign || '=';
    args.push('_twText', sign ? `MID(_twTest,${sign.length + 1},255)` : '_twTest');
  } else if (key.type === 'area') {
    if (key.to || key.sheet?.book || key.sheet?.last) return undefined;
    args.push('_twText', '_twTest');
  } else if (key.type !== 'number' && key.type !== 'logical' && !(key.type === 'unary' && key.operand.type === 'number')
      && !(key.type === 'call' && !key.args.length && LOGICAL.test(key.name ?? ''))) return undefined;
  const variable = key.type === 'area';
  args.push('_twNumber', text || variable ? 'IF(OR(_twText="TRUE",_twText="FALSE"),--(_twText="TRUE"),--_twText)' : '--_twTest');

  let answer: string;
  if (sum || (op !== '=' && op !== '<>')) {
    const condition = op === '=' ? '_twNumber' : `"${op}"&_twNumber`;
    const extra = (value: number) => `+IF(${value}${op}_twNumber,COUNTIF(${cells},${value ? 'TRUE' : 'FALSE'}()),0)`;
    answer = `${name}(${cells},${condition})` + extra(1) + (sum ? '' : extra(0));
  } else {
    // Paired inequalities only select numbers in Excel. A wildcard prefix and
    // exact length match just the requested text, distinguishing 01 and 1.
    answer = `COUNTIFS(${cells},">="&_twNumber,${cells},"<="&_twNumber)+IF(OR(_twNumber=0,_twNumber=1),COUNTIF(${cells},_twNumber=1),0)`;
    const strings = `COUNTIFS(${cells},_twText&"*",${cells},REPT("?",LEN(_twText)))`;
    if (text) answer += '+' + strings;
    else if (variable) answer += `+IF(ISTEXT(_twText),${strings},0)`;
    if (op === '<>') answer = `ROWS(${cells})*COLUMNS(${cells})-(${answer})`;
  }
  if (variable) answer = `IF(ISNUMBER(_twNumber),${answer},${name}(${cells},_twTest))`;
  return `LET(${args},${answer})`;
}

export function numericCriteria(book: Workbook, indexOf: (name: string) => number | undefined) {
  const inRange = mixedRanges();
  return (call: CallNode, sheet: number): string | undefined => {
    const name = call.name?.toUpperCase(), [area, key] = call.args;
    if ((name !== 'COUNTIF' && name !== 'SUMIF') || call.args.length !== 2 || area?.type !== 'area' || area.sheet?.book || area.sheet?.last || !key) return undefined;
    const gridOf = (ref: AreaNode) => {
      const index = ref.sheet?.sheet ? indexOf(ref.sheet.sheet) : sheet;
      return index !== undefined ? book.sheets[index]?.grid : undefined;
    };
    const grid = gridOf(area);
    if (!grid) return undefined;
    const boolean = key.type === 'logical' || key.type === 'call' || (key.type === 'text' && LOGICAL.test(key.value.replace(/^(?:<>|=)/, '')));
    if (!boolean && !inRange(grid, area)) {
      if (key.type !== 'area') return undefined;
      const cell = gridOf(key)?.cell(key.from.row, key.from.column);
      if (!cell || !mixed(cell)) return undefined;
    }
    return translated(name, area, key);
  };
}

export function originalCriteria(formula: string): string {
  if (!formula.includes('LET(_twCountCells,') && !formula.includes('LET(_twSumCells,')) return formula;
  const tree = tryParse(formula);
  return tree ? print(tree, (node) => {
    if (node.type !== 'call' || node.name !== 'LET') return undefined;
    const [marker, area, , key] = node.args;
    if (marker?.type !== 'name' || area?.type !== 'area' || !key) return undefined;
    const name = marker.name === '_twCountCells' ? 'COUNTIF' : marker.name === '_twSumCells' ? 'SUMIF' : undefined;
    if (!name || translated(name, area, key) !== print({ ...node, before: '', after: '' })) return undefined;
    return `${name}(${print(area)},${print(key)})`;
  }) : formula;
}
