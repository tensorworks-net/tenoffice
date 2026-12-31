import { expect, test } from 'vitest';
import { applyAll, type Edit } from '../../core/document/op.ts';
import { createDrawing } from '../create.ts';
import { read, write } from '../files.ts';
import { placeOf } from '../formula/parse.ts';
import type { Cell, Row, VisioDocument } from '../model.ts';
import { STENCILS } from '../stencils/index.ts';
import { drawingOf, PLACED, shapeOf, viewIn } from '../testing.ts';
import { actionsOf, runAction } from './actions.ts';
import { dataOf, setCell } from './cells.ts';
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

test('a menu action and a cell edit find the original mixed-case row and do not create a second one', async () => {
  const start = withRows({ Close: { Menu: text('Close'), Action: formula('SETF(GETREF(User.OPEN.value),NOT(User.open))') } });
  const closed = run(start, 'Close'), view = viewAt(closed, at)!;
  expect(view.rows('User')).toEqual(['Open']);
  expect(view.number(placeOf('Value', 'User', 'Open'))).toBe(0);
  const after = done(closed, setCell(closed, picked, at, 'USER.oPen.VALUE', 7));
  for (const file of [after, await read(await write(after)), await read(await write(after, 'vdx'))]) {
    const changed = viewAt(file, at)!;
    expect(changed.rows('User')).toEqual(['Open']);
    expect(changed.number(placeOf('Value', 'User', 'Open'))).toBe(7);
  }
});

test('flyout children stay with their parent and use numeric sort keys in both save formats', async () => {
  const item = (name: string, order: string) => ({ Menu: text(name), SortKey: text(order), Action: formula('SETF(GetRef(User.Open),0)') });
  const child = { FlyoutChild: { value: 1 } };
  const start = withRows({
    Later: item('Later', '10'),
    Group: { Menu: text('Callout St&yle'), SortKey: text('2'), BeginGroup: { value: 1 } },
    Ten: { ...item('Ten', '10'), ...child }, Two: { ...item('Two', '2'), ...child },
    Unsupported: { ...item('Other', '3'), ...child, Action: formula('DOCMD(1)') },
    Hidden: { Menu: text('Hidden'), Invisible: { value: 1 } }, UnderHidden: { ...item('A', '1'), ...child },
    Disabled: { Menu: text('Disabled'), Disabled: { value: 1 } }, UnderDisabled: { ...item('B', '1'), ...child },
    First: item('First', '0'),
  });
  const flyout = { key: 'Group', label: 'Callout Style', begins: true };
  for (const drawing of [start, await read(await write(start)), await read(await write(start, 'vdx'))]) {
    expect(actionsOf(viewAt(drawing, at)!)).toEqual([
      { key: 'UnderDisabled', label: 'B', off: true, flyout: { key: 'Disabled', label: 'Disabled', off: true } },
      { key: 'First', label: 'First' }, { key: 'Two', label: 'Two', flyout }, { key: 'Ten', label: 'Ten', flyout },
      { key: 'Later', label: 'Later' },
    ]);
    for (const key of ['UnderHidden', 'UnderDisabled', 'Unsupported']) expect(runAction(drawing, picked, key).ops).toEqual([]);
    expect(viewAt(run(drawing, 'Two'), at)!.number(placeOf('Value', 'User', 'Open'))).toBe(0);
  }
});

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

test('a legacy action keeps its result until chosen, even on copies of a master and after saving', async () => {
  const row = { cells: {
    Menu: formula('IF(Actions.Row_4.Action,"Hide Shape Text","Show Shape Text")'),
    Checked: formula('Actions.Row_4.Action'), Action: { value: 1, formula: 'NOT("actions.action[4]")' },
  } };
  const source = shapeOf('5', { ...PLACED, HideText: [0, 'NOT(Actions.Row_4.Action)'], EventDblClick: [17, '1+2'] }, { sections: { Actions: { rows: { Row_4: row } } } });
  const master = { id: '8', name: 'Server', sheet: { cells: {}, sections: {} }, shapes: [source] };
  const drawing = drawingOf(['2', '3'].map((id) => shapeOf(id, {}, { master: '8' })), { masters: [master] });
  const before = viewIn(drawing, '2', true), action = placeOf('Action', 'Actions', 'Row_4');
  expect([before.number(action), before.number('HideText'), before.number('EventDblClick')]).toEqual([1, 0, 17]);
  expect(actionsOf(before)).toEqual([{ key: 'Row_4', label: 'Hide Shape Text', on: true }]);
  const hidden = run(drawing, 'Row_4');
  expect(viewIn(hidden, '3').number(action)).toBe(1);
  expect(hidden.masters).toBe(drawing.masters);
  for (const copy of [hidden, await read(await write(hidden)), await read(await write(hidden, 'vdx'))]) {
    const after = viewIn(copy, '2');
    expect([after.number(action), after.number('HideText'), after.number('EventDblClick')]).toEqual([0, 1, 17]);
    expect(actionsOf(after)).toEqual([{ key: 'Row_4', label: 'Show Shape Text' }]);
    const shown = viewIn(run(copy, 'Row_4'), '2');
    expect([shown.number(action), shown.number('HideText')]).toEqual([1, 0]);
  }
});

test('an action on a rack can switch labels for the whole page', () => {
  const toggle = withRows({ Row_1: {
    Menu: formula('IF(ThePage!User.ShowAllPorts,"Hide &All Port Labels","Show &All Port Labels")'),
    Action: formula('SETF(GetRef(ThePage!User.ShowAllPorts),NOT(ThePage!User.ShowAllPorts))'),
  } });
  const page = toggle.pages[0]!, flag = placeOf('Value', 'User', 'ShowAllPorts');
  const drawing = { ...toggle, pages: [{ ...page, sheet: { ...page.sheet, sections: { User: { rows: { ShowAllPorts: { cells: { Value: { value: 1, unit: 'BOOL' } } } } } } },
    shapes: [...page.shapes, shapeOf('200', { HideText: [0, 'NOT(ThePage!User.ShowAllPorts)'] })] }] };
  const hidden = run(drawing, 'Row_1'), other = viewIn(hidden, '200');
  expect(other.page.sheet.find(flag)?.cell).toEqual({ unit: 'BOOL', value: 0 });
  expect(other.number('HideText')).toBe(1);
  expect(actionsOf(viewAt(hidden, at)!)[0]?.label).toBe('Show All Port Labels');
  expect(viewIn(run(hidden, 'Row_1'), '200').number('HideText')).toBe(0);
});

test('conditional and compound commands take one branch and apply all changes together', () => {
  const drawing = withRows({
    Row_1: { Menu: text('Toggle'), Action: { formula: 'NOT("Actions.Action")+SETF("Width",IF(Actions.Row_1.Action,1,3))', value: 0 } },
    Lock: { Menu: text('Lock'), Action: formula('IF(LockTextEdit=0,SETF("LockTextEdit","GUARD(1)"),SETF("LockTextEdit","GUARD(0)"))') },
    Unknown: { Menu: text('Addon'), Action: formula('IF(User.Open,SETF("Width",1),RUNADDON("Other"))') },
    Bad: { Menu: text('Bad'), Action: formula('SETF("Width",3)+SETF("Height","2+")') },
    Missing: { Menu: text('Missing'), Action: formula('SETF("Width",3)+SETF("Sheet.999!Height",2)') },
    Errors: { Menu: text('Errors'), Action: formula('SETF("Width",3)+SETF("Height",1/0)') },
  });
  expect(actionsOf(viewAt(drawing, at)!).map(({ key }) => key)).not.toContain('Unknown');
  const on = run(drawing, 'Row_1');
  expect(viewAt(on, at)!.number('Width')).toBe(3);
  expect(viewAt(run(on, 'Row_1'), at)!.number('Width')).toBe(1);
  const locked = run(drawing, 'Lock');
  expect(viewAt(locked, at)!.find(placeOf('LockTextEdit'))?.formula).toBe('GUARD(1)');
  expect(viewAt(run(locked, 'Lock'), at)!.number('LockTextEdit')).toBe(0);
  for (const key of ['Bad', 'Missing', 'Errors', 'Unknown']) expect(runAction(drawing, picked, key).ops).toEqual([]);
});

test('a label copied into a list property is the selected text, even if it parses as a cell name', () => {
  const drawing = withRows({ Row_2: { Menu: text('Two'), Action: formula('SETF("Prop.Kind",Actions.Row_2.Menu)') } });
  const view = viewAt(run(drawing, 'Row_2'), at)!;
  expect(view.find(placeOf('Value', 'Property', 'Kind'))?.cell).toEqual({ value: 'Two' });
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
