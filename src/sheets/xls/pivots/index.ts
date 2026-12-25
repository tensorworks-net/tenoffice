// Pivot tables and the data they are of, as the model has them. Their records become the elements that SpreadsheetML has for
// the same, which the reader of xlsx goes on with. The records are kept beside that, see ../kept.ts.
import { entryOf } from '../../../core/entries.ts';
import type { CfbStorage } from '../../../core/package/cfb.ts';
import { child, serialize, type XmlElement } from '../../../core/package/xml.ts';
import { Records } from '../../../core/ole/biff/records.ts';
import type { PivotCache, PivotTable } from '../../model.ts';
import { builtinCode } from '../../number/builtin.ts';
import { prefixName } from '../../refs.ts';
import { keepCodes } from '../../xlsx/codes.ts';
import { unescape } from '../../xlsx/fields.ts';
import { readPivotCache, readPivotTable } from '../../xlsx/pivots.ts';
import type { Context } from '../read/context.ts';
import { readCaches, type FoundCache, type ReadFormula } from './cache-read.ts';
import { readTables, type TableNeeds } from './table-read.ts';

export type CodeOf = (id: number) => string | undefined;     // of a number format
const keep = (code: CodeOf) => (element: XmlElement): string => serialize(keepCodes(element, code));

// By their places in the workbook, which tables name them by.
export function readPivotCaches(
  kept: Uint8Array | undefined, storage: CfbStorage | undefined, context: Context, formula: ReadFormula, date1904: boolean,
): Record<string, PivotCache> {
  if (!kept) return {};
  return Object.fromEntries(readCaches(new Records(kept), storage, context, formula).map((found, i) =>
    [String(i), cacheOf(found, date1904)]));
}

// Of data that is not in a sheet, only the fields are known: how to get it is in the records that are kept.
function cacheOf({ root, records, isOfSheet }: FoundCache, date1904: boolean): PivotCache {
  const { xml, ...cache } = readPivotCache(root, serialize, records, builtinCode, date1904), source = cache.source ?? otherSource(root);
  return { ...(source !== undefined && { source }), ...cache, ...(isOfSheet && xml !== undefined && { xml }) };
}

function otherSource(root: XmlElement): string | undefined {
  const { ref, name, sheet = '', 'r:id': book } = child(root, 'x:cacheSource', 'x:worksheetSource')?.attributes ?? {};
  if (book === undefined) return undefined;
  return prefixName({ book: book.split(/[\\/|]/).at(-1)!, sheet: unescape(sheet) }) + (ref ?? unescape(name ?? ''));
}

export interface PivotNeeds extends Pick<TableNeeds, 'context' | 'differential'> {
  readonly caches: Readonly<Record<string, PivotCache>>;
  readonly code: CodeOf;
}
export function readPivotTables(kept: Uint8Array | undefined, { caches, code, ...needs }: PivotNeeds): PivotTable[] {
  if (!kept) return [];
  const fieldsOf = (cache: string): PivotCache['fields'] => entryOf(caches, cache)?.fields ?? [];
  return readTables(new Records(kept), { ...needs, fieldsOf }).map((root) => {
    const { cacheId = '0' } = root.attributes;
    return readPivotTable(root, cacheId, keep(code), code, fieldsOf(cacheId));
  });
}
