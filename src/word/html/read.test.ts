import { expect, test } from 'vitest';
import { isParagraph, type Paragraph, type RichText } from '../../core/text/text.ts';
import type { InlineDrawing, Note, Ruby, Table, WordDocument } from '../model.ts';
import { labelsOf, resolveParagraph, resolveRun } from '../resolve/index.ts';
import { read } from './read.ts';

const DOT = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const paragraphs = ({ blocks }: RichText): Paragraph[] => blocks.filter(isParagraph);
const textOf = ({ content }: Paragraph): string => content.map(({ text, embed }) => text ?? `<${embed!.type}>`).join('');
const texts = (source: string): string[] => paragraphs(read(source).body).map(textOf);
const first = (source: string): Paragraph => paragraphs(read(source).body)[0]!;
const tableIn = ({ body }: WordDocument): Table => body.blocks.find(({ type }) => type === 'table') as unknown as Table;
const cells = (table: Table): string[][] => table.rows.map((row) => row.cells.map(({ props: { span, merge }, content }) => `${paragraphs(content).map(textOf).join('/')}${span ? `:${span}` : ''}${merge === 'continue' ? '^' : ''}`));
const signs = (source: string): (string | undefined)[] => { const document = read(source), labels = labelsOf(document, document.body).paragraphs; return document.body.blocks.map((_, i) => labels.get(i)?.text); };

// ---- text ----

test('white space that only shapes the source is not text', () => {
  expect(texts('<p>  a\n  b <b> c </b> d </p>\n<p>e<br> f<br></p>')).toEqual(['a b c d', 'e\vf']);
  expect(texts('<div>a</div> <div><br></div><p></p><p>&nbsp;</p>b')).toEqual(['a', '', '', 'b']);
});

test('preformatted text keeps its lines, each a paragraph', () => {
  const [one, two] = paragraphs(read('<pre>\na\n  b\n</pre>').body);
  expect([textOf(one!), textOf(two!)]).toEqual(['a', '  b']);
  expect(one!.props.style).toBe('HTMLPreformatted');
  expect(one!.content[0]!.props).toEqual({});
});

test('formatting that a style has already is not said again', () => {
  const { content, props } = first('<h1>a <i>b</i></h1>');
  expect(props).toEqual({ style: 'Heading1' });
  expect(content.map(({ props }) => props)).toEqual([{}, { italic: true, italicComplex: true }]);
});

test('what the page says of itself is its usual style', () => {
  const document = read('<style>body { font: 14px/1.5 Arial } p { margin: 0 0 8px }</style><p>a');
  expect(document.styles['Normal']!.character).toMatchObject({ font: { latin: 'Arial' }, size: 10.5 });
  expect(document.styles['Normal']!.paragraph).toEqual({ lineSpacing: { multiple: 1.25 } });
  expect(paragraphs(document.body)[0]).toEqual({ type: 'paragraph', props: { spaceAfter: 6 }, content: [{ text: 'a', props: {} }] });
});

test('colors, sizes and lines of CSS', () => {
  const [{ props } = { props: {} }] = first('<p><span style="color:rgb(255,0,0);font-size:20px;text-decoration:underline wavy blue;background:yellow;letter-spacing:1pt;vertical-align:super">a</span>').content;
  expect(props).toEqual({ color: { rgb: 'FF0000' }, size: 15, sizeComplex: 15, underline: 'wave', underlineColor: { rgb: '0000FF' }, highlight: { rgb: 'FFFF00' }, spacing: 1, script: 'super' });
});

test('a link has its style, even in red text', () => {
  const { content } = first('<p style="color:red">a <a href="b.html" title="t">b</a>');
  expect(content[1]!.props).toEqual({ style: 'Hyperlink', link: { url: 'b.html', tooltip: 't' } });
  expect(first('<base href="https://a.org/x/"><p><a href="../b">b</a>').content[0]!.props.link).toEqual({ url: 'https://a.org/b' });
  // What would run something leads nowhere, and looks as it did.
  expect(['javascript:void(0)', ' Java\nscript:x', '', '#'].map((href) => first(`<p><a href="${href}">b</a>`).content[0]!.props)).toEqual([{ style: 'Hyperlink' }, { style: 'Hyperlink' }, {}, { style: 'Hyperlink', link: { anchor: '_top' } }]);
  // A text has one style: that of the code does not take the look of the link away.
  expect(first('<p><a href="b">b<code>c</code></a>').content[1]!.props).toMatchObject({ style: 'HTMLCode', underline: 'single', color: expect.anything(), link: { url: 'b' } });
});

test('places that links lead to are bookmarks', () => {
  const [one, two] = paragraphs(read('<p><a href="#x">a</a><h2 id="x">b</h2><p id="y">c').body);
  expect(one!.content[0]!.props.link).toEqual({ anchor: 'x' });
  expect(two!.content.map(({ embed, text }) => embed?.type ?? text)).toEqual(['bookmarkStart', 'bookmarkEnd', 'b']);
});

test('the caption of a table is centered, that of a figure is not', () => {
  expect(first('<table><caption>a</caption><tr><td>b</table>').props).toMatchObject({ style: 'Caption', align: 'center' });
  const { props, content } = paragraphs(read('<figure><img src="data:image/png;base64,AAAA"><figcaption>b</figcaption></figure>').body).at(-1)!;
  expect([props.style, props.align, content[0]!.text]).toEqual(['Caption', undefined, 'b']);
});

test('white is a color where something around has another', () => {
  const { rows } = tableIn(read('<table><tr bgcolor=red><td bgcolor=white>a<td>b</table>'));
  expect(rows[0]!.cells.map(({ props }) => props.shading)).toEqual([{ fill: { rgb: 'FFFFFF' } }, { fill: { rgb: 'FF0000' } }]);
  const page = (style: string): unknown => read(`<style>${style}</style><p>a`).background;
  expect(['html {background: gray} body {background: white}', 'html {background: gray}', 'html {background: gray} body {background: transparent}', 'body {background: white}'].map(page)).toEqual([undefined, { rgb: '808080' }, { rgb: '808080' }, undefined]);
});

test('Word: borders stand outside of the text, and what begins at the margin does so against its style', () => {
  const page = (body: string): Paragraph => first(`<html xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta name=ProgId content=Word.Document><style>p.MsoListParagraph {mso-style-name:"List Paragraph"; margin-left:36.0pt}</style></head><body>${body}`);
  const { props } = page("<div style='mso-element:para-border-div;border:solid windowtext 1.0pt;padding:1.0pt 4.0pt 1.0pt 4.0pt;margin-left:18.0pt'><p class=MsoNormal style='border:none;mso-border-alt:solid windowtext .5pt;padding:0cm;mso-padding-alt:1.0pt 4.0pt 1.0pt 4.0pt'>a");
  expect([props.indentStart, props.indentEnd, props.borderStart]).toEqual([18, undefined, { style: 'single', width: 0.5, space: 4 }]);
  expect(page("<p class=MsoListParagraph style='margin-left:0cm'>a").props).toEqual({ style: 'ListParagraph', indentStart: 0 });
  const columns = (before: string): unknown => tableIn(read(`${before}<table><tr><td width=100 style='width:75.0pt;padding:0cm 5.4pt 0cm 5.4pt'>a<td style='width:50.0pt;padding:0cm'>b</table>`)).columns;
  expect([columns('<html xmlns:w="urn:schemas-microsoft-com:office:word"><meta name=ProgId content=Word.Document>'), columns('')]).toEqual([[75, 50], [85.8, 50]]);
});

test('misnested elements and hidden ones', () => {
  expect(texts('<p>a<b>b<i>c</b>d</i>e<script>x</script><span hidden>y</span><span style="display:none">z</span>')).toEqual(['abcde']);
});

// ---- paragraphs ----

test('margins that meet are the larger one, not their sum', () => {
  const [, two] = paragraphs(read('<p style="margin:0 0 10pt">a<p style="margin:16pt 0 0">b').body);
  expect(two!.props.spaceBefore).toBe(6);
});

test('what is around paragraphs is on each of them', () => {
  const [one, two] = paragraphs(read('<div style="border:1px solid red;padding:4pt;margin-left:20pt"><div>a</div><div>b</div></div>').body);
  expect(one!.props).toMatchObject({ indentStart: 24.75, borderTop: { style: 'single', width: 0.75, color: { rgb: 'FF0000' }, space: 4 } });
  expect(two!.props).toEqual(one!.props);
});

test('a line across the page is a paragraph with a border', () => {
  expect(read('a<hr>b').body.blocks[1]).toMatchObject({ content: [], props: { borderBottom: { style: 'single' } } });
});

test('page breaks', () => {
  const [, two, three] = paragraphs(read('<p>a<p style="page-break-before:always">b<div style="break-after:page">c</div>d').body);
  expect([two!.props.pageBreakBefore, three!.props.pageBreakBefore]).toEqual([true, undefined]);
  expect(paragraphs(read('<div style="break-after:page">c</div>d').body)[1]!.props.pageBreakBefore).toBe(true);
});

test('text from right to left', () => {
  expect(first('<p dir="rtl" style="text-align:left">a').props).toMatchObject({ rtl: true, align: 'end' });
});

// ---- lists ----

test('lists count, start where they say, and begin again within an item', () => {
  expect(signs('<ol start="3"><li>a<ol type="a"><li>b<li>c</ol><li>d<ol type="a"><li>e</ol><li value="9">f</ol>')).toEqual(['3.', 'a.', 'b.', '4.', 'a.', '9.']);
  expect(signs('<ul><li>a<ul><li>b</ul></ul><ul><li>c</ul>')).toEqual(['\uf0b7', 'o', '\uf0b7']);
  expect(signs('<ol reversed><li>a<li>b</ol>')).toEqual(['2.', '1.']);
});

test('an item has its number once, and even if it is empty', () => {
  expect(signs('<ol><li><p>a<p>b<li><li>c</ol>')).toEqual(['1.', undefined, '2.', '3.']);
  const [, two] = paragraphs(read('<ol><li><p>a<p>b</ol>').body);
  expect(two!.props.indentStart).toBe(36);
});

test('a list is as far in as the page says, with the numbers that it says', () => {
  const document = read('<ol style="padding-left:20pt;list-style-type:\'1) \'"><li>a<ol style="padding-left:30pt"><li style="list-style-type:\'1.a. \'">b</ol></ol>'), labels = labelsOf(document, document.body).paragraphs;
  expect([labels.get(0)!.text, labels.get(1)!.text]).toEqual(['1)', '1.a.']);
  expect(paragraphs(document.body).map(({ props }) => resolveParagraph(document, props).props.indentStart)).toEqual([20, 50]);
  expect(signs('<ol start="2"><li style="list-style-type:\'4.2 \'">a<li style="list-style-type:\'4.3 \'">b</ol>')).toEqual(['4.2', '4.3']);
  const [little, none] = ['14pt', '0'].map((by) => { const page = read(`<ul style="padding-left:${by}"><li>a</ul>`), { props } = paragraphs(page.body)[0]!; return resolveParagraph(page, props).props; });
  expect([little, none]).toMatchObject([{ indentStart: 14, indentFirst: -14 }, { indentStart: 18, indentFirst: -18 }]);
});

test('the numbers of a list are known by how they are written', () => {
  const sign = (text: string): string | undefined => signs(`<ol><li style="list-style-type:'${text} '">a<li>b</ol>`)[1];
  expect(['(1)', 'c.', 'v.', 'IV.', 'Article 1.', 'Step 1:', '第１章', '第一章', '①', '1st', 'First', 'б)', '3.1', 'Note'].map(sign)).toEqual(
    ['(2)', 'b.', 'ii.', 'II.', 'Article 2.', 'Step 2:', '第２章', '第二章', '②', '2nd', 'Second', 'б)', '3.2', 'Note']);
  // Which of them counts is what the list says.
  expect(signs('<ol start="23"><li style="list-style-type:\'23C \'">a<li>b</ol>')).toEqual(['23C', '24C']);
  expect(signs('<ol start="6"><li style="list-style-type:\'52-06 \'">a<li>b</ol>')).toEqual(['52-06', '52-07']);
});

test('a block can be out of its place, though not out of sight', () => {
  const start = (source: string): number | undefined => paragraphs(read(source).body)[0]!.props.indentStart;
  expect(['<p style="margin-left:-20pt">a', '<div style="padding-left:15px"><p style="margin-left:-15px">a', '<p style="margin-left:-9999px">a'].map((source) => start(source) || 0)).toEqual([-20, 0, 0]);
});

test('a quotation is as far in as it says, also not at all', () => {
  const start = (source: string): number | undefined => { const page = read(source); return resolveParagraph(page, paragraphs(page.body)[0]!.props).props.indentStart; };
  expect(['<blockquote><p>a', '<blockquote style="margin:0"><p>a', '<blockquote style="margin:0 10pt"><p>a'].map(start)).toEqual([30, 0, 10]);
});

test('a list without signs is only text', () => {
  expect(read('<ul style="list-style:none;padding:0"><li>a<li>b</ul>').lists).toEqual({});
});

// ---- tables ----

test('cells that span others', () => {
  const table = tableIn(read('<table><tr><td rowspan=2>a<td colspan=2>b<tr><td>c<td>d</table>'));
  expect(cells(table)).toEqual([['a', 'b:2'], ['^', 'c', 'd']]);
  expect(table.columns.length).toBe(3);
});

test('a table that has more rows and columns than cells', () => {
  expect(cells(tableIn(read('<table><tr><td rowspan=9 colspan=1000>a<tr></table>')))[0]).toEqual(['a:63']);
  expect(tableIn(read('<table><tr><td>a<td>b<tr><td>c</table>')).rows[1]!.props.columnsAfter).toBe(1);
});

test('lines and room that all cells have are the table\'s', () => {
  const table = tableIn(read('<style>td { border: 1px solid #ccc; padding: 4px 8px } table { border-collapse: collapse }</style><table width=400><tr><td>a<td>b</table>')), line = { style: 'single', width: 0.75, color: { rgb: 'CCCCCC' } };
  expect(table.props).toMatchObject({ width: 300, borders: { top: line, insideVertical: line }, cellMargins: { top: 3, start: 6 } });
  expect(table.rows[0]!.cells[0]!.props).toEqual({ verticalAlign: 'center' });
  const outer = tableIn(read('<table border="1" style="border-collapse:collapse;border:none"><tr><td>a<td>b</table>')).props.borders!;
  expect([outer.top, outer.end, outer.insideVertical].map((side) => side?.style)).toEqual(['single', 'single', 'single']);
});

test('columns are as wide as they say, and else share by their text', () => {
  expect(tableIn(read('<table width=400><col width=100><tr><td>a<td>b</table>')).columns).toEqual([75, 225]);
  const [narrow, wide] = tableIn(read(`<table width=400><tr><td>a<td>${'word '.repeat(20)}</table>`)).columns;
  expect(narrow! < wide!).toBe(true);
});

test('two tables one after the other stay two', () => {
  expect(read('<table><tr><td>a</table><table><tr><td>b</table>').body.blocks.map(({ type }) => type)).toEqual(['table', 'paragraph', 'table', 'paragraph']);
});

// ---- pictures and others ----

test('pictures come with the page, or are only their address', () => {
  const document = read(`<img src="${DOT}" width=20 alt="dot"><img src="${DOT}"><img src="https://a.org/b.png">`), drawings = paragraphs(document.body)[0]!.content.map(({ embed }) => (embed as InlineDrawing).drawing);
  expect(Object.keys(document.media)).toEqual(['image1']);
  expect(drawings[0]).toMatchObject({ type: 'picture', description: 'dot', frame: { width: 15, height: 15 }, image: { media: 'image1' } });
  expect(drawings[1]!.frame).toMatchObject({ width: 0.75, height: 0.75 });
  expect(drawings[2]).toMatchObject({ image: { url: 'https://a.org/b.png' } });
});

test('a floating picture has the text beside it', () => {
  expect(first(`<p><img src="${DOT}" style="float:right;margin:4pt">a`).content[0]!.embed).toMatchObject({ anchor: { x: { align: 'right' }, wrap: 'square' }, margin: { top: 4, left: 4 } });
});

test('ruby, formulas and check boxes', () => {
  const { content } = first('<p><ruby>漢<rp>(</rp><rt>kan</rt><rp>)</rp></ruby><math><mi>x</mi></math><input type=checkbox checked> a'), ruby = content[0]!.embed as Ruby;
  expect([ruby.base, ruby.text].map((text) => textOf(paragraphs(text)[0]!))).toEqual(['漢', 'kan']);
  expect(content[1]!.embed).toMatchObject({ type: 'math' });
  expect(content[2]!.text).toBe('☒ a');
});

test('notes of the web', () => {
  const { content } = first('<p>a<sup><a href="#fn1" id="r1">1</a></sup><section class="footnotes"><ol><li id="fn1"><p>note <a href="#r1">↩</a></ol></section>'), note = content[1]!.embed as Note;
  expect(note.type).toBe('footnote');
  expect(paragraphs(note.content).map(textOf)).toEqual(['<noteMark> note']);
});

// ---- from programs ----

const word = (body: string, style = ''): string => `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><style><!--
p.MsoNormal, li.MsoNormal { margin:0in 0in 8.0pt; line-height:107%; font-size:11.0pt; font-family:"Calibri",sans-serif; }
p.MsoListParagraph { mso-style-priority:34; margin:0in 0in 8.0pt .5in; line-height:107%; font-size:11.0pt; font-family:"Calibri",sans-serif; }
p.Own { mso-style-name:"My Own"; mso-style-parent:Normal; margin:0in; font-size:14.0pt; color:red; }
${style}--></style></head><body lang=EN-US>${body}</body></html>`;

test('Word: styles, tabs and spaces', () => {
  const document = read(word('<p class=MsoNormal>a<span style="mso-tab-count:2">      </span>b<span style="mso-spacerun:yes">&nbsp;  </span>c<o:p></o:p></p><p class=Own>d</p><p class=MsoNormal><o:p>&nbsp;</o:p></p>')), [one, two, three] = paragraphs(document.body);
  expect(textOf(one!)).toBe('a\t\tb   c');
  expect(textOf(paragraphs(read(word('<p>a<span style="mso-tab-count:-1"> </span>b</p>')).body)[0]!)).toBe('a\tb');
  expect([one!.props, two!.props, three!.props]).toEqual([{}, { style: 'MyOwn' }, {}]);
  expect(read(word('<p class=MsoListParagraph>a</p>', 'p.MsoListParagraph { mso-style-name:"List Paragraph\\,Bullet point\\,Tiret"; }')).styles['ListParagraph']!.name).toBe('List Paragraph');
  expect(document.styles['MyOwn']).toMatchObject({ name: 'My Own', character: { size: 14, color: { rgb: 'FF0000' } } });
  expect(resolveRun(document, {}, resolveParagraph(document, {})).props).toMatchObject({ size: 11, font: { latin: 'Calibri' } });
  expect(three!.content).toEqual([]);
});

test('Word: what its styles say goes for paragraphs without space between, and lines are kept together', () => {
  const document = read(`<html xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta name=ProgId content=Word.Document><style>p.MsoListParagraph {mso-style-name:"List Paragraph"; margin-bottom:8.0pt; mso-add-space:auto}
    p.MsoListParagraphCxSpFirst {mso-style-name:"List Paragraph"; mso-style-type:export-only; margin-bottom:0cm; mso-add-space:auto}</style></head><body><p class=MsoListParagraphCxSpFirst style='mso-add-space:auto;mso-pagination:widow-orphan lines-together'><span lang=PL>a</span><span lang=EN-GB>b`);
  const { props, content } = paragraphs(document.body)[0]!;
  expect([props, document.styles.ListParagraph?.paragraph]).toEqual([{ style: 'ListParagraph', keepLines: true }, { spaceAfter: 8, contextualSpacing: true }]);
  expect(content.map(({ props }) => props.language)).toEqual(['pl-PL', 'en-GB']);
});

test('Word: lists, whose signs are text for others', () => {
  const list = '@list l0:level1 { mso-level-number-format:bullet; mso-level-text:\\F0B7; text-indent:-.25in; font-family:Symbol; } @list l1:level1 { mso-level-text:"%1\\)"; margin-left:.75in; text-indent:-.25in; }';
  const item = (use: string, sign: string, text: string): string => `<p class=MsoListParagraph style='text-indent:-.25in;mso-list:${use}'><![if !supportLists]><span style='mso-list:Ignore'>${sign}<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp; </span></span><![endif]>${text}</p>`;
  const source = word(item('l0 level1 lfo1', '·', 'a') + item('l1 level1 lfo2', '1)', 'b') + item('l1 level1 lfo2', '2)', 'c'), list);
  expect(texts(source)).toEqual(['a', 'b', 'c']);
  expect(signs(source)).toEqual(['\uf0b7', '1)', '2)']);
  // Without the definitions, the signs say what kind of list it is.
  expect(signs(word(item('l0 level1 lfo1', 'b.', 'a')))).toEqual(['b.']);
});

test('Word: numbers are those that were seen, though only a part of the list was copied or it began anew', () => {
  const list = '@list l0:level1 { mso-level-text:"%1\\."; } @list l0:level2 { mso-level-text:"%1\\.%2"; }';
  const all = (items: string, sheet = list) => signs(word(items.split(' ').map((sign) => `<p style='mso-list:l0 level${sign.split('.').filter(Boolean).length} lfo1'><span style='mso-list:Ignore'>${sign}<span>&nbsp; </span></span>a</p>`).join(''), sheet));
  for (const signs of ['3. 4. 5.', '2.3 2.4 3. 3.1', '1. 2. 1. 2.', '1. 1.1 2. 2.4 2.5 3. 3.1']) {
    expect(all(signs)).toEqual(signs.split(' '));
    expect(all(signs, '')).toEqual(signs.split(' '));
  }
  expect(all('4.2.1 4.2.2 4.3', '')).toEqual(['4.2.1', '4.2.2', '4.3']);
  expect(signs(word('<ol start=3><li style="mso-list:l0 level1 lfo1">a</li><li style="mso-list:l0 level1 lfo1">b</li></ol>'))).toEqual(['3.', '4.']);
});

test('Word: a number has the color that it had, and bullets without their fonts are what they are in them', () => {
  const [one] = paragraphs(read(word("<p style='mso-list:l0 level1 lfo1'><b><span style='color:#C00000'><span style='mso-list:Ignore'>1.</span></span></b><span style='color:#C00000'>a</span></p>")).body);
  expect(one!.mark).toMatchObject({ color: { rgb: 'C00000' }, bold: true });
  const levels = Object.values(read(word("<p style='mso-list:l0 level3 lfo1'><span style='mso-list:Ignore'>§</span>a</p>")).listDefinitions)[0]!.levels;
  expect(levels[2]).toMatchObject({ text: '\uf0a7', character: { font: { latin: 'Wingdings' } } });
});

test('Word: items of lists at the margin, and signs that are set to the right, of which it says twice where the first line begins', () => {
  const style = 'p.MsoListParagraph { mso-style-name:"List Paragraph"; margin-left:36.0pt; } @list l0:level1 { mso-level-number-format:roman-lower; mso-level-number-position:right; margin-left:36.0pt; text-indent:-9.0pt; }';
  const item = (look: string): string => `<p class=MsoListParagraph style='${look};mso-list:l0 level1 lfo1'><![if !supportLists]><span style='mso-list:Ignore'>i.</span><![endif]>a</p>`;
  const document = read(word(item('margin-left:0cm;text-indent:-18.0pt') + item('margin-left:108.0pt;text-indent:-108.0pt;mso-text-indent-alt:-9.0pt'), style));
  const places = paragraphs(document.body).map((paragraph) => { const { props } = resolveParagraph(document, paragraph.props); return [props.indentStart ?? 0, props.indentFirst]; });
  expect(places).toEqual([[0, -18], [108, -9]]);
});

test('Word: fields, tracked changes and notes', () => {
  const document = read(word(`<p class=MsoNormal>a<!--[if supportFields]><span style='mso-element:field-begin'></span> PAGE <span style='mso-element:field-separator'></span><![endif]-->3<!--[if supportFields]><span style='mso-element:field-end'></span><![endif]--><ins cite="mailto:Ann" datetime="2020-02-03T10:11">b</ins><a style='mso-footnote-id:ftn1' href="#_ftn1" name="_ftnref1">[1]</a></p>
<div style='mso-element:footnote-list'><div style='mso-element:footnote' id=ftn1><p class=MsoFootnoteText><a style='mso-footnote-id:ftn1' href="#_ftnref1">[1]</a> note</p></div></div>`));
  const [{ content } = { content: [] }, ...rest] = paragraphs(document.body);
  expect(rest).toEqual([]);
  expect(content.map(({ text, embed }) => text ?? embed!.type)).toEqual(['a', 'fieldStart', '3', 'fieldEnd', 'b', 'footnote']);
  expect(content[1]!.embed).toMatchObject({ instruction: 'PAGE' });
  expect(content[4]!.props.inserted).toEqual({ author: 'Ann', date: '2020-02-03T10:11:00Z' });
  expect(paragraphs((content[5]!.embed as Note).content).map(textOf)).toEqual(['<noteMark> note']);
});

test('Word: sections, with headers from the page', () => {
  const style = '@page S1 { size:8.5in 11.0in; margin:1.0in 1.0in 1.0in 1.0in; mso-header:h1; } @page S2 { size:11.0in 8.5in; mso-page-orientation:landscape; mso-columns:2 even .5in; } div.S1 { page:S1; } div.S2 { page:S2; }';
  const document = read(word("<div class=S1><p class=MsoNormal>a</p></div><br clear=all style='page-break-before:always;mso-break-type:section-break'><div class=S2><p class=MsoNormal>b</p></div><div style='mso-element:header' id=h1><p class=MsoNormal>top</p></div>", style)), [one, two] = paragraphs(document.body);
  expect(paragraphs(document.body).map(textOf)).toEqual(['a', 'b']);
  expect(one!.props.section).toMatchObject({ width: 612, headers: { default: 'h1' } });
  expect(two!.props.section).toBeUndefined();
  expect(document.section).toMatchObject({ width: 792, height: 612, landscape: true, columns: { count: 2, gap: 36 } });
  expect(paragraphs(document.headers['h1']!).map(textOf)).toEqual(['top']);
});

// Each item is in a list of its own there, and what it belongs to is said beside that.
const webItem = (level: number, position: number, format: number, text: string): string => `<div><ol start="${position}" style="margin:0"><li data-listid="3" data-aria-level="${level}" data-aria-posinset="${position}" style="margin:0 0 0 ${24 * level}px"
  data-list-defn-props="{&quot;335552541&quot;:0,&quot;335559683&quot;:${level - 1},&quot;335559685&quot;:${720 * level},&quot;335559991&quot;:360,&quot;469769242&quot;:[65533,${format},46],&quot;469777803&quot;:&quot;left&quot;,&quot;469777804&quot;:&quot;%${level}.&quot;}"
  ><p style="margin:0"><span>${text}</span><span data-ccp-props="{&quot;201341983&quot;:0,&quot;335559739&quot;:160,&quot;335559740&quot;:276}">&nbsp;</span></p></li></ol></div>`;

test('Word on the web: lists that are taken apart, and what is said of a paragraph at its end', () => {
  const source = webItem(1, 3, 0, 'a') + webItem(2, 1, 4, 'b') + webItem(2, 2, 4, 'c') + webItem(1, 4, 0, 'd'), document = read(source), all = paragraphs(document.body);
  expect(signs(source)).toEqual(['3.', 'a.', 'b.', '4.']);
  expect(all.map(textOf)).toEqual(['a', 'b', 'c', 'd']);
  expect(new Set(all.map(({ props }) => props.list!.id)).size).toBe(1);
  expect(all[0]!.props).toMatchObject({ spaceAfter: 8, lineSpacing: { multiple: 1.15 } });
  expect(resolveParagraph(document, all[1]!.props, labelsOf(document, document.body).paragraphs.get(1)?.level).props).toMatchObject({ indentStart: 72, indentFirst: -18 });
  expect(first('<p role="heading" aria-level="2">x</p>').props.style).toBe('Heading2');
});

test('items without a list have a bullet, as in browsers', () => {
  expect(signs('<div><li>a</li> <li>b</li>c</div>')).toEqual(['\uf0b7', '\uf0b7', undefined]);
});

test('chats: a formula once, and code without the bar above it', () => {
  const { body } = read('<p>so <span class="katex"><span class="katex-mathml"><math><semantics><mi>a</mi><annotation encoding="application/x-tex">a</annotation></semantics></math></span><span class="katex-html" aria-hidden="true"><span>a</span></span></span></p>'
    + '<pre><div><div>python</div><button>Copy</button><div><code>x = 1\ny</code></div></div></pre><p><mjx-container><svg></svg><mjx-assistive-mml><math><mi>b</mi></math></mjx-assistive-mml></mjx-container> <span class="math inline">\\(c^2\\)</span>');
  expect(paragraphs(body).map(textOf)).toEqual(['so <math>', 'x = 1', 'y', '<math> <math>']);
});

test('links have the color that the page has for them', () => {
  expect(first('<body link="#0563C1"><p><a href="b">x</a>').content[0]!.props.color).toEqual({ rgb: '0563C1' });
  expect(paragraphs(read('<a href=" java&#10;script:x()">a</a><a href="data:text/html,x">b</a>').body)[0]!.content.map(({ props }) => props.link)).toEqual([undefined]);
});

test('Google Docs: a bold element around everything that is not bold', () => {
  const [one, , three, four] = paragraphs(read('<meta charset="utf-8"><b style="font-weight:normal" id="docs-internal-guid-1"><p style="margin-top:0pt;margin-bottom:0pt"><span style="font-weight:400;white-space:pre-wrap">a  b </span></p><br><ul style="margin-top:0;margin-bottom:0"><li style="list-style-type:disc"><p style="margin-top:0pt;margin-bottom:0pt">c</p></li><ul><li style="list-style-type:circle;margin-left: 36pt"><p style="margin-top:0pt;margin-bottom:0pt">d</p></li></ul></ul></b><br class="Apple-interchange-newline">').body);
  expect(one!.content).toEqual([{ text: 'a  b ', props: {} }]);
  expect([three!.props, four!.props]).toEqual([{ list: { id: '1', level: 0 } }, { list: { id: '1', level: 1 } }]);
});

test('an item with nothing in it but the end of a line is empty', () => {
  expect(paragraphs(read('<ul><li>a</li><li><br></li></ul>').body).map(textOf)).toEqual(['a', '']);
});

test('a number looks like its item, and an empty line is as high as its letters would be', () => {
  const [item, , empty] = paragraphs(read('<ol><li style="font-size:20pt;color:red"><p><span style="color:blue">a</span></p></li></ol><p>b</p><p style="font-size:20pt"><br></p>').body);
  expect(item!.mark).toEqual({ size: 20, sizeComplex: 20, color: { rgb: 'FF0000' } });
  expect(empty).toMatchObject({ content: [], mark: { size: 20, sizeComplex: 20 } });
});

test('PowerPoint: signs of lists, which it has as text', () => {
  const item = (kind: string, sign: string, text: string): string => `<div style='margin-left:.5in;text-indent:-.5in;mso-line-break-override:none'><span style='font-size:7.0pt'><span style='mso-special-format:${kind}'>${sign}</span></span><span>${text}</span></div>`;
  const number = '"numbullet7\\,1";font-family:+mj-lt', source = item('bullet;font-family:Wingdings', '§', 'a') + item(number, 'I.', 'b') + item(number, 'II.', 'c') + item('bullet;font-family:Wingdings', '§', 'd') + item(number, 'I.', 'e') + item('"numbullet6\\,6"', 'vi.', 'f');
  expect(texts(source)).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
  expect(signs(source)).toEqual(['\uf0a7', 'I.', 'II.', '\uf0a7', 'I.', 'vi.']);
  expect(Object.values(read(source).listDefinitions).map(({ levels }) => levels[0]!.character?.size)).toEqual([7, 7, 7, 7]);
});

test('LibreOffice: notes', () => {
  const { content } = first('<p>a<a class="sdfootnoteanc" name="sdfootnote1anc" href="#sdfootnote1sym"><sup>1</sup></a></p><div id="sdfootnote1"><p class="sdfootnote"><a class="sdfootnotesym" name="sdfootnote1sym" href="#sdfootnote1anc">1</a>note</p></div>');
  expect(paragraphs((content[1]!.embed as Note).content).map(textOf)).toEqual(['<noteMark>note']);
});

test('a table takes nothing of what is around it in a page without a doctype', () => {
  const page = (before: string, start = ''): unknown[] => {
    const document = read(`${before}<html><body style="font-size:9pt">${start}<div align=center><b><table><tr><td>a</table>`), table = tableIn(document), paragraph = paragraphs(table.rows[0]!.cells[0]!.content)[0]!;
    const around = resolveParagraph(document, paragraph.props), { size, bold } = resolveRun(document, paragraph.content[0]!.props, around).props;
    return [table.props.align, around.props.align ?? 'start', size, bold ?? false];
  };
  expect(page('')).toEqual(['center', 'start', 12, false]);
  expect(page('<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 3.2//EN">')).toEqual(page(''));
  expect(page('<!DOCTYPE html>')).toEqual(['center', 'start', 9, true]);
  expect(page('', '<!--StartFragment-->')).toEqual(['center', 'start', 9, true]); // the clipboard's, of any page
});

test('what moves blocks aside moves the tables in it, what only aligns text does not', () => {
  const at = (before: string): unknown => tableIn(read(`<!DOCTYPE html>${before}<table><tr><td>a</table>`)).props.align;
  expect(['<center><font size=2>', '<div align=center><div>', '<div align=right>', '<div align=middle>', '<div style="text-align:-webkit-center"><p></p>'].map(at)).toEqual(['center', 'center', 'end', 'center', 'center']);
  expect(['<div style="text-align:center">', '<div align=center style="text-align:left">', '<center><div style="text-align:left">', '<div align=justify>'].map(at)).toEqual([undefined, undefined, undefined, undefined]);
  // What is in the table begins anew then.
  const inside = (before: string): unknown => paragraphs(tableIn(read(`<!DOCTYPE html>${before}<table><tr><td>a</table>`)).rows[0]!.cells[0]!.content)[0]!.props.align;
  expect(['<center>', '<div align=right><b>', '<div style="text-align:center">', '<table align=center><tr align=center><td>'].map(inside)).toEqual([undefined, undefined, 'center', undefined]);
});

test('an archive has its pictures with it', () => {
  const mail = ['MIME-Version: 1.0', 'Content-Type: multipart/related; boundary="b"', '', '--b', 'Content-Type: text/html; charset="utf-8"', 'Content-Location: file:///C:/a.htm', '', '<p>a<img src="a_files/1.png">', '--b', 'Content-Type: image/png', 'Content-Transfer-Encoding: base64', 'Content-Location: file:///C:/a_files/1.png', '', DOT.slice(22), '--b--', ''].join('\r\n');
  const document = read(new TextEncoder().encode(mail));
  expect(texts('')).toEqual(['']);
  expect(Object.values(document.media).map(({ type }) => type)).toEqual(['image/png']);
});

test('indents that are columns of a page are left out, those of a hanging line are not', () => {
  const looks = (style: string): unknown => first(`<p style="${style}">a`).props;
  expect(looks('margin:0 0 0 400pt')).toEqual({});
  expect(looks('margin:0 0 0 400pt;text-indent:-390pt')).toEqual({ indentStart: 400, indentFirst: -390 });
  expect(looks('margin:0 0 0 460pt;text-indent:-20pt')).toEqual({});
});

test('what is damaged or nested without end is read in time', () => {
  const start = process.threadCpuUsage(); // not the time that passes, for others may be at work
  for (const source of ['', '<', '<table><tr>', '<ul>'.repeat(3000), '<div>'.repeat(5000), '<table><tr><td>'.repeat(300), '<b>'.repeat(3000), '<p>a'.repeat(5000), '<li>'.repeat(2000)]) expect(read(`${source}x`).body.blocks.length).toBeGreaterThan(0);
  expect(process.threadCpuUsage(start).user / 1000).toBeLessThan(8000);
});

// ---- what is pasted ----

test('a break at the end of a line is no line, wherever it stands', () => {
  expect(texts('<ul><li>a<br></li><li><span>b<br></span></li></ul><div>c<br></div>')).toEqual(['a', 'b', 'c']);
});

test('Wikipedia: a heading in a box with a link to change it', () => {
  const [heading] = paragraphs(read('<div class="mw-heading"><h2 style="display:inline">History</h2><span>[edit]</span></div>').body);
  expect(heading!.props.style).toBe('Heading2');
});

test('Hebrew and Arabic are marked as running from right to left with the signs and digits in them, which Word would not know', () => {
  const pieces = (source: string): unknown => first(source).content.map(({ text, props: { rtl } }) => [text, rtl]);
  expect(pieces('<p>abc שלום, עולם (12)! def</p>')).toEqual([['abc ', undefined], ['שלום, עולם (12)', true], ['! def', undefined]]);
  expect(pieces('<p dir="rtl">שלום abc 12!</p>')).toEqual([['שלום ', true], ['abc 12', undefined], ['!', true]]);
  // Pages of Word's own say it of each piece.
  expect(pieces('<html xmlns:w="urn:schemas-microsoft-com:office:word"><body><p>abc שלום</p></body></html>')).toEqual([['abc שלום', undefined]]);
});
