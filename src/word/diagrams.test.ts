import { expect, test } from 'vitest';
import { applyAll, get } from '../core/document/op.ts';
import { drawnShapes } from '../core/drawing/diagram-shapes.ts';
import { insertDiagram, removePoints, selectPoints } from '../core/drawing/edit/diagram/index.ts';
import type { DiagramFrame } from '../core/drawing/model.ts';
import { embedded, paragraph, plainText, richText } from '../core/text/text.ts';
import { createDocument } from './create.ts';
import { docx } from './docx/index.ts';
import type { InlineDrawing } from './model.ts';
import { odt } from './odt/index.ts';

const texts = (diagram: DiagramFrame) => (drawnShapes(diagram) ?? []).flatMap((shape) => (shape.type === 'shape' && shape.text ? [plainText(shape.text)] : []));

test('a diagram that was edited is written with a drawing of what it says now', async () => {
  const path = ['body', 'blocks', 0, 'content', 0, 'embed', 'drawing'], points = ['One', 'Two', 'Three'].map((text) => ({ id: `{${text}}`, level: 0, text: richText(text) }));
  // Drawings have no list to be put into here: the text holds them.
  const list = { ...createDocument(), drawings: [] }, inserted = applyAll(list, insertDiagram(list, ['drawings'], { x: 0, y: 0, width: 300, height: 200 }, { layout: 'process1' }, points).ops);
  const document = { ...createDocument(richText([paragraph([embedded({ type: 'drawing', drawing: inserted.drawings[0]! } as InlineDrawing)])])), media: inserted.media }, there = get(document, path) as DiagramFrame;
  const back = await docx.read!(await docx.write!(document));
  expect([there.type, texts(get(back, path) as DiagramFrame)]).toEqual(['diagram', ['One', 'Two', 'Three']]);
  const less = applyAll(back, removePoints(back, selectPoints(path, 1)).ops);
  expect(texts(get(await docx.read!(await docx.write!(less)), path) as DiagramFrame)).toEqual(['One', 'Three']);
});

test('OpenDocument has no diagrams: they become groups of what they are drawn as, with a shape for the room around it', async () => {
  const points = ['One', 'Two'].map((text) => ({ id: `{${text}}`, level: 0, text: richText(text) })), list = { ...createDocument(), drawings: [] };
  const { drawings: [drawing], media } = applyAll(list, insertDiagram(list, ['drawings'], { x: 0, y: 0, width: 300, height: 200 }, { layout: 'process1' }, points).ops);
  const back = await odt.read!(await odt.write!({ ...createDocument(richText([paragraph([embedded({ type: 'drawing', drawing: drawing! } as InlineDrawing)])])), media }));
  expect(get(back, ['body', 'blocks', 0, 'content', 0, 'embed', 'drawing'])).toMatchObject({ type: 'group', children: [{ fill: { type: 'none' } }, {}, {}, {}] });
});
