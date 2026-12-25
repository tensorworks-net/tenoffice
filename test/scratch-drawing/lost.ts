// what is lost: prints elements of a name before and after for one part
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Package } from '../../src/core/package/opc.ts';
import { MediaReader, MediaWriter } from '../../src/core/drawing/ooxml/context.ts';
import { readDrawings, writeDrawings } from '../../src/core/drawing/ooxml/drawing.ts';
import { ShapeIds, ShapeNumbers } from '../../src/core/drawing/ooxml/ids.ts';
import { child, elements, serialize, xml, type XmlElement } from '../../src/core/package/xml.ts';
const [, , file, part, name] = process.argv as string[];
const source = Package.read(readFileSync(join(homedir(), 'tenoffice/corpus', file!))), root = source.xml(part!)!;
const tree = child(root, 'p:cSld', 'p:spTree');
const drawings = readDrawings(tree, { package: source, source: part!, media: new MediaReader(source), ids: new ShapeIds(root) });
const target = new Package();
const all = (d: typeof drawings): string[] => d.flatMap((x) => [x.id, ...(x.type === 'group' ? all(x.children as never) : [])]);
const out = xml('p:spTree', null, writeDrawings(drawings, 'p', { package: target, source: part!, media: new MediaWriter(target, {}, '/ppt'), ids: new ShapeNumbers(all(drawings)) }));
const [element, attr] = name!.split('@');
const texts = (e: XmlElement, into: string[] = []): string[] => { for (const i of elements(e)) { if (i.name === element && (!attr || i.attributes[attr] !== undefined)) into.push(serialize(i).slice(0, 300)); if (i.name !== 'mc:Fallback') texts(i, into); } return into; };
const a = texts(tree!), b = texts(out);
console.log(a.length, b.length);
const left = [...b];
for (const t of a) { const at = left.indexOf(t); if (at >= 0) left.splice(at, 1); else console.log('-', t); }
for (const t of left.slice(0, 10)) console.log('+', t);
