// OpenDocument text, read and written: what a document says is still so after both.
import { expect, test } from 'vitest';
import type { Drawing, Shape } from '../../core/drawing/model.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import { readZip, writeZip } from '../../core/package/zip.ts';
import { COLUMN_BREAK, isParagraph, paragraph, plainText, richText, type Block, type Embed, type Inline, type Paragraph, type RichText } from '../../core/text/text.ts';
import { createDocument } from '../create.ts';
import { updateFields } from '../fields/update.ts';
import type { InlineDrawing, SectionProps, Table, TableCell, WordDocument } from '../model.ts';
import { resolveParagraph } from '../resolve/index.ts';
import { fodt, odt } from './index.ts';

const again = async (document: WordDocument): Promise<WordDocument> => odt.read!(await odt.write!(document));
const paragraphs = ({ body }: WordDocument): Paragraph[] => body.blocks.filter((block): block is Paragraph => block.type === 'paragraph');
const text = (content: string, props: CharacterProps = {}): Inline => ({ text: content, props });
const embed = (one: object, props: CharacterProps = {}): Inline => ({ embed: one, props }) as Inline;
const embedsIn = (block: Block | undefined): Embed[] => (block && 'content' in block ? (block as Paragraph).content.flatMap(({ embed: one }) => one ?? []) : []);
const withBody = (blocks: readonly Block[], rest: Partial<WordDocument> = {}): WordDocument => ({ ...createDocument(blocks), ...rest });
const cell = (content: string, props: TableCell['props'] = {}): TableCell => ({ props, content: richText(content) });

const NAMESPACES = ['office', 'table', 'text', 'style', 'draw', 'meta', 'config'].map((name) => `xmlns:${name}="urn:oasis:names:tc:opendocument:xmlns:${name === 'draw' ? 'drawing' : name}:1.0"`).join(' ')
  + ' xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:dc="http://purl.org/dc/elements/1.1/"';
const flat = (body: string, { automatic = '', styles = '', before = '', masters = '' } = {}): WordDocument | Promise<WordDocument> => fodt.read!(new TextEncoder().encode(`<?xml version="1.0"?><office:document ${NAMESPACES} office:version="1.3" office:mimetype="application/vnd.oasis.opendocument.text">${before}
  <office:styles>${styles}</office:styles><office:automatic-styles>${automatic}</office:automatic-styles><office:master-styles>${masters}</office:master-styles><office:body><office:text>${body}</office:text></office:body></office:document>`));

test('an index with just a title keeps its field without inventing a blank line (OpenOffice TESTXMLID.odt)', async () => {
  const index = (body: string): string => '<text:table-of-content text:name="Contents"><text:table-of-content-source/><text:index-body>'
    + '<text:index-title><text:p>Title</text:p></text:index-title>' + body + '</text:index-body></text:table-of-content>';
  for (const body of ['', '<text:p/>', '<text:p>Entry</text:p>']) {
    const document = await flat(index(body) + '<text:p>Next</text:p>');
    for (const current of [document, await again(document)]) {
      const [, field, next] = paragraphs(current);
      expect(embedsIn(field).map(({ type }) => type)).toEqual(['fieldStart', 'fieldEnd']);
      expect(field!.mark?.hidden === true).toBe(!body);
      expect(next!.content[0]!.text).toBe('Next');
    }
  }
});

test('formatting of letters and paragraphs', async () => {
  const letters: CharacterProps = { bold: true, italic: true, size: 14, color: { rgb: 'FF0000' }, underline: 'double', caps: 'small', spacing: 1, language: 'de-DE' };
  const lines: ParagraphProps = { align: 'justify', indentStart: 36, indentFirst: -18, spaceBefore: 6, spaceAfter: 12, lineSpacing: { multiple: 1.5 }, keepWithNext: true, keepLines: true };
  const [one] = paragraphs(await again(withBody([paragraph([text('plain '), text('loud', letters)], lines)])));
  expect(one!.props).toMatchObject(lines);
  expect(one!.content).toMatchObject([{ text: 'plain ' }, { text: 'loud', props: letters }]);
});

test('Writer inherits widow and orphan counts separately, even when one is zero in the OpenOffice trifold brochure', async () => {
  const styles = '<style:style style:name="Base" style:family="paragraph"><style:paragraph-properties fo:widows="2" fo:orphans="0"/></style:style>';
  const automatic = ['fo:orphans="3"', 'fo:widows="0"', 'fo:widows="2" fo:orphans="2"'].map((props, i) =>
    `<style:style style:name="P${i}" style:family="paragraph" style:parent-style-name="Base"><style:paragraph-properties ${props}/></style:style>`).join('');
  const document = await flat(['Base', 'P0', 'P1', 'P2'].map((name) => `<text:p text:style-name="${name}">test</text:p>`).join(''), { styles, automatic });
  for (const current of [document, await again(document), await fodt.read!(await fodt.write!(document))]) {
    const [base, more, none, both] = paragraphs(current).map(({ props }) => resolveParagraph(current, props).props);
    expect(base).toMatchObject({ widowControl: true, widows: 2, orphans: 0 });
    expect(more).toMatchObject({ widowControl: true, widows: 2, orphans: 3 });
    expect(none).toMatchObject({ widowControl: false, widows: 0, orphans: 0 });
    expect(both?.widowControl).toBe(true);
    expect(both?.orphans).toBeUndefined();
  }
});

test('Writer frames carry a single text in link order across pages, including backwards links in the OpenOffice trifold brochure', async () => {
  const frame = (n: number, next?: number): string => `<draw:frame draw:name="Frame${n}" text:anchor-type="page" text:anchor-page-number="${n < 4 ? 1 : 2}" svg:width="90pt" svg:height="40pt"><draw:text-box${next ? ` draw:chain-next-name="Frame${next}"` : ''}><text:p>${n === 1 ? 'First' : ''}</text:p></draw:text-box></draw:frame>`;
  const document = await flat([4, 3, undefined, 5, 6, 2].map((next, i) => frame(i + 1, next)).join('') + '<text:p/><text:p text:style-name="second"/>',
    { automatic: '<style:style style:name="second" style:family="paragraph"><style:paragraph-properties fo:break-before="page"/></style:style>' });
  for (const current of [document, await again(document), await fodt.read!(await fodt.write!(document))]) {
    const boxes = paragraphs(current).flatMap(embedsIn).map((own) => (own as InlineDrawing).drawing as Shape);
    expect(boxes.map(({ textFlow }) => textFlow?.part)).toEqual([0, 4, 5, 1, 2, 3]);
    expect(new Set(boxes.map(({ textFlow }) => textFlow?.id)).size).toBe(1);
    expect(boxes.map(({ text: content }) => content && plainText(content))).toEqual(['First', undefined, undefined, undefined, undefined, undefined]);
  }
});

test('columns of the frame and of a section inside it remain separate (tdf#156725)', async () => {
  const style = (name: string, family: string, gap: number) => `<style:style style:name="${name}" style:family="${family}"><style:${family}-properties><style:columns fo:column-count="2" fo:column-gap="${gap}pt"/></style:${family}-properties></style:style>`;
  const automatic = style('A', 'graphic', 8) + style('B', 'section', 4);
  const content = '<text:section text:style-name="B" text:name="Inside"><text:p>a</text:p><text:p>b</text:p><text:p>c</text:p><text:p>d</text:p></text:section>';
  const document = await flat(`<text:p><draw:frame draw:name="One" draw:style-name="A" svg:width="200pt"><draw:text-box fo:min-height="15pt">${content}</draw:text-box></draw:frame></text:p>`, { automatic });
  for (const current of [document, await again(document), await fodt.read!(await fodt.write!(document))]) {
    const box = (embedsIn(paragraphs(current)[0])[0] as InlineDrawing).drawing as Shape;
    expect(box.body).toMatchObject({ columns: 2, columnGap: 8 });
    expect(box.text!.blocks[0]).toMatchObject({ type: 'controlStart', alias: 'Inside', columns: { count: 2, gap: 4 } });
    expect(box.text!.blocks.filter(isParagraph)).toHaveLength(4);
  }
});

test('a missing text frame style uses Writer’s Frame, while an automatic graphic without a parent keeps its coordinates (tdf#118058)', async () => {
  const frame = (style: string): string => `<draw:frame draw:name="${style}" draw:style-name="${style}" text:anchor-type="paragraph" svg:x="7pt" svg:y="9pt" svg:width="90pt" svg:height="35pt"><draw:text-box><text:p>text</text:p></draw:text-box></draw:frame>`;
  const automatic = '<style:style style:family="graphic" style:name="parent" style:parent-style-name="Frame"/><style:style style:family="graphic" style:name="empty"/>';
  const document = await flat('<text:p>' + frame('missing') + frame('parent') + frame('empty') + '</text:p>', { automatic });
  for (const current of [document, await again(document)]) {
    const [one, two, free] = embedsIn(paragraphs(current)[0]) as InlineDrawing[];
    for (const box of [one, two]) {
      expect(box).toMatchObject({ anchor: { x: { align: 'center' }, y: { align: 'top' } }, margin: { left: 5.7, right: 5.7 },
        drawing: { body: { insetTop: 4.25, insetRight: 4.25 }, line: { fill: { type: 'solid' } } } });
    }
    expect(free).toMatchObject({ anchor: { x: { offset: 7 }, y: { offset: 9 } } });
  }
});

test('dangling links, cycles, duplicate targets and occupied frames never hide a text', async () => {
  const frame = (name: string, next = '', content = ''): string => `<draw:frame draw:name="${name}" svg:width="50pt" svg:height="20pt"><draw:text-box draw:chain-next-name="${next}"><text:p>${content}</text:p></draw:text-box></draw:frame>`;
  const document = await flat('<text:p>' + frame('one', 'two', 'one') + frame('two', 'missing', 'two') + frame('a', 'b') + frame('b', 'a')
    + frame('three', 'dup', 'three') + frame('dup') + frame('dup') + '</text:p>');
  for (const current of [document, await again(document)]) {
    const boxes = paragraphs(current).flatMap(embedsIn).map((own) => (own as InlineDrawing).drawing as Shape);
    expect(boxes.every((box) => !box.textFlow)).toBe(true);
    expect(boxes.map(({ text: content }) => content && plainText(content)).filter(Boolean)).toEqual(['one', 'two', 'three']);
  }
});

test('a drawing-only document makes the pages named by its anchors, even with one empty paragraph (tdf#161990)', async () => {
  const frame = (name: string, page: number): string => `<draw:frame draw:name="${name}" text:anchor-type="page" text:anchor-page-number="${page}" svg:width="80pt" svg:height="24pt"><draw:text-box><text:p>${name}</text:p></draw:text-box></draw:frame>`;
  const document = await flat(frame('last', 6) + frame('first', 1) + frame('other', 6) + '<text:p/>');
  for (const current of [document, await again(document)]) {
    const blocks = paragraphs(current);
    expect(blocks.map((block) => embedsIn(block).map((box) => (box as InlineDrawing).drawing.name))).toEqual([['first'], [], [], [], [], ['last', 'other']]);
    expect(blocks.slice(1).every(({ props }) => props.pageBreakBefore)).toBe(true);
  }
  const huge = await flat(frame('outside', 2_147_483_647) + '<text:p/>');
  expect(paragraphs(huge)).toHaveLength(1);
  expect(embedsIn(paragraphs(huge)[0])).toHaveLength(1);
});

test('spaces, tabs and line breaks', async () => {
  const letters = '  two   three\tafter a tab\vnext line ', [one] = paragraphs(await again(withBody([paragraph(letters)])));
  expect(one!.content.map((inline) => inline.text).join('')).toBe(letters);
});

test('a space at the end of a paragraph is an element, or Word leaves it out', async () => {
  const write = async (...content: Inline[]): Promise<string> => /<text:p[^>]*>(.*?)<\/text:p>/.exec(new TextDecoder().decode(await fodt.write!(withBody([paragraph(content)])) as Uint8Array))![1]!.replace(/ text:style-name="[^"]*"/, '');
  expect(await write(text('a b '))).toBe('a b<text:s/>');
  expect(await write(text('a '), text('b ', { bold: true }))).toBe('a <text:span>b<text:s/></text:span>');
  expect(await write(embed({ type: 'bookmarkStart', id: '1', name: 'x' }), text('a '), embed({ type: 'bookmarkEnd', id: '1' }))).toBe('<text:bookmark-start text:name="x"/>a<text:s/><text:bookmark-end text:name="x"/>');
});

test('text from a file has one space for each stretch of white space', async () => {
  const [one] = paragraphs(await flat('<text:p>  a\n   b<text:s text:c="2"/>c<text:tab/>d<text:line-break/>e </text:p>'));
  expect(one!.content.map((inline) => inline.text).join('')).toBe('a b  c\td\ve ');
});

test('a span with a font for one script keeps the others of its paragraph', async () => { // tdf113284.odt
  const letters = (name: string, family: string, look: string, above = ''): string => `<style:style style:name="${name}" style:family="${family}"${above}><style:text-properties ${look}/></style:style>`;
  const [one] = paragraphs(await flat('<text:p text:style-name="P">a<text:span text:style-name="T">b</text:span><text:span text:style-name="Named">c</text:span></text:p>', {
    automatic: letters('P', 'paragraph', 'style:font-name="Arial" style:font-name-complex="Miriam"') + letters('T', 'text', 'style:font-name-complex="David"'),
    styles: letters('Named', 'text', 'style:font-name-complex="David"') }));
  expect(one!.content.map(({ props: { font } }) => font)).toEqual([{ latin: 'Arial', other: 'Arial', complex: 'Miriam' }, { latin: 'Arial', other: 'Arial', complex: 'David' }, { latin: 'Arial', other: 'Arial' }]);
});

test('styles keep their names, their formatting and what they are based on', async () => {
  const document = createDocument([paragraph('Title', { style: 'Mine' })]);
  const styles = { ...document.styles, Base: { type: 'paragraph', name: 'The base', paragraph: { spaceAfter: 9 } }, Mine: { type: 'paragraph', name: 'My own', basedOn: 'Base', character: { size: 21 } } } as WordDocument['styles'];
  const back = await again({ ...document, styles }), [one] = paragraphs(back), own = back.styles[one!.props.style!]!;
  expect(own).toMatchObject({ name: 'My own', character: { size: 21 } });
  expect(back.styles[own.basedOn!]).toMatchObject({ name: 'The base', paragraph: { spaceAfter: 9 } });
});

test('lists of several levels go on after other text', async () => {
  const definition = { levels: [{ format: 'decimal', text: '%1.', paragraph: { indentStart: 36, indentFirst: -18 } }, { format: 'lowerLetter', text: '%1.%2)', paragraph: { indentStart: 72, indentFirst: -18 } }] };
  const item = (words: string, level: number): Paragraph => paragraph(words, { list: { id: 'n', level } });
  const document = { ...createDocument([item('one', 0), item('inner', 1), paragraph('between'), item('two', 0)]), listDefinitions: { d: definition }, lists: { n: { definition: 'd' } } } as unknown as WordDocument;
  const back = await again(document), all = paragraphs(back), lists = all.map(({ props }) => props.list);
  expect(lists.map((list) => list?.level)).toEqual([0, 1, undefined, 0]);
  expect(new Set([lists[0]!.id, lists[1]!.id, lists[3]!.id]).size).toBe(1);
  expect(back.listDefinitions[back.lists[lists[0]!.id!]!.definition]!.levels).toMatchObject([{ format: 'decimal', text: '%1.' }, { format: 'lowerLetter', text: '%1.%2)' }]);
});

test('tables with merged cells, a repeated row and borders', async () => {
  const line = { style: 'single', width: 1, color: { rgb: '00FF00' } } as const;
  const table: Table = { type: 'table', block: true, props: { width: 300, borders: { top: line, bottom: line }, spaceBefore: 5, spaceAfter: 7 }, columns: [100, 100, 100], rows: [
    { props: { header: true }, cells: [cell('wide', { span: 2 }), cell('c', { merge: 'start' })] },
    { props: { height: { points: 40, rule: 'atLeast' } }, cells: [cell('a', { shading: { fill: { rgb: 'EEEEEE' } } }), cell('b', { verticalAlign: 'center' }), cell('', { merge: 'continue' })] },
  ] };
  const back = (await again(withBody([table, paragraph('')]))).body.blocks[0] as unknown as Table;
  expect(back.columns.map(Math.round)).toEqual([100, 100, 100]);
  expect(back.props).toMatchObject({ spaceBefore: 5, spaceAfter: 7 });
  expect(back.rows.map(({ props }) => [props.header ?? false, props.height])).toEqual([[true, undefined], [false, { points: 40, rule: 'atLeast' }]]);
  expect(back.rows.map(({ cells }) => cells.map(({ props, content }) => [plainText(content), props.span ?? 1, props.merge]))).toEqual([[['wide', 2, undefined], ['c', 1, 'start']], [['a', 1, undefined], ['b', 1, undefined], ['', 1, 'continue']]]);
  expect(back.rows[1]!.cells[0]!.props.shading).toMatchObject({ fill: { rgb: 'EEEEEE' } });
  expect(back.rows[0]!.cells[0]!.props.borders?.top).toMatchObject(line);
});

test('style references carry their display names, reference formats and search flags', async () => {
  const doc = await flat('<text:p><loext:style-ref text:ref-name="Heading 2" text:reference-format="number-all-superior" loext:reference-from-bottom="true" loext:reference-hide-non-numerical="true">2.1</loext:style-ref>'
    + '<text:style-ref text:ref-name="Text body" text:reference-format="number-no-superior" text:reference-from-bottom="true">1</text:style-ref>'
    + '<loext:style-ref loext:style-name="My style">title</loext:style-ref></text:p>');
  for (const copy of [doc, await again(doc)]) {
    const fields = embedsIn(paragraphs(copy)[0]).filter((embed) => embed.type === 'fieldStart');
    expect(fields).toMatchObject([
      { instruction: ' STYLEREF "heading 2" \\w \\l \\t ' }, { instruction: ' STYLEREF "Body Text" \\n \\l ' }, { instruction: ' STYLEREF "My style" ' },
    ]);
  }
});

test('a chapter number and name update together, retaining the outline separator', async () => {
  const body = '<text:h text:style-name="H" text:outline-level="1">Alpha</text:h>'
    + '<text:p><text:chapter text:display="number-and-name" text:outline-level="1">old</text:chapter>|'
    + '<text:chapter text:display="plain-number-and-name" text:outline-level="1">old</text:chapter></text:p>';
  for (const follow of ['space', 'nothing']) {
    const styles = '<style:style style:name="H" style:family="paragraph" style:display-name="Heading 1" style:default-outline-level="1"/>'
      + '<text:outline-style style:name="Outline"><text:outline-level-style text:level="1" style:num-prefix="Part " style:num-format="I" style:num-suffix=":">'
      + '<style:list-level-properties text:list-level-position-and-space-mode="label-alignment"><style:list-level-label-alignment text:label-followed-by="' + follow + '"/>'
      + '</style:list-level-properties></text:outline-level-style></text:outline-style>';
    const doc = await flat(body, { styles });
    for (const copy of [doc, await again(doc)]) {
      expect(plainText(copy.body)).toBe('Alpha\nold|old');
      expect(plainText(updateFields(copy).document.body)).toBe(follow === 'space' ? 'Alpha\nPart I: Alpha|I Alpha' : 'Alpha\nPart I:Alpha|IAlpha');
    }
  }
});

test('notes, comments, bookmarks and fields', async () => {
  const comments = { c: { author: 'Ann', initials: 'A', date: '2026-01-02T03:04:05', content: richText('Really?') } } as unknown as WordDocument['comments'];
  const content = [
    embed({ type: 'bookmarkStart', id: '1', name: 'here' }), text('word'), embed({ type: 'bookmarkEnd', id: '1' }), embed({ type: 'footnote', content: { blocks: [paragraph([embed({ type: 'noteMark' }), text(' below')])] } }),
    embed({ type: 'commentStart', id: 'c' }), text(' noted'), embed({ type: 'commentEnd', id: 'c' }), embed({ type: 'fieldStart', instruction: 'PAGE' }), text('3'), embed({ type: 'fieldEnd' }),
  ];
  const back = await again(withBody([paragraph(content)], { comments })), found = embedsIn(paragraphs(back)[0]);
  expect(found.map(({ type }) => type)).toEqual(['bookmarkStart', 'bookmarkEnd', 'footnote', 'commentStart', 'commentEnd', 'fieldStart', 'fieldEnd']);
  expect(found[0]).toMatchObject({ name: 'here' });
  expect(plainText((found[2] as Embed & { content: WordDocument['body'] }).content)).toContain('below');
  expect((found[5] as Embed & { instruction: string }).instruction.trim()).toMatch(/^PAGE/);
  expect(Object.values(back.comments)).toMatchObject([{ author: 'Ann', initials: 'A' }]);
});

test('small text above, below or beside a word', async () => {
  const ruby = (position?: string): Inline => embed({ type: 'ruby', base: { blocks: [paragraph('漢字')] }, text: { blocks: [paragraph('kan')] }, align: 'center', ...(position && { position }) });
  const [one] = paragraphs(await again(withBody([paragraph([ruby(), text('a'), ruby('below'), text('b'), ruby('beside')])])));
  expect(embedsIn(one)).toMatchObject([{ type: 'ruby', align: 'center' }, { position: 'below' }, { position: 'beside' }]);
  expect(embedsIn(one)[0]).not.toHaveProperty('position');
});

test('text that was put in and taken out, with who did it', async () => {
  const revision = { author: 'Ann', date: '2026-01-02T03:04:05' }, content = [text('stays '), text('new', { inserted: revision }), text('old', { deleted: revision }), text(' end')];
  const [one] = paragraphs(await again(withBody([paragraph(content)])));
  expect(one!.content.map((inline) => [inline.text, inline.props.inserted?.author, inline.props.deleted?.author])).toEqual([['stays ', undefined, undefined], ['new', 'Ann', undefined], ['old', undefined, 'Ann'], [' end', undefined, undefined]]);
});

test('what is within something deleted is deleted with it: LibreOffice ends itself over one deletion in another', async () => {
  const ann = { author: 'Ann', date: '2026-01-02T03:04:05' }, bob = { ...ann, author: 'Bob' };
  const changed = [paragraph([text('a'), text('b', { deleted: bob })], {}, { deleted: bob }), paragraph([text('c', { inserted: bob }), text('d')])];
  const gone: Table = { type: 'table', block: true, props: {}, columns: [90], rows: [{ props: { deleted: ann }, cells: [{ props: {}, content: { blocks: changed } }] }] }, box = { type: 'drawing', drawing: { type: 'shape', id: '1', frame: { x: 0, y: 0, width: 50, height: 50 }, textBox: true, text: { blocks: changed } } };
  const document = withBody([gone, paragraph([text('stays'), embed(box, { deleted: ann })])]);
  const written = new TextDecoder().decode(await fodt.write!(document));
  expect([written.match(/<text:changed-region/g)?.length, written.match(/<text:change-start/g)]).toEqual([2, null]);
  const { body: { blocks: [table] } } = await again(document) as unknown as { body: { blocks: readonly Table[] } };
  expect(table!.rows.map(({ props, cells }) => [props.deleted?.author, plainText(cells[0]!.content)])).toEqual([['Ann', 'ab\ncd']]);
});

test('text that was taken out of a control leaves the control as it is', async () => {
  const content = [embed({ type: 'controlStart', kind: 'text', alias: 'Name' }), text('a '), text('b ', { deleted: { author: 'Ann', date: '2026-01-02T03:04:05' } }), text('c'), embed({ type: 'controlEnd' }), text(' d')];
  const [one] = paragraphs(await again(withBody([paragraph(content)])));
  expect(one!.content.map(({ text: own, embed: other, props }) => [own ?? other?.type, props.deleted?.author])).toEqual([['controlStart', undefined], ['a ', undefined], ['b ', 'Ann'], ['c', undefined], ['controlEnd', undefined], [' d', undefined]]);
});

test('changes in a header, which has a list of them for itself', async () => {
  const revision = { author: 'Ann', date: '2026-01-02T03:04:05' }, document = createDocument('text'), headers = { h: { blocks: [paragraph([text('old', { deleted: revision }), text('new', { inserted: revision })])] } };
  const back = await again({ ...document, headers, section: { ...document.section, headers: { default: 'h' } } }), [one] = back.headers[back.section.headers!.default!]!.blocks as Paragraph[];
  expect(one!.content.map((inline) => [inline.text, inline.props.inserted?.author, inline.props.deleted?.author])).toEqual([['old', undefined, 'Ann'], ['new', 'Ann', undefined]]);
});

test('sections with other pages, columns and headers', async () => {
  const document = createDocument('last'), { section } = document;
  const first: WordDocument['section'] = { ...section, width: 842, height: 595, landscape: true, marginLeft: 50, headers: { default: 'h' }, columns: { count: 2, gap: 20, separator: true } };
  const back = await again({ ...document, headers: { h: richText('On top') }, body: { blocks: [paragraph('first', { section: first }), paragraph('last')] } }), [one] = paragraphs(back), there = (one!.props as { section: WordDocument['section'] }).section;
  expect(there).toMatchObject({ width: 842, height: 595, marginLeft: 50, columns: { count: 2, gap: 20, separator: true } });
  expect(plainText(back.headers[there.headers!.default!]!)).toBe('On top');
  expect([back.section.width, back.section.columns?.count ?? 1]).toEqual([section.width, 1]);
});

test('pages counted from zero', async () => {
  const document = createDocument('a');
  expect((await again({ ...document, section: { ...document.section, pageNumbers: { start: 0 } } })).section.pageNumbers).toEqual({ start: 0 });
});

test('pictures in the line and beside the text', async () => {
  const data = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]), picture = (id: string): Drawing => ({ type: 'picture', id, name: `Picture ${id}`, description: 'A thing', frame: { x: 0, y: 0, width: 50, height: 30 }, image: { media: 'm' } }) as Drawing;
  const anchored: InlineDrawing = { type: 'drawing', drawing: picture('2'), anchor: { x: { relativeTo: 'column', offset: 20 }, y: { relativeTo: 'paragraph', offset: 10 }, wrap: 'square', wrapSide: 'left' }, margin: { top: 1, right: 2, bottom: 3, left: 4 } };
  const back = await again(withBody([paragraph([embed({ type: 'drawing', drawing: picture('1') }), text('x'), embed(anchored)])], { media: { m: { type: 'image/png', data } } }));
  const [inLine, beside] = embedsIn(paragraphs(back)[0]) as InlineDrawing[];
  expect(inLine).toMatchObject({ drawing: { type: 'picture', name: 'Picture 1', description: 'A thing', frame: { width: 50, height: 30 } } });
  expect(inLine!.anchor).toBeUndefined();
  expect(beside).toMatchObject({ anchor: { x: { relativeTo: 'column', offset: 20 }, y: { relativeTo: 'paragraph', offset: 10 }, wrap: 'square', wrapSide: 'left' }, margin: { top: 1, right: 2, bottom: 3, left: 4 } });
  expect(Object.values(back.media)[0]!.data).toEqual(data);
});

test('paragraphs in a frame are in a text box, and run down or up there too', async () => {
  const at = { relativeTo: 'page', offset: 30 }, frame = { width: 50, height: { points: 80, rule: 'exactly' }, x: at, y: at, wrap: 'around' };
  const back = await again(withBody((['down', 'up', undefined] as const).flatMap((frameDirection) => [paragraph('in it', { frame, ...(frameDirection && { frameDirection }) }), paragraph('x')])));
  const shapes = paragraphs(back).flatMap(embedsIn).map((embed) => (embed as InlineDrawing).drawing as Shape);
  expect(shapes.map(({ body, frame: { width, height } = { width: 0, height: 0 } }) => [body?.direction, width, height])).toEqual([['eastAsian', 50, 80], ['rotated270', 50, 80], [undefined, 50, 80]]);
});

test('drawings in the margins above and below stay there', async () => {
  const at = (relativeTo: 'topMargin' | 'bottomMargin'): InlineDrawing => ({ type: 'drawing', drawing: { type: 'shape', id: relativeTo, frame: { x: 0, y: 0, width: 50, height: 30 }, geometry: { preset: 'rect' } }, anchor: { x: { relativeTo: 'column', offset: 0 }, y: { relativeTo, align: 'center' }, wrap: 'none' } });
  const back = await again(withBody([paragraph([embed(at('topMargin')), embed(at('bottomMargin'))])]));
  expect((embedsIn(paragraphs(back)[0]) as InlineDrawing[]).map(({ anchor }) => anchor!.y)).toEqual([{ relativeTo: 'topMargin', align: 'center' }, { relativeTo: 'bottomMargin', align: 'center' }]);
});

test('the distance to the text has the room for a shadow in it, which only .docx says apart', async () => { // tdf142486_LeftMarginShadowLeft.docx
  const shape: InlineDrawing = {
    type: 'drawing', drawing: { type: 'shape', id: '1', frame: { x: 0, y: 0, width: 50, height: 30 }, geometry: { preset: 'rect' } }, anchor: { x: { relativeTo: 'column', offset: 0 }, y: { relativeTo: 'paragraph', offset: 0 }, wrap: 'square' },
    margin: { top: 1, right: 2, bottom: 3, left: 4 }, overhang: { top: 0, right: 0, bottom: 0, left: 20 },
  };
  const back = await again(withBody([paragraph([embed(shape)])]));
  expect((embedsIn(paragraphs(back)[0])[0] as InlineDrawing).margin).toEqual({ top: 1, right: 2, bottom: 3, left: 24 });
});

test('the glow of a group is that of its shapes, but not on top of each other', async () => { // tdf156902_GlowOnGroup.docx
  const child = (id: string, x: number): Drawing => ({ type: 'shape', id, frame: { x, y: 0, width: 10, height: 10 }, geometry: { preset: 'rect' }, effects: {} }), box = { x: 0, y: 0, width: 40, height: 10 };
  const glow = { radius: 5, color: { rgb: 'FF0000' } }, group: Drawing = { type: 'group', id: '1', frame: box, inner: box, effects: { glow }, children: [child('2', 0), child('3', 5), child('4', 30)] };
  const back = await again(withBody([paragraph([embed({ type: 'drawing', drawing: group } as InlineDrawing)])])), { drawing } = embedsIn(paragraphs(back)[0])[0] as InlineDrawing;
  expect(drawing.type === 'group' && drawing.children.map((one) => one.type === 'shape' && one.effects?.glow)).toEqual([glow, undefined, glow]);
});

test('a diagram keeps the room around its shapes', async () => { // shp-inline-shape-access.docx
  const shapes = [{ type: 'shape', id: '2', frame: { x: 10, y: 20, width: 30, height: 10 }, geometry: { preset: 'rect' } }];
  const diagram = { type: 'drawing', drawing: { type: 'diagram', id: '1', frame: { x: 0, y: 0, width: 100, height: 50 }, parts: { data: '' }, shapes } } as unknown as InlineDrawing;
  const back = await again(withBody([paragraph([embed(diagram)])]));
  expect((embedsIn(paragraphs(back)[0])[0] as InlineDrawing).drawing.frame).toMatchObject({ width: 100, height: 50 });
});

test('a place that is a share of the page is written in points', async () => { // TechnologyFax_TP10067041.dotx
  const shape: InlineDrawing = {
    type: 'drawing', drawing: { type: 'shape', id: '1', frame: { x: 0, y: 0, width: 50, height: 30 }, geometry: { preset: 'rect' } },
    anchor: { x: { relativeTo: 'page', offset: 7, percent: 0.1 }, y: { relativeTo: 'margin', offset: 7, percent: 0.5 }, wrap: 'none', width: { relativeTo: 'margin', percent: 0.5 } },
  };
  const document = withBody([paragraph([embed(shape)])]), { width, height, marginLeft, marginRight, marginTop, marginBottom } = document.section, back = await again(document);
  const { anchor, drawing } = embedsIn(paragraphs(back)[0])[0] as InlineDrawing;
  expect([anchor!.x.offset, anchor!.y.offset, drawing.frame!.width].map((length) => Math.round(length!))).toEqual([width * 0.1, (height - marginTop - marginBottom) * 0.5, (width - marginLeft - marginRight) * 0.5].map(Math.round));
});

test('a share of the page or of the room in it is written, one of a side margin is not: it would become one of the page', async () => { // BusinessLetter_TP10067038.dotx
  const wide = (relativeTo: string): InlineDrawing => ({
    type: 'drawing', drawing: { type: 'shape', id: relativeTo, frame: { x: 0, y: 0, width: 50, height: 30 }, geometry: { preset: 'rect' } },
    anchor: { x: { relativeTo: 'page', offset: 0 }, y: { relativeTo: 'page', offset: 0 }, wrap: 'none', width: { relativeTo, percent: 0.9 } },
  });
  const back = await again(withBody([paragraph(['page', 'margin', 'leftMargin'].map((relativeTo) => embed(wide(relativeTo))))]));
  const drawings = embedsIn(paragraphs(back)[0]) as InlineDrawing[];
  expect(drawings.map(({ anchor }) => anchor!.width)).toEqual([{ relativeTo: 'page', percent: 0.9 }, { relativeTo: 'margin', percent: 0.9 }, undefined]);
  expect(drawings[2]!.drawing.frame!.width).toBeCloseTo(0.9 * 72); // but it is as wide as that share is
});

test('paragraphs in a cell stay in the text, whatever they say of a frame', async () => {
  const framed = paragraph('a', { frame: { x: { relativeTo: 'column', align: 'left' }, y: { relativeTo: 'paragraph', align: 'inline' }, wrap: 'around' } } as unknown as ParagraphProps);
  const table: Table = { type: 'table', block: true, props: {}, columns: [50], rows: [{ props: {}, cells: [{ props: {}, content: { blocks: [framed] } }] }] };
  const [back] = (await again(withBody([table, framed]))).body.blocks as [Table];
  expect(plainText(back.rows[0]!.cells[0]!.content)).toBe('a');
  expect([...embedsIn(back.rows[0]!.cells[0]!.content.blocks[0] as Paragraph)]).toEqual([]);
});

test('a rectangle with a table in it is a text box, for only those may hold one', async () => {
  const table: Table = { type: 'table', block: true, props: { width: { percent: 1 } }, columns: [30, 15.6], rows: [{ props: {}, cells: ['a', 'b'].map((said) => ({ props: {}, content: { blocks: [paragraph(said)] } })) }] };
  const shape: Drawing = { type: 'shape', id: '1', frame: { x: 0, y: 0, width: 60, height: 30 }, geometry: { preset: 'rect' }, text: { blocks: [table, paragraph('')] } };
  const back = await again(withBody([paragraph([embed({ type: 'drawing', drawing: shape, anchor: { x: { relativeTo: 'column', offset: 0 }, y: { relativeTo: 'paragraph', offset: 0 }, wrap: 'none' } })])]));
  const [{ drawing } = {} as InlineDrawing] = embedsIn(paragraphs(back)[0]) as InlineDrawing[];
  expect(drawing).toMatchObject({ type: 'shape', textBox: true, text: { blocks: [{ type: 'table', columns: [30, 15.6] }, { type: 'paragraph' }] } }); // all of the room between its margins
});

test('the text of a diagram has the font of the theme, whatever the text around it has', async () => {
  const shape: Drawing = { type: 'shape', id: '2', frame: { x: 0, y: 0, width: 60, height: 30 }, geometry: { preset: 'rect' }, text: richText('One') };
  const diagram: Drawing = { type: 'diagram', id: '1', frame: { x: 0, y: 0, width: 60, height: 30 }, parts: {}, shapes: [shape] };
  const back = await again(withBody([paragraph([embed({ type: 'drawing', drawing: diagram })])], { defaults: { character: { font: { latin: 'Courier New' } }, paragraph: {} } }));
  const [{ drawing } = {} as InlineDrawing] = embedsIn(paragraphs(back)[0]) as InlineDrawing[], group = drawing as Extract<Drawing, { type: 'group' }>;
  const [first] = (group.children[0] as Extract<Drawing, { type: 'shape' }>).text!.blocks as Paragraph[];
  expect(first!.content[0]!.props.font?.latin).not.toBe('Courier New');
});

test('the parts of a flat file and of a package say the same', async () => {
  const document = withBody([paragraph([text('One '), text('two', { bold: true })], { align: 'center' }), paragraph('three')]);
  expect((await fodt.read!(await fodt.write!(document))).body).toEqual((await again(document)).body);
});

test('numbers in a box of their own before the text, as OpenOffice had them', async () => {
  const levelOf = async (place: string) => {
    const document = await flat('<text:list text:style-name="L"><text:list-item><text:p>a</text:p></text:list-item></text:list>', { automatic: `<text:list-style style:name="L"><text:list-level-style-number text:level="1" style:num-format="1"><style:list-level-properties ${place}/></text:list-level-style-number></text:list-style>` });
    const [one, two] = [document, await again(document)].map(({ listDefinitions }) => {
      const { align, follow, distance, paragraph: { indentStart, indentFirst } = {} } = Object.values(listDefinitions)[0]!.levels[0]!;
      return JSON.parse(JSON.stringify({ align, follow, distance, indentStart, indentFirst: (indentFirst ?? 0) + 0 }));
    });
    expect(two).toEqual(one);
    return one;
  };
  expect(await levelOf('text:space-before="10pt" text:min-label-width="30pt"')).toEqual({ distance: 0, indentStart: 40, indentFirst: -30 });
  expect(await levelOf('text:min-label-distance="20pt"')).toEqual({ follow: 'space', distance: 20, indentStart: 0, indentFirst: 0 });
  expect(await levelOf('text:min-label-width="60pt" text:min-label-distance="20pt" fo:text-align="end"')).toEqual({ align: 'end', distance: 20, indentStart: 60, indentFirst: -20 });
  expect(await levelOf('text:min-label-width="4pt" text:min-label-distance="6pt" fo:text-align="end"')).toEqual({ distance: 6, indentStart: 4, indentFirst: -4 });
  expect(await levelOf('text:min-label-width="30pt" fo:text-align="center"')).toEqual({ align: 'center', distance: 0, indentStart: 30, indentFirst: -15 });
});

test('a column break where there are no columns does nothing', async () => {
  const first = async (settings = '') => paragraphs(await flat('<text:p>a</text:p><text:p text:style-name="P">b</text:p>', { before: settings,
    automatic: '<style:style style:name="P" style:family="paragraph"><style:paragraph-properties fo:break-before="column"/></style:style>' }))[1]!.content[0]!.text;
  expect(await first()).toBe('b');
  expect(await first('<office:settings><config:config-item-set config:name="ooo:configuration-settings"><config:config-item config:name="TreatSingleColumnBreakAsPageBreak" config:type="boolean">true</config:config-item></config:config-item-set></office:settings>')).toBe(COLUMN_BREAK);
});

test('settings say how a document of another age has its room between lines and paragraphs', async () => {
  const spacing = async (items: readonly string[], isFlat = true) => {
    const said = items.map((item) => `<config:config-item config:name="${item.split('=')[0]}" config:type="${/true|false/.test(item) ? 'boolean' : 'string'}">${item.split('=')[1]}</config:config-item>`).join('');
    const settings = said && `<office:settings><config:config-item-set config:name="ooo:configuration-settings">${said}</config:config-item-set></office:settings>`;
    const parts = { mimetype: 'application/vnd.oasis.opendocument.text', 'content.xml': `<office:document-content ${NAMESPACES}><office:body><office:text/></office:body></office:document-content>`, 'settings.xml': `<office:document-settings ${NAMESPACES}>${settings}</office:document-settings>` };
    const document = isFlat ? await flat('<text:p>a</text:p>', { before: settings }) : await odt.read!(await writeZip(Object.entries(parts).map(([name, part]) => ({ name, data: new TextEncoder().encode(part) })))), back = await again(document);
    const [one, two] = [document, back].map(({ settings: { olderSpacing, compatibility: { noLeading, doNotUseHTMLParagraphAutoSpacing: adds } } }) => ({ olderSpacing, noLeading, adds }));
    expect(two).toEqual(one);
    return one;
  };
  expect(await spacing([])).toEqual({ adds: true, olderSpacing: { emptySides: true, noneBelowHeaders: true } });
  expect(await spacing(['ChartAutoUpdate=true'])).toEqual({ adds: true, noLeading: true, olderSpacing: { emptySides: true, noneBelowHeaders: true, belowCellText: 'nothing', linesAbove: true, fullFirstLines: true, tabsBreakLines: true, lineAtCellEnd: true } });
  const usual = ['TabOverflow=true', 'CollapseEmptyCellPara=true', 'InvertBorderSpacing=true', 'HeaderSpacingBelowLastPara=true', 'AddExternalLeading=true', 'AddParaSpacingToTableCells=true', 'AddParaLineSpacingToTableCells=true', 'UseFormerLineSpacing=false', 'PropLineSpacingShrinksFirstLine=true', 'PrinterIndependentLayout=high-resolution'];
  expect(await spacing(usual, false)).toEqual({ adds: true, noLeading: true });
  expect(await spacing(usual)).toEqual({ adds: true }); // in one flat file it is as it was meant
  expect(await spacing([...usual, 'UnxForceZeroExtLeading=false'], false)).toEqual({ adds: true });
  expect(await spacing(['TabOverflow=true', 'CollapseEmptyCellPara=true', 'TabOverMargin=true', 'InvertBorderSpacing=true', 'HeaderSpacingBelowLastPara=true', 'AddExternalLeading=true', 'AddParaTableSpacing=false', 'AddParaTableSpacingAtStart=false', 'AddParaSpacingToTableCells=true', 'UseFormerLineSpacing=false', 'PropLineSpacingShrinksFirstLine=true']))
    .toEqual({ olderSpacing: { noneAtStart: true, belowCellText: 'space', tabsPastMargin: true } });
});

test('a document whose settings are broken is read all the same', async () => {
  const warnings: unknown[] = [], files = readZip(await odt.write!(createDocument('Here')));
  const broken = writeZip([...files].map(([name, entry]) => ({ name, data: name === 'settings.xml' ? new TextEncoder().encode('<office:document-settings><a>') : entry.read() })));
  expect(plainText((await odt.read!(broken, { onWarning: (warning) => warnings.push(warning) })).body)).toBe('Here');
  expect(warnings).toHaveLength(1);
});

test('a damaged embedded chart leaves its package and the surrounding text intact', async () => {
  const drawing = { type: 'chart', id: '1', frame: { x: 0, y: 0, width: 300, height: 200 }, chart: { plots: [{ id: 'a', type: 'pie' }], axes: [], series: [] } };
  const files = readZip(await odt.write!(withBody([paragraph([text('before'), embed({ type: 'drawing', drawing }), text('after')])])));
  const cut = new TextEncoder().encode('<office:document-content><chart:chart chart:class="');
  const broken = (part: string) => writeZip([...files].map(([name, entry]) => ({ name, data: name === part ? cut : entry.read() })));
  const warnings: unknown[] = [], document = await odt.read!(broken('Object 1/content.xml'), { onWarning: (warning) => warnings.push(warning) });
  expect(warnings).toMatchObject([{ where: 'Object 1/content.xml' }]);
  expect(plainText(document.body, () => '')).toBe('beforeafter');
  expect(embedsIn(paragraphs(document)[0])).toMatchObject([{ drawing: { type: 'object', program: 'opendocument.chart' } }]);
  expect(readZip(await odt.write!(document)).get('Object 1/content.xml')!.read()).toEqual(cut);
  await expect(odt.read!(broken('content.xml'))).rejects.toThrow();
});

test('a section whose header is not in the document has none', async () => { // what a stranger may do to a shared document
  const document = { ...createDocument('x'), headers: { a: richText([paragraph('first')]) } };
  const back = await odt.read!(await odt.write!({ ...document, section: { ...document.section, headers: { default: 'a', even: 'gone' } } }));
  expect(Object.values(back.headers ?? {}).map((text) => plainText(text)).join('')).toBe('first');
});

test('a number is formatted as a span around the whole text, or as the end of the paragraph if the settings say so', async () => {
  const items = ['<text:p><text:span text:style-name="T">all</text:span></text:p>', '<text:p><text:span text:style-name="T">not</text:span> all</text:p>', '<text:p loext:marker-style-name="E"><text:span text:style-name="T">all</text:span></text:p>'];
  const marks = async (settings: string) => {
    const file = `<office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"
      xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:config="urn:oasis:names:tc:opendocument:xmlns:config:1.0" xmlns:ooo="http://openoffice.org/2004/office" xmlns:loext="urn:org:documentfoundation:names:experimental:office:xmlns:loext:1.0" office:version="1.3" office:mimetype="application/vnd.oasis.opendocument.text">
      ${settings}<office:styles><text:list-style style:name="L"><text:list-level-style-number text:level="1" style:num-format="1"/></text:list-style></office:styles><office:automatic-styles>
      <style:style style:name="T" style:family="text"><style:text-properties fo:font-size="20pt"/></style:style><style:style style:name="E" style:family="text"><style:text-properties fo:font-size="9pt"/></style:style></office:automatic-styles>
      <office:body><office:text><text:list text:style-name="L">${items.map((item) => `<text:list-item>${item}</text:list-item>`).join('')}</text:list></office:text></office:body></office:document>`;
    return (await fodt.read!(new TextEncoder().encode(file))).body.blocks.filter(isParagraph).map(({ mark }) => mark?.size);
  };
  expect(await marks('')).toEqual([20, undefined, undefined]);
  expect(await marks('<office:settings><config:config-item-set config:name="ooo:configuration-settings"><config:config-item config:name="ApplyParagraphMarkFormatToNumbering" config:type="boolean">true</config:config-item></config:config-item-set></office:settings>'))
    .toEqual([20, undefined, 9]);
});

test('a first page with other margins than those after it', async () => {
  const pages = `<style:page-layout style:name="p1"><style:page-layout-properties fo:margin="50pt"/><style:header-style><style:header-footer-properties fo:min-height="90pt" fo:margin-bottom="10pt"/></style:header-style></style:page-layout>
    <style:page-layout style:name="p2"><style:page-layout-properties fo:margin="50pt" fo:margin-left="70pt"/></style:page-layout>`;
  const masters = '<style:master-page style:name="Standard" style:page-layout-name="p2"/><style:master-page style:name="One" style:page-layout-name="p1" style:next-style-name="Standard"><style:header><text:p>a</text:p></style:header></style:master-page>';
  const document = await flat('<text:p text:style-name="P">b</text:p>', { automatic: `${pages}<style:style style:name="P" style:family="paragraph" style:master-page-name="One"/>`, masters });
  expect(document.section).toMatchObject({ marginTop: 140, marginLeft: 50, headerDistance: 50, firstPageDiffers: true, headerRoom: { least: 90, gap: 10 }, laterPages: { marginTop: 50, marginLeft: 70, headerDistance: 36, headerRoom: { least: 14, gap: 0 } } });
  expect((await again(document)).section).toEqual(document.section);
});

test('with alternating left and right page styles every page begins its style', async () => { // tdf#135216
  const automatic = '<style:page-layout style:name="L" style:page-usage="left"/><style:page-layout style:name="R" style:page-usage="right"/>'
    + '<style:style style:name="P" style:family="paragraph" style:master-page-name="L"/>';
  const masters = '<style:master-page style:name="L" style:page-layout-name="L" style:next-style-name="R">'
    + '<style:footer><text:p>unused</text:p></style:footer><style:footer-left><text:p>left</text:p></style:footer-left></style:master-page>'
    + '<style:master-page style:name="R" style:page-layout-name="R" style:next-style-name="L">'
    + '<style:footer><text:p>right</text:p></style:footer><style:footer-first><text:p>first right</text:p></style:footer-first></style:master-page>';
  const doc = await flat('<text:p text:style-name="P">body</text:p>', { automatic, masters });
  for (const { section, headers } of [doc, await again(doc)]) {
    expect(section.start).toBe('evenPage');
    expect(section.firstPageDiffers).toBeUndefined();
    expect(plainText(headers[section.footers!.even!]!)).toBe('left');
    expect(plainText(headers[section.footers!.default!]!)).toBe('first right');
  }
});

test('each page style has its own background, and the document that of the first', async () => {
  const page = (name: string, attributes: string, inner = ''): string => `<style:page-layout style:name="${name}"><style:page-layout-properties fo:page-width="200pt" fo:page-height="300pt" fo:margin="20pt" ${attributes}>${inner}</style:page-layout-properties></style:page-layout>`;
  const master = (name: string, next = ''): string => `<style:master-page style:name="${name}" style:page-layout-name="${name}"${next && ` style:next-style-name="${next}"`}/>`, on = (name: string): string => `<text:p text:style-name="${name}">a</text:p>`;
  const start = (name: string): string => `<style:style style:name="${name}" style:family="paragraph" style:master-page-name="${name}"/>`;
  const picture = '<style:background-image style:repeat="no-repeat" style:position="bottom right"><office:binary-data>iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==</office:binary-data></style:background-image>';
  const pages = page('First', 'fo:background-color="#ff0000"') + page('Later', '') + page('Third', 'fo:background-color="transparent"', picture), masters = master('First', 'Later') + master('Later') + master('Third');
  const read = async (generator: string): Promise<WordDocument> => flat(on('First') + on('Third') + '<text:p>b</text:p>', { before: `<office:meta><meta:generator>${generator}</meta:generator></office:meta>`, automatic: pages + start('First') + start('Third'), masters });
  const document = await read('LibreOffice/7.5.7.2$Linux_X86_64 LibreOffice_project/1'), groundsOf = ({ body, section }: WordDocument) => [(body.blocks[0] as Paragraph).props.section as SectionProps, section].map(({ background, laterPages }) => ({ background, later: laterPages?.background }));
  expect(document).toMatchObject({ background: { rgb: 'FF0000' }, settings: { showBackground: true } });
  expect(groundsOf(document)).toMatchObject([{ background: undefined, later: { fill: { type: 'none' } } }, { background: { fill: { type: 'image', stretch: { right: 0, bottom: 0 } } }, later: undefined }]);
  expect(groundsOf(await again(document))).toEqual(groundsOf(document));
  // Before LibreOffice 6.3 it went to the margins only.
  expect(groundsOf(await read('OpenOffice.org/3.3$Win32 OpenOffice.org_project/330m20$Build-9567'))).toMatchObject([{ background: { fill: { type: 'solid' }, withinMargins: true } }, { background: { withinMargins: true } }]);
});

test('the borders of a header and the number of a note in a hanging line', async () => {
  const pages = '<style:page-layout style:name="p"><style:page-layout-properties fo:margin="50pt"/><style:header-style><style:header-footer-properties fo:min-height="20pt" fo:border-bottom="1pt solid #ff0000" fo:padding="2pt" fo:background-color="#00ff00"/></style:header-style></style:page-layout>';
  const note = '<text:note text:id="ftn1" text:note-class="footnote"><text:note-citation>1</text:note-citation><text:note-body><text:p text:style-name="Hung">Said</text:p></text:note-body></text:note>';
  const document = await flat(`<text:p>b${note}</text:p>`, { automatic: pages, styles: '<style:style style:name="Hung" style:family="paragraph"><style:paragraph-properties fo:margin-left="17pt" fo:text-indent="-17pt"/></style:style>',
    masters: '<style:master-page style:name="Standard" style:page-layout-name="p"><style:header><text:p>a</text:p></style:header></style:master-page>' });
  const noteIn = ({ body }: WordDocument) => plainText((embedsIn(body.blocks[0])[0] as unknown as { content: RichText }).content);
  expect(document.section.headerRoom).toMatchObject({ least: 20, gap: 0, fill: { type: 'solid', color: { rgb: '00FF00' } }, borders: { bottom: { style: 'single', width: 1, color: { rgb: 'FF0000' }, space: 2 }, left: { style: 'none', space: 2 } } });
  expect(noteIn(document)).toMatch(/\tSaid$/);
  const back = await again(document);
  expect([back.section, noteIn(back)]).toEqual([document.section, noteIn(document)]);
});

test('the shadow of a paragraph, and that changes are not to be shown', async () => {
  const document = await flat('<text:p text:style-name="Cast">a</text:p><text:p text:style-name="None">b</text:p>', {
    before: '<office:settings><config:config-item-set config:name="ooo:view-settings"><config:config-item config:name="ShowRedlineChanges" config:type="boolean">false</config:config-item></config:config-item-set></office:settings>',
    styles: `<style:style style:name="Cast" style:family="paragraph"><style:paragraph-properties style:shadow="#ff0000 3pt -2pt"/></style:style>
      <style:style style:name="None" style:family="paragraph" style:parent-style-name="Cast"><style:paragraph-properties style:shadow="none"/></style:style>`,
  });
  expect([document.settings.hidesChanges, document.styles['Cast']?.paragraph?.boxShadow, document.styles['None']?.paragraph?.boxShadow]).toEqual([true, { color: { rgb: 'FF0000' }, x: 3, y: -2 }, 'none']);
  const back = await again(document);
  expect([back.settings, back.styles]).toEqual([document.settings, document.styles]);
});

test('text goes the way of its page, and what is of another vocabulary is no part of it', async () => {
  const document = await flat('<text:p>a<script>b</script><h:script xmlns:h="http://www.w3.org/1999/xhtml">c</h:script></text:p>', { automatic: '<style:page-layout style:name="p"><style:page-layout-properties style:writing-mode="rl-tb" fo:margin-left="1in" fo:margin-right="2in" loext:margin-gutter="1in"/></style:page-layout>', masters: '<style:master-page style:name="Standard" style:page-layout-name="p"/>' });
  for (const { section } of [document, await again(document)]) expect(section).toMatchObject({ marginLeft: 72, marginRight: 72, gutter: 72 }); // the gutter is where lines begin
  expect([plainText(document.body), document.defaults.paragraph.rtl, (await again(document)).defaults.paragraph.rtl]).toEqual(['a', true, true]);
});

test('a frame without a width is as wide as its text', async () => {
  const frame = (more: string, box = '') => `<text:p><draw:frame text:anchor-type="paragraph" ${more}><draw:text-box fo:min-height="10pt" ${box}><text:p>a</text:p></draw:text-box></draw:frame></text:p>`;
  const document = await flat(frame('fo:min-width="20pt"') + frame('', 'fo:min-width="20pt"') + frame('svg:width="20pt"'));
  const bodies = ({ body }: WordDocument) => body.blocks.map((block) => (embedsIn(block)[0] as unknown as { drawing: Shape }).drawing).map(({ body: own, frame: { width } = { width: 0 } }) => [own?.wrap, width]);
  expect(bodies(document)).toEqual([[false, 20], [false, 20], [undefined, 20]]);
  expect(bodies(await again(document))).toEqual(bodies(document));
});

test('what is written into the empty header of a page that has none in the file is saved, for that page alone', async () => {
  const layout = (name: string, margin: number) => `<style:page-layout style:name="${name}"><style:page-layout-properties fo:margin="${margin}pt"/><style:header-style><style:header-footer-properties fo:min-height="20pt" fo:margin-bottom="5pt"/></style:header-style></style:page-layout>`;
  const automatic = `${layout('p', 50)}${layout('q', 5)}${['Cover', 'Later', 'Bare'].map((name) => `<style:style style:name="${name}" style:family="paragraph" style:master-page-name="${name}"/>`).join('')}`;
  const master = (name: string, content = '', next = '', page = 'p') => `<style:master-page style:name="${name}" style:page-layout-name="${page}"${next && ` style:next-style-name="${next}"`}>${content}</style:master-page>`;
  const head = (kind: string, text: string) => `<style:${kind}><text:p>${text}</text:p></style:${kind}>`;
  const masters = [
    master('Cover', '', 'Inner'), master('Inner', head('header', 'inner') + head('footer', 'foot')), // a cover without any, then pages with both
    master('Later', head('header', 'most') + head('header-left', 'left') + head('footer', 'below') + head('footer-first', 'first')), master('Bare', '', '', 'q'),
  ].join('');
  const document = await flat(['Cover', 'Later', 'Bare'].map((name) => `<text:p text:style-name="${name}">${name}</text:p>`).join(''), { automatic, masters });
  const shown = ({ headers }: WordDocument) => Object.entries(headers).filter(([, text]) => plainText(text)).map(([id, text]) => `${id}: ${plainText(text)}`).sort();
  const empty = Object.keys(document.headers).filter((id) => !plainText(document.headers[id]!));
  expect(empty.sort()).toEqual(['empty:Bare-footer-default', 'empty:Bare-header-default', 'empty:Cover-footer-first', 'empty:Cover-header-first', 'empty:Later-header-first']);
  expect(document.headers['empty:Cover-header-first']).toEqual({ blocks: [paragraph()] });                // there is room for a line in the margin
  expect(document.headers['empty:Bare-header-default']).toMatchObject({ blocks: [{ props: { lineSpacing: { exactly: 1 } } }] }); // and here is none
  expect(shown(await again(document))).toEqual(shown(document));
  for (const id of empty) {
    const back = await again({ ...document, headers: { ...document.headers, [id]: { blocks: [{ ...document.headers[id]!.blocks[0]!, content: [text('typed')] } as Paragraph] } } });
    expect([id, shown(back).filter((line) => !shown(document).includes(line)).map((line) => line.split(': ')[1])]).toEqual([id, ['typed']]);
    expect(shown(back)).toHaveLength(shown(document).length + 1);
  }
});

test('borders and the room inside them are within the margins, each of their attributes inherited for itself', async () => {
  const styles = `<style:style style:name="Box" style:family="paragraph"><style:paragraph-properties fo:margin-left="10pt" fo:padding="5pt" fo:border="1pt solid #ff0000"/></style:style>
    <style:style style:name="Plain" style:family="paragraph" style:parent-style-name="Box"><style:paragraph-properties fo:border="none"/></style:style>`;
  const automatic = `<style:style style:name="P1" style:family="paragraph" style:parent-style-name="Box"><style:paragraph-properties fo:padding-left="8pt"/></style:style>
    <style:style style:name="P2" style:family="paragraph"><style:paragraph-properties fo:padding="3pt"/></style:style>`;
  const document = await flat('<text:p text:style-name="Box">a</text:p><text:p text:style-name="P1">b</text:p><text:p text:style-name="P2">c</text:p>', { styles, automatic });
  const red = { style: 'single', width: 1, color: { rgb: 'FF0000' } }, bare = { style: 'none', width: 0 };
  expect(document.settings.olderSpacing).toMatchObject({ emptySides: true });
  expect(document.styles['Box']!.paragraph).toMatchObject({ indentStart: 16, indentEnd: 6, borderTop: { ...red, space: 5 } });
  expect(document.styles['Plain']!.paragraph).toMatchObject({ indentStart: 15, indentEnd: 5, borderTop: { ...bare, space: 5 } });
  expect(paragraphs(document).map(({ props }) => props)).toMatchObject([{ style: 'Box' }, { indentStart: 19, borderStart: { ...red, space: 8 }, borderTop: { ...red, space: 5 } }, { indentStart: 3, indentEnd: 3, borderTop: { ...bare, space: 3 } }]);
  const { styles: named, body } = await again(document);
  expect({ named, body }).toEqual({ named: document.styles, body: document.body });
});

test('frames have borders, and neither strokes nor anything else of the default style of drawings', async () => {
  const styles = '<style:default-style style:family="graphic"><style:graphic-properties draw:fill="solid" draw:fill-color="#5b9bd5" draw:stroke="solid" svg:stroke-width="1pt"/></style:default-style>';
  const automatic = ['none', '1pt solid #ff0000'].map((border, i) => `<style:style style:name="f${i}" style:family="graphic"><style:graphic-properties fo:border="${border}" style:vertical-rel="${i ? 'paragraph' : 'paragraph-content'}"/></style:style>`).join('');
  const frame = (i: number): string => `<draw:frame draw:style-name="f${i}" text:anchor-type="paragraph" svg:width="50pt" svg:height="20pt"><draw:text-box><text:p>a</text:p></draw:text-box></draw:frame>`;
  const document = await flat(`<text:p>${frame(0)}${frame(1)}</text:p>`, { styles, automatic }), drawings = (of: WordDocument) => embedsIn(paragraphs(of)[0]) as InlineDrawing[];
  const [plain, framed] = drawings(document);
  expect(plain!.drawing).toMatchObject({ fill: { type: 'none' }, line: { fill: { type: 'none' } } });
  expect(framed!.drawing).toMatchObject({ line: { fill: { type: 'solid', color: { rgb: 'FF0000' } }, width: 1 } });
  expect([plain, framed].map((one) => one!.anchor!.y.above)).toEqual([undefined, 'space']);
  expect(drawings(await again(document)).map(({ anchor }) => anchor)).toEqual([plain!.anchor, framed!.anchor]);
});

test('drawings in the first paragraph of a section are placed by its text, others by the space above it', async () => {
  const automatic = '<style:style style:name="f" style:family="graphic"><style:graphic-properties style:vertical-rel="paragraph"/></style:style>';
  const one = '<text:p><draw:frame draw:style-name="f" text:anchor-type="paragraph" svg:width="50pt" svg:height="20pt"><draw:text-box><text:p>a</text:p></draw:text-box></draw:frame></text:p>';
  const document = await flat(`${one}<text:section text:name="s">${one}${one}</text:section>${one}<text:section text:name="t"/>${one}`, { automatic });
  const above = (of: WordDocument) => paragraphs(of).flatMap((paragraph) => embedsIn(paragraph) as InlineDrawing[]).map(({ anchor }) => anchor!.y.above);
  expect(above(document)).toEqual(['space', undefined, 'space', 'space', 'space']);
  expect(above(await again(document))).toEqual(above(document));
});

test('a grid that only says how many lines a page has', async () => {
  const layout = '<style:page-layout style:name="p1"><style:page-layout-properties fo:page-width="500pt" fo:page-height="800pt" fo:margin="50pt" style:layout-grid-mode="line" style:layout-grid-lines="35"/></style:page-layout>';
  const { section } = await flat('<text:p>x</text:p>', { automatic: layout, masters: '<style:master-page style:name="Standard" style:page-layout-name="p1"/>' });
  expect(section.grid).toEqual({ type: 'lines', linePitch: 20 });
});

test('a grid with room for ruby, and fewer lines than fit', async () => {
  const layout = (more: string) => `<style:page-layout style:name="p1"><style:page-layout-properties fo:margin="50pt" style:layout-grid-mode="line" style:layout-grid-lines="12" style:layout-grid-base-height="20pt" style:layout-grid-ruby-height="5pt" ${more}/></style:page-layout>`;
  for (const [more, ruby] of [['', 5], ['style:layout-grid-ruby-below="true"', -5]] as const) {
    const document = await flat('<text:p>x</text:p>', { automatic: layout(more), masters: '<style:master-page style:name="Standard" style:page-layout-name="p1"/>' });
    expect([document.section.grid, (await again(document)).section.grid]).toEqual(Array.from({ length: 2 }, () => ({ type: 'lines', linePitch: 25, lines: 12, ruby })));
  }
});

test('Word character grids use a width relative to the default font and may snap to whole cells', async () => {
  const start = withBody([paragraph('中')]), usual = resolveParagraph(start, {}).text.props.size ?? 10;
  const convert = (grid: SectionProps['grid']) => again({ ...start, section: { ...start.section, grid } });
  const pitch = { linePitch: 18 };
  expect((await convert({ ...pitch, type: 'linesAndCharacters' })).section.grid).toEqual({ ...pitch, type: 'lines' });
  for (const type of ['linesAndCharacters', 'snapToCharacters'] as const) {
    for (const width of [8, 24]) {
      const grid = { ...pitch, type, characterSpace: width - usual };
      const back = await convert(grid);
      expect(back.section.grid).toEqual(grid);
      expect((await again(back)).section.grid).toEqual(grid);
      const xml = new TextDecoder().decode(await fodt.write!(back));
      expect(xml).toContain(`style:layout-grid-base-width="${width}pt"`);
      expect(xml).toContain(`style:layout-grid-snap-to="${type === 'snapToCharacters'}"`);
    }
  }
});

test('square Writer cells take the base height without the space reserved for ruby', async () => {
  const automatic = '<style:page-layout style:name="p1"><style:page-layout-properties style:layout-grid-mode="both" style:layout-grid-base-height="20pt" style:layout-grid-ruby-height="10pt"/></style:page-layout>';
  const doc = await flat('<text:p>中</text:p>', { automatic, masters: '<style:master-page style:name="Standard" style:page-layout-name="p1"/>' });
  const usual = resolveParagraph(doc, {}).text.props.size ?? 10;
  expect(doc.section.grid).toEqual({ type: 'snapToCharacters', characterSpace: 20 - usual, linePitch: 30, ruby: 10 });
  expect((await again(doc)).section.grid).toEqual(doc.section.grid);
  const xml = new TextDecoder().decode(await fodt.write!(doc));
  expect(xml.match(/style:layout-grid-standard-mode=/g)).toHaveLength(1);
});

test('grids are of the kind that Word has, unless the file has the other', async () => {
  const standard = async (document: WordDocument): Promise<unknown> => /<style:default-page-layout><style:page-layout-properties style:layout-grid-standard-mode="(\w+)"/.exec(new TextDecoder().decode(await fodt.write!(document)))?.[1];
  const start = withBody([paragraph('a')]), grid = { type: 'lines', linePitch: 18 } as const;
  expect([await standard(start), await standard({ ...start, section: { ...start.section, grid } })]).toEqual([undefined, 'true']);
  const file = (styles = ''): Promise<WordDocument> | WordDocument => flat('<text:p>x</text:p>', { styles, automatic: '<style:page-layout style:name="p1"><style:page-layout-properties style:layout-grid-mode="line" style:layout-grid-base-height="20pt"/></style:page-layout>', masters: '<style:master-page style:name="Standard" style:page-layout-name="p1"/>' });
  const layout = '<style:default-page-layout><style:page-layout-properties style:layout-grid-standard-mode="true"/></style:default-page-layout>';
  expect([await standard(await file()), await standard(await file(layout))]).toEqual(['false', 'true']);
});

test('a style without borders has none of the room that the style it is based on has for its own', async () => {
  const styles = { Boxed: { type: 'paragraph', name: 'Boxed', paragraph: { borderTop: { style: 'single', width: 1, space: 8 } } }, Plain: { type: 'paragraph', name: 'Plain', basedOn: 'Boxed', paragraph: { borderTop: { style: 'none', width: 0 } } } } as const, start = withBody([paragraph('a', { style: 'Plain' })]);
  const back = await again({ ...start, styles: { ...start.styles, ...styles } });
  expect(back.styles['Plain']!.paragraph!.borderTop).toMatchObject({ style: 'none' });
  expect(back.styles['Plain']!.paragraph!.borderTop!.space ?? 0).toBe(0);
});

test('a section with a condition is hidden only if it says that this hides it, and if it was true', async () => {
  const hides = async (attributes: string): Promise<boolean> => (await flat(`<text:section text:name="S" ${attributes}><text:p>a</text:p></text:section>`)).body.blocks.filter(isParagraph).some(({ content }) => content.some(({ text = '', props }) => text === 'a' && props.hidden === true));
  const condition = 'text:condition="ooow:true"', was = 'text:is-hidden="true"';
  expect([await hides('text:display="none"'), await hides(`text:display="condition" ${condition} ${was}`), await hides(`text:display="condition" ${condition}`), await hides(`${condition} ${was}`)]).toEqual([true, true, false, false]);
});

test('what is hidden is on no page, whatever page it asks for', async () => {
  const styles = '<style:style style:name="P" style:family="paragraph" style:master-page-name="First"/>', masters = '<style:master-page style:name="First" style:page-layout-name="p"/><style:master-page style:name="Standard" style:page-layout-name="p"/>';
  const { body } = await flat('<text:section text:name="S" text:display="none"><text:p text:style-name="P">a</text:p></text:section><text:p text:style-name="P">b</text:p>', { automatic: styles, masters });
  expect(body.blocks.filter(isParagraph).map(({ props }) => props.section)).toEqual([undefined, undefined]);
});

test('what is typed into the header of a page is there again, also if something hidden stands before it', async () => {
  const styles = '<style:style style:name="P" style:family="paragraph" style:master-page-name="First"/>', header = '<style:header><text:p>all</text:p></style:header>';
  const masters = `<style:master-page style:name="First" style:page-layout-name="p" style:next-style-name="Standard"/><style:master-page style:name="Standard" style:page-layout-name="p">${header}</style:master-page>`;
  const document = await flat('<text:section text:name="S" text:display="none"><text:p>a</text:p></text:section><text:p text:style-name="P">b</text:p><text:p>c</text:p>', { automatic: styles, masters });
  const { section, headers } = await again({ ...document, headers: { ...document.headers, 'empty:First-header-first': richText('typed') } });
  expect(plainText(headers[section.headers!.first!]!)).toBe('typed');
});

test('a hidden section hides its tables, too', async () => {
  const document = await flat('<text:section text:name="S" text:display="none"><table:table><table:table-column/><table:table-row><table:table-cell><text:p>a</text:p></table:table-cell></table:table-row></table:table></text:section><text:p>b</text:p>');
  const tables = ({ body }: WordDocument) => body.blocks.filter((block) => block.type === 'table') as unknown as Table[];
  expect(tables(document)[0]!.rows[0]!.props.hidden).toBe(true);
  expect(tables(await again(document))).toEqual(tables(document));
});

test('a table needs at least one cell, which may itself be empty', async () => {
  const document = await flat('<text:p>Before</text:p><table:table><table:table-row/></table:table>'
    + '<text:p>Between</text:p><table:table><table:table-column/><table:table-row><table:table-cell/></table:table-row></table:table><text:p>After</text:p>');
  for (const { body } of [document, await again(document)]) {
    expect(body.blocks.map((block) => block.type)).toEqual(['paragraph', 'paragraph', 'table', 'paragraph']);
    const table = body.blocks[2] as Table;
    expect(table.rows).toHaveLength(1);
    expect(table.rows[0]!.cells).toHaveLength(1);
    expect(plainText(table.rows[0]!.cells[0]!.content)).toBe('');
  }
});

test('fields that are there without what they show show what the document says', async () => {
  const document = await flat('<text:user-field-decls><text:user-field-decl office:value-type="string" office:string-value="Acme" text:name="Company"/></text:user-field-decls>'
    + '<text:p><text:user-field-get text:name="Company"/>, <text:user-field-get text:name="Nothing"/>, <text:title/></text:p>');
  expect(plainText(document.body)).toBe('Acme, , ');
  expect(plainText((await again(document)).body)).toBe('Acme, , ');
});

test('a cell that is divided by a table in it makes rows and columns of the table', async () => {
  const cell = (content: string): string => `<table:table-cell>${content}</table:table-cell>`, text = (content: string): string => cell(`<text:p>${content}</text:p>`), row = (...cells: string[]): string => `<table:table-row>${cells.join('')}</table:table-row>`;
  const column = '<table:table-column table:number-columns-repeated="2"/>', part = `<table:table table:is-sub-table="true">${column}${row(text('1'), text('2'))}${row(text('3'), text('4'))}</table:table>`;
  const document = await flat(`<table:table>${column}${row(text('a'), cell(part))}${row(text('b'), text('c'))}</table:table>`), [table] = document.body.blocks as unknown as Table[];
  expect(table!.columns).toEqual([240.95, 120.475, 120.475]);
  expect(table!.rows.map(({ cells }) => cells.map(({ props: { span = 1, merge }, content }) => [plainText(content), span, merge]))).toEqual([
    [['a', 1, 'start'], ['1', 1, undefined], ['2', 1, undefined]], [['', 1, 'continue'], ['3', 1, undefined], ['4', 1, undefined]], [['b', 1, undefined], ['c', 2, undefined]],
  ]);
  expect((await again(document)).body.blocks).toEqual(document.body.blocks);
});

test('a header with a height that is said keeps it, with the gap below it', async () => {
  const automatic = '<style:page-layout style:name="p"><style:page-layout-properties fo:margin="50pt"/><style:header-style><style:header-footer-properties svg:height="40pt" fo:margin-bottom="14pt"/></style:header-style></style:page-layout>';
  const document = await flat('<text:p>b</text:p>', { automatic, masters: '<style:master-page style:name="Standard" style:page-layout-name="p"><style:header><text:p>a</text:p></style:header></style:master-page>' });
  expect(document.section).toMatchObject({ marginTop: -90, headerDistance: 50, headerRoom: { least: 40, gap: 14, exact: true } });
  expect((await again(document)).section).toEqual(document.section);
});

test('a list that names no style has bullets', async () => {
  const document = await flat('<text:list><text:list-item><text:p>a</text:p><text:list><text:list-item><text:p>b</text:p></text:list-item></text:list></text:list-item></text:list>');
  expect(paragraphs(document).map(({ props }) => props.list)).toEqual([{ id: 'List', level: 0 }, { id: 'List', level: 1 }]);
  expect(document.listDefinitions['List']!.levels[1]).toMatchObject({ format: 'bullet', text: '•', paragraph: { indentStart: 54, indentFirst: -18 } });
  expect((await again(document)).listDefinitions).toEqual(document.listDefinitions);
});

test('form controls are drawn, and written as they were', async () => {
  const forms = '<office:forms><form:form form:name="F"><form:checkbox form:id="c1" form:label="Yes" form:current-state="checked"/></form:form></office:forms>'.replaceAll('<office:forms>', '<office:forms xmlns:form="urn:oasis:names:tc:opendocument:xmlns:form:1.0">');
  const document = await flat(`${forms}<text:p>a<draw:control text:anchor-type="as-char" svg:width="80pt" svg:height="12pt" draw:control="c1"/></text:p>`), back = await again(document);
  for (const one of [document, back]) {
    const [{ drawing }] = embedsIn(paragraphs(one)[0]) as [InlineDrawing];
    expect(drawing.type === 'object' && drawing.instead?.text && plainText(drawing.instead.text)).toBe('☒ Yes');
  }
});

test('the text of a shape in a chart has its style in the file of the chart', async () => {
  const drawing = { type: 'shape', id: '2', geometry: { preset: 'rect' }, text: { blocks: [paragraph([text('in it', { bold: true })])] } }, chart = { plots: [{ id: 'a', type: 'pie' }], axes: [], series: [{ plot: 'a', index: 0, values: { values: [1, 2] } }], shapes: [{ from: [0, 0], to: [0.5, 0.5], drawing }] };
  const zip = readZip(await odt.write!(withBody([paragraph([embed({ type: 'drawing', drawing: { type: 'chart', id: '1', frame: { x: 0, y: 0, width: 300, height: 200 }, chart } })])]))), inner = new TextDecoder().decode(zip.get('Object 1/content.xml')!.read());
  const [, style] = /<text:p text:style-name="([^"]*)">(?:<text:span[^>]*>)?in it/.exec(inner)!;
  expect(inner).toContain(`style:name="${style}"`);
});

test('there is one style called Standard, whether the document has a default style or only one that is called Normal', async () => {
  const of = async (styles: WordDocument['styles']): Promise<number> => new TextDecoder().decode(await fodt.write!(withBody([paragraph([text('a')])], { styles }))).split('style:name="Standard" style:family="paragraph"').length - 1;
  const normal = { type: 'paragraph', name: 'Normal' } as const;
  expect([await of({}), await of({ Normal: normal }), await of({ Normal: { ...normal, default: true } })]).toEqual([1, 1, 1]);
});

test('a style of the file that is called Normal, beside Standard, stays another one', async () => {
  const styles = '<style:style style:name="Standard" style:family="paragraph"/><style:style style:name="Normal" style:family="paragraph" style:parent-style-name="Standard"><style:text-properties fo:font-size="20pt"/></style:style><style:style style:name="Hyperlink" style:family="text"/>';
  const document = await flat('<text:p text:style-name="Normal">a</text:p>', { styles }), names = ({ styles: all }: WordDocument): string[] => Object.values(all).map(({ name }) => name);
  expect(names(document)).toEqual(['Normal', 'Normal (2)', 'Hyperlink']);
  const written = new TextDecoder().decode(await fodt.write!(document)), said = [...written.matchAll(/<style:style style:name="(?:Standard|Normal|Hyperlink)"[^>]*>/g)].map(([element]) => /display-name="([^"]*)/.exec(element)?.[1]);
  expect(said).toEqual([undefined, undefined, undefined]);
  expect(names(await fodt.read!(new TextEncoder().encode(written)))).toEqual(names(document));
});

test('two styles of a document that LibreOffice would call alike have two names', async () => {
  const styles: WordDocument['styles'] = { a: { type: 'paragraph', name: 'Normal', default: true }, b: { type: 'paragraph', name: 'Standard' }, c: { type: 'paragraph', name: 'Text body' }, d: { type: 'paragraph', name: 'Body Text' } };
  const written = new TextDecoder().decode(await fodt.write!(withBody([paragraph([text('a')])], { styles })));
  expect([...written.matchAll(/<style:style style:name="([^"]*)"(?: style:display-name="([^"]*)")? style:family="paragraph"/g)].slice(0, 4).map(([, name, shown]) => shown ?? name)).toEqual(['Standard', 'Standard (2)', 'Text body', 'Text body (2)']);
});

test('tab stops count from the indent, the regular ones and those that are set', async () => {
  const styles = '<style:style style:name="Standard" style:family="paragraph"><style:paragraph-properties><style:tab-stops><style:tab-stop style:position="50pt"/></style:tab-stops></style:paragraph-properties></style:style>'
    + '<style:style style:name="In" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:margin-left="20pt"/></style:style>';
  const document = await flat('<text:p text:style-name="In">a</text:p>', { styles }), { settings, styles: read } = document;
  expect([settings.tabsFromIndent, read['In']!.paragraph?.tabs]).toEqual([true, [{ at: 50, align: 'clear' }, { at: 70 }]]);
  const positions = async (indentStart: number, tabsFromIndent = true): Promise<unknown> => {
    const written = new TextDecoder().decode(await fodt.write!({ ...document, settings: { ...settings, tabsFromIndent }, body: { blocks: [paragraph([text('a')], { style: 'In', indentStart })] } }));
    return [...written.matchAll(/style:position="([^"]*)"/g)].map(([, at]) => at);
  };
  expect(await positions(20)).toEqual(['50pt', '50pt']);
  expect(await positions(30)).toEqual(['50pt', '50pt', '40pt']);
  expect(await positions(30, false)).toEqual(['50pt', '70pt']);
});

test('a formula keeps the room beside it, which is that of its frame', async () => {
  const styles = '<style:style style:name="Formula" style:family="graphic"><style:graphic-properties fo:margin-left="6pt" fo:margin-right="4pt"/></style:style>';
  const document = await flat('<text:p>a<draw:frame draw:style-name="Formula" text:anchor-type="as-char"><draw:object><math:math xmlns:math="http://www.w3.org/1998/Math/MathML"><math:mi>x</math:mi></math:math></draw:object></draw:frame></text:p>', { styles });
  const embedOf = ({ body }: WordDocument): unknown => (body.blocks[0] as Paragraph).content[1]!.embed;
  expect(embedOf(document)).toMatchObject({ type: 'math', margin: { left: 6, right: 4 } });
  expect(embedOf(await fodt.read!(await fodt.write!(document)))).toMatchObject({ type: 'math', margin: { left: 6, right: 4 } });
});

test('how far letters are raised goes by the size of the text around them', async () => {
  const styles = '<style:style style:name="Standard" style:family="paragraph"><style:text-properties fo:font-size="20pt"/></style:style>';
  const automatic = '<style:style style:name="T1" style:family="text"><style:text-properties style:text-position="-10% 100%"/></style:style><style:style style:name="T2" style:family="text"><style:text-properties style:text-position="-33% 80%"/></style:style>';
  const { body } = await flat('<text:p><text:span text:style-name="T1">a</text:span><text:span text:style-name="T2">b</text:span></text:p>', { styles, automatic });
  expect((body.blocks[0] as Paragraph).content.map(({ props }) => props)).toEqual([{ raise: -2 }, { raise: -6.6, size: 16 }]);
});

test('text that runs up in a cell is that in a file of Word, too, which has another word for it', async () => {
  const body = '<table:table><table:table-column/><table:table-row><table:table-cell table:style-name="c"><text:p>a</text:p></table:table-cell></table:table-row></table:table>';
  const document = await flat(body, { automatic: '<style:style style:name="c" style:family="table-cell"><style:table-cell-properties style:glyph-orientation-vertical="0"/></style:style>' });
  expect((document.body.blocks[0] as unknown as Table).rows[0]!.cells[0]!.props.direction).toBe('up');
  expect(new TextDecoder().decode(await fodt.write!(document) as Uint8Array)).toMatch(/<style:table-cell-properties [^>]*loext:writing-mode="bt-lr" style:glyph-orientation-vertical="0"/);
});

test('the style Normal of files that Word writes is what paragraphs have without one', async () => {
  const normal = '<style:style style:name="Normal" style:family="paragraph"><style:paragraph-properties fo:margin-top="10pt"/></style:style>', body = '<text:p text:style-name="Normal">a</text:p>';
  const theirs = await flat(body, { styles: normal });
  expect([theirs.styles['Normal'], paragraphs(theirs)[0]!.props.style, theirs.styles['Standard']]).toEqual([{ type: 'paragraph', name: 'Normal', default: true, paragraph: { spaceBefore: 10 } }, undefined, undefined]);
  // Beside Standard it is another.
  const other = await flat(body, { styles: `<style:style style:name="Standard" style:family="paragraph"/>${normal}` });
  expect([other.styles['Normal']?.name, paragraphs(other)[0]!.props.style, other.styles['Standard']?.default]).toEqual(['Normal (2)', 'Normal', true]);
});

test('Hebrew, Arabic and Thai get the marks that Word knows them by', async () => {
  const marks = async (said: string, look = ''): Promise<unknown> => paragraphs(await flat(`<text:p text:style-name="P">${said}</text:p>`, { automatic: `<style:style style:name="P" style:family="paragraph"><style:paragraph-properties ${look}/></style:style>` }))[0]!.content
    .map(({ text: part, props: { rtl, complex } }) => [part, rtl ? 'rtl' : complex ? 'complex' : '']);
  expect(await marks('one (שלום 12 עולם) two')).toEqual([['one (', ''], ['שלום 12 עולם', 'rtl'], [') two', '']]);
  expect(await marks('(שלום) abc 12', 'style:writing-mode="rl-tb"')).toEqual([['(שלום) ', 'rtl'], ['abc 12', '']]);
  expect(await marks('Thai สวัสดี, 5')).toEqual([['Thai ', ''], ['สวัสดี, ', 'complex'], ['5', '']]);
  expect(await marks('plain')).toEqual([['plain', '']]);
});

test('numbers of lines say how far from the text they are, without which LibreOffice shows none', async () => {
  const distance = async (section: Partial<SectionProps>): Promise<number | undefined> => (await again(withBody([paragraph('a')], { section: { ...createDocument([]).section, ...section } }))).section.lineNumbers?.distance;
  const lineNumbers = { every: 1, restart: 'continuous' } as const;
  expect([await distance({ lineNumbers }), await distance({ lineNumbers: { ...lineNumbers, distance: 0 } }), await distance({ lineNumbers, columns: { count: 2, gap: 20 } }), await distance({ lineNumbers: { ...lineNumbers, distance: 30 } })])
    .toEqual([18, 18, 9, 30]);
});
