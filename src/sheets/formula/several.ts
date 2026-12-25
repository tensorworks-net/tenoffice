// Whether a formula that someone types has to be one that spills (`dynamic` in a cell). Excel makes it one if any part of
// it may have several values where older versions took one of them, and leaves the others alone: SUM(A1:A9) and A1+1 are
// saved as they have always been, SUM(A1:A9*2) and SORT(A1:A9) are not.
import { chain, joinsPlaces, type Node } from './ast.ts';
import { sameText } from './coerce.ts';
import type { Context } from './compile.ts';
import { tryParse } from './parse.ts';
import { paramAt } from './signature.ts';

// These may give arrays or ranges, whatever they are given.
const ARRAYS = new Set((
  'ANCHORARRAY BYCOL BYROW CHOOSECOLS CHOOSEROWS DROP EXPAND FILTER FREQUENCY GROUPBY GROWTH HSTACK INDEX INDIRECT LINEST LOGEST MAKEARRAY MAP MINVERSE MMULT '
  + 'MODE.MULT MUNIT OFFSET PIVOTBY RANDARRAY REDUCE REGEXEXTRACT SCAN SEQUENCE SORT SORTBY TAKE TEXTSPLIT TOCOL TOROW TRANSPOSE TREND TRIMRANGE UNIQUE VSTACK '
  + 'WRAPCOLS WRAPROWS XLOOKUP'
).split(' '));

// `context` is a `Calculation`. For functions that it has not loaded yet the answer may be wrong.
export function isForSeveral(formula: string, sheet: number, context: Context): boolean {
  const node = tryParse(formula);
  return node !== undefined && looksAtSeveral(node, sheet, context);
}

function looksAtSeveral(node: Node, sheet: number, context: Context): boolean {
  const names: Node[] = [];                // being looked at, for those that mean themselves
  let needed = false;

  // Whether something may have several values.
  const several = (part: Node, locals: ReadonlyMap<string, boolean>): boolean => {
    const one = (inner: Node): boolean => {
      if (several(inner, locals)) needed = true;
      return false;
    };
    switch (part.type) {
      case 'area': return part.to !== undefined || part.sheet?.last !== undefined;
      case 'table': return !part.parts.includes('#This Row') || part.to !== undefined || part.from === undefined;
      case 'array': return part.rows.length > 1 || part.rows[0]!.length > 1;
      case 'parentheses': return several(part.inner, locals);
      case 'postfix': return part.operator === '#' || one(part.operand);
      case 'unary':
        if (part.operator === '+') return several(part.operand, locals);
        if (part.operator === '-') return one(part.operand);
        several(part.operand, locals);
        return false;
      case 'binary': {
        if (joinsPlaces(part.operator)) return true;
        const { first, operations } = chain(part, ({ operator }) => !joinsPlaces(operator));
        one(first);
        for (const { right } of operations) one(right);
        return false;
      }
      case 'name': {
        const local = locals.get(part.name.toLowerCase());
        if (local !== undefined && !part.sheet) return local;
        const found = context.findName(part.name, part.sheet?.sheet === undefined ? sheet : context.sheetIndex(part.sheet.sheet, part.sheet.book), part.sheet?.book);
        if (!found) return context.findTable(part.name) !== undefined;
        if (names.includes(found.node)) return false;
        names.push(found.node);
        const before = needed, result = several(found.node, new Map());
        const isSeveral = result || needed; // it is always calculated with all values
        needed = before;
        names.pop();
        return isSeveral;
      }
      case 'call': return call(part, locals, one);
      default: return false;
    }
  };

  const call = (part: Node & { type: 'call' }, locals: ReadonlyMap<string, boolean>, one: (inner: Node) => boolean): boolean => {
    const name = part.name?.toUpperCase() ?? '';
    if (name === 'LET') {
      const inner = new Map(locals);
      part.args.forEach((arg, i) => {
        const value = part.args[i + 1];
        if (i % 2 === 0 && value && arg.type === 'name') inner.set(arg.name.toLowerCase(), several(value, inner));
      });
      return part.args.length > 0 && several(part.args.at(-1)!, inner);
    }
    if (name === 'LAMBDA') return false;
    if (name === 'SINGLE') return false;
    const definition = [...locals.keys()].some((local) => sameText(local, name)) ? undefined : context.findFunction(name);
    if (!definition) {
      for (const arg of part.args) several(arg, locals);
      return part.callee !== undefined || locals.has(name.toLowerCase()) || context.findName(name, sheet) !== undefined; // a LAMBDA
    }
    let result = ARRAYS.has(name);
    part.args.forEach((arg, i) => {
      const { takes } = paramAt(definition, i);
      if (takes === 'value') one(arg);
      else if (takes === 'array') {        // for these, older versions calculate with all values as well
        const before = needed;
        several(arg, locals);
        needed = before;
      } else if (several(arg, locals) && takes === 'lazy') result = true;
    });
    return result;
  };

  return several(node, new Map()) || needed;
}
