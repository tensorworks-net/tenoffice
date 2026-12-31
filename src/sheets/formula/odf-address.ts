// Calc's ADDRESS and INDIRECT use a dot between the sheet and an A1 address. R1C1 still uses !.
import { parseAddress } from '../../core/odf/addresses.ts';
import { parseArea, parseCell, prefixName, sameName } from '../refs.ts';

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
