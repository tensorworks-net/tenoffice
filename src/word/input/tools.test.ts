import { expect, test } from 'vitest';
import type { Path } from '../../core/document/op.ts';
import { cropping, eraser, isInk, pen, PointEditing, pointByPoint, scribble } from '../../core/drawing/edit/pointer/modes/index.ts';
import type { Drawing, Picture, Shape } from '../../core/drawing/model.ts';
import { select } from '../../core/text/edit/index.ts';
import { read, write } from '../index.ts';
import { wordDocument } from '../layout/testing.ts';
import type { InlineDrawing, WordDocument } from '../model.ts';
import { areaOf } from './moving.ts';
import { isDrawn } from './selection.ts';
import { box, drawn, FIRST, floats, holding, letter, sit } from './testing.ts';

type At = readonly [number, number];
const drawingsIn = ({ body }: WordDocument): Drawing[] => body.blocks.flatMap((block) => ('content' in block ? (block.content as readonly { embed?: { type: string } }[]).flatMap(({ embed }) => (embed?.type === 'drawing' ? [(embed as InlineDrawing).drawing] : [])) : []));

test('from click to click, with the line that goes along with the mouse, until Enter, wherever the caret is', async () => {
  const { pointer, drag, over, input, editor, shown } = await sit(wordDocument('some text', { section: { width: 600, height: 800 } }), select(['body'], 2, 2));
  pointer.drawings.draw(pointByPoint());
  drag([[150, 140]]);
  drag([[250, 140]]);
  expect(over([250, 200])).toBe(true);
  expect(drawingsIn(shown()!.document)).toHaveLength(1);
  drag([[250, 200]]);
  expect(drawingsIn(editor.document)).toHaveLength(0);
  expect(input({ does: 'enter' })).toBe(true);
  const [made, ...more] = drawingsIn(editor.document);
  expect([made?.type, more.length, made?.frame?.width, made?.frame?.height, isDrawn(editor.selection!), over([10, 10])]).toEqual(['shape', 0, 100, 60, true, false]);
});

test('drawn by hand', async () => {
  const { pointer, drag, editor } = await sit(wordDocument('some text', { section: { width: 600, height: 800 } }), select(['body'], 2, 2));
  pointer.drawings.draw(scribble());
  drag([[150, 140], [180, 160], [200, 145], [240, 180]]);
  expect((drawingsIn(editor.document)[0] as Shape).geometry).toHaveProperty('custom');
});

test('a pen writes over the text, and an eraser takes it away again', async () => {
  const { pointer, drag, editor } = await sit(wordDocument('some text', { section: { width: 600, height: 800 } }), select(['body'], 2, 2));
  pointer.drawings.draw(pen());
  drag([[150, 140], [180, 160], [200, 145]]);
  drag([[250, 140], [280, 160]]);
  expect([drawingsIn(editor.document).map(({ name }) => name).sort(), isDrawn(editor.selection!)]).toEqual([['Ink 1', 'Ink 2'], false]);
  const back = drawingsIn(await read(await write(editor.document, 'docx')));
  expect(back.map((drawing) => isInk(drawing) && drawing.type === 'shape' && drawing.line)).toMatchObject([{ width: 1.5, cap: 'round' }, { width: 1.5, cap: 'round' }]);
  pointer.drawings.draw(eraser());
  drag([[180, 170], [180, 150]]);
  expect(drawingsIn(editor.document).map(({ name }) => name)).toEqual(['Ink 2']);
});

test('the points of a shape are dragged, and the crop of a picture', async () => {
  const rect = box('5', { geometry: { preset: 'rect' }, frame: { x: 0, y: 0, width: 80, height: 60 } });
  const picture: Picture = { type: 'picture', id: '6', name: 'p', frame: { x: 0, y: 0, width: 80, height: 60 }, image: { type: 'image', media: 'm' } };
  const corner = ({ layout }: Awaited<ReturnType<typeof sit>>, path: Path): At => areaOf(layout(), path)!.matrix.slice(4) as unknown as At;

  const one = await sit(letter(holding(rect, floats)), drawn(FIRST)), [x, y] = corner(one, FIRST);
  one.pointer.drawings.edit(new PointEditing());
  one.drag([[x, y], [x - 10, y - 5], [x - 20, y - 10]]);
  expect((one.drawing() as Shape).geometry).toHaveProperty('custom');
  one.press('escape');
  expect(one.pointer.drawings.mode).toBeUndefined();

  const other = await sit(letter(holding(picture, floats)), drawn(FIRST)), [left, top] = corner(other, FIRST);
  other.pointer.drawings.edit(cropping);
  other.drag([[left, top + 30], [left + 10, top + 30], [left + 20, top + 30]]);
  expect((other.drawing() as Picture).image.crop?.left).toBeCloseTo(0.25);
});

test('a finger takes the grips from further away', async () => {
  const { commands, editor, layout } = await sit(letter(holding(box('5', { geometry: { preset: 'rect' }, frame: { x: 0, y: 0, width: 80, height: 60 } }), floats)), drawn(FIRST)), [x, y] = areaOf(layout(), FIRST)!.matrix.slice(4) as unknown as At;
  expect([8, 40].map((away) => commands.grabs(editor.document, editor.selection!, { clientX: x - away, clientY: y - away } as MouseEvent))).toEqual([true, false]);
});
