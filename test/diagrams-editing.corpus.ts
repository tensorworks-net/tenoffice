// SmartArt of real files, edited: `./dev node test/diagrams-editing.corpus.ts [part of a path] [--every N] [--show]`. That it
// has been read as an outline and is laid out from that must change nothing. With --own [id] diagrams are laid out by the
// definitions here instead of those in their files, and it is said how many shapes are where PowerPoint has them.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { diagramShapes } from '../src/core/drawing/diagram/index.ts';
import { drawnShapes } from '../src/core/drawing/diagram-shapes.ts';
import { dataOf, openDiagram } from '../src/core/drawing/ooxml/diagram-data.ts';
import { writeDefinition } from '../src/core/drawing/edit/diagram/definition.ts';
import { LAYOUTS } from '../src/core/drawing/edit/diagram/layouts.ts';
import type { DrawingEnvironment } from '../src/core/drawing/paint/environment.ts';
import type { Presentation } from '../src/slides/model.ts';
import type { DiagramFrame, Drawing, Shape } from '../src/core/drawing/model.ts';
import { loadPresets } from '../src/core/drawing/geometry/presets.ts';
import { equal } from '../src/core/equal.ts';
import { isParagraph, plainText, type RichText } from '../src/core/text/text.ts';
import * as formats from '../src/slides/pptx/index.ts';
import { environmentFor } from '../src/slides/layout/environment.ts';
import { sheetOf } from '../src/slides/resolve/index.ts';
import { corpus } from '../tools/documents.ts';
import { labFonts } from '../tools/lab-fonts.ts';
import { LAB } from '../tools/corpus/source.ts';

const { values: { every, show, own: wantedLayout }, positionals: [wanted = ''] } = parseArgs({ allowPositionals: true, options: { every: { type: 'string', default: '1' }, show: { type: 'boolean', default: false }, own: { type: 'string' } } });
const documents = (await corpus()).filter(({ format, path }) => format in formats && path.includes(wanted));
const environment = { fonts: labFonts({ likeOffice: true, lineMeasures: 'windows' }), presets: await loadPresets() };

function* diagrams(drawings: readonly Drawing[]): Generator<DiagramFrame> {
  for (const drawing of drawings) if (drawing.type === 'diagram') yield drawing; else if (drawing.type === 'group') yield* diagrams(drawing.children);
}
const round = (value: number): number => Math.round(value * 10) / 10;
const sizeOf = (text: RichText): string => [...new Set(text.blocks.flatMap((block) => (isParagraph(block) ? block.content.map(({ props }) => props?.size) : [])))].join(' ');
const told = ({ frame, text }: Shape): string => `[${frame ? [frame.x, frame.y, frame.width, frame.height, frame.rotation ?? 0].map(round).join(' ') : ''}] ${text ? `${sizeOf(text)} pt ${JSON.stringify(plainText(text))}` : ''}`;

// ---- our own definitions ----

const definitions = new Map(LAYOUTS.map((definition) => [definition.id, writeDefinition(definition)]));
const scores = new Map<string, { diagrams: number; shapes: number; right: number }>();
function compareOwn(path: string, diagram: DiagramFrame, theirs: readonly Drawing[], media: Presentation['media'], own: DrawingEnvironment): void {
  const id = openDiagram(diagram, media).parts.layout?.attributes['uniqueId']?.replace(/.*\/|#.*/g, '') ?? '', definition = definitions.get(id);
  if (!definition || !diagram.frame || (wantedLayout && id !== wantedLayout)) return;
  const known = { ...media, own: { type: '', data: definition } }, { shapes: _, ...rest } = diagram;
  const ours = diagramShapes({ ...rest, parts: { ...diagram.parts, layout: 'own' } }, known, own), near = Math.max(diagram.frame.width, diagram.frame.height) * 0.03;
  const middle = ({ frame: { x, y, width, height } = { x: 0, y: 0, width: 0, height: 0 } }: Drawing): readonly number[] => [x + width / 2, y + height / 2, width, height];
  const score = scores.get(id) ?? { diagrams: 0, shapes: 0, right: 0 };
  scores.set(id, score);
  score.diagrams++;
  if (show) console.log(`${id}  ${path}  ${round(diagram.frame.width)} × ${round(diagram.frame.height)}`);
  for (const shape of theirs as readonly Shape[]) {
    const there = ours.some((one) => middle(one).every((value, i) => Math.abs(value - middle(shape)[i]!) <= near));
    score.shapes++;
    if (there) score.right++;
    if (show) console.log(`  ${there ? ' ' : '×'} ${told(shape)}`);
  }
  if (show) for (const shape of ours) console.log(`      ${told(shape)}`);
}

let changed = 0, count = 0, failed = 0, different = 0;
for (const { path, format } of documents.filter((_, i) => i % Number(every) === 0)) {
  try {
    const presentation = await formats[format as keyof typeof formats].read!(new Uint8Array(readFileSync(join(LAB, 'corpus', path))));
    for (const slide of presentation.slides) for (const { shapes: theirs, ...diagram } of diagrams(slide.shapes)) {
      count++;
      const { media } = presentation, own = environmentFor(sheetOf(presentation, slide), environment);
      if (wantedLayout !== undefined) { if (theirs?.length) compareOwn(path, diagram, theirs, media, own); continue; }
      const open = openDiagram(diagram, media);
      if (open.parts.data && dataOf(diagram, open) !== open.parts.data) { changed++; console.log(`would be written anew: ${path}, slide ${slide.id}`); }
      if (theirs?.length && !drawnShapes({ ...diagram, shapes: theirs })) { changed++; console.log(`its shapes do not count: ${path}, slide ${slide.id}`); }
      // Made from something else, it is written out of the outline.
      const before = diagramShapes(diagram, media, own), after = diagramShapes({ ...diagram, drawn: { parts: {}, content: '' } }, media, own);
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
for (const [id, { diagrams: many, shapes, right }] of scores) console.log(`${id.padEnd(12)} ${String(many).padStart(4)} diagrams, ${Math.round((right / shapes) * 100)}% of ${shapes} shapes`);
console.log(`${count} diagrams, ${changed} said to be changed, ${different} different, ${failed} files not read`);
