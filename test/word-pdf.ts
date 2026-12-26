// Where Word has put the text of whole documents, from the PDFs that it saved of them (tools/reference/word.ts). In them a
// letter stands where Word had it in its layout, to a hundredth of a point.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { wordsInFile } from '../tools/compare/pdf-words.ts';
import { LAB } from '../tools/corpus/source.ts';
import type { WordText } from './word-thumbnail.ts';

const DIRECTORY = join(LAB, 'reference-word'), MOST_PAGES = 300;

// The documents there are, by their path in the corpus.
export function wordPdfs(): Map<string, string> {
  if (!existsSync(DIRECTORY)) return new Map();
  return new Map(readdirSync(DIRECTORY).flatMap((name): [string, string][] => {
    const meta = join(DIRECTORY, name, 'meta.json');
    return existsSync(meta) ? [[(JSON.parse(readFileSync(meta, 'utf8')) as { path: string }).path, join(DIRECTORY, name, 'doc.pdf')]] : [];
  }));
}

// The words of each page, in the order Word wrote them in.
export async function pdfPages(file: string): Promise<WordText[][]> {
  const pages: WordText[][] = [];
  for (const { text, page, x, right, y, size } of await wordsInFile(file, MOST_PAGES))
    (pages[page] ??= []).push({ text, x, y, end: right, size, font: '', turned: false });
  return Array.from(pages, (page) => page ?? []);
}
