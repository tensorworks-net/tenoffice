// A presentation that nobody else is editing: see core/edit/alone.ts.
import { applyAll } from '../../core/document/op.ts';
import { editAlone, type AloneOptions } from '../../core/edit/alone.ts';
import type { Editing } from '../../core/edit/editing.ts';
import type { Presentation } from '../model.ts';
import { repair } from './check.ts';

export const editPresentationAlone = <S = unknown>(presentation: Presentation, options?: AloneOptions): Editing<Presentation, S> =>
  editAlone<Presentation, S>(applyAll(presentation, repair(presentation)), options);
