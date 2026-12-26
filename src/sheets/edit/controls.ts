// Form controls that are worked on a sheet: a box is ticked, an entry chosen, a bar pulled along.
import type { Edit, Op, Path } from '../../core/document/op.ts';
import { thereIs } from '../../core/error.ts';
import { controlChange, type ControlPress } from '../layout/controls/change.ts';
import type { Workbook } from '../model.ts';
import { enterValue } from './enter.ts';
import { isEditable } from './page.ts';
import { cellRange, select } from './selection.ts';

// What a press on one, of the drawings of a sheet, comes to (`press` of a `sheetHit`), or what somebody has chosen from its list: { value:
// 3 } is the third entry. The control and the cell that it is linked with change in one step. Nothing happens if that cell is protected.
export function setControl<S>(workbook: Workbook, selection: S, path: Path, press: ControlPress): Edit<S> {
  const index = path[1] as number, one = workbook.sheets[index]?.drawings?.[path[3] as number];
  const item = thereIs(one?.control === undefined ? undefined : one, `control at ${path.join('/')}`);
  const { cell, controls } = controlChange(workbook, index, item, press), linked = cell && select(cell.sheet, cellRange(cell));
  if (linked && !isEditable(workbook, linked)) return { ops: [], selection };
  const own = controls.map(({ item, control }): Op => ({ path: ['sheets', index, 'drawings', item, 'control'], set: control }));
  return { ops: [...own, ...(linked ? enterValue(workbook, linked, cell.value).ops : [])], selection };
}
