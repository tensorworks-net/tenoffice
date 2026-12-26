// Whether PDF readers draw the parts of PostScript fonts that we put into a PDF as they draw the whole font: two readers,
// the same page with either, some hundred characters of each font.
//
//   ./dev node test/subsets-drawn.corpus.ts [part of a file's name]
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fixedFonts } from '../src/core/fonts/fixed-fonts.ts';
import type { FontFace, Fonts } from '../src/core/fonts/fonts.ts';
import { type FontFile, readFonts } from '../src/core/fonts/files/index.ts';
import { toPdf } from '../src/core/paint/pdf.ts';
import { solid, type TextItem } from '../src/core/paint/scene.ts';
import { index, root } from '../tools/lab-fonts.ts';

// At 200 dots an inch, for Poppler sets small letters at quarters of a pixel in a font whose glyphs have names, and at whole
// ones in a CID font, which our parts always are: the same shapes, up to 3/4 of a pixel apart.
const COUNT = 240, ACROSS = 20, SIZE = 24, READERS: Readonly<Record<string, (pdf: string, picture: string) => void>> = {
  pdftoppm: (pdf, picture) => void execFileSync(
    'pdftoppm', ['-r', '200', '-singlefile', pdf, picture.slice(0, -4)], { stdio: ['ignore', 'ignore', 'pipe'] },
  ),
  mutool: (pdf, picture) => void execFileSync(
    'mutool', ['draw', '-q', '-r', '200', '-o', picture, pdf], { stdio: ['ignore', 'ignore', 'pipe'] },
  ),
};
const [only = ''] = process.argv.slice(2), directory = join(homedir(), 'tenoffice/tmp/text/drawn');

// Characters from all over the font, always the same ones. Each has a glyph of its own: where two share one, the PDF has
// it twice under two numbers, which the whole font does not.
function sample(font: FontFile): string[] {
  const all: string[] = [], seen = new Set<number>();
  for (let code = 0x21; code < 0x30000; code++) {
    const glyph = font.glyph(code);
    if (!glyph || seen.has(glyph) || (code >= 0xd800 && code <= 0xf8ff)) continue;
    seen.add(glyph);
    all.push(String.fromCodePoint(code));
  }
  return all.length <= COUNT ? all : Array.from({ length: COUNT }, (_, i) => all[Math.floor((i * all.length) / COUNT)]!);
}

function pdfOf(font: FontFile, characters: readonly string[], face: FontFace): Uint8Array {
  const fonts: Fonts = { ...fixedFonts(), shape: (text) => [{ face, glyphs: font.shape(text) }] };
  const scene = characters.map((text, i): TextItem => ({ type: 'text', x: 10 + SIZE * 1.2 * (i % ACROSS), y: 40 + SIZE * 1.5 * Math.floor(i / ACROSS), text,
    width: (font.shape(text).reduce((sum, { advance }) => sum + advance, 0) / font.measures.unitsPerEm) * SIZE, font: { family: 'One', size: SIZE }, fill: solid([0, 0, 0, 1]) }));
  return toPdf([{ width: 600, height: 480, scene }], { fonts });
}

mkdirSync(directory, { recursive: true });
let same = 0, count = 0;
const sizes = { part: 0, whole: 0 }, seen = new Set<string>();
try {
  const faces = [...new Map(Object.values(index.families).flatMap(({ faces }) => faces).map((face) => [`${face.file}#${face.index}`, face])).values()];
  for (const { file, index: at } of faces.filter((face) => face.file.includes(only))) {
    const font = readFonts(readFileSync(join(root, file)))[at]!, table = font.kind === 'cff' ? font.table('CFF ') : undefined;
    if (!table || seen.has(`${file}@${table.byteOffset}`)) continue; // the fonts of a collection share it
    seen.add(`${file}@${table.byteOffset}`);
    const characters = sample(font), whole: FontFace = new Proxy(font, { get: (target, key) => {
      if (key === 'subset') return () => table;
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) as unknown : value;
    } });
    const pdfs = { part: pdfOf(font, characters, font), whole: pdfOf(font, characters, whole) };
    for (const [name, data] of Object.entries(pdfs) as ['part' | 'whole', Uint8Array][]) { writeFileSync(join(directory, `${name}.pdf`), data); sizes[name] += data.length; }
    count++;
    const wrong = Object.entries(READERS).flatMap(([reader, draw]) => {
      const [part, all] = ['part', 'whole'].map((name) => {
        const picture = join(directory, `${name}.ppm`);
        draw(join(directory, `${name}.pdf`), picture);
        return readFileSync(picture);
      }) as [Buffer, Buffer];
      const ink = all.reduce((sum, value) => sum + (value < 128 ? 1 : 0), 0);
      if (ink < 1000) return [`${reader} draws nothing`];
      return part.equals(all)
        ? []
        : [`${reader} draws ${part.reduce((sum, value, i) => sum + (value === all[i] ? 0 : 1), 0)} of ${all.length} values otherwise`];
    });
    if (wrong.length) console.log(`${file}#${at}: ${wrong.join(', ')}`);
    else same++;
  }
} finally {
  rmSync(directory, { recursive: true, force: true });
}
const kilobytes = (size: number): string => `${(size / count / 1024).toFixed(0)} KB`;
console.log(`${same} of ${count} fonts are drawn the same by ${Object.keys(READERS).join(' and ')}; a PDF has ${kilobytes(sizes.part)} instead of ${kilobytes(sizes.whole)}`);
if (same < count) process.exitCode = 1;
