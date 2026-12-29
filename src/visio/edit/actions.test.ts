import { expect, test } from 'vitest';
import { applyAll, type Edit } from '../../core/document/op.ts';
import { createDrawing } from '../create.ts';
import type { Cell, Row, VisioDocument } from '../model.ts';
import { STENCILS } from '../stencils/index.ts';
import { actionsOf, runAction } from './actions.ts';
import { dataOf } from './cells.ts';
import { selectShapes, viewAt } from './context.ts';
import { settled } from './settle.ts';
import { dropMasters } from './shapes.ts';

const at = ['pages', 0, 'shapes', 0], picked = selectShapes(at);
const done = (drawing: VisioDocument, change: Edit<unknown>): VisioDocument => applyAll(drawing, settled(drawing, change).ops), run = (drawing: VisioDocument, key: string): VisioDocument => done(drawing, runAction(drawing, picked, key));
function withRows(rows: Record<string, Record<string, Cell>>): VisioDocument {
  const drawing = createDrawing({ pages: [{ shapes: [{ x: 72, y: 72, width: 144, height: 72 }] }] }), [page] = drawing.pages, [shape] = page!.shapes;
  const Property = { rows: { Kind: { cells: { Label: { value: 'Kind' }, Type: { value: 1 }, Format: { value: 'One;Two' }, Value: { value: 'One' } } } } }, User = { rows: { Open: { cells: { Value: { value: 1 } } } } };
  const sections = { ...shape!.sections, Property, User, Actions: { rows: Object.fromEntries(Object.entries(rows).map(([key, cells]): [string, Row] => [key, { cells }])) } } as never;
  return { ...drawing, pages: [{ ...page!, shapes: [{ ...shape!, sections }] }] };
}
const text = (value: string): Cell => ({ value }), formula = (value: string): Cell => ({ formula: value });

test('what a shape offers is in its order, with its marks, and without what only Visio can do', () => {
  const drawing = withRows({
    Two: { Menu: text('&Two'), Action: formula('SETF(GetRef(Prop.Kind),"INDEX(1,Prop.Kind.Format)")'), Checked: formula('STRSAME(Prop.Kind,"Two")'), BeginGroup: { value: 1 }, SortKey: text('b') },
    One: { Menu: text('Closed'), Action: formula('SETF(GetRef(User.Open),NOT(User.Open))+SETF("Width",IF(User.Open,1,3))'), Checked: formula('NOT(User.Open)'), SortKey: text('a') },
    Dialog: { Menu: text('Properties'), Action: formula('DOCMD(1312)') }, Hidden: { Menu: text('Hidden'), Action: formula('SETF(GetRef(Width),1)'), Invisible: { value: 1 } },
    Off: { Menu: text('Off'), Action: formula('SETF(GetRef(Width),1)'), Disabled: { value: 1 }, SortKey: text('c') },
  });
  expect(actionsOf(viewAt(drawing, at)!)).toEqual([{ key: 'One', label: 'Closed' }, { key: 'Two', label: 'Two', begins: true }, { key: 'Off', label: 'Off', off: true }]);
  const closed = run(drawing, 'One'), view = viewAt(closed, at)!;
  expect([view.number('Width'), view.is({ section: 'User', row: 'Open', cell: 'Value', key: 'User.Open.Value' })]).toEqual([1, false]);
  expect(actionsOf(view)[0]).toMatchObject({ on: true });
  expect(viewAt(run(closed, 'One'), at)!.number('Width')).toBe(3);
  const two = viewAt(run(drawing, 'Two'), at)!;
  expect(dataOf(two)[0]).toMatchObject({ value: 'Two' });
  expect(actionsOf(two)[1]).toMatchObject({ on: true });
  for (const key of ['Off', 'Dialog', 'none']) expect(runAction(drawing, picked, key).ops).toEqual([]);
});

test('every choice that a shape of ours offers can be made', async () => {
  let count = 0;
  for (const { load } of STENCILS) {
    const stencil = await load();
    for (const { id } of stencil.masters) {
      const made = createDrawing(), document = done(made, dropMasters(made, ['pages', 0], [{ master: id, in: stencil, at: [300, 300] }])), view = document.pages[0]!.shapes[0] && viewAt(document, at);
      for (const action of view ? actionsOf(view) : []) {
        const now = viewAt(run(document, action.key), at)!, after = actionsOf(now).find(({ key }) => key === action.key);
        if (!action.on || !action.key.startsWith('Toggle')) expect(after?.on, `${stencil.masters.find((one) => one.id === id)?.name}: ${action.label}`).toBe(true);
        count++;
      }
    }
  }
  expect(count).toBeGreaterThan(20);
});
