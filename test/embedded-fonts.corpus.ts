// Reads every font that documents of the corpus bring along: whether it can be read, whether its glyphs are as large as
// the font itself says (which shows that they were unpacked rightly), and whether they may go into a PDF.
//
//   ./dev node test/embedded-fonts.corpus.ts [part of a path]
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { documentFonts } from '../src/core/fonts/document-fonts.ts';
import { readFonts } from '../src/core/fonts/files/index.ts';
import { openFonts, viewOf } from '../src/core/fonts/sfnt.ts';
import { isZip, readZip } from '../src/core/package/zip.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus, readDocument } from '../tools/documents.ts';

// The box around all glyphs, and the one that 'head' says there is.
function boxes(data: Uint8Array): readonly [found: number[], said: number[]] | undefined {
  const [sfnt] = openFonts(data), head = sfnt!.table('head'), loca = sfnt!.table('loca'), glyf = sfnt!.table('glyf');
  if (!head || !loca || !glyf) return undefined;
  const places = viewOf(loca), glyphs = viewOf(glyf), isLong = viewOf(head).getInt16(50) === 1;
  const found = [Infinity, Infinity, -Infinity, -Infinity];
  const place = (i: number): number => (isLong ? places.getUint32(4 * i) : 2 * places.getUint16(2 * i));
  for (let i = 0; i + 1 < loca.length / (isLong ? 4 : 2); i++) {
    const at = place(i);
    if (place(i + 1) <= at) continue;
    for (const k of [0, 1]) {
      found[k] = Math.min(found[k]!, glyphs.getInt16(at + 2 + 2 * k));
      found[k + 2] = Math.max(found[k + 2]!, glyphs.getInt16(at + 6 + 2 * k));
    }
  }
  return [found, [36, 38, 40, 42].map((at) => viewOf(head).getInt16(at))];
}

const counts = new Map<string, number>(), count = (what: string): unknown => counts.set(what, (counts.get(what) ?? 0) + 1);
const part = process.argv[2] ?? '';
for (const { path, format, password } of await corpus()) {
  if (!path.includes(part)) continue;
  const file = join(LAB, 'corpus', path), start = readFileSync(file);
  if (!isZip(start) || password) continue;
  try {
    if (![...readZip(new Uint8Array(start)).keys()].some((name) => /(^|\/)fonts\/./i.test(name))) continue;
    const { document } = await readDocument({ path: file }), own = documentFonts(document);
    if (!own?.embedded.size) { count(`${format} without a font that it names`); continue; }
    count(`${format} with fonts`);
    for (const faces of own.embedded.values()) for (const { family, weight, style, data } of faces) {
      const name = `${path}: ${family} ${weight} ${style}`;
      if (!data.length) { count('damaged'); console.log(`damaged  ${name}`); continue; }
      const [font] = readFonts(data, true), [found, said] = boxes(data) ?? [];
      const isRight = !found || !said || found.every((value, i) => Math.abs(value - said[i]!) <= 2);
      count(isRight ? 'glyphs as large as the font says' : found.every((value, i) => (i < 2 ? value >= said![i]! : value <= said![i]!)) ? 'glyphs smaller than it says' : 'glyphs larger than it says');
      count(font!.measures.embeddable ? 'may go into a PDF' : 'may not go into a PDF');
      if (!isRight) console.log(`${name}: ${found} and not ${said}`);
    }
  } catch (error) {
    count('failed');
    console.log(`failed   ${path}: ${String(error).slice(0, 150)}`);
  }
}
console.log([...counts].map(([what, number]) => `${number} ${what}`).join('\n'));
