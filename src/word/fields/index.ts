// Fields: what their instructions say, and what they say themselves once that is computed.
//
//   const { document, ops } = updateFields(old, { now: new Date(), paginate: paginate(fonts) });
//
// The fields of headers that depend on the page they are on (PAGE, STYLEREF) are up to the layout.
export { type FieldFacts, type PageOfField, type Pagination } from './context.ts';
export { linkOf, parseInstruction, type Instruction } from './instruction.ts';
export { paginate } from './pages.ts';
export { asNumberFormat, format, formatDate, formatPicture, type Locale } from './pictures.ts';
export { surveyOf, textBetween, type BookmarkPlace, type FieldPlace, type ParagraphPlace, type Survey } from './survey.ts';
export { updateFields, type Updated, type UpdateOptions } from './update.ts';
