// One document of the corpus: opened, laid out and painted with tenoffice, and measured against LibreOffice's
// rendering of it.
import { NotThere, readDocument } from '../documents.ts';
import type { Presentation } from '../../src/slides/model.ts';
import { another, lookAlike, mayChange } from './moment.ts';
import { layOut, painted, pdfOf, picturesOf, rasterized } from './ours.ts';
import { wordsOfPdf } from './pdf-words.ts';
import { likeness, sparing, strangeness } from './pictures.ts';
import type { Task } from './pool.ts';
import { against, MOST_PAGES, readReference, referenceName, referencePicture, referenceWords } from './reference.ts';
import { compareWords, type TextResult, type Word, withoutSymbols } from './words.ts';

export interface Result {
  readonly sha256: string;
  readonly path: string;                   // in the corpus
  readonly format: string;
  readonly status: 'ok' | 'crashed' | 'timeout' | 'missing' | 'changing' | 'empty'; // missing: the code for it is not written yet. changing: see moment.ts. empty: a deck without slides, for which LibreOffice makes one up
  readonly error?: string;                 // and where, on one line
  readonly score: number;                  // 0–100, see `scoreOf`
  readonly pages?: number;
  readonly expectedPages?: number;
  readonly size?: boolean;                 // whether all pages have the right one
  readonly text?: TextResult;
  readonly looks?: readonly number[];      // of the first pages: `likeness`
  readonly strange?: readonly number[];    // and `strangeness`
  readonly amiss?: readonly number[];      // the same, but forgiving what is some points elsewhere
  readonly reference?: string;             // when it was made. Results against different ones are not to be compared
  readonly time?: { readonly open: number; readonly layout: number; readonly paint: number }; // milliseconds of computing
  readonly warnings?: readonly string[];
}

// LibreOffice has the text of these up to 2.5 points higher in its cells, whose borders are where ours are. In the thumbnails
// that Excel made (WMF), it stands where we have it.
export const HIGHER: readonly string[] = ['xls', 'xlt'];
export const FORGIVING = 5;                // steps, some seven points in all

const told = (words: readonly Word[]): readonly Word[] => (against() ? withoutSymbols(words) : words);

// Milliseconds of computing so far. The clock would say more about what else the machine is doing.
const computed = (): number => { const { user, system } = process.cpuUsage(); return (user + system) / 1000; };

export async function measure({ file, path, format, pictures }: Task & { type: 'measure' }): Promise<Result> {
  const { sha256 } = file;
  const about: { sha256: string; path: string; format: string; reference?: string } = { sha256, path, format };
  try {
    const { meta, pages: expected } = await readReference(sha256), words = await referenceWords(sha256);
    about.reference = meta.rendered;
    const times = [computed()];
    const opened = await readDocument(file);
    times.push(computed());
    const now = new Date(meta.rendered), options = { fileName: referenceName(sha256, opened.format), likeLibreOffice: true };
    const pages = await layOut(opened, MOST_PAGES, { now, ...options });
    times.push(computed());
    if (opened.app === 'slides' && !(opened.document as Presentation).slides.length) return { ...about, status: 'empty', score: 0 };
    if (mayChange(opened) && !lookAlike(pages, await layOut(opened, MOST_PAGES, { ...another(now), ...options }))) return { ...about, status: 'changing', score: 0 };
    const images = await picturesOf(opened, pages), compared = pages.slice(0, Math.min(pictures, expected.length)), start = computed();
    for (const page of compared) painted(page, images, 96);
    const painting = computed() - start;
    // Shadows and the like take long to put in a PDF and have no words, so that of all pages goes without.
    const found = pages.length ? await wordsOfPdf(pdfOf(pages, images, { createCanvas: undefined }), MOST_PAGES) : [];
    const ours = compared.length ? await rasterized(pdfOf(compared, images), meta.dpi ?? 96) : [];
    const looks: number[] = [], strange: number[] = [], amiss: number[] = [];
    for (let i = 0; i < Math.min(pictures, expected.length); i++) {
      const picture = await referencePicture(sha256, i);
      if (!picture) break;
      const theirs = sparing(picture), own = ours[i], our = own && sparing(own);
      looks.push(our ? round(likeness(our, theirs), 3) : 0);
      strange.push(our ? round(strangeness(our, theirs), 4) : 1);
      amiss.push(our ? round(strangeness(our, theirs, FORGIVING), 4) : 1);
    }
    const expectedPages = Math.min(meta.pages ?? expected.length, MOST_PAGES);
    const result = {
      ...about,
      status: 'ok' as const,
      pages: pages.length,
      expectedPages,
      size: expected.every(({ width, height }, i) => !pages[i] || (Math.abs(pages[i].width - width) < 1 && Math.abs(pages[i].height - height) < 1)),
      text: rounded(compareWords(told(found), told(words), !against() && HIGHER.includes(format) ? 3 : 0)),
      looks,
      strange,
      amiss,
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

// What the score cannot say: whether anyone would notice, or would call it wrong. A document in between has a line that
// breaks elsewhere, or a picture that is a little off.
export type Verdict = 'same' | 'near' | 'wrong';

export function verdictOf({ status, pages = 0, expectedPages = 0, size, text, strange = [], amiss = [] }: Result): Verdict {
  if (status !== 'ok' || !pages) return 'wrong';
  const words = text?.words ? text : undefined;
  if (pages === expectedPages && size && Math.max(0, ...strange) <= 0.02 && (!text || !text.extra) && (!words || words.close === 1)) return 'same';
  return Math.max(0, ...amiss) > 0.3 || (words && (words.missing > 0.1 || words.extra > 0.1 || words.line < 0.5)) ? 'wrong' : 'near';
}

export const round = (value: number, digits: number): number => Math.round(value * 10 ** digits) / 10 ** digits;
export const rounded = (text: TextResult): TextResult =>
  Object.fromEntries(Object.entries(text).map(([name, value]) => [name, typeof value === 'number' ? round(value, 4) : value])) as unknown as TextResult;

// The message and the place in our code it comes from: enough to tell one bug from another.
export function describe(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const place = error.stack?.split('\n').map((line) => /\((?:file:\/\/)?.*?\/((?:src|tools)\/[^)]+)\)|at (?:file:\/\/)?\S*?\/((?:src|tools)\/\S+)/.exec(line)).find(Boolean);
  return `${error.name}: ${error.message.split('\n')[0]!.slice(0, 200)}${place ? ` (${place[1] ?? place[2]})` : ''}`;
}
