// Editing Word documents: commands that take a document and a selection and give operations and a selection, see "Editing"
// in docs/architecture.md. Whoever tracks changes puts what a command gives through `tracked`.
//
//   const editor = editDocument(await read(data)), { ops, selection } = typeText(editor.document, select(path, 0), 'Hello');
//   editor.apply(ops, { selection });
import { applyAll } from '../../core/document/op.ts';
import { Editor, type EditorOptions } from '../../core/edit/editor.ts';
import type { TextSelection } from '../../core/text/edit/index.ts';
import type { WordDocument } from '../model.ts';
import { repair } from './check.ts';

// An editor that several people can share. What a file has got wrong is put right first, the same way for everyone.
export const editDocument = <S = TextSelection>(document: WordDocument, options?: EditorOptions<WordDocument>): Editor<WordDocument, S> =>
  new Editor<WordDocument, S>(applyAll(document, repair(document)), options);

export { select, selectAll, selectParagraphs, selectWord, isCaret, mapSelection, formatRanges, formatParagraphRanges, type TextEdit, type TextLook, type TextRange, type TextSelection } from '../../core/text/edit/index.ts';
export * from './cells.ts';
export * from './check.ts';
export * from './clipboard/copy.ts';
export * from './clipboard/exchange.ts';
export { asFragment, paste, pasteRows, type PasteMode } from './clipboard/paste.ts';
export * from './comments.ts';
export { compareDocuments, type CompareOptions, type Comparison } from './compare/index.ts';
export * from './controls.ts';
export { coverPage, hasCover, setCoverPage } from './cover.ts';
export * from './drawings.ts';
export * from './effects.ts';
export * from './equations.ts';
export * from './fields.ts';
export * from './format.ts';
export * from './input-rules.ts';
export * from './keys.ts';
export { joinDocuments } from './join.ts';
export * from './lists.ts';
export * from './marks.ts';
export * from './move.ts';
export * from './notes.ts';
export * from './outline.ts';
export * from './properties.ts';
export * from './references.ts';
export * from './revisions.ts';
export * from './sections.ts';
export * from './sort.ts';
export * from './statistics.ts';
export * from './styles.ts';
export * from './tables/insert.ts';
export { joinTables } from './tables/join.ts';
export * from './tables/look.ts';
export * from './tables/merge.ts';
export * from './tables/rows.ts';
export * from './tables/shift.ts';
export * from './text.ts';
export { revisionBy, tracked } from './track.ts';
export { insertEmbed, insertFragment } from './whole.ts';
