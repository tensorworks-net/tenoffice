// A property that is 0 or off is not the same as none: it takes away what a style or a list says. So each comes back as it was.
import { expect, test } from 'vitest';
import type { Paragraph } from '../../core/text/text.ts';
import { frameOf, type Table } from '../model.ts';
import { resolveParagraph, resolveRun } from '../resolve/index.ts';
import { bodyOf, documentOf } from './testing.ts';

const OFF = '="0"/>';
const flags = (names: string): string[] => names.split(' ').map((name) => `<w:${name} w:val${OFF}`);
const inParagraph = (props: string): string => `<w:p><w:pPr>${props}</w:pPr></w:p>`;
const inRun = (props: string): string => `<w:p><w:r><w:rPr>${props}</w:rPr><w:t>x</w:t></w:r></w:p>`;
const lost = (cases: readonly string[], around: (props: string) => string): string =>
  cases.map((props) => [around(props), bodyOf(documentOf(around(props)))] as const).filter(([before, after]) => before !== after).map((both) => both.join(' became ')).join('\n');

test('of paragraphs', () => {
  expect(lost([
    ...flags('keepNext keepLines pageBreakBefore widowControl suppressLineNumbers suppressAutoHyphens kinsoku wordWrap overflowPunct topLinePunct autoSpaceDE autoSpaceDN bidi adjustRightInd '
      + 'snapToGrid contextualSpacing mirrorIndents suppressOverlap outlineLvl'),
    ...['leftChars', 'left', 'rightChars', 'right', 'firstLineChars', 'firstLine'].map((name) => `<w:ind w:${name}${OFF}`),
    '<w:ind w:left="360" w:firstLineChars="0" w:firstLine="0"/>', '<w:spacing w:before="0" w:after="0"/>', '<w:spacing w:line="0" w:lineRule="atLeast"/>', '<w:numPr><w:numId w:val="0"/></w:numPr>',
    '<w:pBdr><w:top w:val="none"/></w:pBdr>', '<w:shd w:val="clear" w:color="auto" w:fill="auto"/>', '<w:tabs><w:tab w:val="clear" w:pos="0"/></w:tabs>',
  ], inParagraph)).toBe('');
});

test('a frame of which all is 0 is none, whatever the style says, and is written as Word writes it', () => {
  const none = '<w:framePr w:w="0" w:hSpace="0" w:wrap="auto" w:vAnchor="margin" w:hAnchor="text" w:xAlign="left" w:yAlign="inline"/>';
  const pages = '<w:framePr w:anchorLock="0" w:w="0" w:h="0" w:vSpace="0" w:hSpace="0" w:xAlign="left" w:y="0" w:hRule="exact" w:vAnchor="margin"/>';
  for (const frame of [none, pages, '<w:framePr w:hSpace="0" w:wrap="auto" w:hAnchor="text" w:xAlign="left" w:yAlign="inline"/>', '<w:framePr w:hSpace="0"/>', '<w:framePr w:vAnchor="page" w:y="0"/>']) {
    const document = documentOf(inParagraph(frame)), { props } = document.body.blocks[0] as Paragraph;
    expect(frameOf(props), frame).toBeUndefined();
    expect(props.frame, frame).toBeDefined();
    expect(bodyOf(document)).toBe(inParagraph(none));
  }
  for (const frame of ['<w:framePr w:w="600"/>', '<w:framePr w:wrap="around"/>', '<w:framePr w:hAnchor="page" w:xAlign="left"/>', '<w:framePr w:vAnchor="text" w:y="0"/>', '<w:framePr w:x="20"/>', '<w:framePr w:yAlign="top"/>', '<w:framePr w:dropCap="drop" w:lines="3"/>']) {
    expect(frameOf((documentOf(inParagraph(frame)).body.blocks[0] as Paragraph).props), frame).toBeDefined();
  }
});

test('a drop cap occupies one to ten lines in Word', () => {
  const frame = (lines: number) => inParagraph(`<w:framePr w:dropCap="margin" w:lines="${lines}"/>`);
  for (const [input, saved] of [[0, 1], [3, 3], [11, 10]] as const)
    expect(bodyOf(documentOf(frame(input)))).toBe(frame(saved));
});

test('a paragraph can allow overlap without replacing its inherited frame', () => {
  const styles = '<w:styles><w:style w:type="paragraph" w:styleId="Boxed"><w:name w:val="Boxed"/><w:pPr><w:framePr w:w="2000"/><w:suppressOverlap/></w:pPr></w:style></w:styles>';
  const body = inParagraph('<w:pStyle w:val="Boxed"/>') + inParagraph('<w:pStyle w:val="Boxed"/><w:suppressOverlap w:val="0"/>');
  const document = documentOf(body, { styles });
  expect(document.body.blocks.map((block) => resolveParagraph(document, (block as Paragraph).props).props))
    .toMatchObject([{ frame: { width: 100 }, suppressOverlap: true }, { frame: { width: 100 }, suppressOverlap: false }]);
  expect(bodyOf(document)).toBe(body);
});

test('a frame without a vertical anchor is placed from the margin, as in the Envelope Address style', () => {
  const at = (where: string) => {
    const document = documentOf(inParagraph(`<w:framePr w:w="2000" ${where}/>`));
    return frameOf((document.body.blocks[0] as Paragraph).props);
  };
  expect(at('w:hAnchor="page" w:xAlign="center" w:yAlign="bottom"')?.y).toEqual({ relativeTo: 'margin', align: 'bottom' });
  expect(at('w:y="361"')?.y).toEqual({ relativeTo: 'margin', offset: 18 });
  expect(at('w:vAnchor="text" w:y="361"')?.y).toEqual({ relativeTo: 'paragraph', offset: 18 });
  expect(at('w:vAnchor="page" w:y="361"')?.y).toEqual({ relativeTo: 'page', offset: 18 });
  expect(at('w:vAnchor="page" w:y="0"')?.y).toBeUndefined();
  expect(at('w:hAnchor="page" w:x="0"')?.x).toEqual({ relativeTo: 'page', align: 'left' });
});

test('Word writes a frame offset of zero as one twip, and adds one even to a negative offset', () => {
  const frame = '<w:framePr w:hAnchor="page" w:vAnchor="margin" w:x="1" w:y="-359"/>';
  const document = documentOf(inParagraph(frame));
  expect(frameOf((document.body.blocks[0] as Paragraph).props)).toEqual({
    x: { relativeTo: 'page', offset: 0 }, y: { relativeTo: 'margin', offset: -18 },
  });
  expect(bodyOf(document)).toBe(inParagraph(frame));
});

test('zero dimensions give a positioned frame the size of its contents', () => {
  const document = documentOf(inParagraph('<w:framePr w:w="0" w:h="0" w:hRule="exact" w:yAlign="top"/>'));
  expect(frameOf((document.body.blocks[0] as Paragraph).props)).toEqual({ y: { relativeTo: 'margin', align: 'top' } });
});

test('of runs', () => {
  expect(lost([
    ...flags('b bCs i iCs outline shadow emboss imprint noProof snapToGrid vanish webHidden spacing w kern position rtl cs specVanish'),
    // Each two are one property here.
    flags('caps smallCaps').join(''), flags('strike dstrike').join(''),
    '<w:u w:val="none"/>', '<w:highlight w:val="none"/>', '<w:color w:val="auto"/>', '<w:bdr w:val="none"/>', '<w:shd w:val="clear" w:color="auto" w:fill="auto"/>', '<w:vertAlign w:val="baseline"/>', '<w:em w:val="none"/>',
  ], inRun)).toBe('');
});

test('a character border can have space around the letters without a visible stroke', () => { // word-run-formatting.docx RF7h
  const document = documentOf(inRun('<w:bdr w:val="none" w:sz="4" w:space="4"/>'));
  const paragraph = document.body.blocks[0] as Paragraph;
  const run = resolveRun(document, paragraph.content[0]!.props, resolveParagraph(document, paragraph.props));
  expect(run.style.border).toMatchObject({ style: 'none', width: 0, space: 4 });
  expect(bodyOf(document)).toBe(inRun('<w:bdr w:val="none" w:space="4"/>'));
});

test('Word uses a one-twip offset for zero in a floating table and ignores an empty position', () => {
  const table = (position: string) => documentOf(`<w:tbl><w:tblPr><w:tblpPr ${position}/><w:tblOverlap w:val="never"/></w:tblPr><w:tr><w:tc><w:p/></w:tc></w:tr></w:tbl>`);
  const floating = (position: string) => (table(position).body.blocks[0] as Table).props.floating;
  expect(floating('')).toBeUndefined();
  expect(floating('w:horzAnchor="text" w:vertAnchor="page" w:tblpX="0" w:tblpY="0"')).toBeUndefined();
  expect(floating('w:tblpX="301"')).toEqual({ x: { relativeTo: 'column', offset: 15 }, y: { relativeTo: 'margin' }, overlap: false });
  expect(floating('w:vertAnchor="text" w:tblpY="1"')).toEqual({ y: { relativeTo: 'paragraph', offset: 0 }, overlap: false });
  const position = 'w:vertAnchor="margin" w:horzAnchor="text" w:tblpX="1" w:tblpY="301"';
  expect(floating(position)).toMatchObject({ x: { offset: 0 }, y: { offset: 15 } });
  expect(bodyOf(table(position))).toContain(`<w:tblpPr ${position}/>`);
});

test('of tables', () => {
  const table = (props: string, row = '', cell = ''): string => `<w:tbl>${props ? `<w:tblPr>${props}</w:tblPr>` : '<w:tblPr/>'}<w:tblGrid><w:gridCol w:w="1000"/></w:tblGrid><w:tr>${row && `<w:trPr>${row}</w:trPr>`}<w:tc>${cell && `<w:tcPr>${cell}</w:tcPr>`}<w:p/></w:tc></w:tr></w:tbl><w:p/>`;
  const borders = (name: string): string => `<w:${name}><w:top w:val="nil"/></w:${name}>`, margins = (name: string): string => `<w:${name}><w:top w:w="0" w:type="dxa"/></w:${name}>`;
  expect(lost([
    '<w:bidiVisual w:val="0"/>', '<w:tblW w:w="0" w:type="auto"/>', '<w:jc w:val="left"/>', '<w:tblCellSpacing w:w="0" w:type="dxa"/>', '<w:tblInd w:w="0" w:type="dxa"/>', borders('tblBorders'), '<w:tblLayout w:type="autofit"/>', margins('tblCellMar'),
    '<w:tblLook w:val="0000" w:firstRow="0" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="0" w:noVBand="0"/>',
  ], table)).toBe('');
  expect(lost(flags('cantSplit tblHeader hidden'), (props) => table('', props))).toBe('');
  expect(lost([borders('tcBorders'), ...flags('noWrap tcFitText hideMark'), margins('tcMar'), '<w:vAlign w:val="top"/>', '<w:shd w:val="clear" w:color="auto" w:fill="auto"/>'], (props) => table('', '', props))).toBe('');
});

test('but what says nothing at all is not there', () => {
  const [first, second] = documentOf('<w:p><w:pPr><w:tabs/><w:ind w:left="-0.4"/></w:pPr></w:p><w:tbl><w:tblGrid><w:gridCol w:w="1000"/></w:tblGrid><w:tr><w:tblPrEx/><w:tc><w:p/></w:tc></w:tr></w:tbl><w:p/>').body.blocks;
  expect(first).toMatchObject({ props: { indentStart: 0 } });
  expect((first as Paragraph).props).not.toHaveProperty('tabs');
  expect((second as Table).rows[0]!.props).toEqual({});
});
