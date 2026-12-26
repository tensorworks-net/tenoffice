// A document of the corpus, written by us in some format, and how LibreOffice draws that beside how it draws the original.
// Our layout has no part in it: what differs was lost or changed on the way through our reader and our writer, or is a
// difference that LibreOffice itself makes between the two formats.
import { writeFile } from 'node:fs/promises';
import { NotThere, readDocument } from '../documents.ts';
import { write as writeAny, type AnyDocument } from '../../src/index.ts';
import { describe, FORGIVING, HIGHER, type Result, round, rounded, scoreOf } from './measure.ts';
import { mayChange } from './moment.ts';
import { likeness, overlay, strangeness } from './pictures.ts';
import type { Task } from './pool.ts';
import { hasReference, MOST_PAGES, readReference, referencePicture, referenceWords } from './reference.ts';
import { sideBySide } from './show.ts';
import { compareWords } from './words.ts';

export interface Conversion {
  readonly status: 'ok' | 'crashed' | 'missing' | 'changing' | 'empty';
  readonly error?: string;
  readonly warnings?: readonly string[];   // what the reader and the writer said
  readonly time?: { readonly read: number; readonly write: number };
}

const write = writeAny as (document: AnyDocument, format: string, options: { onWarning: (warning: { message: string }) => void }) => Promise<Uint8Array>;

// LibreOffice makes the rows of these files whole pixels, as Excel does, if they say that they are of Excel, and those of all
// others as high as is said. So a book that comes from another format is not to say so here, or no row is where it was.
const EXCELS = ['xlsx', 'xlsm', 'xlsb'];
const withoutProgram = (document: AnyDocument): AnyDocument => ({ ...document, properties: { ...document.properties, application: undefined } }) as AnyDocument;

// It kerns all text of RTF that does not say otherwise, while Word kerns none. In the other formats it has to be told.
const kerned = (document: AnyDocument): AnyDocument =>
  (document.kind === 'word' ? { ...document, defaults: { ...document.defaults, character: { kerning: 1, ...document.defaults.character } } } : document);

// Reads it and writes it to `output`.
export async function convert({ file, format, to, output }: Task & { type: 'convert' }): Promise<Conversion> {
  try {
    const start = performance.now(), opened = await readDocument(file), between = performance.now(), document = opened.document as AnyDocument;
    if (document.kind === 'slides' && !document.slides.length) return { status: 'empty' };
    if (mayChange(opened)) return { status: 'changing' };
    const alike = EXCELS.includes(to) && !EXCELS.includes(format) ? withoutProgram(document) : format === 'rtf' && to !== 'rtf' ? kerned(document) : document;
    const warnings = new Set(opened.warnings.map(({ message }) => `reading: ${message}`));
    await writeFile(output, await write(alike, to, { onWarning: ({ message }) => warnings.add(message) }));
    return { status: 'ok', warnings: [...warnings].slice(0, 20), time: { read: Math.round(between - start), write: Math.round(performance.now() - between) } };
  } catch (error) {
    return { status: error instanceof NotThere ? 'missing' : 'crashed', error: describe(error) };
  }
}

export interface Converted {
  readonly sha256: string;
  readonly path: string;                   // of the original in the corpus
  readonly format: string;
  readonly to: string;
  readonly among: string;                  // where LibreOffice's rendering of ours is, by the same hash
}

// Compares the two: the original takes the place of the reference, and what we wrote that of our pages.
export async function judge({ about: { sha256, path, format, to, among }, conversion: { warnings, time = { read: 0, write: 0 } }, pictures }: Task & { type: 'judge' }): Promise<Result> {
  const about = { sha256, path, format };
  if (!hasReference(sha256, among)) return { ...about, status: 'crashed', error: `LibreOffice does not open what we wrote as ${to}`, score: 0, warnings };
  const [original, ours] = await Promise.all([readReference(sha256), readReference(sha256, among)]);
  const looks: number[] = [], strange: number[] = [], amiss: number[] = [];
  for (let page = 0; page < pictures; page++) {
    const [theirs, our] = await Promise.all([referencePicture(sha256, page), referencePicture(sha256, page, among)]);
    if (!theirs) break;
    looks.push(our ? round(likeness(our, theirs), 3) : 0);
    strange.push(our ? round(strangeness(our, theirs), 4) : 1);
    amiss.push(our ? round(strangeness(our, theirs, FORGIVING), 4) : 1);
  }
  const isHigher = HIGHER.includes(format) !== HIGHER.includes(to);
  // Of what takes too long there are only the first pages.
  const most = original.meta.pageRange || ours.meta.pageRange ? looks.length : MOST_PAGES;
  const result = {
    ...about,
    status: 'ok' as const,
    pages: Math.min(ours.meta.pages ?? 0, most),
    expectedPages: Math.min(original.meta.pages ?? 0, most),
    size: original.pages.every(({ width, height }, i) => !ours.pages[i] || (Math.abs(ours.pages[i].width - width) < 1 && Math.abs(ours.pages[i].height - height) < 1)),
    text: rounded(compareWords(await referenceWords(sha256, among), await referenceWords(sha256), isHigher ? 3 : 0)),
    looks, strange, amiss, warnings, reference: original.meta.rendered, time: { open: time.read, layout: time.write, paint: 0 },
  };
  return { ...result, score: scoreOf(result) };
}

// One page as a picture: of the original, of what we wrote, one over the other, and of what somebody else wrote.
export async function besides(ours: Converted, page: number, height: number, control?: Converted, whose = ''): Promise<Buffer | undefined> {
  const { sha256, format, to } = ours;
  const [theirs, our, own] = await Promise.all([referencePicture(sha256, page), referencePicture(sha256, page, ours.among), control && referencePicture(sha256, page, control.among)]);
  const pictures = Object.entries({
    [`the original, ${format}`]: theirs, [`ours, ${to}`]: our, 'blue: only in the original, orange: only in ours': theirs && our && overlay(our, theirs),
    [`${whose}, ${to}`]: own,
  });
  const there = pictures.flatMap(([caption, picture]) => (picture ? [{ caption, picture }] : []));
  return there.length ? sideBySide(there, height) : undefined;
}
