// The fixtures and QA references use the revision in tools/corpus/sources.json.
import assert from 'node:assert/strict';
import type { Drawing, Shape } from '../../src/core/drawing/model.ts';
import { IDENTITY, multiply, transformPoint, type Scene, type TextItem } from '../../src/core/paint/scene.ts';
import { isParagraph } from '../../src/core/text/text.ts';
import { fromEmu } from '../../src/core/units.ts';
import type { Presentation, TimeNode } from '../../src/slides/model.ts';

export const folder = 'libreoffice/sd/qa/unit/data/';
export const qa = 'https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/sd/qa/unit/';
export const imported = (suite: number, line: number) => qa + `import-tests${suite === 1 ? '' : suite}.cxx#L${line}`;
export const exported = (suite: number, line: number) => qa + `export-tests-ooxml${suite}.cxx#L${line}`;

export function shape(doc: Presentation, index = 0, slide = 0): Shape {
  const item = doc.slides[slide]!.shapes[index];
  assert.ok(item?.type === 'shape', `Expected a shape at index ${index} on slide ${slide + 1}`);
  return item;
}

export function paragraphs(item: Shape) {
  assert.ok(item.text, 'Missing shape text');
  return item.text.blocks.filter(isParagraph);
}

export function painted(scene: Scene, matrix = IDENTITY): TextItem[] {
  return scene.flatMap((item) => {
    if (item.type === 'group') return painted(item.items, item.transform ? multiply(matrix, item.transform) : matrix);
    if (item.type !== 'text' || !item.fill) return [];
    const [x, y] = transformPoint(matrix, item.x, item.y);
    return [{ ...item, x, y }];
  });
}

export function checkPosition(item: Drawing, x: number, y: number) {
  assert.ok(item.frame);
  assert.ok(Math.abs(fromEmu(item.frame.x) - x) <= x * 0.001, 'Unexpected horizontal position');
  assert.ok(Math.abs(fromEmu(item.frame.y) - y) <= y * 0.001, 'Unexpected vertical position');
}

export function nodes(node: TimeNode): TimeNode[] {
  return [node, ...(node.children ?? []).flatMap(nodes), ...(node.followers ?? []).flatMap(nodes)];
}
