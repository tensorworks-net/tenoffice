// Takes the workbooks of the corpus with macros through the other formats that have them, and looks whether they arrive:
//
//   ./dev node test/xls-macros.corpus.ts [--every 3] [--seconds 800] [--save <directory> --most 20]
//
// `--save` keeps some as they were (before/…) and as an xlsm of ours (after/…), to compare what another program finds in them.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { DocumentError } from '../src/core/error.ts';
import { readCfb, type CfbStorage } from '../src/core/package/cfb.ts';
import type { Workbook } from '../src/sheets/model.ts';
import { codeNameOf, macrosOf } from '../src/sheets/xls/macros.ts';
import { xls } from '../src/sheets/xls/index.ts';
import { xlsb } from '../src/sheets/xlsb/index.ts';
import { xlsm } from '../src/sheets/xlsx/index.ts';
import { ranInQueue } from '../tools/compare/queue.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';

const { values: { every, seconds, save, most } } = parseArgs({
  options: {
    every: { type: 'string', default: '1' }, seconds: { type: 'string', default: '1000' }, save: { type: 'string' },
    most: { type: 'string', default: '20' },
  },
});
const FORMATS = { xls, xlsm, xlsb };

function* streams({ entries }: CfbStorage, path = ''): Generator<string> {
  for (const [name, entry] of entries) {
    if ('read' in entry) yield `${path}${name}=${Buffer.from(entry.read()).toString('base64')}`;
    else yield* streams(entry, `${path}${name}/`);
  }
}
// All that matters: every stream, and what the workbook and its sheets are called.
function said(workbook: Workbook): string | undefined {
  const macros = macrosOf(workbook.kept);
  if (!macros) return undefined;
  return JSON.stringify([
    [...streams(readCfb(macros))].sort(), codeNameOf(workbook.extra) ?? 'ThisWorkbook', workbook.sheets.map(({ code }) => code),
  ]);
}

async function main(): Promise<void> {
  if (await ranInQueue()) return;
  const start = Date.now(), counts: Record<string, number> = {}, problems: string[] = [];
  const count = (what: string): void => { counts[what] = (counts[what] ?? 0) + 1; };
  let saved = 0;
  if (save) for (const directory of ['before', 'after']) mkdirSync(join(save, directory), { recursive: true });
  const documents = (await corpus()).filter(({ format, flags }) => /^(xls|xlt|xlsm|xltm|xlsb)$/.test(format) && flags.includes('macro'));
  for (const { path, sha256, format, password } of documents.filter((_, i) => i % Number(every) === 0)) {
    if (Date.now() - start > Number(seconds) * 1000) break;
    try {
      const data = readFileSync(join(LAB, 'corpus', path)), own = format === 'xlt' ? 'xls' : format === 'xltm' ? 'xlsm' : format;
      const workbook = await FORMATS[own as keyof typeof FORMATS].read!(new Uint8Array(data), password === undefined ? {} : { password });
      const before = said(workbook);
      count(before ? own : `${own} without`);
      if (!before) { problems.push(`none in ${path}`); continue; }
      for (const [name, { read, write }] of Object.entries(FORMATS)) {
        const file = await write!(workbook), after = said(await read!(file)), isSame = after === before;
        count(`${own} → ${name} ${isSame ? 'same' : 'other'}`);
        if (!isSame) problems.push(`${own} → ${name} ${path}\n   ${before.length}: ${before.slice(-200)}\n   ${after?.length}: ${after?.slice(-200)}`);
        if (save && own === 'xls' && name === 'xlsm' && saved < Number(most) && data.length < 400_000) {
          saved++;
          writeFileSync(join(save, 'before', `${sha256.slice(0, 12)}.xls`), data);
          writeFileSync(join(save, 'after', `${sha256.slice(0, 12)}.xlsm`), file);
        }
      }
    } catch (error) {
      count(error instanceof DocumentError ? 'refused' : 'crashed');
      problems.push(`${path}: ${error instanceof DocumentError ? error.message : (error as Error).stack}`);
    }
  }
  console.log(counts);
  console.log(problems.slice(0, 40).join('\n'));
}
await main();
