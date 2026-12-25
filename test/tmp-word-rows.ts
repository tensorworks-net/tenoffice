// Temporary: how the rows of a page come to their height, and what is left below the last one.
import { readFileSync } from 'node:fs';
import { labFonts } from '../tools/lab-fonts.ts';
const fonts = labFonts({ likeOffice: true, lineMeasures: 'windows' }); // as Word has them
import { docx } from '../src/word/docx/index.ts';
import { layoutDocument } from '../src/word/layout/index.ts';
for (const spec of process.argv.slice(2)) {
  const [path, pageText = '1'] = spec.split('@'), document = await docx.read!(new Uint8Array(readFileSync(path!)), {}), layout = layoutDocument(document, { fonts, markup: 'final' }).finish();
  const page = layout.pages[Number(pageText) - 1]!, column = page.bands.at(-1)!.columns.at(-1)!, table = [...column.blocks].reverse().find((block) => block.type === 'table');
  console.log(`\n=== ${path!.split('/').at(-1)}, mode ${document.settings.compatibility.compatibilityMode ?? '-'}, page ${pageText}: body to ${(page.body.y + page.body.height).toFixed(2)}, notes ${page.notes.length}`);
  if (table?.type !== 'table') { console.log('  no table'); continue; }
  const { rows, format, grid } = table, measured = layout.context.table(format, column.width, page.facts), top = column.y + table.y, last = rows.at(-1)!;
  console.log(`  table at ${top.toFixed(2)}, ${rows.length} rows end at ${(top + last.y + last.height).toFixed(2)}, left ${(page.body.y + page.body.height - top - last.y - last.height).toFixed(2)}; next row ${(measured.rows[last.row + 1] ?? 0).toFixed(2)}`);
  console.log(`  props ${JSON.stringify({ ...format.props, borders: undefined }).slice(0, 200)} columns ${grid.edges.map((edge) => edge.toFixed(1)).join(' ')}`);
  for (const row of rows.slice(-3)) {
    const own = format.rows[row.row]!, cell = own.cells[0]!, first = row.cells[0]?.content.blocks[0];
    console.log(`  row ${row.row}: height ${row.height.toFixed(2)} asked ${JSON.stringify(own.props.height ?? null)} edges ${measured.edges.slice(row.row, row.row + 2).map((edge) => edge.toFixed(2)).join(' ')} margins ${JSON.stringify(cell.margins)} content ${row.cells.map((one) => one.content.height.toFixed(2)).join(' ')} line ${first?.type === 'paragraph' ? first.layout.lines[0]!.height.toFixed(3) : '-'} font ${first?.type === 'paragraph' ? JSON.stringify(first.layout.lines[0]!.fragments[0]?.style.font.latin) + ' ' + first.layout.lines[0]!.fragments[0]?.style.size : ''} spacing ${first?.type === 'paragraph' ? JSON.stringify({ before: first.format.before, after: first.format.after, line: first.format.props.lineSpacing }) : ''}`);
  }
}
