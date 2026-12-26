// SmartArt of real files, edited: `./dev node test/diagrams-editing.corpus.ts [part of a path] [--every N] [--show]`. That it
// has been read as an outline and is laid out from that must change nothing. With --own [id] diagrams are laid out by the
// definitions here instead of those in their files, and it is said how many shapes are where PowerPoint has them. With
// --edit N each diagram gets so many random commands, and the file is written and read: it has to say the same then, and
// its own drawing has to be what the layout comes to. --to <directory> keeps the files, for test/pptx.validate.py.
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { diagramShapes } from '../src/core/drawing/diagram/index.ts';
import { drawnShapes } from '../src/core/drawing/diagram-shapes.ts';
import { dataOf, openDiagram } from '../src/core/drawing/ooxml/diagram-data.ts';
import { writeDefinition } from '../src/core/drawing/edit/diagram/definition.ts';
import {
  addPoint, DIAGRAM_COLORS, DIAGRAM_LAYOUTS, DIAGRAM_STYLES, demote, movePoints, pointPath, promote, removePoints, setColors, setLayout, setReversed, setStyle, type DiagramSelection,
} from '../src/core/drawing/edit/diagram/index.ts';
import { LAYOUTS } from '../src/core/drawing/edit/diagram/layouts/index.ts';
import { applyAll, get } from '../src/core/document/op.ts';
import type { Edit, Path } from '../src/core/document/op.ts';
import type { DrawingEnvironment } from '../src/core/drawing/paint/environment.ts';
import type { Presentation } from '../src/slides/model.ts';
import type { DiagramFrame, Drawing, Shape } from '../src/core/drawing/model.ts';
import { loadPresets } from '../src/core/drawing/geometry/presets.ts';
import { equal } from '../src/core/equal.ts';
import { isParagraph, plainText, richText, type RichText } from '../src/core/text/text.ts';
import { writtenFonts } from '../src/core/ole/art/measures.ts';
import * as formats from '../src/slides/pptx/index.ts';
import { environmentFor } from '../src/slides/layout/environment.ts';
import { sheetOf } from '../src/slides/resolve/index.ts';
import { dice, pick } from './dice.ts';
import { corpus } from '../tools/documents.ts';
import { labFonts } from '../tools/lab-fonts.ts';
import { LAB } from '../tools/corpus/source.ts';

const { values: { every, show, own: wantedLayout, edit, seed, to }, positionals: [wanted = ''] } = parseArgs({ allowPositionals: true, options: { every: { type: 'string', default: '1' }, show: { type: 'boolean', default: false }, own: { type: 'string' }, edit: { type: 'string' }, seed: { type: 'string', default: '1' }, to: { type: 'string' } } });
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

// ---- edited, written and read ----

const roll = dice(Number(seed)), one = <T>(list: readonly T[]): T => pick(roll, list);
type Command = (document: Presentation, selection: DiagramSelection) => Edit<DiagramSelection> | undefined;
const COMMANDS: Readonly<Record<string, Command>> = {
  add: (document, selection) => addPoint(document, selection, one(['after', 'before', 'above', 'below', 'assistant']), richText(one(['New', 'Some more words than before', '']))),
  remove: (document, selection) => removePoints(document, selection), promote, demote,
  up: (document, selection) => movePoints(document, selection, 'up'), down: (document, selection) => movePoints(document, selection, 'down'),
  layout: (document, selection) => setLayout(document, selection, one(DIAGRAM_LAYOUTS).id), colors: (document, selection) => setColors(document, selection, one(DIAGRAM_COLORS).id),
  style: (document, selection) => setStyle(document, selection, one(DIAGRAM_STYLES).id), reversed: (document, selection) => setReversed(document, selection, roll(2) === 0),
};
function* places(drawings: readonly Drawing[], list: Path): Generator<Path> {
  for (const [i, drawing] of drawings.entries()) if (drawing.type === 'diagram') yield [...list, i]; else if (drawing.type === 'group') yield* places(drawing.children, [...list, i, 'children']);
}
const near = (a: Drawing | undefined, b: Drawing | undefined): boolean => !!a?.frame && !!b?.frame && a.type === 'shape' && b.type === 'shape' && plainText(a.text ?? richText('')) === plainText(b.text ?? richText(''))
  && (['x', 'y', 'width', 'height'] as const).every((key) => Math.abs(a.frame![key] - b.frame![key]) < 0.01);
const outlineOf = ({ content }: DiagramFrame): readonly unknown[] => (content?.points ?? []).map(({ id: _, level, text, assistant, branch }) => [level, plainText(text), assistant, branch]);
async function editAll(path: string, format: keyof typeof formats, presentation: Presentation): Promise<void> {
  const { pptx } = formats, found = presentation.slides.flatMap((slide, i) => [...places(slide.shapes, ['slides', i, 'shapes'])]), done = new Map<Path, string[]>();
  if (!found.length) return;
  let document = presentation;
  for (const place of found) {
    const names: string[] = [];
    done.set(place, names);
    for (let i = 0; i < Number(edit); i++) {
      const points = (get(document, place) as DiagramFrame).content?.points ?? [], name = one(Object.keys(COMMANDS));
      const made = COMMANDS[name]!(document, { diagram: { path: place }, points: [{ path: pointPath(place, roll(Math.max(1, points.length))) }] });
      if (made?.ops.length) { document = applyAll(document, made.ops); names.push(name); }
    }
  }
  const file = await (formats[format] ?? pptx).write!(document), back = await (formats[format] ?? pptx).read!(file), again = await (formats[format] ?? pptx).write!(back);
  if (to) writeFileSync(join(to, `${count}-${basename(path)}`), file);
  if (!equal(file, again)) { unstable++; console.log(`written a second time it is another file: ${path}`); }
  for (const [place, names] of done) {
    count++;
    const was = get(document, place) as DiagramFrame, now = get(back, place) as DiagramFrame, slide = document.slides[place[1] as number]!, say = `${path}, slide ${Number(place[1]) + 1}, seed ${seed} (${names.join(', ')})`;
    if (!equal(outlineOf(was), outlineOf(now)) || (was.content?.reversed ?? false) !== (now.content?.reversed ?? false)) { changed++; console.log(`another outline: ${say}`); if (show) console.log(JSON.stringify(outlineOf(was)), was.content?.reversed, '\n', JSON.stringify(outlineOf(now)), now.content?.reversed); }
    // Its drawing, and what comes of laying out what was read.
    const own = environmentFor(sheetOf(back, back.slides[place[1] as number] ?? slide), { ...environment, fonts: writtenFonts }), drawn = drawnShapes(now) ?? now.shapes, laid = diagramShapes(now, back.media, own);
    if (!drawn || drawn.length !== laid.length || !laid.every((shape, i) => near(shape, drawn[i]))) {
      different++;
      const at = laid.findIndex((shape, i) => !near(shape, drawn?.[i]));
      console.log(`another drawing: ${say}: ${drawn?.length} and ${laid.length} shapes`);
      if (show) console.log(`  ${drawn?.[at] ? told(drawn[at] as Shape) : ''}\n  ${laid[at] ? told(laid[at]) : ''}`);
    }
  }
}

let unstable = 0;
let changed = 0, count = 0, failed = 0, different = 0;
for (const { path, format } of documents.filter((_, i) => i % Number(every) === 0)) {
  try {
    const presentation = await formats[format as keyof typeof formats].read!(new Uint8Array(readFileSync(join(LAB, 'corpus', path))));
    if (edit !== undefined) { await editAll(path, format as keyof typeof formats, presentation); continue; }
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
console.log(`${count} diagrams, ${changed} said to be changed, ${different} different, ${edit === undefined ? '' : `${unstable} files not the same when written again, `}${failed} files not read`);
