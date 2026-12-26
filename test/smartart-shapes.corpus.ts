// The shapes that the SmartArt of real files is drawn as, changed one by one, as a program does that goes through all shapes
// of a document: what nobody touched has to be as in the file; texts, colors and places have to be there again after saving.
// Says how often SmartArt has become ordinary shapes for it, by what was changed, with the first files.
//
//   ./dev node test/smartart-shapes.corpus.ts [part of a path] [--every 1] [--show 3]
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { Media } from '../src/core/document/document.ts';
import { settle } from '../src/core/drawing/diagram/settle.ts';
import type { DiagramFrame, Drawing, Shape } from '../src/core/drawing/model.ts';
import { hasDrawnDiagrams, mapDrawnDiagrams } from '../src/core/drawing/paint/load.ts';
import { equal } from '../src/core/equal.ts';
import { applyDelta } from '../src/core/text/delta.ts';
import { plainText } from '../src/core/text/text.ts';
import { read, write } from '../src/index.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';

const { values: { every, show }, positionals: [wanted = ''] } = parseArgs({ allowPositionals: true, options: { every: { type: 'string', default: '1' }, show: { type: 'string', default: '3' } } });
const FORMATS = new Set(['docx', 'docm', 'dotx', 'dotm', 'pptx', 'pptm', 'ppsx', 'potx', 'xlsx', 'xlsm', 'xlsb']);

const counts = new Map<string, { count: number; readonly files: Set<string> }>();
const add = (what: string, file: string): void => {
  const entry = counts.get(what) ?? { count: 0, files: new Set<string>() };
  counts.set(what, entry);
  entry.count++;
  entry.files.add(file);
};

const isText = (shape: Drawing): shape is Shape => shape.type === 'shape' && !!shape.text && plainText(shape.text).trim() !== '';
const CHANGES: Readonly<Record<string, (shape: Shape, i: number) => Shape>> = {
  text: (shape, i) => (isText(shape) ? { ...shape, text: applyDelta(shape.text!, [{ insert: `Q${i}Z` }]) } : shape),
  color: (shape, i) => ({ ...shape, fill: { type: 'solid', color: { rgb: (i * 4099 + 1).toString(16).padStart(6, '0').toUpperCase() } } }),
  place: (shape, i) => (shape.frame ? { ...shape, frame: { ...shape.frame, x: shape.frame.x + 3 + (i % 5), width: shape.frame.width + 2 } } : shape),
};
const shapesOf = (drawing: Drawing): readonly Drawing[] => (drawing.type === 'group' ? drawing.children : drawing.type === 'diagram' ? drawing.shapes ?? [] : []);
const near = (a: number | undefined, b: number | undefined): boolean => Math.abs((a ?? 0) - (b ?? 0)) < 0.02;
const IS_THERE: Readonly<Record<string, (wanted: Shape, found: Shape) => boolean>> = {
  text: (one, other) => !!other.text && plainText(other.text) === plainText(one.text!), color: (one, other) => equal(one.fill, other.fill), place: ({ frame }, { frame: now }) => near(frame?.x, now?.x) && near(frame?.width, now?.width),
};

let documents = 0, diagrams = 0, isStopped = false;
process.on('SIGTERM', () => { isStopped = true; }); // its time is over: what there is, is said
for (const { path, format, password } of (await corpus()).filter(({ path, format, flags }) => FORMATS.has(format) && path.includes(wanted) && !flags.includes('corrupt')).filter((_, i) => i % Number(every) === 0)) {
  if (isStopped) break;
  try {
    const data = await readFile(join(LAB, 'corpus', path));
    if (!data.includes('diagrams/')) continue; // the names of the parts are not compressed
    const document = await read(new Uint8Array(data), { name: path, ...(password && { password }) }), media = document.media as Readonly<Record<string, Media>>;
    if (!hasDrawnDiagrams(document)) continue;
    documents++;
    let isKnown = true;
    mapDrawnDiagrams(document, (diagram: DiagramFrame) => {
      diagrams++;
      if (settle(diagram, media).drawing !== diagram) { add('not as in the file though nobody touched it', path); isKnown = false; }
      return diagram;
    });
    if (!isKnown) continue;
    for (const [name, change] of Object.entries(CHANGES)) {
      const made: { readonly id: string; readonly shapes: readonly Drawing[] }[] = [];
      let i = 0;
      const changed = mapDrawnDiagrams(document, (diagram: DiagramFrame) => {
        const shapes = diagram.shapes!.map((shape) => (shape.type === 'shape' ? change(shape, i++) : shape));
        made.push({ id: diagram.name ?? '', shapes });
        const { drawing } = settle({ ...diagram, shapes }, media);
        if (drawing.type === 'group') add(`${name}: became ordinary shapes`, path);
        else if (!drawing.shapes && made.at(-1)!.shapes.length) add(`${name}: laid out anew`, path);
        return { ...diagram, shapes };
      });
      const again = await read(await write(changed as never, format as never), { name: `x.${format}` }), found: Drawing[] = [];
      const walk = (value: unknown): void => {
        if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value)) return;
        if ('type' in value && (value.type === 'diagram' || value.type === 'group')) found.push(value as Drawing);
        for (const inner of Object.values(value)) walk(inner);
      };
      walk(again);
      for (const { shapes } of made) {
        const missing = shapes.filter((shape) => shape.type === 'shape' && (name !== 'text' || isText(shape)) && !found.some((one) => shapesOf(one).some((other) => other.type === 'shape' && IS_THERE[name]!(shape, other))));
        for (const _ of missing) add(`${name}: lost`, path);
      }
    }
  } catch (error) { add(`failed: ${String((error as Error).message).slice(0, 120)}`, path); }
}
console.log(`${documents} documents, ${diagrams} diagrams`);
for (const [what, { count, files }] of [...counts].sort()) console.log(`${String(count).padStart(6)} in ${files.size} files  ${what}\n         ${[...files].slice(0, Number(show)).join('\n         ')}`);
