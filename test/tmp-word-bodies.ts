// Temporary: the room for the text on each page.
import { readFileSync } from 'node:fs';
import { labFonts } from '../tools/lab-fonts.ts';
import { docx } from '../src/word/docx/index.ts';
import { layoutDocument } from '../src/word/layout/index.ts';
import { linesOf } from '../src/word/layout/testing.ts';
const fonts = labFonts({ likeOffice: true, lineMeasures: 'windows' });
for (const path of process.argv.slice(2)) {
  const layout = layoutDocument(await docx.read!(readFileSync(path), {}), { fonts, markup: 'final' }).finish();
  console.log(path.split('/').at(-1));
  for (const page of layout.pages.slice(0, 8)) {
    const told = (area?: { content: Parameters<typeof linesOf>[0] }): string => (area ? `${area.content.y.toFixed(1)} high ${area.content.height.toFixed(1)}, ${area.content.floats.length} floats, ${linesOf(area.content).slice(0, 3).join(' / ').slice(0, 90)}` : 'none');
    console.log(`  page ${page.index + 1}: body ${page.body.y.toFixed(1)} + ${page.body.height.toFixed(1)} = ${(page.body.y + page.body.height).toFixed(1)} of ${page.height}; header ${told(page.header)}; footer ${told(page.footer)}`);
  }
}
