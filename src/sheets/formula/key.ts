// The same formula filled down a column reads differently in each row, but means the same from where it stands. The key of a
// formula is what those have in common: relative places are written as how far away they are.
import { columnIndex } from '../refs.ts';

// Text, quoted sheet names and brackets go as they are; then cells, columns, rows; then any other word, so that LOG10 or
// A1B is not taken for a cell.
const PARTS = /"(?:[^"]|"")*"|'(?:[^']|'')*'|\[[^[\]]*\]|(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})(?![\p{L}\p{N}_.!([\\?])|(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})(?![\p{L}\p{N}_.!([\\?])|(\$?)(\d{1,7}):(\$?)(\d{1,7})(?![\p{L}\p{N}_.!([\\?])|[\p{L}\p{N}_.\\?]+/gu;

export function relativeKey(formula: string, row: number, column: number): string {
  const line = (fixed: string, index: number, base: number): string => (fixed ? `$${index}` : String(index - base));
  return formula.replace(PARTS, (whole, c$: string, c?: string, r$ = '', r?: string, a$ = '', a?: string, b$ = '', b?: string, t$ = '', t?: string, u$ = '', u?: string) => {
    if (c !== undefined) return `\0${line(r$, Number(r) - 1, row)},${line(c$, columnIndex(c), column)};`;
    if (a !== undefined) return `\x01${line(a$, columnIndex(a), column)}:${line(b$, columnIndex(b!), column)};`;
    if (t !== undefined) return `\x02${line(t$, Number(t) - 1, row)}:${line(u$, Number(u) - 1, row)};`;
    return whole;
  });
}
