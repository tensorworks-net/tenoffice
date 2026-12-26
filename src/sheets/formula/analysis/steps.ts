// How a formula comes to its result, one part after the other: what Excel shows as "Evaluate Formula".
import { areaName, areaOf } from '../../refs.ts';
import { type CallNode, chain, joinsPlaces, type Node } from '../ast.ts';
import type { Calculation, CellAddress } from '../calculation.ts';
import { numberText, same, toLogical, toNumber } from '../coerce.ts';
import { tryParse } from '../parse.ts';
import { constantText, print } from '../print.ts';
import { mostArguments, paramAt } from '../signature.ts';
import { type Area, isCell, isError, Matrix, Reference, type Value } from '../values.ts';

export interface Step {
  readonly text: string;                   // the formula as far as it is worked out, without '='
  readonly from: number;                   // the part of the text that is worked out next
  readonly to: number;
  readonly result: string;                 // what it gives: in the last step, the result of the formula
  readonly cell?: CellAddress;             // the part is a cell with a formula, whose own steps may be of interest
}

const MOST_SHOWN = 200;                    // values of an array
const START = '\uE000', END = '\uE001';    // around the part

type Result = Value | Matrix | Reference;

// One by one, as formulas may have thousands of parts. The calculation should be done.
export function* stepsOf(calculation: Calculation, cell: CellAddress): Generator<Step, void> {
  const formula = calculation.formulaIn(cell.sheet, cell.row, cell.column);
  if (!formula || formula.table) return;
  const at: CellAddress = { sheet: formula.sheet, row: formula.row, column: formula.column }, text = calculation.formulaAt(at.sheet, at.row, at.column) ?? '', root = tryParse(text);
  // What is not calculated here has the result that the file has.
  if (!root || formula.program?.foreign) yield { text, from: 0, to: text.length, result: shown(calculation.value(at.sheet, at.row, at.column) ?? null) };
  else yield* new Stepper(calculation, at, root).reduce(root, formula.kind !== 'cell', false);
}

class Stepper {
  readonly #calculation: Calculation;
  readonly #at: CellAddress;
  readonly #root: Node;
  readonly #done = new Map<Node, string>(); // what stands for a part by now

  constructor(calculation: Calculation, at: CellAddress, root: Node) {
    this.#calculation = calculation;
    this.#at = at;
    this.#root = root;
  }

  // `asPlace`: a function takes it that wants the range, not what is in it.
  *reduce(node: Node, array: boolean, asPlace: boolean): Generator<Step, Result> {
    switch (node.type) {
      case 'number': case 'text': case 'logical': return node.value;
      case 'error': return { error: node.value };
      case 'missing': return null;
      case 'array': return Matrix.from(node.rows);
      case 'area': case 'table': return asPlace ? this.#calculation.resultOf(node, this.#at, array, true) : yield* this.#step(node, array, false);
      case 'name': return yield* this.#step(node, array, asPlace);
      case 'parentheses': {
        const result = yield* this.reduce(node.inner, array, asPlace), text = this.#done.get(node.inner);
        if (text !== undefined) this.#done.set(node, text);
        return result;
      }
      case 'unary':
        if (node.operand.type === 'number') return node.operator === '-' ? -node.operand.value : node.operand.value;
        if (node.operator !== '@') yield* this.reduce(node.operand, array, false);
        return yield* this.#step(node, array, asPlace);
      case 'postfix':
        if (node.operator === '%') yield* this.reduce(node.operand, array, false);
        return yield* this.#step(node, array, asPlace);
      case 'binary': {
        if (joinsPlaces(node.operator)) return asPlace ? this.#calculation.resultOf(node, this.#at, array, true) : yield* this.#step(node, array, false);
        const { first, operations } = chain(node, ({ operator }) => !joinsPlaces(operator));
        let result = yield* this.reduce(first, array, false);
        for (const operation of operations) {
          yield* this.reduce(operation.right, array, false);
          result = yield* this.#step(operation, array, false);
        }
        return result;
      }
      case 'call':
        yield* this.#arguments(node, array, asPlace);
        return yield* this.#step(node, array, asPlace);
    }
  }

  // What is inside of a LET or a LAMBDA has no value of its own.
  *#arguments({ name = '', args }: CallNode, array: boolean, asPlace: boolean): Generator<Step, void> {
    const known = name.toUpperCase(), definition = known === 'LET' || known === 'LAMBDA' ? undefined : this.#calculation.findFunction(known);
    if (!definition || args.length > mostArguments(definition)) return;
    if (args.some((_, i) => paramAt(definition, i).takes === 'lazy')) return yield* this.#branch(known, args, array, asPlace);
    for (const [i, arg] of args.entries()) {
      const { takes } = paramAt(definition, i);
      yield* this.reduce(arg, array || takes === 'array', takes !== 'value');
    }
  }

  // Functions that calculate only the argument they need. With an array each value could take another one: these are left.
  *#branch(name: string, args: readonly Node[], array: boolean, asPlace: boolean): Generator<Step, void> {
    const valueOf = (i: number) => this.reduce(args[i]!, array, false);
    const take = (i: number) => (args[i] ? this.reduce(args[i], array, asPlace) : NOTHING);
    const first = yield* valueOf(0);
    switch (name) {
      case 'IF': {
        const test = truth(first);
        if (test !== undefined) yield* take(test ? 1 : 2);
        return;
      }
      case 'IFERROR': case 'IFNA':
        if (isError(first) && (name === 'IFERROR' || first.error === '#N/A')) yield* take(1);
        return;
      case 'CHOOSE': {
        const index = first instanceof Matrix || first instanceof Reference ? NaN : toNumber(first);
        if (typeof index === 'number' && index >= 1) yield* take(Math.trunc(index));
        return;
      }
      case 'IFS':
        for (let i = 0, test = truth(first); test !== undefined; test = truth(yield* valueOf(i))) {
          if (test) return void (yield* take(i + 1));
          i += 2;
          if (i >= args.length) return;
        }
        return;
      case 'SWITCH':
        if (first instanceof Matrix || first instanceof Reference) return;
        for (let i = 1; i + 1 < args.length; i += 2) {
          const other = yield* valueOf(i);
          if (!(other instanceof Matrix || other instanceof Reference) && same(first, other)) return void (yield* take(i + 1));
        }
        if (args.length % 2 === 0) yield* take(args.length - 1);
    }
  }

  *#step(node: Node, array: boolean, asPlace: boolean): Generator<Step, Result> {
    // What the last operation leaves of nearly nothing is 0, but not what one before it does.
    const part: Node = node === this.#root ? node : { type: 'parentheses', inner: node };
    const result = this.#calculation.resultOf(part, this.#at, array, asPlace), text = result instanceof Reference ? result.areas.map((area) => this.#nameOf(area)).join(',') : shown(result);
    const all = print(this.#root, (one) => (one === node ? START + print({ ...node, before: '', after: '' }, (inner) => this.#done.get(inner)) + END : this.#done.get(one)));
    const from = all.indexOf(START), to = all.indexOf(END) - 1, cell = this.#cellIn(node);
    if (from >= 0) yield { text: all.replace(START, '').replace(END, ''), from, to, result: text, ...(cell && { cell }) };
    this.#done.set(node, text);
    return result;
  }

  // The cell that a part is, if it has a formula.
  #cellIn(node: Node): CellAddress | undefined {
    if (node.type !== 'area' && node.type !== 'name') return undefined;
    const place = this.#calculation.resultOf(node, this.#at, true, true), [area] = place instanceof Reference ? place.areas : [];
    return area && isCell(area) && this.#calculation.formulaAt(area.sheet, area.top, area.left) !== undefined ? { sheet: area.sheet, row: area.top, column: area.left } : undefined;
  }

  #nameOf(area: Area): string {
    const sheet = area.sheet === this.#at.sheet ? undefined : this.#calculation.workbook.sheets[area.sheet]?.name;
    return areaName(areaOf(area, true, sheet === undefined ? undefined : { sheet }));
  }
}

const NOTHING: readonly Step[] = [];
const truth = (result: Result): boolean | undefined => {
  const value = result instanceof Matrix || result instanceof Reference ? undefined : toLogical(result);
  return typeof value === 'boolean' ? value : undefined;
};

// A result as it stands in a formula.
function shown(result: Value | Matrix): string {
  if (!(result instanceof Matrix)) return constant(result);
  const { height, width } = result, rows = Array.from({ length: Math.min(height, Math.ceil(MOST_SHOWN / Math.max(1, width))) }, (_, row) => Array.from({ length: Math.min(width, MOST_SHOWN) }, (_cell, column) => constant(result.at(row, column))).join(','));
  return `{${rows.join(';')}${rows.length < height || width > MOST_SHOWN || !result.isFull ? ';…' : ''}}`;
}
const constant = (value: Value): string => (value === null ? '0' : typeof value === 'number' ? numberText(value) : constantText(value));
