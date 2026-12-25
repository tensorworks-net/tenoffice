import { expect, test } from 'vitest';
import { apply } from '../../core/document/op.ts';
import { textOf } from '../../core/text/edit/index.ts';
import { isParagraph, plainText } from '../../core/text/text.ts';
import type { InlineDrawing, WordDocument } from '../model.ts';
import { bodyOf, documentOf } from './testing.ts';

const p = (inner: string): string => `<w:p><w:r>${inner}</w:r></w:p>`;
const type = '<v:shapetype id="_x0000_t202" coordsize="21600,21600" o:spt="202" path="m,l,21600r21600,l21600,xe"/>';
const box = (style: string, more = '', inner = '<w:p><w:r><w:t>in it</w:t></w:r></w:p>'): string =>
  `<v:shape id="Box" type="#_x0000_t202" style="${style}"${more}><v:textbox><w:txbxContent>${inner}</w:txbxContent></v:textbox><w10:wrap type="square" side="left"/></v:shape>`;
const FLOATING = 'position:absolute;margin-left:10pt;margin-top:20pt;width:100pt;height:50pt;z-index:-251657216;mso-position-horizontal:right;mso-position-horizontal-relative:margin;mso-position-vertical-relative:page';
const drawingOf = ({ body }: WordDocument, block = 0): InlineDrawing => {
  const paragraph = body.blocks[block]!;
  return (isParagraph(paragraph) ? paragraph.content.find(({ embed }) => embed?.type === 'drawing')?.embed : undefined) as InlineDrawing;
};

test('where a shape stands', () => {
  const { anchor, margin, drawing } = drawingOf(documentOf(p(`<w:pict>${type}${box(FLOATING, ' o:allowoverlap="f"')}</w:pict>`)));
  expect(anchor).toEqual({ x: { relativeTo: 'margin', align: 'right' }, y: { relativeTo: 'page', offset: 20 }, wrap: 'square', wrapSide: 'left', behind: true, z: 251659264, overlap: false });
  expect(margin).toEqual({ top: 0, right: 9, bottom: 0, left: 9 });
  expect(drawing).toMatchObject({ type: 'shape', name: 'Box', frame: { width: 100, height: 50 } });
});

test('one without a place is in the line', () => {
  expect(drawingOf(documentOf(p(`<w:pict>${type}${box('width:10pt;height:5pt')}</w:pict>`))).anchor).toBeUndefined();
});

test('shapes stay as they were, with their text as it is now, until they are changed', () => {
  const document = documentOf(p(`<w:pict>${type}${box(FLOATING, ' o:unheard="1"')}</w:pict>`));
  expect(bodyOf(document)).toMatch(/<w:pict><v:shapetype .*o:unheard="1".*in it.*<w10:wrap/);
  const edited = apply(document, { path: ['body', 0, 'drawing', 'text'], delta: [{ insert: 'Now ' }] });
  expect(bodyOf(edited)).toMatch(/<w:pict>.*Now in it.*<w10:wrap/);
  const moved = apply(document, { path: ['body', 0, 'anchor', 'y', 'offset'], set: 30 });
  expect(bodyOf(moved)).toMatch(/<wps:wsp>.*in it/);
  expect(bodyOf(moved)).not.toContain('<w:pict>');
});

test('word art says what it says now, and is something new if it looks different', () => {
  const art = '<v:shape id="PowerPlusWaterMarkObject1" type="#_x0000_t136" style="width:100pt;height:50pt" fillcolor="silver"><v:textpath style="font-family:Calibri;font-size:1pt" string="DRAFT"/></v:shape>';
  const document = documentOf(p(`<w:pict><v:shapetype id="_x0000_t136" o:spt="136"><v:textpath on="t" fitshape="t"/></v:shapetype>${art}</w:pict>`)), text = ['body', 0, 'drawing', 'text'];
  expect(bodyOf(document)).toContain('string="DRAFT"');
  expect(bodyOf(apply(document, { path: text, delta: [{ retain: 5 }, { insert: '\v2', props: textOf(document, text).blocks.filter(isParagraph)[0]!.content[0]!.props }] }))).toMatch(/<v:textpath style="[^"]*" string="DRAFT&#(10|xA);2"/);
  const bold = bodyOf(apply(document, { path: text, delta: [{ retain: 5, props: { bold: true } }] }));
  expect(bold).toContain('DRAFT');
  expect(bold).not.toContain('<v:textpath');
});

test('a box between word art in a group keeps its text, and they keep theirs', () => {
  const art = (says: string) => `<v:shape type="#_x0000_t136" style="width:100;height:50"><v:textpath string="${says}"/></v:shape>`;
  const group = `<v:group style="width:100pt;height:50pt" coordsize="100,50">${art('One')}${box('width:10;height:5')}${art('Two')}</v:group>`;
  const written = bodyOf(documentOf(p(`<w:pict><v:shapetype id="_x0000_t136" o:spt="136"><v:textpath on="t" fitshape="t"/></v:shapetype>${type}${group}</w:pict>`)));
  expect(written).toMatch(/string="One".*in it.*string="Two"/);
});

test('each has the type with it that it is of', () => {
  const document = documentOf(p(`<w:pict>${type}${box(FLOATING)}</w:pict>`) + p(`<w:pict>${box(FLOATING)}</w:pict>`));
  expect(plainText((drawingOf(document, 1).drawing as { text: Parameters<typeof plainText>[0] }).text)).toBe('in it');
  expect(bodyOf(document).match(/<v:shapetype /g)).toHaveLength(2);
});

test('what stands in for something else is not read twice', () => {
  const named = '<w:p><w:bookmarkStart w:id="1" w:name="B"/><w:r><w:t>x</w:t></w:r><w:bookmarkEnd w:id="1"/></w:p>';
  const shape = `<w:drawing><wp:inline><wp:extent cx="127000" cy="127000"/><wp:docPr id="1" name="S"/><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:cNvSpPr/><wps:spPr/><wps:txbx><w:txbxContent>${named}</w:txbxContent></wps:txbx><wps:bodyPr/></wps:wsp></a:graphicData></a:graphic></wp:inline></w:drawing>`;
  const document = documentOf(p(`<mc:AlternateContent><mc:Choice Requires="wps">${shape}</mc:Choice><mc:Fallback><w:pict>${type}${box(FLOATING, '', named)}</w:pict></mc:Fallback></mc:AlternateContent>`));
  expect(drawingOf(document).vml).toBeUndefined();
  expect(bodyOf(document).match(/w:name="B"/g)).toHaveLength(1);
});

test('objects go on being VML when they are changed', () => {
  const object = '<w:object w:dxaOrig="200" w:dyaOrig="100"><v:shape id="O" style="width:10pt;height:5pt" o:ole=""><v:imagedata r:id="image1"/></v:shape><o:OLEObject Type="Embed" ProgID="Equation.3" ShapeID="O" DrawAspect="Content" ObjectID="_1" r:id="oleObject"/></w:object>';
  const document = documentOf(p(object), { image1: new Uint8Array([1]), oleObject: '<x/>' });
  expect(drawingOf(document).drawing).toMatchObject({ type: 'object', program: 'Equation.3', frame: { width: 10, height: 5 } });
  expect(bodyOf(document)).toContain('ObjectID="_1"');
  const larger = bodyOf(apply(document, { path: ['body', 0, 'drawing', 'frame', 'width'], set: 20 }));
  expect(larger).toMatch(/^<w:p><w:r><w:object w:dxaOrig="400" w:dyaOrig="100">.*width:20pt.*ProgID="Equation.3"/);
});

test('lines across the column', () => {
  const document = documentOf(p('<w:pict><v:rect style="width:0;height:1.5pt" o:hralign="center" o:hrstd="t" o:hr="t" fillcolor="#aca899" stroked="f"/></w:pict>'));
  expect(drawingOf(document)).toMatchObject({ rule: { align: 'center' }, drawing: { frame: { height: 1.5 } } });
  expect(bodyOf(apply(document, { path: ['body', 0, 'rule', 'percent'], set: 0.5 }))).toMatch(/^<w:p><w:r><w:pict><v:rect .*o:hrpct="500"/);
});

test('what stands on a locked canvas stays as it was until it is changed, for its text goes by the rules of slides', () => {
  const shape = '<a:sp><a:nvSpPr><a:cNvPr id="4" name="S"/><a:cNvSpPr/></a:nvSpPr><a:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="127000" cy="127000"/></a:xfrm></a:spPr>'
    + '<a:txSp><a:txBody><a:bodyPr/><a:lstStyle><a:lvl1pPr><a:defRPr sz="2400"/></a:lvl1pPr></a:lstStyle><a:p><a:r><a:rPr/><a:t>slide</a:t></a:r></a:p></a:txBody></a:txSp></a:sp>';
  const canvas = `<lc:lockedCanvas xmlns:lc="http://schemas.openxmlformats.org/drawingml/2006/lockedCanvas"><a:nvGrpSpPr><a:cNvPr id="0" name=""/><a:cNvGrpSpPr/></a:nvGrpSpPr><a:grpSpPr/>${shape}</lc:lockedCanvas>`;
  const document = documentOf(p(`<w:drawing><wp:inline><wp:extent cx="127000" cy="127000"/><wp:docPr id="1" name="G"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/lockedCanvas">${canvas}</a:graphicData></a:graphic></wp:inline></w:drawing>`));
  expect(drawingOf(document).drawing).toMatchObject({ type: 'group', name: 'G', children: [{ type: 'shape', name: 'S' }] });
  expect(bodyOf(document)).toMatch(/<lc:lockedCanvas>.*<a:defRPr sz="2400"\/>.*slide/);
  expect(bodyOf(apply(document, { path: ['body', 0, 'drawing', 'children', 0, 'frame', 'x'], set: 5 }))).toMatch(/<wpg:wgp>.*slide/);
});
