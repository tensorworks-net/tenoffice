// One document of the corpus: opened, laid out and painted with tenoffice, and measured against LibreOffice's
// rendering of it.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadImage } from '@napi-rs/canvas';
import { paintScene } from '../../src/core/paint/canvas.ts';
import { imagesIn, loadImages } from '../../src/core/paint/images.ts';
import type { Page } from '../../src/core/paint/scene.ts';
import { LAB } from '../corpus/source.ts';
import { type DocumentFile, NotThere, type OpenedDocument, pagesOf, readDocument } from '../documents.ts';
import { canvas, decodeImage, fonts, paintOptions } from '../environment.ts';
import type { ReferenceMeta, ReferenceText } from '../reference/render.ts';
import { likeness, type Pixels } from './pictures.ts';
import { compareWords, type TextResult, type Word, wordsOf } from './words.ts';

export interface Result {
  readonly sha256: string;
  readonly path: string;                   // in the corpus
  readonly format: string;
  readonly status: 'ok' | 'crashed' | 'timeout' | 'missing';  // missing: the code for it is not written yet
  readonly error?: string;                 // and where, on one line
  readonly score: number;                  // 0–100, see `scoreOf`
  readonly pages?: number;
  readonly expectedPages?: number;
  readonly size?: boolean;                 // the share is not worth having: whether all pages have the right size
  readonly text?: TextResult;
  readonly looks?: readonly number[];      // of the first pages: `likeness`
  readonly time?: { readonly open: number; readonly layout: number; readonly paint: number }; // milliseconds
  readonly warnings?: readonly string[];
}

export interface MeasureOptions {
  readonly pictures: number;               // of how many pages the pictures are compared
}

const MOST_PAGES = 200;                    // as many as the reference has text for
export const referenceOf = (sha256: string): string => join(LAB, 'reference', sha256);

export interface Reference {
  readonly meta: ReferenceMeta;
  readonly pages: ReferenceText['pages'];
  readonly words: readonly Word[];
}

export async function readReference(sha256: string): Promise<Reference> {
  const read = async (name: string) => JSON.parse(await readFile(join(referenceOf(sha256), name), 'utf8'));
  const [meta, { pages }]: [ReferenceMeta, ReferenceText] = await Promise.all([read('meta.json'), read('text.json')]);
  return { meta, pages, words: pages.flatMap(({ words }, page) => words.map(([text, x, y, right, bottom]) => ({ text, page, x, y, right, bottom }))) };
}

export async function referencePicture(sha256: string, page: number): Promise<Pixels | undefined> {
  const file = join(referenceOf(sha256), `page-${String(page + 1).padStart(3, '0')}.png`);
  if (!existsSync(file)) return undefined;
  const image = await loadImage(file);
  const { canvas: copy, context } = canvas(image.width, image.height);
  copy.getContext('2d').drawImage(image, 0, 0);
  return context.getImageData(0, 0, image.width, image.height);
}

export async function ourPicture({ document }: OpenedDocument, page: Page, dpi: number): Promise<Pixels> {
  const scale = dpi / 72;
  const { canvas: sheet, context } = canvas(Math.round(page.width * scale), Math.round(page.height * scale));
  const images = await loadImages(document.media, imagesIn(page.scene), decodeImage);
  context.scale(scale, scale);
  paintScene(context, page.scene, { ...paintOptions, images });
  return context.getImageData(0, 0, sheet.width, sheet.height);
}

export async function layOut(opened: OpenedDocument, most = MOST_PAGES): Promise<Page[]> {
  const pages: Page[] = [];
  for (const page of await pagesOf(opened, { fonts })) {
    pages.push(page);
    if (pages.length >= most) break;
  }
  return pages;
}

const measuring = { fonts, context: canvas(1, 1).context };

export async function measure(file: DocumentFile & { readonly sha256: string }, { path, format }: { path: string; format: string }, { pictures }: MeasureOptions): Promise<Result> {
  const { sha256 } = file;
  const about = { sha256, path, format };
  try {
    const { meta, pages: expected, words } = await readReference(sha256);
    const times = [performance.now()];
    const opened = await readDocument(file);
    times.push(performance.now());
    const pages = await layOut(opened);
    times.push(performance.now());
    const looks: number[] = [];
    let painting = 0;
    for (let i = 0; i < Math.min(pictures, expected.length); i++) {
      const theirs = await referencePicture(sha256, i);
      if (!theirs) break;
      const start = performance.now();
      const ours = pages[i] && await ourPicture(opened, pages[i], meta.dpi ?? 96);
      painting += performance.now() - start;
      looks.push(ours ? round(likeness(ours, theirs), 3) : 0);
    }
    const expectedPages = Math.min(meta.pages ?? expected.length, MOST_PAGES);
    const result = {
      ...about,
      status: 'ok' as const,
      pages: pages.length,
      expectedPages,
      size: expected.every(({ width, height }, i) => !pages[i] || (Math.abs(pages[i].width - width) < 1 && Math.abs(pages[i].height - height) < 1)),
      text: rounded(compareWords(wordsOf(pages, measuring), words)),
      looks,
      time: { open: Math.round(times[1]! - times[0]!), layout: Math.round(times[2]! - times[1]!), paint: Math.round(painting) },
      warnings: opened.warnings.length ? [...new Set(opened.warnings.map(({ message }) => message))].slice(0, 20) : undefined,
    };
    return { ...result, score: scoreOf(result) };
  } catch (error) {
    return { ...about, status: error instanceof NotThere ? 'missing' : 'crashed', error: describe(error), score: 0 };
  }
}

// One number to sort by and to follow over time. A third for how the pages look; the rest for where the words are:
// on the right line of the right page, and there within a point or two; and a tenth for the number of pages.
export function scoreOf({ pages = 0, expectedPages = 0, text, looks = [] }: Pick<Result, 'pages' | 'expectedPages' | 'text' | 'looks'>): number {
  const parts: [weight: number, value: number][] = [[1, Math.min(pages, expectedPages) / (Math.max(pages, expectedPages) || 1)]];
  if (looks.length) parts.push([3, looks.reduce((sum, value) => sum + value, 0) / looks.length]);
  if (text?.words) parts.push([4, text.line * (1 - text.extra)], [2, text.page * 2 ** -((text.median ?? 0) / 4)]);
  return round((100 * parts.reduce((sum, [weight, value]) => sum + weight * value, 0)) / parts.reduce((sum, [weight]) => sum + weight, 0), 1);
}

const round = (value: number, digits: number): number => Math.round(value * 10 ** digits) / 10 ** digits;
const rounded = (text: TextResult): TextResult =>
  Object.fromEntries(Object.entries(text).map(([name, value]) => [name, typeof value === 'number' ? round(value, 4) : value])) as unknown as TextResult;

// The message and the place in our code it comes from: enough to tell one bug from another.
export function describe(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const place = error.stack?.split('\n').map((line) => /\((?:file:\/\/)?.*?\/((?:src|tools)\/[^)]+)\)|at (?:file:\/\/)?\S*?\/((?:src|tools)\/\S+)/.exec(line)).find(Boolean);
  return `${error.name}: ${error.message.split('\n')[0]!.slice(0, 200)}${place ? ` (${place[1] ?? place[2]})` : ''}`;
}
