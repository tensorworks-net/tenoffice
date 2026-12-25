// From tree to text, in Excel's grammar. What was parsed comes out as it was typed.
import { areaName, prefixName } from '../refs.ts';
import { type BinaryOperator, chain, type Constant, type Node, type TableNode } from './ast.ts';

// `instead` may have another text for a part of it.
export function print(node: Node, instead?: Instead): string {
  return (node.before ?? '') + (instead?.(node) ?? bare(node, instead)) + (node.after ?? '');
}
export type Instead = (node: Node) => string | undefined;

function bare(node: Node, instead: Instead | undefined): string {
  const inner = (part: Node): string => print(part, instead);
  switch (node.type) {
    case 'number': return node.text ?? constantText(node.value);
    case 'error': return node.text ?? node.value;
    case 'text': case 'logical': return constantText(node.value);
    case 'missing': return '';
    case 'array': return `{${node.rows.map((row) => row.map(constantText).join(',')).join(';')}}`;
    case 'area': return areaName(node);
    case 'table': return node.text ?? tableText(node);
    case 'name': return node.sheet ? prefixName(node.sheet) + (node.quoted ? `'${node.name.replaceAll("'", "''")}'` : node.name) : (node.prefix ?? '') + node.name;
    case 'unary': return node.operator + inner(node.operand);
    case 'postfix': return inner(node.operand) + node.operator;
    case 'binary': return printChain(node, inner, (operator) => operator, instead);
    case 'parentheses': return `(${inner(node.inner)})`;
    case 'call': return `${node.callee ? inner(node.callee) : (node.prefix ?? '') + node.name!}(${node.inside ?? node.args.map(inner).join(',')})`;
  }
}

// The white space around the whole is not included.
export function printChain(node: Node & { readonly type: 'binary' }, print: (node: Node) => string, sign: (operator: BinaryOperator) => string, instead?: Instead): string {
  const { first, operations } = chain(node, (inner) => instead?.(inner) === undefined);
  return operations.reduce((text, one) => {
    const joined = text + sign(one.operator) + print(one.right);
    return one === node ? joined : (one.before ?? '') + joined + (one.after ?? '');
  }, print(first));
}

export function constantText(value: Constant): string {
  switch (typeof value) {
    case 'number': return String(value).replace('e', 'E');
    case 'string': return `"${value.replaceAll('"', '""')}"`;
    case 'boolean': return value ? 'TRUE' : 'FALSE';
    default: return value.error;
  }
}

const escaped = (column: string): string => column.replace(/[[\]#'@]/g, "'$&");

function tableText({ table = '', parts, from, to, sheet }: TableNode): string {
  const columns = from === undefined ? '' : to === undefined ? `[${escaped(from)}]` : `[${escaped(from)}]:[${escaped(to)}]`;
  const items = [...parts.map((part) => `[${part}]`), ...(columns ? [columns] : [])];
  const inner = items.length === 0 ? '' : items.length === 1 && to === undefined ? items[0]!.slice(1, -1) : items.join(',');
  return `${sheet ? prefixName(sheet) : ''}${table}[${inner}]`;
}
