// Temporary: what is on each page of a file, and where Word's pages begin.
import { readFileSync } from 'node:fs';
import { labFonts } from '../tools/lab-fonts.ts';
const fonts = labFonts({ likeOffice: true, lineMeasures: 'windows' }); // as Word has them
import { findDocuments } from '../tools/documents.ts';
import { docx } from '../src/word/docx/index.ts';
import { layoutDocument } from '../src/word/layout/index.ts';
import { linesOf } from '../src/word/layout/testing.ts';
const [name, from = '0', to = '3', most = '60'] = process.argv.slice(2);
const [file] = await findDocuments(name!);
const document = await docx.read!(new Uint8Array(readFileSync(file!.path)), {});
const layout = layoutDocument(document, { fonts, markup: 'final' }).finish();
console.log(file!.path.split('/corpus/')[1], layout.pages.length, 'pages', document.body.blocks.length, 'blocks', JSON.stringify(document.settings.compatibility).slice(0, 300));
for (const page of layout.pages.slice(Number(from), Number(to))) {
  const { x, y, width, height } = page.body;
  console.log(`--- ${page.index + 1}: body ${[x, y, width, height].map((v) => v.toFixed(1))} of ${page.width}x${page.height}, starts at ${JSON.stringify(page.start.at).slice(0, 100)}, ${page.section.props.start ?? 'nextPage'}, notes ${page.notes.length}`);
  for (const band of page.bands) for (const column of band.columns) {
    const all = linesOf(column);
    for (const line of all.slice(0, Number(most))) console.log(`  ${line.slice(0, 110)}`);
    console.log(`  [${all.length} lines, ${column.floats.length} floats, height ${column.height.toFixed(1)}]`);
  }
}
