// Word documents: `read` opens any file there is one in, `write` saves it in the format asked for. Each format is loaded
// when it is first needed. Pages come from `tenoffice/word/layout`, styles and list numbers from `tenoffice/word/resolve`,
// what fields say from `tenoffice/word/fields`.
import type { Format, WriteOptions } from '../core/document/document.ts';
import { openFile, saveFile, type OpenOptions } from '../core/document/files.ts';
import type { WordDocument } from './model.ts';

export * from './model.ts';
export { A4, createDocument, LETTER, WORD_THEME, wordStyles, type NewDocument } from './create.ts';
export {
  bibliography, bookmark, bullets, caption, cell, citation, contents, control, endnote, field, font, footnote, heading, link, mergeField, numbers, paragraph, picture, pictureSize, row, run, section, table,
  type Blocks, type Cited, type Content, type PictureOptions, type TableOptions,
} from './content.ts';
export { COLUMN_BREAK, LINE_BREAK, PAGE_BREAK, plainText, type Block, type Inline, type Paragraph, type RichText } from '../core/text/text.ts';
export { pictureFrom } from '../core/drawing/edit/media.ts';
export { type Row } from './fields/context.ts';
export { mailMerge } from './fields/merge.ts';
export { updateFields, type Updated, type UpdateOptions } from './fields/update.ts';
export { joinDocuments } from './edit/join.ts';
export { fillForm, formValues, type FormValue } from './form.ts';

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
  txt: async () => (await import('./text/index.ts')).text,
  md: async () => (await import('./markdown/index.ts')).markdown,
} satisfies Record<string, () => Promise<Format<WordDocument>>>;

export type WordFormat = keyof typeof FORMATS;
export const WORD_FORMATS = Object.keys(FORMATS) as readonly WordFormat[];
const FILES = { noun: 'text document', formats: FORMATS, readAs: { ooxml: 'docx' } } as const;

export const read = (data: Uint8Array, options?: OpenOptions): Promise<WordDocument> => openFile(FILES, data, options);
export const write = (document: WordDocument, format: WordFormat = 'docx', options?: WriteOptions): Promise<Uint8Array<ArrayBuffer>> =>
  saveFile(FILES, document, format, options);
