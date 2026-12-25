// Temporary: a picture of changed rows, a floating table across two pages, and a picture in a cell.
import { writeFileSync } from 'node:fs';
import { canvas, fonts, paintOptions } from '../tools/environment.ts';
import { paintScene } from '../src/core/paint/canvas.ts';
import { paragraph, richText } from '../src/core/text/text.ts';
import { layoutDocument, paintPage } from '../src/word/layout/index.ts';
import { wordDocument } from '../src/word/layout/testing.ts';
const LINE = { style: 'single', width: 0.5 }, borders = { top: LINE, bottom: LINE, left: LINE, right: LINE, insideHorizontal: LINE, insideVertical: LINE };
const change = { id: '1', author: 'A', date: '2026-01-01T00:00:00Z' };
const row = (text: string, props = {}) => ({ props, cells: [{ props: {}, content: richText(text) }, { props: {}, content: richText(`${text}, second`) }] });
const table = (rows: unknown[], props = {}, columns = [70, 90]) => ({ type: 'table', block: true, columns, props: { borders, ...props }, rows }) as never;
const words = 'Text that goes around the table, for as long as there is any of it beside. '.repeat(7);
const document = wordDocument([
  paragraph('Changed rows:'), table([row('kept'), row('inserted', { inserted: change }), row('deleted', { deleted: change })]), paragraph(words),
  table([row('head', { header: true }), ...Array.from({ length: 9 }, (_, i) => row(`row ${i + 1}`))], { floating: { x: { relativeTo: 'margin', align: 'right' }, y: { relativeTo: 'paragraph', offset: 4 }, margin: { start: 9, end: 9 } } }),
  paragraph(words), paragraph(words)], { defaults: { character: { size: 11, font: { latin: 'Times New Roman' } }, paragraph: {} } as never,
  section: { width: 360, height: 330, marginTop: 30, marginBottom: 30, marginLeft: 30, marginRight: 30 } as never });
const layout = layoutDocument(document, { fonts }).finish(), pages = layout.pages.slice(0, 2).map((page) => paintPage(layout.context, page));
const { canvas: sheet, context } = canvas(1100, 500);
context.scale(1.5, 1.5);
for (const [i, page] of pages.entries()) { context.save(); context.translate(i * 367, 0); paintScene(context, page.scene, paintOptions); context.restore(); }
writeFileSync(`${process.env['HOME']}/tenoffice/tmp/word-layout/rows.png`, sheet.toBuffer('image/png'));
console.log(layout.pages.length, 'pages');
