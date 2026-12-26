// What LibreOffice made of a document of the corpus, as tools/reference/render.ts left it, or Word: tools/reference/word.ts.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadImage } from '@napi-rs/canvas';
import { LAB } from '../corpus/source.ts';
import { canvas } from '../environment.ts';
import type { ReferenceMeta, ReferenceText } from '../reference/render.ts';
import type { Pixels } from './pictures.ts';
import { wordsInFile } from './pdf-words.ts';
import type { Word } from './words.ts';

export const MOST_PAGES = 200;             // it has the text of no more
export const againstWord = (): boolean => process.env.AGAINST === 'word'; // so that the processes know it that do the work
export const referenceOf = (sha256: string): string => join(LAB, againstWord() ? 'reference-word' : 'reference', sha256);

export interface Reference {
  readonly meta: ReferenceMeta;
  readonly pages: ReferenceText['pages'];
}

// Whether there is one, and not only the trace of a failure.
export const hasReference = (sha256: string): boolean => existsSync(join(referenceOf(sha256), 'text.json')) && existsSync(join(referenceOf(sha256), 'meta.json'));

export async function readReference(sha256: string): Promise<Reference> {
  const read = async (name: string) => JSON.parse(await readFile(join(referenceOf(sha256), name), 'utf8'));
  const [meta, { pages }]: [ReferenceMeta, ReferenceText] = await Promise.all([read('meta.json'), read('text.json')]);
  return { meta, pages };
}
export const referenceWords = (sha256: string): Promise<Word[]> => wordsInFile(join(referenceOf(sha256), 'doc.pdf'), MOST_PAGES);

export async function referencePicture(sha256: string, page: number): Promise<Pixels | undefined> {
  const file = join(referenceOf(sha256), `page-${String(page + 1).padStart(3, '0')}.png`);
  if (!existsSync(file)) return undefined;
  const image = await loadImage(file);
  const { canvas: copy, context } = canvas(image.width, image.height);
  copy.getContext('2d').drawImage(image, 0, 0);
  return context.getImageData(0, 0, image.width, image.height);
}
