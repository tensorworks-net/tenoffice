// Temporary: the end of our page and the lines around the place where Word broke it, for the first page that differs.
import { readFileSync } from 'node:fs';
import { labFonts } from '../tools/lab-fonts.ts';
const fonts = labFonts({ likeOffice: true, lineMeasures: 'windows' }); // as Word has them
import { findDocuments } from '../tools/documents.ts';
import { docx } from '../src/word/docx/index.ts';
import { layoutDocument } from '../src/word/layout/index.ts';
import { linesOf } from '../src/word/layout/testing.ts';
for (const spec of process.argv.slice(2)) {
  const [name, wanted, pageText = '1'] = spec.split('@'), page = Number(pageText) - 1;
  const [file] = await findDocuments(name!);
  const document = await docx.read!(new Uint8Array(readFileSync(file!.path)), {}), layout = layoutDocument(document, { fonts, markup: 'final' }).finish();
  const { compatibilityMode = '-' } = document.settings.compatibility, laid = layout.pages[page]!, { x, y, width, height } = laid.body, p = laid.section.props;
  console.log(`\n=== ${name}: ${layout.pages.length} pages, mode ${compatibilityMode}, flags ${Object.keys(document.settings.compatibility).slice(0, 14).join(' ')}`);
  console.log(`page ${page + 1}: body ${[x, y, width, height].map((v) => v.toFixed(1)).join(' ')} bottom ${(y + height).toFixed(1)}, margins ${p.marginTop} ${p.marginBottom}, grid ${JSON.stringify(p.grid ?? null)}, notes ${laid.notes.length}`);
  const lines = layout.pages.slice(page, page + 2).flatMap((one) => one.bands.flatMap((band) => band.columns.flatMap((column) => [...linesOf(column), `  (end of column, page ${one.index + 1}, ${column.floats.length} floats)`])));
  for (const note of [...laid.separators, ...laid.notes.map(({ content }) => content)]) for (const line of linesOf(note)) console.log(`   note ${line.slice(0, 170)}`);
  console.log(`   notes end at ${laid.notes.at(-1) ? (laid.notes.at(-1)!.content.y + laid.notes.at(-1)!.content.height).toFixed(1) : '-'}`);
  const clean = (text: string): string => text.replace(/\s/g, ''), at = lines.findIndex((line) => clean(line.replace(/^\S+ /, '')).includes(clean(wanted ?? '').slice(0, 14)));
  const end = lines.findLastIndex((line) => line.startsWith(`  (end of column, page ${page + 1},`));
  const from = Math.min(at < 0 ? end : at, end) - 5, to = Math.max(at, end) + 3;
  for (const line of lines.slice(Math.max(from, 0), Math.min(to, from + 34))) console.log(`  ${line === lines[at] ? '>>' : '  '} ${line.slice(0, 130)}`);
}
