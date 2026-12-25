// Temporary: rows of a page with the lines of each cell, how full each line is, and how much the next word lacks.
import { readFileSync } from 'node:fs';
import { labFonts } from '../tools/lab-fonts.ts';
const fonts = labFonts({ likeOffice: true, lineMeasures: 'windows' }); // as Word has them
import { findDocuments } from '../tools/documents.ts';
import { docx } from '../src/word/docx/index.ts';
import { layoutDocument } from '../src/word/layout/index.ts';
const [name, page = '1'] = process.argv.slice(2), [file] = await findDocuments(name!);
const layout = layoutDocument(await docx.read!(new Uint8Array(readFileSync(file!.path)), {}), { fonts, markup: 'final' }), laid = layout.pageAt(Number(page) - 1)!;
for (const band of laid.bands) for (const column of band.columns) for (const block of column.blocks) if (block.type === 'table') for (const row of block.rows) {
  console.log(`row ${row.row}${row.repeated ? ' repeated' : ''} y ${(column.y + block.y + row.y).toFixed(2)} height ${row.height.toFixed(2)}`);
  for (const cell of row.cells) for (const inner of cell.content.blocks) if (inner.type === 'paragraph') for (const [i, line] of inner.layout.lines.entries()) {
    const words = line.fragments.map((fragment) => fragment.text ?? '').join(''), next = inner.layout.lines[i + 1]?.fragments.map((fragment) => fragment.text ?? '').join('').split(' ')[0];
    const lacks = next ? line.width + (line.fragments[0]?.font ? fonts.width(` ${next}`, line.fragments[0].font) : 0) - inner.width : -99;
    console.log(`    ${i >= inner.first && i < inner.last ? ' ' : '-'} ${line.width.toFixed(2)} of ${inner.width.toFixed(2)}  ${words}${lacks > -99 && Math.abs(lacks) < 2.5 ? `   <<< "${next}" lacks ${lacks.toFixed(2)}` : ''}`);
  }
}
