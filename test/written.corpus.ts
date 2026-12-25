// How files that we wrote look in LibreOffice, compared with how it shows the originals: `./dev node test/written.corpus.ts
// <directory of PDFs> <directory of the originals' PDFs> [--show <n>]`, with the same names in both. For .doc:
//
//   ./dev node test/doc-write.corpus.ts --out <written>      ./dev node test/xls.convert.ts doc pdf --directory <written>
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { loadImage } from '@napi-rs/canvas';
import { scoreOf } from '../tools/compare/measure.ts';
import { likeness, type Pixels } from '../tools/compare/pictures.ts';
import { wordsInFile } from '../tools/compare/pdf-words.ts';
import { compareWords } from '../tools/compare/words.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';
import { canvas } from '../tools/environment.ts';
import { parseBoxes } from '../tools/reference/render.ts';

const { values: { show = '30' }, positionals: [ours = '', theirs = ''] } = parseArgs({ allowPositionals: true, options: { show: { type: 'string' } } });
const paths = new Map((await corpus()).map(({ sha256, path }) => [sha256.slice(0, 12), path])), results: { name: string; score: number; about: string }[] = [];
const work = mkdtempSync(join(LAB, 'tmp/written-')), PAGES = 3, PAGES_OF_WORDS = 200;

const pagesOf = (pdf: string): ReturnType<typeof parseBoxes>['pages'] => {
  const html = join(work, 'words.html');
  execFileSync('pdftotext', ['-bbox-layout', '-l', String(PAGES_OF_WORDS), pdf, html], { stdio: 'ignore' });
  return parseBoxes(readFileSync(html, 'utf8')).pages;
};
async function picturesOf(pdf: string): Promise<Pixels[]> {
  execFileSync('pdftoppm', ['-r', '60', '-l', String(PAGES), '-png', pdf, join(work, 'page')], { stdio: 'ignore' });
  const pictures: Pixels[] = [];
  for (const name of readdirSync(work).filter((file) => file.endsWith('.png')).sort()) {
    const image = await loadImage(join(work, name)), { canvas: copy, context } = canvas(image.width, image.height);
    copy.getContext('2d').drawImage(image, 0, 0);
    pictures.push(context.getImageData(0, 0, image.width, image.height));
    rmSync(join(work, name));
  }
  return pictures;
}

let missing = 0;
for (const file of readdirSync(ours).filter((name) => name.endsWith('.pdf'))) {
  if (!existsSync(join(theirs, file))) { missing++; continue; }
  const pages = pagesOf(join(ours, file)), expected = pagesOf(join(theirs, file)), text = compareWords(await wordsInFile(join(ours, file), PAGES_OF_WORDS), await wordsInFile(join(theirs, file), PAGES_OF_WORDS));
  const pictures = await picturesOf(join(ours, file)), looks = (await picturesOf(join(theirs, file))).map((picture, i) => (pictures[i] ? Math.round(likeness(pictures[i], picture) * 1000) / 1000 : 0));
  const score = scoreOf({ pages: pages.length, expectedPages: expected.length, text, looks }), share = (part: number): string => `${Math.round(part * 1000) / 10} %`;
  results.push({ name: file, score, about: `pages ${pages.length}/${expected.length}, missing ${share(text.missing)}, extra ${share(text.extra)}, on their line ${share(text.line)}, looks ${looks.join(' ')}${text.first ? `, first "${text.first.text}" on ${text.first.page}` : ''}` });
}
rmSync(work, { recursive: true, force: true });
results.sort((a, b) => a.score - b.score);
const above = (least: number): number => results.filter(({ score }) => score >= least).length;
console.log({
  files: results.length, withoutOriginal: missing, same: above(99.5), alike: above(95) - above(99.5), different: results.length - above(95),
  average: Math.round(results.reduce((sum, { score }) => sum + score, 0) / results.length * 10) / 10,
});
for (const { name, score, about } of results.slice(0, Number(show))) if (score < 99.5) console.log(`${score}  ${paths.get(basename(name, '.pdf')) ?? ''} (${name})\n    ${about}`);
