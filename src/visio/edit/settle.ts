// What has to follow when something in a drawing has changed, whatever command it was: other cells come out differently,
// containers are as large as what is in them, and lines go on holding on to the shapes that they are fastened to. `settled` adds it to the command's operations. Blocks
// that are as large as their text are fitted to it only with a `measure`, which `measuring` of layout/ makes of the
// environment that drawings are painted in.
import type { Edit } from '../../core/document/op.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import type { VisioDocument } from '../model.ts';
import { placeIn } from './context.ts';
import { followGuides } from './edge-guides.ts';
import { follow, putRows } from './glue.ts';
import { jumpEdits } from './jumps.ts';
import { recalculate } from './recalculate.ts';
import { arrangeContainers, pointCallouts } from './structure.ts';
import type { Measure } from '../resolve/sheets.ts';

const MOST_ROUNDS = 5;

export function settled<S>(drawing: VisioDocument, { ops, selection }: Edit<S>, measure?: Measure): Edit<S> {
  if (!ops.length) return { ops, selection };
  const draft = new Draft(drawing);
  draft.add(ops);
  recalculate(draft, drawing, measure);
  let halfway = draft.document;
  if (followGuides(draft, drawing)) { recalculate(draft, halfway, measure); halfway = draft.document; }
  // A title wraps differently in another width, and then there is another height left below it
  for (let round = 0; round < MOST_ROUNDS && arrangeContainers(draft, drawing); round++) { recalculate(draft, halfway, measure); halfway = draft.document; }
  const isLed = follow(draft, drawing);
  if (pointCallouts(draft, drawing) || isLed) recalculate(draft, halfway, measure);
  for (const { page, view, rows } of jumpEdits(drawing, draft.document)) {
    const path = placeIn(view.page.contents, view.id);
    if (path) putRows(draft, ['pages', page, ...path], view, rows);
  }
  return { ops: draft.ops, selection };
}
