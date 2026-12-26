// The places that a formula refers to, without the rest of it. When a row comes in, a hundred thousand formulas have to be
// looked through at once, so this does not cut them into tokens, except for the few with something unusual in them.
import { MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import { columnName, parseArea, placeOf, scanPrefix, type Area, type Place, type SheetPrefix } from '../refs.ts';
import { tokenize } from './tokens.ts';

// An area, or anything else with a sheet's name before it: 'A1:B2', 'Sheet1!A1', 'Sheet1!Total', 'Sheet1!#REF!'.
export interface Reference {
  readonly at: number;
  readonly end: number;
  readonly prefix?: SheetPrefix;
  readonly behind: number;                 // where what is behind the prefix begins
  readonly area?: Area;                    // which does not have the prefix
}

export function referencesIn(formula: string): readonly Reference[] {
  const found: Reference[] = [];
  return scan(formula, (reference) => found.push(reference)) ? found : carefully(formula);
}

// The formula with its references written differently. `change` returns the same area or text if it stays.
export function withReferences(formula: string, change: (reference: Reference) => string | undefined): string {
  let parts: string[] = [], from = 0; // which are joined, for a string made by adding keeps all its parts in memory
  const write = (reference: Reference): void => {
    const now = change(reference);
    if (now === undefined) return;
    parts.push(formula.slice(from, reference.at), now);
    from = reference.end;
  };
  if (!scan(formula, write)) {
    parts = [];
    from = 0;
    carefully(formula).forEach(write);
  }
  if (!from) return formula;
  parts.push(formula.slice(from));
  return parts.join('');
}

export function carefully(formula: string): readonly Reference[] {
  const found: Reference[] = [], hasSheets = formula.includes('!');
  for (const { type, text, at } of tokenize(formula)) {
    const prefix = hasSheets && type !== 'text' ? scanPrefix(text, 0) : undefined;
    const area = type === 'area' ? parseArea(prefix ? text.slice(prefix.end) : text) : undefined;
    if (!area && !prefix) continue;
    const behind = at + (prefix?.end ?? 0);
    found.push({ at, end: at + text.length, behind, ...(prefix && { prefix: prefix.sheet }), ...(area && { area }) });
  }
  return found;
}

// The formula with its cells in other rows and columns, as most of a hundred thousand are written anew when a row comes in: nothing is
// made for it but the text. Undefined if there is something in it that `withReferences` has to see: another sheet, whole columns or a
// range to the edge of the sheet, a cell that is gone, for which the functions give less than 0.
export function renumbered(formula: string, rowAt: (row: number) => number, columnAt: (column: number) => number): string | undefined {
  const { length } = formula;
  let parts: string[] | undefined, from = 0, second = -1; // where the other end of a range has to be
  for (let at = 0; at < length; ) {
    const code = formula.charCodeAt(at), type = code < 128 ? CLASSES[code]! : OTHER, isSecond = at === second;
    if (type === PLAIN && !isSecond) {
      at++;
      continue;
    }
    if (type <= PLAIN) {
      if (code !== QUOTE || isSecond) return undefined;
      at = formula.indexOf('"', at + 1) + 1;
      if (!at) return undefined;
      continue;
    }
    // A cell, or else `placeIn` says what it is. At the end of the text the code is NaN, which is in no class.
    const start = at, letters = type === DOLLAR ? at + 1 : at;
    let end = letters, next = formula.charCodeAt(end), column = 0, row = 0;
    for (; next >= 65 && next <= 90; next = formula.charCodeAt(++end)) column = column * 26 + next - 64;
    const lettersEnd = end, digits = next === 36 ? end + 1 : end;
    for (next = formula.charCodeAt((end = digits)); next >= 48 && next <= 57; next = formula.charCodeAt(++end)) row = row * 10 + next - 48;
    if (
      (next < 128 && CLASSES[next]! >= LETTER) || next === PARENTHESIS || next === EXCLAMATION || end - digits > 7 || row < 1 || row >= MAX_ROWS ||
      lettersEnd === letters || lettersEnd - letters > 3 || column >= MAX_COLUMNS
    ) {
      end = wordEnd(formula, start);
      next = formula.charCodeAt(end);
      if (isSecond || next === COLON || next === EXCLAMATION || placeIn(formula, start, end) !== undefined) return undefined;
      at = end;
      continue;
    }
    at = end;
    if (next === COLON) {
      if (isSecond || end + 1 >= length) return undefined;
      second = end + 1;
    }
    const newRow = rowAt(row - 1) + 1, newColumn = columnAt(column - 1) + 1;
    if (newRow === row && newColumn === column) continue;
    if (newRow < 1 || newColumn < 1 || newRow > MAX_ROWS || newColumn > MAX_COLUMNS) return undefined;
    parts ??= [];
    if (newColumn === column) parts.push(formula.slice(from, digits));
    else parts.push(formula.slice(from, letters), columnName(newColumn - 1), formula.slice(lettersEnd, digits));
    parts.push(String(newRow));
    from = end;
  }
  if (!parts) return formula;
  parts.push(formula.slice(from));
  return parts.join('');
}

// ---- the usual formulas ----

// What a character can be in a formula that is read here. Anything else is for the tokenizer.
const OTHER = 0, PLAIN = 1, LETTER = 2, DIGIT = 3, NAME = 4, DOLLAR = 5;
const CLASSES = new Uint8Array(128);
for (const [type, characters] of [
  [PLAIN, ' \t\r\n+-*/^&=<>%@(){},;:'], [LETTER, 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'],
  [DIGIT, '0123456789'], [NAME, '_.'], [DOLLAR, '$'],
] as const) for (const character of characters) CLASSES[character.charCodeAt(0)] = type;
const QUOTE = 34, APOSTROPHE = 39, COLON = 58, EXCLAMATION = 33, PARENTHESIS = 40;

// False if there is something unusual in it. Then what was found until there does not count.
function scan(formula: string, found: (reference: Reference) => void): boolean {
  const { length } = formula, hasSheets = formula.includes('!');
  for (let at = 0; at < length; ) {
    const code = formula.charCodeAt(at), type = code < 128 ? CLASSES[code]! : OTHER;
    if (type === PLAIN) {
      at++;
      continue;
    }
    if (code === QUOTE) {
      const end = formula.indexOf('"', at + 1); // a doubled one begins the next text
      if (end < 0) return false;
      at = end + 1;
      continue;
    }
    if (type === OTHER && code !== APOSTROPHE) return false;
    // A word, perhaps with the name of a sheet before it.
    let end = wordEnd(formula, at), behind = at, prefix: SheetPrefix | undefined;
    if (hasSheets && (code === APOSTROPHE || formula.charCodeAt(end) === EXCLAMATION || formula.charCodeAt(end) === COLON)) {
      const sheet = scanPrefix(formula, at);
      if (sheet) {
        prefix = sheet.sheet;
        behind = sheet.end;
        end = wordEnd(formula, behind);
      }
    }
    if (end === behind) return false;
    const from = placeIn(formula, behind, end);
    if (from === UNUSUAL || (prefix && !from && !/[A-Za-z_]/.test(formula[behind]!))) return false;
    let to: Place | undefined;
    if (formula.charCodeAt(end) === COLON) {
      if (!from) return false;
      const start = end + 1;
      end = wordEnd(formula, start);
      const second = placeIn(formula, start, end);
      if (!second || second === UNUSUAL || formula.charCodeAt(end) === COLON) return false;
      to = second;
    }
    if (from || prefix) {
      const area = from && (to ? { from, to } : { from });
      found(prefix ? { at, end, prefix, behind, ...(area && { area }) } : { at, end, behind, area: area! });
    }
    at = end;
  }
  return true;
}

function wordEnd(formula: string, at: number): number {
  for (; at < formula.length; at++) {
    const code = formula.charCodeAt(at);
    if (code > 127 || CLASSES[code]! < LETTER) break;
  }
  return at;
}

// What ends a word is of no class that is asked for in one, so nothing has to stop at the end.
const classAt = (formula: string, at: number): number | undefined => CLASSES[formula.charCodeAt(at)];

const UNUSUAL = 'unusual';

// The cell that a word names, if it is no other name, number or function.
function placeIn(formula: string, start: number, end: number): Place | typeof UNUSUAL | undefined {
  let at = start, column = 0, row = 0;
  const fixedColumn = classAt(formula, at) === DOLLAR;
  if (fixedColumn) at++;
  const letters = at;
  for (; classAt(formula, at) === LETTER; at++) column = column * 26 + (formula.charCodeAt(at) & 31);
  const fixedRow = at > letters && classAt(formula, at) === DOLLAR;
  if (fixedRow) at++;
  const digits = at;
  for (; classAt(formula, at) === DIGIT; at++) row = row * 10 + formula.charCodeAt(at) - 48;
  if (
    at === end && digits > letters && at > digits && digits - letters - (fixedRow ? 1 : 0) <= 3 && at - digits <= 7 &&
    row > 0 && row <= MAX_ROWS && column <= MAX_COLUMNS && formula.charCodeAt(end) !== PARENTHESIS
  ) return placeOf(row - 1, column - 1, fixedRow, fixedColumn);
  // A number, which is not to have a name stuck to it, or a name, which has no $.
  const first = CLASSES[formula.charCodeAt(start)]!;
  if (fixedColumn || fixedRow) return UNUSUAL;
  if (at === end) return undefined;
  if (first === DIGIT || first === NAME) {
    let others = 0;
    for (let i = start; i < end; i++) if (CLASSES[formula.charCodeAt(i)] === LETTER || formula.charCodeAt(i) === 95) others++;
    return others > 1 || (others === 1 && !/^[\d.]+[eE]\d*$/.test(formula.slice(start, end))) ? UNUSUAL : undefined;
  }
  return formula.slice(start, end).includes('$') ? UNUSUAL : undefined;
}
