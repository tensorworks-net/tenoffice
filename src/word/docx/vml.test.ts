import { expect, test } from 'vitest';
import { apply } from '../../core/document/op.ts';
import { textOf } from '../../core/text/edit/index.ts';
import { isParagraph, plainText } from '../../core/text/text.ts';
import type { InlineDrawing, WordDocument } from '../model.ts';
import { bodyOf, documentOf, fileOf, readPackage, written } from './testing.ts';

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

const linked = (id: string, next: string, text = '', more = ''): string => {
  const content = text && `<w:txbxContent>${p(`<w:t>${text}</w:t>`)}</w:txbxContent>`;
  return p(`<w:pict>${type}<v:shape id="${id}" type="#_x0000_t202" style="${FLOATING}"${more}>`
    + `<v:textbox style="mso-next-textbox:#${next}">${content}</v:textbox></v:shape></w:pict>`);
};
const flows = (doc: WordDocument) => doc.body.blocks.map((_, i) => {
  const { drawing } = drawingOf(doc, i);
  return drawing.type === 'shape' ? drawing.textFlow : undefined;
});

test('VML text flows in link order, even when the boxes occur in reverse across paragraphs', () => { // tdf87348
  const boxes = linked('tail', 'tail') + linked('Middle', 'tail', '', ' o:spid="_x0000_s1027"') + linked('head', 'Middle', 'First');
  const doc = documentOf(boxes + linked('other', 'other', 'Separate'));
  const expected = [{ id: 'head', part: 2 }, { id: 'head', part: 1 }, { id: 'head', part: 0 }, undefined];
  expect(flows(doc)).toEqual(expected);
  expect(flows(readPackage(written(doc)))).toEqual(expected);
  expect(bodyOf(doc).match(/<w:pict>/g)).toHaveLength(4);
  const moved = apply(doc, { path: ['body', 2, 'anchor', 'y', 'offset'], set: 30 });
  expect(bodyOf(moved).match(/<w:pict>/g)).toHaveLength(1);
  expect(bodyOf(moved)).toContain('First');
  expect(flows(readPackage(written(moved)))).toEqual([{ id: '1', part: 2 }, { id: '1', part: 1 }, { id: '1', part: 0 }, undefined]);
});

test('a text box links by id only and cannot swallow another story', () => {
  const boxes = linked('a', '_x0000_s1027', 'One') + linked('b', 'b', '', ' o:spid="_x0000_s1027"') + linked('c', 'd', 'Two') + linked('d', 'd', 'Three');
  const doc = documentOf(boxes);
  expect(flows(doc)).toEqual([undefined, undefined, undefined, undefined]);
  expect(bodyOf(doc)).toMatch(/One.*Two.*Three/);
});

test('a duplicate shape in an unused alternate does not break the link', () => {
  const choice = '<mc:Choice Requires="wps">' + linked('a', 'b', 'First') + '</mc:Choice>';
  const fallback = '<mc:Fallback>' + linked('a', 'a', 'Other') + '</mc:Fallback>';
  const doc = documentOf('<mc:AlternateContent>' + choice + fallback + '</mc:AlternateContent>' + linked('b', 'b'));
  expect(flows(doc)).toEqual([{ id: 'a', part: 0 }, { id: 'a', part: 1 }]);
});

test('dangling, circular and ambiguous VML links stay unlinked', () => {
  const doc = documentOf(linked('a', 'b') + linked('b', 'a') + linked('c', 'unknown') + linked('d', 'f') + linked('e', 'f') + linked('f', 'f'));
  expect(flows(doc).every((flow) => !flow)).toBe(true);
});

test('the wrap element does not change the origin of an absolute shape', () => { // n764005.docx
  const read = (extra: string) => drawingOf(documentOf(p(`<w:pict><v:rect style="position:absolute;margin-left:12pt;margin-top:8pt;width:61pt;height:44pt${extra}">
    <w10:wrap xmlns:w10="urn:schemas-microsoft-com:office:word" type="square" anchorx="page" anchory="page"/>
    </v:rect></w:pict>`))).anchor;
  expect(read('')).toMatchObject({ x: { relativeTo: 'column', offset: 12 }, y: { relativeTo: 'paragraph', offset: 8 }, wrap: 'square' });
  expect(read(';mso-position-horizontal-relative:margin;mso-position-vertical-relative:page'))
    .toMatchObject({ x: { relativeTo: 'margin', offset: 12 }, y: { relativeTo: 'page', offset: 8 } });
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

test('a shape may have a text path and a separate text box with bookmarks', () => { // drawinglayer-pic-pos.docx
  const dual = '<v:rect style="width:80;height:25"><v:path textpathok="t"/><v:textpath on="t" fitshape="t" string="Path"/>'
    + '<v:textbox><w:txbxContent><w:p><w:bookmarkStart w:id="2" w:name="Here"/><w:r><w:t>Caption</w:t></w:r>'
    + '<w:bookmarkEnd w:id="2"/></w:p></w:txbxContent></v:textbox></v:rect>';
  const group = `<v:group style="width:100pt;height:50pt" coordsize="100,50">${dual}${box('width:10;height:5')}</v:group>`;
  const document = documentOf(p(`<w:pict>${type}${group}</w:pict>`));
  const saved = bodyOf(document);
  expect(saved).toMatch(/<v:textpath [^>]*string="Path".*w:name="Here".*<w:t>Caption<.*<w:t>in it</);
  const { drawing } = drawingOf(readPackage(written(document)));
  expect(drawing.type === 'group' && drawing.children.map((s) => s.type === 'shape' && plainText(s.text!))).toEqual(['Caption', 'in it']);
});

test('an unrelated OLE record cannot replace a group and its text', () => { // fdo61343.docx
  const group = `<v:group id="group" style="width:100pt;height:50pt" coordsize="100,50">${box('width:10;height:5')}</v:group>`;
  const object = '<o:OLEObject Type="Embed" ProgID="Word.Picture.8" ShapeID="other" ObjectID="_1" r:id="oleObject"/>';
  const document = documentOf(p(`<w:pict>${type}${group}${object}</w:pict>`), { oleObject: '<x/>' });
  expect(drawingOf(document).drawing.type).toBe('group');
  expect(bodyOf(document)).toMatch(/<v:group .*<w:t>in it<.*<o:OLEObject .*ShapeID="other"/);
  expect(drawingOf(readPackage(written(document))).drawing.type).toBe('group');
});

test('a text path in a box stays a pict, with no second text box', () => { // fdo78663
  const art = '<w:pict><v:shapetype id="type" o:spt="172"><v:textpath on="t"/></v:shapetype>'
    + '<v:shape type="#type" style="width:60pt;height:30pt"><v:textpath string="Slanted"/></v:shape></w:pict>';
  const document = documentOf(p(`<w:pict>${type}${box(FLOATING, '', p(art))}</w:pict>`));
  const body = bodyOf(document);
  expect(body).toMatch(/<w:txbxContent>.*<w:pict>.*<v:textpath string="Slanted"\/>.*<\/w:pict>.*<\/w:txbxContent>/);
  expect(body.match(/<w:txbxContent>/g)).toHaveLength(1);
  expect(body.match(/Slanted/g)).toHaveLength(1);
  // If the text path is now a DrawingML shape, its text still has to go beside it.
  const changed = apply(document, { path: ['body', 0, 'drawing', 'text', 0, 'drawing', 'frame', 'width'], set: 40 });
  expect(bodyOf(changed)).toMatch(/<w:txbxContent>.*<w:drawing>.*<\/w:drawing>.*<w:t>Slanted<\/w:t>.*<\/w:txbxContent>/);
});

test('a later header can use a watermark type from an earlier one, also named without #', () => {
  const headers = '<w:sectPr><w:headerReference w:type="first" r:id="header"/><w:headerReference w:type="default" r:id="next"/><w:titlePg/></w:sectPr>';
  const shape = '<v:shape type="mark" style="width:100pt;height:50pt"><v:textpath string="SAMPLE"/></v:shape>';
  const header = (type: string) => `<w:hdr>${p(`<w:pict>${type}${shape}</w:pict>`)}</w:hdr>`;
  const file = fileOf(headers, { header: header('<v:shapetype id="mark" o:spt="136"><v:textpath on="t"/></v:shapetype>') });
  file.set('/word/second.xml', 'application/header+xml', header(''));
  file.relate('/word/document.xml', 'header', '/word/second.xml', { id: 'next' });
  const read = readPackage(file);
  for (const doc of [read, readPackage(written(read))]) {
    const watermarks = Object.values(doc.headers).map((body) => drawingOf({ ...doc, body }).drawing);
    expect(watermarks).toHaveLength(2);
    for (const drawing of watermarks) expect(drawing).toMatchObject({ body: { fromWordArt: true }, text: { blocks: [{ content: [{ text: 'SAMPLE' }] }] } });
  }
  // A declaration pointing into the first header's relationships cannot be copied into the second one.
  file.set('/word/header.xml', 'application/header+xml', header('<v:shapetype id="mark" o:spt="136"><v:fill r:id="image"/><v:textpath on="t"/></v:shapetype>'));
  const local = readPackage(file), second = local.headers[local.section.headers!.default!]!;
  expect(drawingOf({ ...local, body: second }).vml!.xml).not.toContain('v:shapetype');
});

test('simple watermarks from older files keep their opacity and the room around the text', () => {
  const original = documentOf(p(`<w:pict><v:shape id="PowerPlusWaterMarkObject17" o:spt="136" style="${FLOATING};rotation:315" fillcolor="silver" stroked="f" alt="Example">
    <v:fill opacity="0.5"/><v:textpath on="t" fitshape="t" style="font-family:Book;font-size:1pt" string="DRAFT"/></v:shape></w:pict>`));
  const document = apply(original, { path: ['body', 0, 'vml'], set: null }); // no source VML as in .rtf or .doc
  const body = bodyOf(document);
  expect(body).toMatch(/<v:shape id="PowerPlusWaterMarkObject17"[^>]* o:spid="_x0000_s\d+"/);
  expect(body).toContain('<v:fill opacity="0.5"/>');
  const again = drawingOf(readPackage(written(document)));
  expect(again.drawing).toMatchObject({ description: 'Example', frame: { rotation: 315 }, body: { fullLines: true }, text: { blocks: [{ content: [{
    text: 'DRAFT', props: { size: 1, font: { latin: 'Book' }, color: { changes: [['alpha', 0.5]] } },
  }] }] } });
  // A text path cannot distinguish two runs, so a partial edit needs a text box.
  const bold = apply(document, { path: ['body', 0, 'drawing', 'text'], delta: [{ retain: 2, props: { bold: true } }] });
  expect(bodyOf(bold)).toContain('<wps:txbx>');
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

test('a damaged VML declaration in a Word object still gives an editable preview (ofz9934-1)', () => {
  const document = documentOf(p('<w:object><v:rect xmlns:v="urn:schemas-microsoft-com:vmd" id="O" style="width:10pt;height:5pt" o:ole=""><v:imagedata r:id="image1"/></v:rect>'
    + '<o:OLEObject Type="Embed" ProgID="StaticMetafile" ShapeID="O" r:id="oleObject"/></w:object>'), { image1: new Uint8Array([1]), oleObject: '<x/>' });
  expect(drawingOf(document).drawing).toMatchObject({ type: 'object', program: 'StaticMetafile', frame: { width: 10, height: 5 } });
  expect(bodyOf(document)).toContain('<v:rect');
  expect(bodyOf(document)).not.toContain(':vmd');
});

test('a grouped OLE object keeps its preview and payload as a Word object at the original position', () => {
  const object = '<w:object><v:shape id="O" style="width:10pt;height:5pt" o:ole=""><v:imagedata r:id="image1"/></v:shape>'
    + '<o:OLEObject Type="Embed" ProgID="Equation.3" ShapeID="O" r:id="oleObject"/></w:object>';
  const original = documentOf(p(object), { image1: new Uint8Array([1]), oleObject: '<x/>' });
  const frame = { x: 0, y: 0, width: 100, height: 50 }, child = { ...drawingOf(original).drawing, frame: { x: 22, y: 7, width: 10, height: 5 } };
  const group = { type: 'group', id: '7', frame, inner: frame, children: [child] };
  const document = apply(original, { path: ['body', 0, 'drawing'], set: group }), body = bodyOf(document);
  expect(body).not.toContain('p:oleObj');
  expect(body).toContain('<w:object w:dxaOrig="200" w:dyaOrig="100">');
  expect(body).toContain('ProgID="Equation.3"');
  const again = readPackage(written(document)), saved = drawingOf(again).drawing;
  expect(saved).toMatchObject({ type: 'group', children: [{ type: 'shape', frame: child.frame, text: { blocks: [{ content: [{ embed: { drawing: {
    type: 'object', program: 'Equation.3', image: { media: 'image1.png' }, data: 'oleObject.xml',
  } } }] }] } }] });
  expect(bodyOf(again).match(/<w:object /g)).toHaveLength(1);
});

test('lines across the column', () => {
  const document = documentOf(p('<w:pict><v:rect style="width:0;height:1.5pt" o:hralign="center" o:hrstd="t" o:hr="t" fillcolor="#aca899" stroked="f"/></w:pict>'));
  expect(drawingOf(document)).toMatchObject({ rule: { align: 'center' }, drawing: { frame: { height: 1.5 } } });
  expect(bodyOf(apply(document, { path: ['body', 0, 'rule', 'percent'], set: 0.5 }))).toMatch(/^<w:p><w:r><w:pict><v:rect .*o:hrpct="500"/);
});

function lockedCanvas(): string {
  const shape = '<a:sp><a:nvSpPr><a:cNvPr id="4" name="S"/><a:cNvSpPr/></a:nvSpPr><a:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="127000" cy="127000"/></a:xfrm></a:spPr>'
    + '<a:txSp><a:txBody><a:bodyPr/><a:lstStyle><a:lvl1pPr><a:defRPr sz="2400"/></a:lvl1pPr></a:lstStyle><a:p><a:r><a:rPr kumimoji="0" b="1"/><a:t>slide</a:t></a:r></a:p></a:txBody><a:useSpRect/></a:txSp></a:sp>';
  const canvas = `<lc:lockedCanvas xmlns:lc="http://schemas.openxmlformats.org/drawingml/2006/lockedCanvas"><a:nvGrpSpPr><a:cNvPr id="0" name=""/><a:cNvGrpSpPr/></a:nvGrpSpPr><a:grpSpPr/>${shape}</lc:lockedCanvas>`;
  return p(`<w:drawing><wp:inline><wp:extent cx="127000" cy="127000"/><wp:docPr id="1" name="G"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/lockedCanvas">${canvas}</a:graphicData></a:graphic></wp:inline></w:drawing>`);
}

test('what stands on a locked canvas stays as it was until it is changed, for its text goes by the rules of slides', () => {
  const document = documentOf(lockedCanvas());
  expect(drawingOf(document).drawing).toMatchObject({ type: 'group', name: 'G', children: [{ type: 'shape', name: 'S' }] });
  expect(bodyOf(document)).toMatch(/<lc:lockedCanvas>.*<a:defRPr sz="2400"\/>.*slide/);
  const changed = bodyOf(apply(document, { path: ['body', 0, 'drawing', 'children', 0, 'frame', 'x'], set: 5 }));
  expect(changed).toMatch(/<wpg:wgp>.*<w:b\/>.*slide/);
  expect(changed).not.toContain('<a:rPr');
});

test('a locked canvas keeps its DrawingML text inside a Word text box', () => { // fdo76249
  const document = documentOf(p(`<w:pict>${type}${box(FLOATING, '', lockedCanvas())}</w:pict>`));
  const body = bodyOf(document);
  expect(body).toMatch(/<w:txbxContent>.*<lc:lockedCanvas>.*<a:rPr kumimoji="0" b="1"\/><a:t>slide<\/a:t>.*<\/lc:lockedCanvas>.*<\/w:txbxContent>/);
  expect(body.match(/<w:txbxContent>/g)).toHaveLength(1);
  const changed = bodyOf(apply(document, { path: ['body', 0, 'drawing', 'text', 0, 'drawing', 'children', 0, 'frame', 'x'], set: 5 }));
  expect(changed.match(/<w:txbxContent>/g)).toHaveLength(1);
  expect(changed).toMatch(/<w:b\/>.*<w:t>slide<\/w:t>/);
  expect(changed).not.toContain('<a:rPr');
});
