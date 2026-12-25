// Temporary: a picture of a section whose text runs down the page.
import { writeFileSync } from 'node:fs';
import { canvas, fonts, paintOptions } from '../tools/environment.ts';
import { paintScene } from '../src/core/paint/canvas.ts';
import { embedded, paragraph, richText, run } from '../src/core/text/text.ts';
import { layoutDocument, paintPage } from '../src/word/layout/index.ts';
import { wordDocument } from '../src/word/layout/testing.ts';
const chinese = '相反，我的母亲却常常激励我，她告诉我：“阿里巴巴。” 2026年 page layout 测试。'.repeat(4), note = { type: 'footnote', content: richText([paragraph([embedded({ type: 'noteMark' } as never), run(' 注释 a note')])]) };
const table = { type: 'table', block: true, columns: [80, 80], props: { borders: { top: LINE(), bottom: LINE(), left: LINE(), right: LINE(), insideHorizontal: LINE(), insideVertical: LINE() } }, rows: [{ props: {}, cells: [{ props: {}, content: richText('甲 one') }, { props: {}, content: richText('乙 two') }] }] };
function LINE() { return { style: 'single', width: 0.5 }; }
const document = wordDocument([paragraph([run(chinese), embedded(note as never)]), table as never, paragraph(chinese), paragraph(chinese)], {
  headers: { h: richText('header, across as ever') }, defaults: { character: { size: 12, font: { latin: 'Times New Roman', eastAsian: 'SimSun' } }, paragraph: {} } as never,
  section: { width: 420, height: 300, marginTop: 40, marginBottom: 30, marginLeft: 30, marginRight: 50, headerDistance: 15, headers: { default: 'h' }, direction: process.argv[2] as never, columns: { count: 2, gap: 20, separator: true } } as never,
});
const layout = layoutDocument(document, { fonts }).finish(), page = paintPage(layout.context, layout.pages[0]!), { canvas: sheet, context } = canvas(page.width * 2, page.height * 2);
context.scale(2, 2);
await paintScene(context, page.scene, paintOptions);
writeFileSync(`${process.env['HOME']}/tenoffice/tmp/word-layout/vertical.png`, sheet.toBuffer('image/png'));
console.log(layout.pages.length, 'pages');
