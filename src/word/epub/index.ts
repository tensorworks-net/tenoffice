// EPUB, the format of electronic books: web pages, their pictures and what says in which order they are read, in a zip archive
// (EPUB 3.3, which is a standard of the W3C). Books of EPUB 2 are read as well.
import type { ReadOptions } from '../../core/document/document.ts';
import type { Format } from '../../core/document/document.ts';
import type { WordDocument } from '../model.ts';
import type { WriteEpubOptions } from './write.ts';

export type { WriteEpubOptions };

export const epub = {
  id: 'epub', extensions: ['epub'], type: 'application/epub+zip',
  read: async (data: Uint8Array, options?: ReadOptions) => (await import('./read.ts')).read(data, options),
  write: async (document: WordDocument, options?: WriteEpubOptions) => (await import('./write.ts')).write(document, options),
} satisfies Format<WordDocument>;
