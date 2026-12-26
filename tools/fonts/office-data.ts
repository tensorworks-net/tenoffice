// Writes src/core/fonts/office-data.ts and office-data-more.ts, the measures of the fonts that come with Office and Windows, so that a document
// takes the same room where only a replacement is at hand, and office-letter-data.ts, the same for Hebrew, Arabic and Thai. Only numbers are read from the fonts. Needs a computer that
// has them:
//
//   node tools/fonts/office-data.ts <font directory>...
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { FontError, type FontFile, readFonts } from '../../src/core/fonts/files/index.ts';
import { OFFICE_DATA } from '../../src/core/fonts/office-data.ts';
import { OFFICE_DATA_MORE } from '../../src/core/fonts/office-data-more.ts';
import { writeWidths } from '../../src/core/fonts/office-fonts.ts';
import { LETTERINGS } from '../../src/core/fonts/letterings.ts';
import { writeLetters, writePairs } from '../../src/core/fonts/office-letters.ts';
import { entryOf } from '../../src/core/entries.ts';
import { readKerning, writeKerning } from '../../src/core/fonts/office-pairs.ts';
import { OFFICE_PAIRS } from '../../src/core/fonts/office-pairs-data.ts';
import { OFFICE_PAIRS_MORE } from '../../src/core/fonts/office-pairs-more.ts';

// Fonts for which there is a free one with the same widths, and rare ones: only the height of their lines.
const HEIGHTS = `Calibri, Cambria, Cambria Math, Arial, Arial Narrow, Times New Roman, Courier New, Georgia, Segoe UI, Segoe UI Light, Segoe UI Semilight, Segoe UI Semibold,
Comic Sans MS, Century Gothic, Book Antiqua, Palatino Linotype, Bookman Old Style, Century Schoolbook, Monotype Corsiva, Agency FB, Baskerville Old Face, Berlin Sans FB, Cooper Black,
Lucida Sans Unicode, Lucida Handwriting, Lucida Calligraphy, MS Gothic, MS PGothic, MS Mincho, MS PMincho, Symbol, Wingdings, Wingdings 2, Wingdings 3, Webdings, Marlett, Segoe UI Symbol, Segoe UI Emoji,
Franklin Gothic Demi, Perpetua, Goudy Old Style, Bodoni MT, Bell MT, Californian FB, Lucida Sans, Lucida Bright, Bahnschrift, Segoe UI Black, Segoe Print, Segoe Script, Sylfaen, Ebrima, Gadugi, Nirmala UI, Leelawadee UI,
Copperplate Gothic Bold, Copperplate Gothic Light, Brush Script MT, Broadway, Ink Free`;

// Fonts for which there are only similar ones: their widths too.
const WIDTHS = `Aptos, Aptos Display, Aptos Narrow, Aptos Light, Aptos SemiBold, Calibri Light, Verdana, Tahoma, Trebuchet MS, Candara, Corbel, Constantia, Consolas, Arial Black, Impact, Microsoft Sans Serif, Franklin Gothic Book,
Franklin Gothic Medium, Garamond, Gill Sans MT, Tw Cen MT, Rockwell, Century, Lucida Console, Yu Gothic, Yu Gothic Light, Yu Mincho, Meiryo, Meiryo UI, MS UI Gothic, SimSun, NSimSun, SimHei, FangSong, KaiTi, DengXian, DengXian Light, Microsoft YaHei, Microsoft YaHei UI, Microsoft JhengHei, MingLiU, PMingLiU,
DFKai-SB, Malgun Gothic, Batang, Gulim, Dotum, Gungsuh, Traditional Arabic, Simplified Arabic, Arabic Typesetting, Sakkal Majalla, David, Miriam, FrankRuehl, Gisha, Aharoni, Angsana New, Browallia New, Cordia New, Mangal, Myanmar Text`;

// Those with Hebrew, Arabic or Thai letters that documents are written in.
const LETTERS = `Arial, Times New Roman, Courier New, Tahoma, Microsoft Sans Serif, Calibri, Calibri Light, Segoe UI, Segoe UI Light, Segoe UI Semibold, Lucida Sans Unicode, Leelawadee UI, Leelawadee`;

// Of those, the ones that a page has from the start (extras.ts): what most documents are written in.
const COMMON = 'Aptos, Aptos Display, Calibri Light, Verdana, Tahoma, SimSun';

const list = (names: string): string[] => names.split(',').map((name) => name.trim());
const directories = process.argv.slice(2);
if (!directories.length) throw new Error('Say where the fonts are');

const found = new Map<string, (FontFile | undefined)[]>();   // by family, then regular, bold, italic, both
const add = (family: string, font: FontFile): void => {
  const { bold, italic } = font.measures, styles = found.get(family.toLowerCase()) ?? [];
  found.set(family.toLowerCase(), styles);
  styles[(bold ? 1 : 0) + (italic ? 2 : 0)] ??= font;
};
// Families by their newer names come last: Arial Narrow calls itself a narrow Arial there.
const wider: (() => void)[] = [];
for (const directory of directories) {
  for (const name of readdirSync(directory, { recursive: true, encoding: 'utf8' })) {
    if (!/\.(ttf|ttc|otf)$/i.test(name)) continue;
    try {
      for (const font of readFonts(readFileSync(join(directory, name)))) {
        const { names: { family, typographicFamily }, measures: { weight } } = font;
        add(family, font);
        if (weight === 400 || weight === 700) wider.push(() => add(typographicFamily, font));
      }
    } catch (error) {
      if (!(error instanceof FontError)) throw error;
    }
  }
}
for (const addWider of wider) addWider();

const heights = ({ measures: m }: FontFile): string =>
  [m.ascent, m.descent, m.lineGap, m.underlinePosition, m.underlineThickness, m.strikePosition, m.xHeight, m.capHeight]
  .map((value) => Math.round((value * 10000) / m.unitsPerEm)).join(' ') + (m.eastAsian ? ' E' : '');
const widths = (font: FontFile): string => writeWidths(font, 2048 / font.measures.unitsPerEm);

const OLD: Readonly<Record<string, string>> = { ...OFFICE_DATA, ...OFFICE_DATA_MORE };
const common: string[] = [], more: string[] = [], missing: string[] = [];
for (const [names, withWidths] of [[list(HEIGHTS), false], [list(WIDTHS), true]] as const) {
  for (const name of names) {
    const styles = found.get(name.toLowerCase()), lines = withWidths && !list(COMMON).includes(name) ? more : common, regular = styles?.[0] ?? styles?.find(Boolean);
    if (!styles || !regular) {
      // Not on this computer, but it was on another one.
      const before = Object.hasOwn(OLD, name.toLowerCase()) ? OLD[name.toLowerCase()] : undefined;
      if (before) lines.push(`  '${name.toLowerCase()}': '${before}',`); else missing.push(name);
      continue;
    }
    const parts = [regular, styles[1], styles[2],
      styles[3]].map((font) => (font ? `${heights(font)}|${withWidths ? widths(font) : ''}` : ''));
    const [first] = parts, height = first!.split('|')[0]!;
    // the same height is said once
    const short = parts.map((part, i) => (!i ? part : part.startsWith(`${height}|`) ? part.slice(height.length) : part));
    while (short.length > 1 && (short.at(-1) === '' || short.at(-1) === '|')) short.pop();
    lines.push(`  ${JSON.stringify(name.toLowerCase()).replaceAll('"', "'")}: '${short.join('/')}',`);
  }
}
for (const [file, constant, lines] of [['office-data', 'OFFICE_DATA', common], ['office-data-more', 'OFFICE_DATA_MORE', more]] as const) {
  writeFileSync(join(import.meta.dirname, `../../src/core/fonts/${file}.ts`), `// GENERATED by tools/fonts/office-data.ts. Do not edit.
//
// For each font, for regular/bold/italic/both: ascent, descent, line gap, underline position and thickness, strike
// position, x-height and capital height in 1/10000 of the size, an E for those of East Asia, then widths of characters. See office-fonts.ts.
export const ${constant}: Readonly<Record<string, string>> = {
${lines.join('\n')}
};
`);
  console.log(`${file}: ${lines.length} fonts, ${lines.join('\n').length} bytes`);
}
console.log(`Not found: ${missing.join(', ')}`);

const lettered = list(LETTERS).flatMap((name) => {
  const styles = found.get(name.toLowerCase());
  if (!styles) return [];
  const parts = [0, 1, 2, 3].map((style) => (styles[style] ? [...LETTERINGS.map((script) => writeLetters(styles[style]!, script)), writePairs(styles[style]!)].join('|').replace(/\|+$/, '') : ''));
  // A style that is as wide as the one it is made of when it is missing need not be said.
  const short = parts.map((part, i) => (i && part === parts[i & 1] && i !== 1 ? '' : part));
  while (short.at(-1) === '') short.pop();
  return short.length ? [`  '${name.toLowerCase()}': '${short.join('/')}',`] : [];
});
writeFileSync(join(import.meta.dirname, '../../src/core/fonts/office-letter-data.ts'), `// GENERATED by tools/fonts/office-data.ts. Do not edit.
//
// For each font, for regular/bold/italic/both, the widths of the letters of Hebrew|Arabic|Thai|how much closer two of Arabic are. See office-letters.ts.
export const OFFICE_LETTERS: Readonly<Record<string, string>> = {
${lettered.join('\n')}
};
`);
console.log(`${lettered.length} with letters of other scripts, ${lettered.join('\n').length} bytes`);

// How close letters stand to each other, for those of which we know the widths. A page has some from the start: what new
// documents are written in, and most old ones, whose free replacements know it themselves, but only when they have been loaded.
const COMMON_PAIRS = ['calibri', 'arial', 'times new roman', 'aptos', 'aptos display'];
const SAMPLE = `Thank you for your order. The oak has arrived from the forest and is as fine as we had hoped, so that we can begin with the frames this week. We expect to send the chairs on February 26. They
travel in two crates and will be with you within five working days. You asked whether the seats could be woven in a darker shade. They can: enclosed are three samples, of which the middle one is closest to the table you
already have. The Vice President of the Tokyo Yacht Club, Dr. P. Taylor-Wright, wrote: “Every year, we try to have a better one.” Total: 1,411.70. Wir danken Ihnen für Ihren Auftrag vom 17. März und freuen uns auf die
Zusammenarbeit. Nous vous remercions de votre lettre et de votre commande. Le agradecemos su carta y le enviaremos los productos lo antes posible.`.split(/\s+/);
const plainWidth = (font: FontFile): number => SAMPLE.reduce((sum, word) => sum + font.shape(word, { features: ['-kern', '-liga', '-clig', '-calt'] }).reduce((all, { advance }) => all + advance, 0), 0) / font.measures.unitsPerEm;
const savedIn = (data: string): number[] => SAMPLE.map(readKerning(data));
// By no more than a part of the width, word for word.
const isNear = (data: string, other: string | undefined, most: number): boolean => {
  const theirs = other && savedIn(other);
  return !!theirs && savedIn(data).reduce((sum, one, i) => sum + Math.abs(one - theirs[i]!), 0) < most;
};

const pairs = new Map<string, (string | undefined)[]>(), rare = new Map<string, string>(), usual = new Map<string, string>();
for (const name of new Set([...COMMON_PAIRS, ...list(WIDTHS).map((one) => one.toLowerCase())])) {
  const styles = found.get(name), regular = styles?.[0];
  if (!regular) { const before = entryOf(OFFICE_PAIRS, name) ?? entryOf(OFFICE_PAIRS_MORE, name); if (before) (COMMON_PAIRS.includes(name) ? usual : rare).set(name, before); continue; }
  const written = [0, 1, 2, 3].map((style) => (styles[style] ? writeKerning(styles[style]) : undefined)), wide = plainWidth(regular), isCommon = COMMON_PAIRS.includes(name);
  pairs.set(name, written);
  // The styles of the usual ones are like the regular one, so that they take less room.
  const own = written.map((data, style) => (data === undefined || (style && (isNear(data, written[style === 3 ? 1 : 0] ?? written[0], 0.001 * wide) || (isCommon && data !== '-'))) ? '' : data));
  const like = [...pairs].find(([other, theirs]) => other !== name && COMMON_PAIRS.includes(other) === isCommon && written[0] !== '-'
    && theirs.every((data, i) => !data === !written[i] && (!data || isNear(written[i]!, data, 0.001 * wide))));
  while (own.length > 1 && !own.at(-1)) own.pop();
  if (own.join('') === '-' && own.length === 1) continue;
  (isCommon ? usual : rare).set(name, like ? `=${like[0]}` : own.join('/'));
}
for (const [file, constant, all] of [['office-pairs-data', 'OFFICE_PAIRS', usual], ['office-pairs-more', 'OFFICE_PAIRS_MORE', rare]] as const) {
  const lines = [...all].map(([name, data]) => `  '${name}': '${data}',`);
  writeFileSync(join(import.meta.dirname, `../../src/core/fonts/${file}.ts`), `// GENERATED by tools/fonts/office-data.ts. Do not edit.
//
// For each font, for regular/bold/italic/both, how much closer some letters stand to each other: see office-pairs.ts.
export const ${constant}: Readonly<Record<string, string>> = {
${lines.join('\n')}
};
`);
  console.log(`${file}: ${lines.length} fonts, ${gzipSync(lines.join('\n')).length} bytes compressed`);
}
