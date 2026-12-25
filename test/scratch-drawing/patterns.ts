import { readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { patternBits } from '../../src/core/ole/art/blips.ts';
import { PATTERNS } from '../../src/core/drawing/paint/patterns.ts';
import { Package } from '../../src/core/package/opc.ts';
import { attribute, child, elements, type XmlElement } from '../../src/core/package/xml.ts';
const root = join(homedir(), 'tenoffice/corpus/libreoffice/sw/qa/extras/ooxmlexport/data');
const seen = new Map<string, Set<string>>();
function* find(element: XmlElement, name: string): Generator<XmlElement> { for (const each of elements(element)) { if (each.name === name) yield each; else yield* find(each, name); } }
for (const file of readdirSync(root).filter((name) => /pattern|dkvert|hatch/i.test(name) && name.endsWith('.docx'))) {
  const source = Package.read(readFileSync(join(root, file))), tree = source.xml('/word/document.xml')!;
  for (const holder of find(tree, 'mc:AlternateContent')) {
    const [fill] = find(child(holder, 'mc:Choice')!, 'a:pattFill'), [old] = find(child(holder, 'mc:Fallback') ?? holder, 'v:fill');
    const part = source.relationship('/word/document.xml', attribute(old, 'r:id') ?? '')?.target;
    if (!fill || !part) continue;
    const bits = patternBits({ type: source.type(part), data: source.data(part)! }), preset = attribute(fill, 'prst')!;
    if (bits) seen.set(preset, (seen.get(preset) ?? new Set()).add(bits));
  }
}
let same = 0;
for (const [preset, bits] of Object.entries(PATTERNS)) {
  const theirs = [...(seen.get(preset) ?? [])];
  if (theirs.length === 1 && theirs[0] === bits) same++;
  else console.log(preset, 'ours', bits, 'word', theirs.join(' ') || '-');
}
console.log({ same, of: Object.keys(PATTERNS).length });
