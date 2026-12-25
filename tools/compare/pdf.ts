// The PDF of a document, looked at by others: qpdf says whether the file is sound, Poppler what the page looks like and
// which words are where. All of that has to be what we drew ourselves.
import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { promisify } from 'node:util';
import { NotThere, readDocument } from '../documents.ts';
import { canvas } from '../environment.ts';
import { describe } from './measure.ts';
import { fontsOfPage, layOut, painted, pdfOf, picturesOf, rasterized } from './ours.ts';
import { wordsInFile } from './pdf-words.ts';
import { strangeness } from './pictures.ts';
import type { Task } from './pool.ts';
import { wordsOf } from './scene-words.ts';
import { compareWords } from './words.ts';

export interface PdfResult {
  readonly path: string;
  readonly status: 'ok' | 'crashed' | 'missing' | 'empty';
  readonly error?: string;
  readonly unsound?: string;               // what qpdf has to say
  readonly missing?: number;               // the share of our words that nobody finds in it
  readonly off?: number;                   // how far they are from where we drew them: the median, in points
  readonly strange?: number;               // `strangeness` of the page that differs most from what a canvas shows
  readonly size?: number;                  // bytes a page
  readonly time?: number;                  // milliseconds of computing a page
}

const MOST_PAGES = 5, DPI = 96;
const run = promisify(execFile);

export async function checkPdf({ file, path, output }: Task & { type: 'pdf' }): Promise<PdfResult> {
  try {
    const opened = await readDocument(file), pages = await layOut(opened, MOST_PAGES, { tagged: true });
    if (!pages.length) return { path, status: 'empty' };
    const images = await picturesOf(opened, pages), start = process.cpuUsage();
    const data = pdfOf(pages, images, { properties: opened.document.properties });
    const { user, system } = process.cpuUsage(start);
    await mkdir(dirname(output), { recursive: true });
    await writeFile(output, data);

    const unsound = await run('qpdf', ['--check', output], { timeout: 60_000, maxBuffer: 1 << 26 }).then(() => undefined, ({ stdout, stderr }) => `${stdout}${stderr}`.split('\n').find((line) => /WARNING|ERROR|error/i.test(line)) ?? 'qpdf fails');
    const found = compareWords(await wordsInFile(output, MOST_PAGES), wordsOf(pages, { fonts: fontsOfPage(pages[0]), context: canvas(1, 1).context }));
    const drawn = await rasterized(data, DPI);
    const strange = Math.max(...pages.map((page, i) => (drawn[i] ? strangeness(drawn[i], painted(page, images, DPI)) : 1)));
    return {
      path, status: 'ok', unsound: unsound?.replaceAll(output, 'it'), strange, missing: found.words ? found.missing : 0, off: found.median ?? 0,
      size: Math.round(data.length / pages.length), time: Math.round((user + system) / 1000 / pages.length),
    };
  } catch (error) {
    return { path, status: error instanceof NotThere ? 'missing' : 'crashed', error: describe(error) };
  }
}
