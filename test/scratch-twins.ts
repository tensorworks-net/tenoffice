// Scratch: places of shapes that are in a file twice, as DrawingML and as VML. Not to be kept.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Package } from '../src/core/package/opc.ts';
import { child, elements, isElement, type XmlElement } from '../src/core/package/xml.ts';
import { readPackage } from '../src/word/docx/read.ts';
import type { InlineDrawing, WordDocument } from '../src/word/model.ts';
import { embedsIn } from '../src/word/walk.ts';
import { corpus } from '../tools/documents.ts';
import { LAB } from '../tools/corpus/source.ts';
const every = Number(process.argv[2] ?? 10), MAIN = '/word/document.xml';
let twins = 0;
const older = (element: XmlElement): XmlElement => ({ ...element, children: element.children.flatMap((node) => {
  if (!isElement(node)) return [node];
  if (node.name === 'mc:AlternateContent') {
    const fallback = child(node, 'mc:Fallback'), choice = child(node, 'mc:Choice');
    if (child(fallback, 'w:pict') && child(choice, 'w:drawing')) { twins++; return fallback!.children; }
    if (child(choice, 'w:drawing')) return []; // no twin
  }
  return node.name === 'w:drawing' || node.name === 'w:pict' ? [] : [older(node)];
}) });
const newer = (element: XmlElement): XmlElement => ({ ...element, children: element.children.flatMap((node) => {
  if (!isElement(node)) return [node];
  if (node.name === 'mc:AlternateContent') return child(child(node, 'mc:Choice'), 'w:drawing') && child(child(node, 'mc:Fallback'), 'w:pict') ? child(node, 'mc:Choice')!.children : child(child(node, 'mc:Choice'), 'w:drawing') ? [] : [newer(node)];
  return node.name === 'w:drawing' || node.name === 'w:pict' ? [] : [newer(node)];
}) });
const counts = new Map<string, { count: number; example: string }>();
const note = (what: string, example: string): void => { const known = counts.get(what); if (known) known.count++; else counts.set(what, { count: 1, example }); };
const drawings = (document: WordDocument): InlineDrawing[] => [...embedsIn(document.body)].flatMap(({ embed }) => (embed.type === 'drawing' ? [embed as InlineDrawing] : []));
process.on('SIGTERM', () => { report(); process.exit(1); });
for (const { path } of (await corpus()).filter(({ format }) => format === 'docx').filter((_, i) => i % every === 0)) {
  try {
    const data = readFileSync(join(LAB, 'corpus', path)), a = await Package.read(data), b = await Package.read(data);
    const root = a.xml(MAIN), before = twins;
    if (!root) continue;
    const old = older(root);
    if (twins === before) continue;
    a.set(MAIN, a.type(MAIN), newer(root)); b.set(MAIN, b.type(MAIN), old);
    const [left, right] = [drawings(readPackage(a)), drawings(readPackage(b))];
    if (left.length !== right.length) { note('another number', `${path} ${left.length} ${right.length}`); continue; }
    left.forEach(({ anchor, margin }, i) => {
      const { anchor: other, margin: otherMargin } = right[i]!;
      if (!anchor !== !other) return note(anchor ? 'only anchored in DrawingML' : 'only anchored in VML', path);
      if (!anchor || !other) return note('both in the line', path);
      const near = (x = 0, y = 0): boolean => Math.abs(x - y) < 0.6;
      const checks: [string, boolean, unknown, unknown][] = [
        ...(['x', 'y'] as const).flatMap((axis): [string, boolean, unknown, unknown][] => [[`${axis} relative`, anchor[axis].relativeTo === other[axis].relativeTo, anchor[axis], other[axis]], [`${axis} align`, anchor[axis].align === other[axis].align, anchor[axis], other[axis]], [`${axis} offset`, near(anchor[axis].offset, other[axis].offset), anchor[axis], other[axis]], [`${axis} percent`, near((anchor[axis].percent ?? 0) * 100, (other[axis].percent ?? 0) * 100), anchor[axis], other[axis]]]),
        ['wrap', anchor.wrap === other.wrap, anchor.wrap, other.wrap], ['side', (anchor.wrapSide ?? 'both') === (other.wrapSide ?? 'both'), anchor.wrapSide, other.wrapSide], ['behind', !anchor.behind === !other.behind, anchor.z, other.z], ['z', near(anchor.z, other.z), anchor.z, other.z],
        ['overlap', anchor.overlap === other.overlap, anchor.overlap, other.overlap], ['inCell', anchor.inCell === other.inCell, anchor.inCell, other.inCell], ['locked', !anchor.locked === !other.locked, anchor.locked, other.locked],
        ['width', JSON.stringify(anchor.width) === JSON.stringify(other.width), anchor.width, other.width], ['height', JSON.stringify(anchor.height) === JSON.stringify(other.height), anchor.height, other.height],
        ...(['left', 'right', 'top', 'bottom'] as const).map((side): [string, boolean, unknown, unknown] => [`margin ${side}`, near(margin?.[side], otherMargin?.[side]), margin, otherMargin]),
      ];
      note('both anchored', path);
      for (const [what, same, x, y] of checks) if (!same) note(what, `${path} ${JSON.stringify(x)} | ${JSON.stringify(y)}`);
    });
  } catch (error) { note(String((error as Error).message).slice(0, 80), path); }
}
report();
function report(): void { console.log(twins); for (const [what, { count, example }] of [...counts].sort((a, b) => b[1].count - a[1].count)) console.log(count, what, example.slice(0, 330)); }
