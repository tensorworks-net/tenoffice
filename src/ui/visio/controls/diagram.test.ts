import { expect, test } from 'vitest';
import { drawingOf, shapeOf, viewIn } from '../../../visio/testing.ts';
import type { ChartUi } from '../ui.ts';
import { DIAGRAM_CONTROLS } from './diagram.ts';

test('the shape options menu groups the visible choices and keeps separators inside their own menus', async () => {
  const item = (label: string) => ({ Menu: { value: label }, Action: { formula: 'SETF(GetRef(Width),2)' } });
  const flag = { value: 1 };
  const shape = shapeOf('1', { Width: 1 }, { sections: { Actions: { rows: {
    Before: { cells: item('Before') },
    Group: { cells: { Menu: { value: 'Orientation' }, BeginGroup: flag } },
    Top: { cells: { ...item('Top'), FlyoutChild: flag, Checked: flag } },
    Side: { cells: { ...item('Side'), FlyoutChild: flag, BeginGroup: flag } },
    After: { cells: item('After') },
  } } } });
  const ui = { picked: [{ view: viewIn(drawingOf([shape]), '1') }] } as unknown as ChartUi;
  const options = DIAGRAM_CONTROLS.find(({ id }) => id === 'options');
  expect(options?.kind === 'menu' && await options.entries(ui)).toMatchObject([
    { label: 'Before' }, '-',
    { label: 'Orientation', menu: [{ label: 'Top', on: true }, '-', { label: 'Side', on: false }] },
    { label: 'After' },
  ]);
});
