// Pivot tables that the program that wrote the file has left to whoever opens it: they ask for a refresh, and nothing is in
// their cells, or nothing says what these are. They are worked out here, for they are in the picture as everything else is.
import { entryOf } from '../../core/entries.ts';
import type { PivotTable, Sheet, Workbook } from '../model.ts';
import { parseRange } from '../refs.ts';

const ASKS = /^<[^>]* refreshOnLoad="(1|true)"/;

export async function withPivotsLeft(workbook: Workbook): Promise<Workbook> {
  const isLeft = ({ grid }: Sheet, { cache = '', range, body }: PivotTable): boolean => {
    const area = ASKS.test(entryOf(workbook.pivotCaches, cache)?.xml ?? '') ? parseRange(range) : undefined;
    return (
      area !== undefined &&
      (!body || ![...grid.cells(area)].some(([, , { value, formula }]) => value !== undefined || formula !== undefined))
    );
  };
  const caches = workbook.sheets.flatMap((sheet) =>
    (sheet.pivots ?? []).flatMap((pivot) => (isLeft(sheet, pivot) ? [pivot.cache!] : [])),
  );
  return caches.length ? (await import('../pivots/results.ts')).workOut(workbook, caches) : workbook;
}
