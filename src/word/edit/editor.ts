// An editor for a document that several people can share. In a file of its own, for it brings in all that is only for several:
// whoever edits alone loads none of it (alone.ts).
import { applyAll } from '../../core/document/op.ts';
import { Editor, type EditorOptions } from '../../core/edit/editor.ts';
import type { TextSelection } from '../../core/text/edit/index.ts';
import type { WordDocument } from '../model.ts';
import { repair } from './check.ts';
import { fits } from './fits.ts';

// What a file has got wrong is put right first, the same way for everyone, and what is no part of a document is refused.
export const editDocument = <S = TextSelection>(document: WordDocument, options?: EditorOptions<WordDocument>): Editor<WordDocument, S> =>
  new Editor<WordDocument, S>(applyAll(document, repair(document)), { fits, ...options });
