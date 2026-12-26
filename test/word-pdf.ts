// Where Word has put the text of whole documents, from the PDFs that it saved of them (tools/reference/word.ts). In them a
// letter stands where Word had it in its layout, to a hundredth of a point.
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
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

// A row of a table: where the lines beside its cells stand, and all words between them.
export interface WordRow {
  readonly page: number;
  readonly top: number;
  readonly bottom: number;
  readonly edges: readonly number[];
  readonly text: string;
}

// Word draws a table's lines as filled rectangles, and those beside the cells for each row anew.
export async function pdfRows(file: string): Promise<WordRow[]> {
  const words = await pdfPages(file), rows: WordRow[] = [];
  const { stdout } = spawn('mutool', ['trace', file, `1-${MOST_PAGES}`], { stdio: ['ignore', 'pipe', 'ignore'] });
  let page = -1, matrix: readonly number[] = [], corners: [number, number][] | undefined, found = new Map<string, { top: number; bottom: number; edges: number[] }>();
  const finish = (): void => {
    for (const { top, bottom, edges } of [...found.values()].sort((a, b) => a.top - b.top || a.edges[0]! - b.edges[0]!)) {
      const across = edges.sort((a, b) => a - b).filter((x, i) => !i || x - edges[i - 1]! > 1), [left, right] = [across[0]!, across.at(-1)!];
      const inside = (words[page] ?? []).filter(({ x, y }) => y > top && y <= bottom && x > left && x < right);
      rows.push({ page, top, bottom, edges: across, text: inside.map(({ text }) => text).join(' ') });
    }
    found = new Map();
  };
  for await (const line of createInterface({ input: stdout })) {
    if (line.includes('<page')) { finish(); page++; }
    else if (line.includes('<fill_path')) { matrix = / transform="([^"]*)"/.exec(line)![1]!.split(' ').map(Number); corners = []; }
    else if (line.includes('</fill_path')) {
      const xs = corners!.map(([x]) => x), ys = corners!.map(([, y]) => y), left = Math.min(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
      const thick = Math.max(...xs) - left;
      if (corners!.length === 4 && thick < 8 && bottom - top > 5 && bottom - top > 1.5 * thick) {
        const key = `${top.toFixed(1)} ${bottom.toFixed(1)}`, row = found.get(key) ?? { top, bottom, edges: [] };
        row.edges.push(left + thick / 2);
        found.set(key, row);
      }
      corners = undefined;
    } else if (corners) {
      const point = / x="([^"]*)" y="([^"]*)"/.exec(line), [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = matrix;
      if (point) { const x = Number(point[1]), y = Number(point[2]); corners.push([a * x + c * y + e, b * x + d * y + f]); }
    }
  }
  finish();
  return rows;
}
