// Lays out the diagrams (SmartArt) of presentations that have PowerPoint's own drawing of them, and says how near ours come
// to it: `./dev node test/diagrams.corpus.ts [part of a path] [--only orgChart1] [--shapes] [--boxes]`. Of the places and sizes, a box
// is right that is within a hundredth of the diagram's size; of the sizes of letters, one within a point.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { Box } from '../src/core/drawing/diagram/boxes.ts';
import { diagramShapes } from '../src/core/drawing/diagram/index.ts';
import { diagramSource } from '../src/core/drawing/diagram/source.ts';
import { placeBoxes } from '../src/core/drawing/diagram/layout.ts';
import type { DiagramFrame, Drawing, Shape } from '../src/core/drawing/model.ts';
import { child, elements, parseXml, type XmlElement } from '../src/core/package/xml.ts';
import { isParagraph } from '../src/core/text/text.ts';
import * as formats from '../src/slides/pptx/index.ts';
import { environmentFor } from '../src/slides/layout/environment.ts';
import { loadPresets } from '../src/core/drawing/geometry/presets.ts';
import { sheetOf } from '../src/slides/resolve/index.ts';
import { corpus } from '../tools/documents.ts';
import { labFonts } from '../tools/lab-fonts.ts';
import { LAB } from '../tools/corpus/source.ts';

const { values: { only, shapes: showsShapes, boxes: showsBoxes, files }, positionals: [wanted = ''] } = parseArgs({
  allowPositionals: true, options: { only: { type: 'string' }, shapes: { type: 'boolean', default: false }, boxes: { type: 'boolean', default: false }, files: { type: 'string' } },
});
const among = files === undefined ? undefined : new Set(readFileSync(files, 'utf8').split('\n').filter(Boolean));
const documents = (await corpus()).filter(({ format, path }) => format in formats && path.includes(wanted) && (!among || among.has(path)));
const environment = { fonts: labFonts({ likeOffice: true, lineMeasures: 'windows' }), presets: await loadPresets() };

interface Result { boxes: number; right: number; letters: number; same: number; count: number; example: string; worst: number }
const results = new Map<string, Result>();
let failed = 0, without = 0;

function* diagrams(drawings: readonly Drawing[]): Generator<DiagramFrame> {
  for (const drawing of drawings) if (drawing.type === 'diagram') yield drawing; else if (drawing.type === 'group') yield* diagrams(drawing.children);
}
const sizeOf = (shape: Drawing): number | undefined => (shape.type === 'shape' ? shape.text?.blocks.filter(isParagraph).flatMap(({ content }) => content.map(({ props }) => props?.size)).find((size) => size !== undefined) : undefined);
const round = (value: number): number => Math.round(value * 10) / 10;
const told = ({ frame: { x = 0, y = 0, width = 0, height = 0, rotation = 0 } = { x: 0, y: 0, width: 0, height: 0 } }: Drawing, size?: number): string => `[${[x, y, width, height].map(round).join(' ')}]${rotation ? ` ${round(rotation)}°` : ''}${size ? ` ${size} pt` : ''}`;

function show({ name, algorithm, x, y, width, height, scaleX, scaleY, values, children }: Box, depth: number): void {
  const said = [...values].map(([type, value]) => `${type}=${round(value)}`).join(' ');
  console.log(`${'  '.repeat(depth)}${name} ${algorithm} [${[x, y, width, height].map(round).join(' ')}] ×${round(scaleX * 100)} ${round(scaleY * 100)}  ${said}`);
  for (const one of children) show(one, depth + 1);
}

for (const { path, format } of documents) {
  try {
    const presentation = await formats[format as keyof typeof formats].read!(new Uint8Array(readFileSync(join(LAB, 'corpus', path))));
    for (const slide of presentation.slides) for (const diagram of diagrams(slide.shapes)) {
      const { shapes, parts, frame } = diagram;
      if (showsBoxes && frame) {
        const surroundings = environmentFor(sheetOf(presentation, slide), environment), source = diagramSource(diagram, presentation.media);
        const placed = source && placeBoxes(source, frame.width, frame.height, surroundings);
        if (placed) show(placed.root, 1);
      }
      if (!frame || !shapes?.length || !parts.layout || !parts.drawing) { without++; continue; }
      const part = (id: string | undefined): XmlElement => parseXml(presentation.media[id ?? '']!.data);
      const name = (part(parts.layout).attributes['uniqueId'] ?? '').replace(/.*\//, '');
      if (only && name !== only) continue;
      const ids = [...elements(child(part(parts.drawing), 'dsp:spTree'), 'dsp:sp')].map(({ attributes }) => attributes['modelId'] ?? '');
      const labels = new Map([...elements(child(part(parts.data), 'dgm:ptLst'), 'dgm:pt')].map((pt) => [pt.attributes['modelId'], child(pt, 'dgm:prSet')?.attributes['presName']]));
      const ours = new Map(diagramShapes(diagram, presentation.media, environmentFor(sheetOf(presentation, slide), environment)).map((shape): [string, Shape] => [shape.id.slice(diagram.id.length + 1), shape]));
      const result = results.get(name) ?? { boxes: 0, right: 0, letters: 0, same: 0, count: 0, example: path, worst: 1 };
      results.set(name, result);
      result.count++;
      if (showsShapes) console.log(`${name}  ${path}  ${round(frame.width)} × ${round(frame.height)}`);
      const near = Math.max(frame.width, frame.height) / 100;
      let right = 0;
      shapes.forEach((shape, i) => {
        const own = ours.get(ids[i] ?? ''), size = sizeOf(shape), ownSize = own && sizeOf(own);
        const middle = (one: Drawing): readonly number[] => { const { x = 0, y = 0, width = 0, height = 0 } = one.frame ?? {}; return [x + width / 2, y + height / 2, width, height]; };
        const there = own !== undefined && middle(own).every((value, side) => Math.abs(value - middle(shape)[side]!) <= near);
        result.boxes++;
        if (there) { right++; result.right++; }
        if (size !== undefined) { result.letters++; if (ownSize !== undefined && Math.abs(ownSize - size) <= 1) result.same++; }
        if (showsShapes) console.log(`  ${there ? ' ' : '×'} ${(labels.get(ids[i]) ?? '').padEnd(18)} ${told(shape, size).padEnd(44)} ${own ? told(own, ownSize) : 'missing'}`);
        ours.delete(ids[i] ?? '');
      });
      if (showsShapes) for (const [id, shape] of ours) console.log(`  + ${(labels.get(id) ?? id).padEnd(18)} ${told(shape, sizeOf(shape))}`);
      if (right / shapes.length < result.worst) { result.worst = right / shapes.length; result.example = path; }
    }
  } catch (error) {
    failed++;
    console.log(path, (error as Error).stack?.split('\n').slice(0, 3).join(' '));
  }
}

const all = [...results].sort(([, a], [, b]) => b.count - a.count || a.right / a.boxes - b.right / b.boxes);
const share = (part: number, of: number): string => (of ? `${Math.round((100 * part) / of)}%` : '–').padStart(5);
console.log('\nlayout                          diagrams  boxes  letters   worst example');
for (const [name, { count, boxes, right, letters, same, example }] of all) console.log(`${name.padEnd(32)} ${String(count).padStart(6)} ${share(right, boxes)}  ${share(same, letters)}    ${example}`);
const sum = (of: (result: Result) => number): number => all.reduce((total, [, result]) => total + of(result), 0);
console.log(`${'all'.padEnd(32)} ${String(sum(({ count }) => count)).padStart(6)} ${share(sum(({ right }) => right), sum(({ boxes }) => boxes))}  ${share(sum(({ same }) => same), sum(({ letters }) => letters))}`);
console.log({ failed, without });
