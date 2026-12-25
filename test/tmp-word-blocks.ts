// Temporary: the blocks of a page with their places and heights.
import { readFileSync } from 'node:fs';
import { labFonts } from '../tools/lab-fonts.ts';
import { docx } from '../src/word/docx/index.ts';
import { layoutDocument } from '../src/word/layout/index.ts';
const fonts = labFonts({ likeOffice: true, lineMeasures: 'windows' });
const page = layoutDocument(await docx.read!(readFileSync(process.argv[2]!), {}), { fonts, markup: 'final' }).pageAt(Number(process.argv[3] ?? 0))!;
for (const band of page.bands) for (const column of band.columns) for (const block of column.blocks) {
  if (block.type === 'table') for (const row of block.rows) console.log(`table at ${(column.y + block.y).toFixed(2)} row ${row.row} high ${row.height.toFixed(2)}, cells ${row.cells.map((cell) => `${cell.x.toFixed(2)}+${cell.width.toFixed(2)} margins ${JSON.stringify(block.format.rows[row.row]!.cells[cell.cell]!.margins)} content ${cell.content.height.toFixed(2)}`).join(' | ')}`);
  else if (block.type === 'paragraph') console.log(`paragraph at ${(column.y + block.y).toFixed(2)} high ${block.height.toFixed(2)} lines ${block.last - block.first} before ${block.format.before} after ${block.format.after}`);
}
