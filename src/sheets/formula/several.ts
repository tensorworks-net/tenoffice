// Whether a formula that someone types has to be one that spills (`dynamic` in a cell). Excel makes it one if any part of
// it may have several values where older versions took one of them, and leaves the others alone: SUM(A1:A9) and A1+1 are
// saved as they have always been, SUM(A1:A9*2) and SORT(A1:A9) are not. What is here was measured with 10,000 formulas.
import { entryOf } from '../../core/entries.ts';
import { type CallNode, chain, joinsPlaces, type Node } from './ast.ts';
import { sameText } from './coerce.ts';
import type { Context as CalculationContext } from './compile.ts';
import type { inputsOf } from './functions/index.ts';
import { tryParse } from './parse.ts';
import { print } from './print.ts';
import { BRANCHES, type Param, paramAt } from './signature.ts';

type Context = CalculationContext & { readonly functionInputs?: typeof inputsOf };

// What a part of a formula may give. 'rows' are the numbers of ROW and COLUMN: only what takes arrays gets all of them.
type Kind = 'one' | 'range' | 'array' | 'rows';
const KINDS: readonly Kind[] = ['one', 'range', 'array', 'rows'];
const most = (kinds: readonly Kind[]): Kind => KINDS[Math.max(0, ...kinds.map((kind) => KINDS.indexOf(kind)))]!;

// These may give ranges or arrays, whatever they are given.
const RANGES = new Set(['ANCHORARRAY', 'INDIRECT', 'TRIMRANGE']);
const ARRAYS = new Set((
  'BYCOL BYROW CHOOSECOLS CHOOSEROWS DROP EXPAND FILTER FREQUENCY GROUPBY GROWTH HSTACK IFS LINEST LOGEST MAKEARRAY MAP MINVERSE MMULT MODE.MULT MUNIT PIVOTBY '
  + 'RANDARRAY REDUCE REGEXEXTRACT SCAN SEQUENCE SORT SORTBY SWITCH TAKE TEXTSPLIT TOCOL TOROW TRANSPOSE TREND UNIQUE VSTACK WRAPCOLS WRAPROWS'
).split(' '));
// These take a range as it is, and still look at one cell of it.
const LOOK_AT_ONE: Readonly<Record<string, readonly Kind[]>> = {
  N: ['array', 'rows'], T: ['array', 'rows'], TYPE: ['range'], ISBLANK: ['range', 'array', 'rows'], ISFORMULA: ['range'], FORMULATEXT: ['range'],
  TRANSPOSE: ['range'], GETPIVOTDATA: ['array'],
};

// `context` is a `Calculation`. Typing a formula need not load the functions it uses.
export function isForSeveral(formula: string, sheet: number, context: Context): boolean {
  const node = tryParse(formula);
  return node !== undefined && looksAtSeveral(node, sheet, context);
}

// The formula bar in current Excel writes @ where an older cell formula picked a
// single value. FORMULATEXT reports that view, while the stored formula is unchanged.
export function showIntersections(formula: string, sheet: number, context: Context): string {
  const node = tryParse(formula);
  if (!node) return formula;
  const marked = new Set<Node>();
  looksAtSeveral(node, sheet, context, marked);
  if (!marked.size) return formula;
  const mark = (part: Node): string | undefined =>
    marked.has(part) ? '@' + print({ ...part, before: '', after: '' }, mark) : undefined;
  return print(node, mark);
}

const inner = (node: Node | undefined): Node | undefined =>
  (node?.type === 'parentheses' ? inner(node.inner) : node?.type === 'unary' && node.operator === '+' ? inner(node.operand) : node);
// An argument of INDEX that says one row or column: a number, or what MATCH finds.
function isOnePlace(node: Node | undefined): boolean {
  const said = inner(node);
  return (said?.type === 'number' && said.value !== 0 && Number.isInteger(said.value)) || (said?.type === 'call' && said.name?.toUpperCase() === 'MATCH');
}
// A row or a column of cells.
function isLine(node: Node | undefined): boolean {
  const said = inner(node);
  return said?.type === 'area' && said.to !== undefined && (said.from.column === said.to.column || said.from.row === said.to.row);
}
const isOne = (node: Node | undefined): boolean => {
  const said = inner(node);
  return said?.type === 'number' && said.value === 1;
};

function looksAtSeveral(node: Node, sheet: number, context: Context, marked?: Set<Node>): boolean {
  const names: Node[] = [];                // being looked at, for those that mean themselves
  let needed = false, explicit = false;
  let taking: 'value' | 'range' | 'array' = 'value';
  const mark = (part: Node, kind: Kind): void => {
    if (!marked || explicit || names.length || taking === 'array' || (taking === 'range' && kind === 'array')) return;
    while (part.type === 'parentheses') part = part.inner;
    if (part.type !== 'binary' || part.operator !== ',') marked.add(part);
  };

  const kindOf = (part: Node, locals: ReadonlyMap<string, Kind>): Kind => {
    const one = (inner: Node): Kind => {
      const kind = kindOf(inner, locals);
      if (kind !== 'one') {
        needed = true;
        if (marked) mark(inner, kind);
      }
      return 'one';
    };
    switch (part.type) {
      case 'area': return part.to !== undefined || part.sheet?.last !== undefined ? 'range' : 'one';
      case 'table': return !part.parts.includes('#This Row') || part.to !== undefined || part.from === undefined ? 'range' : 'one';
      case 'array': return 'array';
      case 'parentheses': return kindOf(part.inner, locals);
      case 'postfix': return part.operator === '#' ? 'range' : one(part.operand);
      case 'unary': {
        if (part.operator !== '@') return one(part.operand);
        const before = explicit;
        explicit = true;
        kindOf(part.operand, locals);
        explicit = before;
        return 'one';
      }
      case 'binary': {
        if (joinsPlaces(part.operator)) return 'range';
        const { first, operations } = chain(part, ({ operator }) => !joinsPlaces(operator));
        one(first);
        for (const { right } of operations) one(right);
        return 'one';
      }
      case 'name': {
        const local = locals.get(part.name.toLowerCase());
        if (local !== undefined && !part.sheet) return local;
        const found = context.directory.findName(part.name, sheet, part.sheet);
        if (!found) return context.directory.findTable(part.name) !== undefined ? 'range' : 'one';
        if (names.includes(found.node)) return 'one';
        names.push(found.node);
        const before = needed, kind = kindOf(found.node, new Map());
        const isSeveral = needed && kind === 'one'; // it is always calculated with all values
        needed = before;
        names.pop();
        return isSeveral ? 'array' : kind;
      }
      case 'call': return call(part, locals, one);
      default: return 'one';
    }
  };

  const call = (part: CallNode, locals: ReadonlyMap<string, Kind>, one: (inner: Node) => Kind): Kind => {
    const name = part.name?.toUpperCase() ?? '', { args } = part;
    if (name === 'LET') {
      const inner = new Map(locals);
      args.forEach((arg, i) => {
        const value = args[i + 1];
        if (i % 2 === 0 && value && arg.type === 'name') inner.set(arg.name.toLowerCase(), kindOf(value, inner));
      });
      return args.length ? kindOf(args.at(-1)!, inner) : 'one';
    }
    if (name === 'LAMBDA' || name === 'SINGLE') return 'one';
    const local = [...locals.keys()].some((local) => sameText(local, name));
    const definition = local ? undefined : context.functionInputs?.(name) ?? context.findFunction(name);
    if (!definition || (!definition.rest && args.length > definition.params.length)) {
      for (const arg of args) kindOf(arg, locals);
      needed ||= part.callee !== undefined;
      return ARRAYS.has(name) || locals.has(name.toLowerCase()) || context.directory.findName(name, sheet) !== undefined ? 'array' : 'one'; // or a LAMBDA
    }
    const outer = taking;
    if (marked && taking === 'array' && (BRANCHES.has(name) || name === 'TRANSPOSE')) taking = 'range';
    const params = args.map((_, i) => paramAt(definition, i));
    const kinds = args.map((arg, i) => {
      if (!marked) return kindOf(arg, locals);
      // SUMPRODUCT already evaluates its arguments as arrays. SUM takes ranges, so
      // legacy operators inside still pick one cell of a range, but keep computed arrays.
      const before = taking, { takes } = params[i]!;
      if (taking !== 'array' && (takes === 'range' || takes === 'array') && name !== 'TRANSPOSE') taking = takes;
      const kind = kindOf(arg, locals);
      taking = before;
      return kind;
    });
    kinds.forEach((kind, i) => {
      if (!asksForOne(name, params[i]!, kind, i)) return;
      needed = true;
      if (!marked || ((i === 1 || kind === 'array') && (name === 'IFERROR' || name === 'IFNA'))) return;
      // These functions require a reference. It is their result that is intersected.
      mark(name === 'FORMULATEXT' || name === 'ISFORMULA' ? part : args[i]!, kind);
    });
    if (marked && kinds[0] === 'array' && CHOOSING.has(name)) mark(args[0]!, 'array');
    taking = outer;
    if (marked && kinds[0] === 'array' && (name === 'IFERROR' || name === 'IFNA')) return 'array';
    switch (name) {
      case 'ROW': case 'COLUMN': return kinds[0] === 'range' ? 'rows' : 'one';
      case 'CELL': needed = true; if (marked) mark(part, 'range'); return 'one';
      case 'INDEX': {
        const places = args.slice(1), isEnough = places.length > (kinds[0] === 'range' ? 0 : 1);
        return kinds[0] === 'one' || (isEnough && places.every(isOnePlace)) ? 'one' : 'range';
      }
      case 'OFFSET': return [3, 4].every((i) => (i < args.length ? isOne(args[i]) : kinds[0] === 'one')) ? 'one' : 'range';
      case 'XLOOKUP': return kinds[3] !== 'range' && (kinds[2] === 'one' || (isLine(args[1]) && isLine(args[2]))) ? 'one' : 'range';
      case 'IF': case 'CHOOSE': return most(kinds.filter((kind, i) => i > 0 || kind === 'array'));
      default: return RANGES.has(name) ? 'range' : ARRAYS.has(name) ? 'array' : most(kinds.filter((_, i) => params[i]!.takes === 'lazy'));
    }
  };

  const result = kindOf(node, new Map());
  if (marked && result !== 'one') mark(node, result);
  return result !== 'one' || needed;
}

// Whether a function looks at one value of what an argument gives.
function asksForOne(name: string, { takes, refusesRanges }: Pick<Param<unknown>, 'takes' | 'refusesRanges'>, kind: Kind, at: number): boolean {
  const looks = entryOf(LOOK_AT_ONE, name);
  if (looks || kind === 'one' || takes === 'array') return looks?.includes(kind) ?? false;
  if (takes === 'lazy') return name === 'IFERROR' || name === 'IFNA';
  if (name === 'AGGREGATE' && at === 3) return kind !== 'range'; // LARGE and its like do so by themselves
  if (takes === 'range') return kind === 'rows' && name !== 'ROW' && name !== 'COLUMN';
  if (at === 0 && kind === 'array' && CHOOSING.has(name)) return false; // they go through all of an array by themselves
  return !(kind === 'range' && refusesRanges);
}
const CHOOSING = new Set(['IF', 'CHOOSE', 'SWITCH']);
