// Whether a canvas and our own reader of font files measure the same: words of many languages in every family of the
// lab, in the four styles. Only words that the font has all characters of: what stands in for others is up to the canvas.
//
//   ./dev node test/fonts-agree.corpus.ts [part of a family's name]
import { canvasFonts } from '../src/core/fonts/canvas-fonts.ts';
import { index, labFonts, root } from '../tools/lab-fonts.ts';

process.env.DISABLE_SYSTEM_FONTS_LOAD = '1';
const { createCanvas, GlobalFonts } = await import('@napi-rs/canvas');
GlobalFonts.loadFontsFromDir(root);
const files = labFonts(), canvas = canvasFonts(createCanvas(1, 1).getContext('2d') as unknown as CanvasRenderingContext2D,
  { likeOffice: false, isThere: (family) => GlobalFonts.has(family) });

const WORDS = ['office', 'AVATAR', 'Wolves,', 'To', 'fluffy', '1,234.56', '“Quoted”', 'Straße', 'naïve', 'Ελληνικά', 'Привет', 'x²',
  'ﬁn', 'السلام', 'שלום', '日本語', '한국어', 'ไทย', '€ 5', 'a—b', 'Đặng'];
let same = 0, count = 0;
const [only = ''] = process.argv.slice(2), bad: string[] = [];
for (const family of [...Object.keys(index.families), 'Calibri', 'Aptos', 'Arial', 'Segoe UI',
  'Yu Gothic'].filter((name) => name.includes(only))) {
  if (files.resolve(family) !== canvas.resolve(family)) continue;            // the canvas has only the first font of a collection
  for (const [bold, italic] of [[false, false], [true, false], [false, true], [true, true]] as const) {
    for (const features of [[], ['-kern'], ['-liga'], ['-liga', '-kern']]) {
      const font = { family, size: 10, bold, italic };
      for (const word of WORDS) {
        const rtl = /[\u0590-\u06ff]/.test(word), shaped = files.shape(word, font),
          known = [family, files.resolve(family)].some((name) => shaped[0]?.face.names.typographicFamily === name
          || shaped[0]?.face.names.family === name);
        if (shaped.length !== 1 || !known) continue;
        const a = files.width(word, font, { features, rtl }), b = canvas.width(word, font, { features, rtl });
        count++;
        if (Math.abs(a - b) < 0.02) same++;
        else bad.push(`${family}${bold ? ' bold' : ''}${italic ? ' italic' : ''} of ${features.join()} ${word}: files ${a.toFixed(3)} canvas ${b.toFixed(3)} (${files.shape(word, font, { features, rtl }).map(({ face }) => face.names.postscript).join()})`);
      }
    }
  }
}
console.log(`${same} of ${count} the same to 0.02 pt at 10 pt`);
for (const [family, lines] of Map.groupBy(bad, (line) => line.split(' of ')[0]!))
  console.log(`${family}: ${lines.length}\n   ${lines.slice(0, only ? 40 : 3).join('\n   ')}`);
