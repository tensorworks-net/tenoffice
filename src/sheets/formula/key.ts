// The same formula filled down a column reads differently in each row, but means the same from where it stands. The key of a
// formula is what those have in common: relative places are written as how far away they are. Every formula of a workbook
// comes through here, so this looks at characters instead of making tokens.

import { MAX_COLUMNS, MAX_ROWS } from '../grid.ts';

const code = (character: string): number => character.charCodeAt(0);
const [DOLLAR, COLON, QUOTE, APOSTROPHE, OPEN] = [code('$'), code(':'), code('"'), code("'"), code('[')];
const isDigit = (c: number): boolean => c >= 48 && c <= 57;
const isLetter = (c: number): boolean => (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
const isWord = (c: number): boolean => isLetter(c) || isDigit(c) || c === 95 || c === 46 || c === 92 || c === 63 // _ . \ ?
  || (c > 127 && (c >= 0xd800 && c < 0xe000 || /[\p{L}\p{N}]/u.test(String.fromCharCode(c))));
// Behind these letters and digits comes more of a name, or it is that of a sheet, a function or a table.
const goesOn = (c: number): boolean => isWord(c) || c === 33 || c === 40 || c === 91; // ! ( [

// '$AB' or '$12' at a position: where it ends, or -1, and how it is written in a key.
interface Line { readonly end: number; readonly text: string }
const NO_LINE: Line = { end: -1, text: '' };
function readLine(formula: string, at: number, letters: boolean, base: number): Line {
  const fixed = formula.charCodeAt(at) === DOLLAR, start = fixed ? at + 1 : at;
  let end = start, index = 0;
  for (let c = formula.charCodeAt(end); letters ? isLetter(c) : isDigit(c); c = formula.charCodeAt(++end)) index = letters ? index * 26 + (c & 31) : index * 10 + c - 48;
  if (index < 1 || index > (letters ? MAX_COLUMNS : MAX_ROWS)) return NO_LINE;
  return { end, text: fixed ? `$${index}` : String(index - 1 - base) };
}

// 'B$2', 'B:C' or '2:3' at a position.
function readPlace(formula: string, at: number, row: number, column: number): Line {
  const across = readLine(formula, at, true, column);
  let mark = '\0', first = across, second = NO_LINE;
  if (across.end > 0 && formula.charCodeAt(across.end) !== COLON) second = readLine(formula, across.end, false, row);
  else {
    mark = across.end > 0 ? '\x01' : '\x02';
    if (across.end < 0) first = readLine(formula, at, false, row);
    if (first.end > 0 && formula.charCodeAt(first.end) === COLON) second = readLine(formula, first.end + 1, across.end > 0, across.end > 0 ? column : row);
  }
  return second.end < 0 || goesOn(formula.charCodeAt(second.end)) ? NO_LINE : { end: second.end, text: `${mark}${first.text},${second.text};` };
}

// Behind the quotation mark that ends a text; doubled ones stand for themselves. Without one, all is text.
function quotedEnd(formula: string, at: number, mark: string): number {
  for (let end = formula.indexOf(mark, at + 1); end >= 0; end = formula.indexOf(mark, end + 2)) if (formula[end + 1] !== mark) return end + 1;
  return formula.length;
}

export function relativeKey(formula: string, row: number, column: number): string {
  let key = '', copied = 0;                // so far
  for (let at = 0; at < formula.length;) {
    const c = formula.charCodeAt(at);
    if (c === QUOTE) at = quotedEnd(formula, at, '"');
    else if (c === APOSTROPHE) at = quotedEnd(formula, at, "'");
    else if (c === OPEN) {
      const end = formula.indexOf(']', at), inner = formula.indexOf('[', at + 1);
      at = end < 0 || (inner >= 0 && inner < end) ? at + 1 : end + 1;
    } else if (c === DOLLAR || isWord(c)) {
      const { end, text } = readPlace(formula, at, row, column);
      if (end > 0) {
        key += formula.slice(copied, at) + text;
        copied = at = end;
      } else do at++; while (at < formula.length && isWord(formula.charCodeAt(at)));
    } else at++;
  }
  return key + formula.slice(copied);
}
