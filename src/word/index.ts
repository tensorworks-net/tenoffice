// Word documents: `read` opens any file there is one in, `write` saves it in the format asked for. Each format is loaded
// when it is first needed. Pages come from `tenoffice/word/layout`, styles and list numbers from `tenoffice/word/resolve`,
// what fields say from `tenoffice/word/fields`.
export * from './model.ts';
export { read, WORD_FORMATS, write, type WordFormat } from './files.ts';
export { A4, createDocument, LETTER, wordStyles, type NewDocument } from './create.ts';
export { WORD_THEME } from './defaults.ts';
export {
  bibliography, bookmark, bullets, caption, cell, citation, contents, control, endnote, field, font, footnote, heading, link, mergeField, numbers, paragraph, picture, pictureSize, row, run, section, table,
  type Blocks, type Cited, type Content, type PictureOptions, type TableOptions,
} from './content.ts';
export { COLUMN_BREAK, LINE_BREAK, PAGE_BREAK, plainText, type Block, type Inline, type Paragraph, type RichText } from '../core/text/text.ts';
export { pictureFrom } from '../core/drawing/edit/media.ts';
export { type Row } from './fields/context.ts';
export { columnsIn, isLetter, letterFor, lettersOf, mailMerge, type Letter } from './fields/merge.ts';
export { updateFields, type Updated, type UpdateOptions } from './fields/update.ts';
export { joinDocuments } from './edit/join.ts';
export { fillForm, formValues, type FormValue } from './form.ts';
