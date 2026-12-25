// Fields: what their instructions say, and what they say themselves once that is computed.
//
//   const { document, ops } = updateFields(old, { now: new Date(), paginate: paginate(fonts) });
//
// `paginate` is that of word/layout: what depends on pages is asked of whoever has laid the document out.
// The fields of headers that depend on the page they are on (PAGE, STYLEREF) are up to the layout.
export { type FieldFacts, type MergeFacts, type PageOfField, type Pagination, type Row } from './context.ts';
export { linkOf, parseInstruction, type Instruction } from './instruction.ts';
export { mailMerge } from './merge.ts';
export { asNumberFormat, format, formatDate, formatPicture, type Locale } from './pictures.ts';
export { surveyOf, textBetween, type BookmarkPlace, type FieldPlace, type ParagraphPlace, type Survey } from './survey.ts';
export { updateFields, type Updated, type UpdateOptions } from './update.ts';
