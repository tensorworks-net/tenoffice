import { expect, test } from 'vitest';
import { createChart } from '../../core/chart/create.ts';
import { shownBy } from '../../core/drawing/object-charts.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import type { ParagraphProps } from '../../core/text/properties.ts';
import { isParagraph, type Embed, type Inline, type Paragraph } from '../../core/text/text.ts';
import { createDocument } from '../create.ts';
import type { Table, WordDocument } from '../model.ts';
import { labelsOf, resolveParagraph, resolveRun } from '../resolve/index.ts';
import { read } from './read.ts';
import { write, writeFragment } from './write.ts';

const run = (text: string, props: Inline['props'] = {}): Inline => ({ text, props });
const paragraph = (content: string | Inline[], props: ParagraphProps = {}): Paragraph => ({ type: 'paragraph', props, content: typeof content === 'string' ? [run(content)] : content });
const documentOf = (...blocks: Paragraph[]): WordDocument => createDocument(blocks);
const plain = (document: WordDocument): string => writeFragment(document, undefined, { plain: true });
const page = async (document: WordDocument): Promise<string> => new TextDecoder().decode(await write(document));
const again = (source: string): string => plain(read(source));

test('a page has a title, a language and its text', async () => {
  const text = await page({ ...documentOf(paragraph('a')), properties: { title: 'T & U' } });
  expect(text).toMatch(/^<!DOCTYPE html>\n<html lang="[a-z]+-[A-Z]+">/);
  expect(text).toContain('<title>T &amp; U</title>');
  expect(text).toMatch(/<p[^>]*>a<\/p>/);
});

test('things are the elements that they are', () => {
  for (const source of [
    '<h1>a</h1><p>b <strong>c <em>d</em></strong> <code>e</code></p>', '<ol><li>a<ul><li>b</li></ul></li><li>c</li></ol>', '<ol start="3"><li>a</li></ol><ol start="9"><li>b</li></ol>', '<ol type="a"><li>a</li></ol>',
    '<blockquote><p>a</p><p>b</p></blockquote>', '<pre><code>a\n  b</code></pre>', '<p>a</p><hr><p>b</p>', '<p>H<sub>2</sub>O <s>x</s> <u>y</u></p>', '<p><a href="https://a.org/" title="t">a</a></p>',
    '<table><thead><tr><th scope="col">a</th></tr></thead><tbody><tr><td>b</td></tr></tbody></table>', '<table><tbody><tr><td rowspan="2">a</td><td colspan="2">b</td></tr><tr><td>c</td><td>d</td></tr></tbody></table>',
    '<p>a<br>b</p>', '<p><ruby>漢<rp>(</rp><rt>kan</rt><rp>)</rp></ruby></p>', '<p><a href="#x">a</a></p><h2 id="x">b</h2>', '<p><a href="#">to the top</a></p>', '<p><a href="#a%2541">a</a></p><h2 id="a%41">b</h2>',
  ]) expect(again(source).replace(/\n(?=<)/g, ''), source).toBe(source);
});

test('a link that may not be followed is text that looks the same', () => {
  const link = (url: string): string => writeFragment(documentOf(paragraph([run('a', { link: { url }, underline: 'single', color: { rgb: '0563C1' } })])));
  expect(link('https://a.org')).toMatch(/<a href="https:\/\/a.org" style="color:#0563c1">a<\/a>/);
  for (const url of ['whatsapp://send', 'X:\\a.txt', 'javascript:a']) expect(link(url), url).toMatch(/<span style="color:#0563c1"><u>a<\/u><\/span>/);
});

test('what is bold in the head of a table and in headings is bold, and what is not is not', () => {
  const cell = (...blocks: Paragraph[]): object => ({ props: { width: 100 }, content: { blocks } }), bold = { bold: true, boldComplex: true };
  const table = { type: 'table', props: {}, columns: [100, 100], rows: [{ props: { header: true }, cells: [cell(paragraph([run('a', bold)])), cell(paragraph([run('b')]), paragraph([run('c'), run('ddd', bold)]))] }] } as unknown as Table;
  const text = writeFragment(documentOf(table as unknown as Paragraph, paragraph([run('e', bold)], { outlineLevel: 0 }), paragraph([run('f'), run('ggg', bold)], { outlineLevel: 0 }))), document = read(text), { blocks } = document.body;
  const looks = [...(blocks.find(({ type }) => type === 'table') as unknown as Table).rows[0]!.cells.flatMap(({ content }) => content.blocks), ...blocks].filter(isParagraph);
  const isBold = Object.fromEntries(looks.flatMap(({ props, content }) => content.map((one) => [one.text, resolveRun(document, one.props, resolveParagraph(document, props, {})).props.bold ?? false])));
  expect(isBold).toEqual({ a: true, b: false, c: false, ddd: true, e: true, f: false, ggg: true });
  expect(text).toMatch(/<p [^>]*>a<\/p><\/th>/);
});

test('elements that go on for longer are outside', () => {
  expect(plain(documentOf(paragraph([run('a', { italic: true }), run('b', { italic: true, bold: true }), run('c', { bold: true })])))).toBe('<p><em>a<strong>b</strong></em><strong>c</strong></p>');
});

test('only what is different from around is said', () => {
  const text = writeFragment(documentOf(paragraph([run('a'), run('b', { color: { rgb: 'FF0000' } })]), paragraph('c', { align: 'center' })));
  expect(text).toMatch(/a<span style="color:#ff0000">b<\/span>/);
  expect(text.match(/text-align/g)).toHaveLength(1);
});

test('code and quotations stand in the items that they belong to', () => {
  const source = '<ul><li><p>a</p><pre><code>x\ny</code></pre><p>b</p></li><li><p>c</p><blockquote><p>d</p></blockquote></li></ul><pre><code>z</code></pre>';
  expect(again(source)).toBe(source);
});

test('a list in an item does not take over the looks of the item', () => {
  const document = read('<ol><li><i>a</i><ol><li>b</ol></ol>'), result = read(writeFragment(document)), props = result.body.blocks.filter(isParagraph).map(({ content }) => content[0]!.props);
  expect(props).toEqual([{ italic: true, italicComplex: true }, {}]);
});

test('text is escaped', () => {
  expect(plain(documentOf(paragraph('<b> & "c"')))).toBe('<p>&lt;b&gt; &amp; "c"</p>');
});

test('a note is where it is called and at the end', () => {
  const text = again('<p>a<sup><a href="#fn1" id="r1">1</a></sup></p><section class="footnotes"><ol><li id="fn1"><p>note</p></li></ol></section>');
  expect(text).toMatch(/<p>a<sup><a [^>]*href="#footnote1"[^>]*role="doc-noteref"[^>]*>1<\/a><\/sup><\/p>/);
  expect(text).toMatch(/<section [^>]*role="doc-endnotes"[^>]*><hr><ol><li id="footnote1">/);
});

test('looks go out and come back', async () => {
  const props: ParagraphProps = { align: 'justify', indentStart: 20, indentFirst: -10, spaceBefore: 6, spaceAfter: 12, lineSpacing: { multiple: 1.5 }, borderTop: { style: 'double', width: 2.25, color: { rgb: '00FF00' }, space: 3 }, shading: { fill: { rgb: 'EEEEEE' } }, keepWithNext: true, pageBreakBefore: true };
  const look = { bold: true, boldComplex: true, size: 15, sizeComplex: 15, font: { latin: 'Arial', other: 'Arial', complex: 'Arial', eastAsian: 'Arial' }, color: { rgb: '123456' }, underline: 'dotted', highlight: { rgb: 'FFFF00' }, spacing: 1.5, caps: 'small' } as Inline['props'];
  const document = read(await write(documentOf(paragraph('first'), paragraph([run('a', look), run(' b')], props)))), [, second] = document.body.blocks.filter(isParagraph);
  const { pageBreakBefore, ...rest } = second!.props;
  expect(pageBreakBefore).toBe(true);
  expect(rest).toMatchObject({ align: 'justify', indentStart: 20, indentFirst: -10, spaceAfter: 12, lineSpacing: { multiple: 1.5 }, borderTop: props.borderTop!, keepWithNext: true });
  expect(second!.content[0]!.props).toMatchObject({ bold: true, size: 15, color: { rgb: '123456' }, underline: 'dotted', highlight: { rgb: 'FFFF00' }, spacing: 1.5, caps: 'small' });
  expect(second!.content[1]!.props).toEqual({});
});

test('a border around several paragraphs is one box', () => {
  const line = { style: 'single', width: 1, color: { rgb: '000000' }, space: 1 } as const, props: ParagraphProps = { borderTop: line, borderBottom: line, borderStart: line, borderEnd: line };
  expect(writeFragment(documentOf(paragraph('a', props), paragraph('b', props), paragraph('c'))).match(/border/g)).toHaveLength(1);
});

test('tables keep their columns and lines', () => {
  const source = '<table style="border-collapse:collapse;width:300pt"><colgroup><col style="width:100pt"><col style="width:200pt"></colgroup><tr><td style="border:1pt solid #ff0000;background:#eeeeee">a</td><td>b</td></tr></table>';
  const table = read(writeFragment(read(source))).body.blocks[0] as unknown as Table, [one] = table.rows[0]!.cells;
  expect(table.columns).toEqual([100, 200]);
  expect(one!.props).toMatchObject({ borders: { top: { style: 'single', width: 1, color: { rgb: 'FF0000' } } }, shading: { fill: { rgb: 'EEEEEE' } } });
});

test('formulas are elements of HTML, without a prefix', () => {
  const source = '<p>a<math><semantics><mrow><mfrac><mi>x</mi><mn>2</mn></mfrac></mrow></semantics></math></p>';
  expect(again(source)).toBe(source);
});

test('shapes are painted if there are fonts for it, and their text is text', async () => {
  const box = (text: string, id: string): Inline => ({ props: {}, embed: { type: 'drawing', drawing: { type: 'shape', id, frame: { x: 0, y: 0, width: 40, height: 20 }, geometry: { preset: 'ellipse' }, fill: { type: 'solid', color: { rgb: 'FF0000' } }, ...(text && { text: { blocks: [paragraph(text)] } }) } } as unknown as Inline['embed'] & object });
  const document = documentOf(paragraph([box('', '1'), box('words', '2')])), text = new TextDecoder().decode(await write(document, { fonts: fixedFonts() }));
  expect(text).toMatch(/<img src="data:image\/svg\+xml;base64,[^"]+" alt="" width="53" height="27">/);
  expect(text).toContain('words');
});

test('an embedded chart is its picture until somebody edits it', async () => {
  const chart = createChart('column', { series: [{ values: { values: [1, 2] } }] }), image = { type: 'image', media: 'a.png' }, media = { 'a.png': { type: 'image/png', data: new Uint8Array([1, 2, 3]) } };
  const object = { type: 'object', id: '1', frame: { x: 0, y: 0, width: 90, height: 60 }, image, ...shownBy(chart) };
  const shown = async (drawing: object): Promise<string | undefined> => {
    const inline = { embed: { type: 'drawing', drawing } as unknown as Embed, props: {} };
    return /<img src="data:([^;]+)/.exec(new TextDecoder().decode(await write({ ...documentOf(paragraph([inline])), media }, { fonts: fixedFonts() })))?.[1];
  };
  expect(await shown(object)).toBe('image/png');
  expect(await shown({ ...object, chart: { ...chart, series: [{ ...chart.series[0]!, values: { values: [1, 9] } }] } })).toBe('image/svg+xml');
});

test('what cannot be written is told', async () => {
  const messages: string[] = [];
  await write({ ...documentOf(paragraph('a')), headers: { h: { blocks: [paragraph('top')] } } }, { onWarning: ({ message }) => messages.push(message) });
  expect(messages.join()).toMatch(/[Hh]eaders/);
});

test('items that are further in than others take their signs with them, and what follows is in its place', () => {
  const list = (props: ParagraphProps, level = 0): ParagraphProps => ({ list: { id: '1', level }, ...props }), item = (text: string, indentStart: number, level = 0): Paragraph => paragraph(text, list({ indentStart, indentFirst: -18 }, level));
  const levels = [0, 1].map(() => ({ start: 1, format: 'bullet', text: '•' })), document: WordDocument = { ...documentOf(item('a', 36), item('b', 18), item('c', 54, 1), paragraph('d', { indentStart: 18 })), listDefinitions: { a: { type: 'hybrid', levels } }, lists: { 1: { definition: 'a' } } };
  const text = writeFragment(document);
  expect(text).toMatch(/<ul style="[^"]*padding-left:36pt[^>]*><li[^>]*>a<\/li><li[^>]*margin-left:-18pt[^>]*>/);
  expect(text).toMatch(/<ul style="[^"]*padding-left:36pt[^>]*><li[^>]*>c<\/li><\/ul><p style="[^"]*margin:0 0 8pt"/);
  const result = read(text), starts = result.body.blocks.filter(isParagraph).map(({ props }) => resolveParagraph(result, props).props.indentStart);
  expect(starts).toEqual([36, 18, 54, 18]);
});

test('a paragraph has the look of most of its text', () => {
  const small = { size: 8, sizeComplex: 8 }, red = { ...small, color: { rgb: 'FF0000' } };
  expect(writeFragment(documentOf(paragraph([run('most of it', small), run('a'), run('b', red)])))).toMatch(/^<p style="[^"]*font-size:8pt[^"]*">most of it<span style="font-size:\d+pt">a<\/span><span style="color:#ff0000">b<\/span><\/p>$/);
  // An empty one is as high as its mark.
  expect(writeFragment(documentOf({ ...paragraph([]), mark: small }))).toMatch(/^<p style="[^"]*font-size:8pt[^"]*"><br><\/p>$/);
});

test('the number of an item has the look of its text, whatever else is in the item', () => {
  const small = { size: 8, sizeComplex: 8 }, item = (text: string, level = 0): Paragraph => paragraph([run(text, small)], { list: { id: '1', level }, indentStart: 36 * (level + 1), indentFirst: -18 });
  const levels = [0, 1].map(() => ({ start: 1, format: 'decimal', text: '%1.' })), lists = { listDefinitions: { a: { type: 'hybrid', levels } }, lists: { 1: { definition: 'a' } } } as const;
  const text = writeFragment({ ...documentOf(item('a'), paragraph([run('more', small)], { indentStart: 36 }), paragraph([run('large')], { indentStart: 36 })), ...lists });
  expect(text).toMatch(/<li style="[^"]*font-size:8pt[^"]*"><p style="margin:0 0 8pt">a<\/p><p style="margin:0 0 8pt">more<\/p><p style="font-size:\d+pt;margin:0 0 8pt">large<\/p><\/li>/);
});

test('what hangs out of a paragraph with borders is within them', () => {
  const line = { style: 'single', width: 1 } as const, box = { borderTop: line, borderBottom: line, borderStart: line, borderEnd: line };
  expect(writeFragment(documentOf(paragraph('a', { ...box, indentStart: 36, indentFirst: -18 })))).toMatch(/^<div style="margin-right:-1pt;margin-left:17pt;border:1pt solid #000000"><p style="[^"]*text-indent:-18pt;margin:0 0 8pt 18pt">a<\/p><\/div>$/);
});

test('borders do not move the text beside them', () => {
  const line = { style: 'single', width: 1.5, space: 7 } as const, document = documentOf(paragraph('a', { borderStart: line, borderEnd: line })), text = writeFragment(document), { props } = read(text).body.blocks.find(isParagraph)!;
  expect(text).toMatch(/margin:0 -8.5pt 8pt/);
  expect([props.indentStart ?? 0, props.indentEnd ?? 0]).toEqual([0, 0]);
});

test('code that is aligned otherwise is another piece', () => {
  const source = '<pre style="text-align:center">a</pre><pre>b</pre><pre>c</pre>';
  expect(writeFragment(read(source)).match(/<pre.*?<\/pre>/gs)!.map((each) => each.replace(/<[^>]*>/g, ''))).toEqual(['a', 'b\nc']);
});

test('code has its own font and size, whatever browsers have for it', () => {
  const page = read('<body style="font-size:10pt"><p>a <code style="font-size:10pt">b</code></p><pre style="font-size:10pt"><code style="font:inherit">c</code></pre>'), text = writeFragment(page);
  expect(text).toMatch(/<code style="font-family:Courier New,monospace;font-size:10pt">b<\/code>/);
  expect(text).toMatch(/<pre style="font-family:Courier New,monospace;font-size:10pt[^"]*"><code style="font:inherit">c<\/code><\/pre>/);
  expect(writeFragment(read(text))).toBe(text);
});

test('an item that shows no sign is a paragraph in its place', () => {
  const levels = [{ start: 1, format: 'none', text: '' }], document: WordDocument = { ...documentOf(paragraph('a', { list: { id: '1', level: 0 }, indentStart: 36, indentFirst: -18 })), listDefinitions: { a: { type: 'hybrid', levels } }, lists: { 1: { definition: 'a' } } };
  expect(writeFragment(document)).toMatch(/^<p style="[^"]*margin:0 0 8pt 36pt[^>]*>a<\/p>$/);
  expect(plain(document)).toBe('<p>a</p>');
});

test('a drawing that is a line across the page', async () => {
  const rule = (more: object, frame: object): Paragraph => paragraph([{ props: {}, embed: { type: 'drawing', rule: { align: 'center', ...more }, drawing: { type: 'shape', id: '1', frame: { x: 0, y: 0, ...frame }, fill: { type: 'solid', color: { rgb: '112233' } } } } as Embed }]);
  const [all, half] = new TextDecoder().decode(await write(documentOf(rule({}, { width: 0, height: 2 }), rule({ percent: 0.5 }, { width: 0, height: 1 })), { for: 'mail' })).match(/<hr[^>]*>/g)!;
  expect(all).toMatch(/border-top: ?2pt solid #112233/);
  expect(all).not.toContain('width');
  expect(half).toMatch(/width: ?50%.*margin-right: ?auto.*margin-left: ?auto/);
});

// ---- pages that somebody publishes ----

test('looks are rules, and an element only has a class if it differs', async () => {
  const text = await page(documentOf(paragraph('a', { spaceAfter: 6 }), paragraph('b', { spaceAfter: 6 }), paragraph('c', { spaceAfter: 9 })));
  expect(text).not.toContain('style=');
  expect(text).toContain('<p>a</p>\n<p>b</p>\n<p class="p-1">c</p>');
  expect(text).toMatch(/\np \{ margin: 0 0 6pt \}\n/);
  expect(text).toMatch(/\np\.p-1 \{ margin: 0 0 9pt \}\n/);
});

test('a style that somebody made is a class of its name', async () => {
  const { styles, ...rest } = documentOf(paragraph('a'), paragraph('b', { style: 'Q' }), paragraph('c', { style: 'Q', align: 'end' }));
  const text = await page({ ...rest, styles: { ...styles, Q: { type: 'paragraph', name: 'Side Note', character: { italic: true }, paragraph: { indentStart: 30 } } } as WordDocument['styles'] });
  expect(text).toContain('<p class="side-note">b</p>');
  expect(text).toContain('<p class="side-note p-1">c</p>');
  expect(text).toMatch(/\np\.side-note \{[^}]*font-style: italic/);
});

test('nothing in it is only for Word', async () => {
  const text = await page(documentOf(paragraph([run('a', { hidden: false, spacing: 1 })], { keepWithNext: true, widowControl: false, contextualSpacing: true })));
  expect(text).not.toContain('mso-');
});

test('print styles preserve separate widow and orphan counts, including where Writer allows one line alone', async () => {
  const html = await page(documentOf(paragraph('a', { widows: 3, orphans: 0 }), paragraph('b', { widowControl: false })));
  const doc = read(html), [a, b] = doc.body.blocks.filter(isParagraph).map(({ props }) => resolveParagraph(doc, props).props);
  expect(a).toMatchObject({ widowControl: true, widows: 3, orphans: 1 });
  expect(b?.widowControl).toBe(false);
  const inherited = read('<div style="widows:4"><p style="orphans:3">a<p style="widows:0;orphans:1.5">b</div>');
  const [c, d] = inherited.body.blocks.filter(isParagraph).map(({ props }) => resolveParagraph(inherited, props).props);
  expect(c).toMatchObject({ widows: 4, orphans: 3 });
  expect(d?.widows).toBe(4);
  expect(d?.orphans).not.toBe(1.5);
});

// ---- mails ----

const mail = async (document: WordDocument, onWarning?: (warning: { readonly message: string }) => void): Promise<string> => new TextDecoder().decode(await write(document, { for: 'mail', ...(onWarning && { onWarning }) }));

test('in a mail everything is said where it is, in a table as wide as the text', async () => {
  const text = await mail(documentOf(paragraph('a', { spaceAfter: 6 })));
  expect(text).not.toMatch(/<style|class=/);
  expect(text).toMatch(/<table [^>]*role="presentation"[^>]*width="6\d\d"/);
  expect(text).toMatch(/<p style="margin:0 0 6pt">a<\/p>/);
});

test('in a mail lists are indented by their margin, and a cell says which font it has', async () => {
  const text = await mail(read('<ul style="padding-left:30pt"><li>a</ul><table><tr><td>b</table>'));
  expect(text).toMatch(/<ul style="margin:0 0 0 30pt;padding:0/);
  expect(text).toMatch(/<td style="font-family:[^"]*font-size:[^"]*">b<\/td>/);
});

test('a mail reads as the document that it was', async () => {
  const source = '<h1>Garden</h1><p>Plant <b>early</b>.</p><ol><li>Dig<li>Sow</ol><table><tr><td>North<td>12</table>';
  expect(plain(read(await write(read(source), { for: 'mail' })))).toContain('<ol><li>Dig</li><li>Sow</li></ol>');
});

// ---- what is left out ----

test('that hidden text is left out is said, whoever hides it', async () => {
  const told = async (document: WordDocument): Promise<string[]> => { const all: string[] = []; await write(document, { onWarning: ({ message }) => all.push(message) }); return all.filter((message) => message.startsWith('Hidden')); };
  const own = documentOf(paragraph([run('a', { hidden: true })])), byStyle = documentOf(paragraph('a', { style: 'H' }));
  expect(await told(own)).toEqual(['Hidden text cannot be written in this format']);
  expect(await told({ ...byStyle, styles: { ...byStyle.styles, H: { type: 'paragraph', name: 'H', character: { hidden: true } } } as WordDocument['styles'] })).toHaveLength(1);
  expect(await told(documentOf(paragraph([run('a', { hidden: false })])))).toEqual([]);
});

// ---- the clipboard ----

test('numbers of several levels go to Word as such', () => {
  const levels = [{ format: 'decimal', text: '%1.' }, { format: 'decimal', text: '%1.%2' }, { format: 'lowerLetter', text: '(%3)' }].map((level, i) => ({ ...level, paragraph: { indentStart: 20 * (i + 1), indentFirst: -20 } }));
  const items = [0, 1, 2, 2, 1, 0].map((level, i) => paragraph(`item ${i}`, { list: { id: '7', level } })), document = { ...documentOf(...items), listDefinitions: { a: { levels } }, lists: { 7: { definition: 'a' } } } as WordDocument;
  const text = writeFragment(document), back = read(text);
  expect(text).toContain("@list l0:level3{mso-level-number-format:alpha-lower;mso-level-text:'(%3)'");
  expect(text).toMatch(/<li style="[^"]*mso-list:l0 level3 lfo1[^"]*">item 2<\/li>/);
  expect([...labelsOf(back, back.body).paragraphs.values()].map(({ text }) => text)).toEqual(['1.', '1.1', '(a)', '(b)', '1.2', '2.']);
  expect(back.body.blocks.filter(isParagraph).map(({ props }) => resolveParagraph(back, props).props.indentStart)).toEqual([20, 40, 60, 60, 40, 20]);
});

test('a sign of a list cannot end the style sheet', () => {
  const document = { ...documentOf(paragraph('a', { list: { id: '1', level: 0 } })), listDefinitions: { a: { levels: [{ format: 'bullet', text: '</style><img src=x>' }] } }, lists: { 1: { definition: 'a' } } } as WordDocument;
  expect(writeFragment(document)).not.toContain('</style><img');
});
