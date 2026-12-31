// Validate a defined array without pulling in the Excel function signature tables during calculation.
import type { Constant } from './ast.ts';
import { tryParse } from './parse.ts';
import { tokenize } from './tokens.ts';

export const MOST_TEXT = 255, LONGEST = 8192;

export function arrayFits(rows: readonly (readonly Constant[])[]): boolean {
  return rows.every((row) => row.length === rows[0]!.length && row.every((item) => typeof item !== 'string' || item.length <= MOST_TEXT));
}

// Calc evaluates a missing item in a defined array as zero, but writes #N/A because
// Excel rejects holes. Leave other malformed formulas to readable().
export function namedArray(formula: string, missing: '0' | '#N/A'): string {
  if (!/^\s*\{/.test(formula) || !/[{,;]\s*[,;]|[,;]\s*\}/.test(formula)) return formula;
  const tokens = tokenize(formula), end = tokens.findIndex(({ type }) => type === '}');
  if (end < 0 || tokens.slice(end + 1).some(({ type }) => type !== 'space')) return formula;
  let empty = false, result = '';
  for (const { type, text } of tokens) {
    if (type !== 'space') {
      if (empty && (type === ',' || type === ';' || type === '}')) result += missing;
      empty = type === '{' || type === ',' || type === ';';
    }
    result += text;
  }
  const node = result !== formula && result.length <= LONGEST ? tryParse(result) : undefined;
  return node?.type === 'array' && arrayFits(node.rows) ? result : formula;
}
