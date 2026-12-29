import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import type { Point } from '../../core/drawing/edit/transform.ts';
import { blankBoard } from '../board.ts';
import { createDrawing } from '../create.ts';
import { deleteShapes, isLine, moveShapes, selectShapes, settled } from '../edit/index.ts';
import { write } from '../files.ts';
import type { VisioDocument } from '../model.ts';
import { sizeOf } from '../resolve/pages.ts';
import { incomingFile, incomingText, putBeside, type Incoming } from './incoming.ts';
import { standingOn } from './places.ts';
import { withRoom } from './room.ts';
import { NOTHING, type ChartEdit } from './selection.ts';

const PAGE = ['pages', 0], AT: Point = [300, 300], FLOW = 'flowchart TD\n  A[Start] --> B{Ready?}\n  B -->|yes| C[Go]';
const boxes = (drawing: VisioDocument) => standingOn(drawing, PAGE).filter(({ view }) => !isLine(view)).map(({ box }) => box);
const put = (drawing: VisioDocument, incoming: Incoming | undefined): VisioDocument => applyAll(drawing, settled(drawing, putBeside(incoming!, drawing, PAGE, AT)).ops);
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

test('text is a drawing only if it says so', async () => {
  const sketch = new TextDecoder().decode(await write(put(blankBoard(), await incomingText(FLOW)), 'excalidraw'));
  for (const text of ['graph paper', 'flowchart', '--- a line ---', '{"type":"excalidraw"', '{"type":"other"}', 'A --> B', '']) expect(await incomingText(text), text).toBeUndefined();
  for (const text of [FLOW, `\`\`\`mermaid\n${FLOW}\n\`\`\``, sketch]) for (const drawing of [createDrawing(), blankBoard()]) expect(boxes(put(drawing, await incomingText(text)))).toHaveLength(3);
});

test('a file comes as what is on its first page that has anything, whatever it is of', async () => {
  const shop = createDrawing({ pages: [{ name: 'Empty' }, { name: 'Shop', shapes: [{ x: 0, y: 0, width: 72, height: 72 }, { x: 144, y: 0, width: 72, height: 72 }] }] });
  expect(boxes(put(blankBoard(), await incomingFile(await write(shop, 'vsdx'), 'shop.vsdx')))).toHaveLength(2);
  expect(boxes(put(createDrawing(), await incomingFile(await write(shop, 'excalidraw'), 'shop.excalidraw'))).length).toBeGreaterThanOrEqual(2);
  expect(boxes(put(createDrawing(), await incomingFile(bytes(FLOW), 'flow.mmd')))).toHaveLength(3);
  await expect(incomingFile(await write(createDrawing(), 'vsdx'), 'empty.vsdx')).rejects.toThrow('nothing in this drawing');
  await expect(incomingFile(bytes('no drawing'), 'no.vsdx')).rejects.toThrow();
});

test('it lands in the middle, and beside what is there already', async () => {
  const flow = await incomingText(FLOW), once = put(createDrawing(), flow), first = boxes(once), twice = put(once, flow), second = boxes(twice).slice(first.length);
  const left = Math.min(...first.map(({ x }) => x)), right = Math.max(...first.map(({ x, width }) => x + width));
  expect((left + right) / 2).toBeCloseTo(AT[0], 0);
  const free = Math.min(...second.map(({ x }) => x)) - right; // the words of a line may be further out than the shapes
  expect([free >= 35, free < 80]).toEqual([true, true]);
});

test('a page grows by whole sheets where something is put beside it, in one step, unless it is not to', () => {
  const start = createDrawing({ pages: [{ width: 612, height: 792, shapes: [{ x: 72, y: 72, width: 72, height: 72 }] }] }), told: number[][] = [], picked = selectShapes([...PAGE, 'shapes', 0]);
  const options = { page: () => PAGE, environment: () => ({}) as never, grown: (dx: number, dy: number) => { told.push([dx, dy]); } };
  const move = (by: readonly [number, number], drawing = start): VisioDocument => applyAll(drawing, withRoom(options, drawing, settled(drawing, moveShapes(drawing, picked, by)) as ChartEdit).ops), size = (drawing: VisioDocument) => { const { width, height } = sizeOf(drawing, drawing.pages[0]!); return [width, height].map(Math.round); };
  expect(size(move([100, 100]))).toEqual([612, 792]);
  expect(told).toEqual([]);
  const right = move([600, 0]), left = move([-100, 0]);
  expect([size(right), size(left), told]).toEqual([[1224, 792], [1224, 792], [[0, 0], [612, 0]]]);
  expect([boxes(right)[0]!.x, boxes(left)[0]!.x]).toEqual([672, 584].map((x) => expect.closeTo(x, 1)));
  expect(size(applyAll(right, withRoom(options, right, { ...deleteShapes(right, picked), selection: NOTHING }).ops))).toEqual([1224, 792]); // it does not get smaller again
  const board = blankBoard();
  expect(withRoom(options, board, { ops: [], selection: NOTHING }).ops).toEqual([]);
});
