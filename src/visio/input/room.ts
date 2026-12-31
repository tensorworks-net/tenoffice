// Adding and removing printer sheets is part of the same undo step as the edit.
import { applyAll, type Path } from '../../core/document/op.ts';
import { autoSizePage, growsByItself } from '../edit/pages.ts';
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
  if (list !== 'pages' || typeof index !== 'number' || !drawing.pages[index] || !edit.ops.length || !growsByItself(drawing, index)) return edit;
  const next = applyAll(drawing, edit.ops);
  const before = drawing.pages[index]!, after = next.pages[index];
  if (!after || after.id !== before.id || after.shapes === before.shapes || !growsByItself(next, index)) return edit;
  // Page setup may also reposition the shapes to keep their distance from
  // the top. A size explicitly chosen there takes precedence for this edit.
  if (before.sheet.cells['PageWidth'] !== after.sheet.cells['PageWidth'] || before.sheet.cells['PageHeight'] !== after.sheet.cells['PageHeight']) return edit;
  const { by: [dx, dy], ...grow } = autoSizePage(next, edit.selection, index);
  if (!grow.ops.length) return edit;
  grown?.(dx, dy);
  return { ops: [...edit.ops, ...settled(next, grow, measuring(environment())).ops], selection: edit.selection };
}
