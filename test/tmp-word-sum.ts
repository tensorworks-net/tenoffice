// Temporary: how high the rows are that Word has on each page of the first table, and how much room there is.
import { readFileSync } from 'node:fs';
import { labFonts } from '../tools/lab-fonts.ts';
import { readZip } from '../src/core/package/zip.ts';
import { docx } from '../src/word/docx/index.ts';
import { layoutDocument } from '../src/word/layout/index.ts';
const fonts = labFonts({ likeOffice: true, lineMeasures: 'windows' });
for (const path of process.argv.slice(2).filter((arg) => arg !== '--floating')) {
  const data = new Uint8Array(readFileSync(path)), xml = new TextDecoder().decode(readZip(data).get('word/document.xml')!.read());
  const layout = layoutDocument(await docx.read!(data, {}), { fonts, markup: 'final' }), page = layout.pageAt(0)!, { source } = layout.context;
  const index = source.document.body.blocks.findIndex((block, i) => { const one = source.body.format(i); return one.kind === 'table' && (one.props.floating !== undefined || !process.argv.includes('--floating')); }), format = source.body.format(index);
  if (format.kind !== 'table') continue;
  const { rows, headerRows } = layout.context.table(format, page.body.width, page.facts);
  const body = xml.slice(xml.indexOf('<w:tbl>'), xml.indexOf('</w:tbl>')), marked = body.split(/<w:tr[ >]/).slice(1).map((row) => row.includes('<w:lastRenderedPageBreak/>'));
  console.log(`${path.split('/').at(-1)}: body ${page.body.height.toFixed(1)}, ${rows.length} rows, ${headerRows} headers of ${rows.slice(0, headerRows).reduce((a, b) => a + b, 0).toFixed(1)}, floating ${JSON.stringify(format.props.floating ?? null).slice(0, 160)}`);
  let sum = 0, from = 0;
  const line = (to: number): void => console.log(`   rows ${from} to ${to - 1}: ${sum.toFixed(1)}, the next one ${(rows[to] ?? 0).toFixed(1)}`);
  for (let i = 0; i < rows.length; i++) { if (marked[i] && i) { line(i); sum = 0; from = i; } sum += rows[i]!; }
  line(rows.length);
}
