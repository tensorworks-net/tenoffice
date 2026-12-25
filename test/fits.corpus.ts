// Whether all that is in the documents of the corpus fits, as `fits` of src/slides/edit, src/word/edit and src/sheets/edit
// has it: `./dev node test/fits.corpus.ts [part of a path] [--every 1]`. What does not fit would be refused if
// somebody put it into a document that is shared. Says for each place what is there, and in which file.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { fits as fitsInSheets, fitsCell } from '../src/sheets/edit/fits.ts';
import type { Cell, Workbook } from '../src/sheets/model.ts';
import { fits } from '../src/slides/edit/index.ts';
import { fits as fitsInText } from '../src/word/edit/fits.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus, openDocument } from '../tools/documents.ts';
import { misfits, type Found } from './misfits.ts';

const { values: { every }, positionals: [wanted = ''] } = parseArgs({
  allowPositionals: true, options: { every: { type: 'string', default: '1' } },
});
// Sheets are put into a workbook one by one, and cells into their grids.
function* misfitsInSheets({ kind: _, sheets, ...rest }: Workbook): Generator<Found> {
  for (const [key, value] of Object.entries(rest)) if (value !== undefined) yield* misfits(fitsInSheets, [key], value);
  for (const { grid, ...sheet } of sheets) {
    const { cells = [], rows = [], columns = [] } = JSON.parse(JSON.stringify(grid)) as Partial<Plain>;
    for (const [, , { format = {}, ...content }] of cells) {
      if (!fitsCell('content', content)) yield ['sheets/*/grid/cells/content', content];
      for (const [key, value] of Object.entries(format)) if (!fitsCell(key, value)) yield [`sheets/*/grid/cells/${key}`, value];
    }
    for (const [what, lines] of [['rows', rows], ['columns', columns]] as const) {
      for (const [key, value] of lines.flatMap(([, , info]) => Object.entries(info))) {
        yield* misfits(fitsInSheets, ['sheets', '*', 'grid', what, 'props', key], value);
      }
    }
    for (const [key, value] of Object.entries(sheet)) if (value !== undefined) yield* misfits(fitsInSheets, ['sheets', '*', key], value);
  }
}
type Lines = readonly (readonly [number, number, object])[];
interface Plain { readonly cells: readonly (readonly [number, number, Cell])[]; readonly rows: Lines; readonly columns: Lines }

const counts = { files: 0, 'not read': 0, 'do not fit': 0 }, places = new Map<string, { count: number; example: string }>();
let stopped = false;
process.on('SIGTERM', () => { stopped = true; });
for (const { path } of (await corpus()).filter(({ path }, i) => path.includes(wanted) && i % Number(every) === 0)) {
  await new Promise(setImmediate);
  if (stopped) break;
  let found: Found[];
  try {
    const { app, document } = await openDocument(new Uint8Array(readFileSync(join(LAB, 'corpus', path))), path);
    found = app === 'sheets'
      ? [...misfitsInSheets(document as Workbook)]
      : [...misfits(app === 'slides' ? fits : fitsInText, [], document)];
  } catch { counts['not read']++; continue; }
  counts.files++;
  if (found.length) counts['do not fit']++;
  for (const [place, value] of found) {
    const known = places.get(place);
    if (known) known.count++;
    else places.set(place, { count: 1, example: `${JSON.stringify(value)?.slice(0, 240)}  ${path}` });
  }
}
console.log(counts);
for (const [place, { count, example }] of [...places].sort((a, b) => b[1].count - a[1].count).slice(0, 80)) {
  console.log(`${count} × ${place}\n    ${example}`);
}
