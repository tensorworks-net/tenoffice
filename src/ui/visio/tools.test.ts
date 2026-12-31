import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { blankBoard, boardLook } from '../../visio/board.ts';
import { insertShapes } from '../../visio/edit/index.ts';
import { readDrawing } from '../../visio/excalidraw/read.ts';
import { writeDrawing } from '../../visio/excalidraw/write.ts';
import { STYLE_CONTROLS } from './controls/style.ts';
import { sketchTools, TOOLS, type Fresh } from './tools.ts';
import type { ChartUi } from './ui.ts';

const tool = (id: string, fresh: Fresh) => TOOLS.find((item) => item.id === id)!.tool(fresh);

test('a sketch toolbar uses the board ink and converts stroke and text sizes to points', () => {
  const board = blankBoard({ ink: '#e03131', width: 3, size: 32, roundness: 'round', arrowType: 'sharp' });
  const drawing = readDrawing(writeDrawing(board)), fresh = sketchTools(drawing, drawing.pages[0]);
  expect(boardLook(drawing)).toEqual({ color: '#e03131', width: 3, size: 32 });
  const box = tool('shape-rectangle', fresh), arrow = tool('shape-arrow', fresh);
  if (!('make' in box) || !('line' in arrow)) throw new Error('Wrong drawing tool');
  const rectangle = box.make({ x: 0, y: 0, width: 120, height: 60 }, false);
  expect(rectangle).toMatchObject({ look: { line: { width: 2.25, fill: { color: { rgb: 'E03131' } } } }, letters: { size: 24 } });
  const edit = insertShapes(drawing, ['pages', 0], [
    { ...rectangle, text: 'Ink' }, { ...arrow.line, from: [30, 80], to: [90, 80] },
  ]);
  const saved: unknown = JSON.parse(new TextDecoder().decode(writeDrawing(applyAll(drawing, edit.ops))));
  expect(saved).toMatchObject({
    appState: { currentItemStrokeColor: '#e03131', currentItemStrokeWidth: 3, currentItemFontSize: 32 },
    elements: [
      { type: 'rectangle', strokeColor: '#e03131', strokeWidth: 3, roundness: { type: 3 } },
      { type: 'text', strokeColor: '#e03131', fontSize: 32 },
      { type: 'arrow', strokeColor: '#e03131', strokeWidth: 3, roundness: null },
    ],
  });
});

test('the edge menu follows the active tool, including explicit changes before drawing an arrow', async () => {
  const drawing = blankBoard({ roundness: 'sharp', arrowType: 'round' }), sheet = drawing.pages[0], fresh = sketchTools(drawing, sheet);
  const edges = STYLE_CONTROLS.find(({ id }) => id === 'edges');
  if (edges?.kind !== 'menu') throw new Error('Missing edge menu');
  const items = (id: string, settings = fresh) => edges.entries({
    using: { id }, picked: [], lines: [], isSketch: true, fresh: settings, sheet,
  } as unknown as ChartUi);
  expect(await items('shape-rectangle')).toMatchObject([{ label: 'Sharp', on: true }, { label: 'Round', on: false }]);
  expect(await items('shape-arrow')).toMatchObject([{ on: false }, { on: true }]);
  expect(tool('shape-arrow', fresh)).toMatchObject({ line: { route: 'curved' } });
  const changed = { ...fresh, line: { ...fresh.line, rounding: 0 } };
  expect(await items('shape-arrow', changed)).toMatchObject([{ on: true }, { on: false }]);
  expect(tool('shape-arrow', changed)).toMatchObject({ line: { route: 'straight' } });
});
