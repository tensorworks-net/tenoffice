import { expect, test } from 'vitest';
import { paragraph, run, type Paragraph } from '../../../core/text/text.ts';
import type { Style, Table, WordDocument } from '../../model.ts';
import { validate } from '../check.ts';
import { at, document, done, shown, table, tableIn } from '../testing.ts';
import { copy } from './copy.ts';
import { fromClipboard, pasteFrom, toClipboard, type Clipboard } from './exchange.ts';
import type { PasteMode } from './paste.ts';

const normal: Style = { type: 'paragraph', name: 'Normal', default: true, character: { size: 11 } }, heading: Style = { type: 'paragraph', name: 'heading 1', basedOn: 'Normal', character: { size: 20 } };
const start = document([paragraph('ab'), paragraph('c')], { styles: { Normal: normal, H1: heading } });
const pasted = (data: Clipboard, mode?: PasteMode, where = 'a|b', into = start): WordDocument => {
  const after = done(into, pasteFrom(into, at(into, where), data, mode)).document;
  expect(validate(after)).toEqual([]);
  return after;
};
const block = ({ body }: WordDocument, index: number): Paragraph => body.blocks[index] as Paragraph;

test('our own comes back as it was, and others get text', () => {
  const data = toClipboard(copy(start, at(start, '[ab\nc]'))!);
  expect(data['text/plain']).toBe('ab\nc');
  expect(shown(fromClipboard({ ...data, 'text/html': '<p>other</p>' })!)).toBe('ab\nc…');
  const cells = document([table([['a', 'b'], ['c', 'd']])]);
  expect(toClipboard(copy(cells, at(cells, '[a', 'd]'))!)['text/plain']).toBe('a\tb\nc\td\n');
});

test('what is none of ours though it says so is not taken for it', () => {
  expect(shown(pasted({ 'application/x-tenoffice-word+json': '{"tenoffice":1,"kind":"word"}', 'text/plain': 'x' }))).toBe('axb\nc');
});

test('plain text', () => {
  expect(shown(pasted({ 'text/plain': 'x\r\ny' }))).toBe('ax\nyb\nc');
  expect(shown(pasted({ 'text/plain': 'x', 'text/html': '<b>y</b>' }, 'text'))).toBe('axb\nc');
  expect(shown(pasted({ 'text/html': '<p>x<p><b>y</b>' }, 'text'))).toBe('ax\nyb\nc');
  expect(pasteFrom(start, at(start, 'a|b'), {}).ops).toEqual([]);
});

test('some words of a web page join the text', () => {
  const after = pasted({ 'text/html': "<meta charset='utf-8'><span style=\"color: rgb(255, 0, 0); font-size: 16px\">one <a href=\"https://a.example/\">two</a></span>" });
  expect(shown(after)).toBe('aone twob\nc');
  expect(block(after, 0).content.map(({ props }) => [props.color, props.link?.url])).toEqual([[undefined, undefined], [{ rgb: 'FF0000' }, undefined], [undefined, 'https://a.example/'], [undefined, undefined]]);
  expect(block(pasted({ 'text/html': '<span style="color: red; font-weight: bold">x</span>' }, 'merge'), 0).content[1]).toEqual(run('x', { bold: true, boldComplex: true }));
});

test('headings, lists and tables of a web page', () => {
  const after = pasted({ 'text/html': '<html><body><!--StartFragment--><h1>Title</h1><ol><li>one<ul><li>in it</li></ul></li></ol><table><tr><td>1</td><td>2</td></tr></table><p>end</p><!--EndFragment--></body></html>' }, 'useStyles', '|c');
  expect(shown(after)).toBe('ab\nTitle\none\nin it\n[1|2]\nend\nc');
  expect(block(after, 1).props.style).toBe('H1');
  const [one, inner] = [block(after, 2).props.list!, block(after, 3).props.list!];
  expect([one.level, inner.level]).toEqual([0, 1]);
  const levels = (id: string) => after.listDefinitions[after.lists[id]!.definition]!.levels;
  expect([levels(one.id)[0]!.format, levels(inner.id)[1]!.format]).toEqual(['decimal', 'bullet']);
});

test('Google Docs: its wrapper is not bold', () => {
  const after = pasted({ 'text/html': '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1a"><p dir="ltr" style="line-height:1.38;margin-top:0pt;margin-bottom:0pt;"><span style="font-size:11pt;font-family:Arial,sans-serif;color:#000000;font-weight:400;white-space:pre-wrap;">one </span><span style="font-size:11pt;font-family:Arial,sans-serif;font-weight:700;white-space:pre-wrap;">two</span></p><ul style="margin-top:0;margin-bottom:0;"><li dir="ltr" style="list-style-type:disc;font-size:11pt;font-family:Arial,sans-serif;" aria-level="1"><p dir="ltr" role="presentation"><span style="font-size:11pt;">item</span></p></li></ul></b><br class="Apple-interchange-newline">' }, 'keepLook', '|c');
  expect(shown(after)).toMatch(/^ab\none two\nitem\n/);
  expect(block(after, 1).content.map(({ text, props }) => [text, props.bold ?? false, props.font?.latin])).toEqual([['one ', false, 'Arial'], ['two', true, 'Arial']]);
  expect(block(after, 2).props.list).toBeDefined();
});

test('Word: styles by their names, lists by what it says of them, no codes', () => {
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
  const after = pasted({ 'text/html': page }, 'useStyles', '|c');
  expect(shown(after)).toBe('ab\nHead\nsome text\nfirst\nc');
  expect(block(after, 1).props.style).toBe('H1');
  expect(after.styles['H1']).toEqual(heading);
  expect(block(after, 2).content.map(({ props }) => props.bold ?? false)).toEqual([false, true]);
  const { list } = block(after, 3).props;
  expect(after.listDefinitions[after.lists[list!.id]!.definition]!.levels[0]).toMatchObject({ format: 'decimal', text: '%1.' });
});

test('cells of a spreadsheet go into the cells of a table', () => {
  const into = document([table([['a', 'b'], ['c', 'd']])]);
  const after = pasted({ 'text/html': '<table border=0><col width=64><tr height=20><td align=right>1</td><td>x</td></tr></table>' }, undefined, '|c', into);
  expect((tableIn(after) as Table).rows.map(({ cells }) => cells.map(({ content }) => shown(content)))).toEqual([['a', 'b'], ['1', 'x']]);
});

test('RTF, where there is nothing better', () => {
  expect(shown(pasted({ 'text/rtf': '{\\rtf1\\ansi x{\\b y}}', 'text/plain': 'z' }))).toBe('axyb\nc');
});
