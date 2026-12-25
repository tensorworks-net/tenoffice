// Temporary: what fonts and measures the first line has.
import { readFileSync } from 'node:fs';
import { labFonts } from '../tools/lab-fonts.ts';
import { docx } from '../src/word/docx/index.ts';
import { layoutDocument } from '../src/word/layout/index.ts';
for (const options of [{ likeOffice: true, lineMeasures: 'windows' }, {}] as const) {
  const fonts = labFonts(options as never);
  const layout = layoutDocument(await docx.read!(readFileSync(process.argv[2]!), {}), { fonts, markup: 'final' }).finish();
  const block = layout.pages[0]!.bands[0]!.columns[0]!.blocks[0]!;
  if (block.type !== 'paragraph') continue;
  console.log(JSON.stringify(options), 'size', JSON.stringify(block.format.style), block.layout.lines[0]!.height);
  for (const { text, font } of block.layout.lines[0]!.fragments) console.log('  ', JSON.stringify(text), font && JSON.stringify({ family: font.family, size: font.size }), font && JSON.stringify(fonts.metrics(font)));
  console.log('   text', JSON.stringify(block.format.text(layout.pages[0]!.facts, 400).inlines.map((i) => ('style' in i ? (i.style as { font?: unknown }).font : 0))), 'mark', JSON.stringify(block.format.text(layout.pages[0]!.facts, 400).mark));
}
