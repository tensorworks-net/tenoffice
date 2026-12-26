// The lines of text on a document's pages beside those of its reference, where their text differs or begins or ends more than
// a point away. Best for the trials whose pages
// Word itself saved (tools/reference/word.ts): there a line that begins elsewhere is a rule of Word's that we do not know.
//
//   ./dev node tools/compare/lines.ts <part of a path, or hash> [pages, such as 3-5] [--word or --office] [--all]
import { parseArgs } from 'node:util';
import { findDocuments, readDocument } from '../documents.ts';
import type { Word } from './words.ts';

const { values: { word = false, office = false, all = false }, positionals: [wanted, range = '1-20'] } = parseArgs({ allowPositionals: true,
  options: { word: { type: 'boolean' }, office: { type: 'boolean' }, all: { type: 'boolean' } } });
if (word || office) process.env.AGAINST = office ? 'office' : 'word'; // read by what is loaded now
const { layOut, pdfOf, picturesOf } = await import('./ours.ts'), { wordsInFile, wordsOfPdf } = await import('./pdf-words.ts'), { referenceOf } = await import('./reference.ts');

interface Line { readonly page: number; readonly y: number; readonly x: number; readonly right: number; readonly text: string }
const ONE_LINE = 3, APART = 1, MOVED = 0.6, AHEAD = 12;      // points, and lines in which one is looked for again

function linesOf(words: readonly Word[], from: number): Line[] {
  const lines: { page: number; y: number; words: Word[] }[] = [];
  for (const one of words) {
    const line = lines.find(({ page, y }) => page === one.page && Math.abs(y - one.y) < ONE_LINE);
    if (line) line.words.push(one);
    else lines.push({ page: one.page, y: one.y, words: [one] });
  }
  return lines.filter(({ page }) => page + 1 >= from).sort((a, b) => a.page - b.page || a.y - b.y).map(({ page, y, words: own }) => {
    const sorted = own.toSorted((a, b) => a.x - b.x);
    return { page, y, x: sorted[0]!.x, right: Math.max(...sorted.map(({ right }) => right)), text: sorted.map(({ text }) => text).join(' ') };
  });
}

const [from = 1, to = from] = range.split('-').map(Number), files = wanted ? await findDocuments(wanted) : [];
if (!files.length) console.log('usage: ./dev node tools/compare/lines.ts <part of a path, or hash> [pages, such as 3-5] [--word or --office] [--all]');
for (const file of files.slice(0, 5)) {
  if (files.length > 1) console.log(file.path);
  const opened = await readDocument(file), pages = await layOut(opened, to);
  const theirs = linesOf(await wordsInFile(`${referenceOf(file.sha256!)}/doc.pdf`, to), from);
  const ours = linesOf(await wordsOfPdf(pdfOf(pages, await picturesOf(opened, pages), { createCanvas: undefined }), to), from);
  const letters = ({ text }: Line): string => text.normalize('NFKC').replace(/[\s\u00ad]/g, '');
  const say = (whose: string, line: Line | undefined): void => {
    if (line) console.log(`${whose.padEnd(7)}p${line.page + 1} y${line.y.toFixed(1).padStart(6)} ${line.x.toFixed(1)}-${line.right.toFixed(1)}  ${line.text}`);
  };
  const same = (line: Line | undefined, list: readonly Line[], start: number): number => {
    const at = line ? list.slice(start, start + AHEAD).findIndex((other) => letters(other) === letters(line)) : -1;
    return at < 0 ? Infinity : at;
  };
  let shift = 0;
  for (let i = 0, k = 0; i < theirs.length || k < ours.length;) {
    const down = same(theirs[i], ours, k), up = same(ours[k], theirs, i);
    if (down === 0) {
      const one = theirs[i++]!, other = ours[k++]!, lower = other.page === one.page ? other.y - one.y : 0;
      if (all && Math.abs(lower - shift) > MOVED) console.log(`       ours from here on ${lower.toFixed(1)} lower`);
      shift = lower;
      const isApart = Math.abs(one.x - other.x) > APART || Math.abs(one.right - other.right) > APART;
      if (all || isApart) say(isApart ? 'theirs' : '', one);
      if (isApart) say('ours', other);
    } else if (down <= up && down < Infinity) say('ours', ours[k++]);
    else if (up < Infinity) say('theirs', theirs[i++]);
    else {
      say('theirs', theirs[i++]);
      say('ours', ours[k++]);
    }
  }
}
