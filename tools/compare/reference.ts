// What LibreOffice made of a document of the corpus, as tools/reference/render.ts left it, or Word and its kin: tools/reference/word.ts and office.ts.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadImage } from '@napi-rs/canvas';
import type { CorpusDocument } from '../corpus/index.ts';
import { LAB } from '../corpus/source.ts';
import { canvas } from '../environment.ts';
import { type ReferenceMeta, type ReferenceText, renderAll } from '../reference/render.ts';
import type { Pixels } from './pictures.ts';
import { wordsInFile } from './pdf-words.ts';
import type { Word } from './words.ts';

export const MOST_PAGES = 200;             // it has the text of no more
// Against whom: said to the processes that do the work, too. Absent: LibreOffice.
export const against = (): 'word' | 'office' | undefined => (['word', 'office'] as const).find((name) => name === process.env.AGAINST);
// Fields in a header can show the input filename. Office opened the files named by tools/office/samples.ts.
export const referenceName = (sha256: string | undefined, format: string): string =>
  `${against() === 'office' && sha256 ? sha256 : 'doc'}.${format}`;
// `among`: where such renderings are, if they are not those of the corpus.
const usual = (): string => join(LAB, against() ? `reference-${against()}` : 'reference');
export const referenceOf = (sha256: string, among = usual()): string => join(among, sha256);

export interface Reference {
  readonly meta: ReferenceMeta;
  readonly pages: ReferenceText['pages'];
}

// Whether there is one, and not only the trace of a failure.
export const hasReference = (sha256: string, among?: string): boolean => ['text.json', 'meta.json'].every((name) => existsSync(join(referenceOf(sha256, among), name)));

export async function readReference(sha256: string, among?: string): Promise<Reference> {
  const read = async (name: string) => JSON.parse(await readFile(join(referenceOf(sha256, among), name), 'utf8'));
  const [meta, { pages }]: [ReferenceMeta, ReferenceText] = await Promise.all([read('meta.json'), read('text.json')]);
  return { meta, pages };
}
export const referenceWords = (sha256: string, among?: string): Promise<Word[]> => wordsInFile(join(referenceOf(sha256, among), 'doc.pdf'), MOST_PAGES);

export async function referencePicture(sha256: string, page: number, among?: string): Promise<Pixels | undefined> {
  const file = join(referenceOf(sha256, among), `page-${String(page + 1).padStart(3, '0')}.png`);
  if (!existsSync(file)) return undefined;
  const image = await loadImage(file);
  const { canvas: copy, context } = canvas(image.width, image.height);
  copy.getContext('2d').drawImage(image, 0, 0);
  return context.getImageData(0, 0, image.width, image.height);
}

// Has LibreOffice render those it has not rendered yet, and gives those that it could.
export async function withReferences(documents: readonly CorpusDocument[]): Promise<CorpusDocument[]> {
  const missing = against() ? [] : documents.filter(({ sha256 }) => !hasReference(sha256));
  if (missing.length) await renderAll(missing, { corpus: join(LAB, 'corpus'), output: join(LAB, 'reference'), temporary: join(LAB, 'tmp'), jobs: 2, log: console.log });
  const rendered = documents.filter(({ sha256 }) => hasReference(sha256));
  if (rendered.length < documents.length) console.log(`${documents.length - rendered.length} of ${documents.length} have no reference to compare with`);
  return rendered;
}
