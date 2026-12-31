// What the tree of a formula comes to in some place. The place, `Scope`, has the cells and knows about shapes and themes.
// There are no side effects: what a formula does when it is run (SETF, RUNADDON, OPENTEXTWIN) is not done.
import { entryOf } from '../../core/entries.ts';
import { currencyResult } from './currency.ts';
import { FUNCTIONS } from './functions.ts';
import { parseFormula, type CallNode, type CellNode, type Node, type Operator } from './parse.ts';
import { toNumber } from './units.ts';
import { booleanOf, errorOf, FormulaError, isCurrency, isPoint, numberOf, textOf, unknown, type Value } from './value.ts';

export interface Scope {
  cell(node: CellNode): Value;
  unit?(node: CellNode): string | undefined;
  color(index: number): string;            // '#RRGGBB'
  // Functions that are about shapes, pages or themes. Undefined: it is not one of them.
  call(node: CallNode): Value | undefined;
}

// Numbers are the same if they are nearly so, for lengths come from many roundings.
const NEAR = 1e-9;

function compare(operator: Operator, left: Value, right: Value): boolean {
  if (typeof left === 'string' && typeof right === 'string') {
    const order = left === right || left.toLowerCase() === right.toLowerCase() ? 0 : left.toLowerCase() < right.toLowerCase() ? -1 : 1;
    return ordered(operator, order, 0);
  }
  if (isPoint(left) && isPoint(right)) {
    const same = Math.abs(left.x - right.x) <= NEAR && Math.abs(left.y - right.y) <= NEAR;
    return operator === '<>' ? !same : same;
  }
  return ordered(operator, numberOf(left) - numberOf(right), NEAR);
}

function ordered(operator: Operator, difference: number, near: number): boolean {
  switch (operator) {
    case '=': return Math.abs(difference) <= near;
    case '<>': return Math.abs(difference) > near;
    case '<': return difference < -near;
    case '<=': return difference <= near;
    case '>': return difference > near;
    default: return difference >= -near;
  }
}

function calculate(operator: Operator, left: number, right: number): number {
  switch (operator) {
    case '+': return left + right;
    case '-': return left - right;
    case '*': return left * right;
    case '/': if (!right) throw errorOf('#DIV/0!'); return left / right;
    default: { const power = left ** right; if (!Number.isFinite(power)) throw errorOf('#NUM!'); return power; }
  }
}

const isColor = (value: Value): boolean => typeof value === 'string' && value.startsWith('#');

function operation(operator: Operator, left: Value, right: Value): Value {
  switch (operator) {
    case '&': return textOf(left) + textOf(right);
    case '+': // the cell of a color behind texts has one more than its number, and that is added to other colors as well
      if (isColor(left) && !isColor(right)) return left;
      if (isColor(right) && !isColor(left)) return right;
      break;
    case '-': case '*': case '/': case '^': break;
    default: return compare(operator, left, right);
  }
  if (isPoint(left) || isPoint(right)) {
    const [x1, y1] = isPoint(left) ? [left.x, left.y] : [numberOf(left), numberOf(left)], [x2, y2] = isPoint(right) ? [right.x, right.y] : [numberOf(right), numberOf(right)];
    return { x: calculate(operator, x1, x2), y: calculate(operator, y1, y2) };
  }
  if (operator !== '^' && (isCurrency(left) || isCurrency(right))) {
    const a = isCurrency(left) ? left : numberOf(left), b = isCurrency(right) ? right : numberOf(right);
    if (operator === '/' && !numberOf(b)) throw errorOf('#DIV/0!');
    const result = currencyResult(operator, a, b);
    if (!result) throw errorOf('#VALUE!');
    return result;
  }
  return calculate(operator, numberOf(left), numberOf(right));
}

export function evaluate(node: Node, scope: Scope): Value {
  switch (node.kind) {
    case 'value': return node.value;
    case 'cell': return scope.cell(node);
    case 'error': throw errorOf(node.code);
    case 'negative': {
      const value = evaluate(node.of, scope);
      if (isCurrency(value)) return operation('-', 0, value);
      return isPoint(value) ? { x: -value.x, y: -value.y } : -numberOf(value);
    }
    case 'operation': return operation(node.operator, evaluate(node.left, scope), evaluate(node.right, scope));
    case 'call': return call(node, scope);
  }
}

// The code of the error that something comes to, or undefined if it is none. What this library does not know may be one or
// not, so nothing can be said that depends on it.
function errorIn(node: Node | undefined, scope: Scope): string | undefined {
  if (!node) return undefined;
  try {
    evaluate(node, scope);
    return undefined;
  } catch (error) {
    if (error instanceof FormulaError && error.code) return error.code;
    throw error;
  }
}

// MS-VSDX 2.5.6.1. A Boolean argument may itself be a formula in quotes. This is how older
// stencils refer to the previous result of their own Action cell. Bound expansion of indirect
// references too, e.g. where the formula text in User.Flag says NOT(User.Flag).
let nested = 0, expanded = 0;
export function condition(value: Value, scope: Scope): boolean {
  if (typeof value !== 'string') return booleanOf(value);
  const number = toNumber(value);
  if (number !== undefined) return number !== 0;
  if (nested === 0) expanded = 0;
  if (nested >= 8 || ++expanded > 256 || value.length > 32_767) throw errorOf('#VALUE!');
  nested++;
  try {
    return booleanOf(evaluate(parseFormula(value), scope));
  } finally {
    nested--;
  }
}

function call(node: CallNode, scope: Scope): Value {
  const { name, arguments: given } = node, [first, second, third] = given;
  // Those that do not need all of their arguments
  switch (name) {
    case 'IF': {
      if (!first) throw errorOf('#VALUE!');
      const chosen = condition(evaluate(first, scope), scope) ? second : third;
      return chosen ? evaluate(chosen, scope) : 0;
    }
    case 'IFERROR':
      // Probing for the error first would evaluate a successful branch twice at every nesting level.
      try {
        return first ? evaluate(first, scope) : 0;
      } catch (error) {
        if (!(error instanceof FormulaError && error.code)) throw error;
        return second ? evaluate(second, scope) : 0;
      }
    case 'ISERROR': return errorIn(first, scope) !== undefined;
    case 'ISERR': return ![undefined, '#N/A'].includes(errorIn(first, scope));
    case 'ISERRNA': return errorIn(first, scope) === '#N/A';
    case 'ISERRVALUE': return errorIn(first, scope) === '#VALUE!';
    case 'SETATREF': return !first || (third && condition(evaluate(third, scope), scope)) ? 0 : evaluate(first, scope); // the last says that only what it does is wanted
    case 'REF': throw errorOf('#REF!');
    case 'NA': throw errorOf('#N/A');
  }
  const known = scope.call(node);
  if (known !== undefined) return known;
  const plain = node.sheet ? undefined : entryOf(FUNCTIONS, name);
  if (!plain) throw unknown();
  // Measurements come to plain numbers, but FORMAT needs the unit of the number it was given.
  let unit: string | undefined;
  if (name === 'FORMAT' || name === 'FORMATEX') {
    const measure = first?.kind === 'negative' ? first.of : first;
    if (measure?.kind === 'value') unit = measure.unit;
    else if (measure?.kind === 'cell') unit = scope.unit?.(measure);
  }
  const values = given.map((argument) => argument && evaluate(argument, scope));
  if (name === 'NOT' || name === 'AND' || name === 'OR') {
    for (const [index, value] of values.entries()) if (typeof value === 'string') values[index] = condition(value, scope);
  }
  return plain(values, scope, unit);
}
