import { expect, test } from 'vitest';
import { paragraph, run, type Paragraph } from '../../../core/text/text.ts';
import type { Style, Table, WordDocument } from '../../model.ts';
import { validate } from '../check.ts';
import { toggleList } from '../lists.ts';
import { at, document, done, shown, table, tableIn } from '../testing.ts';
import { copy } from './copy.ts';
import { clipboardWriter, fromClipboard, type Clipboard } from './exchange.ts';
import { paste, type PasteMode } from './paste.ts';

const normal: Style = { type: 'paragraph', name: 'Normal', default: true, character: { size: 11 } }, heading: Style = { type: 'paragraph', name: 'heading 1', basedOn: 'Normal', character: { size: 20 } };
const start = document([paragraph('ab'), paragraph('c')], { styles: { Normal: normal, H1: heading } });
const pasted = async (data: Clipboard, mode?: PasteMode, where = 'a|b', into = start): Promise<WordDocument> => {
  const after = done(into, paste(into, at(into, where), (await fromClipboard(data, mode))!, mode)).document;
  expect(validate(after)).toEqual([]);
  return after;
};
const toClipboard = await clipboardWriter();
const elsewhere = ({ 'text/html': html }: Clipboard): Clipboard => ({ 'text/html': html!.replace(/<!--tenoffice .*?-->/, '') }); // where nobody knows what was copied here last
const block = ({ body }: WordDocument, index: number): Paragraph => body.blocks[index] as Paragraph;

test('our own comes back as it was, and others get text', async () => {
  const data = toClipboard(copy(start, at(start, '[ab\nc]'))!);
  expect(data['text/plain']).toBe('ab\nc');
  expect(shown(await fromClipboard({ ...data, 'text/html': '<p>other</p>' }) as WordDocument)).toBe('ab\nc…');
  const cells = document([table([['a', 'b'], ['c', 'd']])]);
  expect(toClipboard(copy(cells, at(cells, '[a', 'd]'))!)['text/plain']).toBe('a\tb\nc\td\n');
});

test('nor is anything lost where a browser only knows the types that are everywhere', async () => {
  const kept = document([paragraph([run('ab', { emphasis: 'dot' })])]), { 'text/html': html, 'text/plain': plain } = toClipboard(copy(kept, at(kept, '[a', 'b]'))!), clipboard = { 'text/html': html!, 'text/plain': plain! };
  expect(block(await fromClipboard(clipboard) as WordDocument, 0).content[0]!.props.emphasis).toBe('dot');
  toClipboard(copy(start, at(start, '[a', 'b]'))!);
  expect(block(await fromClipboard(clipboard) as WordDocument, 0).content[0]!.props.emphasis).toBeUndefined(); // something else has been copied since
});

test('a copy as HTML comes back with its looks, lists and tables', async () => {
  const from = document([paragraph('Title', { style: 'H1' }), paragraph([run('a '), run('b', { bold: true })]), table([['1', '2']]), paragraph('end')], { styles: { Normal: normal, H1: heading } });
  const listed = done(from, toggleList(from, at(from, '[a b]'), 'number')).document, data = toClipboard(copy(listed, at(listed, '[Title', 'end]'))!);
  expect(data['text/html']).toMatch(/^(?:<style>[^<]*<\/style>)?<h1/);
  const after = await pasted(elsewhere(data), 'useStyles', '|c');
  expect(shown(after)).toBe('ab\nTitle\na b\n[1|2]\nendc');
  expect([block(after, 1).props.style, block(after, 2).content.map(({ props }) => props.bold ?? false), block(after, 2).props.list?.level]).toEqual(['H1', [false, true], 0]);
});

test('whether the end of the last paragraph has been copied as well', async () => {
  const two = document('one\ntwo\n'), html = (end: string): Clipboard => elsewhere(toClipboard(copy(two, at(two, '[one', end))!));
  expect(shown(await pasted(html('two]')))).toBe('aone\ntwob\nc');
  expect(shown(await pasted(html('two\n]')))).toBe('aone\ntwo\nb\nc');
  const cells = document([table([['1', '2']])]);
  expect(shown(await pasted(elsewhere(toClipboard(copy(cells, at(cells, '[1', '2]'))!))))).toBe('a\n[1|2]\nb\nc');
  expect(shown(await pasted({ 'text/rtf': toClipboard(copy(cells, at(cells, '[1', '2]'))!)['text/rtf']! }))).toBe('a\n[1|2]\nb\nc');
  const word = (body: string): string => `<html><head><meta name=Generator content="Microsoft Word 15"></head><body><!--StartFragment--><p class=MsoNormal>one</p>${body}<!--EndFragment--></body></html>`;
  expect(shown(await pasted({ 'text/html': word('<p class=MsoNormal>two</p>') }))).toBe('aone\ntwo\nb\nc');
  expect(shown(await pasted({ 'text/html': word('<span>two</span>') }))).toBe('aone\ntwob\nc');
});

test('Word: its RTF has the pictures, and what others put there does not count', async () => {
  const rtf = '{\\rtf1 {\\b x}y}', page = (head: string): string => `<html><head>${head}</head><body><p>html</p></body></html>`;
  expect(shown(await pasted({ 'text/html': page('<meta name=ProgId content=Word.Document>'), 'text/rtf': rtf }))).toBe('axyb\nc');
  expect(shown(await pasted({ 'text/html': page('<meta name=ProgId content=Excel.Sheet>'), 'text/rtf': rtf }))).toContain('html');
});

test('cells of a spreadsheet stay close, though paragraphs have room between them here', async () => {
  const start = document('', { styles: { Normal: { ...normal, paragraph: { spaceAfter: 8, lineSpacing: { multiple: 1.15 } } } } });
  const after = await pasted({ 'text/html': '<table><tr><td>1</td></tr></table><p>x</p>' }, 'useStyles', '|', start);
  expect((tableIn(after).rows[0]!.cells[0]!.content.blocks[0] as Paragraph).props).toEqual({ spaceBefore: 0, spaceAfter: 0, lineSpacing: { multiple: 1 } });
  expect(block(after, 1).props.spaceAfter).toBeUndefined();
});

test('what is none of ours though it says so is not taken for it', async () => {
  expect(shown(await pasted({ 'application/x-tenoffice-word+json': '{"tenoffice":1,"kind":"word"}', 'text/plain': 'x' }))).toBe('axb\nc');
});

test('plain text', async () => {
  expect(shown(await pasted({ 'text/plain': 'x\r\ny' }))).toBe('ax\nyb\nc');
  expect(shown(await pasted({ 'text/plain': 'x', 'text/html': '<b>y</b>' }, 'text'))).toBe('axb\nc');
  expect(shown(await pasted({ 'text/html': '<p>x<p><b>y</b>' }, 'text'))).toBe('ax\nyb\nc');
  expect(await fromClipboard({})).toBeUndefined();
});

test('some words of a web page join the text', async () => {
  const after = await pasted({ 'text/html': "<meta charset='utf-8'><span style=\"color: rgb(255, 0, 0); font-size: 16px\">one <a href=\"https://a.example/\">two</a></span>" });
  expect(shown(after)).toBe('aone twob\nc');
  expect(block(after, 0).content.map(({ props }) => [props.color, props.link?.url])).toEqual([[undefined, undefined], [{ rgb: 'FF0000' }, undefined], [undefined, 'https://a.example/'], [undefined, undefined]]);
  expect(block(await pasted({ 'text/html': '<span style="color: red; font-weight: bold">x</span>' }, 'merge'), 0).content[1]).toEqual(run('x', { bold: true, boldComplex: true }));
});

test('headings, lists and tables of a web page', async () => {
  const after = await pasted({ 'text/html': '<html><body><!--StartFragment--><h1>Title</h1><ol><li>one<ul><li>in it</li></ul></li></ol><table><tr><td>1</td><td>2</td></tr></table><p>end</p><!--EndFragment--></body></html>' }, 'useStyles', '|c');
  expect(shown(after)).toBe('ab\nTitle\none\nin it\n[1|2]\nendc');
  expect(block(after, 1).props.style).toBe('H1');
  const [one, inner] = [block(after, 2).props.list!, block(after, 3).props.list!];
  expect([one.level, inner.level]).toEqual([0, 1]);
  const levels = (id: string) => after.listDefinitions[after.lists[id]!.definition]!.levels;
  expect([levels(one.id)[0]!.format, levels(inner.id)[1]!.format]).toEqual(['decimal', 'bullet']);
});

test('Google Docs: its wrapper is not bold', async () => {
  const after = await pasted({ 'text/html': '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1a"><p dir="ltr" style="line-height:1.38;margin-top:0pt;margin-bottom:0pt;"><span style="font-size:11pt;font-family:Arial,sans-serif;color:#000000;font-weight:400;white-space:pre-wrap;">one </span><span style="font-size:11pt;font-family:Arial,sans-serif;font-weight:700;white-space:pre-wrap;">two</span></p><ul style="margin-top:0;margin-bottom:0;"><li dir="ltr" style="list-style-type:disc;font-size:11pt;font-family:Arial,sans-serif;" aria-level="1"><p dir="ltr" role="presentation"><span style="font-size:11pt;">item</span></p></li></ul></b><br class="Apple-interchange-newline">' }, 'keepLook', '|c');
  expect(shown(after)).toMatch(/^ab\none two\nitem\n/);
  expect(block(after, 1).content.map(({ text, props }) => [text, props.bold ?? false, props.font?.latin])).toEqual([['one ', false, 'Arial'], ['two', true, 'Arial']]);
  expect(block(after, 2).props.list).toBeDefined();
});

test('Word: styles by their names, lists by what it says of them, no codes', async () => {
  const page = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta name=Generator content="Microsoft Word 15"><style><!--
 p.MsoNormal, li.MsoNormal {mso-style-parent:""; margin:0in; font-size:12.0pt; font-family:"Aptos",sans-serif;}
 h1 {mso-style-link:"Heading 1 Char"; mso-style-next:Normal; margin:0in; font-size:20.0pt; font-family:"Aptos Display",sans-serif;}
 p.MsoListParagraph {margin-left:.5in; mso-add-space:auto; font-size:12.0pt;}
 @list l0 {mso-list-id:1; mso-list-type:hybrid; mso-list-template-ids:1 2;}
 @list l0:level1 {mso-level-tab-stop:none; mso-level-number-position:left; text-indent:-.25in;}
 ol {margin-bottom:0in;} --></style></head><body lang=EN-US><!--StartFragment-->
 <h1>Head<o:p></o:p></h1>
 <p class=MsoNormal>some <b>text</b><o:p></o:p></p>
 <p class=MsoListParagraph style='text-indent:-.25in;mso-list:l0 level1 lfo1'><![if !supportLists]><span style='mso-list:Ignore'>1.<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp; </span></span><![endif]>first<o:p></o:p></p>
 <!--EndFragment--></body></html>`;
  const after = await pasted({ 'text/html': page }, 'useStyles', '|c');
  expect(shown(after)).toBe('ab\nHead\nsome text\nfirst\nc');
  expect(block(after, 1).props.style).toBe('H1');
  expect(after.styles['H1']).toEqual(heading);
  expect(block(after, 2).content.map(({ props }) => props.bold ?? false)).toEqual([false, true]);
  const { list } = block(after, 3).props;
  expect(after.listDefinitions[after.lists[list!.id]!.definition]!.levels[0]).toMatchObject({ format: 'decimal', text: '%1.' });
});

test('cells of a spreadsheet go into the cells of a table', async () => {
  const into = document([table([['a', 'b'], ['c', 'd']])]);
  const after = await pasted({ 'text/html': '<table border=0><col width=64><tr height=20><td align=right>1</td><td>x</td></tr></table>' }, undefined, '|c', into);
  expect((tableIn(after) as Table).rows.map(({ cells }) => cells.map(({ content }) => shown(content)))).toEqual([['a', 'b'], ['1', 'x']]);
});

test('RTF, where there is nothing better', async () => {
  expect(shown(await pasted({ 'text/rtf': '{\\rtf1\\ansi x{\\b y}}', 'text/plain': 'z' }))).toBe('axyb\nc');
  expect(shown(await pasted({ 'text/rtf': '{\\rtf1\\ansi x\\par y}' }))).toBe('ax\nyb\nc');
});

test('a copy as RTF comes back, and only what was selected of its last paragraph', async () => {
  const from = document([paragraph('Title', { style: 'H1' }), paragraph([run('é你 '), run('b', { bold: true })]), table([['1', '2']]), paragraph('end')], { styles: { Normal: normal, H1: heading } });
  const rtf = toClipboard(copy(from, at(from, '[Title', 'en]d'))!)['text/rtf']!, after = await pasted({ 'text/rtf': rtf }, 'useStyles', '|c');
  expect(rtf).toMatch(/^[\0-\x7f]*$/);
  expect(shown(after)).toBe('ab\nTitle\né你 b\n[1|2]\nenc');
  expect([block(after, 1).props.style, block(after, 2).content.map(({ props }) => props.bold ?? false)]).toEqual(['H1', [false, true]]);
});
