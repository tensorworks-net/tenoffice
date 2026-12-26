// Slicers and timelines of real workbooks: read, written as xlsx and as xlsb, and read again. What differs is told.
//   ./dev node test/slicers.corpus.ts [part of a path]… [--list files.txt] [--write folder] [--show]
// Without a list it looks through all workbooks for those that have any, 26 of them when it was written.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { read, write } from '../src/sheets/index.ts';
import type { Workbook } from '../src/sheets/model.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';

const { values: { list, show, write: folder }, positionals } = parseArgs({
  allowPositionals: true, options: { list: { type: 'string' }, show: { type: 'boolean' }, write: { type: 'string' } },
});
// The names of the parts of a package can be read without opening it.
const hasSlicers = (path: string): boolean => {
  const data = readFileSync(path);
  return data.includes('slicerCaches/') || data.includes('timelineCaches/');
};
const isWanted = (path: string): boolean => path !== '' && (!positionals.length || positionals.some((part) => path.includes(part)));
const paths = list !== undefined
  ? readFileSync(list, 'utf8').split('\n').map((line) => line.split('\t')[0]!).filter(isWanted)
  : (await corpus()).filter(({ format, path }) => /^xl[st][xmb]$/.test(format) && isWanted(path)).map(({ path }) => join(LAB, 'corpus', path)).filter(hasSlicers);

const slicersOf = ({ sheets, names }: Workbook) => ({
  names: names.map(({ name }) => name).filter((name) => /slicer|timeline/i.test(name)),
  slicers: sheets.flatMap(({ name, drawings = [], pivots = [] }) => [
    ...drawings.flatMap(({ slicer, drawing, anchor }) => (slicer ? [{ sheet: name, called: drawing.name, anchor, slicer }] : [])),
    ...pivots.map((pivot) => ({ pivot: pivot.name, fields: pivot.fields })),
  ]),
});
let count = 0;
for (const path of paths) {
  const warnings: string[] = [], onWarning = ({ message }: { message: string }): void => { warnings.push(message); };
  try {
    const book = await read(new Uint8Array(readFileSync(path)), { onWarning }), before = slicersOf(book);
    const own = before.slicers.filter((one) => 'slicer' in one).length;
    count += own;
    console.log(path.split('/').at(-1), own, 'slicers', before.names.join(' '), warnings.filter((one) => /slicer|timeline/i.test(one)).join('; '));
    if (show) console.log(JSON.stringify(before.slicers.filter((one) => 'slicer' in one), null, 1).slice(0, 6000));
    for (const format of ['xlsx', 'xlsb'] as const) {
      const lost: string[] = [];
      const data = await write(book, format, { onWarning: ({ message }) => { lost.push(message); } }), after = slicersOf(await read(data));
      if (folder) writeFileSync(`${folder}/${path.split('/').at(-1)!.replaceAll('.', '-')}.${format}`, data);
      const [a, b] = [JSON.stringify(before), JSON.stringify(after)];
      let at = 0;
      while (at < a.length && a[at] === b[at]) at++;
      if (a !== b) console.log(`  ${format} differs: ${a.slice(Math.max(0, at - 80), at + 200)}\n           now: ${b.slice(Math.max(0, at - 80), at + 200)}`);
      if (lost.some((one) => /slicer|timeline/i.test(one))) console.log(`  ${format}: ${lost.join('; ')}`);
    }
  } catch (error) {
    console.log(path, String(error instanceof Error ? error.stack : error).slice(0, 600));
  }
}
console.log(count, 'slicers in', paths.length, 'workbooks');
