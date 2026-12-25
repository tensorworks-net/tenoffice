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

const BOX = { x: 50, y: 50, width: 400, height: 300 };

test('the style of a table comes back if a table has it', async () => {
  const cell = (text: string) => ({ text: richText(text) }), red = { type: 'solid', color: { rgb: 'FF0000' } } as const;
  const table: Drawing = { type: 'table', id: '1', frame: BOX, table: { columns: [{ id: 'a', width: 200 }, { id: 'b', width: 200 }], rows: [{ id: 'r', height: 40, cells: [cell('A'), cell('B')] }], style: 'mine', parts: { firstRow: true } } };
  const styles = { mine: { name: 'mine', parts: { firstRow: { fill: red } } }, other: { name: 'other', parts: {} } };
  const back = await again({ ...withSlide({ shapes: [table] }), tableStyles: styles });
  expect(Object.keys(back.tableStyles)).toEqual(['mine']);
  expect(back.tableStyles['mine']!.parts.firstRow).toMatchObject({ fill: red });
});

test('categories of a chart in groups come back', async () => {
  const categories = { values: ['Q1', 'Q2', 'Q1', 'Q2'], levels: [['2024', null, '2025', null]] };
  const chart = { plots: [{ id: 'a', type: 'bar', axes: ['x', 'y'] }], axes: [{ id: 'x', type: 'category', position: 'bottom', crosses: 'y' }, { id: 'y', type: 'value', position: 'left', crosses: 'x' }], series: [{ plot: 'a', index: 0, categories, values: { values: [1, 2, 3, 4] } }] } as const;
  const [back] = (await again(withSlide({ shapes: [{ type: 'chart', id: '1', frame: BOX, chart }] }))).slides[0]!.shapes;
  expect(back).toMatchObject({ type: 'chart', chart: { series: [{ categories, values: { values: [1, 2, 3, 4] } }] } });
});

const file = (automatic: string, shapes: string): Uint8Array => new TextEncoder().encode(`<?xml version="1.0"?><office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"
  xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"
  xmlns:presentation="urn:oasis:names:tc:opendocument:xmlns:presentation:1.0" office:mimetype="application/vnd.oasis.opendocument.presentation" office:version="1.3">
  <office:styles><style:style style:name="standard" style:family="graphic"><style:text-properties fo:font-size="18pt" fo:color="#0000ff"/></style:style></office:styles><office:automatic-styles>${automatic}</office:automatic-styles>
  <office:master-styles><style:master-page style:name="Default"/></office:master-styles>
  <office:body><office:presentation><draw:page draw:name="page1" draw:master-page-name="Default">${shapes}</draw:page></office:presentation></office:body></office:document>`);
const firstText = ({ slides: [slide] }: Presentation) => { const [shape] = slide!.shapes, sheet = [shape?.type === 'shape' && shape.text?.blocks[0], shape?.type === 'shape' && shape.listStyle?.base]; return sheet; };

test('what the automatic style of a shape says of its text counts for nothing, but for the height of its lines', async () => {
  const style = '<style:style style:name="gr1" style:family="graphic" style:parent-style-name="standard"><style:paragraph-properties fo:text-align="center" style:font-independent-line-spacing="true"/><style:text-properties fo:color="#ff0000" fo:font-size="40pt"/></style:style>';
  const [block, base] = firstText(await fodp.read!(file(style, '<draw:frame draw:style-name="gr1" svg:x="1cm" svg:y="1cm" svg:width="8cm" svg:height="4cm"><draw:text-box><text:p>One</text:p></draw:text-box></draw:frame>')));
  expect(block).toMatchObject({ props: {}, content: [{ text: 'One', props: {} }] });
  expect(base).toEqual({ paragraph: { lineHeight: 'size' } });
});

test('text that has its formatting from the list style of its shape has it itself in the file', async () => {
  const shape: Drawing = { type: 'shape', id: '1', frame: BOX, text: richText('One'), listStyle: { base: { character: { size: 40, bold: true }, paragraph: { align: 'center' } }, levels: [] } };
  const [block] = firstText(await again(withSlide({ shapes: [shape] })));
  expect(block).toMatchObject({ props: { align: 'center' }, content: [{ props: { size: 40, bold: true } }] });
});
