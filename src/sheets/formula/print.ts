// From tree to text, in Excel's grammar. What was parsed comes out as it was typed.
import { areaName, prefixName } from '../refs.ts';
import { type BinaryOperator, chain, type Constant, type Node, type TableNode } from './ast.ts';

export function print(node: Node): string {
  return (node.before ?? '') + bare(node) + (node.after ?? '');
}

function bare(node: Node): string {
  switch (node.type) {
    case 'number': return node.text ?? constantText(node.value);
    case 'error': return node.text ?? node.value;
    case 'text': case 'logical': return constantText(node.value);
    case 'missing': return '';
    case 'array': return `{${node.rows.map((row) => row.map(constantText).join(',')).join(';')}}`;
    case 'area': return areaName(node);
    case 'table': return node.text ?? tableText(node);
    case 'name': return node.sheet ? prefixName(node.sheet) + (node.quoted ? `'${node.name.replaceAll("'", "''")}'` : node.name) : (node.prefix ?? '') + node.name;
    case 'unary': return node.operator + print(node.operand);
    case 'postfix': return print(node.operand) + node.operator;
    case 'binary': return printChain(node, print, (operator) => operator);
    case 'parentheses': return `(${print(node.inner)})`;
    case 'call': return `${node.callee ? print(node.callee) : (node.prefix ?? '') + node.name!}(${node.inside ?? node.args.map(print).join(',')})`;
  }
}

// The white space around the whole is not included.
export function printChain(node: Node & { readonly type: 'binary' }, print: (node: Node) => string, sign: (operator: BinaryOperator) => string): string {
  const { first, operations } = chain(node);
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
