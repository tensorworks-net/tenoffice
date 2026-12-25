// Reads the drawings of all .ppt files in the corpus twice: from the old properties, and from the DrawingML that Office
// has put beside many of them. Both should say the same. Run: npx tsx or node test/art.corpus.ts [part of a file name] [aspect]
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { resolveColor, toHex, type Color } from '../src/core/color.ts';
import type { Drawing, Fill, Line } from '../src/core/drawing/model.ts';
import { DG_CONTAINER, DGG_CONTAINER, ArtPictures, readDefaults, readShapes, readSingle, allShapes, type ArtHost } from '../src/core/ole/art/index.ts';
import { readMetro } from '../src/core/ole/art/metro.ts';
import { isContainer, records, type OleRecord } from '../src/core/ole/records.ts';
import { readCfb, readStream } from '../src/core/package/cfb.ts';
import { Package } from '../src/core/package/opc.ts';

const [, , filter = '', aspect = ''] = process.argv;
const root = join(homedir(), 'tenoffice/corpus');
const documents = (JSON.parse(readFileSync(join(root, 'index.json'), 'utf8')) as { documents: { path: string; format: string }[] }).documents
  .filter(({ format, path }) => ['ppt', 'pps', 'pot'].includes(format) && path.includes(filter));

function* find(list: readonly OleRecord[], type: number, depth = 0): Generator<OleRecord> {
  for (const record of list) {
    if (record.type === type) yield record;
    else if (isContainer(record) && depth < 20) yield* find(records(record), type, depth + 1);
  }
}

const SCHEME = ['bg1', 'tx1', 'bg2', 'tx2', 'accent1', 'accent2', 'hlink', 'folHlink'] as const;
const color = (of: Color | undefined): string => (!of ? '' : 'theme' in of && !of.changes ? of.theme : 'rgb' in of && !of.changes ? of.rgb : `~${toHex(resolveColor(of))}`);
const themed = /[a-z~]/;
const sameColor = (a: string, b: string): boolean => a === b || a.startsWith('~') || b.startsWith('~') || (themed.test(a) !== themed.test(b));
const fill = (of: Fill | undefined): string => {
  if (!of) return '';
  if (of.type === 'solid') return `solid ${color(of.color)}`;
  if (of.type === 'gradient') return `gradient ${of.stops.length} ${of.angle ?? ''} ${of.path ?? ''} ${of.stops.map(({ at }) => at.toFixed(2)).join()}`;
  return of.type;
};
const line = (of: Line | undefined): string => (of ? [(of.width ?? 0.75).toFixed(1), of.dash ?? 'solid', of.compound ?? 'single', ...[of.head, of.tail].map((end) => (end && end.type !== 'none' ? `${end.type} ${end.width ?? 'medium'} ${end.length ?? 'medium'}` : ''))].join() : '');

const ASPECTS: Readonly<Record<string, (drawing: Drawing) => string>> = {
  type: (of) => of.type,
  geometry: (of) => ('geometry' in of && of.geometry ? 'preset' in of.geometry ? `${of.geometry.preset} ${JSON.stringify(of.geometry.adjust ?? {})}` : 'custom' : ''),
  fill: (of) => ('fill' in of ? fill(of.fill) : ''),
  line: (of) => ('line' in of && of.line ? of.line.fill?.type === 'none' ? 'none' : line(of.line) : ''),
  lineColor: (of) => ('line' in of ? fill(of.line?.fill) : ''),
  shadow: (of) => ('effects' in of && of.effects?.outerShadow ? `${of.effects.outerShadow.distance.toFixed(0)} ${of.effects.outerShadow.direction.toFixed(0)} ${of.effects.outerShadow.blur}` : ''),
  frame: (of) => (of.frame ? [of.frame.x, of.frame.y, of.frame.width, of.frame.height].map((n) => n.toFixed(0)).join() + ` ${((((of.frame.rotation ?? 0) % 360) + 360) % 360).toFixed(1)} ${of.frame.flipH ?? ''} ${of.frame.flipV ?? ''}` : ''),
  body: (of) => ('body' in of && of.body ? JSON.stringify([of.body.anchor ?? 'top', of.body.wrap ?? true, of.body.direction ?? 'horizontal', (of.body.insetLeft ?? 7.2).toFixed(1), (of.body.insetTop ?? 3.6).toFixed(1), of.body.rotation]) : ''),
  blackWhite: (of) => ('blackWhite' in of ? of.blackWhite ?? 'auto' : 'auto'),
};
const near = (a: string, b: string): boolean => {
  const [left, right] = [a, b].map((text) => text.match(/-?\d+(\.\d+)?/g)?.map(Number) ?? []) as [number[], number[]];
  return a.replace(/-?\d+(\.\d+)?/g, '') === b.replace(/-?\d+(\.\d+)?/g, '') && left.every((n, i) => Math.abs(n - (right[i] ?? n)) <= Math.max(1, Math.abs(n) * 0.01));
};

// Whether a package has more than the note on which old properties it belongs to
const hasShape = (blob: Uint8Array): boolean => {
  try {
    const file = Package.read(blob);
    return file.relationships('').some(({ type, target }) => type !== 'downRev' && (file.data(target)?.length ?? 0) > 60);
  } catch {
    return true;
  }
};

let shapes = 0;
const blobs = { read: 0, backgrounds: 0, empty: 0, failed: 0 };
const counts: Record<string, [same: number, different: number, unsaid: number]> = {}, examples: Record<string, Map<string, { n: number; where: string }>> = {};
for (const { path } of documents) {
  try {
    const file = readCfb(new Uint8Array(readFileSync(join(root, path)))), stream = readStream(file, 'PowerPoint Document');
    if (!stream) continue;
    const top = records(stream), group = [...find(top, DGG_CONTAINER)].at(-1);
    const host = (plain: boolean): ArtHost => ({
      plain, pictures: new ArtPictures(group, readStream(file, 'Pictures')), scheme: (index) => ({ theme: SCHEME[index] ?? 'tx1' }), defaults: readDefaults(group),
      box: (shape) => {
        const { childAnchor: child } = shape;
        if (child) return { x: child.left / 8, y: child.top / 8, width: (child.right - child.left) / 8, height: (child.bottom - child.top) / 8 };
        const anchor = shape.host.find(({ type }) => type === 0xf010)?.data;
        if (!anchor || anchor.length < 8) return undefined;
        const view = new DataView(anchor.buffer, anchor.byteOffset), [y, x, right, bottom] = [0, 2, 4, 6].map((at) => view.getInt16(at, true) / 8) as [number, number, number, number];
        return { x, y, width: right - x, height: bottom - y };
      },
    });
    const [old, both] = [host(true), host(false)];
    for (const drawing of find(top, DG_CONTAINER)) {
      const read = readShapes(drawing);
      for (const shape of allShapes([...read.shapes, ...(read.background ? [read.background] : [])])) {
        shapes++;
        const mine = readSingle(shape, old);
        if (!shape.props.metroBlob || !mine) continue;
        const known = readMetro(shape.props.metroBlob, both.pictures), theirs = readSingle(shape, both);
        blobs[known ? 'read' : shape === read.background ? 'backgrounds' : hasShape(shape.props.metroBlob) ? 'failed' : 'empty']++; // a background is no drawing
        if (!theirs || !known) continue;
        for (const [name, say] of Object.entries(ASPECTS)) {
          const count = counts[name] ??= [0, 0, 0], a = say(mine), b = say(theirs);
          if (!b) count[2]++;
          else if (a === b || near(a, b) || ((name === 'fill' || name === 'lineColor') && a.startsWith('solid') && b.startsWith('solid') && sameColor(a.slice(6), b.slice(6)))) count[0]++;
          else {
            count[1]++;
            const seen = examples[name] ??= new Map(), key = `${shape.type}: ${a}  |  ${b}`, known = seen.get(key);
            seen.set(key, { n: (known?.n ?? 0) + 1, where: known?.where ?? `${path}#${shape.id}` });
          }
        }
      }
    }
  } catch (error) {
    console.log(path, error instanceof Error ? error.stack?.split('\n').slice(0, 4).join('\n') : error);
  }
}
console.log(`${documents.length} files, ${shapes} shapes; DrawingML beside them: ${blobs.read} read, ${blobs.backgrounds} of backgrounds, ${blobs.empty} without a shape, ${blobs.failed} could not be read`);
for (const [name, [same, different, unsaid]] of Object.entries(counts)) {
  console.log(`${name}: ${same} same, ${different} different, ${unsaid} not said by the DrawingML`);
  if (!aspect || aspect === name) for (const [key, { n, where }] of [...(examples[name] ?? [])].sort((a, b) => b[1].n - a[1].n).slice(0, aspect ? 60 : 12)) console.log(`   ${n} × ${key}  (${where})`);
}
