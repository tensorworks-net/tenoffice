// From tree to text, in Excel's grammar. What was parsed comes out as it was typed.
import { areaName, prefixName } from '../refs.ts';
import type { Constant, Node, TableNode } from './ast.ts';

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
    case 'name': return (node.sheet ? prefixName(node.sheet) : '') + (node.prefix ?? '') + node.name;
    case 'unary': return node.operator + print(node.operand);
    case 'postfix': return print(node.operand) + node.operator;
    case 'binary': return print(node.left) + node.operator + print(node.right);
    case 'parentheses': return `(${print(node.inner)})`;
    case 'call': return `${node.callee ? print(node.callee) : (node.prefix ?? '') + node.name!}(${node.inside ?? node.args.map(print).join(',')})`;
  }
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
