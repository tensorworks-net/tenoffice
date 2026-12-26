// Editing Word documents: commands that take a document and a selection and give operations and a selection, see "Editing"
// in docs/architecture.md. Whoever tracks changes puts what a command gives through `tracked`.
//
//   const editor = editDocument(await read(data)), { ops, selection } = typeText(editor.document, select(path, 0), 'Hello');
//   editor.apply(ops, { selection });
//
// This is what there has to be for writing: text and its looks, styles, lists, links, comments, notes, the clipboard, tracked
// changes. What one opens a menu for is loaded when somebody does, from entry points of their own:
//   word/edit/tables      tables, and sorting                  word/edit/pages      sections, headers, watermarks, covers
//   word/edit/objects     pictures, shapes, equations, forms   word/edit/document   outline, statistics, properties, joining
//   word/edit/fields      fields, captions, contents, index    word/edit/compare    two documents
import { applyAll } from '../../core/document/op.ts';
import { editAlone, type AloneOptions } from '../../core/edit/alone.ts';
import type { Editing } from '../../core/edit/editing.ts';
import { Editor, type EditorOptions } from '../../core/edit/editor.ts';
import type { TextSelection } from '../../core/text/edit/index.ts';
import type { WordDocument } from '../model.ts';
import { repair } from './check.ts';
import { fits } from './fits.ts';

// An editor that several people can share. What a file has got wrong is put right first, the same way for everyone, and what
// is no part of a document is refused.
export const editDocument = <S = TextSelection>(document: WordDocument, options?: EditorOptions<WordDocument>): Editor<WordDocument, S> =>
  new Editor<WordDocument, S>(applyAll(document, repair(document)), { fits, ...options });

// For somebody alone, and much less to load: nothing that has to do with others is in it.
export const editDocumentAlone = <S = TextSelection>(document: WordDocument, options?: AloneOptions): Editing<WordDocument, S> =>
  editAlone<WordDocument, S>(applyAll(document, repair(document)), options);

export { select, selectAll, selectParagraphs, selectWord, isCaret, mapSelection, formatRanges, formatParagraphRanges, type TextEdit, type TextLook, type TextRange, type TextSelection } from '../../core/text/edit/index.ts';
export * from './cells.ts';
export * from './check.ts';
export * from './clipboard/copy.ts';
export { drop } from './clipboard/drop.ts';
export * from './clipboard/exchange.ts';
export { asFragment, paste, type PasteMode } from './clipboard/paste.ts';
export * from './comments.ts';
export * from './format.ts';
export * from './input-rules.ts';
export { doInput } from './input.ts';
export * from './keys.ts';
export * from './lists.ts';
export * from './marks.ts';
export * from './move.ts';
export * from './notes.ts';
export * from './revisions.ts';
export * from './styles.ts';
export * from './text.ts';
export { revisionBy, tracked } from './track.ts';
export { insertEmbed, insertFragment } from './whole.ts';
