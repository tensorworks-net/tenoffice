// Calc accepts several ranges in functions whose Excel forms take only one.
// Split only plain references, keeping the order and counting overlaps twice.
import { chain, type Node } from './ast.ts';
import { LONGEST } from './named-array.ts';
import { tryParse } from './parse.ts';
import { print } from './print.ts';

const INPUT = /\b(?:(?:ROWS|COLUMNS|GCD|LCM)\s*\(|(?:COUNTBLANK|COUNTIF|SUMIF)\s*\(\s*\()/i;

function places(node: Node, ranges = false): readonly string[] | undefined {
  while (node.type === 'parentheses') node = node.inner;
  if (node.type !== 'binary' || node.operator !== ',') return undefined;
  const { first, operations } = chain(node, (part) => part.operator === ',');
  if (operations.length >= 255) return undefined;
  const parts = [first, ...operations.map((part) => part.right)];
  return parts.every((part) => part.type === 'area' && !part.sheet?.book && !part.sheet?.last) ? parts.map((part) => print(ranges && part.type === 'area' && !part.to ? { ...part, to: part.from } : part)) : undefined;
}

// A range, unlike an array constant, contributes only its numbers and logical
// values. Empty cells and text leave the common divisor or multiple unchanged.
function factor(name: string, area: string): string {
  const identity = name === 'LCM' ? 1 : 0;
  return `INDEX(LET(_twFactor,${area},IF(ISTEXT(_twFactor)+ISBLANK(_twFactor),${identity},_twFactor*1)),0,0)`;
}

function factors(name: string, args: readonly Node[]): string | undefined {
  const terms: string[] = [];
  let changed = false;
  for (const arg of args) {
    // A scalar argument uses the cell's numeric value. This includes a
    // numeric string or logical value, and a blank or omitted argument is 0.
    if (arg.type === 'missing') {
      terms.push('0');
      changed = true;
    } else if (arg.type === 'area' && !arg.to && !arg.sheet?.book && !arg.sheet?.last) {
      terms.push('--' + print(arg));
      changed = true;
    } else {
      const areas = arg.type === 'area' && arg.to && !arg.whole && !arg.sheet?.book && !arg.sheet?.last ? [print(arg)] : places(arg, true);
      if (!areas) terms.push(print(arg));
      else for (const area of areas) {
        terms.push(factor(name, area));
        changed = true;
      }
    }
    if (terms.length > 255) return undefined;
  }
  return changed ? `${name}(${terms})` : undefined;
}

export function calcRanges(formula: string): string {
  if (!INPUT.test(formula)) return formula;
  // A saved expression has already expanded its range arguments.
  if (formula.includes('LET(_twFactor,')) return formula;
  const tree = tryParse(formula);
  if (!tree) return formula;
  const result = print(tree, (node) => {
    if (node.type !== 'call' || node.prefix) return undefined;
    const { args } = node, name = node.name?.toUpperCase();
    if (name === 'GCD' || name === 'LCM') return factors(name, args);
    if (name === 'ROWS' || name === 'COLUMNS') {
      if (!args.length) return 'N(0)';
      if (args.length < 2 || args.length > 255 || args.some((arg) => arg.type !== 'area' && arg.type !== 'array')) return undefined;
      return `SUM(${args.map((arg) => name + '(' + print(arg) + ')')})`;
    }
    if (name !== 'COUNTBLANK' && name !== 'COUNTIF' && name !== 'SUMIF') return undefined;
    if (args.length !== (name === 'COUNTBLANK' ? 1 : 2)) return undefined;
    const areas = places(args[0]!);
    if (!areas) return undefined;
    const key = args[1];
    if (key && key.type !== 'number' && key.type !== 'text' && key.type !== 'logical' && !(key.type === 'area' && !key.to)
        && !(key.type === 'unary' && key.operand.type === 'number') && !(key.type === 'call' && !key.args.length && /^(?:TRUE|FALSE)$/i.test(key.name ?? ''))) return undefined;
    const criterion = key ? ',' + print(key) : '';
    return `SUM(${areas.map((area) => `${name}(${area}${criterion})`)})`;
  });
  return result.length <= LONGEST ? result : formula;
}

// Restore Calc's native range handling on ODS output. Do not discard edits
// to any part of the expression that encodes the range.
export function originalFactors(formula: string): string {
  if (!formula.includes('LET(_twFactor,')) return formula;
  const tree = tryParse(formula);
  function restore(node: Node): string | undefined {
    if (node.type !== 'call' || (node.name !== 'GCD' && node.name !== 'LCM')) return undefined;
    const { name, args } = node;
    const terms = args.map((arg) => {
      const value = arg.type === 'call' && arg.name === 'INDEX' ? arg.args[0] : undefined;
      const area = value?.type === 'call' && value.name === 'LET' ? value.args[1] : undefined;
      if (area?.type === 'area' && print(arg) === factor(name, print(area))) return print(area);
      return print(arg, restore);
    });
    return `${name}(${terms})`;
  }
  return tree ? print(tree, restore) : formula;
}
