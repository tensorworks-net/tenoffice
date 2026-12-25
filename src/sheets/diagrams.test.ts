import { expect, test } from 'vitest';
import { applyAll, get } from '../core/document/op.ts';
import { drawnShapes } from '../core/drawing/diagram-shapes.ts';
import { insertDiagram, removePoints, selectPoints } from '../core/drawing/edit/diagram/index.ts';
import type { DiagramFrame } from '../core/drawing/model.ts';
import { plainText, richText } from '../core/text/text.ts';
import { createSheet, createWorkbook } from './create.ts';
import type { SheetDrawing } from './model.ts';
import { xlsx } from './xlsx/index.ts';

test('a diagram on a sheet is drawn as large as its anchor says', async () => {
  const path = ['sheets', 0, 'drawings', 0, 'drawing'],
    points = ['One', 'Two'].map((text) => ({ id: `{${text}}`, level: 0, text: richText(text) }));
  const list = { ...createWorkbook(), drawings: [] },
    inserted = applyAll(
      list,
      insertDiagram(list, ['drawings'], { x: 0, y: 0, width: 1, height: 1 }, { layout: 'process1' }, points).ops,
    );
  const { frame: _, ...drawing } = inserted.drawings[0]! as DiagramFrame,
    placed: SheetDrawing = { anchor: { from: { cell: 'B2', dx: 0, dy: 0 }, width: 400, height: 200 }, drawing };
  const workbook = {
    ...createWorkbook({ sheets: [createSheet('1', 'Sheet1', undefined, { drawings: [placed] })] }),
    media: inserted.media,
  };
  const back = await xlsx.read!(await xlsx.write!(workbook)), shapes = drawnShapes(get(back, path) as DiagramFrame)!;
  expect(
    shapes
      .flatMap((shape) => (shape.type === 'shape' && shape.text?.blocks.length ? [plainText(shape.text)] : []))
      .filter(Boolean),
  ).toEqual(['One', 'Two']);
  const last = shapes.at(-1)!.frame!;
  expect(last.x + last.width).toBeCloseTo(400, 0);
  const less = applyAll(back, removePoints(back, selectPoints(path, 1)).ops);
  expect(drawnShapes(get(await xlsx.read!(await xlsx.write!(less)), path) as DiagramFrame)).toHaveLength(1);
});
