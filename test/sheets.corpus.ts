// Reads every workbook of some formats in the corpus, writes it and reads it again:
//
//   ./dev node test/sheets.corpus.ts [part of a path] [--formats xlsx,xlsm] [--as html] [--read] [--shard 1/4] [--every 10] [--above <MB>] [--below <MB>] [--skip <files>] [--out <dir>] [--log]
//
// Says how many came back the same, and shows the first difference of the others. With --out the written files are kept,
// for LibreOffice, openpyxl and test/xlsx.validate.py to look at. --read only reads. With --as each is first
// written in that format, and this is what is looked at: the corpus has no workbooks in HTML. --log tells of each file and finding
// (and whether the first file has every value of the workbook where it was)
// as it goes, --below leaves out larger files and --above smaller ones (server2 has those up to 0.5), --skip the first ones.
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { DocumentError } from '../src/core/error.ts';
import type { Format, ReadOptions, WriteOptions } from '../src/core/document/document.ts';
import { equal } from '../src/core/equal.ts';
import type { CsvReadOptions, CsvWriteOptions } from '../src/sheets/csv/index.ts';
import { Grid } from '../src/sheets/grid.ts';
import type { Workbook } from '../src/sheets/model.ts';
import { cellName } from '../src/sheets/refs.ts';
import { lostValue } from '../src/sheets/testing.ts';
import { corpus } from '../tools/documents.ts';
import { LAB } from '../tools/corpus/source.ts';

const {
  values,
  positionals: [wanted = ''],
} = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: 'string' },
    formats: { type: 'string', default: 'xlsx,xlsm,xltx,xltm' },
    as: { type: 'string' },
    read: { type: 'boolean' },
    shard: { type: 'string', default: '1/1' },
    every: { type: 'string', default: '1' },
    above: { type: 'string', default: '0' },
    below: { type: 'string', default: 'Infinity' },
    skip: { type: 'string', default: '0' },
    log: { type: 'boolean' },
  },
});
const DIRECTORIES: Readonly<Record<string, string>> = {
  'xlsm': 'xlsx',
  'xltx': 'xlsx',
  'xltm': 'xlsx',
  'tsv': 'csv',
  'xml-excel2003': 'spreadsheetml',
};
const isOfSize = (size: number): boolean => size >= Number(values.above) * 1e6 && size < Number(values.below) * 1e6;
const [shard = 1, shards = 1] = values.shard.split('/').map(Number), names = values.formats.split(',');
async function formatCalled(name: string): Promise<Format<Workbook>> {
  const module = await import(`../src/sheets/${DIRECTORIES[name] ?? name}/index.ts`) as Record<string, Format<Workbook>>;
  return module[name.replace(/\W/g, '')] ?? Object.values(module).find((one) => typeof one.read === 'function')!;
}
const formats = new Map<string, Format<Workbook>>();
for (const name of names) formats.set(name, await formatCalled(name));
// Of csv: numbers as they are, not as they look, and texts that look like numbers
const FULL: WriteOptions = { values: 'full' } as CsvWriteOptions, TEXTS: ReadOptions = { types: 'text' } as CsvReadOptions;
const as = values.as === undefined ? undefined : await formatCalled(values.as);
// By size first: then a part of the smaller ones is the same files on a server that has no others.
const documents = (await corpus())
  .filter(({ format, path, copies = [] }) => formats.has(format) && [path, ...copies].some((name) => name.includes(wanted)))
  .filter(({ path }) => isOfSize(statSync(join(LAB, 'corpus', path)).size))
  .filter((_, i) => i % (shards * Number(values.every)) === shard - 1)
  .slice(Number(values.skip));
if (!documents.length) throw new Error(`The corpus has nothing like this in ${values.formats}`);
if (values.out) mkdirSync(values.out, { recursive: true });

const counts = { files: 0, same: 0, different: 0, refused: 0, crashed: 0, slow: 0, warnings: 0, megabytes: 0, seconds: 0 };
const problems = new Map<string, { count: number; example: string }>();
const times: { readonly path: string; readonly read: number; readonly write: number }[] = [];
const note = (problem: string, example: string): void => {
  if (values.log) console.error(`  ${problem}`);
  const known = problems.get(problem);
  if (known) known.count++;
  else problems.set(problem, { count: 1, example });
};

// Also when it is stopped, as `timeout` does.
const report = (): void => {
  console.log({ ...counts, of: documents.length, megabytes: Math.round(counts.megabytes), seconds: Math.round(counts.seconds) });
  for (const [problem, { count, example }] of [...problems].sort((a, b) => b[1].count - a[1].count).slice(0, 60))
    console.log(`${count} × ${problem}\n    ${example}`);
  for (const what of ['read', 'write'] as const) {
    console.log(`slowest to ${what}, in milliseconds`);
    for (const { path, [what]: time } of times.toSorted((a, b) => b[what] - a[what]).slice(0, 20))
      console.log(String(Math.round(time)).padStart(8), path);
  }
};
process.once('SIGTERM', () => { report(); process.exit(1); });

// Pivot tables that were worked out in reading have the XML of before, until they are written: then its attributes are in
// another order, and if the range is another the rest is as well.
function refreshed({ sheets }: Workbook): ReadonlySet<string> {
  const keys = sheets.flatMap(({ pivots = [] }, i) =>
    pivots.map(({ range, body, xml = '' }, j) =>
      !xml.includes(` ref="${range}"`) || (body && !/rowItems|colItems/.test(xml)) ? `${i} ${j}` : undefined,
    ),
  );
  return new Set(keys.filter((key) => key !== undefined));
}
const sorted = (xml: string): string =>
  xml.replace(/(<[\w:]+)((?: [\w:]+="[^"]*")+)/g, (_, tag: string, rest: string) => tag + [...rest.match(/ [\w:]+="[^"]*"/g)!].sort().join(''));
const comparable = (book: Workbook, keys: ReadonlySet<string>): Workbook => ({
  ...book,
  ...(keys.size && { pivotCaches: {} }),
  sheets: book.sheets.map((sheet, i) => {
    const pivots = sheet.pivots?.map(({ xml, ...pivot }, j) => ({
      ...pivot,
      ...(xml !== undefined && !keys.has(`${i} ${j}`) && { xml: sorted(xml) }),
    }));
    return { ...sheet, ...(pivots && { pivots }) };
  }),
});

for (const { path, format, sha256, password, flags } of documents) {
  await setImmediate(); // lets a signal in
  counts.files++;
  if (values.log) console.error(`${path} (${Math.round(process.memoryUsage().rss / 1e6)} MB)`); // the last line is what a crash was about
  const own = formats.get(format)!, file = as ?? own, secret = password !== undefined && { password },
    start = performance.now();
  try {
    let data: Uint8Array = readFileSync(join(LAB, 'corpus', path));
    const original = as && (await own.read!(data, { ...secret }));
    if (original) data = await as!.write!(original, FULL);
    counts.megabytes += data.length / 1e6;
    const first = await file.read!(data, {
      ...(!as && secret),
      onWarning: ({ message, where }) => {
        counts.warnings++;
        note(`warning: ${message.replace(/\d+/g, '#')}`, `${path} ${where ?? ''}`);
      },
    });
    const reading = performance.now() - start, isText = /^[ct]sv$/.test(values.as ?? ''),
      lost = original && lostValue(original, isText ? await file.read!(data, TEXTS) : first, values.as!);
    if (lost) note(`lost: ${lost}`, path);
    counts.seconds += reading / 1000;
    let writing = 0;
    if (!values.read) {
      const begun = performance.now(),
        written = await file.write!(first, as && FULL);
      writing = performance.now() - begun;
      if (values.out)
        writeFileSync(
          join(values.out, `${sha256.slice(0, 8)}-${basename(path).replace(/\.\w+$/, '')}.${file.extensions[0]}`),
          written,
        );
      const second = await file.read!(written, {
        onWarning: ({ message, where }) => note(`written: ${message.replace(/\d+/g, '#')}`, `${path} ${where ?? ''}`),
      });
      const keys = refreshed(first), [before, after] = [comparable(first, keys), comparable(second, keys)];
      if (equal(before, after)) counts.same++;
      else {
        counts.different++;
        note(`differs at ${difference(before, after)}`, path);
      }
    }
    times.push({ path, read: reading, write: writing });
  } catch (error) {
    if (error instanceof DocumentError) {
      counts.refused++;
      note(`refused: ${error.message}`, `${path} ${flags.join(' ')}`);
    } else {
      counts.crashed++;
      note(String((error as Error).stack?.split('\n').slice(0, 5).join(' ')), path);
    }
  }
  const time = performance.now() - start;
  if (time > 3000) {
    counts.slow++;
    note('slow', `${path} ${Math.round(time)} ms`);
  }
}

report();

function difference(a: unknown, b: unknown, path = ''): string {
  if (a instanceof Grid && b instanceof Grid) return `${path.replace(/\/\d+/g, '/*')}${inGrids(a, b)}`;
  if (typeof a === 'string' && typeof b === 'string' && Math.min(a.length, b.length) > 100) {
    let at = 0;
    while (a[at] === b[at]) at++;
    return `${path.replace(/\/\d+/g, '/*')} (${at}): …${a.slice(Math.max(0, at - 40), at + 60)} → …${b.slice(Math.max(0, at - 40), at + 60)}`;
  }
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b)
    return `${path.replace(/\/\d+/g, '/*')}: ${JSON.stringify(a)?.slice(0, 160)} → ${JSON.stringify(b)?.slice(0, 160)}`;
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const left = (a as Record<string, unknown>)[key], right = (b as Record<string, unknown>)[key];
    if (!equal(left, right)) return difference(left, right, `${path}/${key}`);
  }
  return path;
}

function inGrids(a: Grid, b: Grid): string {
  const [one, other] = [a.toJSON(), b.toJSON()].map(({ rows = [], columns = [] }) => ({ rows, columns }));
  if (!equal(one, other)) return difference(one, other);
  const theirs = b.cells();
  for (const [row, column, cell] of a.cells()) {
    const { value } = theirs.next(), [otherRow, otherColumn, otherCell] = value ?? [-1, -1, undefined];
    if (row !== otherRow || column !== otherColumn)
      return `/cells: ${cellName(row, column)} ${JSON.stringify(cell).slice(0, 100)} → ${cellName(otherRow, otherColumn)} ${JSON.stringify(otherCell)?.slice(0, 100)}`;
    if (!equal(cell, otherCell)) return `/cell${difference(cell, otherCell)}`;
  }
  return '/cells: more';
}
