// Temporary: text boxes that fit themselves to their text, as high as Word saved them, next to ours.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';
import { labFonts } from '../tools/lab-fonts.ts';
import { isZip, readZip } from '../src/core/package/zip.ts';
import { docx } from '../src/word/docx/index.ts';
import { layoutDocument } from '../src/word/layout/index.ts';
import { shapeSize } from '../src/word/layout/shapes.ts';
const fonts = labFonts({ likeOffice: true, lineMeasures: 'windows' }), found: unknown[] = [], until = Date.now() + 14 * 60_000;
let files = 0;
for (const { path } of await corpus('word')) {
  if (!/\.docx$/i.test(path) || Date.now() > until) continue;
  try {
    const data = new Uint8Array(readFileSync(join(LAB, 'corpus', path)));
    if (!isZip(data)) continue;
    const zip = readZip(data), text = (name: string) => new TextDecoder().decode(zip.get(name)?.read());
    if (!/<Application>Microsoft (Office )?Word/.test(text('docProps/app.xml')) || !text('word/document.xml').includes('spAutoFit')) continue;
    files++;
    const document = await docx.read!(data, {}), layout = layoutDocument(document, { fonts, markup: 'final' }), page = layout.pageAt(0)!;
    const seen = new Set<unknown>();
    const look = (value: unknown): void => {
      if (typeof value !== 'object' || value === null || seen.has(value)) return;
      seen.add(value);
      const shape = value as { type?: string; text?: { blocks: unknown[] }; body?: { fit?: { type: string }; wrap?: boolean }; frame?: { height?: number; width?: number }; textFlow?: unknown };
      if (shape.type === 'shape' && shape.text && !shape.textFlow && shape.body?.fit?.type === 'shape' && shape.frame?.height && shape.body.wrap !== false) {
        const ours = shapeSize(layout.context, shape as never, page.facts).height, story = layout.context.source.story(shape.text as never);
        const { fragment } = layout.context.cell(story, 1, page.facts);
        const lines: unknown[] = [];
        // laid out as wide as it is, for the lines
        const width = shape.frame.width! - 14.4, laid = layout.context.cell(layout.context.source.story(shape.text as never), Math.max(width, 1), page.facts).fragment;
        for (const block of laid.blocks) if (block.type === 'paragraph') lines.push({ n: block.last - block.first, h: block.layout.lines.map((line) => +line.height.toFixed(4)), before: block.format.before, after: block.format.after, spacing: block.format.props.lineSpacing, fonts: [...new Set(block.layout.lines.flatMap((line) => line.fragments.map((f) => f.font && `${f.font.family} ${f.font.size}${f.font.bold ? ' b' : ''}${f.font.italic ? ' i' : ''}`)))] });
          else lines.push(block.type);
        void fragment;
        found.push({ path, word: shape.frame.height, ours, lines });
      }
      for (const inner of Object.values(value)) look(inner);
    };
    look(document.body);
  } catch { /* not now */ }
}
writeFileSync(join(LAB, 'tmp/word-layout/boxes.json'), JSON.stringify(found));
console.log(files, 'files', found.length, 'boxes');
