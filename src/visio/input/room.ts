// Pages that grow by themselves: what is put beside one stands on it once it is let go of, for the page is larger then, in the same step
// to be undone.
import { applyAll, type Path } from '../../core/document/op.ts';
import { growPage, growsByItself } from '../edit/pages.ts';
import { settled } from '../edit/settle.ts';
import { measuring, type VisioEnvironment } from '../layout/index.ts';
import type { VisioDocument } from '../model.ts';
import type { ChartEdit } from './selection.ts';

export interface RoomOptions {
  readonly page: () => Path;
  readonly environment: () => VisioEnvironment;
  readonly grown?: (dx: number, dy: number) => void; // so far has everything on it gone to the right and down
}

export function withRoom({ page, environment, grown }: RoomOptions, drawing: VisioDocument, edit: ChartEdit): ChartEdit {
  const [list, index] = page();
  if (list !== 'pages' || typeof index !== 'number' || edit.ops.every((op) => 'write' in op) || !growsByItself(drawing, index)) return edit;
  const next = applyAll(drawing, edit.ops);
  if (!next.pages[index]) return edit;       // that was to delete it
  const { by: [dx, dy], ...grow } = growPage(next, edit.selection, index);
  if (!grow.ops.length) return edit;
  grown?.(dx, dy);
  return { ops: [...edit.ops, ...settled(next, grow, measuring(environment())).ops], selection: edit.selection };
}
