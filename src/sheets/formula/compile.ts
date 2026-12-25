// Formulas are turned into functions once, and then called. What is compiled is relative to the formula's cell, so a
// column filled down with one formula shares one program.
//
// In a formula that is neither an array formula nor one that spills, an operator or an argument that takes one value takes
// it from a range where the range crosses the formula's row or column ("implicit intersection"). In the others it computes
// with all values. `array` says which, and arguments that take arrays switch it on for what is inside of them.
import { MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import type { DefinedName, SheetTable, Workbook } from '../model.ts';
import type { Place, SheetPrefix } from '../refs.ts';
import { type AreaNode, type BinaryOperator, type CallNode, chain, joinsPlaces, type Node, type TableNode } from './ast.ts';
import { compare, orNothing, sameText, toNumber, toText } from './coerce.ts';
import { isForeignFunction } from './functions/index.ts';
import { type At, type Definition, dereference, fewestArguments, mostArguments, type Param, paramAt, type Scope, settle } from './signature.ts';
import {
  type Area, CALC, contains, DIV0, intersect, isError, isTooMuch, Lambda, Matrix, NAME, NULL, NUM, REF, Reference, type Result, span, VALUE, type Value, zip,
} from './values.ts';

export type Run = (at: At) => Result;
// Where a place in a formula is for the cell the formula stands in; undefined if it is off the sheet.
export type Locate = (sheet: number, row: number, column: number) => readonly Area[] | undefined;

export interface Program {
  readonly run: Run;
  readonly precedents: readonly Locate[];  // the places whose values may matter
  readonly volatile: boolean;
  readonly foreign: boolean;               // it needs what is not here: functions in VBA, a database, another workbook
  readonly position: boolean;              // see `Definition.position`
  readonly functions: ReadonlySet<string>; // those it calls
}

// What the compiler asks of the workbook.
export interface Context {
  readonly workbook: Workbook;
  readonly sheetCount: number;             // without those of other workbooks
  sheetIndex(name: string, book?: string): number | undefined;
  findName(name: string, sheet: number | undefined, book?: string): { readonly definition: DefinedName; readonly node: Node } | undefined;
  findTable(name: string): { readonly sheet: number; readonly table: SheetTable; readonly area: Area } | undefined;
  tableAt(sheet: number, row: number, column: number): { readonly sheet: number; readonly table: SheetTable; readonly area: Area } | undefined;
  findFunction(name: string): Definition | undefined;
  spill(sheet: number, row: number, column: number): Area | undefined; // what the formula of a cell fills
}

// Several references where a function was called for each value of an array, as in SUBTOTAL(9,OFFSET(A1,ROW(1:9),0)).
// Seen as a matrix it has the first value of each.
class References extends Matrix {
  readonly items: readonly Result[];
  constructor(rows: number, columns: number, items: readonly Result[], at: At) {
    super(rows, columns, items.map((item) => {
      const value = dereference(item, at);
      return value instanceof Matrix ? value.at(0, 0) : value instanceof Lambda ? CALC : value;
    }));
    this.items = items;
  }
}

// Without a node: of a formula that cannot be read.
export function compile(node: Node | undefined, base: { readonly row: number; readonly column: number }, sheet: number | undefined, array: boolean, context: Context): Program {
  if (!node) return { run: constant(NAME), precedents: [], volatile: false, foreign: true, position: false, functions: new Set() };
  const compiler = new Compiler(base, sheet, context);
  let run: Run;
  try {
    if (!array) compiler.crosses(node);
    run = node.type === 'binary' && (node.operator === '+' || node.operator === '-') ? compiler.sum(node, array) : compiler.compile(node, array);
  } catch (problem) {
    if (!isTooMuch(problem)) throw problem;
    run = constant(NUM);
  }
  const { precedents, volatile, foreign, position, functions } = compiler;
  return { run, precedents, volatile: volatile && !foreign, foreign, position: position && !foreign, functions };
}

class Compiler {
  readonly precedents: Locate[] = [];
  readonly functions = new Set<string>();
  volatile = false;
  foreign = false;
  position = false;
  readonly #base: { readonly row: number; readonly column: number };
  readonly #sheet: number | undefined;
  readonly #context: Context;
  #locals: readonly string[] = [];
  readonly #names: DefinedName[] = [];     // being compiled, for names that mean themselves

  constructor(base: { readonly row: number; readonly column: number }, sheet: number | undefined, context: Context) {
    this.#base = base;
    this.#sheet = sheet;
    this.#context = context;
  }

  // The result as it is: possibly a reference.
  compile(node: Node, array: boolean): Run {
    switch (node.type) {
      case 'number': case 'text': case 'logical': return constant(node.value);
      case 'error': return constant({ error: node.value });
      case 'missing': return constant(undefined);
      case 'array': return constant(Matrix.from(node.rows));
      case 'area': return this.#area(node);
      case 'table': return this.#table(node);
      case 'name': return this.#name(node.name, node.sheet);
      case 'parentheses': return this.compile(node.inner, array);
      case 'unary': return this.#unary(node.operator, node.operand, array);
      case 'postfix': return this.#postfix(node.operator, node.operand, array);
      case 'binary': return joinsPlaces(node.operator) ? this.#references(node.operator, node.left, node.right, array) : this.#binary(node, array);
      case 'call': return this.#call(node, array);
    }
  }

  // The result as one value, or as a matrix.
  value(node: Node, array: boolean): Run {
    if (node.type === 'area' && !node.to && !node.sheet) { // by far the most common
      const locate = this.#place(node.from);
      this.precedents.push((sheet, row, column) => [locate(sheet, row, column)]);
      const row = node.from.fixedRow ? node.from.row : node.from.row - this.#base.row, fixedRow = node.from.fixedRow;
      const column = node.from.fixedColumn ? node.from.column : node.from.column - this.#base.column, fixedColumn = node.from.fixedColumn;
      return (at) => at.book.read(at.sheet, wrap(fixedRow ? row : at.row + row, MAX_ROWS), wrap(fixedColumn ? column : at.column + column, MAX_COLUMNS));
    }
    if (!array) this.crosses(node);
    const run = this.compile(node, array);
    if (node.type === 'number' || node.type === 'text' || node.type === 'logical' || node.type === 'array' || node.type === 'missing') return run;
    return array
      ? (at) => { const result = run(at); return result instanceof Reference ? dereference(result, at) : result; }
      : (at) => { const result = run(at); return result instanceof Reference ? crossing(result, at) : result; };
  }

  // If only that value of a range counts that is in the formula's row or column, the result depends on where the formula is.
  crosses(node: Node): void {
    this.position ||= this.#isRange(node);
  }
  #isRange(node: Node, depth = 0): boolean {
    switch (node.type) {
      case 'area': return node.to !== undefined;
      case 'table': return !node.parts.includes('#This Row');
      case 'binary': return joinsPlaces(node.operator);
      case 'parentheses': return this.#isRange(node.inner, depth);
      case 'call': return BRANCHES.has((node.name ?? '').toUpperCase()) && node.args.some((arg) => this.#isRange(arg, depth));
      case 'name': {
        const found = depth < 9 && node.sheet === undefined ? this.#context.findName(node.name, this.#sheet) : undefined;
        return found !== undefined && this.#isRange(found.node, depth + 1);
      }
      default: return false;
    }
  }

  // The last thing that a formula does.
  sum(node: Node & { type: 'binary' }, array: boolean): Run {
    const left = this.value(node.left, array), right = this.value(node.right, array);
    const sign = node.operator === '-' ? -1 : 1;
    return (at) => arithmetic(left(at), right(at), (a, b) => orNothing(a + sign * b, b), at);
  }

  // ---- places ----

  #place(place: Place): (sheet: number, row: number, column: number) => Area {
    const { fixedRow, fixedColumn } = place;
    const row = fixedRow ? place.row : place.row - this.#base.row, column = fixedColumn ? place.column : place.column - this.#base.column;
    return (sheet, atRow, atColumn) => {
      const top = wrap(fixedRow ? row : atRow + row, MAX_ROWS), left = wrap(fixedColumn ? column : atColumn + column, MAX_COLUMNS);
      return { sheet, top, left, bottom: top, right: left };
    };
  }

  // `matters`: what is in the cells, not only where they are.
  #area(node: AreaNode, matters = true): Run {
    const from = this.#place(node.from), to = node.to && this.#place(node.to);
    const whole = node.whole;
    const sheets = this.#sheets(node.sheet);
    if (sheets === null) {
      this.foreign ||= node.sheet?.book !== undefined;
      return constant(REF);
    }
    const locate = (sheet: number, row: number, column: number): Area => {
      const first = from(sheet, row, column);
      if (!to) return first;
      const area = span(first, to(sheet, row, column));
      return whole === 'rows' ? { ...area, left: 0, right: MAX_COLUMNS - 1 } : whole === 'columns' ? { ...area, top: 0, bottom: MAX_ROWS - 1 } : area;
    };
    const all: Locate = sheets ? (_, row, column) => sheets.map((sheet) => locate(sheet, row, column)) : (sheet, row, column) => [locate(sheet, row, column)];
    if (matters) this.precedents.push(all);
    return (at) => new Reference(all(at.sheet, at.row, at.column)!);
  }

  // undefined: the sheet the formula is on. null: there is no such sheet.
  #sheets(prefix: SheetPrefix | undefined): readonly number[] | undefined | null {
    if (!prefix || (prefix.sheet === undefined && prefix.book === undefined)) return undefined;
    const first = this.#context.sheetIndex(prefix.sheet ?? '', prefix.book);
    if (first === undefined) return null;
    if (prefix.last === undefined) return [first];
    const last = this.#context.sheetIndex(prefix.last, prefix.book);
    if (last === undefined) return null;
    return Array.from({ length: Math.abs(last - first) + 1 }, (_, i) => Math.min(first, last) + i);
  }

  #table(node: TableNode): Run {
    const named = node.table === undefined ? undefined : this.#context.findTable(node.table);
    if (node.table !== undefined && !named) return constant(REF);
    const locate: Locate = (sheet, row, column) => {
      const found = named ?? this.#context.tableAt(sheet, row, column);
      const area = found && tableArea(node, found.table, found.area, row);
      return area && [area];
    };
    this.precedents.push(locate);
    const thisRow = node.parts.includes('#This Row');
    return (at) => {
      const areas = locate(at.sheet, at.row, at.column);
      return areas ? new Reference(areas) : thisRow ? VALUE : REF;
    };
  }

  // ---- names ----

  #name(name: string, prefix?: SheetPrefix): Run {
    if (!prefix) {
      const local = this.#locals.find((other) => sameText(other, name));
      if (local !== undefined) return (at) => lookUp(at.scope, local);
    }
    const sheet = prefix?.sheet === undefined ? this.#sheet : this.#context.sheetIndex(prefix.sheet, prefix.book);
    const found = this.#context.findName(name, sheet, prefix?.book);
    if (!found) {
      if (prefix) {
        this.foreign ||= prefix.book !== undefined;
        return constant(prefix.sheet !== undefined && sheet === undefined ? REF : NAME);
      }
      if (this.#context.findTable(name)) return this.#table({ type: 'table', table: name, parts: [] });
      const definition = this.#context.findFunction(name);
      this.functions.add(name.toUpperCase());
      this.foreign ||= isForeignFunction(name);
      return definition ? this.#functionItself(definition) : constant(NAME);
    }
    const { definition, node } = found;
    const programs = this.#names;
    if (programs.includes(definition)) { // it calls itself: a recursive LAMBDA
      let own: Run | undefined;
      return (at) => (own ??= compile(node, { row: 0, column: 0 }, sheet, true, this.#context).run)(at);
    }
    programs.push(definition);
    const inner = new Compiler({ row: 0, column: 0 }, sheet, this.#context);
    inner.#names.push(...programs);
    const run = inner.compile(node, true);
    programs.pop();
    this.#include(inner);
    return (at) => run(at);
  }

  // BYROW(A1:C9,SUM) is short for BYROW(A1:C9,LAMBDA(x,SUM(x))).
  #functionItself(definition: Definition): Run {
    this.volatile ||= definition.volatile === true;
    this.position ||= definition.position === true;
    return (at) => new Lambda(fewestArguments(definition), mostArguments(definition), (values) => {
      const params = values.map((_, i) => paramAt(definition, i));
      const args = values.map((value, i): Run => constant(params[i]!.takes === 'value' && value instanceof Reference ? dereference(value, at) : value));
      return caller(definition, params, args)(at);
    });
  }

  #include(inner: Compiler): void {
    this.precedents.push(...inner.precedents);
    for (const name of inner.functions) this.functions.add(name);
    this.volatile ||= inner.volatile;
    this.foreign ||= inner.foreign;
    this.position ||= inner.position;
  }

  // ---- operators ----

  #unary(operator: '-' | '+' | '@', operand: Node, array: boolean): Run {
    if (operator === '+') return this.compile(operand, array);
    if (operator === '@') {
      this.crosses(operand);
      const run = this.compile(operand, true); // the first of all values, unless they are in a range
      return (at) => {
        const result = run({ ...at, array: true });
        return result instanceof Reference ? crossing(result, at) : result instanceof Matrix ? result.at(0, 0) : result;
      };
    }
    const run = this.value(operand, array);
    const negate = (value: Value, date1904: boolean): Value => {
      const number = toNumber(value, date1904);
      return typeof number === 'number' ? 0 - number : number;
    };
    return (at) => each(run(at), (value) => negate(value, at.book.date1904));
  }

  #postfix(operator: '%' | '#', operand: Node, array: boolean): Run {
    if (operator === '#') {
      const run = this.compile(operand, array);
      return (at) => {
        const result = run(at);
        if (!(result instanceof Reference)) return isError(result) ? result : REF;
        const [cell] = result.areas;
        at.book.read(cell!.sheet, cell!.top, cell!.left); // so that it has been calculated
        const area = this.#context.spill(cell!.sheet, cell!.top, cell!.left);
        return area ? new Reference([area]) : REF;
      };
    }
    const run = this.value(operand, array);
    return (at) => each(run(at), (value) => {
      const number = toNumber(value, at.book.date1904);
      return typeof number === 'number' ? number / 100 : number;
    });
  }

  #binary(node: Node & { type: 'binary' }, array: boolean): Run {
    const { first, operations } = chain(node, ({ operator }) => !joinsPlaces(operator));
    const start = this.value(first, array);
    const steps = operations.map(({ operator, right }) => this.#operation(operator, this.value(right, array)));
    const [only] = steps;
    if (steps.length === 1) return (at) => only!(start(at), at);
    return (at) => {
      let result = start(at);
      for (const step of steps) result = step(result, at);
      return result;
    };
  }

  #operation(operator: BinaryOperator, right: Run): (left: Result, at: At) => Result {
    const calculate = ARITHMETIC[operator];
    if (calculate) return (left, at) => arithmetic(left, right(at), calculate, at);
    if (operator === '&') {
      return (left, at) => combine(left, right(at), (a, b) => {
        const first = toText(a), second = toText(b);
        return typeof first !== 'string' ? first : typeof second !== 'string' ? second : first + second;
      });
    }
    const test = COMPARISONS[operator]!;
    return (left, at) => combine(left, right(at), (a, b) => (isError(a) ? a : isError(b) ? b : test(compare(a, b))));
  }

  #references(operator: ':' | ' ' | ',', leftNode: Node, rightNode: Node, array: boolean): Run {
    const count = this.precedents.length;
    const left = this.compile(leftNode, array), right = this.compile(rightNode, array);
    if (operator === ':') { // what lies between the two matters as well
      const ends = this.precedents.slice(count);
      this.precedents.push((sheet, row, column) => {
        const areas = ends.flatMap((locate) => locate(sheet, row, column) ?? []);
        return areas.length ? [areas.reduce((a, b) => (a.sheet === b.sheet ? span(a, b) : a))] : undefined;
      });
    }
    return (at) => {
      const a = left(at), b = right(at);
      if (!(a instanceof Reference)) return isError(a) ? a : VALUE;
      if (!(b instanceof Reference)) return isError(b) ? b : VALUE;
      if (operator !== ':' && a.areas.some((area) => area.sheet !== b.areas[0]!.sheet)) return VALUE;
      if (operator === ',') return new Reference([...a.areas, ...b.areas]);
      if (operator === ':') {
        const sheet = a.areas[0]!.sheet;
        // The second place of Sheet2!A1:INDEX(…) may have been found on the formula's own sheet.
        return new Reference([[...a.areas, ...b.areas].map((area) => ({ ...area, sheet })).reduce(span)]);
      }
      const common = a.areas.flatMap((one) => b.areas.flatMap((other) => intersect(one, other) ?? []));
      return common.length ? new Reference(common) : NULL;
    };
  }

  // ---- calls ----

  // `builtin`: also if the name has another meaning here.
  #call(node: CallNode, array: boolean, builtin = false): Run {
    const name = node.name?.toUpperCase();
    if (name === undefined) return this.#apply(this.compile(node.callee!, array), node.args, array);
    if (name === 'LET') return this.#let(node.args, array);
    if (name === 'LAMBDA') return this.#lambda(node.args, array);
    if (name === 'ANCHORARRAY' && node.args.length === 1) return this.#postfix('#', node.args[0]!, array); // as files write A1#
    if (name === 'SINGLE' && node.args.length === 1) return this.#unary('@', node.args[0]!, array);
    if (!builtin && this.#locals.some((local) => sameText(local, name))) {
      const local = this.#name(name), apply = this.#apply(local, node.args, array);
      if (!this.#context.findFunction(name)) return apply;
      const own = this.#call(node, array, true); // LAMBDA(sqrt,SQRT(sqrt))
      return (at) => (local(at) instanceof Lambda ? apply(at) : own(at));
    }
    this.functions.add(name);
    const definition = this.#context.findFunction(name);
    if (!definition && this.#context.findName(name, this.#sheet)) return this.#apply(this.#name(name), node.args, array);
    this.foreign ||= isForeignFunction(name);
    if (!definition) {
      for (const arg of node.args) this.compile(arg, true); // to know what it uses
      return constant(NAME);
    }
    if (node.args.length < fewestArguments(definition) || node.args.length > mostArguments(definition)) return constant(VALUE);
    this.volatile ||= definition.volatile === true;
    this.position ||= definition.position === true;
    const { reaches } = definition, places: (readonly Locate[])[] = [];
    const params = node.args.map((_, i) => paramAt(definition, i));
    const args = node.args.map((arg, i) => {
      const { takes, place } = params[i]!, count = this.precedents.length;
      if (place && arg.type === 'area') return this.#area(arg, false);
      const run = takes === 'value' ? this.value(arg, array) : this.compile(arg, array || takes === 'array');
      if (reaches) places[i] = this.precedents.slice(count);
      return run;
    });
    if (reaches) {
      const { workbook } = this.#context; // as it is now: once it has changed, it is still asked what was used before
      this.precedents.push((sheet, row, column) => reaches(places.map((list) => list.flatMap((locate) => locate(sheet, row, column) ?? [])), workbook)
        .filter((area) => !contains(area, sheet, row, column)));
    }
    return caller(definition, params, args);
  }

  #apply(callee: Run, argNodes: readonly Node[], array: boolean): Run {
    const args = argNodes.map((arg) => this.compile(arg, array));
    return (at) => {
      const target = callee(at);
      if (target instanceof Lambda) return target.call(args.map((arg) => arg(at)));
      return isError(target) ? target : REF;
    };
  }

  // Compiles with some more names known.
  #within<T>(names: readonly string[], work: () => T): T {
    const outer = this.#locals;
    this.#locals = [...names, ...outer];
    const result = work();
    this.#locals = outer;
    return result;
  }

  #let(args: readonly Node[], array: boolean): Run {
    if (args.length < 3 || args.length % 2 === 0) return constant(VALUE);
    const names: string[] = [], values: Run[] = [];
    for (let i = 0; i < args.length - 1; i += 2) {
      const name = args[i]!;
      if (name.type !== 'name') return constant(NAME);
      values.push(this.#within(names, () => this.compile(args[i + 1]!, array)));
      names.unshift(name.name);
    }
    const body = this.#within(names, () => this.compile(args.at(-1)!, array));
    const order = names.toReversed();
    return (at) => {
      let inner = at;
      for (let i = 0; i < order.length; i++) inner = define(inner, order[i]!, values[i]!(inner));
      return body(inner);
    };
  }

  #lambda(args: readonly Node[], array: boolean): Run {
    const names: string[] = [];
    let optional = 0;
    for (const arg of args.slice(0, -1)) {
      if (arg.type === 'name') {
        names.push(arg.name);
        if (/^_xlop\.$/i.test(arg.prefix ?? '')) optional++;
      }
      else if (arg.type === 'table' && arg.table === undefined && arg.from !== undefined) { // LAMBDA(x,[y],…)
        names.push(arg.from);
        optional++;
      } else return constant(VALUE);
    }
    if (!args.length) return constant(VALUE);
    const body = this.#within(names, () => this.compile(args.at(-1)!, array));
    return (at) => new Lambda(names.length - optional, names.length, (values) => {
      let inner = at;
      for (let i = 0; i < names.length; i++) inner = define(inner, names[i]!, values[i]);
      return body(inner);
    });
  }
}

const constant = (value: Result): Run => () => value;
const wrap = (index: number, size: number): number => (index < 0 ? index + size : index >= size ? index - size : index);
const define = (at: At, name: string, value: Result): At => ({ ...at, scope: { name, value, ...(at.scope ? { outer: at.scope } : {}) } });

function lookUp(scope: Scope | undefined, name: string): Result {
  for (; scope; scope = scope.outer) if (scope.name === name) return scope.value;
  return NAME;
}

// The value of a range where it crosses the formula's row or column, or both if it has several of both.
export function crossing(result: Reference, at: At): Value {
  const [area] = result.areas;
  if (!area || result.areas.length > 1) return VALUE;
  const row = area.top === area.bottom ? area.top : at.row, column = area.left === area.right ? area.left : at.column;
  return contains(area, area.sheet, row, column) ? at.book.read(area.sheet, row, column) : VALUE;
}

const BRANCHES = new Set(['IF', 'IFS', 'IFERROR', 'IFNA', 'CHOOSE', 'SWITCH']); // they give a range as it is

const ARITHMETIC: Partial<Record<BinaryOperator, (a: number, b: number) => Value>> = {
  '+': (a, b) => a + b,
  '-': (a, b) => a - b,
  '*': (a, b) => a * b,
  '/': (a, b) => (b === 0 ? DIV0 : a / b),
  '^': power,
};
export function power(a: number, b: number): Value {
  if (a === 0 && b <= 0) return b === 0 ? NUM : DIV0;
  const result = a ** b;
  if (Number.isNaN(result) && a < 0) {     // of the roots of negative numbers there are only the odd ones: (-8)^(1/3)
    const root = Math.round(1 / b);
    return root % 2 && Math.abs(1 / b - root) < 1e-9 ? -((-a) ** b) : NUM;
  }
  return b < 0 && !Number.isFinite(result) ? DIV0 : result;
}

const COMPARISONS: Partial<Record<BinaryOperator, (order: number) => boolean>> = {
  '=': (order) => order === 0,
  '<>': (order) => order !== 0,
  '<': (order) => order < 0,
  '<=': (order) => order <= 0,
  '>': (order) => order > 0,
  '>=': (order) => order >= 0,
};

function each(result: Result, change: (value: Value) => Value): Result {
  if (result instanceof Matrix) return result.map(change);
  return result instanceof Lambda ? CALC : change((result as Value | undefined) ?? null);
}

function combine(a: Result, b: Result, change: (a: Value, b: Value) => Value): Result {
  if (a instanceof Matrix || b instanceof Matrix) {
    if (a instanceof Lambda || b instanceof Lambda) return CALC;
    return zip([asMatrix(a), asMatrix(b)], ([x, y]) => change(x!, y!));
  }
  if (a instanceof Lambda || b instanceof Lambda) return CALC;
  return change((a as Value | undefined) ?? null, (b as Value | undefined) ?? null);
}
const asMatrix = (result: Result): Matrix => (result instanceof Matrix ? result : new Matrix(1, 1, [(result as Value | undefined) ?? null]));

function arithmetic(a: Result, b: Result, calculate: (a: number, b: number) => Value, at: At): Result {
  if (typeof a === 'number' && typeof b === 'number') return settle(calculate(a, b));
  return combine(a, b, (x, y) => {
    const left = toNumber(x, at.book.date1904);
    if (typeof left !== 'number') return left;
    const right = toNumber(y, at.book.date1904);
    return typeof right === 'number' ? (settle(calculate(left, right)) as Value) : right;
  });
}

// ---- calling ----

function caller(definition: Definition, params: readonly Param<unknown>[], args: readonly Run[]): Run {
  const run = definition.run as (...values: unknown[]) => Result;
  const wantsAt = definition.wantsAt === true;
  const count = args.length;

  // `results` are the arguments as they came. One value each by now.
  const call = (results: readonly Result[], at: At): Result => {
    const values = new Array<unknown>(count);
    for (let i = 0; i < count; i++) {
      const param = params[i]!;
      if (param.takes === 'lazy') values[i] = () => args[i]!(at);
      else if (results[i] === undefined && param.emptyIsAbsent) values[i] = undefined;
      else {
        const value = param.convert(results[i], at);
        if (!param.errors && isError(value)) return value;
        values[i] = value;
      }
    }
    return settle(wantsAt ? run(at, ...values) : run(...values));
  };

  return (at) => {
    const results = new Array<Result>(count);
    let several = false;
    for (let i = 0; i < count; i++) {
      const param = params[i]!;
      if (param.takes === 'lazy') continue;
      const result = (results[i] = args[i]!(at));
      if (result instanceof Matrix && ((param.takes === 'value' && !param.whole) || result instanceof References)) several = true;
    }
    return several ? callForEach(params, results, call, at) : call(results, at);
  };
}

// Calls a function that takes one value for each value of the arrays it was given.
function callForEach(params: readonly Param<unknown>[], results: readonly Result[], call: (results: readonly Result[], at: At) => Result, at: At): Result {
  const lifted = results.map((result, i) => {
    if (!(result instanceof Matrix) || params[i]!.whole) return undefined;
    return params[i]!.takes === 'value' || result instanceof References ? result : undefined;
  });
  const matrices = lifted.filter((matrix) => matrix !== undefined);
  let references: Result[] | undefined;
  const [first] = matrices;
  if (matrices.length === 1 && !(first instanceof References)) { // computes only once with all that is beyond the used cells
    const items: Result[] = [];
    let special = false;
    const result = first!.map((value) => {
      const item = call(results.map((other, i) => (lifted[i] ? value : other)), at);
      items.push(item);
      if (item instanceof Reference) special = true;
      return one(item, at);
    });
    return special && result.isFull ? new References(result.rows, result.columns, items, at) : result;
  }
  const rows = Math.max(...matrices.map((matrix) => matrix.rows)), columns = Math.max(...matrices.map((matrix) => matrix.columns));
  const height = matrices.every((matrix) => matrix.rows === rows || matrix.rows === 1) ? Math.max(...matrices.map((matrix) => matrix.height)) : rows;
  const width = matrices.every((matrix) => matrix.columns === columns || matrix.columns === 1) ? Math.max(...matrices.map((matrix) => matrix.width)) : columns;
  const callAt = (row: number, column: number): Result => call(results.map((other, i) => {
    const matrix = lifted[i];
    if (!matrix) return other;
    if (matrix instanceof References && params[i]!.takes !== 'value') {
      return matrix.items[(matrix.rows === 1 ? 0 : row) * matrix.columns + (matrix.columns === 1 ? 0 : column)] ?? REF;
    }
    return matrix.spread(row, column);
  }), at);
  const values: Value[] = [];
  const items: Result[] = [];
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const item = callAt(row, column);
      if (item instanceof Reference) references = items;
      items.push(item);
      values.push(one(item, at));
    }
  }
  if (height === rows && width === columns) return references ? new References(rows, columns, items, at) : new Matrix(rows, columns, values);
  return new Matrix(rows, columns, values, height, width, one(callAt(rows - 1, columns - 1), at));
}

// An array cannot hold arrays: of one inside another, the first value stays.
function one(result: Result, at: At): Value {
  const value = dereference(result, at);
  return value instanceof Matrix ? value.at(0, 0) : value instanceof Lambda ? CALC : value;
}

// ---- tables ----

export function tableArea(node: TableNode, table: SheetTable, area: Area, row: number): Area | undefined {
  const header = table.header === false ? 0 : 1, totals = table.totals ? 1 : 0;
  let { left, right } = area;
  if (node.from !== undefined) {
    const from = columnOf(table, node.from), to = node.to === undefined ? from : columnOf(table, node.to);
    if (from < 0 || to < 0) return undefined;
    left = area.left + Math.min(from, to);
    right = area.left + Math.max(from, to);
  }
  const first = area.top + header, last = area.bottom - totals;
  const has = (part: string) => node.parts.includes(part as never);
  if (has('#This Row')) return row >= first && row <= last ? { sheet: area.sheet, top: row, bottom: row, left, right } : undefined;
  const top = has('#All') || has('#Headers') ? area.top : has('#Totals') && !has('#Data') ? area.bottom : first;
  const bottom = has('#All') || has('#Totals') ? area.bottom : has('#Headers') && !has('#Data') ? area.top : last;
  // Together with the data, headers or totals may be missing.
  if ((!has('#Data') && ((has('#Headers') && !header) || (has('#Totals') && !totals))) || top > bottom) return undefined;
  return { sheet: area.sheet, top, bottom, left, right };
}
const columnOf = (table: SheetTable, name: string): number => table.columns.findIndex((column) => sameText(column.name, name));
