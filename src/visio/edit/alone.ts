// A drawing that nobody else is editing: see core/edit/alone.ts.
import { applyAll } from '../../core/document/op.ts';
import { editAlone, type AloneOptions } from '../../core/edit/alone.ts';
import type { Editing } from '../../core/edit/editing.ts';
import type { VisioDocument } from '../model.ts';
import { repair } from './check.ts';

export const editDrawingAlone = <S = unknown>(drawing: VisioDocument, options?: AloneOptions): Editing<VisioDocument, S> =>
  editAlone<VisioDocument, S>(applyAll(drawing, repair(drawing)), options);
