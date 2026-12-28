// What has to follow when something in a drawing has changed, whatever command it was: other cells come out differently,
// and lines go on holding on to the shapes that they are fastened to. `settled` adds it to the command's operations. Blocks
// that are as large as their text are fitted to it only with a `measure`, which `measuring` of layout/ makes of the
// environment that drawings are painted in.
import type { Edit } from '../../core/document/op.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import type { VisioDocument } from '../model.ts';
import { follow } from './glue.ts';
import { recalculate } from './recalculate.ts';
import type { Measure } from '../resolve/sheets.ts';

export function settled<S>(drawing: VisioDocument, { ops, selection }: Edit<S>, measure?: Measure): Edit<S> {
  if (!ops.length) return { ops, selection };
  const draft = new Draft(drawing);
  draft.add(ops);
  recalculate(draft, drawing, measure);
  const halfway = draft.document;
  if (follow(draft, drawing)) recalculate(draft, halfway, measure);
  return { ops: draft.ops, selection };
}
