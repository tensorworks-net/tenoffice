// What the tree of a formula comes to in some place. The place, `Scope`, has the cells and knows about shapes and themes.
// There are no side effects: what a formula does when it is run (SETF, RUNADDON, OPENTEXTWIN) is not done.
import { entryOf } from '../../core/entries.ts';
import { currencyResult } from './currency.ts';
import { FUNCTIONS } from './functions.ts';
import { parseFormula, type CallNode, type CellNode, type Node, type Operator } from './parse.ts';
import { abbreviated, toNumber, unitNamed, type ResultUnit } from './units.ts';
import { booleanOf, errorOf, FormulaError, isCurrency, isPoint, numberOf, textOf, unknown, type Value } from './value.ts';

export interface Scope {
  cell(node: CellNode, result?: ResultUnit): Value;
  displayUnit?(unit: string): string;
  example?(): string | undefined;
  color(index: number): string;            // '#RRGGBB', empty for an index outside the drawing's palette
  // Functions that are about shapes, pages or themes. Undefined: it is not one of them.
  call(node: CallNode, result?: ResultUnit): Value | undefined;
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

const isColor = (value: Value): value is string => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);

function operation(operator: Operator, left: Value, right: Value, scope: Scope): Value {
  if (typeof left === 'number' && typeof right === 'number' && (measured(operator) || operator === '^')) return calculate(operator, left, right);
  switch (operator) {
    case '&': return textOf(left) + textOf(right);
    case '+': // the cell of a color behind texts has one more than its number, and that is added to other colors as well
      if (isColor(left) && !isColor(right)) return left;
      if (isColor(right) && !isColor(left)) return right;
      break;
    case '-': case '*': case '/': case '^': break;
    case '=': case '<>': {
      // Stencils test whether a measurement is absent before using it in a
      // label. Even a measurement of zero is different from empty text.
      if (left === '' || right === '') return operator === '=' ? left === right : left !== right;
      // Data graphics compare an RGB result with a numeric indicator for
      // “no color”. Only integers can denote a palette entry.
      const color = isColor(left) ? left : isColor(right) ? right : undefined;
      const index = typeof left === 'number' ? left : typeof right === 'number' ? right : undefined;
      if (color && index !== undefined) {
        const same = Number.isInteger(index) && index >= 0 && color.toUpperCase() === scope.color(index).toUpperCase();
        return operator === '=' ? same : !same;
      }
      return compare(operator, left, right);
    }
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

// Numbers are in internal units. Keep the unit for display when requested, following the
// selected branch and the first measured operand, even when that operand is zero.
export function evaluate(node: Node, scope: Scope, result?: ResultUnit): Value {
  switch (node.kind) {
    case 'value':
      if (result) result.name = node.unit;
      return node.value;
    case 'cell': return scope.cell(node, result);
    case 'error': throw errorOf(node.code);
    case 'negative': {
      const value = evaluate(node.of, scope, result);
      if (isCurrency(value)) return operation('-', 0, value, scope);
      return isPoint(value) ? { x: -value.x, y: -value.y } : -numberOf(value);
    }
    case 'operation': {
      const { operator } = node;
      if (operator === '&') {
        if (node.left.kind !== 'operation' || node.left.operator !== '&') return asText(node.left, scope) + asText(node.right, scope);
        const { start, steps } = sequences.get(node) ?? sequence(node);
        let text = asText(start, scope);
        for (let i = steps.length - 1; i >= 0; i--) text += asText(steps[i]!.right, scope);
        return text;
      }
      // Binary Visio stores the theme's font ID as a number plus the
      // restore marker. Here that ID has already become the typeface name.
      if (operator === '+' && node.left.kind === 'call' && node.left.name === 'THEME' && node.right.kind === 'call' && node.right.name === 'THEMERESTORE') return evaluate(node.left, scope, result);
      if (node.left.kind === 'operation' && node.left.left.kind === 'operation') return series(node, scope, result);
      if (!result || !measured(operator)) return operation(operator, evaluate(node.left, scope), evaluate(node.right, scope), scope);
      const a: ResultUnit = {};
      return withUnit(node, scope, evaluate(node.left, scope, a), a, result);
    }
    case 'call': return call(node, scope, result);
  }
}

// Concatenation uses the formula spelling of a length (e.g. 300MM).
// Formatting a label with FORMAT instead uses a localized unit picture.
function asText(node: Node, scope: Scope): string {
  if (node.kind === 'value' && !node.unit) return textOf(node.value);
  const unit: ResultUnit = {}, value = evaluate(node, scope, unit);
  if (!unit.name || typeof value !== 'number') return textOf(value);
  const name = scope.displayUnit?.(unit.name) ?? unit.name, measure = unitNamed(name);
  if (measure?.dimension !== 'length') return textOf(value);
  // Older stencils save localized spellings. Keep the choice of unit
  // symbol, but always compute the number from the current measurement.
  const example = scope.example?.();
  let suffix = name;
  if (example) {
    if (name === 'IN' && /\d"/.test(example)) suffix = '"';
    else if (name === 'FT' && /\d'/.test(example)) suffix = "'";
    else if (example.includes(name + '.') && abbreviated(name, example)) suffix += '.';
  }
  return String(Number((value / measure.size).toPrecision(14))) + suffix;
}

type Step = Extract<Node, { kind: 'operation' }>;
const measured = (operator: Operator): boolean => operator === '+' || operator === '-' || operator === '*' || operator === '/';

function withUnit({ operator, right }: Step, scope: Scope, left: Value, a: ResultUnit, result: ResultUnit): Value {
  const b: ResultUnit = {}, other = evaluate(right, scope, b), value = operation(operator, left, other, scope);
  if (typeof value === 'number') {
    if (typeof left === 'string') toNumber(left, a);
    if (typeof other === 'string') toNumber(other, b);
    result.name = calculatedUnit(operator, a.name, b.name);
  }
  return value;
}

// A long sum or concatenation is a left-leaning tree, even without
// nesting in the input. A master and its copies share the same tree.
interface Series { readonly start: Node; readonly steps: readonly Step[]; readonly units: number }
const sequences = new WeakMap<Step, Series>();

function sequence(root: Step): Series {
  const steps: Step[] = [];
  let start: Node = root, units = 0;
  while (start.kind === 'operation' && (start.operator === '&') === (root.operator === '&')) {
    // A concatenation must evaluate its operands with their own units.
    if (units === steps.length && measured(start.operator)) units++;
    steps.push(start);
    start = start.left;
  }
  const series = { start, steps, units };
  sequences.set(root, series);
  return series;
}

// Read the terms in order without a call for every pending operator.
function series(root: Step, scope: Scope, result?: ResultUnit): Value {
  const saved = sequences.get(root) ?? sequence(root), { steps, start } = saved;
  const units = result ? saved.units : 0;
  let unit: ResultUnit | undefined = units === steps.length ? {} : undefined;
  let value = evaluate(start, scope, unit);
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i]!;
    if (i >= units) value = operation(step.operator, value, evaluate(step.right, scope), scope);
    else {
      const next = i ? {} : result!;
      value = withUnit(step, scope, value, unit ?? {}, next);
      unit = next;
    }
  }
  return value;
}

function calculatedUnit(operator: Operator, a?: string, b?: string): string | undefined {
  if (!a || !b) return a ?? b;
  if (operator === '+' || operator === '-') {
    if (operator === '-' && a === 'DATE' && b === 'DATE') return 'ED';
    return a === 'DL' || a === 'DP' || b === 'DATE' ? b : a;
  }
  if (b === 'PER') return a;
  if (a === 'PER') return b;
  const [base, first = '1'] = a.split('^'), second = b.split('^')[1] ?? '1';
  const power = Number(first) + (operator === '*' ? 1 : -1) * Number(second);
  return power === 0 ? undefined : power === 1 ? base : `${base}^${power}`;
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

function call(node: CallNode, scope: Scope, result?: ResultUnit): Value {
  const { name, arguments: given } = node, [first, second, third] = given;
  // Those that do not need all of their arguments
  switch (name) {
    // These arguments identify cells that trigger a recalculation. They are not
    // operands. A SHEETREF or a deleted reference is common in Relationships.
    case 'DEPENDSON': return false;
    case 'THEMERESTORE': return 0; // its argument records the old choice and is never evaluated
    case 'IF': {
      if (!first) throw errorOf('#VALUE!');
      const chosen = condition(evaluate(first, scope), scope) ? second : third;
      return chosen ? evaluate(chosen, scope, result) : 0;
    }
    case 'IFERROR':
      // Probing for the error first would evaluate a successful branch twice at every nesting level.
      try {
        return first ? evaluate(first, scope, result) : 0;
      } catch (error) {
        if (!(error instanceof FormulaError && error.code)) throw error;
        if (result) result.name = undefined;
        return second ? evaluate(second, scope, result) : 0;
      }
    case 'ISERROR': return errorIn(first, scope) !== undefined;
    case 'ISERR': return ![undefined, '#N/A'].includes(errorIn(first, scope));
    case 'ISERRNA': return errorIn(first, scope) === '#N/A';
    case 'ISERRVALUE': return errorIn(first, scope) === '#VALUE!';
    case 'SETATREF': return !first || (third && condition(evaluate(third, scope), scope)) ? 0 : evaluate(first, scope, result); // the last says that only what it does is wanted
    case 'REF': throw errorOf('#REF!');
    case 'NA': throw errorOf('#N/A');
  }
  const known = scope.call(node, result);
  if (known !== undefined) return known;
  const plain = node.sheet ? undefined : entryOf(FUNCTIONS, name);
  if (!plain) throw unknown();
  const format: ResultUnit | undefined = name === 'FORMAT' || name === 'FORMATEX' ? {} : undefined;
  const keep = format ?? (result && /^(GUARD|THEMEGUARD|SETATREFEVAL|SETATREFEXPR|ABS|INT|ROUND|TRUNC|CEILING|FLOOR|MOD|PNTX|PNTY)$/.test(name) ? result : undefined);
  const values = given.map((argument, index) => argument && (name === '_CAT' ? asText(argument, scope) : evaluate(argument, scope, index === 0 ? keep : undefined)));
  if (name === 'NOT' || name === 'AND' || name === 'OR') {
    for (const [index, value] of values.entries()) if (typeof value === 'string') values[index] = condition(value, scope);
  }
  const value = plain(values, scope, format?.name);
  if (result && name === 'INDEX' && typeof value === 'string') toNumber(value, result);
  return value;
}
