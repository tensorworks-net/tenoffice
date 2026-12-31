// Calc's CLEAN also removes DEL and Unicode unassigned code points. Excel's
// UNICHAR refuses noncharacters even though it accepts them in quoted text.
// Keep such inputs editable through an Excel save (tdf#97706).
import type { CallNode, Node } from '../formula/ast.ts';
import { tryParse } from '../formula/parse.ts';
import { constantText, print } from '../formula/print.ts';
import { type Grid, MAX_COLUMNS } from '../grid.ts';
import { rangeOf } from '../refs.ts';

function codeOf(arg: Node, grid: Grid): number | undefined {
  const hex = arg.type === 'call' && arg.name?.toUpperCase() === 'HEX2DEC' && arg.args.length === 1;
  const part = hex ? arg.args[0]! : arg;
  const value = part.type === 'area' && !part.to && !part.sheet ? grid.cell(part.from.row, part.from.column)?.value
    : part.type === 'number' || part.type === 'text' ? part.value : undefined;
  if (typeof value !== 'number' && typeof value !== 'string') return undefined;
  if (hex && !/^[0-9a-f]{1,10}$/i.test(String(value))) return undefined;
  const code = hex ? parseInt(String(value), 16) : Number(value);
  return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? code : undefined;
}

// Excel 2021 has no Unicode category predicate. Follow this input's references
// and UNICHAR calls, including inside a concatenation. Limit the work for a
// whole column or a cycle, and leave room under Excel's 64 nested calls.
function unassigned(arg: Node, grid: Grid): string[] {
  const points = new Set<string>(), seen = new Set<number>(), pending = [arg];
  let budget = 4096;
  function collect(text: string): void {
    for (const [character] of text.matchAll(/\p{Cn}/gu)) {
      if (points.size >= 32) break;
      points.add(character);
    }
  }
  function visit(part: Node): undefined {
    if (points.size >= 32) return;
    if (part.type === 'text') collect(part.value);
    if (part.type === 'array') for (const row of part.rows) for (const cell of row) if (typeof cell === 'string') collect(cell);
    if (part.type === 'call' && part.name?.toUpperCase() === 'UNICHAR' && part.args.length === 1) {
      const code = codeOf(part.args[0]!, grid);
      if (code !== undefined) collect(String.fromCodePoint(code));
    }
    if (part.type !== 'area' || part.sheet || budget <= 0) return;
    for (const [row, column, cell] of grid.cells(rangeOf(part))) {
      if (--budget < 0 || points.size >= 32) break;
      const key = row * MAX_COLUMNS + column;
      if (seen.has(key)) continue;
      seen.add(key);
      if (typeof cell.value === 'string') collect(cell.value);
      if (cell.formula) {
        const tree = tryParse(cell.formula);
        if (tree) pending.push(tree);
      }
    }
  }
  for (let i = 0; i < pending.length && points.size < 32; i++) print(pending[i]!, visit);
  return [...points].sort();
}

export const CHARACTERS = /\b(?:CLEAN|(?:UNI)?CHAR)\s*\(/i;

function callCode(name: string, arg: string, code: number): string | undefined {
  if (name !== 'UNICHAR' && name !== 'CHAR') return undefined;
  const text = String.fromCodePoint(code);
  if (code !== 0 && (name === 'CHAR' || !/\p{Noncharacter_Code_Point}/u.test(text))) return undefined;
  // Calc returns a single NUL. Excel cannot store it even in a quoted
  // formula argument, so use its visible text (empty) only on error.
  const fallback = code ? constantText(text) : `IFERROR(${name}(0),"")`;
  return `IF(${arg}=${code},${fallback},${name}(${arg}))`;
}

export function calcCharacters(formula: string, grid: Grid): string {
  if (!CHARACTERS.test(formula)) return formula;
  const tree = tryParse(formula);
  function rewrite(call: Node): string | undefined {
    if (call.type !== 'call' || call.prefix || call.args.length !== 1) return undefined;
    const arg = call.args[0]!, name = call.name?.toUpperCase();
    if (arg.type === 'missing') return undefined;
    if (name === 'CLEAN') {
      if (arg.type === 'text' && !/[\x7f\p{Cn}]/u.test(arg.value)) return undefined;
      let text = print(arg, rewrite);
      for (const point of unassigned(arg, grid)) text = `SUBSTITUTE(${text},${constantText(point)},"")`;
      return `CLEAN(SUBSTITUTE(${text},UNICHAR(127),""))`;
    }
    if (name !== 'CHAR' && name !== 'UNICHAR') return undefined;
    const code = codeOf(arg, grid);
    return code === undefined ? undefined : callCode(name, print(arg), code);
  }
  return tree ? print(tree, rewrite) : formula;
}

// OpenFormula can express the original directly. In particular, XML cannot
// store a quoted U+FFFE or U+FFFF. Undo only the exact generated IF, and
// substitutions of characters Calc's CLEAN already removes.
function originalCode(call: CallNode): string | undefined {
  const [test, , actual] = call.args;
  if (test?.type !== 'binary' || test.operator !== '=' || test.right.type !== 'number'
    || actual?.type !== 'call' || !actual.name || actual.args.length !== 1) return undefined;
  const code = test.right.value;
  if (!Number.isInteger(code) || code < 0 || code > 0x10ffff) return undefined;
  const match = callCode(actual.name, print(actual.args[0]!), code);
  return match && print({ ...call, before: '', after: '' }) === match ? print(actual) : undefined;
}

export function originalCharacters(formula: string): string {
  if (!CHARACTERS.test(formula) || !/\b(?:IF|SUBSTITUTE)\(/i.test(formula)) return formula;
  const tree = tryParse(formula);
  function original(node: Node): string | undefined {
    if (node.type !== 'call' || node.prefix) return undefined;
    if (node.name === 'IF') return originalCode(node);
    if (node.name !== 'CLEAN' || node.args.length !== 1) return undefined;
    let arg = node.args[0]!;
    while (arg.type === 'call' && arg.name === 'SUBSTITUTE' && arg.args.length === 3) {
      const [, point, replacement] = arg.args;
      if (replacement?.type !== 'text' || replacement.value !== '') break;
      if (arg === node.args[0]) {
        if (point?.type !== 'call' || print(point) !== 'UNICHAR(127)') break;
      } else if (point?.type !== 'text' || !/^\p{Cn}$/u.test(point.value)) break;
      arg = arg.args[0]!;
    }
    return arg === node.args[0] ? undefined : `CLEAN(${print(arg, original)})`;
  }
  return tree ? print(tree, original) : formula;
}
