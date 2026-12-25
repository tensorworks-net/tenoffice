// Temporary: lines that stand in a narrow room beside something that floats.
import { readFileSync } from 'node:fs';
import { labFonts } from '../tools/lab-fonts.ts';
const fonts = labFonts({ likeOffice: true, lineMeasures: 'windows' }); // as Word has them
import { findDocuments } from '../tools/documents.ts';
import { docx } from '../src/word/docx/index.ts';
import { layoutDocument } from '../src/word/layout/index.ts';
import type { StoryFragment } from '../src/word/layout/types.ts';
for (const name of process.argv.slice(2)) {
  const [file] = await findDocuments(name), document = await docx.read!(new Uint8Array(readFileSync(file!.path)), {}), layout = layoutDocument(document, { fonts, markup: 'final' }).finish();
  console.log(`\n=== ${name}: ${layout.pages.length} pages, mode ${document.settings.compatibility.compatibilityMode ?? '-'}`);
  let shown = 0;
  const look = (story: StoryFragment, page: number, where: string): void => {
    for (const float of story.floats) if (shown < 40) console.log(`  page ${page} ${where}: float at ${[story.x + float.x, story.y + float.y, float.width, float.height].map((v) => v.toFixed(1)).join(' ')} ${float.drawing ? `drawing wrap ${float.drawing.anchor?.wrap} ${float.drawing.anchor?.wrapSide ?? ''} margins ${JSON.stringify(float.drawing.margin ?? {})}` : 'table or frame'} in a column from ${story.x.toFixed(1)} to ${(story.x + story.width).toFixed(1)}`);
    for (const block of story.blocks) {
      if (block.type === 'table') for (const row of block.rows) for (const cell of row.cells) look({ ...cell.content, x: story.x + block.x + cell.x + cell.content.x, y: story.y + block.y + cell.y + cell.content.y }, page, 'cell');
      if (block.type !== 'paragraph') continue;
      for (const line of block.layout.lines.slice(block.first, block.last)) {
        const room = (line as { room?: number }).room, text = line.fragments.map(({ text: own = '' }) => own).join('');
        if (story.floats.length && line.x > 5 && ++shown < 40) console.log(`      line at ${(story.x + block.x + line.x).toFixed(1)} width ${line.width.toFixed(1)}${room === undefined ? '' : ` room ${room}`}: ${text.slice(0, 50)}`);
      }
    }
  };
  for (const [i, page] of layout.pages.entries()) for (const band of page.bands) for (const column of band.columns) look(column, i + 1, 'body');
}
