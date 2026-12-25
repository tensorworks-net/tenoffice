// node one.ts file part: the drawings read, written, and read again
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { MediaReader, MediaWriter } from '../../src/core/drawing/ooxml/context.ts';
import { readDrawings, writeDrawings } from '../../src/core/drawing/ooxml/drawing.ts';
import { ShapeIds, ShapeNumbers } from '../../src/core/drawing/ooxml/ids.ts';
import { Package } from '../../src/core/package/opc.ts';
import { child, elements, serialize } from '../../src/core/package/xml.ts';
const [file, part, find] = process.argv.slice(2) as [string, string, string?];
const source = Package.read(readFileSync(join(homedir(), 'tenoffice/corpus', file))), root = source.xml(part)!;
const media = new MediaReader(source), context = { package: source, source: part, media, ids: new ShapeIds(root) };
const anchors = part.startsWith('/ppt') ? [child(root, 'p:cSld', 'p:spTree')!] : [...elements(root)].flatMap((anchor) => (anchor.name === 'mc:AlternateContent' ? [...elements(child(anchor, 'mc:Choice'))] : [anchor]));
const drawings = anchors.flatMap((anchor) => readDrawings(anchor, context));
const target = new Package();
const written = writeDrawings(drawings, part.startsWith('/ppt') ? 'p' : 'xdr', { package: target, source: part, media: new MediaWriter(target, media.media, '/xl'), ids: new ShapeNumbers(drawings.map(({ id }) => id)) });
drawings.forEach((drawing, i) => {
  const text = JSON.stringify(drawing);
  if (find && !text.includes(find)) return;
  console.log(text.slice(0, 1500), '\n  ==>', serialize(written[i]!).slice(0, 2500), '\n');
});
