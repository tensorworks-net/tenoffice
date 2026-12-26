// A document that nobody else is editing: see core/edit/alone.ts.
import { applyAll } from '../../core/document/op.ts';
import { editAlone, type AloneOptions } from '../../core/edit/alone.ts';
import type { Editing } from '../../core/edit/editing.ts';
import type { TextSelection } from '../../core/text/edit/index.ts';
import type { WordDocument } from '../model.ts';
import { repair } from './check.ts';

export const editDocumentAlone = <S = TextSelection>(document: WordDocument, options?: AloneOptions): Editing<WordDocument, S> =>
  editAlone<WordDocument, S>(applyAll(document, repair(document)), options);
