// Temporary: how the header of a page is laid out.
import { readFileSync } from 'node:fs';
import { labFonts } from '../tools/lab-fonts.ts';
import { docx } from '../src/word/docx/index.ts';
import { layoutDocument } from '../src/word/layout/index.ts';
const fonts = labFonts({ likeOffice: true, lineMeasures: 'windows' }), [path, page = '1'] = process.argv.slice(2);
const layout = layoutDocument(await docx.read!(new Uint8Array(readFileSync(path!)), {}), { fonts, markup: 'final' }), laid = layout.pageAt(Number(page) - 1)!;
for (const part of [laid.header, laid.footer]) {
  if (!part) continue;
  const { content } = part;
  console.log(`at ${content.y.toFixed(2)}, ${content.height.toFixed(2)} high, floats ${JSON.stringify(content.floats.map(({ block, x, y, width, height }) => ({ block, x, y, width, height })))}`);
  for (const block of content.blocks) console.log('  ', block.type, block.y.toFixed(2), 'height' in block ? block.height.toFixed(2) : '', block.type === 'paragraph' ? block.layout.lines.map((line) => `${line.top.toFixed(1)}+${line.height.toFixed(1)}`).join(' ') : '');
}
