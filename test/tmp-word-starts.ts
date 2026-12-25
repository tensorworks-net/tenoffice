// Temporary: whether our pages begin where Word's do, file by file, quickly.
import { readFileSync } from 'node:fs';
import { labFonts } from '../tools/lab-fonts.ts';
import { readZip } from '../src/core/package/zip.ts';
import { docx } from '../src/word/docx/index.ts';
import { layoutDocument } from '../src/word/layout/index.ts';
import { linesOf } from '../src/word/layout/testing.ts';
const fonts = labFonts({ likeOffice: true, lineMeasures: 'windows' });
for (const path of process.argv.slice(2)) {
  const data = new Uint8Array(readFileSync(path)), xml = new TextDecoder().decode(readZip(data).get('word/document.xml')!.read());
  const marks = xml.split('<w:lastRenderedPageBreak/>').slice(1).map((part) => part.replace(/<w:instrText[^]*?<\/w:instrText>/g, '').replace(/<[^>]*>/g, '').replace(/\s+/g, '').slice(0, 24));
  const layout = layoutDocument(await docx.read!(data, {}), { fonts, markup: 'final' }).finish();
  const ours = layout.pages.slice(1).map((page) => page.bands.flatMap((band) => band.columns.flatMap((column) => [...column.floats.flatMap((float) => (float.content ? linesOf(float.content) : [])), ...linesOf(column)])).map((line) => line.replace(/^\S+ ?/, '')).join('').replace(/\s+/g, '').slice(0, 24));
  console.log(`${path.split('/').at(-1)}: ${layout.pages.length} pages, ${marks.length + 1} by the marks`);
  for (let i = 0; i < Math.max(marks.length, ours.length) && i < 14; i++) console.log(`   ${marks[i] === ours[i] ? '=' : ' '} ${(marks[i] ?? '-').padEnd(26)} ${ours[i] ?? '-'}`);
}
