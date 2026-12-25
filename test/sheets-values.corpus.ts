// Compares what cells hold and show with what LibreOffice says about the same files (tools/reference):
//
//   ./dev node test/sheets-values.corpus.ts [part of a path] [--formats xlsx,xls,slk] [--shard 1/4] [--every 10] [--code <number format>]
//
// Counts cells, and lists the number formats that are shown in different ways. Cells with a formula are only compared if
// LibreOffice has the value of the file, for it calculates some of them again.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { DocumentError } from '../src/core/error.ts';
import { isRichText, plainText } from '../src/core/text/text.ts';
import { scanFields } from '../src/sheets/csv/fields.ts';
import { formatAt, formatValue, read, type Sheet, type Workbook } from '../src/sheets/index.ts';
import { cellName } from '../src/sheets/refs.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';

const { values: options, positionals: [wanted = ''] } = parseArgs({
  allowPositionals: true,
  options: { formats: { type: 'string', default: 'xlsx,xlsm,xltx,xltm' }, shard: { type: 'string', default: '1/1' }, every: { type: 'string', default: '1' }, code: { type: 'string' } },
});
const [shard = 1, shards = 1] = options.shard.split('/').map(Number), formats = new Set(options.formats.split(','));
const documents = (await corpus()).filter(({ format, path }) => formats.has(format) && path.includes(wanted)).filter((_, i) => i % (shards * Number(options.every)) === shard - 1);

const counts = { files: 0, sheets: 0, missingSheets: 0, cells: 0, sameValue: 0, otherValue: 0, sameText: 0, otherText: 0 };
const problems = new Map<string, { count: number; files: Set<string>; example: string }>();
const note = (problem: string, path: string, example: string): void => {
  const known = problems.get(problem) ?? { count: 0, files: new Set(), example: `${path} ${example}` };
  known.count++;
  known.files.add(path);
  problems.set(problem, known);
};
const table = (file: string): string[][] => { const rows: string[][] = []; if (existsSync(file)) scanFields(readFileSync(file, 'utf8').replace(/^\ufeff/, ''), ',', (fields) => void rows.push(fields)); return rows; };
const plain = (text: string): string => text.replace(/[\s\u200e\u200f]+/g, ' ').trim();

function valueIsSame(ours: string | number | boolean | { error: string } | undefined, theirs: string): boolean {
  if (ours === undefined) return theirs === '';
  if (typeof ours === 'number') { const other = Number(theirs); return theirs !== '' && (other === ours || Math.abs(other - ours) <= Math.abs(ours) * 1e-12); }
  if (typeof ours === 'boolean') return theirs === (ours ? 'TRUE' : 'FALSE') || theirs === (ours ? '1' : '0');
  return plain(typeof ours === 'string' ? ours : ours.error) === plain(theirs);
}

function compare(path: string, workbook: Workbook, sheet: Sheet, values: string[][], shown: string[][]): void {
  const { date1904 = false } = workbook.calculation;
  let bottom = Math.max(values.length, sheet.grid.used ? sheet.grid.used.bottom + 1 : 0);
  bottom = Math.min(bottom, 100_000);
  for (let row = 0; row < bottom; row++) {
    const width = Math.max(values[row]?.length ?? 0, (sheet.grid.used?.right ?? -1) + 1);
    for (let column = 0; column < width; column++) {
      const cell = sheet.grid.cell(row, column), theirs = values[row]?.[column] ?? '', text = shown[row]?.[column] ?? '';
      if (cell?.value === undefined && theirs === '') continue;
      counts.cells++;
      const value = isRichText(cell?.value) ? plainText(cell.value) : cell?.value, code = formatAt(workbook, sheet, row, column).number ?? 'General', where = `${sheet.name}!${cellName(row, column)}`;
      const ours = formatValue(value, code, { date1904 }).text, isSame = plain(ours) === plain(text) || (typeof value === 'number' && code === 'General' && Number(ours) === Number(Number(text).toPrecision(Math.max(1, ours.replace(/^-?0*\.?0*|\D|e.*$/gi, '').length))));
      // The values of dates and percentages are given as text as well, so what is shown alike is the same
      if (valueIsSame(value, theirs) || isSame) counts.sameValue++;
      else if (cell?.formula !== undefined) continue;
      else if (typeof value !== 'number' || code === 'General') { counts.otherValue++; note(`value ${typeof value === 'object' ? 'error' : typeof value} instead of ${theirs === '' ? 'nothing' : Number.isFinite(Number(theirs)) ? 'number' : 'text'}`, path, `${where} ${JSON.stringify(value)?.slice(0, 80)} ← ${JSON.stringify(theirs.slice(0, 80))}`); continue; }
      if (isSame) counts.sameText++;
      else { counts.otherText++; if (options.code === undefined || options.code === code) note(`${typeof value} as ${code}`, options.code === undefined ? path : where, `${where} ${JSON.stringify(value)?.slice(0, 40)}: ${JSON.stringify(ours.slice(0, 60))} ← ${JSON.stringify(text.slice(0, 60))}`); }
    }
  }
}

for (const { path, sha256, password } of documents) {
  const directory = join(LAB, 'reference', sha256);
  if (!existsSync(join(directory, 'meta.json'))) continue;
  const meta = JSON.parse(readFileSync(join(directory, 'meta.json'), 'utf8')) as { status: string; sheets?: { name: string; file: string }[] };
  if (meta.status !== 'ok' || !meta.sheets?.length) continue;
  let workbook: Workbook;
  try {
    workbook = await read(readFileSync(join(LAB, 'corpus', path)), { name: path, ...(password !== undefined && { password }) });
  } catch (error) {
    note(error instanceof DocumentError ? `refused: ${error.message}` : `crashed: ${String((error as Error).stack).slice(0, 300)}`, path, '');
    continue;
  }
  counts.files++;
  for (const [i, { name, file }] of meta.sheets.entries()) {
    const sheet = workbook.sheets.find((one) => one.name === name) ?? (meta.sheets.length === workbook.sheets.length ? workbook.sheets[i] : undefined);
    if (!sheet) { counts.missingSheets++; note('a sheet is missing', path, name); continue; }
    counts.sheets++;
    compare(path, workbook, sheet, table(join(directory, 'values', file)), table(join(directory, 'shown', file)));
  }
}
console.log(counts);
for (const [problem, { count, files, example }] of [...problems].sort((a, b) => b[1].files.size - a[1].files.size || b[1].count - a[1].count).slice(0, 70)) console.log(`${count} in ${files.size} × ${problem}\n    ${example}`);
