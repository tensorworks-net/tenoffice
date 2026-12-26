import { expect, test } from 'vitest';
import type { Shape } from '../../core/drawing/model.ts';
import * as inEquations from '../../core/math/in-text.ts';
import { insertStructure } from '../../core/math/edit/index.ts';
import { toLinear } from '../../core/math/linear/write.ts';
import { equationIn } from '../../core/math/omml.ts';
import { plainText, richText } from '../../core/text/text.ts';
import { read, write } from '../index.ts';
import { frameOfDrawing } from '../layout/anchors.ts';
import { cellRect } from '../layout/geometry.ts';
import type { SheetDrawing, Workbook } from '../model.ts';
import { isText } from './index.ts';
import { sit } from './testing.ts';

const frame = { x: 200, y: 50, width: 200, height: 60 };
const box: SheetDrawing = { anchor: frame, drawing: { type: 'shape', id: '9', textBox: true, frame, geometry: { preset: 'rect' }, text: richText('So ') } };
const said = ({ sheets: [sheet] }: Workbook): string => plainText((sheet!.drawings![0]!.drawing as Shape).text!, (embed) => `[${toLinear(equationIn(embed as unknown as { omml: string }))}]`);

test('in a text box on a sheet: begun with Alt and =, typed, clicked into, left, and in the file', async () => {
  const desk = sit({ drawings: [box] }, 'A1', { painters: { equations: inEquations.setEquations, inEquations } }), { editor, input } = desk, { x, y } = desk.view().window.cells;
  await input.drawings();
  desk.drag([[x + 390, y + 60]]);
  await desk.writing.drawings!.text.equations.load();
  desk.key('alt+=');
  desk.type('x=');
  desk.input.run(input.onEquation(insertStructure({ type: 'fraction', numerator: [], denominator: [] })));
  desk.type('1');
  desk.press({ does: 'tab', back: false });
  desk.type('2');
  expect(said(editor.document)).toBe('So [x=1/2]');
  const { from, to } = input.caret!, now = editor.selection!;
  desk.press({ does: 'escape' });
  expect(isText(editor.selection!) && editor.selection.equation).toBeUndefined();
  desk.drag([[(from[0] + to[0]) / 2, (from[1] + to[1]) / 2]]);
  expect(editor.selection).toEqual(now);
  desk.move('right');
  desk.move('right');
  desk.type('!');
  expect(said(editor.document)).toBe('So [x=1/2]!');
  expect(said(await read(await write(editor.document, 'xlsx')))).toBe('So [x=1/2]!');
});

test('with cells selected a new one gets a text box at the active cell, as large as it is', async () => {
  const desk = sit({}, 'C4', { painters: { equations: inEquations.setEquations, inEquations } }), { editor, input } = desk, { window: { geometry } } = desk.view(), cell = cellRect(geometry, 3, 2);
  input.run(input.newEquation);            // what that takes is loaded first
  await expect.poll(() => editor.document.sheets[0]!.drawings?.length).toBe(1);
  await desk.writing.drawings!.text.equations.load();
  const begun = frameOfDrawing(editor.document.sheets[0]!.drawings![0]!, geometry);
  desk.type('a^2 +b');
  expect(said(editor.document)).toBe('[a^2+b]');
  const now = frameOfDrawing(editor.document.sheets[0]!.drawings![0]!, geometry);
  expect([now.x, now.y]).toEqual([expect.closeTo(cell.x, 1), expect.closeTo(cell.y, 1)]);
  expect(now.width).toBeGreaterThan(begun.width);
  desk.press({ does: 'escape' });
  desk.press({ does: 'escape' });
  desk.press({ does: 'escape' });
  desk.key('alt+=');                       // which in cells is not for equations
  expect(editor.document.sheets[0]!.drawings).toHaveLength(1);
});
