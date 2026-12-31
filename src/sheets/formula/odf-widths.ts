import type { Node } from './ast.ts';
import { tryParse } from './parse.ts';
import { print } from './print.ts';

// Calc's ASC treats a horizontal bar as a prolonged sound mark. A native Excel ASC leaves it alone.
export function calcWidths(formula: string): string {
  if (!/\b(?:ASC|JIS)\s*\(/i.test(formula)) return formula;
  const node = tryParse(formula);
  function width(part: Node): string | undefined {
    if (part.type !== 'call' || part.prefix || part.args.length !== 1) return undefined;
    const name = part.name?.toUpperCase(), arg = part.args[0]!;
    if (name === 'JIS') return `DBCS(${print(arg, width)})`;
    if (name !== 'ASC' || arg.type === 'missing') return undefined;
    if (arg.type === 'text' && !arg.value.includes('―')) return undefined;
    if (arg.type === 'call' && arg.name?.toUpperCase() === 'SUBSTITUTE' && arg.args.length === 3) {
      const [, before, after] = arg.args;
      if (before?.type === 'text' && before.value === '―' && after?.type === 'text' && after.value === 'ｰ') return undefined;
    }
    return `ASC(SUBSTITUTE(${print(arg, width)},"―","ｰ"))`;
  }
  return node ? print(node, width) : formula;
}
