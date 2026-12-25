// Number formats against SheetJS' test tables, which come from Excel, and the workbooks of Apache POI's format tests:
// ./dev node test/numbers.corpus.ts <directory of the tables> [table to show in full]
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { read as readWorkbook } from '../src/sheets/index.ts';
import { builtinCode, formatValue } from '../src/sheets/number/index.ts';

const directory = process.argv[2] ?? join(process.env['HOME']!, 'tenoffice/tmp/sheets/ssf/test');
const read = (name: string): string => readFileSync(join(directory, name), 'utf8');
const lines = (name: string): string[][] => read(name).replaceAll(/#{255}/g, '').split(/\r?\n/).filter(Boolean).map((line) => line.split('\t'));

const show = (code: string, value: number | string | boolean, date1904: boolean): string => {
  const { text, overflow } = formatValue(value, code, { date1904 });
  return overflow ? '' : text;
};

const tables: Record<string, () => Iterable<readonly [code: string, value: number | string | boolean, expected: string, date1904?: boolean]>> = {
  *'oddities.json'() {
    for (const [code, ...cases] of JSON.parse(read('oddities.json')) as [string | number, ...[number | string, string?, string?][]][]) {
      for (const [value, expected, note] of cases) if (expected !== undefined && note === undefined) yield [code === 0 ? 'General' : String(code), value, expected];
    }
  },
  *'general.json'() { for (const [value, , expected] of JSON.parse(read('general.json')) as [number, number, string][]) yield ['General', value, expected]; },
  *'fraction.json'() { for (const [value, code, expected] of JSON.parse(read('fraction.json')) as [number, string, string][]) yield [code, value, expected]; },
  *'implied.json'() {
    for (const [value, second, expected] of JSON.parse(read('implied.json')) as [number, [number, string][] | string | number, string?][]) {
      if (Array.isArray(second)) for (const [id, text] of second) yield [builtinCode(id)!, value, text];
      else yield [typeof second === 'number' ? builtinCode(second)! : second, value, expected!];
    }
  },
};
for (const name of ['exp.tsv', 'comma.tsv', 'dates.tsv', 'times.tsv', 'cal.tsv']) {
  tables[name] = function* () {
    const [header, ...rows] = lines(name) as [string[], ...string[][]];
    const step = Math.max(1, Math.floor(rows.length / 5_000)); // some of the tables have a million rows
    for (let i = 0; i < rows.length; i += step) for (let w = 1; w < header.length; w++) if (!rows[i]![w]?.startsWith('|')) yield [header[w]!, Number(rows[i]![0]), rows[i]![w] ?? ''];
  };
}

// The text that is expected, the format, the value
for (const name of ['Date', 'Elapsed', 'Number', 'Text', 'General']) {
  const { sheets, calculation: { date1904 } } = await readWorkbook(readFileSync(join(process.env['HOME']!, `tenoffice/corpus/poi/test-data/spreadsheet/${name}FormatTests.xlsx`)));
  const { grid } = sheets.find((sheet) => sheet.name === 'Tests')!;
  tables[`${name}FormatTests.xlsx`] = function* () {
    for (let row = 1; row <= grid.used!.bottom; row++) {
      const [expected, code, value] = [0, 1, 2].map((column) => grid.cell(row, column)?.value);
      if (typeof code === 'string' && value !== undefined && typeof value !== 'object') yield [code, value, String(expected ?? ''), date1904];
    }
  };
}

for (const [name, cases] of Object.entries(tables)) {
  const wrong: string[] = [];
  let count = 0;
  for (const [code, value, expected, date1904 = false] of cases()) {
    count++;
    let actual: string;
    try { actual = show(code, value, date1904); } catch (error) { actual = String(error); }
    if (actual !== expected) wrong.push(`${JSON.stringify(value)} as ${code}: '${actual}', not '${expected}'`);
  }
  console.log(`${name}: ${count - wrong.length} of ${count}`);
  const step = name === process.argv[3] ? 1 : Math.max(1, Math.floor(wrong.length / 12));
  for (let i = 0; i < wrong.length; i += step) console.log('   ', wrong[i]);
}
