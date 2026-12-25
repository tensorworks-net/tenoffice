// Works out the pivot tables of the corpus from the records that Excel kept, and compares with the lines and cells that it
// wrote. Then refreshes the workbook, which should change nothing, and writes the tables from the model alone.
//
//   ./dev node test/pivots.corpus.ts [part of a path] [--below MB] [--shard 1/4]
//
// Only what a program has worked out can be compared: not the tables that wait for whoever opens the file.
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { get } from '../src/core/document/op.ts';
import { equal } from '../src/core/equal.ts';
import { parseXml } from '../src/core/package/xml.ts';
import { readZip } from '../src/core/package/zip.ts';
import { plainText } from '../src/core/text/text.ts';
import { refreshAllPivots, select } from '../src/sheets/edit/index.ts';
import { Calculation } from '../src/sheets/formula/index.ts';
import type { GridEdit } from '../src/sheets/grid.ts';
import {
  read, write, type CellValue, type PivotCache, type PivotLine, type PivotTable, type Sheet, type Workbook,
} from '../src/sheets/index.ts';
import { calculateWith } from '../src/sheets/pivots/calculated.ts';
import { layPivot, wordsOf } from '../src/sheets/pivots/cells.ts';
import { computePivot, type PivotContext } from '../src/sheets/pivots/compute.ts';
import { readRecords, readSource, sourcePlace } from '../src/sheets/pivots/source.ts';
import { cellName, parseRange } from '../src/sheets/refs.ts';
import { recordsReader } from '../src/sheets/xlsx/pivots.ts';
import { corpus } from '../tools/documents.ts';
import { LAB } from '../tools/corpus/source.ts';

const { values: { below, shard: part }, positionals: [wanted = ''] } = parseArgs({
  allowPositionals: true, options: { below: { type: 'string', default: '1.5' }, shard: { type: 'string', default: '1/1' } },
});
const [shard = 1, shards = 1] = part.split('/').map(Number), pathOf = (path: string): string => join(LAB, 'corpus', path);
const files = (await corpus())
  .filter(
    ({ format, path }) =>
      ['xlsx', 'xlsm'].includes(format) && path.includes(wanted) && statSync(pathOf(path)).size < Number(below) * 1e6,
  )
  .filter((_, i) => i % shards === shard - 1);

const counts = {
  files: 0, tables: 0, asTheyWere: 0, nothingToCompare: 0, refreshedTheSame: 0, refreshedOtherwise: 0, writtenTheSame: 0,
  writtenOtherwise: 0,
};
const isWorkedOut = ({ xml = '' }: PivotCache): boolean => /refreshedVersion/.test(xml) && !/refreshOnLoad="1"/.test(xml);

for (const { path, password } of files) {
  const bytes = readFileSync(pathOf(path));
  let workbook: Workbook;
  try {
    if (!password && ![...readZip(bytes).keys()].some((name) => /pivotTable/i.test(name))) continue;
    workbook = await read(bytes, { name: path, ...(password && { password }) });
  } catch { continue; }
  counts.files++;
  const calculation = new Calculation(workbook), { date1904 = false } = workbook.calculation;
  await calculation.finish();
  const context: PivotContext = { date1904, calculate: calculateWith(calculation) }, problems: string[] = [];
  for (const sheet of workbook.sheets) {
    for (const pivot of sheet.pivots ?? []) {
      const cache = workbook.pivotCaches?.[pivot.cache ?? ''];
      counts.tables++;
      const found =
        cache && pivot.body && isWorkedOut(cache) ? await comparison(workbook, sheet, pivot, cache, context) : undefined;
      if (found === '') counts.asTheyWere++;
      else if (found === undefined) counts.nothingToCompare++;
      else problems.push(`${sheet.name}!${pivot.name}: ${found}`);
    }
  }
  const refreshed = await changes(workbook, calculation), written = await rewritten(workbook);
  if (refreshed !== undefined) counts[refreshed ? 'refreshedOtherwise' : 'refreshedTheSame']++;
  if (written !== undefined) counts[written ? 'writtenOtherwise' : 'writtenTheSame']++;
  if (refreshed) problems.push(`refreshed: ${refreshed}`);
  if (written) problems.push(`written: ${written}`);
  if (problems.length) console.log(path, `\n    ${problems.slice(0, 5).join('\n    ')}`);
}
console.log(counts);

// What is not as Excel wrote it. Undefined if there is no data to work with.
async function comparison(
  workbook: Workbook, sheet: Sheet, pivot: PivotTable, cache: PivotCache, context: PivotContext,
): Promise<string | undefined> {
  const place = sourcePlace(workbook, cache.source),
    isEmpty = cache.records?.includes('<r>') === false;
  const data =
    isEmpty && place ? readSource(workbook, place) : readRecords(cache, recordsReader(parseXml(cache.xml!), context.date1904));
  if (!data) return undefined;
  const body = pivot.body!,
    range = parseRange(pivot.range)!,
    result = computePivot(pivot, cache, data, context);
  for (const axis of ['rows', 'columns'] as const) {
    const mine = result[axis],
      theirs = body[axis],
      at = Array.from({ length: Math.max(mine.length, theirs.length) }, (_, i) => i).find(
        (i) => !equal(mine[i]?.line, theirs[i]),
      );
    if (at !== undefined)
      return `${axis} ${mine.length} for ${theirs.length}, at ${at}: ${said(mine[at]?.line)} for ${said(theirs[at])}`;
  }
  const textAt = (row: number, column: number): string | undefined => {
    const value = valueAt(sheet, range.top + row, range.left + column);
    return typeof value === 'string' ? value : undefined;
  };
  const { shape, cells } = layPivot(
    pivot,
    cache.fields,
    result,
    wordsOf(pivot, cache.fields, textAt, undefined, context),
    context,
  );
  const own = [shape.rows, shape.columns, shape.top, shape.left, shape.pages],
    size = [range.bottom - range.top + 1, range.right - range.left + 1, body.top, body.left, body.pages];
  if (!equal(own, size)) return `size ${JSON.stringify(own)} for ${JSON.stringify(size)}`;
  const mine = new Map(cells.map(({ row, column, value }) => [`${row},${column}`, value])),
    wrong: string[] = [];
  for (let row = range.top; row <= range.bottom; row++) {
    for (let column = range.left; column <= range.right; column++) {
      const theirs = valueAt(sheet, row, column),
        value = mine.get(`${row - range.top},${column - range.left}`);
      if (!isSame(value, theirs)) wrong.push(`${cellName(row, column)} ${JSON.stringify(value)} for ${JSON.stringify(theirs)}`);
    }
  }
  return wrong.length ? `${wrong.length} cells: ${wrong.slice(0, 5).join('; ')}` : '';
}

function valueAt(
  { grid }: Sheet,
  row: number, column: number,
): Exclude<CellValue, { readonly text: unknown }> | string | undefined {
  const value = grid.cell(row, column)?.value;
  return typeof value === 'object' && !('error' in value) ? plainText(value) : value;
}
function isSame(a: unknown, b: unknown): boolean {
  if ((a ?? '') === (b ?? '') || equal(a, b)) return true;
  return typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));
}
function said(line: PivotLine | undefined): string { return JSON.stringify(line)?.slice(0, 80) ?? 'none'; }

// What the command changes that needs no change. It goes by the records alone, for the cells may have changed since.
async function changes(workbook: Workbook, calculation: Calculation): Promise<string | undefined> {
  const comparable = Object.entries(workbook.pivotCaches ?? {}).filter(
    ([, cache]) => cache.records?.includes('<r>') && isWorkedOut(cache),
  );
  if (!comparable.length) return undefined;
  const alone = {
    ...workbook,
    pivotCaches: Object.fromEntries(comparable.map(([key, { source: _, ...cache }]) => [key, cache])),
  };
  let { ops } = refreshAllPivots(alone, select(0, 'A1'), { calculation });
  if (await calculation.load()) ({ ops } = refreshAllPivots(alone, select(0, 'A1'), { calculation }));
  return ops.flatMap((op): string[] => {
    if (!('edit' in op))
      return op.path.at(-1) === 'records'
        ? []
        : [`${op.path.join('/')} ${difference(get(alone, op.path), 'set' in op ? op.set : undefined)}`];
    const sheet = workbook.sheets[op.path[1] as number]!,
      { cells = [] } = op.edit as Extract<GridEdit, { readonly cells: unknown }>;
    return cells
      .slice(0, 3)
      .map(([row, column, cell]) => `${sheet.name}!${cellName(row, column)} ${difference(sheet.grid.cell(row, column), cell)}`);
  }).slice(0, 3).join('; ');
}

// What does not come back of tables that are written without what the reader has kept of their XML.
async function rewritten(workbook: Workbook): Promise<string | undefined> {
  const caches = Object.entries(workbook.pivotCaches ?? {});
  if (!caches.length || caches.some(([, { source }]) => source === undefined)) return undefined;
  const bare: Workbook = {
    ...workbook,
    pivotCaches: Object.fromEntries(caches.map(([key, { xml: _, records: _records, ...cache }]) => [key, cache])),
    sheets: workbook.sheets.map(({ pivots, ...sheet }) =>
      pivots ? { ...sheet, pivots: pivots.map(({ xml: _, ...pivot }) => pivot) } : sheet,
    ),
  };
  const again = await read(await write(bare), { name: 'again.xlsx' }),
    known = ({ sheets, pivotCaches = {} }: Workbook): object => ({
      pivots: sheets.flatMap(({ pivots = [] }) => pivots.map(({ xml: _, cache: _cache, ...pivot }) => pivot)),
      caches: Object.values(pivotCaches).map(({ xml: _, records: _records, ...cache }) => cache),
    });
  return equal(known(bare), known(again)) ? '' : difference(known(bare), known(again));
}

// The first place where two values differ.
function difference(was: unknown, now: unknown, path = ''): string {
  if (was && now && typeof was === 'object' && typeof now === 'object') {
    for (const key of new Set([...Object.keys(was), ...Object.keys(now)])) {
      const [before, after] = [was, now].map((one) => (one as Readonly<Record<string, unknown>>)[key]);
      if (!equal(before, after)) return difference(before, after, `${path}/${key}`);
    }
  }
  return `${path} ${JSON.stringify(now)?.slice(0, 100)} for ${JSON.stringify(was)?.slice(0, 100)}`;
}
