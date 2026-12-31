// Formulas are turned into functions once, and then called. What is compiled is relative to the formula's cell, so a
// column filled down with one formula shares one program.
//
// In a formula that is neither an array formula nor one that spills, an operator or an argument that takes one value takes
// it from a range where the range crosses the formula's row or column ("implicit intersection"). In the others it computes
// with all values. `array` says which, and arguments that take arrays switch it on for what is inside of them.
import { MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import type { DefinedName, Workbook } from '../model.ts';
import { type Place, type SheetPrefix, without } from '../refs.ts';
import { type AreaNode, type BinaryOperator, type CallNode, chain, joinsPlaces, type Node, type TableNode } from './ast.ts';
import { caller, type Run } from './call.ts';
import { compare, orNothing, sameText, toNumber, toText } from './coerce.ts';
import type { Directory } from './directory.ts';
import { isForeignFunction } from './functions/index.ts';
import { ARITHMETIC, arithmetic, combine, COMPARISONS, crossing, each } from './operators.ts';
import { type At, BRANCHES, closedBook, type Definition, dereference, fewestArguments, mostArguments, paramAt, type Scope } from './signature.ts';
import { tableArea } from './table-area.ts';
import { type Area, contains, intersect, isCell, isError, isTooMuch, Lambda, Matrix, NAME, NULL, NUM, REF, Reference, type Result, span, VALUE, type Value } from './values.ts';

// All of an area but one cell.
const around = (area: Area, row: number, column: number): Area[] =>
  without(area, { top: row, left: column, bottom: row, right: column }).map((range) => ({ sheet: area.sheet, ...range }));

// Where a place in a formula is for the cell the formula stands in; undefined if it is off the sheet.
export type Locate = (sheet: number, row: number, column: number) => readonly Area[] | undefined;

// A place that a formula names. What is not fixed is how far it is from the formula's cell. Without a sheet it is on the formula's.
export interface Spot {
  readonly sheet: number | undefined;
  readonly from: Place;
  readonly to: Place | undefined;
  readonly whole: 'rows' | 'columns' | undefined;
}

export interface Program {
  readonly run: Run;
  readonly precedents: readonly Locate[];  // the places whose values may matter
  readonly spots: readonly Spot[];         // all that are named, also where only the place matters
  readonly loose: boolean;                 // `precedents` has some that follow from more than `spots`
  readonly named: boolean;                 // what it does depends on names, tables or the workbook as they were when it was compiled
  readonly lost: boolean;                  // there is a #REF! in it
  readonly everywhere: boolean;            // it means the same from whatever cell
  readonly volatile: boolean;
  readonly foreign: boolean;               // it needs what is not here: functions in VBA, a database, another workbook
  readonly position: boolean;              // see `Definition.position`
  readonly functions: ReadonlySet<string>; // those it calls
}

// What the compiler asks of the workbook.
export interface Context {
  readonly workbook: Workbook;
  readonly directory: Pick<Directory, 'hasSheetNames' | 'sheetIndex' | 'findName' | 'findTable' | 'tableAt'>;
  findFunction(name: string): Definition | undefined;
  spill(sheet: number, row: number, column: number): Area | undefined; // what the formula of a cell fills
}

// `base`: the cell that relative places are seen from. Without one all places are those that they name, as if each had its $.
// Without a node: of a formula that cannot be read.
export function compile(node: Node | undefined, base: Base | undefined, sheet: number | undefined, array: boolean, context: Context): Program {
  if (!node) return { ...EMPTY, run: constant(NAME), foreign: true, everywhere: !base };
  const compiler = new Compiler(base, sheet, context, !array && context.workbook.dialect !== 'opendocument');
  let run: Run;
  try {
    if (!array) compiler.crosses(node);
    run = node.type === 'binary' && (node.operator === '+' || node.operator === '-') ? compiler.sum(node, array) : compiler.compile(node, array);
  } catch (problem) {
    if (!isTooMuch(problem)) throw problem;
    run = constant(NUM);
  }
  const { precedents, spots, loose, named, lost, volatile, foreign, position, functions } = compiler;
  return { run, precedents, spots, loose, named, lost, everywhere: !base, volatile: volatile && !foreign, foreign, position: position && !foreign, functions };
}
export const EMPTY: Omit<Program, 'run'> = {
  precedents: [], spots: [], loose: false, named: false, lost: false, everywhere: false, volatile: false, foreign: false, position: false, functions: new Set(),
};

interface Base { readonly row: number; readonly column: number }

class Compiler {
  readonly precedents: Locate[] = [];
  readonly spots: Spot[] = [];
  readonly functions = new Set<string>();
  loose = false;
  named = false;
  lost = false;
  volatile = false;
  foreign = false;
  position = false;
  readonly #base: Base | undefined;
  readonly #sheet: number | undefined;
  readonly #context: Context;
  #legacy: boolean;
  #locals: readonly string[] = [];
  readonly #names: DefinedName[] = [];     // being compiled, for names that mean themselves

  constructor(base: Base | undefined, sheet: number | undefined, context: Context, legacy = false) {
    this.#legacy = legacy;
    this.#base = base;
    this.#sheet = sheet;
    this.#context = context;
  }

  // The result as it is: possibly a reference.
  compile(node: Node, array: boolean): Run {
    switch (node.type) {
      case 'number': case 'text': case 'logical': return constant(node.value);
      case 'error':
        this.lost ||= node.value === '#REF!';
        return constant({ error: node.value });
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
  value(node: Node, array: boolean, refusesRanges = false): Run {
    if (node.type === 'area' && !node.to && !node.sheet) { // by far the most common
      const locate = this.#place(node.from), from = this.#fromBase(node.from);
      this.precedents.push((sheet, row, column) => [locate(sheet, row, column)]);
      this.spots.push({ sheet: undefined, from, to: undefined, whole: undefined });
      const { row, column, fixedRow, fixedColumn } = from; // taken apart, as it is so common
      return (at) => at.book.read(at.sheet, wrap(fixedRow ? row : at.row + row, MAX_ROWS), wrap(fixedColumn ? column : at.column + column, MAX_COLUMNS));
    }
    if (!array) this.crosses(node);
    const all = this.compile(node, array), run = !array && isIf(node) ? firstValue(all) : all;
    if (node.type === 'number' || node.type === 'text' || node.type === 'logical' || node.type === 'array' || node.type === 'missing') return run;
    if (refusesRanges) return (at) => {
      const result = run(at);
      if (!(result instanceof Reference)) return result;
      return result.areas.length === 1 && isCell(result.areas[0]!) ? dereference(result, at) : VALUE;
    };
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
      case 'call': {
        const name = (node.name ?? '').toUpperCase();
        if (name === 'INDEX') return node.args.some((arg, i) => i > 0 && (arg.type === 'missing' || (arg.type === 'number' && arg.value === 0)));
        return BRANCHES.has(name) && node.args.some((arg) => this.#isRange(arg, depth));
      }
      case 'name': {
        const { directory } = this.#context, found = depth < 9 ? directory.findName(node.name, this.#sheet, node.sheet) : undefined;
        return found ? this.#isRange(found.node, depth + 1) : !node.sheet && directory.findTable(node.name) !== undefined;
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

  #fromBase({ row, column, fixedRow = false, fixedColumn = false }: Place): Place {
    const base = this.#base;
    if (!base) return { row, column, fixedRow: true, fixedColumn: true };
    return { row: fixedRow ? row : row - base.row, column: fixedColumn ? column : column - base.column, fixedRow, fixedColumn };
  }

  #place(place: Place): (sheet: number, row: number, column: number) => Area {
    const { row, column, fixedRow, fixedColumn } = this.#fromBase(place);
    return (sheet, atRow, atColumn) => {
      const top = wrap(fixedRow ? row : atRow + row, MAX_ROWS), left = wrap(fixedColumn ? column : atColumn + column, MAX_COLUMNS);
      return { sheet, top, left, bottom: top, right: left };
    };
  }

  // `placeFor`: a function asking where the cells are, without reading them.
  #area(node: AreaNode, placeFor?: string): Run {
    const from = this.#place(node.from), to = node.to && this.#place(node.to);
    const whole = node.whole;
    const sheets = this.#sheets(node.sheet, placeFor === 'ROW' || placeFor === 'COLUMN');
    if (sheets === null) {
      this.lost = true;
      this.foreign ||= node.sheet?.book !== undefined;
      return constant(REF);
    }
    if (sheets && sheets.length > 1) this.loose = true; // Excel leaves these as they are, whatever comes or goes in the sheets
    for (const sheet of sheets ?? [undefined]) this.spots.push({ sheet, from: this.#fromBase(node.from), to: node.to && this.#fromBase(node.to), whole });
    const locate = (sheet: number, row: number, column: number): Area => {
      const first = from(sheet, row, column);
      if (!to) return first;
      const area = span(first, to(sheet, row, column));
      return whole === 'rows' ? { ...area, left: 0, right: MAX_COLUMNS - 1 } : whole === 'columns' ? { ...area, top: 0, bottom: MAX_ROWS - 1 } : area;
    };
    const all: Locate = sheets ? (_, row, column) => sheets.map((sheet) => locate(sheet, row, column)) : (sheet, row, column) => [locate(sheet, row, column)];
    if (!placeFor) this.precedents.push(all);
    return (at) => new Reference(all(at.sheet, at.row, at.column)!);
  }

  // undefined: the sheet the formula is on. null: there is no such sheet.
  #sheets(prefix: SheetPrefix | undefined, coordinatesOnly: boolean): readonly number[] | undefined | null {
    if (!prefix || (prefix.sheet === undefined && prefix.book === undefined)) return undefined;
    const { directory } = this.#context, first = directory.sheetIndex(prefix.sheet ?? '', prefix.book, coordinatesOnly && !prefix.last);
    if (first === undefined) return null;
    if (prefix.last === undefined) return [first];
    const last = directory.sheetIndex(prefix.last, prefix.book);
    if (last === undefined) return null;
    return Array.from({ length: Math.abs(last - first) + 1 }, (_, i) => Math.min(first, last) + i);
  }

  #table(node: TableNode): Run {
    const { directory } = this.#context, named = node.table === undefined ? undefined : directory.findTable(node.table);
    this.named = this.loose = true;
    if (node.table !== undefined && !named) return constant(REF);
    const locate: Locate = (sheet, row, column) => {
      const found = named ?? directory.tableAt(sheet, row, column);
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
    const { directory } = this.#context;
    this.named = true;
    const sheet = prefix?.sheet === undefined ? this.#sheet : directory.sheetIndex(prefix.sheet, prefix.book);
    const found = directory.findName(name, this.#sheet, prefix);
    if (!found) {
      if (prefix) {
        this.foreign ||= prefix.book !== undefined;
        return constant(prefix.sheet !== undefined && sheet === undefined ? REF : NAME);
      }
      if (directory.findTable(name)) return this.#table({ type: 'table', table: name, parts: [] });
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
    this.spots.push(...inner.spots);
    this.loose ||= inner.loose;
    this.lost ||= inner.lost;
    for (const name of inner.functions) this.functions.add(name);
    this.volatile ||= inner.volatile;
    this.foreign ||= inner.foreign;
    this.position ||= inner.position;
  }

  // ---- operators ----

  #unary(operator: '-' | '+' | '@', operand: Node, array: boolean): Run {
    if (operator === '+') return array ? this.value(operand, array) : this.compile(operand, array); // N(+A1:A3) is for all of them
    if (operator === '@') {
      this.crosses(operand);
      const legacy = this.#legacy;
      this.#legacy = false;
      const run = this.compile(operand, true); // the first of all values, unless they are in a range
      this.#legacy = legacy;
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
        const { sheet, top, left, bottom, right } = result.areas[0]!;
        if (result.areas.length > 1 || top !== bottom || left !== right) return REF; // only one cell can be what `#` asks about
        at.book.read(sheet, top, left); // so that it has been calculated
        const area = this.#context.spill(sheet, top, left);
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
    const count = this.precedents.length, first = this.spots.length;
    const left = this.compile(leftNode, array), right = this.compile(rightNode, array);
    if (operator === ':') { // what lies between the two matters as well
      // Excel re-resolves a range built from linked endpoints when a file
      // opens, even if the result was saved while both books were open.
      const { workbook } = this.#context;
      if (workbook.externals?.length && workbook.dialect !== 'opendocument') {
        for (let i = first; i < this.spots.length; i++) {
          const { sheet } = this.spots[i]!;
          if (sheet !== undefined && sheet >= workbook.sheets.length) this.volatile = true;
        }
      }
      const ends = this.precedents.slice(count);
      this.loose = true;
      this.precedents.push((sheet, row, column) => {
        const areas = ends.flatMap((locate) => locate(sheet, row, column) ?? []);
        return areas.length ? [areas.reduce((a, b) => span(a, { ...b, sheet: a.sheet }))] : undefined; // see below
      });
    }
    return (at) => {
      const a = left(at), b = right(at);
      if (!(a instanceof Reference)) return isError(a) ? a : VALUE;
      if (!(b instanceof Reference)) return isError(b) ? b : VALUE;
      if (operator !== ':' && a.areas.some((area) => area.sheet !== b.areas[0]!.sheet)) return VALUE;
      if (operator === ',') return new Reference([...a.areas, ...b.areas]);
      if (operator === ':') {
        // A stored external rectangle can be read as-is. In a new range
        // built with :, Excel can only join the same or two adjacent cells.
        const first = a.areas[0]!, last = b.areas[0]!, sheet = first.sheet;
        if (closedBook(first, at) || closedBook(last, at)) {
          if (sheet !== last.sheet || a.areas.length !== 1 || b.areas.length !== 1 || !isCell(first) || !isCell(last)
              || Math.abs(first.top - last.top) + Math.abs(first.left - last.left) > 1) return REF;
        }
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
    // A local may share the name of a built-in. Recompile this call once that function loads.
    this.functions.add(name);
    if (!builtin && this.#locals.some((local) => sameText(local, name))) {
      const local = this.#name(name), apply = this.#apply(local, node.args, array);
      if (!this.#context.findFunction(name)) return apply;
      const own = this.#call(node, array, true); // LAMBDA(sqrt,SQRT(sqrt))
      return (at) => (local(at) instanceof Lambda ? apply(at) : own(at));
    }
    const definition = this.#context.findFunction(name);
    if (!definition && this.#context.directory.findName(name, this.#sheet)) return this.#apply(this.#name(name), node.args, array);
    this.foreign ||= isForeignFunction(name);
    if (!definition) {
      this.named = true;                   // there may be such a name some day
      for (const arg of node.args) this.compile(arg, true); // to know what it uses
      return constant(NAME);
    }
    if (node.args.length < fewestArguments(definition) || node.args.length > mostArguments(definition)) return constant(VALUE);
    this.volatile ||= definition.volatile === true;
    this.position ||= definition.position === true;
    const { reaches } = definition, places: (readonly Locate[])[] = [];
    // TRANSPOSE in an older cell formula takes the intersecting value of a
    // reference but all of a computed array. A fixed or spilled formula takes both in full.
    const transpose = this.#legacy && name === 'TRANSPOSE';
    if (this.#legacy && BRANCHES.has(name)) array = false;
    const params = node.args.map((_, i) => paramAt(definition, i));
    const args = node.args.map((arg, i) => {
      const { takes, place, refusesRanges } = params[i]!, count = this.precedents.length;
      if (place && arg.type === 'area') return this.#area(arg, name);
      const run = transpose ? this.value(arg, false)
        : takes === 'value' ? this.value(arg, array, refusesRanges) : this.compile(arg, array || takes === 'array');
      if (reaches) places[i] = this.precedents.slice(count);
      if (takes !== 'value' || !ONCE.has(name) || isForAll(arg)) return run;
      if (i === 2 && arg.type === 'array' && name !== 'INDEX') return array ? run : firstValue(run); // SUMPRODUCT(VLOOKUP(1,A1:C9,{2,3}))
      const first = firstValue(run);
      return (at: At) => (at.array ? run : first)(at);
    });
    if (reaches) {
      this.named = this.loose = true;
      const { workbook } = this.#context; // as it is now: once it has changed, it is still asked what was used before
      this.precedents.push((sheet, row, column) => reaches(places.map((list) => list.flatMap((locate) => locate(sheet, row, column) ?? [])), workbook)
        .flatMap((area) => (contains(area, sheet, row, column) ? around(area, row, column) : [area])));
    }
    const run = caller(definition, params, args);
    if (array && CELL_BY_CELL.has(name)) return (at) => run(at.array ? at : { ...at, array: true });
    return !array && FIRST.has(name) ? firstValue(run) : run;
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

const firstValue = (run: Run): Run => (at) => { const result = run(at); return result instanceof Matrix ? result.at(0, 0) : result; };
const nameOf = (node: Node): string | undefined => (node.type === 'parentheses' ? nameOf(node.inner) : node.type === 'call' ? node.name?.toUpperCase() : undefined);
// In a formula that is not for arrays, IF goes one way where a single value is wanted, whatever its condition gives:
// SUM(IF(FREQUENCY(…)>0,1)) counts them all, SUM(IF(FREQUENCY(…)>0,1)*2) the first. Everything else is done for each value.
const isIf = (node: Node): boolean => {
  const name = nameOf(node);
  return name === 'IF' || name === 'CHOOSE';
};
// Nor are these called for each value there: SUM(VLOOKUP(…,{2,3})). They are with INDEX(…,N(IF(1,{2,3}))), as people know.
const ONCE = new Set(['VLOOKUP', 'HLOOKUP', 'INDEX', 'XLOOKUP']);
const isForAll = (node: Node): boolean =>
  (node.type === 'parentheses' ? isForAll(node.inner) : node.type === 'call' && /^[NT]$/i.test(node.name ?? '') && node.args.length === 1 && nameOf(node.args[0]!) === 'IF');
const FIRST = new Set(['ROW', 'COLUMN', 'IFERROR', 'IFNA']); // and of these only what takes arrays gets more than the first: SUM(ROW(A1:A3))
const CELL_BY_CELL = new Set(['ISBLANK', 'ISFORMULA', 'FORMULATEXT', 'TYPE']); // of all cells inside of SUMPRODUCT
