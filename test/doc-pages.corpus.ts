// Compares our pages of .doc files with how many Word counted when it saved them, which is among their properties:
//
//   ./dev node test/doc-pages.corpus.ts [part of a path] [--sample 300] [--worst 30] [--jobs 3] [--all]
//
// Word does not always finish counting before it saves, so files that say one page are left out, and a single file proves
// nothing. Left out are those in fonts of which the lab does not have the measures, too; --all takes them all.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { isCfb, readCfb, readStream } from '../src/core/package/cfb.ts';
import { loadPainters } from '../src/core/drawing/paint/load.ts';
import { read } from '../src/word/doc/read.ts';
import { layoutDocument } from '../src/word/layout/index.ts';
import type { WordDocument } from '../src/word/model.ts';
import { answer, ask } from './word-layout.common.ts';
import { sameMetrics } from './word-marks.ts';

interface Result { readonly skipped?: string; readonly error?: string; readonly expected?: number; readonly pages?: number }

const PAGES = 14, PROGRAM = 18, HEAD = 48, MOST = 400;

// [MS-OLEPS]: a number and a text of the first set of properties.
function countedPages(data: Uint8Array): number | string {
  const stream = isCfb(data) ? readStream(readCfb(data), '\x05SummaryInformation') : undefined;
  if (!stream || stream.length < HEAD + 8) return 'no properties';
  const bytes = Buffer.from(stream), set = bytes.readUInt32LE(HEAD - 4), places = new Map<number, number>();
  for (let i = 0; i < bytes.readUInt32LE(set + 4); i++) places.set(bytes.readUInt32LE(set + 8 + i * 8), set + bytes.readUInt32LE(set + 12 + i * 8) + 4);
  const program = places.get(PROGRAM), pages = places.get(PAGES);
  if (program === undefined || !bytes.toString('latin1', program + 4, program + 40).startsWith('Microsoft')) return 'not by Word';
  return pages === undefined ? 'not counted' : bytes.readInt32LE(pages);
}

const fontsIn = ({ body, styles, defaults }: WordDocument): Set<string> =>
  new Set([...JSON.stringify([body, defaults, Object.values(styles).filter(({ basedOn }) => !basedOn)]).matchAll(/"latin":"([^"]+)"/g)].map(([, name]) => name!));

async function check(path: string, all: boolean): Promise<Result> {
  const data = readFileSync(path), expected = countedPages(data);
  if (typeof expected === 'string') return { skipped: expected };
  if (!all && expected < 2) return { skipped: 'one page, or not counted' };
  if (expected > MOST) return { skipped: 'too long' };
  const document = read(data, {});
  if (!all && [...fontsIn(document)].some((name) => !sameMetrics(name))) return { skipped: 'other fonts' };
  const { labFonts } = await import('../tools/lab-fonts.ts');
  return { expected, pages: layoutDocument(document, { fonts: labFonts({ likeOffice: true, lineMeasures: 'windows' }), markup: 'final', ...await loadPainters(document) }).finish().pages.length };
}

if (process.send) {
  answer(({ path, all }: { path: string; all: boolean }) => check(path, all));
} else {
  const { corpus } = await import('../tools/documents.ts'), { LAB } = await import('../tools/corpus/source.ts');
  const { values: { sample = '1e9', worst = '30', jobs = '3', all = false }, positionals: [wanted = ''] } = parseArgs({
    allowPositionals: true, options: { sample: { type: 'string' }, worst: { type: 'string' }, jobs: { type: 'string' }, all: { type: 'boolean' } },
  });
  const documents = (await corpus()).filter(({ format, path, password }) => (format === 'doc' || format === 'dot') && !password && path.includes(wanted))
    .toSorted((a, b) => (a.sha256 < b.sha256 ? -1 : 1)).slice(0, Number(sample));
  const results: (Result & { readonly path: string })[] = [], shown = (list: readonly string[]): void => { for (const line of list.slice(0, Number(worst))) console.log(`  ${line}`); };
  await ask(import.meta.filename, documents.map(({ path }) => ({ path: join(LAB, 'corpus', path), all })), { jobs: Number(jobs), seconds: 40 },
    ({ path }, result: Result) => { results.push({ ...result, path: path.replace(/^.*\/corpus\//, '') }); });
  const laidOut = results.flatMap(({ path, expected, pages }) => (expected && pages ? [{ path, expected, pages, off: (pages - expected) / expected }] : []));
  const within = (most: number): string => `${((100 * laidOut.filter(({ off }) => Math.abs(off) <= most).length) / (laidOut.length || 1)).toFixed(0)}%`;
  console.log(`${results.length} files, ${laidOut.length} compared: ${within(0)} have as many pages as Word counted, ${within(0.05)} within 5%, ${laidOut.filter(({ off }) => off > 0).length} more, ${laidOut.filter(({ off }) => off < 0).length} fewer`);
  for (const [why, list] of Map.groupBy(results.filter(({ skipped }) => skipped), ({ skipped }) => skipped)) console.log(`  ${list.length} ${why}`);
  const errors = results.filter(({ error }) => error);
  console.log(`failed ${errors.length}`);
  shown(errors.map(({ path, error }) => `${path}: ${error}`));
  console.log('The worst');
  shown(laidOut.filter(({ off }) => off).sort((a, b) => Math.abs(b.off) - Math.abs(a.off)).map(({ path, expected, pages }) => `${path}: ${pages} for ${expected}`));
}
