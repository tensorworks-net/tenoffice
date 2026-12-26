// How long workbooks take to read and to write, by phase: ./dev node test/sheets.speed.ts [files, or parts of paths in the corpus]
// Without any, an export of 100,000 rows with ten columns. Processor time in milliseconds, the least of three runs,
// or that of the only one for what takes seconds.
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { sheetOfSales } from '../examples/sheets/export.ts';
import { Package } from '../src/core/package/opc.ts';
import { scanXml } from '../src/core/package/xml.ts';
import { readPackage } from '../src/sheets/xlsx/read.ts';
import { writePackage } from '../src/sheets/xlsx/write.ts';
import { time, timeOf } from '../tools/bench/time.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';

const TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml', wanted = process.argv.slice(2);

const say = (text: string): void => { process.stdout.write(text.padStart(9)); };

// Each number is said as soon as it is known, for a busy machine may end this before the last.
async function measure(name: string, data: Uint8Array): Promise<void> {
  const whole = Package.read(data), before = process.cpuUsage(),
    workbook = await readPackage(whole),
    first = process.cpuUsage(before).user / 1000, runs = first > 1000 ? 1 : 3,
    { names } = whole, isXml = (part: string): boolean => /xml$/.test(whole.type(part));
  const cells = workbook.sheets.reduce((sum, { grid }) => { for (const _ of grid.cells()) sum++; return sum; }, 0);
  say((data.length / 1e6).toFixed(1));
  say((names.reduce((sum, part) => sum + (whole.data(part)?.length ?? 0), 0) / 1e6).toFixed(0));
  say(String(cells));
  const phase = (ms: number): void => say(ms.toFixed(0));
  const eachPart = (work: (file: Package, part: string) => void) => () => {
    const file = Package.read(data);
    for (const part of names) work(file, part);
  };
  phase(time(eachPart((file, part) => file.data(part)), runs));
  phase(time(eachPart((file, part) => { if (isXml(part)) scanXml(file.text(part), { open() {}, close() {} }); }), runs));
  phase(runs === 1 ? first : Math.min(first, await timeOf(() => readPackage(Package.read(data)), runs - 1)));
  phase(await timeOf(() => writePackage(workbook, { type: TYPE, macros: true }), runs));
  phase(await timeOf(async () => (await writePackage(workbook, { type: TYPE, macros: true })).writeAside(), runs));
  console.log(` ${name}`);
}

console.log(['MB', 'inflated', 'cells', 'inflate', '+scan', 'read', 'make', 'write'].map((text) => text.padStart(9)).join(''));
if (!wanted.length) await measure('100,000 rows', await (await writePackage(sheetOfSales(), { type: TYPE, macros: false })).writeAside());
const paths = wanted.some((name) => !existsSync(name)) ? (await corpus()).map(({ path }) => path) : [];
for (const one of wanted) {
  if (existsSync(one)) await measure(basename(one), readFileSync(one));
  else
    for (const path of paths.filter((path) => path.includes(one)).slice(0, 5))
      await measure(path, readFileSync(join(LAB, 'corpus', path)));
}
