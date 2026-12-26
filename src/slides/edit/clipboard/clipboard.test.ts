import { createCanvas } from '@napi-rs/canvas';
import { expect, test } from 'vitest';
import { loadPresets } from '../../../core/drawing/geometry/presets.ts';
import { picture, table, textBox } from '../../../core/drawing/edit/index.ts';
import type { Drawing, Shape, TableFrame } from '../../../core/drawing/model.ts';
import { toBase64 } from '../../../core/base64.ts';
import { applyAll, type Edit } from '../../../core/document/op.ts';
import { fixedFonts } from '../../../core/fonts/fixed-fonts.ts';
import { decodePng, encodePng } from '../../../core/image/png.ts';
import type { NewCanvas } from '../../../core/paint/canvas/layer.ts';
import { caret, select } from '../../../core/text/edit/index.ts';
import { isParagraph, paragraph, plainText, richText, run, type RichText } from '../../../core/text/text.ts';
import { createPresentation } from '../../create.ts';
import type { SlideEnvironment } from '../../layout/index.ts';
import type { Presentation } from '../../model.ts';
import { copyDrawings, copySlides } from '../clip.ts';
import { selectSlides } from '../context.ts';
import { piecesOfHtml, textOfHtml } from './html-in.ts';
import { clipHtml, clipPages, clipSvg, pagePng } from './html-out.ts';
import { readClip, writeClip } from './own.ts';
import { areWords, copyText, dropText, pasteIntoText, pasteText } from '../paste-in.ts';
import { pasteHtml, pasteHtmlIntoText } from './paste-html.ts';
import { pasteShared, sharedDrawings } from './shared.ts';

const environment: SlideEnvironment = { fonts: fixedFonts(), presets: await loadPresets() };
const blank = createPresentation(), after = <D>(document: D, { ops }: Pick<Edit<unknown>, 'ops'>): D => applyAll(document, ops);
const layout = (name: string): string => Object.keys(blank.layouts).find((id) => blank.layouts[id]!.name === name)!;
const on = (name: string, ...shapes: Drawing[]): Presentation => ({ ...blank, slides: [{ id: '256', layout: layout(name), shapes }] });
const box = (id: string, text: string | RichText, more: Partial<Shape> = {}): Shape => ({ ...textBox({ x: 100, y: 100, width: 100, height: 30 }, text), id, ...more });
const list = ['slides', 0, 'shapes'], at = (...indexes: number[]) => ({ drawings: indexes.map((index) => ({ path: [...list, index] })) });
const PNG = encodePng({ width: 4, height: 2, data: new Uint8Array(32).fill(200) }), DATA = `data:image/png;base64,${toBase64(PNG)}`;

// '*' for a bullet, '1' for a number, indented by its level; <b> for bold.
const read = (text: RichText): string => text.blocks.filter(isParagraph).map(({ props, content }) =>
  '  '.repeat(props.level ?? 0) + ({ character: '* ', number: '1 ', none: '- ', picture: '' }[props.bullet?.type ?? 'picture']) + content.map((inline) => (inline.props.bold ? `<${inline.text}>` : inline.text)).join('')).join('\n');

test('paragraphs, breaks and white space as a browser shows them', () => {
  expect(read(textOfHtml('<p>a\n  b <b> c</b> d</p><div>e<div>f</div>g</div><p>h<br>i<br></p>'))).toBe('a b <c> d\ne\nf\ng\nh\vi');
  expect(read(textOfHtml('<pre>a\n  b</pre> <span style="display:none">x</span><script>y</script>z'))).toBe('a\v  b\nz');
  expect(textOfHtml('').blocks).toHaveLength(1);
});

test('lists, also those that Word writes as paragraphs', () => {
  expect(read(textOfHtml('<ul><li>a<ul><li>b</li></ul></li><li><p>c</p><p>d</p></li></ul><ol start=3><li>e</ol>'))).toBe('* a\n  * b\n* c\n- d\n1 e');
  expect(textOfHtml('<ol type=a start=3><li>e</ol>').blocks[0]).toMatchObject({ props: { bullet: { scheme: 'alphaLcPeriod', start: 3 }, indentStart: 22.5, indentFirst: -22.5 } });
  const word = "<p style='mso-list:l0 level2 lfo1'><![if !supportLists]><span style='mso-list:Ignore'>b)<span>&nbsp;&nbsp;</span></span><![endif]>text</p>";
  expect(textOfHtml(word).blocks[0]).toMatchObject({ props: { level: 1, bullet: { type: 'number', scheme: 'alphaLcParenR' } }, content: [{ text: 'text' }] });
});

test('PowerPoint: signs that it has as text are those of lists', () => {
  const line = (sign: string, text: string): string => `<div style="margin-left:.38in;text-indent:-.38in"><span style="font-size:24pt"><span style="mso-special-format:bullet;font-family:Wingdings">${sign}</span></span><span style="font-size:24pt">${text}</span></div>`;
  expect(textOfHtml(line('v', 'one') + line('v', 'two')).blocks).toMatchObject([{ props: { bullet: { type: 'character' } }, content: [{ text: 'one' }] }, { props: { bullet: { type: 'character' } }, content: [{ text: 'two' }] }]);
});

test('boxes to tick off are signs before the text, not bullets', () => {
  expect(read(textOfHtml('<ul><li><input type=checkbox checked>a<li><input type=checkbox>b</ul>')).replace(/^[*-] /gm, '')).toBe('☒ a\n☐ b');
});

test('the caption of a table is text before it, and a picture in a cell its description', () => {
  const pieces = piecesOfHtml(`<table><caption>Lakes<tr><td><img src="${DATA}" alt="map"><td>b</table>`);
  expect(pieces.map((piece) => Object.keys(piece)[0])).toEqual(['text', 'table']);
  const { table: grid } = pieces[1] as { table: TableFrame['table'] };
  expect(grid.rows[0]!.cells.map(({ text }) => plainText(text))).toEqual(['map', 'b']);
});

test('looks only if asked for, links always but no scripts', () => {
  const source = '<p style="text-align:center;color:red;font:bold 20pt Arial">a <a href="https://x.org/">b</a><a href="javascript:c()">c</a></p>';
  expect(textOfHtml(source).blocks[0]).toEqual(paragraph([run('a ', { bold: true }), run('b', { bold: true, link: { url: 'https://x.org/' } }), run('c', { bold: true })]));
  expect(textOfHtml(source, { looks: true }).blocks[0]).toMatchObject({ props: { align: 'center' }, content: [{ props: { bold: true, size: 20, font: { latin: 'Arial' }, color: { rgb: 'FF0000' } } }, {}, {}] });
  expect(textOfHtml('<p>a<p style="text-align:end">b<p dir=rtl>c', { looks: true }).blocks).toMatchObject([{ props: { align: 'left' } }, { props: { align: 'right' } }, { props: { align: 'right', rtl: true } }]);
});

test('tables with merged cells and pictures are pieces of their own', () => {
  const pieces = piecesOfHtml(`<p>a</p><table><tr><th rowspan=2>1<th colspan=2 style="background:#ff0000">2<tr><td>3<td>4</table>b<img src="${DATA}" width=40 alt=pic><img src="https://x.org/y.png" alt=far>`, { looks: true });
  expect(pieces.map((piece) => Object.keys(piece)[0])).toEqual(['text', 'table', 'text', 'picture', 'text']);
  const { table: grid } = pieces[1] as { table: TableFrame['table'] };
  expect(grid.rows.map(({ cells }) => cells.map(({ text, merged }) => merged ?? plainText(text)))).toEqual([['1', '2', 'across'], ['down', '3', '4']]);
  expect(grid.rows[0]!.cells[1]).toMatchObject({ columnSpan: 2, fill: { color: { rgb: 'FF0000' } } });
  expect(grid.parts!.firstRow).toBe(true);
  expect(pieces[3]).toMatchObject({ width: 30, description: 'pic' });
  expect(piecesOfHtml('<table><tr><td>only <b>one</b></table>')).toMatchObject([{ text: { blocks: [{}] } }]);
});

test('text and pages become shapes on a slide', () => {
  const document = on('Two Content', { type: 'shape', id: '3', placeholder: { type: 'object', index: 1 }, text: richText() });
  const [, text] = after(document, pasteText(document, list, 'a\r\nb\r\n', { at: [300, 200] })).slides[0]!.shapes as Shape[];
  expect(plainText(text!.text!)).toBe('a\nb');
  expect(text!.frame!.x + text!.frame!.width / 2).toBeCloseTo(300);
  const page = after(document, pasteHtml(document, list, `<p>t</p><table><tr><td>1<td>2</table><img src="${DATA}">`));
  expect(page.slides[0]!.shapes.map(({ type }) => type)).toEqual(['shape', 'shape', 'table', 'picture']);
  expect(Object.values(page.media)).toMatchObject([{ type: 'image/png' }]);
  const filled = after(document, pasteHtml(document, list, '<table><tr><td>1<td>2</table>')).slides[0]!.shapes;
  expect(filled).toMatchObject([{ type: 'table', placeholder: { index: 1 } }]);
  expect(after(document, pasteHtml(document, list, `<img src="${DATA}">`)).slides[0]!.shapes).toMatchObject([{ type: 'picture', placeholder: { index: 1 } }]);
  expect(pasteHtml(document, list, '<p> </p>').ops).toEqual([]);
});

test('text goes into a text, a line into the line', () => {
  const document = on('Blank', box('2', 'one two')), path = [...list, 0, 'text'], says = (edit: Edit<unknown>) => read((after(document, edit).slides[0]!.shapes[0] as Shape).text!);
  expect(says(pasteHtmlIntoText(document, select(path, 0, 3), '<p>a <b>b</b></p>'))).toBe('a <b> two');
  expect(says(pasteHtmlIntoText(document, caret(path, 7), '<ul><li>a<li>b</ul>'))).toBe('one twoa\n* b\n');
  expect(says(pasteIntoText(document, caret(path, 3), { text: '\r\nx' }))).toBe('one\nx two');
  expect(says(pasteIntoText(document, caret(path, 0), { fragment: copyText(document, select(path, 0, 4)) }))).toBe('one one two');
  expect(copyText(document, select(path, 0, 3), true).blocks[0]).toMatchObject({ content: [{ text: 'one', props: { size: 18, font: { latin: 'Aptos' }, color: { rgb: '000000' } } }] });
});

test('whole words get the spaces they need where they go, and leave none behind', () => {
  const document = on('Blank', box('2', 'one two three, four')), path = [...list, 0, 'text'], says = (edit: Edit<unknown>) => read((after(document, edit).slides[0]!.shapes[0] as Shape).text!);
  const words = (from: number, to: number) => ({ fragment: copyText(document, select(path, from, to)), words: areWords(document, select(path, from, to)) });
  expect(says(dropText(document, select(path, 4, 8), { path, offset: 13 }))).toBe('one three two, four');
  expect(says(dropText(document, select(path, 8, 13), { path, offset: 3 }, true))).toBe('one three two three, four');
  expect(says(dropText(document, select(path, 8, 13), { path, offset: 0 }))).toBe('three one two, four');
  expect(says(pasteIntoText(document, caret(path, 19), words(0, 3)))).toBe('one two three, four one');
  expect(says(pasteIntoText(document, caret(path, 2), words(4, 8)))).toBe('ontwo e two three, four'); // in the middle of a word it goes as it is
  expect(says(pasteIntoText(document, caret(path, 3), words(1, 3)))).toBe('onene two three, four'); // and so does a part of one
  expect(pasteIntoText(document, caret(path, 19), words(0, 3)).selection).toEqual(caret(path, 23));
  const copied = { text: words(0, 3).fragment, words: true } as const;
  expect(readClip(writeClip(copied))).toEqual(copied);
  expect(readClip(writeClip(copied).replace('"words":true', '"words":"yes"'))).toEqual({ text: copied.text });
});

// ---- out ----

test('shapes as a page that comes back as it was', () => {
  const text: RichText = { blocks: [paragraph([run('a'), run('b', { bold: true })]), paragraph('one', { bullet: { type: 'character', text: '•' } }), paragraph('deep', { level: 1, bullet: { type: 'number', scheme: 'romanLcPeriod' } }), paragraph('two', { bullet: { type: 'character', text: '•' } })] };
  const made: TableFrame = { ...table(1, 2, { x: 0, y: 0, width: 100 }), id: '3' }, document: Presentation = { ...on('Blank', box('2', text), made, { ...picture('p', { x: 0, y: 0, width: 30, height: 15 }), id: '4' }), media: { p: { type: 'image/png', data: PNG } } };
  const source = clipHtml(copyDrawings(document, at(0, 1, 2))!), pieces = piecesOfHtml(source, { looks: true });
  expect(source).toContain("<span style=\"font-family:'Aptos';font-size:18pt;font-weight:bold;color:#000000\">b</span>");
  expect(read((pieces[0] as { text: RichText }).text)).toBe('a<b>\n* one\n  1 deep\n* two');
  expect(pieces.map((piece) => Object.keys(piece)[0])).toEqual(['text', 'table', 'picture']);
  expect(pieces[2]).toMatchObject({ width: 30, height: 15, picture: { data: PNG } });
});

test('shapes and slides as pictures', () => {
  const red: Shape = { type: 'shape', id: '2', frame: { x: 100, y: 50, width: 20, height: 10 }, geometry: { preset: 'rect' }, fill: { type: 'solid', color: { rgb: 'FF0000' } } }, document = on('Blank', red, box('3', 'x'));
  const clip = copyDrawings(document, at(0))!, [page] = clipPages(clip, environment), [svg] = clipSvg(clip, environment);
  expect([page!.width, page!.height]).toEqual([20, 10]);
  expect(svg).toMatch(/^<svg[^>]*width="20pt" height="10pt"/);
  expect(clipHtml(clip, environment)).toContain('<img src="data:image/svg+xml;base64,');
  const createNew: NewCanvas = (width, height) => createCanvas(width, height) as unknown as OffscreenCanvas, png = decodePng(pagePng(page!, { createCanvas: createNew, scale: 1 }));
  expect([png.width, png.height, ...png.data.subarray(0, 4)]).toEqual([20, 10, 255, 0, 0, 255]);
  expect(clipSvg(copySlides(document, selectSlides(0))!, environment)[0]).toContain('width="960pt"');
});

test('drawings for a text or a sheet say themselves what they take from the slide', () => {
  const title: Shape = { type: 'shape', id: '2', name: 'Title', placeholder: { type: 'title' }, text: richText('A title') };
  const page = on('Title and Content', title, box('3', 'here', { link: { anchor: '256' } }), { ...picture('p', { x: 5, y: 5, width: 40, height: 20 }), id: '4' }), start = { ...page, media: { p: { type: 'image/png', data: PNG } } };
  const { drawings: [first, second, third], media } = sharedDrawings(copyDrawings(start, at(0, 1, 2))!)!;
  expect(first).toMatchObject({ type: 'shape', frame: { width: expect.any(Number) }, listStyle: { levels: { 0: { character: { size: 44, font: { latin: '+mj-lt' } } } } } });
  expect(second).toMatchObject({ listStyle: { levels: { 0: { character: { size: 18 } } } } });
  expect([first!.placeholder, second!.link, third!.type, Object.keys(media)]).toEqual([undefined, undefined, 'picture', ['p']]);
  expect(sharedDrawings(copyDrawings({ ...start, slides: [{ ...start.slides[0]!, shapes: [{ ...table(2, 2, { x: 0, y: 0, width: 100, height: 50 }), id: '9' }] }] }, at(0))!)).toBeUndefined();
});

test('drawings from a sheet come into the middle of the slide, with their files', () => {
  const far = { x: 5000, y: 9000, width: 100, height: 50 }, clip = { drawings: [{ ...box('1', 'text'), frame: far }, { ...picture('image1', { ...far, x: 5200 }), id: '1' }] as Drawing[], media: { image1: { type: 'image/png', data: PNG } } };
  const start = on('Blank', box('1', 'here')), { ops, selection } = pasteShared(start, list, clip), next = applyAll(start, ops), [, shape, image] = next.slides[0]!.shapes;
  expect(selection).toEqual(at(1, 2));
  expect([shape!.frame, image!.frame]).toEqual([{ ...far, x: start.width / 2 - 150, y: start.height / 2 - 25 }, { ...far, x: start.width / 2 + 50, y: start.height / 2 - 25 }]);
  expect(new Set(next.slides[0]!.shapes.map(({ id }) => id)).size).toBe(3);
  expect(Object.values(next.media)).toEqual([{ type: 'image/png', data: PNG }]);
});
