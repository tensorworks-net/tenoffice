import { expect, test } from 'vitest';
import type { Drawing, Shape, TableFrame } from '../core/drawing/model.ts';
import { writtenFonts } from '../core/ole/art/index.ts';
import type { ParagraphProps } from '../core/text/properties.ts';
import { isParagraph, paragraph, richText } from '../core/text/text.ts';
import { createPresentation } from './create.ts';
import type { Presentation } from './model.ts';
import { withOfficeLines } from './office-lines.ts';

const frame = { x: 0, y: 0, width: 100, height: 100 };
const box = (family: string, props: ParagraphProps = {}, more: Partial<Shape> = {}): Shape => ({
  type: 'shape', id: '2', frame, text: richText([paragraph([{ text: 'Text', props: { font: { latin: family }, size: 20 } }], props)]), ...more,
});
const presenting = (shape: Drawing, lineHeight: 'fonts' | undefined = 'fonts'): Presentation => {
  const blank = createPresentation();
  return { ...blank, ...(lineHeight && { defaultText: { base: { paragraph: { lineHeight } }, levels: [] } }), slides: [{ ...blank.slides[0]!, shapes: [shape] }] };
};
const spacingOf = (shape: Shape, lineHeight?: 'fonts' | undefined): unknown => {
  const [found] = withOfficeLines(presenting(shape, lineHeight), writtenFonts).slides[0]!.shapes, block = found?.type === 'shape' ? found.text?.blocks[0] : undefined;
  return block && isParagraph(block) ? block.props.lineSpacing : undefined;
};

test('lines as high as their font become a part of the 1.2 times the size that PowerPoint takes', () => {
  expect(spacingOf(box('Calibri'))).toEqual({ multiple: 0.83 });
  expect(spacingOf(box('Arial'))).toEqual({ multiple: 0.93 });
  expect(spacingOf(box('Arial', { lineSpacing: { multiple: 2 } }))).toEqual({ multiple: 1.86 });
  const japanese = (eastAsian: string): Shape => box('Arial', {}, { text: richText([paragraph([{ text: '構造', props: { font: { latin: 'Arial', eastAsian }, size: 20 } }])]) });
  expect([spacingOf(japanese('Segoe UI')), spacingOf(japanese('MS Gothic'))]).toEqual([{ multiple: 1.21 }, { multiple: 0.83 }]); // the first has no such letters
});

test('lines of a given height, WordArt and presentations of Office stay as they are', () => {
  expect(spacingOf(box('Calibri', { lineSpacing: { exactly: 30 } }))).toEqual({ exactly: 30 });
  expect(spacingOf(box('Calibri', {}, { body: { warp: { preset: 'textPlain' } } }))).toBeUndefined();
  const office = presenting(box('Calibri'), undefined);
  expect(withOfficeLines({ ...office, defaultText: { levels: [] } }, writtenFonts).slides).toBe(office.slides);
});

test('cells, notes and the styles of masters have them too', () => {
  const table: TableFrame = { type: 'table', id: '2', frame, table: { columns: [{ id: 'a', width: 100 }], rows: [{ id: 'b', height: 20, cells: [{ text: box('Calibri').text! }] }] } };
  const given = presenting(table), [id] = given.masterOrder, presentation: Presentation = {
    ...given, masters: { [id!]: { ...given.masters[id!]!, bodyStyle: { levels: [{ paragraph: { lineHeight: 'fonts' }, character: { font: { latin: 'Calibri' }, size: 30 } }] } } }, slides: [{ ...given.slides[0]!, notes: { shapes: [box('Calibri')] } }],
  };
  const { slides, masters } = withOfficeLines(presentation, writtenFonts), inside = { blocks: [{ props: { lineSpacing: { multiple: 0.83 } } }] };
  expect(slides[0]).toMatchObject({ shapes: [{ table: { rows: [{ cells: [{ text: inside }] }] } }], notes: { shapes: [{ text: inside }] } });
  expect(masters[id!]!.bodyStyle!.levels[0]!.paragraph!.lineSpacing).toEqual({ multiple: 0.83 });
});

test('a shape that came from another presentation brings its lines along', () => {
  const office = presenting(box('Calibri', { lineHeight: 'fonts' }), undefined), plain: Presentation = { ...office, defaultText: { levels: [] } };
  expect(withOfficeLines(plain, writtenFonts).slides[0]!.shapes).toMatchObject([{ text: { blocks: [{ props: { lineSpacing: { multiple: 0.83 } } }] } }]);
});
