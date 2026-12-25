// SmartArt of real files, edited: `./dev node test/diagrams-editing.corpus.ts [part of a path] [--every N] [--show]`. That it
// has been read as an outline and is laid out from that must change nothing.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { diagramShapes } from '../src/core/drawing/diagram/index.ts';
import { openDiagram, readContent } from '../src/core/drawing/ooxml/diagram-data.ts';
import type { DiagramFrame, Drawing, Shape } from '../src/core/drawing/model.ts';
import { loadPresets } from '../src/core/drawing/geometry/presets.ts';
import { equal } from '../src/core/equal.ts';
import { plainText } from '../src/core/text/text.ts';
import * as formats from '../src/slides/pptx/index.ts';
import { environmentFor } from '../src/slides/layout/environment.ts';
import { sheetOf } from '../src/slides/resolve/index.ts';
import { corpus } from '../tools/documents.ts';
import { labFonts } from '../tools/lab-fonts.ts';
import { LAB } from '../tools/corpus/source.ts';

const { values: { every, show }, positionals: [wanted = ''] } = parseArgs({ allowPositionals: true, options: { every: { type: 'string', default: '1' }, show: { type: 'boolean', default: false } } });
const documents = (await corpus()).filter(({ format, path }) => format in formats && path.includes(wanted));
const environment = { fonts: labFonts({ likeOffice: true, lineMeasures: 'windows' }), presets: await loadPresets() };

function* diagrams(drawings: readonly Drawing[]): Generator<DiagramFrame> {
  for (const drawing of drawings) if (drawing.type === 'diagram') yield drawing; else if (drawing.type === 'group') yield* diagrams(drawing.children);
}
const round = (value: number): number => Math.round(value * 10) / 10;
const told = ({ frame, text }: Shape): string => `[${frame ? [frame.x, frame.y, frame.width, frame.height].map(round).join(' ') : ''}] ${text ? JSON.stringify(plainText(text)) : ''}`;

let count = 0, failed = 0, different = 0;
for (const { path, format } of documents.filter((_, i) => i % Number(every) === 0)) {
  try {
    const presentation = await formats[format as keyof typeof formats].read!(new Uint8Array(readFileSync(join(LAB, 'corpus', path))));
    for (const slide of presentation.slides) for (const { shapes: _, ...diagram } of diagrams(slide.shapes)) {
      count++;
      const { media } = presentation, own = environmentFor(sheetOf(presentation, slide), environment), open = openDiagram(diagram, media), content = readContent(open.parts.data, open.read);
      const before = diagramShapes(diagram, media, own), after = diagramShapes({ ...diagram, content }, media, own);
      const same = before.length === after.length && before.every((shape, i) => { const { id: __, ...a } = shape, { id: ___, ...b } = after[i]!; return equal(a, b); });
      if (!same) {
        different++;
        const first = before.findIndex((shape, i) => { const { id: __, ...a } = shape, { id: ___, ...b } = after[i] ?? {} as Shape; return !equal(a, b); });
        console.log(`different: ${path}, slide ${slide.id}: ${before.length} and ${after.length} shapes`);
        if (before[first]) console.log(`  ${told(before[first])}\n  ${after[first] ? told(after[first]) : ''}`);
        if (show && before[first]) console.log(JSON.stringify(before[first]), '\n', JSON.stringify(after[first]));
      }
    }
  } catch (error) { failed++; if (show) console.log(path, error); }
}
console.log(`${count} diagrams, ${different} different, ${failed} files not read`);
