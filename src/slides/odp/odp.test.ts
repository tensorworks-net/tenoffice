import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { insertDiagram, pointPath } from '../../core/drawing/edit/diagram/index.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import { plainText, richText } from '../../core/text/text.ts';
import { createPresentation } from '../create.ts';
import type { Presentation, Slide } from '../model.ts';
import { pptx } from '../pptx/index.ts';
import { fodp, odp } from './index.ts';

const again = async (presentation: Presentation): Promise<Presentation> => odp.read!(await odp.write!(presentation));
const withSlide = (change: Partial<Slide>, presentation = createPresentation()): Presentation => ({ ...presentation, slides: [{ ...presentation.slides[0]!, ...change }] });
const textsIn = (drawings: readonly Drawing[]): string[] => drawings.flatMap((drawing) => (drawing.type === 'group' ? textsIn(drawing.children) : drawing.type === 'shape' && drawing.text && plainText(drawing.text) ? [plainText(drawing.text)] : []));

test('a diagram whose text was changed becomes a group of shapes with the new text', async () => {
  const start = withSlide({ shapes: [] }), points = ['One', 'Two'].map((text) => ({ id: `{${text}}`, level: 0, text: richText(text) }));
  const { ops, selection } = insertDiagram(start, ['slides', 0, 'shapes'], { x: 50, y: 50, width: 400, height: 300 }, { layout: 'process1' }, points), opened = await pptx.read!(await pptx.write!(applyAll(start, ops)));
  expect(textsIn((await again(opened)).slides[0]!.shapes)).toEqual(['One', 'Two']);
  const edited = applyAll(opened, [{ path: [...pointPath(selection.diagram.path, 1), 'text'], set: richText('Changed') }]), { shapes } = (await again(edited)).slides[0]!;
  expect(shapes).toMatchObject([{ type: 'group' }]);
  expect(textsIn(shapes)).toEqual(['One', 'Changed']);
});

test('a new presentation comes back as it was, from a package and from one XML file', async () => {
  const presentation = createPresentation(), back = await again(presentation), flat = await fodp.read!(await fodp.write!(presentation));
  expect(back.slides).toHaveLength(presentation.slides.length);
  expect([back.width, back.height]).toEqual([960, 540]);
  expect(back.slides[0]!.shapes.map(({ placeholder }) => placeholder?.type)).toEqual(presentation.slides[0]!.shapes.map(({ placeholder }) => (placeholder?.type === 'centeredTitle' ? 'title' : placeholder?.type)));
  expect(flat.slides).toEqual(back.slides);
});
