import { expect, test } from 'vitest';
import type { CharacterProps } from '../../core/text/properties.ts';
import { isParagraph, type Paragraph } from '../../core/text/text.ts';
import { createDocument } from '../create.ts';
import type { MathEmbed, Note, Table, WordDocument } from '../model.ts';
import { labelsOf } from '../resolve/index.ts';
import { markdownToHtml } from '../../core/markdown/html.ts';
import { escapeText } from '../../core/markdown/inlines.ts';
import { read } from './read.ts';
import { write } from './write.ts';

const paragraphs = ({ body }: WordDocument): Paragraph[] => body.blocks.filter(isParagraph);
const textOf = ({ content }: Paragraph): string => content.map(({ text = '' }) => text).join('');
const written = async (document: WordDocument): Promise<string> => new TextDecoder().decode(await write(document));
const again = async (source: string): Promise<string> => written(read(source));

// ---- to HTML. The examples of the specification are run by test/markdown.cases.ts ----

test('a paragraph may leave out the marks of the quotation that it is in', () => {
  expect(markdownToHtml('> a\nb\n\nc')).toBe('<blockquote>\n<p>a\nb</p>\n</blockquote>\n<p>c</p>\n');
});

test('a list is loose if there is an empty line between its items', () => {
  expect(markdownToHtml('- a\n- b')).toBe('<ul>\n<li>a</li>\n<li>b</li>\n</ul>\n');
  expect(markdownToHtml('- a\n\n- b')).toBe('<ul>\n<li>\n<p>a</p>\n</li>\n<li>\n<p>b</p>\n</li>\n</ul>\n');
});

test('an empty line of a quotation is not between the items around it', () => {
  expect(markdownToHtml('* a\n  > b\n  >\n* c')).toContain('<li>a\n<blockquote>');
});

test('marks pair up by the rules of their neighbors', () => {
  expect(markdownToHtml('***a** b* c_d_e **"f"**g')).toBe('<p><em><strong>a</strong> b</em> c_d_e **&quot;f&quot;**g</p>\n');
});

test('addresses in the text are links, without what ends the sentence', () => {
  expect(markdownToHtml('see www.a.org/x_(y)). or a.b-c_d@e.org')).toBe('<p>see <a href="http://www.a.org/x_(y)">www.a.org/x_(y)</a>). or <a href="mailto:a.b-c_d@e.org">a.b-c_d@e.org</a></p>\n');
  expect(markdownToHtml('www.a.org', { github: false })).toBe('<p>www.a.org</p>\n');
});

test('a bar with a backslash is text, also at the end', () => {
  expect(markdownToHtml('|a|b|\n|-|-|\n|1 \\||`x\\|y`|\n|2|')).toContain('<td>1 |</td>\n<td><code>x|y</code></td>');
});

test('elements that would swallow the rest of the text are text', () => {
  expect(markdownToHtml('a <title> b')).toBe('<p>a &lt;title> b</p>\n');
});

test('what is nested without end is read in time', () => {
  const start = process.threadCpuUsage(); // not the time that passes, for others may be at work
  for (const text of ['> '.repeat(20_000), '['.repeat(20_000), 'a@'.repeat(20_000), '*a_ '.repeat(20_000)]) markdownToHtml(`${text}a`);
  expect(process.threadCpuUsage(start).user / 1000).toBeLessThan(3000);
});

// ---- reading ----

test('headings, emphasis and code have styles of a Word document', () => {
  const [title, text] = paragraphs(read('# One\n\ntwo **three** `four` ~~five~~'));
  expect(title!.props).toEqual({ style: 'Heading1' });
  expect(text!.props).toEqual({});
  expect(text!.content).toEqual([
    { text: 'two ', props: {} }, { text: 'three', props: { bold: true, boldComplex: true } }, { text: ' ', props: {} }, { text: 'four', props: { style: 'HTMLCode' } }, { text: ' ', props: {} }, { text: 'five', props: { strike: 'single' } },
  ]);
});

test('lists are lists', () => {
  const document = read('3. a\n   - b\n4. c'), labels = labelsOf(document, document.body).paragraphs;
  expect(paragraphs(document).map(textOf)).toEqual(['a', 'b', 'c']);
  expect([labels.get(0)!.text, labels.get(1)!.level.format, labels.get(2)!.text]).toEqual(['3.', 'bullet', '4.']);
  expect(paragraphs(document).map(({ props }) => props.style)).toEqual(['ListParagraph', 'ListParagraph', 'ListParagraph']);
});

test('a table has lines and a head', () => {
  const table = read('| a | b |\n|---|--:|\n| 1 | 2 |').body.blocks[0] as unknown as Table;
  expect(table.props.style).toBe('TableGrid');
  expect(table.rows.map(({ props }) => props.header)).toEqual([true, undefined]);
  expect((table.rows[1]!.cells[1]!.content.blocks[0] as Paragraph).props).toEqual({ align: 'end' });
  expect((table.rows[0]!.cells[0]!.content.blocks[0] as Paragraph).props).toEqual({});
});

test('the only row of a table is not its head', async () => {
  const table = createDocument([{ type: 'table', block: true, props: {}, columns: [50, 50], rows: [{ props: {}, cells: ['a', 'b'].map((text) => ({ props: {}, content: { blocks: [{ type: 'paragraph', props: {}, content: [{ text, props: {} }] }] } })) }] } as unknown as Paragraph]);
  const source = await written(table), [again] = read(source).body.blocks as unknown as Table[];
  expect(source).toBe('| | |\n| --- | --- |\n| a | b |\n');
  expect(again!.rows.map(({ props, cells }) => [props.header, cells.map(({ content }) => (content.blocks[0] as Paragraph).content)])).toEqual([[undefined, [[{ text: 'a', props: {} }], [{ text: 'b', props: {} }]]]]);
});

test('a note is a footnote', () => {
  const [text] = paragraphs(read('a[^x]\n\n[^x]: the *note*')), note = text!.content[1]!.embed as Note;
  expect(note.type).toBe('footnote');
  expect(note.content.blocks.length).toBe(1);
  expect(textOf(note.content.blocks[0] as Paragraph)).toBe(' the note');
});

test('front matter says who wrote it', () => {
  const document = read('---\ntitle: "A: b"\nauthor: Ann\ntags: [x, y]\n---\n\ntext');
  expect(document.properties).toEqual({ title: 'A: b', author: 'Ann', keywords: 'x, y' });
  expect(paragraphs(document).map(textOf)).toEqual(['text']);
  expect(paragraphs(read('---\n\ntext\n\n---')).length).toBe(3);
});

// ---- writing ----

test('what is read and written again is the same', async () => {
  for (const source of [
    '# One\n\n## Two *three*\n', 'a **b** *c* ***d*** ~~e~~ `f`\n', '- a\n- b\n  - c\n    1. d\n- e\n', '- a\n\n- b\n\n  c\n', '3. a\n4. b\n', '> a\n>\n> b\n', '```\nx = 1\n\n  y\n```\n', 'a[^1] b\n\n[^1]: note\n',
    '| a | b |\n| --- | --: |\n| 1 | 2 |\n', 'a\n\n---\n\nb\n', '[a](https://b.org "c") <https://d.org/>\n', 'one\\\ntwo\n', '- [ ] a\n- [x] b\n', 'H<sub>2</sub>O and <u>line</u>\n', '![alt](https://a.org/b.png)\n', '- a\n\n  ```\n  x\n  ```\n\n- b\n', '1. a\n2. b\n\n1) c\n', '- a\n\n  > b\n\n- c\n', '> a\n>\n> - b\n> - c\n>\n> d\n', '1. a\n\n9) b\n',
  ]) expect(await again(source), source).toBe(source);
});

test('text that looks like a sign stays text', async () => {
  const texts = ['# a', '1. a', '- a', '+ a', '> a', '*a*', '_a_', 'a_b', '`a`', '[a](b)', '[a]: b', '[^1]', '<b>', '&amp;', '~~a~~', 'a*b*c', 'a~b~c', '~â~ã~ä', 'https://a.org/~b/~c', '\\*', '---', '===', '| a |', '``` x', '1) a', '![a](b)', '#', 'a!', '2 * 3 * 4', '~a~', '***', '[ ] a', '    a'];
  for (const text of texts) {
    const source = await written(createDocument(text));
    expect(paragraphs(read(source)).map(textOf), source).toEqual([text.trim()]);
    expect(read(source).body.blocks[0]!, source).toMatchObject({ props: {} });
  }
});

test('marks go around words, not the spaces beside them', async () => {
  const bold = { bold: true, boldComplex: true }, document = createDocument([{ type: 'paragraph', props: {}, content: [{ text: 'a', props: {} }, { text: ' b ', props: bold }, { text: 'c', props: {} }, { text: '"d"', props: bold }, { text: 'e', props: {} }] }]);
  expect(await written(document)).toBe('a **b** c<strong>"d"</strong>e\n');
});

test('a table that Markdown cannot say is HTML', async () => {
  const source = '<table><tbody><tr><td colspan="2">a</td></tr><tr><td>b</td><td>c</td></tr></tbody></table>\n';
  expect(await again(source)).toBe(source);
});

test('notes and formulas in tables that stay HTML', async () => {
  const source = '<table><tbody><tr><td colspan="2">\n\na[^1] and $x^{2}$\n\n</td></tr><tr><td>b*</td><td>c</td></tr></tbody></table>\n\n[^1]: One\n', document = read(source);
  const cell = (document.body.blocks[0] as Table).rows[0]!.cells[0]!.content.blocks[0] as Paragraph;
  expect(cell.content.map(({ text, embed }) => text ?? embed?.type)).toEqual(['a', 'footnote', ' and ', 'math']);
  expect(await written(document)).toBe(source);
});

test('a sign at the edge of a text is none beside a mark', async () => {
  const bold = async (text: string): Promise<string> => { const [block] = read(await written(createDocument([{ type: 'paragraph', props: {}, content: [{ text, props: { bold: true, boldComplex: true } }] }]))).body.blocks as Paragraph[]; return textOf(block!); };
  for (const text of ['* a', 'a *', '* 6 *', 'a \\1\\', '~ a ~', '\\', 'a\\ ', ' * a']) expect((await bold(text)).trim(), text).toBe(text.trim());
});

test('a break at the edge of bold text is outside of the marks', async () => {
  const bold = { bold: true, boldComplex: true }, line = (...texts: string[]): Promise<string> => written(createDocument([{ type: 'paragraph', props: {}, content: [{ text: 'a', props: {} }, ...texts.map((text) => ({ text, props: bold })), { text: 'c', props: {} }] }]));
  expect(await line('\v')).toBe('a\\\nc\n');
  expect(await line('\vb\v')).toBe('a\\\n**b**\\\nc\n');
});

test('lists with only an empty paragraph between them stay two', async () => {
  const item = (text: string, id: string): Paragraph => ({ type: 'paragraph', props: { list: { id, level: 0 } }, content: [{ text, props: {} }] }), level = (start: number): object => ({ levels: [{ format: 'decimal', text: '%1.', start }] });
  const document = createDocument([item('a', '1'), { type: 'paragraph', props: {}, content: [] }, item('b', '2')], { listDefinitions: { 1: level(1), 2: level(20) }, lists: { 1: { definition: '1' }, 2: { definition: '2' } } } as unknown as Partial<WordDocument>);
  expect(await written(document)).toBe('1. a\n\n20) b\n');
});

test('a text box does not run into the words after it', async () => {
  const box = { type: 'drawing', drawing: { type: 'shape', id: '1', frame: { x: 0, y: 0, width: 50, height: 20 }, geometry: { preset: 'rect' }, text: { blocks: [{ type: 'paragraph', props: {}, content: [{ text: 'box', props: {} }] }] } } };
  expect(await written(createDocument([{ type: 'paragraph', props: {}, content: [{ embed: box, props: {} }, { text: 'words', props: {} }] } as unknown as Paragraph]))).toBe('box\\\nwords\n');
});

test('what is lost is told', async () => {
  const messages: string[] = [], document = createDocument([{ type: 'paragraph', props: { align: 'center' }, content: [] }]);
  await write(document, { onWarning: ({ message }) => messages.push(message) });
  expect(messages).toEqual(['Fonts, colors and spacing cannot be written in this format']);
});

test('text never becomes a link, a picture or HTML by what is around it', async () => {
  const link = { link: { url: 'https://a.b/', tooltip: '")[x](javascript:1) "' } }, cases: [text: string, props?: CharacterProps][][] = [
    [['http://a.b<img src=x>']], [['http://a.b', { italic: true }], ['<img src=x>']], [['_http://a.b'], ['[', link]], [['http://a.b', { bold: true }], [' ', link]], [['www.a.b'], ['x', link]],
    [['[x]'], ['(javascript:1)']], [['x[y](javascript:1)', link]], [['[a[b](javascript:1)]']], [['![]', link]], [[']:', link], ['<b>']], [['[x]: javascript:1']], [['a [', { bold: true }], ['b](javascript:1)']],
  ];
  for (const runs of cases) {
    const text = createDocument({ blocks: [{ type: 'paragraph', props: {}, content: runs.map(([text, props = {}]) => ({ text, props })) }] });
    const shown = markdownToHtml(await written(text));
    expect(shown.replace(/<\/?(?:p|em|strong)>|<a href="https:\/\/a\.b\/"[^>]*>|<\/a>|\s/g, '')).toBe(runs.map(([text]) => escapeText(text).replaceAll(' ', '')).join(''));
  }
  expect(await written(createDocument({ blocks: [{ type: 'paragraph', props: {}, content: [{ text: 'see https://a.b/c_d?e=1&f and [this]', props: {} }] }] }))).toBe('see https://a.b/c_d?e=1&f and [this]\n');
});

// ---- formulas ----

test('formulas stand between dollar signs, prices do not', () => {
  const html = (source: string): string => markdownToHtml(source, { math: true }).trim(), inline = (latex: string): string => `<span class="math inline">\\(${latex}\\)</span>`, display = (latex: string): string => `<span class="math display">\\[${latex}\\]</span>`;
  expect(html('a $x_1*y*z$, $\\$5$ and $`a<b`$.')).toBe(`<p>a ${inline('x_1*y*z')}, ${inline('\\$5')} and ${inline('a&lt;b')}.</p>`);
  expect(html('$5 and $6, US$5 or US$x')).toBe('<p>$5 and $6, US$5 or US$x</p>');
  expect(html('$ x $\n\n\\$a$')).toBe('<p>$ x $</p>\n<p>$a$</p>');
  expect(html('so $$\\sum x$$ is')).toBe(`<p>so ${display('\\sum x')} is</p>`);
  expect(html('text\n$$\na\n\n- b\n=\n$$\nmore')).toBe(`<p>text</p>\n<p>${display('a\n\n- b\n=')}</p>\n<p>more</p>`);
  expect(html('$$ x\n+ y $$')).toBe(`<p>${display('x\n+ y')}</p>`);
  expect(html('```math\n\\frac12\n```')).toBe(`<p>${display('\\frac12')}</p>`);
  expect(html('$$ without end\n\n# a')).toBe('<p>$$ without end</p>\n<h1>a</h1>');
  expect(markdownToHtml('$x$')).toBe('<p>$x$</p>\n');
});

test('formulas are equations of the document, and formulas again', async () => {
  const document = read('Let $a^2$ be\n\n$$\n\\frac{a}{b}\n$$');
  expect(paragraphs(document).flatMap(({ content }) => content).filter(({ embed }) => embed?.type === 'math').map(({ embed }) => (embed as MathEmbed).display)).toEqual([undefined, 'center']);
  const source = 'Let $a^{2}$ be $\\frac{a}{b}$. Not $`x`$2, and \\$5 or \\$x\\$.\n\n$$\\sum_{i = 0}^{n} i$$\n\n| $\\left| x \\right|$ | b |\n| --- | --- |\n| c | d |\n';
  const once = await again(source);
  expect(await again(once)).toBe(once);
  expect(once).toContain('Not $`x`$2');
  expect(once).toContain('$5 or \\$x$');
});

test('front matter is written if it is asked for', async () => {
  const document = read('---\ntitle: T\nauthor: A\n---\ntext');
  expect(await written(document)).toBe('text\n');
  expect(new TextDecoder().decode(await write(document, { frontMatter: true }))).toBe('---\ntitle: T\nauthor: A\n---\n\ntext\n');
});

const saying = (...content: Paragraph['content']): WordDocument => ({ ...read(''), body: { blocks: [{ type: 'paragraph', props: {}, content }] } as WordDocument['body'] });

test('an address may stay as it is unless a mark in it would be taken for a part of it', async () => {
  const of = (text: string): Promise<string> => written(saying({ text, props: {} }));
  expect(await of('see http://a.org/b_c and http://a.org/*')).toBe('see http://a.org/b_c and http\\://a.org/\\*\n');
  expect(await of('www.a.org/& www.a.org/&amp; www.b')).toBe('www.a.org/& www\\.a.org/\\&amp; www.b\n');
  expect(await of('$a and b$, $c')).toBe('\\$a and b$, $c\n');
});

test('writing takes time in proportion to the text, whatever signs are in it and in however many pieces', async () => {
  const start = process.cpuUsage();
  for (const sign of ['$a ', '$5 a ', 'http://', 'www.', '[', '&', '<a', '_', '`']) await written(saying({ text: sign.repeat(50_000), props: {} }));
  await written(saying(...Array.from({ length: 50_000 }, (_, i) => ({ text: 'a'.repeat(20), props: i % 2 ? { bold: true } : {} }))));
  expect(process.cpuUsage(start).user / 1e6).toBeLessThan(15);
});
