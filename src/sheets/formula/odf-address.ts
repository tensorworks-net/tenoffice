// Calc's ADDRESS and INDIRECT use a dot between the sheet and an A1 address. R1C1 still uses !.
import { parseAddress } from '../../core/odf/addresses.ts';
import { parseArea, parseCell, prefixName, sameName } from '../refs.ts';
import { tryParse } from './parse.ts';
import { constantText, print } from './print.ts';

export function addressPrefix(sheet: string, a1: boolean): string {
  if (!sheet) return '';
  const plain = /^[\p{L}_][\p{L}\p{M}\p{N}_]*$/u.test(sheet) && !parseCell(sheet) && !/^(?:TRUE|FALSE|R\d*C\d*|[RC]\d+)$/i.test(sheet);
  return (plain ? sheet : `'${sheet.replaceAll("'", "''")}'`) + (a1 ? '.' : '!');
}

// Both Data.A1:A2 and Data.A1:Data.A2 mean Data!A1:A2. A defined name containing a dot stays as it is.
export function indirectAddress(source: string): string | undefined {
  if (!source.includes('.')) return undefined;
  const parts = source.split(':', 3);
  if (parts.length > 2 || parts[1]?.startsWith('.')) return undefined;
  const first = parseAddress(parts[0]), last = parseAddress(parts[1]);
  if (!first?.sheet || (parts.length === 2 && !last) || (last?.sheet && !sameName(first.sheet, last.sheet))) return undefined;
  const cells = first.cells + (last ? ':' + last.cells : '');
  return parseArea(cells) ? prefixName({ sheet: first.sheet }) + cells : undefined;
}

// A Calc ADDRESS used as text includes the sheet followed by a dot. Put that prefix outside Excel's ADDRESS.
// Inside INDIRECT let Excel generate its own notation so it can follow the reference.
export function calcAddresses(formula: string): string {
  if (!/\bADDRESS\s*\(/i.test(formula)) return formula;
  const tree = tryParse(formula);
  if (!tree) return formula;
  return print(tree, (node) => {
    if (node.type !== 'call') return undefined;
    const name = node.name?.toUpperCase();
    if (name === 'INDIRECT') return print({ ...node, before: '', after: '' });
    const mode = node.args[3], sheet = node.args[4];
    if (name !== 'ADDRESS' || node.args.length !== 5 || sheet?.type !== 'text') return undefined;
    const a1 = mode?.type === 'missing' ? true : mode?.type === 'logical' || mode?.type === 'number' ? !!mode.value
      : mode?.type === 'call' && /^(?:true|false)$/i.test(mode.name ?? '') && !mode.args.length ? mode.name?.toUpperCase() === 'TRUE' : undefined;
    if (a1 === undefined) return undefined;
    const prefix = addressPrefix(sheet.value, a1);
    const address = print({ ...node, args: node.args.slice(0, mode?.type === 'missing' ? 3 : 4), before: '', after: '' });
    return prefix ? `(${constantText(prefix)}&${address})` : address;
  });
}
