import { expect, test } from 'vitest';
import { insertPicture, shape } from '../../core/drawing/edit/insert.ts';
import { cropping, eraser, pen, PointEditing, pointByPoint, scribble } from '../../core/drawing/edit/pointer/modes/index.ts';
import type { Drawing, Picture, Shape } from '../../core/drawing/model.ts';
import { insertDrawings } from '../edit/drawings.ts';
import { environment } from '../layout/testing.ts';
import { sit } from './testing.ts';

type At = readonly [number, number];
async function begin(...drawings: Drawing[]) {
  const desk = sit({ cells: { A1: 'x' } }), { editor } = desk, pointer = await desk.input.drawings();
  if (drawings.length) editor.apply(insertDrawings(editor.document, 0, drawings, environment.fonts).ops);
  const { x, y } = desk.view().window.cells, on = ([a, b]: At): At => [x + a, y + b];
  return { ...desk, pointer, on, all: () => (editor.document.sheets[0]!.drawings ?? []).map(({ drawing }) => drawing), drag: (...places: At[]) => { desk.drag(places.map(on)); } };
}

test('from click to click, with the line that goes along with the mouse, until Enter', async () => {
  const { pointer, drag, over, on, input, enter, all } = await begin();
  pointer.draw(pointByPoint());
  drag([100, 40]);
  drag([200, 40]);
  expect(over(on([200, 100]))).toBe(true);
  const [first] = input.shown.document.sheets[0]!.drawings!;
  expect([(first!.drawing as Shape).frame?.height ?? first!.anchor, all().length]).toEqual([expect.anything(), 0]);
  drag([200, 100]);
  expect(enter()).toBe(true);
  expect([all().map(({ type }) => type), over(on([10, 10]))]).toEqual([['shape'], false]);
});

test('drawn by hand', async () => {
  const { pointer, drag, all } = await begin();
  pointer.draw(scribble());
  drag([100, 40], [130, 60], [150, 45], [190, 80]);
  expect((all()[0] as Shape).geometry).toHaveProperty('custom');
});

test('a pen writes over the cells, and an eraser takes it away again', async () => {
  const { pointer, drag, all, selected } = await begin(), names = () => all().map(({ name }) => name);
  pointer.draw(pen());
  drag([100, 40], [130, 60], [150, 45]);
  drag([200, 40], [230, 60]);
  expect([names(), selected()]).toEqual([['Ink 1', 'Ink 2'], 'A1 A1']);
  pointer.draw(eraser());
  drag([130, 70], [130, 50]);
  expect(names()).toEqual(['Ink 2']);
});

test('the points of a shape are dragged, and the crop of a picture', async () => {
  const desk = await begin({ ...shape('rect', { x: 100, y: 40, width: 80, height: 60 }), id: '5' }), { pointer, drag, all, press } = desk;
  drag([140, 70]);
  pointer.edit(new PointEditing());
  drag([100, 40], [90, 30], [80, 20]);
  expect((all()[0] as Shape).geometry).toHaveProperty('custom');
  press({ does: 'escape' });
  expect(pointer.mode).toBeUndefined();

  const other = await begin(), page = { drawings: [] as Drawing[], media: {} }, made = insertPicture(page, ['drawings'], { type: 'image/png', data: new Uint8Array(4) }, { x: 0, y: 0, width: 400, height: 300 }, { at: [200, 90] });
  const picture = { ...(made.ops.map((op) => ('insert' in op ? op.insert : undefined)).flat().find((one) => (one as Drawing | undefined)?.type === 'picture') as Picture), frame: { x: 100, y: 40, width: 80, height: 60 } };
  other.editor.apply(insertDrawings(other.editor.document, 0, [picture], environment.fonts).ops);
  other.drag([140, 70]);
  other.pointer.edit(cropping);
  other.drag([100, 70], [110, 70], [120, 70]);
  expect((other.all()[0] as Picture).image.crop?.left).toBeCloseTo(0.25);
});
