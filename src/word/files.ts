// Opening and saving Word documents, each format loaded when it is first needed. This is all of `tenoffice/word` that somebody needs
// who only opens a file, so it is by itself: `tenoffice` loads this and not what documents are made with.
import type { Format, WriteOptions } from '../core/document/document.ts';
import { openFile, saveFile, writtenBy, type OpenOptions, type SavedAs } from '../core/document/files.ts';
import type { WordDocument } from './model.ts';

const FORMATS = {
  docx: async () => (await import('./docx/index.ts')).docx,
  docm: async () => (await import('./docx/index.ts')).docm,
  dotx: async () => (await import('./docx/index.ts')).dotx,
  dotm: async () => (await import('./docx/index.ts')).dotm,
  'flat-docx': async () => (await import('./docx/index.ts')).flat,
  'xml-word2003': async () => (await import('./wordml/index.ts')).wordml,
  doc: async () => (await import('./doc/index.ts')).doc,
  dot: async () => (await import('./doc/index.ts')).dot,
  rtf: async () => (await import('./rtf/index.ts')).rtf,
  odt: async () => (await import('./odt/index.ts')).odt,
  ott: async () => (await import('./odt/index.ts')).ott,
  odm: async () => (await import('./odt/index.ts')).odm,
  fodt: async () => (await import('./odt/index.ts')).fodt,
  html: async () => (await import('./html/index.ts')).html,
  mht: async () => (await import('./html/index.ts')).mht,
  epub: async () => (await import('./epub/index.ts')).epub,
  pages: async () => (await import('./pages/index.ts')).pages,
  txt: async () => (await import('./text/index.ts')).text,
  md: async () => (await import('./markdown/index.ts')).markdown,
} satisfies Record<string, () => Promise<Format<WordDocument>>>;

export type WordFormat = keyof typeof FORMATS;
export const WORD_FORMATS = Object.keys(FORMATS) as readonly WordFormat[];
const FILES = { noun: 'text document', formats: FORMATS, readAs: { ooxml: 'docx' } } as const;

export const savedAs = (): Promise<readonly SavedAs[]> => writtenBy(FILES);
export const read = (data: Uint8Array, options?: OpenOptions): Promise<WordDocument> => openFile(FILES, data, options);
export const write = (document: WordDocument, format: WordFormat = 'docx', options?: WriteOptions): Promise<Uint8Array<ArrayBuffer>> =>
  saveFile(FILES, document, format, options);
