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

async function measure(name: string, data: Uint8Array): Promise<void> {
  const whole = Package.read(data), before = process.cpuUsage(),
    workbook = await readPackage(whole),
    { user, system } = process.cpuUsage(before), runs = user + system > 1e6 ? 1 : 3,
    { names } = whole,
    bytes = names.reduce((sum, part) => sum + (whole.data(part)?.length ?? 0), 0);
  const isXml = (file: Package, part: string): boolean => /xml$/.test(file.type(part));
  const phases = {
    inflate: time(() => {
      const file = Package.read(data);
      for (const part of names) file.data(part);
    }, runs),
    scan: time(() => {
      const file = Package.read(data);
      for (const part of names) if (isXml(file, part)) scanXml(file.text(part), { open() {}, close() {} });
    }, runs),
    read: await timeOf(() => readPackage(Package.read(data)), runs),
    make: time(() => writePackage(workbook, { type: TYPE, macros: true }), runs),
    write: time(() => writePackage(workbook, { type: TYPE, macros: true }).write(), runs),
  };
  const cells = workbook.sheets.reduce((sum, { grid }) => { for (const _ of grid.cells()) sum++; return sum; }, 0);
  console.log(
    [(data.length / 1e6).toFixed(1), (bytes / 1e6).toFixed(0), cells, ...Object.values(phases).map((ms) => ms.toFixed(0))]
      .map((text) => String(text).padStart(8))
      .join(''),
    ` ${name}`,
  );
}

console.log(['MB', 'inflated', 'cells', 'inflate', '+scan', 'read', 'make', 'write'].map((text) => text.padStart(8)).join(''));
if (!wanted.length) await measure('100,000 rows', writePackage(sheetOfSales(), { type: TYPE, macros: false }).write());
const paths = wanted.some((name) => !existsSync(name)) ? (await corpus()).map(({ path }) => path) : [];
for (const one of wanted) {
  if (existsSync(one)) await measure(basename(one), readFileSync(one));
  else
    for (const path of paths.filter((path) => path.includes(one)).slice(0, 5))
      await measure(path, readFileSync(join(LAB, 'corpus', path)));
}
